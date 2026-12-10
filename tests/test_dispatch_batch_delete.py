import pytest

from models.handcraft_order import HandcraftPickingRecord, HandcraftPickingWeight
from models.inventory_log import InventoryLog
from models.order import Order, OrderTodoItem
from services.order_todo import create_link
from services.part import create_part


@pytest.mark.parametrize(
    ("order_type", "rows_key", "link_key"),
    [("handcraft", "parts", "handcraft_part_item_id"), ("plating", "items", "plating_order_item_id")],
)
def test_batch_delete_validates_all_rows_before_deleting(client, db, order_type, rows_key, link_key):
    parts = [create_part(db, {"name": name, "category": "小配件"}) for name in ("铜扣", "银扣", "圆环")]
    create_url = f"/api/{order_type}/"
    payload = {rows_key: [{"part_id": part.id, "qty": 5} for part in parts]}
    response = client.post(create_url, json={**payload, "supplier_name": "加工厂 A"})
    assert response.status_code == 201
    order_id = response.json()["id"]
    rows_url = f"{create_url}{order_id}/{rows_key}"
    ids = [row["id"] for row in client.get(rows_url).json()]
    first, second, last = ids

    other = client.post(create_url, json={**payload, "supplier_name": "加工厂 B"})
    assert other.status_code == 201
    other_id = other.json()["id"]
    other_rows_url = f"{create_url}{other_id}/{rows_key}"
    other_ids = [row["id"] for row in client.get(other_rows_url).json()]

    db.add(Order(id="OR-BATCH", customer_name="测试客户"))
    db.flush()
    todo = OrderTodoItem(order_id="OR-BATCH", part_id=parts[1].id, required_qty=5)
    db.add(todo)
    db.flush()
    link = create_link(db, {"order_todo_item_id": todo.id, link_key: second})
    if order_type == "handcraft":
        for item_id, part in zip(ids, parts):
            db.add(HandcraftPickingRecord(handcraft_order_id=order_id, handcraft_part_item_id=item_id, part_id=part.id))
            db.add(HandcraftPickingWeight(handcraft_order_id=order_id, part_item_id=item_id, atom_part_id=part.id, weight=1))
    db.flush()

    batch_url = f"{rows_url}/batch-delete"
    linked = client.post(batch_url, json={"item_ids": [first, second]})
    assert linked.status_code == 400
    assert "关联" in linked.json()["detail"]
    assert [row["id"] for row in client.get(rows_url).json()] == ids
    if order_type == "handcraft":
        assert db.query(HandcraftPickingRecord).count() == 3

    db.delete(link)
    db.flush()
    for selected in (ids, [first, other_ids[0]]):
        response = client.post(batch_url, json={"item_ids": selected})
        assert response.status_code == 400
        assert [row["id"] for row in client.get(rows_url).json()] == ids

    response = client.post(batch_url, json={"item_ids": [first, first, second]})
    assert response.status_code == 204
    assert [row["id"] for row in client.get(rows_url).json()] == [last]
    assert [row["id"] for row in client.get(other_rows_url).json()] == other_ids
    assert db.query(InventoryLog).count() == 0
    if order_type == "handcraft":
        assert db.query(HandcraftPickingRecord).one().handcraft_part_item_id == last
        assert db.query(HandcraftPickingWeight).one().part_item_id == last

    sent = client.post(f"{create_url}{other_id}/supplement-and-send")
    assert sent.status_code == 200
    assert sent.json()["order"]["status"] == "processing"
    rejected = client.post(f"{other_rows_url}/batch-delete", json={"item_ids": other_ids[:2]})
    assert rejected.status_code == 400
    assert "pending" in rejected.json()["detail"]
    assert [row["id"] for row in client.get(other_rows_url).json()] == other_ids
