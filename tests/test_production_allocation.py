"""Use only the isolated PostgreSQL selected by tests/conftest.py."""
from decimal import Decimal

import pytest

from models.bom import Bom
from models.handcraft_order import HandcraftOrder, HandcraftJewelryItem, HandcraftPartItem
from models.inventory_log import InventoryLog
from models.jewelry import Jewelry
from models.order import Order, OrderItem, OrderItemLink, OrderTodoItem, OrderTodoBatch, OrderTodoBatchJewelry
from models.part import Part
from models.plating_order import PlatingOrder, PlatingOrderItem
from models.production_allocation import ProductionAllocation, ProductionLinkConversion
from models.production_loss import ProductionLoss
from services.production_allocation import order_production, production_uses, replace_order_source
from services.order import update_order_item, delete_order_item, delete_order, update_order_status
from services.plating import update_plating_item, delete_plating_item, delete_plating_order
from services.handcraft import update_handcraft_jewelry, delete_handcraft_jewelry, delete_handcraft_order
from services.order_todo import create_link, batch_link, create_batch
from services.production_loss import confirm_plating_loss


@pytest.fixture
def fixture(db):
    db.add_all([Part(id="raw", name="原色扣头", unit="个"), Part(id="gold", name="金色扣头", unit="个"),
                Jewelry(id="necklace", name="项链", unit="条"),
                Order(id="OR-1", customer_name="甲"), Order(id="OR-2", customer_name="乙"),
                PlatingOrder(id="EP-1", supplier_name="电镀商"), HandcraftOrder(id="HC-1", supplier_name="手工商")])
    db.flush()
    lines = [OrderItem(order_id="OR-1", part_id="gold", quantity=100, unit_price=1),
             OrderItem(order_id="OR-1", part_id="gold", quantity=30, unit_price=1),
             OrderItem(order_id="OR-2", part_id="gold", quantity=100, unit_price=1),
             OrderItem(order_id="OR-1", jewelry_id="necklace", quantity=50, unit_price=1)]
    plating = PlatingOrderItem(plating_order_id="EP-1", part_id="raw", receive_part_id="gold", qty=150)
    jewelry = HandcraftJewelryItem(handcraft_order_id="HC-1", jewelry_id="necklace", qty=60, unit="条")
    output_part = HandcraftJewelryItem(handcraft_order_id="HC-1", part_id="gold", qty=40, unit="个")
    input_part = HandcraftPartItem(handcraft_order_id="HC-1", part_id="gold", qty=60)
    db.add_all([*lines, plating, jewelry, output_part, input_part])
    db.flush()
    return {"lines": lines, "plating": plating, "jewelry": jewelry, "output_part": output_part, "input_part": input_part}


def view(db, f, kind="plating"):
    return production_uses(db, kind, "EP-1" if kind == "plating" else "HC-1")[0]


def save(db, f, quantities, order="OR-1", kind="plating", source=None, revision=None):
    source = source or (f["plating"] if kind == "plating" else f["jewelry"])
    sources = production_uses(db, kind, "EP-1" if kind == "plating" else "HC-1")
    current = next(row for row in sources if row["source_item_id"] == source.id)
    return replace_order_source(db, order, kind, source.id, revision or current["revision"],
                                [{"order_item_id": line.id, "quantity": qty} for line, qty in quantities])


def test_plating_receipt_check_stays_pending_until_loss_closes_the_source(client, db, fixture):
    item = fixture["plating"]
    item.qty = 30
    db.flush()
    save(db, fixture, [(fixture["lines"][0], 30)])
    assert view(db, fixture)["receipt_check"]["pending_receipt"] is None  # not dispatched
    parent = db.get(PlatingOrder, "EP-1")
    parent.status = "processing"
    item.received_qty = 25
    db.flush()
    confirm_plating_loss(db, parent.id, item.id, 2)
    assert view(db, fixture)["receipt_check"] == {
        "pending_receipt": 3, "production_shortfall": None, "customer_shortfall": None, "customer_order_count": 1,
    }
    confirm_plating_loss(db, parent.id, item.id, 3)
    assert parent.status == "completed"
    assert item.received_qty == 30  # physical 25 + confirmed losses 5
    log_before = [(row.id, row.change_qty) for row in db.query(InventoryLog).order_by(InventoryLog.id)]
    data = client.get("/api/orders/OR-1/production").json()
    settled = next(row for row in data["sources"] if row["source_type"] == "plating")
    assert settled["product_id"] == "gold" and settled["received"] == 25 and settled["loss"] == 5
    assert settled["receipt_check"] == {
        "pending_receipt": None, "production_shortfall": 5, "customer_shortfall": 5, "customer_order_count": 1,
    }
    assert [(r.order_item_id, r.quantity) for r in db.query(ProductionAllocation)] == [(fixture["lines"][0].id, 30)]
    assert [(row.id, row.change_qty) for row in db.query(InventoryLog).order_by(InventoryLog.id)] == log_before


