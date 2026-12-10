from datetime import datetime, timezone, date as date_type
from typing import Optional

from sqlalchemy import func, Date
from sqlalchemy.orm import Session, aliased

from models.order import OrderItemLink
from models.part import Part
from models.plating_order import PlatingOrder, PlatingOrderItem
from models.vendor_receipt import VendorReceipt
from services._helpers import _next_id, keyword_filter
from services.composite_plating import validate_plating_target
from services.inventory import add_stock, batch_get_stock, deduct_stock, supplement_shortfall
from services.production_archive import filter_archive, require_unarchived
from services.production_allocation import guard_source_update, guard_source_delete


def _user_date_to_datetime(d: Optional[date_type]) -> Optional[datetime]:
    """Store a user-supplied date as midnight. Same-day ordering is handled by
    an `id DESC` tie-breaker in list queries, not by fabricating a time-of-day."""
    if d is None:
        return None
    return datetime.combine(d, datetime.min.time())


def _replace_date(existing: Optional[datetime], new_date: date_type) -> datetime:
    """Combine new_date with the time-of-day from existing; fall back to midnight."""
    time_of_day = existing.time() if existing else datetime.min.time()
    return datetime.combine(new_date, time_of_day)


def _normalize_delivery_images(delivery_images: Optional[list]) -> list[str]:
    cleaned = [str(item).strip() for item in (delivery_images or []) if str(item).strip()]
    if len(cleaned) > 10:
        raise ValueError("发货图片最多上传 10 张")
    return cleaned


def _vendor_receipt_totals_for_plating(db: Session, order_id: str) -> dict[str, float]:
    rows = (
        db.query(VendorReceipt.item_id, func.sum(VendorReceipt.qty).label("qty"))
        .filter(
            VendorReceipt.order_id == order_id,
            VendorReceipt.order_type == "plating",
            VendorReceipt.item_type == "part",
        )
        .group_by(VendorReceipt.item_id)
        .all()
    )
    return {row.item_id: float(row.qty) for row in rows}


def create_plating_order(db: Session, supplier_name: str, items: list, note: str = None, created_at: Optional[date_type] = None) -> PlatingOrder:
    items = [_validate_new_item(db, item) for item in items]
    order_id = _next_id(db, PlatingOrder, "EP")
    order = PlatingOrder(id=order_id, supplier_name=supplier_name, status="pending", note=note)
    if created_at is not None:
        order.created_at = _user_date_to_datetime(created_at)
    db.add(order)
    db.flush()
    for item in items:
        db.add(PlatingOrderItem(
            plating_order_id=order_id,
            part_id=item["part_id"],
            qty=item["qty"],
            weight=item.get("weight"),
            weight_unit=item.get("weight_unit"),
            received_qty=0,
            status="未送出",
            plating_method=item.get("plating_method"),
            unit=item.get("unit") or db.get(Part, item["part_id"]).unit or "个",
            note=item.get("note"),
            receive_part_id=item.get("receive_part_id"),
        ))
    db.flush()
    return order


def _prepare_dispatch(db: Session, plating_order_id: str):
    order = get_plating_order(db, plating_order_id, lock=True)
    require_unarchived(order)
    if order is None:
        raise ValueError(f"PlatingOrder not found: {plating_order_id}")
    if order.status != "pending":
        raise ValueError(f"PlatingOrder {plating_order_id} cannot be sent: current status is '{order.status}'")
    items = (
        db.query(PlatingOrderItem)
        .filter(PlatingOrderItem.plating_order_id == plating_order_id)
        .all()
    )
    if not items:
        raise ValueError(f"PlatingOrder {plating_order_id} has no items and cannot be sent")
    part_totals: dict[str, float] = {}
    for item in items:
        validate_plating_target(db, item.part_id, item.receive_part_id, item.plating_method, item.unit)
        part_totals[item.part_id] = part_totals.get(item.part_id, 0.0) + float(item.qty)
    return order, items, part_totals


def send_plating_order(db: Session, plating_order_id: str) -> PlatingOrder:
    return _dispatch(db, *_prepare_dispatch(db, plating_order_id))


