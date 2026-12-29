from datetime import datetime
from decimal import Decimal

import pytest

from api.deps import get_current_user
from main import app
from models.handcraft_order import HandcraftOrder, HandcraftJewelryItem
from models.jewelry import Jewelry
from models.material_production import MaterialProductionAllocation, OrderMaterialDemand
from models.order import Order, OrderItem, OrderItemLink, OrderTodoItem
from models.part import Part
from models.production_allocation import ProductionAllocation
from models.user import User


@pytest.fixture
def order_lines(db):
    db.add_all([Order(id="OR-1", customer_name="客户一"), Order(id="OR-2", customer_name="客户二"),
                Jewelry(id="SP-1", name="小珍珠耳环", unit="件"), Part(id="PJ-1", name="配件", unit="个")])
    db.flush()
    lines = [OrderItem(order_id=order_id, jewelry_id="SP-1", quantity=100, unit_price=1, customer_code="XH-031")
             for order_id in ["OR-1", "OR-1", "OR-2"]]
    db.add_all(lines)
    db.flush()
    return lines


def output(db, order_id, supplier, qty, *, received=0, unit="件", archived=False, jewelry_id="SP-1", part_id=None):
    if db.get(HandcraftOrder, order_id) is None:
        db.add(HandcraftOrder(id=order_id, supplier_name=supplier, status="processing",
                              archived_at=datetime(2026, 12, 8) if archived else None))
        db.flush()
    source = HandcraftJewelryItem(handcraft_order_id=order_id, jewelry_id=jewelry_id, part_id=part_id,
                                 qty=qty, received_qty=received, unit=unit, status="制作中")
    db.add(source)
    db.flush()
    return source


def share(db, line, source, qty):
    db.add(ProductionAllocation(order_item_id=line.id, handcraft_jewelry_item_id=source.id, quantity=qty))
    db.flush()


def progress(client, order_id="OR-1"):
    response = client.get(f"/api/orders/{order_id}/handcraft-progress")
    assert response.status_code == 200, response.text
    return response.json()


def totals(line):
    return tuple(Decimal(line[f"verified_{metric}_qty"]) for metric in ("allocated", "received", "loss", "pending"))


def test_receipt_lifecycle_updates_only_exact_order_line(client_real_get_db, db, order_lines):
    first, repeated, _ = order_lines
    xinhua = output(db, "HC-1", "欣华手工", 60)
    same_batch_other_output = output(db, "HC-1", "欣华手工", 12)
    xinyi = output(db, "HC-2", "新艺手工", 40)
    share(db, first, xinhua, 60)
    share(db, first, xinyi, 40)
    share(db, repeated, same_batch_other_output, 12)
    line_id, repeated_id, xinhua_id, xinyi_id = map(str, (first.id, repeated.id, xinhua.id, xinyi.id))
    db.commit()
    client = client_real_get_db

    def receive(supplier, source_id, qty):
        response = client.post("/api/handcraft-receipts/", json={
            "supplier_name": supplier, "items": [{"handcraft_jewelry_item_id": int(source_id), "qty": qty}],
        })
        assert response.status_code == 201, response.text
        return response.json()

    assert totals(progress(client)["lines"][line_id]) == (100, 0, 0, 100)
    first_receipt = receive("欣华手工", xinhua_id, 60)
    lines = progress(client)["lines"]
    assert totals(lines[line_id]) == (100, 60, 0, 40)
    assert lines[line_id]["waiting_suppliers"] == ["新艺手工"]
    assert Decimal(lines[line_id]["sources"][0]["pending_qty"]) == 0
    assert totals(lines[repeated_id]) == (12, 0, 0, 12)
    receipt_url = f"/api/handcraft-summary/output-sources/{xinhua_id}/receipts"
    records = client.get(receipt_url).json()
    assert records["total"] == 1 and records["items"][0]["receipt_id"] == first_receipt["id"]
    assert client.get(f"/api/handcraft-summary/output-sources/{same_batch_other_output.id}/receipts").json()["total"] == 0

    last_receipt = receive("新艺手工", xinyi_id, 40)
    assert totals(progress(client)["lines"][line_id]) == (100, 100, 0, 0)
    last_url = f"/api/handcraft-receipts/{last_receipt['id']}"
    updated = client.put(f"{last_url}/items/{last_receipt['items'][0]['id']}", json={"qty": 38})
    assert updated.status_code == 200, updated.text
    assert totals(progress(client)["lines"][line_id]) == (100, 98, 0, 2)
    assert client.delete(last_url).status_code == 204
    assert totals(progress(client)["lines"][line_id]) == (100, 60, 0, 40)
    receive("新艺手工", xinyi_id, 38)
    loss = client.post(f"/api/handcraft/HC-2/items/{xinyi_id}/confirm-loss", json={"item_type": "jewelry", "loss_qty": 2})
    assert loss.status_code == 200, loss.text
    assert totals(progress(client)["lines"][line_id]) == (100, 98, 2, 0)
    assert client.get("/api/handcraft/HC-1").json()["status"] == "processing"