@pytest.mark.parametrize("other_share, actual, expected_customer_gap", [(40, 85, 15), (20, 90, 0), (20, 105, 0)])
def test_receipt_check_compares_total_customer_shares_without_splitting_receipts(
        db, fixture, other_share, actual, expected_customer_gap):
    item = fixture["plating"]
    item.qty = 100
    db.flush()
    a, _, b, _ = fixture["lines"]
    save(db, fixture, [(a, 60)])
    save(db, fixture, [(b, other_share)], order="OR-2")
    db.get(PlatingOrder, "EP-1").status = "completed"
    item.received_qty = actual
    db.flush()
    for order_id in ("OR-1", "OR-2"):
        settled = next(s for s in order_production(db, order_id)["sources"] if s["source_type"] == "plating")
        assert settled["receipt_check"] == {
            "pending_receipt": None, "production_shortfall": max(100 - actual, 0),
            "customer_shortfall": expected_customer_gap, "customer_order_count": 2,
        }
        assert {r["order_id"]: r["quantity"] for r in settled["allocations"]} == {"OR-1": 60, "OR-2": other_share}


def test_receipt_check_does_not_infer_legacy_gaps_or_treat_archive_as_completed(db, fixture):
    from datetime import datetime

    item = fixture["output_part"]
    item.customer_name = "历史客户"
    item.received_qty = 25
    parent = db.get(HandcraftOrder, "HC-1")
    parent.status = "processing"
    parent.archived_at = datetime(2026, 11, 24)
    db.flush()
    def check():
        return next(row["receipt_check"] for row in production_uses(db, "handcraft", "HC-1")
                    if row["source_item_id"] == item.id)
    assert check() == {"pending_receipt": None, "production_shortfall": None, "customer_shortfall": None,
                       "customer_order_count": 0}
    parent.status = "completed"
    db.flush()
    assert check() == {"pending_receipt": None, "production_shortfall": 15, "customer_shortfall": None,
                       "customer_order_count": 0}


def test_exact_lines_and_other_customer_protected(db, fixture):
    a, a2, b, _ = fixture["lines"]
    save(db, fixture, [(b, 60)], order="OR-2")
    result = save(db, fixture, [(a, 70), (a2, 20)])
    assert result["allocated"] == 150
    assert result["public_unallocated"] == 0
    with pytest.raises(ValueError, match="容量"):
        save(db, fixture, [(a, 71), (a2, 20)])
    assert db.query(ProductionAllocation).count() == 3
    save(db, fixture, [(a, 10), (a2, 0)])
    result = view(db, fixture)
    assert [(r["order_item_id"], r["quantity"]) for r in result["allocations"]] == [(b.id, 60), (a.id, 10)]
    assert result["public_unallocated"] == 80
    assert db.query(InventoryLog).count() == 0
    assert fixture["plating"].received_qty == 0


def test_target_matching_not_input_and_no_upstream_implicit_link(db, fixture):
    data = order_production(db, "OR-1")
    plating = next(s for s in data["sources"] if s["source_type"] == "plating")
    assert plating["product_id"] == "gold"
    assert plating["input_part_id"] == "raw"
    assert all(s["source_type"] == "plating" or s["source_item_id"] != fixture["input_part"].id or s["product_type"] != "part" or s["planned"] == 40 for s in data["sources"])
    with pytest.raises(ValueError, match="不匹配"):
        save(db, fixture, [(fixture["lines"][3], 10)])
    assert db.query(ProductionAllocation).count() == 0