def _dispatch(db: Session, order, items, part_totals) -> PlatingOrder:
    # Batch-check stock before deducting.
    stocks = batch_get_stock(db, "part", list(part_totals.keys()))
    insufficient = []
    for part_id, total_qty in part_totals.items():
        current = stocks.get(part_id, 0.0)
        if current < total_qty:
            insufficient.append(f"{part_id} 当前库存 {current}，需要 {total_qty}")
    if insufficient:
        raise ValueError("库存不足：" + "；".join(insufficient))
    deducted = []
    try:
        for part_id, total_qty in part_totals.items():
            deduct_stock(db, "part", part_id, total_qty, "电镀发出")
            deducted.append((part_id, total_qty))
    except Exception:
        for part_id, qty in deducted:
            add_stock(db, "part", part_id, qty, "电镀发出回滚")
        raise
    for item in items:
        item.status = "电镀中"
    order.status = "processing"
    db.flush()
    return order


def supplement_and_send_plating_order(
    db: Session, plating_order_id: str
) -> tuple[PlatingOrder, dict[str, float]]:
    """Supplement any part-stock shortfall for this plating order, then
    dispatch the validated rows. Mirror of supplement_and_send_handcraft_order.
    Returns (order, supplemented_dict).
    """
    order, items, part_totals = _prepare_dispatch(db, plating_order_id)
    supplemented = supplement_shortfall(
        db, "part", part_totals,
        reason="电镀单缺货补进",
        note=plating_order_id,
    )
    order = _dispatch(db, order, items, part_totals)
    return order, supplemented


def get_plating_order(db: Session, plating_order_id: str, *, lock=False) -> Optional[PlatingOrder]:
    q = db.query(PlatingOrder).filter(PlatingOrder.id == plating_order_id)
    return (q.with_for_update(key_share=True).populate_existing() if lock else q).first()


def list_plating_orders(db: Session, status: str = None, supplier_name: str = None, archive: str = "active") -> list:
    # An explicitly empty / whitespace-only supplier_name means "caller
    # asked for this supplier but the value is empty" — return no rows
    # instead of falling through to an unfiltered query. supplier_name=None
    # (parameter not provided) still returns all rows.
    if supplier_name is not None and not supplier_name.strip():
        return []
    q = filter_archive(db.query(PlatingOrder), PlatingOrder, archive)
    if status is not None:
        q = q.filter(PlatingOrder.status == status)
    clause = keyword_filter(supplier_name, PlatingOrder.supplier_name)
    if clause is not None:
        q = q.filter(clause)
    return q.order_by(PlatingOrder.created_at.desc(), PlatingOrder.id.desc()).all()


def get_plating_items(db: Session, order_id: str) -> list:
    from models.production_loss import ProductionLoss
    items = (
        db.query(PlatingOrderItem)
        .filter(PlatingOrderItem.plating_order_id == order_id)
        .order_by(PlatingOrderItem.id.asc())
        .all()
    )
    # Enrich with loss_qty
    losses = (
        db.query(ProductionLoss)
        .filter(ProductionLoss.order_id == order_id, ProductionLoss.order_type == "plating")
        .all()
    )
    loss_map = {l.item_id: float(l.loss_qty) for l in losses}
    for item in items:
        item.loss_qty = loss_map.get(item.id)
    return items


def _validate_new_item(db: Session, item: dict) -> dict:
    receive_id = item.get("receive_part_id") or None
    method = validate_plating_target(db, item["part_id"], receive_id, item.get("plating_method"),
                                     item.get("unit") or None, infer_method=True)
    return {**item, "receive_part_id": receive_id, "plating_method": method}


def add_plating_item(db: Session, order_id: str, item: dict) -> PlatingOrderItem:
    order = get_plating_order(db, order_id, lock=True)
    require_unarchived(order)
    if order is None:
        raise ValueError(f"PlatingOrder not found: {order_id}")
    if order.status != "pending":
        raise ValueError(f"Cannot add item: order {order_id} status is '{order.status}', must be 'pending'")
    item = _validate_new_item(db, item)
    new_item = PlatingOrderItem(
        plating_order_id=order_id,
        part_id=item["part_id"],
        qty=item["qty"],
        weight=item.get("weight"),
        weight_unit=item.get("weight_unit"),
        received_qty=0,
        status="未送出",
        plating_method=item.get("plating_method"),
        unit=item.get("unit") or db.get(Part, item["part_id"]).unit or "个",
        note=item.get("note"),
        receive_part_id=item.get("receive_part_id"),
    )
    db.add(new_item)
    db.flush()
    return new_item


