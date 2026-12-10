"""Restock request service. A pure 'todo list' for parts that need to be
restocked, scoped per handcraft order. No coupling to inventory_log or
purchase orders."""

from __future__ import annotations

from decimal import Decimal
from typing import Optional

from sqlalchemy import func, literal, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from models.handcraft_order import HandcraftOrder
from models.inventory_log import InventoryLog
from models.part import Part
from models.restock_request import RestockRegistration, RestockRequest
from time_utils import now_beijing


def _get_existing(db: Session, part_id: str, handcraft_order_id: Optional[str]) -> Optional[RestockRequest]:
    return (
        db.query(RestockRequest)
        .filter_by(part_id=part_id, handcraft_order_id=handcraft_order_id)
        .one_or_none()
    )


def _validate_part(db: Session, part_id: str) -> None:
    if db.get(Part, part_id) is None:
        raise ValueError("配件不存在")


def _validate_handcraft(db: Session, hc_id: Optional[str]) -> None:
    if hc_id is None:
        return
    if db.get(HandcraftOrder, hc_id) is None:
        raise ValueError("手工单不存在")


def _create(
    db: Session, *, part_id: str, handcraft_order_id: Optional[str], source: str,
    note: Optional[str], shortfall_qty: Optional[Decimal] = None, reject_existing: bool = False,
) -> RestockRequest:
    _validate_part(db, part_id)
    _validate_handcraft(db, handcraft_order_id)

    existing = _get_existing(db, part_id, handcraft_order_id)
    if existing is None:
        rec = RestockRequest(
            part_id=part_id,
            handcraft_order_id=handcraft_order_id,
            source=source,
            status="pending",
            shortfall_qty=shortfall_qty,
            note=note,
        )
        try:
            with db.begin_nested():
                db.add(rec)
                db.flush()
        except IntegrityError:
            existing = _get_existing(db, part_id, handcraft_order_id)
            if existing is None:
                raise
        else:
            return rec

    if existing.status == "done":
        raise ValueError("该配件已为此手工单补过货")
    if reject_existing:
        raise ValueError("该配件已在本单待补清单，请在清单中修改差额")
    return existing


def create_from_picking(db: Session, part_id: str, handcraft_order_id: str) -> RestockRequest:
    """Add a restock request from the picking modal. Idempotent: re-adding
    an already-pending pair returns the existing record. Already-done pair
    raises ValueError."""
    return _create(db, part_id=part_id, handcraft_order_id=handcraft_order_id,
                   source="picking", note=None)


def create_manual(
    db: Session, part_id: str, handcraft_order_id: str, note: Optional[str] = None, *,
    shortfall_qty: Optional[Decimal] = None, reject_existing: bool = False,
) -> RestockRequest:
    """Create with the entered shortage and note; never overwrite a pending record."""
    return _create(
        db, part_id=part_id, handcraft_order_id=handcraft_order_id, source="manual",
        note=note, shortfall_qty=shortfall_qty, reject_existing=reject_existing,
    )


def _lock_requests(db: Session, request_ids: list[int]):
    # Refresh previously loaded ORM objects and lock in a consistent order,
    # including when two bulk requests overlap only on some of their sources.
    return (
        db.query(RestockRequest, Part.name, HandcraftOrder.supplier_name)
        .join(Part, Part.id == RestockRequest.part_id)
        .outerjoin(HandcraftOrder, HandcraftOrder.id == RestockRequest.handcraft_order_id)
        .filter(RestockRequest.id.in_(request_ids))
        .order_by(RestockRequest.id)
        .populate_existing()
        .with_for_update(of=RestockRequest)
        .all()
    )


def _check_revision(rec: RestockRequest, expected_revision: Optional[int]) -> None:
    if expected_revision is not None and rec.revision != expected_revision:
        raise ValueError(f"{rec.handcraft_order_id or rec.part_id} 的补货记录已更新，请刷新后重试")


def _get_remaining(rec: RestockRequest, expected_revision: Optional[int]) -> Decimal:
    _check_revision(rec, expected_revision)
    if rec.status == "done":
        raise ValueError("补货记录已完成，不可重置")
    if rec.shortfall_qty is None:
        raise ValueError(f"{rec.handcraft_order_id or rec.part_id} 未填写差额，请先在手工单填写差额")
    if rec.shortfall_qty <= 0:
        raise ValueError("该来源没有待补数量")
    return rec.shortfall_qty


