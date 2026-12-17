from concurrent.futures import ThreadPoolExecutor
from threading import Barrier

import pytest
from sqlalchemy import inspect, text

from api.deps import get_current_user
from database import ensure_schema_compat
from main import app
from models.user import User


def _create(client, kind, **fields):
    response = client.post(f"/api/{kind}/", json=fields)
    assert response.status_code == 201, response.text
    return response.json()


def _path(kind, item):
    return f"/api/{kind}/{item['id']}/batch-series-copy"


def _body(preview, *rows, **options):
    return {
        "root_id": preview["root"]["id"], "source_unit": preview["source"]["unit"],
        "rows": list(rows), **options,
    }


def _material(part, qty):
    return {"part_id": part["id"], "qty_per_unit": qty}


def test_jewelry_series_copies_selected_member_data_and_independent_bom(client_real_get_db):
    client = client_real_get_db
    white = _create(client, "parts", name="白珠", category="珠子")
    black = _create(client, "parts", name="黑珠", category="珠子")
    root = _create(client, "jewelries", name="奶白项链", category="项链", unit="条", image="white.jpg")
    client.put(f"/api/bom/{root['id']}/{white['id']}", json={"qty_per_unit": 1}).raise_for_status()
    root_url = _path("jewelries", root)
    preview = client.get(root_url).json()
    assert preview["source"]["style_group"] is None
    assert preview["bom"][0]["part_id"] == white["id"]
    first = client.post(root_url, json=_body(preview, {
        "name": "曜石黑项链", "category": "项链", "image": "black.jpg", "handcraft_cost": 3,
        "retail_price": 0, "wholesale_price": 19, "bom": [],
    }))
    assert first.status_code == 201, first.text
    member = first.json()["items"][0]
    client.put(f"/api/bom/{member['id']}/{black['id']}", json={"qty_per_unit": 2}).raise_for_status()
    client.post(f"/api/inventory/jewelry/{member['id']}/add", json={"qty": 12, "reason": "入库"}).raise_for_status()

    member_url = _path("jewelries", member)
    preview = client.get(member_url).json()
    assert preview["root"] == {"id": root["id"], "name": root["name"]}
    assert preview["source"]["image"] == "black.jpg"
    assert preview["bom"] == [{"part_id": black["id"], "name": "黑珠", "unit": None, "qty_per_unit": 2}]
    payload = _body(preview, {
        "name": "黑珠手链", "category": "手链", "bom": [_material(black, "2.125")],
        "wholesale_price": None,
    }, {
        "name": "黑珠耳饰", "category": "耳饰", "unit": "对", "image": None, "bom": [],
    })
    response = client.post(member_url, json=payload)
    assert response.status_code == 201, response.text
    bracelet, earrings = response.json()["items"]
    assert {bracelet["style_group"], earrings["style_group"]} == {root["id"]}
    assert bracelet["image"] == "black.jpg" and earrings["image"] is None
    assert bracelet["retail_price"] == 0 and bracelet["wholesale_price"] is None
    assert bracelet["total_cost"] == 3 and earrings["wholesale_price"] == 19
    assert earrings["category"] == "耳饰" and earrings["unit"] == "对"
    assert client.get(f"/api/inventory/jewelry/{bracelet['id']}").json()["current"] == 0
    assert client.get(f"/api/inventory/jewelry/{bracelet['id']}/log").json() == []
    client.put(f"/api/bom/{member['id']}/{black['id']}", json={"qty_per_unit": 8}).raise_for_status()
    assert client.get(f"/api/bom/{bracelet['id']}").json()[0]["qty_per_unit"] == 2.125
    assert client.get(f"/api/bom/{earrings['id']}").json() == []


def test_jewelry_copy_continues_legacy_member_numbers_in_row_order(client_real_get_db):
    client = client_real_get_db
    root = _create(client, "jewelries", name="系列主体", category="项链", unit="条")
    legacy = client.post(f"/api/jewelries/{root['id']}/siblings", json={"name": "原同款"})
    assert legacy.status_code == 201, legacy.text
    member = legacy.json()
    assert member["id"] == f"{root['id']}-A"

    path = _path("jewelries", member)
    response = client.post(path, json=_body(client.get(path).json(), {
        "name": member["name"], "category": "手链", "bom": [],
    }, {
        "name": "另一款", "category": "耳饰", "bom": [],
    }))
    assert response.status_code == 201, response.text
    assert [(item["id"], item["name"]) for item in response.json()["items"]] == [
        (f"{root['id']}-B", "原同款"), (f"{root['id']}-C", "另一款"),
    ]
    legacy = client.post(f"/api/jewelries/{root['id']}/siblings", json={})
    assert legacy.status_code == 201, legacy.text
    assert legacy.json()["id"] == f"{root['id']}-D"