def update_plating_item(db: Session, order_id: str, item_id: int, data: dict) -> PlatingOrderItem:
    order = get_plating_order(db, order_id, lock=True)
    require_unarchived(order)
    if order is None:
        raise ValueError(f"PlatingOrder not found: {order_id}")
    if order.status != "pending":
        raise ValueError(f"Cannot update item: order {order_id} status is '{order.status}', must be 'pending'")
    item = db.query(PlatingOrderItem).filter(
        PlatingOrderItem.id == item_id,
        PlatingOrderItem.plating_order_id == order_id,
    ).first()
    if item is None:
        raise ValueError(f"PlatingOrderItem {item_id} not found in order {order_id}")
    new_input = data.get("part_id", item.part_id)
    if not new_input:
        raise ValueError("发出配件不能为空")
    source_changed = new_input != item.part_id
    receive_id = data.get("receive_part_id", None if source_changed else item.receive_part_id)
    method = validate_plating_target(
        db, new_input, receive_id, data.get("plating_method", item.plating_method),
        data.get("unit") if data.get("unit") is not None else item.unit,
        # Old incomplete drafts (or a changed source) can be edited in place,
        # but can never be dispatched without explicitly setting the target.
        allow_incomplete=source_changed or item.receive_part_id is None,
        check_normal_family="receive_part_id" in data,
        infer_method="receive_part_id" in data and "plating_method" not in data and not item.plating_method,
    )
    guard_source_update(db, "plating", item.id, quantity=data.get("qty"),
                        target=("part", receive_id or new_input), unit=data.get("unit"))
    item.part_id = new_input
    item.receive_part_id = receive_id
    item.plating_method = method
    for field in ("qty", "unit", "note"):
        if field in data and data[field] is not None:
            setattr(item, field, data[field])
    for wf in ("weight", "weight_unit"):
        if wf in data:
            setattr(item, wf, data[wf])
    db.flush()
    return item


def delete_plating_item(db: Session, order_id: str, item_id: int) -> None:
    delete_plating_items(db, order_id, [item_id])


def delete_plating_items(db: Session, order_id: str, item_ids: list[int]) -> None:
    selected_ids = set(item_ids)
    if not selected_ids:
        raise ValueError("请选择要删除的发出配件")
    order = db.query(PlatingOrder).filter_by(id=order_id).populate_existing().with_for_update().first()
    require_unarchived(order)
    if order is None:
        raise ValueError(f"PlatingOrder not found: {order_id}")
    if order.status != "pending":
        raise ValueError(f"Cannot delete item: order {order_id} status is '{order.status}', must be 'pending'")
    order_items = db.query(PlatingOrderItem).filter_by(plating_order_id=order_id)
    items = order_items.filter(PlatingOrderItem.id.in_(selected_ids)).all()
    missing_ids = selected_ids.difference(item.id for item in items)
    if missing_ids:
        raise ValueError(f"PlatingOrderItem {min(missing_ids)} not found in order {order_id}")
    guard_source_delete(db, "plating", selected_ids)
    if db.query(OrderItemLink.id).filter(OrderItemLink.plating_order_item_id.in_(selected_ids)).first():
        raise ValueError("订单来源行不能在此删除；请先在订单详情解除关联")
    if not order_items.filter(PlatingOrderItem.id.not_in(selected_ids)).first():
        raise ValueError(f"Cannot delete the last item from order {order_id}; an order must have at least one item")
    for item in items:
        db.delete(item)
    db.flush()