def _apply_registration(db, row, qty: Decimal, registered_at) -> None:
    rec, part_name, supplier_name = row
    rec.shortfall_qty -= qty
    rec.restocked_qty += qty
    rec.revision += 1
    if rec.shortfall_qty == 0:
        rec.status = "done"
        rec.completed_at = registered_at
    db.add(RestockRegistration(
        request_id=rec.id,
        part_id=rec.part_id,
        part_name=part_name,
        handcraft_order_id=rec.handcraft_order_id,
        supplier_name=supplier_name,
        source=rec.source,
        note=rec.note,
        qty=qty,
        remaining_qty=rec.shortfall_qty,
        created_at=rec.created_at,
        registered_at=registered_at,
    ))


def register_restock(
    db: Session, items: list[tuple[int, Decimal, int]]
) -> list[RestockRequest]:
    """Register the quantities confirmed for these sources, atomically."""
    by_id = {request_id: (qty, revision) for request_id, qty, revision in items}
    if len(by_id) != len(items):
        raise ValueError("同一补货来源不可重复提交")
    rows = _lock_requests(db, list(by_id))
    if len(rows) != len(items):
        raise ValueError("补货记录不存在，请刷新后重试")
    registrations = []
    for row in rows:
        rec = row[0]
        qty, revision = by_id[rec.id]
        remaining = _get_remaining(rec, revision)
        if qty <= 0 or qty > remaining:
            raise ValueError(f"本次补货数量需大于 0，且不能超过待补量 {remaining:g}")
        registrations.append((row, qty))

    registered_at = now_beijing()
    for row, qty in registrations:
        _apply_registration(db, row, qty, registered_at)
    db.flush()
    return [rec for rec, _, _ in rows]


def mark_done(db: Session, request_id: int, expected_revision: Optional[int] = None) -> RestockRequest:
    """Register the remaining quantity for the handcraft detail action."""
    rows = _lock_requests(db, [request_id])
    if not rows:
        raise ValueError("补货记录不存在")
    row = rows[0]
    rec = row[0]
    qty = _get_remaining(rec, expected_revision)
    _apply_registration(db, row, qty, now_beijing())
    db.flush()
    return rec


def update_shortfall(
    db: Session, request_id: int, shortfall_qty: Optional[Decimal], expected_revision: Optional[int] = None,
) -> RestockRequest:
    """Set or clear the remaining shortage on a pending restock record."""
    rec = db.get(RestockRequest, request_id, populate_existing=True, with_for_update=True)
    if rec is None:
        raise ValueError("补货记录不存在")
    if rec.status == "done":
        raise ValueError("已补货的记录不可修改差额")
    _check_revision(rec, expected_revision)
    if rec.shortfall_qty != shortfall_qty:
        rec.shortfall_qty = shortfall_qty
        rec.revision += 1
        db.flush()
    return rec


def delete_pending(db: Session, request_id: int) -> None:
    """Cancel a pending restock request. Done records cannot be deleted
    via this path (they are kept as history). Raises ValueError otherwise."""
    rec = db.get(RestockRequest, request_id, populate_existing=True, with_for_update=True)
    if rec is None:
        raise ValueError("补货记录不存在")
    if rec.status == "done":
        raise ValueError("已补货的记录不可删除")
    db.delete(rec)
    db.flush()


def list_for_handcraft(db: Session, handcraft_order_id: str) -> list[RestockRequest]:
    """All restock requests (pending + done) for a single handcraft order,
    newest first."""
    return (
        db.query(RestockRequest)
        .filter_by(handcraft_order_id=handcraft_order_id)
        .order_by(RestockRequest.created_at.desc(), RestockRequest.id.desc())
        .all()
    )