def test_handcraft_same_name_different_id_cannot_match(client, db, fixture):
    db.get(Part, "raw").name = db.get(Part, "gold").name
    wrong = OrderItem(order_id="OR-2", part_id="raw", quantity=40, unit_price=1)
    db.add(wrong)
    db.flush()
    item = fixture["output_part"]
    with pytest.raises(ValueError, match="不包含产出 gold"):
        only_raw_order = Order(id="OR-Y", customer_name="仅 Y")
        db.add(only_raw_order)
        db.flush()
        db.add(OrderItem(order_id=only_raw_order.id, part_id="raw", quantity=40, unit_price=1))
        db.flush()
        create_link(db, {"order_id": only_raw_order.id, "handcraft_jewelry_item_id": item.id})
    target = next(s for s in production_uses(db, "handcraft", "HC-1") if s["source_item_id"] == item.id)
    body = {"source_type": "handcraft", "source_item_id": item.id, "revision": target["revision"],
            "allocations": [{"order_item_id": wrong.id, "quantity": 10}]}
    assert client.post("/api/orders/OR-2/production/batch", json={"sources": [body]}).status_code == 400
    body["allocations"][0]["order_item_id"] = fixture["lines"][2].id
    assert client.post("/api/orders/OR-2/production/batch", json={"sources": [body]}).status_code == 200
    assert db.query(OrderItemLink).count() == 0


def test_plating_batch_prefers_receive_id_and_keeps_each_customers_share(client, db, fixture):
    raw_line = OrderItem(order_id="OR-1", part_id="raw", quantity=50, unit_price=1)
    fallback = PlatingOrderItem(plating_order_id="EP-1", part_id="raw", qty=10)
    db.add_all([raw_line, fallback])
    db.flush()

    def body(item, line, qty):
        source = next(s for s in production_uses(db, "plating", "EP-1") if s["source_item_id"] == item.id)
        return {"source_type": "plating", "source_item_id": item.id, "revision": source["revision"],
                "allocations": [{"order_item_id": line.id, "quantity": qty}]}

    gold = fixture["plating"]
    a, _, b, _ = fixture["lines"]
    path = "/api/orders/{}/production/batch"
    assert client.post(path.format("OR-1"), json={"sources": [body(gold, raw_line, 10)]}).status_code == 400
    assert client.post(path.format("OR-1"), json={"sources": [body(gold, a, 70), body(fallback, raw_line, 10)]}).status_code == 200
    assert client.post(path.format("OR-2"), json={"sources": [body(gold, b, 50)]}).status_code == 200
    assert client.post(path.format("OR-1"), json={"sources": [body(gold, a, 50)]}).status_code == 200
    source = view(db, fixture)
    assert {row["order_id"]: row["quantity"] for row in source["allocations"]} == {"OR-1": 50, "OR-2": 50}
    assert source["public_unallocated"] == 50
    assert gold.received_qty == 0 and db.query(InventoryLog).count() == 0


@pytest.mark.parametrize("kind", ["plating", "handcraft"])
def test_manual_conversion_is_atomic_and_preserves_trace(client, db, fixture, kind):
    item = fixture["plating" if kind == "plating" else "jewelry"]
    line = fixture["lines"][0 if kind == "plating" else 3]
    if kind == "plating":
        todo = OrderTodoItem(order_id="OR-1", part_id="gold", required_qty=100)
        db.add(todo)
        db.flush()
        link = create_link(db, {"order_todo_item_id": todo.id, "plating_order_item_id": item.id})
    else:
        link = create_link(db, {"order_id": "OR-1", "handcraft_jewelry_item_id": item.id})
    link_id, todo_id = link.id, link.order_todo_item_id
    source = view(db, fixture, kind)
    assert source["legacy_order_links"][0]["can_convert"]
    assert source["public_unallocated"] is None and source["allocations"] == []
    path = f"/api/orders/OR-1/production/legacy/{link_id}"
    body = {"source_type": kind, "source_item_id": item.id, "revision": source["revision"],
            "allocations": [{"order_item_id": line.id, "quantity": 0}]}
    for qty in (0, 101):
        body["allocations"][0]["quantity"] = qty
        assert client.put(path, json=body).status_code == 400
        assert db.get(OrderItemLink, link_id) is not None
        assert db.get(ProductionLinkConversion, link_id) is None
        assert db.query(ProductionAllocation).count() == 0
    body["allocations"][0]["quantity"] = 17
    response = client.put(path, json=body)
    assert response.status_code == 200, response.text
    source = view(db, fixture, kind)
    assert source["legacy_order_links"] == [] and source["public_unallocated"] == item.qty - 17
    assert source["legacy_conversions"][0]["order_id"] == "OR-1"
    audit = db.get(ProductionLinkConversion, link_id)
    assert db.get(OrderItemLink, link_id) is None and audit.order_todo_item_id == todo_id
    assert audit.confirmed_allocations == [{"order_item_id": line.id, "material_part_id": None, "quantity": "17"}]
    assert audit.converted_by == "test-admin" and item.received_qty == 0 and db.query(InventoryLog).count() == 0
    body["revision"] = source["revision"]
    body["allocations"][0]["quantity"] = 0
    assert client.post("/api/orders/OR-1/production/batch", json={"sources": [body]}).status_code == 200
    assert view(db, fixture, kind)["legacy_conversions"][0]["link_id"] == link_id