def delete_plating_order(db: Session, order_id: str) -> None:
    from models.plating_receipt import PlatingReceiptItem

    order = get_plating_order(db, order_id)
    if order is None:
        raise ValueError(f"PlatingOrder not found: {order_id}")

    items = get_plating_items(db, order_id)
    guard_source_delete(db, "plating", [item.id for item in items])
    require_unarchived(order)
    vendor_received = _vendor_receipt_totals_for_plating(db, order_id)

    # Compute PlatingReceiptItem totals per receive_part_id
    item_ids = [item.id for item in items]
    receipt_items = db.query(PlatingReceiptItem).filter(
        PlatingReceiptItem.plating_order_item_id.in_(item_ids)
    ).all() if item_ids else []
    plating_receipt_received: dict[str, float] = {}
    for ri in receipt_items:
        plating_receipt_received[ri.part_id] = plating_receipt_received.get(ri.part_id, 0.0) + float(ri.qty)

    sent_by_part: dict[str, float] = {}
    received_by_receive_part: dict[str, float] = {}
    for item in items:
        sent_by_part[item.part_id] = sent_by_part.get(item.part_id, 0.0) + float(item.qty)
        receive_id = item.receive_part_id or item.part_id
        received_by_receive_part[receive_id] = received_by_receive_part.get(receive_id, 0.0) + float(item.received_qty or 0)

    for receive_id, total_received in received_by_receive_part.items():
        legacy_received = total_received - vendor_received.get(receive_id, 0.0) - plating_receipt_received.get(receive_id, 0.0)
        if legacy_received > 0:
            deduct_stock(db, "part", receive_id, legacy_received, "电镀收回撤回")

    receipts = db.query(VendorReceipt).filter(
        VendorReceipt.order_id == order_id,
        VendorReceipt.order_type == "plating",
    ).all()
    for receipt in receipts:
        deduct_stock(db, receipt.item_type, receipt.item_id, float(receipt.qty), "电镀收回撤回")
        db.delete(receipt)

    # Reverse stock from PlatingReceiptItem records linked to this order's items
    affected_receipt_ids = set()
    for ri in receipt_items:
        receive_id = ri.part_id  # part_id on receipt item is already the receive target
        deduct_stock(db, "part", receive_id, float(ri.qty), "电镀收回撤回")
        affected_receipt_ids.add(ri.plating_receipt_id)
        db.delete(ri)
    db.flush()

    # Clean up PlatingReceipt records that became empty or recalc totals
    from models.plating_receipt import PlatingReceipt
    for pr_id in affected_receipt_ids:
        remaining_items = db.query(PlatingReceiptItem).filter(
            PlatingReceiptItem.plating_receipt_id == pr_id
        ).count()
        if remaining_items == 0:
            pr = db.query(PlatingReceipt).filter(PlatingReceipt.id == pr_id).first()
            if pr:
                db.delete(pr)
        else:
            pr = db.query(PlatingReceipt).filter(PlatingReceipt.id == pr_id).first()
            if pr:
                items_left = db.query(PlatingReceiptItem).filter(
                    PlatingReceiptItem.plating_receipt_id == pr_id
                ).all()
                from decimal import Decimal
                pr.total_amount = sum(Decimal(str(it.amount or 0)) for it in items_left)
    db.flush()

    if order.status != "pending":
        for part_id, total_sent in sent_by_part.items():
            add_stock(db, "part", part_id, total_sent, "电镀发出撤回")

    db.query(PlatingOrderItem).filter(PlatingOrderItem.plating_order_id == order_id).delete(synchronize_session=False)
    db.flush()
    db.delete(order)
    db.flush()


_PLATING_VALID_STATUSES = {"pending", "processing", "completed"}
_PLATING_STATUS_RANK = {"pending": 0, "processing": 1, "completed": 2}


def update_plating_order_status(db: Session, order_id: str, status: str) -> PlatingOrder:
    if status not in _PLATING_VALID_STATUSES:
        raise ValueError(f"Invalid status '{status}'. Valid values: {', '.join(sorted(_PLATING_VALID_STATUSES))}")
    order = get_plating_order(db, order_id)
    require_unarchived(order)
    if order is None:
        raise ValueError(f"PlatingOrder not found: {order_id}")
    current = order.status
    if _PLATING_STATUS_RANK.get(status, -1) <= _PLATING_STATUS_RANK.get(current, 99):
        raise ValueError(f"Cannot change status from '{current}' to '{status}': only forward transitions are allowed")
    if current == "pending" and status == "processing":
        raise ValueError("Use POST /send to dispatch a pending order; it deducts inventory and updates item statuses")
    if current == "processing" and status == "completed":
        raise ValueError("电镀单完成需通过创建电镀回收单（POST /api/plating-receipts/）完成收回")
    order.status = status
    db.flush()
    return order