def list_pending_summary(db: Session) -> list[dict]:
    """Aggregate pending restock requests by part. Each row carries
    the part metadata, current stock, source handcraft orders, and count."""
    rows = (
        db.query(
            RestockRequest.id,
            RestockRequest.part_id,
            RestockRequest.handcraft_order_id,
            RestockRequest.created_at,
            RestockRequest.shortfall_qty,
            RestockRequest.restocked_qty,
            RestockRequest.revision,
            RestockRequest.note,
            Part.name,
            Part.image,
            HandcraftOrder.supplier_name,
        )
        .join(Part, Part.id == RestockRequest.part_id)
        .outerjoin(HandcraftOrder, HandcraftOrder.id == RestockRequest.handcraft_order_id)
        .filter(
            RestockRequest.status == "pending",
            (RestockRequest.shortfall_qty.is_(None) | (RestockRequest.shortfall_qty > 0)),
        )
        .order_by(RestockRequest.created_at, RestockRequest.id)
        .all()
    )
    if not rows:
        return []

    part_ids = list({r.part_id for r in rows})
    stock_rows = (
        db.query(InventoryLog.item_id, func.coalesce(func.sum(InventoryLog.change_qty), 0))
        .filter(InventoryLog.item_type == "part", InventoryLog.item_id.in_(part_ids))
        .group_by(InventoryLog.item_id)
        .all()
    )
    stock_by_part = {pid: float(qty) for pid, qty in stock_rows}

    # by_part preserves insertion order, which matches `rows` ordering
    # (created_at asc) — earliest-marked parts surface first.
    by_part: dict[str, dict] = {}
    for r in rows:
        bucket = by_part.setdefault(r.part_id, {
            "part_id": r.part_id,
            "part_name": r.name,
            "part_image": r.image,
            "current_stock": stock_by_part.get(r.part_id, 0.0),
            "sources": [],
        })
        bucket["sources"].append({
            "request_id": r.id,
            "handcraft_order_id": r.handcraft_order_id,
            "supplier_name": r.supplier_name or "",
            "created_at": r.created_at,
            "qty": r.shortfall_qty,
            "restocked_qty": r.restocked_qty,
            "revision": r.revision,
            "note": r.note,
        })

    out = []
    for bucket in by_part.values():
        bucket["source_count"] = len(bucket["sources"])
        qtys = [s["qty"] for s in bucket["sources"] if s["qty"] is not None]
        bucket["total_qty"] = sum(qtys) if qtys else None
        out.append(bucket)
    return out


def list_history(
    db: Session,
    part_id: Optional[str] = None,
    handcraft_order_id: Optional[str] = None,
    limit: int = 200,
) -> list[dict]:
    """Merge registered batches and pre-registration completion records."""
    legacy = (
        select(
            RestockRequest.id,
            RestockRequest.id.label("request_id"),
            literal(True).label("is_legacy"),
            RestockRequest.part_id,
            RestockRequest.handcraft_order_id,
            RestockRequest.source,
            RestockRequest.shortfall_qty.label("qty"),
            literal(None).label("remaining_qty"),
            RestockRequest.note,
            RestockRequest.created_at,
            RestockRequest.completed_at,
            Part.name.label("part_name"),
            HandcraftOrder.supplier_name,
        )
        .join(Part, Part.id == RestockRequest.part_id)
        .outerjoin(HandcraftOrder, HandcraftOrder.id == RestockRequest.handcraft_order_id)
        .filter(RestockRequest.status == "done", RestockRequest.restocked_qty == 0)
    )
    batches = select(
        RestockRegistration.id,
        RestockRegistration.request_id,
        literal(False).label("is_legacy"),
        RestockRegistration.part_id,
        RestockRegistration.handcraft_order_id,
        RestockRegistration.source,
        RestockRegistration.qty,
        RestockRegistration.remaining_qty,
        RestockRegistration.note,
        RestockRegistration.created_at,
        RestockRegistration.registered_at.label("completed_at"),
        RestockRegistration.part_name,
        RestockRegistration.supplier_name,
    )
    if part_id:
        legacy = legacy.filter(RestockRequest.part_id == part_id)
        batches = batches.filter(RestockRegistration.part_id == part_id)
    if handcraft_order_id:
        legacy = legacy.filter(RestockRequest.handcraft_order_id == handcraft_order_id)
        batches = batches.filter(RestockRegistration.handcraft_order_id == handcraft_order_id)
    history = legacy.union_all(batches).subquery()
    rows = db.execute(
        select(history)
        .order_by(history.c.completed_at.desc().nulls_last(), history.c.is_legacy, history.c.id.desc())
        .limit(limit)
    ).mappings()
    return [dict(row) for row in rows]