def test_part_series_keeps_variant_relationships_and_recalculates_costs(client_real_get_db):
    client = client_real_get_db
    parent = _create(client, "parts", name="链条", category="链条", unit="米")
    variant = client.post(f"/api/parts/{parent['id']}/create-variant", json={"color_code": "G", "spec": "45cm"}).json()
    variant_url = _path("parts", variant)
    preview = client.get(variant_url).json()
    assert preview["root"]["id"] == variant["id"] and preview["bom"] == []
    response = client.post(variant_url, json=_body(preview, {
        "name": variant["name"], "category": "链条", "bom": [], "purchase_cost": 2, "wholesale_price": 0,
    }, inherit_fees=False))
    assert response.status_code == 201, response.text
    independent = response.json()["items"][0]
    assert independent["parent_part_id"] is None and independent["style_group"] == variant["id"]
    assert independent["spec"] == "45cm" and independent["color"] == "金色"
    assert independent["unit_cost"] == 2 and independent["wholesale_price"] == 0
    variants = client.get(f"/api/parts/{parent['id']}/variants").json()
    assert [(row["id"], row["parent_part_id"]) for row in variants] == [(variant["id"], parent["id"])]
    assert client.get(f"/api/parts/{parent['id']}").json()["style_group"] is None
    assert client.get(f"/api/parts/{independent['id']}/cost-logs").json() == []

    combo = _create(client, "parts", name="珠串", category="珠子", unit="条", wholesale_price=10)
    client.post(f"/api/parts/{combo['id']}/bom", json={"child_part_id": independent["id"], "qty_per_unit": 3}).raise_for_status()
    client.patch(f"/api/parts/{combo['id']}", json={"assembly_cost": 5}).raise_for_status()
    combo_url = _path("parts", combo)
    preview = client.get(combo_url).json()
    response = client.post(combo_url, json=_body(preview, {
        "name": "改量珠串", "category": "线材", "unit": None, "unit_confirmed": True,
        "bom": [_material(independent, 4)],
    }, {
        "name": "无用料珠串", "category": "扣具", "bom": [], "purchase_cost": 7, "assembly_cost": None,
    }))
    assert response.status_code == 201, response.text
    with_bom, no_bom = response.json()["items"]
    assert with_bom["is_composite"] and with_bom["unit_cost"] == 13
    assert with_bom["unit"] is None and with_bom["assembly_cost"] == 5 and with_bom["wholesale_price"] == 10
    assert not no_bom["is_composite"] and no_bom["unit_cost"] == 7 and no_bom["assembly_cost"] is None
    rows = client.get(f"/api/parts/{with_bom['id']}/bom").json()
    assert [(item["child_part_id"], item["qty_per_unit"]) for item in rows] == [(independent["id"], 4)]
    client.post(f"/api/parts/{combo['id']}/bom", json={"child_part_id": independent["id"], "qty_per_unit": 2}).raise_for_status()
    assert client.get(f"/api/parts/{with_bom['id']}").json()["unit_cost"] == 13
    assert {with_bom["style_group"], no_bom["style_group"]} == {combo["id"]}


@pytest.mark.parametrize("bad_row, status", [
    ({"name": " "}, 422),
    ({"category": "非法类目"}, 400),
    ({"unit": None}, 400),  # same missing unit on source and target still requires confirmation
    ({"bom": [{"part_id": "WRONG", "qty_per_unit": 1}]}, 400),
    ({"bom": [{"part_id": "PJ-00001", "qty_per_unit": "0.00001"}]}, 422),
])
def test_invalid_row_reports_position_and_does_not_form_series(client_real_get_db, bad_row, status):
    client = client_real_get_db
    source = _create(client, "jewelries", name="未归组饰品", category="项链")
    part = _create(client, "parts", name="扣子", category="扣具")
    client.put(f"/api/bom/{source['id']}/{part['id']}", json={"qty_per_unit": 1}).raise_for_status()
    path = _path("jewelries", source)
    preview = client.get(path).json()
    row = {"name": "新品", "category": "项链", "bom": [_material(part, 1)], "unit_confirmed": True}
    invalid = {**row, **bad_row}
    if bad_row == {"unit": None}:
        invalid["unit_confirmed"] = False
    result = client.post(path, json=_body(preview, row, invalid))
    assert result.status_code == status, result.text
    detail = result.json()["detail"]
    if status == 400:
        assert detail["row"] == 2
    else:
        assert detail[0]["loc"][:3] == ["body", "rows", 1]
    assert [(j["id"], j["style_group"]) for j in client.get("/api/jewelries/").json()] == [(source["id"], None)]


def test_cost_failure_after_creation_rolls_back_records_and_bom(client_real_get_db, engine):
    client = client_real_get_db
    material = _create(client, "parts", name="高成本配件", category="珠子")
    client.post("/api/parts/batch-update-costs", json={"updates": [
        {"part_id": material["id"], "field": "purchase_cost", "value": 90000000000},
    ]}).raise_for_status()
    source = _create(client, "parts", name="未归组组合件", category="线材", unit="条")
    client.post(f"/api/parts/{source['id']}/bom", json={"child_part_id": material["id"], "qty_per_unit": 1}).raise_for_status()
    path = _path("parts", source)
    preview = client.get(path).json()
    row = {"name": "新组合件", "category": "线材", "bom": [_material(material, 1)]}
    response = client.post(path, json=_body(preview, row, {**row, "bom": [_material(material, 2)]}))
    assert response.status_code == 400 and response.json()["detail"]["row"] == 2, response.text
    assert {p["id"] for p in client.get("/api/parts/").json()} == {source["id"], material["id"]}
    assert client.get(path).json()["source"]["style_group"] is None
    with engine.connect() as conn:
        assert conn.scalar(text("SELECT count(*) FROM part_bom")) == 1


