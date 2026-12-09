from datetime import datetime
from decimal import Decimal

import pytest

from api.deps import get_current_user
from main import app
from models.handcraft_order import HandcraftJewelryItem, HandcraftOrder, HandcraftPartItem
from models.inventory_log import InventoryLog
from models.jewelry import Jewelry
from models.order import Order, OrderItem, OrderItemLink
from models.order_fulfillment import CustomerShipment, StockReservation
from models.order_sample_source import OrderSampleSource
from models.part import Part
from models.plating_order import PlatingOrder, PlatingOrderItem
from models.production_loss import ProductionLoss
from models.user import User
from services.order_fulfillment import stock_balance


ORDER_PATH = "/api/orders/OR-SAMPLE-A"
RECORDS = f"{ORDER_PATH}/sample-sources"
OPTIONS = f"{ORDER_PATH}/sample-source-options"


@pytest.fixture
def outputs(db):
    db.add_all([
        Order(id="OR-SAMPLE-A", customer_name="A"), Order(id="OR-SAMPLE-B", customer_name="B"),
        Jewelry(id="J-FINAL", name="量产项链", unit="条"), Jewelry(id="J-SAMPLE", name="打样项链", unit="条"),
        Part(id="P-RAW", name="原色扣", unit="个"), Part(id="P-GOLD", name="金色扣", unit="个"),
        HandcraftOrder(id="HC-SAMPLE", status="completed", archived_at=datetime(2026, 11, 24), supplier_name="手工作坊"),
        PlatingOrder(id="EP-SAMPLE", status="processing", supplier_name="电镀作坊"),
    ])
    db.flush()
    jewelry = HandcraftJewelryItem(handcraft_order_id="HC-SAMPLE", jewelry_id="J-SAMPLE", qty=5, received_qty=5, unit="条")
    handcraft_part = HandcraftJewelryItem(handcraft_order_id="HC-SAMPLE", part_id="P-GOLD", qty=7, received_qty=2, unit="个")
    all_loss = HandcraftJewelryItem(handcraft_order_id="HC-SAMPLE", jewelry_id="J-SAMPLE", qty=1, received_qty=1, unit="条")
    planned = HandcraftJewelryItem(handcraft_order_id="HC-SAMPLE", jewelry_id="J-SAMPLE", qty=2, received_qty=0, unit="条")
    plating = PlatingOrderItem(plating_order_id="EP-SAMPLE", part_id="P-RAW", receive_part_id="P-GOLD", qty=5,
                               received_qty=Decimal("4.625"), unit="个")
    legacy = PlatingOrderItem(plating_order_id="EP-SAMPLE", part_id="P-RAW", qty=3, received_qty=1, unit="个")
    db.add_all([jewelry, handcraft_part, all_loss, planned, plating, legacy,
                HandcraftPartItem(handcraft_order_id="HC-SAMPLE", part_id="P-RAW", qty=3, received_qty=3),
                OrderItem(order_id="OR-SAMPLE-A", jewelry_id="J-FINAL", quantity=100, unit_price=1),
                InventoryLog(item_type="jewelry", item_id="J-SAMPLE", change_qty=100, reason="隔离测试")])
    db.flush()
    db.add_all([
        ProductionLoss(order_type="handcraft", item_type="handcraft_jewelry", order_id="HC-SAMPLE", item_id=jewelry.id, loss_qty=2),
        ProductionLoss(order_type="handcraft", item_type="handcraft_jewelry", order_id="HC-SAMPLE", item_id=all_loss.id, loss_qty=1),
        ProductionLoss(order_type="plating", item_type="plating_item", order_id="EP-SAMPLE", item_id=plating.id, loss_qty=1.5),
    ])
    db.commit()
    return jewelry, handcraft_part, all_loss, planned, plating, legacy


def search(client, source_type, q):
    response = client.get(OPTIONS, params={"source_type": source_type, "q": q})
    assert response.status_code == 200, response.text
    return response.json()


def payload(option, **extra):
    return {**{field: option[field] for field in ("source_type", "source_item_id", "revision")}, **extra}


def test_candidates_are_exact_received_outputs_not_inputs_plans_or_losses(client, outputs):
    jewelry, handcraft_part, _, _, plating, legacy = outputs
    handcraft = search(client, "handcraft", " HC-SAMPLE ")
    assert [(r["source_item_id"], r["product_id"], Decimal(r["received"])) for r in handcraft] == [
        (jewelry.id, "J-SAMPLE", 3), (handcraft_part.id, "P-GOLD", 2),
    ]
    assert search(client, "handcraft", "P-RAW") == []
    assert search(client, "handcraft", "打样项链") == [handcraft[0]]
    assert search(client, "handcraft", "%") == []
    assert search(client, "plating", "P-RAW")[0]["source_item_id"] == legacy.id
    assert len(search(client, "plating", "P-RAW")) == 1
    [gold] = search(client, "plating", "P-GOLD")
    assert gold["source_item_id"] == plating.id
    assert gold["product_id"] == "P-GOLD" and Decimal(gold["received"]) == Decimal("3.125")


