from decimal import Decimal

import pytest

from models.bom import Bom
from models.inventory_log import InventoryLog
from models.jewelry import Jewelry
from models.material_production import OrderMaterialDemand
from models.order import Order, OrderItem, OrderTodoItem
from models.order_dedicated_material import OrderDedicatedMaterial
from models.order_fulfillment import CustomerShipment, StockReservation
from models.part import Part
from services.order_fulfillment import stock_balance


BASE = "/api/orders/OR-A/dedicated-materials"


@pytest.fixture
def records(db):
    db.add_all([Order(id="OR-A", customer_name="客户 A"), Order(id="OR-B", customer_name="客户 B"),
                Part(id="P001", name="金扣", unit="个"), Part(id="P002", name="金扣", unit="米"),
                Jewelry(id="J001", name="项链")])
    db.flush()
    db.add_all([Bom(id="BOM-A", jewelry_id="J001", part_id="P001", qty_per_unit=2),
                OrderItem(order_id="OR-A", jewelry_id="J001", quantity=10, unit_price=1),
                InventoryLog(item_type="part", item_id="P001", change_qty=100, reason="测试现货")])
    db.commit()


def test_crud_is_per_order_and_has_no_bom_stock_or_fulfillment_effect(client, db, records):
    assert client.get(BASE).json() == []
    result = client.post(BASE, json={"part_id": "P001", "quantity": 30, "note": "  加金扣  "})
    assert result.status_code == 201, result.text
    row = result.json()
    assert row == {"id": row["id"], "part_id": "P001", "part_name": "金扣", "unit": "个",
                   "quantity": "30", "note": "加金扣"}
    path = f"{BASE}/{row['id']}"
    assert client.get(BASE).json()[0]["part_id"] == "P001"
    assert client.get(BASE.replace("OR-A", "OR-B")).json() == []
    assert client.put(path.replace("OR-A", "OR-B"), json={"quantity": 1}).status_code == 404
    assert client.delete(path.replace("OR-A", "OR-B")).status_code == 404
    assert client.post(BASE, json={"part_id": "P001", "quantity": 99}).status_code == 400
    response = client.put(path, json={"quantity": "32.125", "note": " "})
    assert response.status_code == 200
    assert response.json()["note"] is None and Decimal(response.json()["quantity"]) == Decimal("32.125")
    assert Decimal(client.get(BASE).json()[0]["quantity"]) == Decimal("32.125")
    assert db.get(Order, "OR-A").status == "待生产"
    assert db.get(Bom, "BOM-A").qty_per_unit == 2
    assert db.query(OrderItem).count() == 1 and db.query(OrderTodoItem).count() == 0
    assert db.query(OrderMaterialDemand).count() == 0
    assert db.query(StockReservation).count() == db.query(CustomerShipment).count() == 0
    assert db.query(InventoryLog).count() == 1
    assert stock_balance(db, "part", "P001") == {"stock": 100, "public_available": 100, "reserved_total": 0}
    assert client.delete(path).status_code == 204
    assert client.get(BASE).json() == [] and stock_balance(db, "part", "P001")["public_available"] == 100


def test_search_returns_only_part_identity_and_distinguishes_same_name(client, records):
    path = "/api/orders/OR-A/dedicated-material-options"
    assert client.get(path, params={"q": " 金扣 "}).json() == [
        {"part_id": "P001", "part_name": "金扣", "unit": "个"}, {"part_id": "P002", "part_name": "金扣", "unit": "米"},
    ]
    assert client.get(path, params={"q": "p002"}).json()[0]["part_id"] == "P002"
    assert client.get(path, params={"q": "%"}).json() == []
    assert client.get(path.replace("OR-A", "missing"), params={"q": "金扣"}).status_code == 404


@pytest.mark.parametrize("quantity", [0, -1, "NaN", "0.00001", "10000000000"])
def test_rejects_invalid_quantities(client, db, records, quantity):
    assert client.post(BASE, json={"part_id": "P001", "quantity": quantity}).status_code == 422
    assert db.query(OrderDedicatedMaterial).count() == 0


def test_checks_part_and_note_and_preserves_registered_unit(client, db, records):
    assert client.post(BASE, json={"part_id": "unknown", "quantity": 3}).status_code == 400
    assert client.post(BASE, json={"part_id": "P001", "quantity": 3, "note": "x" * 501}).status_code == 422
    row = client.post(BASE, json={"part_id": "P001", "quantity": 3}).json()
    path = f"{BASE}/{row['id']}"
    assert client.put(path, json={"part_id": "P002", "quantity": 3}).status_code == 422
    db.get(Part, "P001").unit = "包"
    db.flush()
    assert client.put(path, json={"quantity": 5}).json()["unit"] == "个"


@pytest.mark.parametrize("status", ["已完成", "已取消"])
def test_closed_orders_keep_list_readonly(client, db, records, status):
    row = client.post(BASE, json={"part_id": "P001", "quantity": 3}).json()
    path = f"{BASE}/{row['id']}"
    db.get(Order, "OR-A").status = status
    db.flush()
    assert client.post(BASE, json={"part_id": "P002", "quantity": 1}).status_code == 400
    assert client.put(path, json={"quantity": 1}).status_code == 400
    assert client.delete(path).status_code == 400
    assert Decimal(client.get(BASE).json()[0]["quantity"]) == 3