def test_concurrent_batches_share_root_and_use_unique_ids(client_real_get_db):
    client = client_real_get_db
    source = _create(client, "parts", name="配件主体", category="链条", unit="米")
    path = _path("parts", source)
    preview = client.get(path).json()
    gate = Barrier(2)

    def save(categories):
        rows = [{"name": category + "新品", "category": category, "bom": []} for category in categories]
        gate.wait(timeout=10)
        return client.post(path, json=_body(preview, *rows))

    with ThreadPoolExecutor(max_workers=2) as pool:
        results = list(pool.map(save, [("吊坠", "链条"), ("链条", "吊坠")]))
    assert all(result.status_code == 201 for result in results), [r.text for r in results]
    items = [item for result in results for item in result.json()["items"]]
    assert len({item["id"] for item in items}) == 4
    assert {item["style_group"] for item in client.get("/api/parts/").json()} == {source["id"]}


def test_stale_preview_rejects_changed_source_unit(client_real_get_db):
    client = client_real_get_db
    part = _create(client, "parts", name="用料", category="扣具")
    source = _create(client, "jewelries", name="原饰品", category="项链", unit="条")
    client.put(f"/api/bom/{source['id']}/{part['id']}", json={"qty_per_unit": 1}).raise_for_status()
    path = _path("jewelries", source)
    preview = client.get(path).json()
    client.patch(f"/api/jewelries/{source['id']}", json={"unit": "个"}).raise_for_status()
    response = client.post(path, json=_body(preview, {
        "name": "新品", "category": "项链", "unit": "对", "unit_confirmed": True, "bom": [_material(part, 1)],
    }))
    assert response.status_code == 400
    assert "来源单位已变更" in response.json()["detail"]["message"]


def test_deleting_part_series_root_promotes_member_and_rejects_stale_preview(client_real_get_db):
    client = client_real_get_db
    source = _create(client, "parts", name="原配件", category="珠子")
    path = _path("parts", source)
    preview = client.get(path).json()
    row = {"name": "新品", "category": "珠子", "bom": []}
    first = client.post(path, json=_body(preview, row, row))
    assert first.status_code == 201, first.text
    first_member, second_member = first.json()["items"]
    member_url = _path("parts", second_member)
    before_delete = client.get(member_url).json()
    assert client.delete(f"/api/parts/{source['id']}").status_code == 204
    assert client.get(member_url).json()["root"]["id"] == first_member["id"]
    assert client.post(member_url, json=_body(before_delete, row)).status_code == 409


def test_jewelry_series_can_copy_whole_bom_without_exposing_material_details(client_real_get_db):
    client = client_real_get_db
    source = _create(client, "jewelries", name="原饰品", category="项链", unit="条")
    material = _create(client, "parts", name="用料", category="扣具")
    client.put(f"/api/bom/{source['id']}/{material['id']}", json={"qty_per_unit": 2}).raise_for_status()
    path = _path("jewelries", source)
    app.dependency_overrides[get_current_user] = lambda: User(is_admin=False, permissions=["jewelries"])
    preview_response = client.get(path)
    assert preview_response.status_code == 200, preview_response.text
    preview = preview_response.json()
    assert preview["has_bom"] and not preview["can_edit_bom"] and preview["bom"] == []
    row = {"name": "新品", "category": "项链", "bom": None}
    assert client.post(path, json=_body(preview, {**row, "bom": [_material(material, 4)]})).status_code == 403
    assert client.post(path, json=_body(preview, {**row, "unit": "个"})).status_code == 400
    response = client.post(path, json=_body(preview, row, {**row, "bom": []}))
    assert response.status_code == 201, response.text
    with_bom, without_bom = response.json()["items"]
    assert client.post(f"/api/jewelries/{source['id']}/copy", json={"name": "独立副本"}).status_code == 201
    app.dependency_overrides[get_current_user] = lambda: User(is_admin=False, permissions=["parts"])
    assert client.get(path).status_code == 403
    assert client.get(f"/api/bom/{with_bom['id']}").json()[0]["qty_per_unit"] == 2
    assert client.get(f"/api/bom/{without_bom['id']}").json() == []


def test_existing_part_table_gets_nullable_indexed_style_group(engine):
    with engine.begin() as conn:
        conn.execute(text("ALTER TABLE part DROP COLUMN style_group"))
        conn.execute(text("INSERT INTO part (id, name) VALUES ('old-part', '既有配件')"))
    ensure_schema_compat(engine)
    ensure_schema_compat(engine)
    with engine.begin() as conn:
        assert "ix_part_style_group" in {index["name"] for index in inspect(conn).get_indexes("part")}
        assert conn.execute(text("SELECT style_group FROM part WHERE id='old-part'")).one() == (None,)
        conn.execute(text("DELETE FROM part WHERE id='old-part'"))
