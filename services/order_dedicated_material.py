from sqlalchemy import case, or_
from sqlalchemy.orm import Session

from models.order_dedicated_material import OrderDedicatedMaterial as Material
from models.part import Part
from services.production_allocation import EDITABLE_ORDERS, lock_order


def _view(row, part_name):
    return {"id": row.id, "part_id": row.part_id, "part_name": part_name, "unit": row.unit,
            "quantity": row.quantity, "note": row.note}


def list_dedicated_materials(db: Session, order_id: str):
    rows = db.query(Material, Part.name).join(Part).filter(Material.order_id == order_id).order_by(Material.id)
    return [_view(row, name) for row, name in rows]


def search_dedicated_material_parts(db: Session, query: str):
    query = query.strip()
    if not query:
        return []
    matches = db.query(Part.id, Part.name, Part.unit).filter(or_(
        Part.id.icontains(query, autoescape=True), Part.name.icontains(query, autoescape=True),
    )).order_by(case((Part.id == query, 0), else_=1), Part.id).limit(40)
    return [{"part_id": part_id, "part_name": name, "unit": unit} for part_id, name, unit in matches]


def _lock_editable_order(db, order_id):
    order = lock_order(db, order_id)
    if order.status not in EDITABLE_ORDERS:
        raise ValueError("仅待生产或生产中的订单可修改本单专用用料")


def _find_material(db, order_id, material_id):
    return db.query(Material).filter_by(order_id=order_id, id=material_id).populate_existing().first()


def create_dedicated_material(db: Session, order_id: str, *, part_id, quantity, note):
    _lock_editable_order(db, order_id)
    part = db.get(Part, part_id)
    if part is None:
        raise ValueError("配件不存在，请重新选择")
    if db.query(Material.id).filter_by(order_id=order_id, part_id=part_id).first():
        raise ValueError("此配件已登记，请编辑原用料行")
    row = Material(order_id=order_id, part_id=part_id, quantity=quantity, unit=part.unit, note=note)
    db.add(row)
    db.flush()
    return _view(row, part.name)


def update_dedicated_material(db: Session, order_id: str, material_id: int, *, quantity, note):
    _lock_editable_order(db, order_id)
    row = _find_material(db, order_id, material_id)
    if row is None:
        return None
    row.quantity = quantity
    row.note = note
    db.flush()
    return _view(row, db.get(Part, row.part_id).name)


def delete_dedicated_material(db: Session, order_id: str, material_id: int):
    _lock_editable_order(db, order_id)
    row = _find_material(db, order_id, material_id)
    if row is None:
        return False
    db.delete(row)
    db.flush()
    return True
