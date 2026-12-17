from contextlib import contextmanager

from sqlalchemy import select
from sqlalchemy.exc import DataError, IntegrityError
from sqlalchemy.orm import Session

from models.bom import Bom
from models.jewelry import Jewelry
from models.part import Part
from models.part_bom import PartBom
from services.bom import set_bom
from services.jewelry import JEWELRY_CATEGORIES, create_jewelry_group_member
from services.jewelry_cost import attach_jewelry_costs
from services.part import PART_CATEGORIES, create_part, normalize_part_category
from services.part_bom import recalc_part_unit_cost, set_part_bom_batch
from services.style_group import lock_style_group


class SeriesSourceNotFound(Exception):
    pass


class SeriesRootChanged(Exception):
    pass


class SeriesRowError(Exception):
    def __init__(self, row, message):
        super().__init__(message)
        self.row = row


def _source_bom(db, source):
    if isinstance(source, Jewelry):
        bom, owner_id, part_id = Bom, Bom.jewelry_id, Bom.part_id
    else:
        bom, owner_id, part_id = PartBom, PartBom.parent_part_id, PartBom.child_part_id
    query = (
        select(Part.id.label("part_id"), Part.name, Part.unit, bom.qty_per_unit)
        .join_from(bom, Part, part_id == Part.id)
        .where(owner_id == source.id)
        .order_by(bom.id)
    )
    items = {}
    for item in db.execute(query).mappings():
        # Historical duplicate BOM rows are shown once, as in detail-page copying.
        items.setdefault(item.part_id, item)
    return items


def preview_series_copy(db: Session, model, source_id: str, *, can_edit_bom: bool = True) -> dict:
    source = db.get(model, source_id)
    if source is None:
        raise SeriesSourceNotFound("复制来源不存在")
    root = db.get(model, source.style_group or source.id)
    if root is None:
        raise SeriesRootChanged("系列主体不存在，请刷新列表后重试")
    bom = _source_bom(db, source)
    return {
        "source": source, "root": root, "bom": list(bom.values()) if can_edit_bom else [],
        "has_bom": bool(bom), "can_edit_bom": can_edit_bom,
    }


def _unit(value):
    return (value or "").strip() or None


def _copy_materials(row, source_bom, source_unit, preview_unit, target_unit):
    if row.bom is None:
        materials = {part_id: item.qty_per_unit for part_id, item in source_bom.items()}
    else:
        materials = {item.part_id: item.qty_per_unit for item in row.bom}
        if len(materials) != len(row.bom):
            raise ValueError("用料不能重复选择")
    if not materials:
        return materials
    if source_unit != preview_unit:
        raise ValueError("来源单位已变更，请重新打开批量复制窗口核对用量")
    if (not source_unit or not target_unit or source_unit != target_unit) and not row.unit_confirmed:
        raise ValueError("请核对来源和新品的计量单位及用量")
    if materials.keys() - source_bom.keys():
        raise ValueError("有用料已不在复制来源的 BOM 中，请重新打开窗口核对")
    return materials


@contextmanager
def _row_errors(index):
    try:
        yield
    except ValueError as exc:
        raise SeriesRowError(index + 1, str(exc)) from exc
    except DataError as exc:
        if getattr(exc.orig, "pgcode", None) != "22003":
            raise
        raise SeriesRowError(index + 1, "价格、用量或计算后的成本超出可保存范围") from exc
    except IntegrityError as exc:
        raise SeriesRowError(index + 1, "所用资料已变更或编号冲突，请核对后重试") from exc


def batch_series_copy(db: Session, model, source_id: str, body) -> dict:
    source, root = lock_style_group(db, model, source_id)
    if source is None:
        raise SeriesSourceNotFound("复制来源不存在")
    if root is None or root.id != body.root_id:
        raise SeriesRootChanged("系列主体已变更，请刷新列表后重试")
    if source.id != root.id:
        source = db.get(model, source.id, with_for_update={"key_share": True}, populate_existing=True)

    is_jewelry = model is Jewelry
    source_bom = _source_bom(db, source)
    inherited_fields = (
        ("color", "structure_image") if is_jewelry else
        ("color", "spec", "plating_process", "size_tier", "buffer_ratio_override", "buffer_floor_override")
    )
    fee_fields = (
        ("wholesale_price", "retail_price", "handcraft_cost") if is_jewelry else
        ("wholesale_price", "purchase_cost", "plating_cost", "bead_cost", "assembly_cost")
    )
    defaults = {field: getattr(source, field) for field in (*inherited_fields, "image", "unit")}
    if body.inherit_fees:
        defaults.update({field: getattr(source, field) for field in fee_fields})

    rows = []
    prefixes = JEWELRY_CATEGORIES if is_jewelry else PART_CATEGORIES
    for index, row in enumerate(body.rows):
        with _row_errors(index):
            data = {**defaults, **row.model_dump(exclude_unset=True, exclude={"bom", "unit_confirmed"})}
            data["unit"] = _unit(data["unit"])
            if not is_jewelry:
                data["category"] = normalize_part_category(data["category"])
            if data["category"] not in prefixes:
                raise ValueError("请选择有效的类目")
            materials = _copy_materials(row, source_bom, _unit(source.unit), _unit(body.source_unit), data["unit"])
            rows.append((data, materials))

    created = [None] * len(rows)
    if is_jewelry:
        creation_order = range(len(rows))
    else:
        # Lock part counters in prefix order even if batches list categories in opposite order.
        creation_order = sorted(range(len(rows)), key=lambda i: prefixes[rows[i][0]["category"]])
    for index in creation_order:
        with _row_errors(index):
            data, _ = rows[index]
            created[index] = (create_jewelry_group_member(db, root.id, data) if is_jewelry
                              else create_part(db, {**data, "style_group": root.id}))
    for index, (item, (_, materials)) in enumerate(zip(created, rows)):
        with _row_errors(index):
            if is_jewelry:
                for part_id, quantity in materials.items():
                    set_bom(db, item.id, part_id, quantity)
            elif materials:
                set_part_bom_batch(db, item.id, [
                    {"child_part_id": part_id, "qty_per_unit": quantity}
                    for part_id, quantity in materials.items()
                ])
            else:
                recalc_part_unit_cost(db, item.id)

    root.style_group = root.id
    db.flush()
    if is_jewelry:
        attach_jewelry_costs(db, created)
    return {"root_id": root.id, "items": created}
