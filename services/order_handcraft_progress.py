from decimal import Decimal

from sqlalchemy import and_, func, or_, select
from sqlalchemy.orm import aliased

from models.handcraft_order import HandcraftJewelryItem, HandcraftOrder
from models.jewelry import Jewelry
from models.material_production import MaterialProductionAllocation
from models.order import OrderItem, OrderItemLink, OrderTodoBatch, OrderTodoBatchJewelry, OrderTodoItem
from models.part import Part
from models.production_allocation import ProductionAllocation
from models.production_loss import ProductionLoss
from services.production_allocation import actual_output_received, output_loss_filter


def get_order_handcraft_progress(db, order_id):
    output = HandcraftJewelryItem
    allocation = ProductionAllocation
    other = aliased(ProductionAllocation)
    has_other_share = or_(
        select(other.id).where(other.handcraft_jewelry_item_id == output.id,
                               other.id != allocation.id).exists(),
        select(MaterialProductionAllocation.id).where(
            MaterialProductionAllocation.handcraft_jewelry_item_id == output.id).exists(),
    )
    has_legacy_claim = or_(
        output.customer_name.is_not(None),
        select(OrderItemLink.id).where(OrderItemLink.handcraft_jewelry_item_id == output.id).exists(),
        select(OrderTodoBatchJewelry.id).where(OrderTodoBatchJewelry.handcraft_jewelry_item_id == output.id).exists(),
    )
    loss = select(func.sum(ProductionLoss.loss_qty)).where(
        output_loss_filter("handcraft", output.handcraft_order_id, output.id)).scalar_subquery()

    # Evaluate counters, loss and competing claims in one statement so concurrent
    # receipt or allocation changes cannot mix snapshots within the summary.
    rows = (db.query(
        OrderItem.id.label("line_id"), func.coalesce(Jewelry.unit, Part.unit).label("line_unit"),
        output.id.label("output_id"), output.handcraft_order_id, output.qty, output.received_qty, output.unit,
        HandcraftOrder.supplier_name, HandcraftOrder.status,
        allocation.quantity.label("allocated"), loss.label("loss"),
        has_other_share.label("has_other_share"), has_legacy_claim.label("has_legacy_claim"),
        and_(output.jewelry_id.is_not_distinct_from(OrderItem.jewelry_id),
             output.part_id.is_not_distinct_from(OrderItem.part_id)).label("matches_product"),
    ).select_from(OrderItem)
        .outerjoin(Jewelry, Jewelry.id == OrderItem.jewelry_id)
        .outerjoin(Part, Part.id == OrderItem.part_id)
        .outerjoin(allocation, and_(allocation.order_item_id == OrderItem.id,
                                    allocation.handcraft_jewelry_item_id.is_not(None)))
        .outerjoin(output, output.id == allocation.handcraft_jewelry_item_id)
        .outerjoin(HandcraftOrder, HandcraftOrder.id == output.handcraft_order_id)
        .filter(OrderItem.order_id == order_id)
        .order_by(OrderItem.id, HandcraftOrder.id, output.id).all())

    zero = Decimal(0)
    lines = {}
    for row in rows:
        line_unit = (row.line_unit or "").strip()
        line = lines.setdefault(row.line_id, dict(
            unit=line_unit, allocated_qty=zero, verified_allocated_qty=zero,
            verified_received_qty=zero, verified_loss_qty=zero, verified_pending_qty=zero,
            waiting_suppliers=set(), sources=[],
        ))
        if row.output_id is None:
            continue
        unit = (row.unit or "").strip()
        loss_qty = row.loss or zero
        received = actual_output_received(row.received_qty, loss_qty)
        pending = max(zero, Decimal(row.qty) - received - loss_qty)
        if row.has_legacy_claim:
            attribution = "legacy"
        elif not unit or unit != line_unit:
            attribution = "unit"
        elif not row.matches_product:
            attribution = "output"
        elif row.has_other_share or row.allocated < row.qty:
            attribution = "shared"
        elif row.allocated > row.qty:
            attribution = "quantity"
        else:
            attribution = "verified"
            line["verified_allocated_qty"] += row.allocated
            line["verified_received_qty"] += received
            line["verified_loss_qty"] += loss_qty
            line["verified_pending_qty"] += pending
            if pending:
                line["waiting_suppliers"].add(row.supplier_name)
        line["allocated_qty"] += row.allocated
        line["sources"].append(dict(
            handcraft_order_id=row.handcraft_order_id, handcraft_jewelry_item_id=row.output_id,
            supplier_name=row.supplier_name, unit=unit, allocated_qty=row.allocated,
            planned_qty=row.qty, received_qty=received, loss_qty=loss_qty, pending_qty=pending,
            dispatched=row.status in {"processing", "completed"}, attribution=attribution,
        ))

    # Old direct links and linked batches identify an order, never an exact
    # order-item ID. Report them once without matching by product or customer name.
    old_link = select(OrderItemLink.id).outerjoin(
        OrderTodoItem, OrderTodoItem.id == OrderItemLink.order_todo_item_id).where(
        OrderItemLink.handcraft_jewelry_item_id.is_not(None),
        or_(OrderItemLink.order_id == order_id, OrderTodoItem.order_id == order_id)).exists()
    old_batch = select(OrderTodoBatch.id).outerjoin(
        OrderTodoBatchJewelry, OrderTodoBatchJewelry.batch_id == OrderTodoBatch.id).where(
        OrderTodoBatch.order_id == order_id,
        or_(OrderTodoBatch.handcraft_order_id.is_not(None),
            OrderTodoBatchJewelry.handcraft_jewelry_item_id.is_not(None))).exists()
    for line in lines.values():
        line["waiting_suppliers"] = sorted(line["waiting_suppliers"])
    return {"lines": lines, "has_unassigned_legacy": db.query(or_(old_link, old_batch)).scalar()}