def test_request_traces_sample_without_counting_it_or_claiming_stock(client, db, outputs):
    production_before = client.get(f"{ORDER_PATH}/production").json()
    [option] = search(client, "handcraft", "J-SAMPLE")
    response = client.post(RECORDS, json=payload(option, note="  客户确认第一版  "))
    assert response.status_code == 201, response.text
    record = response.json()
    assert record["source_state"] == "current" and record["note"] == "客户确认第一版"
    assert record["product_id"] == "J-SAMPLE" and Decimal(record["received"]) == 3
    assert client.post(RECORDS, json=payload(option)).status_code == 400
    assert client.get(RECORDS).json() == [record]
    other = RECORDS.replace("OR-SAMPLE-A", "OR-SAMPLE-B")
    assert client.get(other).json() == []
    assert client.patch(f"{other}/{record['id']}", json={"note": "改"}).status_code == 404
    assert client.delete(f"{other}/{record['id']}").status_code == 404
    # It is a reference, so another order may independently reference that same sample.
    assert client.post(other, json=payload(option)).status_code == 201

    path = f"{RECORDS}/{record['id']}"
    assert client.patch(path, json={"note": "改备注"}).json() == {**record, "note": "改备注"}
    assert client.patch(path, json={"source_item_id": 99}).status_code == 422
    assert client.get(f"{ORDER_PATH}/production").json() == production_before
    assert db.get(Order, "OR-SAMPLE-A").status == "待生产"
    assert db.query(OrderItemLink).count() == db.query(StockReservation).count() == db.query(CustomerShipment).count() == 0
    assert db.query(InventoryLog).count() == 1
    assert stock_balance(db, "jewelry", "J-SAMPLE") == {"stock": 100, "reserved_total": 0, "public_available": 100}
    assert client.delete(path).status_code == 204
    assert client.get(RECORDS).json() == [] and len(client.get(other).json()) == 1


def test_revalidates_actual_and_preserves_snapshot_after_source_changes(client, db, outputs):
    jewelry, _, all_loss, planned, plating, _ = outputs
    [option] = search(client, "handcraft", "J-SAMPLE")
    for invalid in (all_loss, planned):
        response = client.post(RECORDS, json=payload(option, source_item_id=invalid.id))
        assert response.status_code == 400 and "没有实际回收" in response.json()["detail"]
    jewelry.received_qty = 4
    db.flush()
    assert client.post(RECORDS, json=payload(option)).status_code == 400
    assert client.get(RECORDS).json() == []
    [updated] = search(client, "handcraft", "J-SAMPLE")
    assert client.post(RECORDS, json=payload(updated)).status_code == 201
    jewelry.received_qty = 2
    db.flush()
    row = client.get(RECORDS).json()[0]
    assert row["source_state"] == "reduced" and Decimal(row["received"]) == 2

    [gold] = search(client, "plating", "P-GOLD")
    assert client.post(RECORDS, json=payload(gold)).status_code == 201
    plating.receive_part_id = None
    db.flush()
    first, second = client.get(RECORDS).json()
    assert first == row
    assert second["source_state"] == "unavailable" and second["product_id"] == "P-GOLD"
    db.delete(plating)
    db.flush()
    assert client.get(RECORDS).json()[1] == second
    assert db.get(OrderSampleSource, second["id"]).plating_item_id is None


@pytest.mark.parametrize("status", ["已完成", "已取消"])
def test_closed_orders_preserve_readonly_trace(client, db, outputs, status):
    option = search(client, "handcraft", "J-SAMPLE")[0]
    record = client.post(RECORDS, json=payload(option)).json()
    db.get(Order, "OR-SAMPLE-A").status = status
    db.flush()
    path = f"{RECORDS}/{record['id']}"
    assert client.patch(path, json={"note": "不允许"}).status_code == 400
    assert client.delete(path).status_code == 400
    assert client.post(RECORDS, json=payload(search(client, "plating", "P-GOLD")[0])).status_code == 400
    assert client.get(RECORDS).json() == [record]


def test_source_permissions_control_discovery_and_live_links(client, outputs):
    option = search(client, "handcraft", "J-SAMPLE")[0]
    record = client.post(RECORDS, json=payload(option)).json()
    previous = app.dependency_overrides[get_current_user]
    try:
        app.dependency_overrides[get_current_user] = lambda: User(is_admin=False, permissions=["orders", "plating"])
        assert client.get(OPTIONS, params={"source_type": "handcraft", "q": "HC-SAMPLE"}).status_code == 403
        assert len(search(client, "plating", "EP-SAMPLE")) == 2
        assert client.post(RECORDS, json=payload(option)).status_code == 403
        assert client.get(RECORDS).json() == [{**record, "source_state": "snapshot"}]
        app.dependency_overrides[get_current_user] = lambda: User(is_admin=False, permissions=["handcraft"])
        assert client.get(RECORDS).status_code == 403
    finally:
        app.dependency_overrides[get_current_user] = previous