def list_pending_receive_items(db: Session, part_keyword: str = None, supplier_name: str = None, date_on: date_type = None, exclude_item_ids: list[int] = None, include_settled: bool = False) -> list:
    SendPart = aliased(Part)
    ReceivePart = aliased(Part)
    q = (
        db.query(
            PlatingOrderItem.id,
            PlatingOrderItem.plating_order_id,
            PlatingOrder.supplier_name,
            PlatingOrderItem.part_id,
            SendPart.name.label("part_name"),
            SendPart.image.label("part_image"),
            SendPart.is_composite.label("part_is_composite"),
            PlatingOrderItem.receive_part_id,
            ReceivePart.name.label("receive_part_name"),
            PlatingOrderItem.plating_method,
            PlatingOrderItem.qty,
            PlatingOrderItem.received_qty,
            PlatingOrderItem.unit,
            PlatingOrderItem.weight,
            PlatingOrderItem.weight_unit,
            PlatingOrder.created_at,
        )
        .join(PlatingOrder, PlatingOrderItem.plating_order_id == PlatingOrder.id)
        .join(SendPart, PlatingOrderItem.part_id == SendPart.id)
        .outerjoin(ReceivePart, PlatingOrderItem.receive_part_id == ReceivePart.id)
        .filter(
            PlatingOrder.archived_at.is_(None),
            PlatingOrder.status.in_(("processing", "completed")),
            PlatingOrderItem.status.in_(("电镀中", "已收回") if include_settled else ("电镀中",)),
        )
    )
    if not include_settled:
        q = q.filter(func.coalesce(PlatingOrderItem.received_qty, 0) < PlatingOrderItem.qty)
    if supplier_name:
        q = q.filter(PlatingOrder.supplier_name == supplier_name)
    if date_on:
        q = q.filter(func.cast(PlatingOrder.created_at, Date) == date_on)
    if exclude_item_ids:
        q = q.filter(PlatingOrderItem.id.notin_(exclude_item_ids))
    clause = keyword_filter(
        part_keyword,
        SendPart.id,
        SendPart.name,
        ReceivePart.id,
        ReceivePart.name,
    )
    if clause is not None:
        q = q.filter(clause)
    q = q.order_by(PlatingOrder.created_at.desc(), PlatingOrder.id.desc(), PlatingOrderItem.id.desc())
    rows = q.all()
    return [
        {
            "id": row.id,
            "plating_order_id": row.plating_order_id,
            "supplier_name": row.supplier_name,
            "part_id": row.part_id,
            "part_name": row.part_name,
            "part_image": row.part_image,
            "part_is_composite": row.part_is_composite,
            "receive_part_id": row.receive_part_id,
            "receive_part_name": row.receive_part_name,
            "plating_method": row.plating_method,
            "qty": float(row.qty),
            "received_qty": float(row.received_qty or 0),
            "unit": row.unit,
            "weight": float(row.weight) if row.weight is not None else None,
            "weight_unit": row.weight_unit,
            "created_at": row.created_at,
        }
        for row in rows
    ]


def get_plating_supplier_names(db: Session) -> list[str]:
    rows = db.query(PlatingOrder.supplier_name).distinct().all()
    return [row[0] for row in rows]


def update_plating_order(db: Session, order_id: str, data: dict) -> PlatingOrder:
    order = get_plating_order(db, order_id)
    require_unarchived(order)
    if order is None:
        raise ValueError(f"PlatingOrder not found: {order_id}")
    if "supplier_name" in data and data["supplier_name"] is not None:
        if order.status != "pending":
            raise ValueError("只有待处理状态的订单可以修改供应商")
        order.supplier_name = data["supplier_name"]
    if "created_at" in data and data["created_at"] is not None:
        order.created_at = _replace_date(order.created_at, data["created_at"])
    if "note" in data:
        order.note = data["note"]
    db.flush()
    return order


def update_plating_delivery_images(db: Session, order_id: str, delivery_images: Optional[list]) -> PlatingOrder:
    order = get_plating_order(db, order_id)
    require_unarchived(order)
    if order is None:
        raise ValueError(f"PlatingOrder not found: {order_id}")
    order.delivery_images = _normalize_delivery_images(delivery_images)
    db.flush()
    return order