def test_plating_legacy_todo_can_convert_to_current_bom_demand(client, db, fixture):
    item = fixture["plating"]
    line = fixture["lines"][3]
    db.add_all([Bom(id="BOM-conversion", jewelry_id=line.jewelry_id, part_id="gold", qty_per_unit=Decimal("0.5")),
                OrderTodoItem(order_id=line.order_id, part_id="gold", required_qty=25)])
    # No direct gold purchase on this order: the target only occurs in the BOM.
    db.delete(fixture["lines"][0])
    db.delete(fixture["lines"][1])
    db.flush()
    todo = db.query(OrderTodoItem).filter_by(order_id=line.order_id).one()
    link = create_link(db, {"order_todo_item_id": todo.id, "plating_order_item_id": item.id})
    preview = order_production(db, line.order_id)
    source = next(s for s in preview["sources"] if s["source_type"] == "plating")
    assert source["legacy_order_links"][0]["can_convert"]
    demand = preview["materials"][0]
    assert demand["legacy_claim"]
    response = client.put(f"/api/orders/{line.order_id}/production/legacy/{link.id}", json={
        "source_type": "plating", "source_item_id": item.id, "revision": source["revision"],
        "allocations": [{"order_item_id": line.id, "material_part_id": "gold", "quantity": "12.5",
                         "demand_revision": demand["demand_revision"]}],
    })
    assert response.status_code == 200, response.text
    result = view(db, fixture)
    assert result["allocations"][0]["material_part_id"] == "gold"
    assert result["public_unallocated"] == Decimal("137.5")


@pytest.mark.parametrize("reason", ["completed", "archived", "received", "wrong_order", "module_permission"])
def test_ineligible_old_link_stays_readonly(client, db, fixture, reason):
    from api.deps import get_current_user
    from main import app
    from types import SimpleNamespace

    item = fixture["jewelry"]
    parent = db.get(HandcraftOrder, item.handcraft_order_id)
    order_id = "OR-2" if reason == "wrong_order" else "OR-1"
    link = OrderItemLink(order_id=order_id, handcraft_jewelry_item_id=item.id)
    db.add(link)
    if reason == "completed":
        parent.status = "completed"
    elif reason == "archived":
        parent.archived_at = parent.created_at
    elif reason == "received":
        item.status = "已收回"
    if reason != "module_permission":
        db.flush()
        assert not view(db, fixture, "handcraft")["legacy_order_links"][0]["can_convert"]
    db.flush()
    body = {"source_type": "handcraft", "source_item_id": item.id, "revision": view(db, fixture, "handcraft")["revision"],
            "allocations": [{"order_item_id": fixture["lines"][3].id, "quantity": 17}]}
    path = f"/api/orders/{order_id}/production/legacy/{link.id}"
    if reason == "module_permission":
        previous = app.dependency_overrides[get_current_user]
        app.dependency_overrides[get_current_user] = lambda: SimpleNamespace(is_admin=False, permissions=["orders", "plating"])
        try:
            assert client.put(path, json=body).status_code == 403
            assert client.post("/api/orders/OR-1/production/batch", json={"sources": [body]}).status_code == 403
        finally:
            app.dependency_overrides[get_current_user] = previous
    else:
        assert client.put(path, json=body).status_code == 400
    assert db.get(OrderItemLink, link.id) is not None and db.query(ProductionLinkConversion).count() == 0


