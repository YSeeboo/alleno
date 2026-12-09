import hashlib
import json
from decimal import Decimal

from sqlalchemy import func, or_

from models.jewelry import Jewelry
from models.order_sample_source import OrderSampleSource as Sample
from models.part import Part
from models.production_loss import ProductionLoss
from services.production_allocation import EDITABLE_ORDERS, SOURCE, lock_order, lock_source, product_key


IDENTITY_FIELDS = (
    "source_type", "source_item_id", "production_order_id", "supplier_name",
    "product_type", "product_id", "product_name", "unit", "received",
)


def _source_query(db, source_type):
    parent, item, parent_fk, _ = SOURCE[source_type]
    losses = (db.query(func.sum(ProductionLoss.loss_qty)).filter(
        ProductionLoss.order_type == source_type,
        ProductionLoss.item_type == ("handcraft_jewelry" if source_type == "handcraft" else "plating_item"),
        ProductionLoss.order_id == parent.id, ProductionLoss.item_id == item.id,
    ).correlate(parent, item).scalar_subquery())
    # The processing counter includes confirmed losses. Those are not samples.
    actual = func.coalesce(item.received_qty, 0) - func.coalesce(losses, 0)
    part_id = func.coalesce(item.receive_part_id, item.part_id) if source_type == "plating" else item.part_id
    query = (db.query(item, parent, actual, Part.name.label("part_name"))
             .join(parent, parent.id == getattr(item, parent_fk)).outerjoin(Part, Part.id == part_id))
    if source_type == "handcraft":
        query = query.outerjoin(Jewelry, Jewelry.id == item.jewelry_id).add_columns(Jewelry.name.label("jewelry_name"))
    return query, actual


def _identity(source_type, row):
    item, parent, received, part_name, *names = row
    kind, product_id = product_key(item, source_type)
    return {
        "source_type": source_type, "source_item_id": item.id, "production_order_id": parent.id,
        "supplier_name": parent.supplier_name, "product_type": kind, "product_id": product_id,
        "product_name": (names[0] if kind == "jewelry" else part_name) or product_id,
        "unit": item.unit, "received": Decimal(received),
    }


def _revision(identity):
    stable = [identity[k] for k in IDENTITY_FIELDS if k != "received"]
    stable.append(format(identity["received"], ".4f"))
    return hashlib.sha256(json.dumps(stable, ensure_ascii=False).encode()).hexdigest()


def search_sample_sources(db, source_type, term):
    term = term.strip()
    if not term:
        return []
    parent, item, _, _ = SOURCE[source_type]
    query, actual = _source_query(db, source_type)
    fields = [parent.id, parent.supplier_name, Part.id, Part.name]
    if source_type == "handcraft":
        fields += [Jewelry.id, Jewelry.name]
        query = query.filter(or_(item.jewelry_id.isnot(None), item.part_id.isnot(None)))
    rows = (query.filter(actual > 0, or_(*(field.icontains(term, autoescape=True) for field in fields)))
            .order_by((parent.id == term).desc(), parent.created_at.desc().nulls_last(), parent.id.desc(), item.id)
            .limit(40).all())
    identities = [_identity(source_type, row) for row in rows]
    return [{**identity, "revision": _revision(identity)} for identity in identities]


def _view(row, live, allowed_types):
    snapshot = {key: getattr(row, key) for key in IDENTITY_FIELDS}
    if row.source_type not in allowed_types:
        state = "snapshot"
    elif live is None or any(live[key] != snapshot[key] for key in (
        "production_order_id", "product_type", "product_id", "unit",
    )):
        state = "unavailable"
    else:
        state = "reduced" if live["received"] < row.received else "current"
    return {**snapshot, "id": row.id, "note": row.note, "source_state": state}


def _live_item_id(row):
    return row.handcraft_item_id if row.source_type == "handcraft" else row.plating_item_id


def _live_identities(db, source_type, ids):
    if not ids:
        return {}
    _, item, _, _ = SOURCE[source_type]
    query, _ = _source_query(db, source_type)
    return {row[0].id: _identity(source_type, row) for row in query.filter(item.id.in_(ids)).all()}


def list_sample_sources(db, order_id, allowed_types):
    rows = db.query(Sample).filter_by(order_id=order_id).populate_existing().order_by(Sample.id).all()
    live = {kind: _live_identities(db, kind, {live_id for row in rows if row.source_type == kind
                                              if (live_id := _live_item_id(row)) is not None})
            for kind in allowed_types}
    return [_view(row, live.get(row.source_type, {}).get(_live_item_id(row)), allowed_types) for row in rows]


def _edit_order(db, order_id):
    if lock_order(db, order_id).status not in EDITABLE_ORDERS:
        raise ValueError("仅待生产或生产中的订单可修改打样来源")


def create_sample_source(db, order_id, *, source_type, source_item_id, revision, note):
    _edit_order(db, order_id)
    lock_source(db, source_type, source_item_id)
    identity = _live_identities(db, source_type, {source_item_id})[source_item_id]
    if not identity["product_id"] or identity["received"] <= 0:
        raise ValueError("该产出没有实际回收，不能登记为打样来源")
    if _revision(identity) != revision:
        raise ValueError("来源明细已变化，请重新搜索并核对后登记")
    if db.query(Sample.id).filter_by(order_id=order_id, source_type=source_type, source_item_id=source_item_id).first():
        raise ValueError("此产出明细已登记为本单的打样来源")
    ref_column = "handcraft_item_id" if source_type == "handcraft" else "plating_item_id"
    row = Sample(order_id=order_id, note=note, **identity, **{ref_column: source_item_id})
    db.add(row)
    db.flush()
    return _view(row, identity, {source_type})


def _find_for_edit(db, order_id, record_id):
    _edit_order(db, order_id)
    return db.query(Sample).filter_by(order_id=order_id, id=record_id).populate_existing().first()


def update_sample_note(db, order_id, record_id, note, allowed_types):
    row = _find_for_edit(db, order_id, record_id)
    if row is None:
        return None
    row.note = note
    db.flush()
    live_id = _live_item_id(row)
    live = _live_identities(db, row.source_type, {live_id}).get(live_id) if live_id and row.source_type in allowed_types else None
    return _view(row, live, allowed_types)


def remove_sample_source(db, order_id, record_id):
    row = _find_for_edit(db, order_id, record_id)
    if row is None:
        return False
    db.delete(row)
    db.flush()
    return True