@pytest.mark.parametrize("competing_claim", ["public", "other_order", "other_line", "material"])
def test_shared_sources_only_expose_batch_quantities(client, db, order_lines, competing_claim):
    first, repeated, other = order_lines
    if competing_claim == "material":
        # Also guard inconsistent historical rows where the direct share equals
        # the entire plan but a material share exists on the same output.
        first.jewelry_id = None
        first.part_id = "PJ-1"
        batch = output(db, "HC-1", "商家甲", 60, received=50, unit="个", jewelry_id=None, part_id="PJ-1")
        demand = OrderMaterialDemand(order_item_id=other.id, part_id="PJ-1", qty_per_unit=1, order_quantity=100, unit="个")
        db.add(demand)
        db.flush()
        db.add(MaterialProductionAllocation(demand_id=demand.id, handcraft_jewelry_item_id=batch.id, quantity=40))
        own = output(db, "HC-2", "商家乙", 40, received=30, unit="个", jewelry_id=None, part_id="PJ-1")
        assert progress(client, "OR-2")["lines"][str(other.id)]["sources"] == []
    else:
        batch = output(db, "HC-1", "商家甲", 100, received=50)
        if competing_claim != "public":
            share(db, other if competing_claim == "other_order" else repeated, batch, 40)
        own = output(db, "HC-2", "商家乙", 40, received=30)
    share(db, first, batch, 60)
    share(db, first, own, 40)
    result = progress(client)["lines"][str(first.id)]
    assert totals(result) == (40, 30, 0, 10)
    assert result["waiting_suppliers"] == ["商家乙"]
    shared = result["sources"][0]
    assert shared["attribution"] == "shared"
    assert Decimal(shared["received_qty"]) == 50
    assert Decimal(shared["allocated_qty"]) == 60
    assert shared["planned_qty"] == batch.qty


def test_historical_and_unit_warnings_keep_exact_sources_and_permissions(client, db, order_lines):
    first, repeated, other = order_lines
    archived = output(db, "HC-1", "已归档商家", 20, received=7, archived=True)
    wrong_unit = output(db, "HC-2", "单位待查商家", 10, received=5, unit="对")
    old = output(db, "HC-3", "旧关联商家", 11, received=11)
    output(db, "HC-4", "没有关联的同款商家", 10)
    old_part = output(db, "HC-5", "配件旧关联商家", 15, jewelry_id=None, part_id="PJ-1", unit="个")
    share(db, first, archived, 20)
    share(db, first, wrong_unit, 10)
    share(db, first, old, 11)
    todo = OrderTodoItem(order_id="OR-1", part_id="PJ-1", required_qty=15)
    db.add(todo)
    db.flush()
    db.add_all([OrderItemLink(order_id=other.order_id, handcraft_jewelry_item_id=old.id),
                OrderItemLink(order_todo_item_id=todo.id, handcraft_jewelry_item_id=old_part.id)])
    db.flush()

    def set_permissions(permissions):
        app.dependency_overrides[get_current_user] = lambda: User(username="limited", is_admin=False, permissions=permissions)

    receipt_url = f"/api/handcraft-summary/output-sources/{archived.id}/receipts"
    assert client.get(receipt_url).json() == {"total": 0, "items": []}
    set_permissions(["orders"])
    summary = progress(client)
    assert summary["has_unassigned_legacy"] is True
    assert summary["lines"][str(repeated.id)]["sources"] == []
    row = summary["lines"][str(first.id)]
    assert [source["attribution"] for source in row["sources"]] == ["verified", "unit", "legacy"]
    assert totals(row) == (20, 7, 0, 13)
    assert progress(client, other.order_id)["has_unassigned_legacy"] is True
    assert client.get(receipt_url).status_code == 403
    assert client.get("/api/orders/missing/handcraft-progress").status_code == 404
    set_permissions(["handcraft"])
    assert client.get("/api/orders/OR-1/handcraft-progress").status_code == 403