@pytest.mark.parametrize("qty", [-1, "NaN", "Infinity", "0.00001", "1.5", "10000000000"])
def test_invalid_quantity_never_writes(db, fixture, qty):
    with pytest.raises(ValueError):
        save(db, fixture, [(fixture["lines"][0], qty)])
    assert db.query(ProductionAllocation).count() == 0


def test_duplicate_and_cross_order_payload_rejected_atomically(db, fixture):
    a, _, b, _ = fixture["lines"]
    for values in [[(a, 1), (a, 2)], [(a, 1), (b, 2)]]:
        with pytest.raises(ValueError):
            save(db, fixture, values)
        assert db.query(ProductionAllocation).count() == 0


def test_all_source_types_share_order_demand_limit(db, fixture):
    a = fixture["lines"][0]
    save(db, fixture, [(a, 80)])
    with pytest.raises(ValueError, match="订单明细"):
        save(db, fixture, [(a, 21)], kind="handcraft", source=fixture["output_part"])
    save(db, fixture, [(a, 20)], kind="handcraft", source=fixture["output_part"])
    assert order_production(db, "OR-1")["lines"][0]["allocated"] == 100


def test_stale_revision_and_empty_replace(db, fixture):
    a = fixture["lines"][0]
    revision = view(db, fixture)["revision"]
    result = save(db, fixture, [(a, 10)])
    db.expire_all()
    assert result["revision"] == view(db, fixture)["revision"]
    with pytest.raises(ValueError, match="刷新"):
        save(db, fixture, [(a, 20)], revision=revision)
    save(db, fixture, [])
    assert db.query(ProductionAllocation).count() == 0


@pytest.mark.parametrize("legacy", ["link", "batch", "manual"])
def test_legacy_source_not_guessed_or_double_claimed(db, fixture, legacy):
    if legacy == "link":
        db.add(OrderItemLink(order_id="OR-1", handcraft_jewelry_item_id=fixture["jewelry"].id))
    elif legacy == "batch":
        batch = OrderTodoBatch(order_id="OR-1")
        db.add(batch)
        db.flush()
        db.add(OrderTodoBatchJewelry(batch_id=batch.id, jewelry_id="necklace", quantity=10,
                                   handcraft_jewelry_item_id=fixture["jewelry"].id))
    else:
        fixture["jewelry"].customer_name = "手填客户"
    db.flush()
    assert view(db, fixture, "handcraft")["legacy_claim"]
    with pytest.raises(ValueError, match="旧关联"):
        save(db, fixture, [(fixture["lines"][3], 10)], kind="handcraft")
    assert db.query(ProductionAllocation).count() == 0


def test_legacy_demand_blocks_new_source_even_on_another_row(db, fixture):
    batch = OrderTodoBatch(order_id="OR-1", handcraft_order_id="HC-1")
    db.add(batch)
    db.flush()
    db.add(OrderTodoBatchJewelry(batch_id=batch.id, jewelry_id="necklace", quantity=10))
    db.flush()
    with pytest.raises(ValueError, match="旧生产安排"):
        save(db, fixture, [(fixture["lines"][3], 10)], kind="handcraft")


def test_new_source_blocks_old_single_and_batch_links(db, fixture):
    a, _, b, _ = fixture["lines"]
    save(db, fixture, [(a, 10)])
    todo = OrderTodoItem(order_id="OR-2", part_id="gold", required_qty=10)
    db.add(todo)
    db.flush()
    with pytest.raises(ValueError, match="旧整行"):
        create_link(db, {"order_todo_item_id": todo.id, "plating_order_item_id": fixture["plating"].id})
    with pytest.raises(ValueError, match="旧整行"):
        batch_link(db, "OR-2", plating_order_item_ids=[fixture["plating"].id])
    with pytest.raises(ValueError, match="混用"):
        create_batch(db, "OR-1", [("necklace", 5)])


def test_old_plating_match_uses_return_target(db, fixture):
    todo = OrderTodoItem(order_id="OR-1", part_id="gold", required_qty=10)
    db.add(todo)
    db.flush()
    link = create_link(db, {"order_todo_item_id": todo.id, "plating_order_item_id": fixture["plating"].id})
    assert link.order_todo_item_id == todo.id


def test_order_and_plating_mutations_guard_allocations(db, fixture):
    a = fixture["lines"][0]
    save(db, fixture, [(a, 50)])
    for change in [lambda: update_order_item(db, "OR-1", a.id, {"quantity": 49}),
                   lambda: delete_order_item(db, "OR-1", a.id), lambda: delete_order(db, "OR-1"),
                   lambda: update_order_status(db, "OR-1", "已取消"),
                   lambda: update_plating_item(db, "EP-1", fixture["plating"].id, {"qty": 49}),
                   lambda: update_plating_item(db, "EP-1", fixture["plating"].id, {"receive_part_id": None}),
                   lambda: update_plating_item(db, "EP-1", fixture["plating"].id, {"unit": "米"}),
                   lambda: delete_plating_item(db, "EP-1", fixture["plating"].id),
                   lambda: delete_plating_order(db, "EP-1")]:
        with pytest.raises(ValueError):
            change()
    assert fixture["plating"].qty == 150
    assert fixture["plating"].receive_part_id == "gold"
    assert a.quantity == 100
    assert db.query(InventoryLog).count() == 0
    update_plating_item(db, "EP-1", fixture["plating"].id, {"qty": 160})
    update_order_item(db, "OR-1", a.id, {"quantity": 80})


def test_handcraft_output_edit_and_delete_guards(db, fixture):
    save(db, fixture, [(fixture["lines"][3], 20)], kind="handcraft")
    for change in [lambda: update_handcraft_jewelry(db, "HC-1", fixture["jewelry"].id, {"qty": 19}),
                   lambda: update_handcraft_jewelry(db, "HC-1", fixture["jewelry"].id, {"customer_name": "覆盖"}),
                   lambda: delete_handcraft_jewelry(db, "HC-1", fixture["jewelry"].id),
                   lambda: delete_handcraft_order(db, "HC-1")]:
        with pytest.raises(ValueError):
            change()
    assert fixture["jewelry"].customer_name is None


def test_receipts_and_losses_do_not_become_own_stock_or_shipments(db, fixture):
    save(db, fixture, [(fixture["lines"][0], 50)])
    fixture["plating"].received_qty = 80
    db.add_all([ProductionLoss(order_id="EP-1", order_type="plating", item_id=fixture["plating"].id,
                               item_type="plating_item", part_id="raw", loss_qty=5),
                ProductionLoss(order_id="EP-1", order_type="plating", item_id=fixture["plating"].id,
                               item_type="plating_item", part_id="raw", loss_qty=10)])
    db.flush()
    result = view(db, fixture)
    assert result["received"] == 65
    assert result["loss"] == 15
    assert result["risk"]
    assert result["allocated"] == 50
    assert fixture["lines"][0].quantity == 100
    assert db.query(InventoryLog).count() == 0


@pytest.mark.parametrize("state", ["completed", "archived", "cancelled_order"])
def test_readonly_history_keeps_trace(db, fixture, state):
    a = fixture["lines"][0]
    save(db, fixture, [(a, 50)])
    if state == "completed":
        db.get(PlatingOrder, "EP-1").status = "completed"
    elif state == "archived":
        from time_utils import now_beijing
        db.get(PlatingOrder, "EP-1").archived_at = now_beijing()
    else:
        db.get(Order, "OR-1").status = "已取消"
    db.flush()
    assert order_production(db, "OR-1")["sources"][0]["allocations"][0]["quantity"] == 50
    with pytest.raises(ValueError):
        save(db, fixture, [(a, 40)])


def test_api_contract_and_validation(client, db, fixture):
    response = client.get("/api/orders/OR-1/production")
    assert response.status_code == 200
    source = next(s for s in response.json()["sources"] if s["source_type"] == "plating")
    payload = {"source_type": "plating", "source_item_id": fixture["plating"].id,
               "revision": source["revision"], "allocations": [{"order_item_id": fixture["lines"][0].id, "quantity": 50}]}
    assert client.put("/api/orders/OR-1/production", json=payload).status_code == 200
    assert client.get("/api/plating/EP-1/production-uses").json()[0]["allocations"][0]["order_id"] == "OR-1"
    assert client.get("/api/handcraft/HC-1/production-uses").status_code == 200
    assert client.put("/api/orders/OR-1/production", json=payload).status_code == 400
    payload["allocations"][0]["quantity"] = "NaN"
    assert client.put("/api/orders/OR-1/production", json=payload).status_code == 422


def test_concurrent_customers_cannot_overallocate_shared_output(db, engine, fixture):
    from concurrent.futures import ThreadPoolExecutor
    from threading import Barrier
    from sqlalchemy.orm import Session
    from sqlalchemy import text

    a, _, b, _ = fixture["lines"]
    item_id, a_id, b_id = fixture["plating"].id, a.id, b.id
    revision = view(db, fixture)["revision"]
    db.commit()  # Independent transactions must be able to see the fixtures.
    barrier = Barrier(2)

    def allocate(order_id, line_id):
        with Session(engine) as session:
            session.execute(text("SET LOCAL statement_timeout = '10s'"))
            barrier.wait(timeout=10)
            try:
                replace_order_source(session, order_id, "plating", item_id, revision,
                                     [{"order_item_id": line_id, "quantity": 100}])
                session.commit()
                return "saved"
            except ValueError as error:
                session.rollback()
                assert "刷新" in str(error)
                return "rejected"

    with ThreadPoolExecutor(max_workers=2) as pool:
        futures = [pool.submit(allocate, "OR-1", a_id), pool.submit(allocate, "OR-2", b_id)]
        assert sorted(f.result(timeout=15) for f in futures) == ["rejected", "saved"]
    db.expire_all()
    assert sum(row.quantity for row in db.query(ProductionAllocation).all()) == 100


def test_concurrent_sources_share_one_order_line_limit(db, engine, fixture):
    from concurrent.futures import ThreadPoolExecutor
    from threading import Barrier
    from sqlalchemy.orm import Session
    from sqlalchemy import text

    line_id = fixture["lines"][0].id
    fixture["output_part"].qty = 100
    db.flush()
    sources = [("plating", fixture["plating"].id, view(db, fixture)["revision"]),
               ("handcraft", fixture["output_part"].id, production_uses(db, "handcraft", "HC-1")[1]["revision"])]
    db.commit()
    barrier = Barrier(2)

    def allocate(source):
        with Session(engine) as session:
            session.execute(text("SET LOCAL statement_timeout = '10s'"))
            barrier.wait(timeout=10)
            try:
                replace_order_source(session, "OR-1", *source,
                                     [{"order_item_id": line_id, "quantity": 80}])
                session.commit()
                return "saved"
            except ValueError as error:
                session.rollback()
                assert "订单明细" in str(error)
                return "rejected"

    with ThreadPoolExecutor(max_workers=2) as pool:
        futures = [pool.submit(allocate, source) for source in sources]
        assert sorted(f.result(timeout=15) for f in futures) == ["rejected", "saved"]
    db.expire_all()
    assert sum(row.quantity for row in db.query(ProductionAllocation).all()) == 80


def test_permissions_follow_existing_modules(client, fixture):
    from main import app
    from api.deps import get_current_user
    from models.user import User
    app.dependency_overrides[get_current_user] = lambda: User(id=123, username="no-access", permissions=[], is_admin=False)
    for url in ["/api/orders/OR-1/production", "/api/plating/EP-1/production-uses", "/api/handcraft/HC-1/production-uses"]:
        assert client.get(url).status_code == 403


def test_units_are_not_silently_converted(db, fixture):
    fixture["plating"].unit = "米"
    db.flush()
    assert view(db, fixture)["unit_mismatch"]
    with pytest.raises(ValueError, match="单位"):
        save(db, fixture, [(fixture["lines"][0], 10)])
    assert db.query(ProductionAllocation).count() == 0


def test_unit_change_on_product_does_not_prevent_releasing_old_plan(db, fixture):
    save(db, fixture, [(fixture["lines"][0], 10)])
    db.get(Part, "gold").unit = "米"
    db.flush()
    with pytest.raises(ValueError, match="单位"):
        save(db, fixture, [(fixture["lines"][0], 11)])
    save(db, fixture, [(fixture["lines"][0], 0)])
    assert db.query(ProductionAllocation).count() == 0
