from concurrent.futures import ThreadPoolExecutor
from threading import Barrier

import pytest
from sqlalchemy.orm import Session

from models.handcraft_order import HandcraftOrder
from models.inventory_log import InventoryLog
from models.part import Part
from models.restock_request import RestockRequest
from services.handcraft_export import get_handcraft_export_payload
from time_utils import now_beijing


def _seed_part(db, part_id="PJ-X-00001", name="小圆环"):
    db.add(Part(id=part_id, name=name, category="小配件"))
    db.flush()


def _seed_handcraft(db, hc_id="HC-0001", supplier="王师傅"):
    db.add(HandcraftOrder(id=hc_id, supplier_name=supplier, status="pending"))
    db.flush()


def _seed_restock(db, hc_id="HC-0001", qty=None, note=None):
    rec = RestockRequest(
        part_id="PJ-X-00001", handcraft_order_id=hc_id, source="manual",
        shortfall_qty=qty, note=note,
    )
    db.add(rec)
    db.flush()
    return rec


def _registration(client, *items):
    return client.post("/api/restock-requests/registrations", json={"items": [
        {"request_id": request_id, "qty": qty, "expected_revision": revision}
        for request_id, qty, revision in items
    ]})


def test_post_restock_request_creates_pending(client, db):
    _seed_part(db)
    _seed_handcraft(db)

    resp = client.post("/api/restock-requests", json={
        "part_id": "PJ-X-00001",
        "handcraft_order_id": "HC-0001",
        "source": "picking",
    })

    assert resp.status_code == 200
    body = resp.json()
    assert body["status"] == "pending"
    assert body["source"] == "picking"
    assert body["part_id"] == "PJ-X-00001"
    assert body["handcraft_order_id"] == "HC-0001"


def test_post_restock_idempotent(client, db):
    _seed_part(db)
    _seed_handcraft(db)
    payload = {"part_id": "PJ-X-00001", "handcraft_order_id": "HC-0001", "source": "picking"}

    r1 = client.post("/api/restock-requests", json=payload).json()
    r2 = client.post("/api/restock-requests", json=payload).json()

    assert r1["id"] == r2["id"]


def test_post_restock_already_done_returns_400(client, db):
    _seed_part(db)
    _seed_handcraft(db)
    rec = _seed_restock(db, qty=5)
    assert client.patch(f"/api/restock-requests/{rec.id}", json={"status": "done"}).status_code == 200

    resp = client.post("/api/restock-requests", json={
        "part_id": "PJ-X-00001", "handcraft_order_id": "HC-0001", "source": "picking",
    })
    assert resp.status_code == 400
    assert "已为此手工单补过货" in resp.json()["detail"]


def test_post_restock_manual_persists_note(client, db):
    _seed_part(db)
    _seed_handcraft(db)
    resp = client.post("/api/restock-requests", json={
        "part_id": "PJ-X-00001", "handcraft_order_id": "HC-0001",
        "source": "manual", "note": "实物找不到",
    })

    assert resp.status_code == 200
    body = resp.json()
    assert body["source"] == "manual"
    assert body["note"] == "实物找不到"


@pytest.mark.parametrize("qty", [None, 0, 12.5])
def test_manual_restock_creates_with_shortfall_and_rejects_overwriting(client, db, qty):
    _seed_part(db)
    _seed_handcraft(db)
    payload = {
        "part_id": "PJ-X-00001", "handcraft_order_id": "HC-0001", "source": "manual",
        "shortfall_qty": qty, "note": "优先补这款", "reject_existing": True,
    }
    invalid = client.post("/api/restock-requests", json={**payload, "shortfall_qty": -1})
    assert invalid.status_code == 422
    assert client.get("/api/handcraft/HC-0001/restock-requests").json() == []

    created = client.post("/api/restock-requests", json=payload)
    assert created.status_code == 200
    assert created.json()["shortfall_qty"] == qty

    duplicate = client.post("/api/restock-requests", json={**payload, "shortfall_qty": 20, "note": "其他备注"})
    assert duplicate.status_code == 400
    assert "已在本单待补清单" in duplicate.json()["detail"]
    rows = client.get("/api/handcraft/HC-0001/restock-requests").json()
    assert [(row["source"], row["status"], row["shortfall_qty"], row["note"]) for row in rows] == [
        ("manual", "pending", qty, "优先补这款"),
    ]
    assert db.query(InventoryLog).count() == 0


def test_patch_completes_a_filled_shortfall_and_registers_it(client, db):
    _seed_part(db)
    _seed_handcraft(db)
    rec = _seed_restock(db, qty=5)

    resp = client.patch(f"/api/restock-requests/{rec.id}", json={"status": "done"})
    assert resp.status_code == 200
    assert resp.json()["status"] == "done"
    assert resp.json()["shortfall_qty"] == 0
    assert resp.json()["completed_at"] is not None
    assert client.get("/api/restock-requests/history").json()[0]["qty"] == 5

    again = client.patch(f"/api/restock-requests/{rec.id}", json={"status": "done"})
    assert again.status_code == 400


def test_delete_only_works_on_pending(client, db):
    _seed_part(db)
    _seed_handcraft(db)
    rec = client.post("/api/restock-requests", json={
        "part_id": "PJ-X-00001", "handcraft_order_id": "HC-0001", "source": "picking",
    }).json()

    resp = client.delete(f"/api/restock-requests/{rec['id']}")
    assert resp.status_code == 204

    rec2 = _seed_restock(db, qty=5)
    client.patch(f"/api/restock-requests/{rec2.id}", json={"status": "done"})
    resp = client.delete(f"/api/restock-requests/{rec2.id}")
    assert resp.status_code == 400
    assert "已补货" in resp.json()["detail"]


def test_register_partial_then_complete_only_the_confirmed_source(client, db):
    _seed_part(db, "PJ-X-00001")
    _seed_handcraft(db, "HC-0001")
    _seed_handcraft(db, "HC-0002", supplier="李师傅")
    wang = _seed_restock(db, qty=120, note="要亮金")
    li = _seed_restock(db, "HC-0002", qty=50, note="同上批规格")
    assert _registration(client, (wang.id, 40, 0)).status_code == 200

    summary = client.get("/api/restock-requests/summary").json()[0]
    assert summary["total_qty"] == 130
    assert [source["note"] for source in summary["sources"]] == ["要亮金", "同上批规格"]

    assert _registration(client, (wang.id, 25, 1)).json()[0]["shortfall_qty"] == 55
    # Retrying the same submission would still fit in the remaining shortage.
    assert _registration(client, (wang.id, 25, 1)).status_code == 400
    handcraft = client.get("/api/handcraft/HC-0001/restock-requests").json()[0]
    assert (handcraft["status"], handcraft["restocked_qty"], handcraft["shortfall_qty"]) == ("pending", 65, 55)
    assert get_handcraft_export_payload(db, "HC-0001")["shortage_rows"][0]["qty"] == 55
    batch = client.get("/api/restock-requests/history?handcraft_order_id=HC-0001&limit=1").json()[0]
    assert (batch["qty"], batch["remaining_qty"], batch["note"]) == (25, 55, "要亮金")

    assert _registration(client, (wang.id, 55, 2)).status_code == 200
    summary = client.get("/api/restock-requests/summary").json()[0]
    assert summary["total_qty"] == 50
    assert [(source["request_id"], source["note"]) for source in summary["sources"]] == [(li.id, "同上批规格")]
    history = client.get("/api/restock-requests/history?part_id=PJ-X-00001").json()
    assert [(row["qty"], row["remaining_qty"]) for row in history] == [(55, 0), (25, 55), (40, 80)]
    assert db.query(InventoryLog).count() == 0
    assert db.get(HandcraftOrder, "HC-0001").status == "pending"


def test_register_is_atomic_and_requires_a_filled_shortfall(client, db):
    _seed_part(db)
    _seed_handcraft(db)
    _seed_handcraft(db, "HC-0002")
    known = _seed_restock(db, qty=2)
    missing = _seed_restock(db, "HC-0002")

    resp = _registration(client, (known.id, 1, 0), (missing.id, 1, 0))
    assert resp.status_code == 400
    assert "请先在手工单填写差额" in resp.json()["detail"]
    assert client.patch(f"/api/restock-requests/{missing.id}", json={"status": "done"}).status_code == 400
    assert _registration(client, (known.id, 3, 0)).status_code == 400
    assert _registration(client, (known.id, 1, 0), (known.id, 1, 0)).status_code == 400
    assert _registration(client, (known.id, 0, 0)).status_code == 422
    assert _registration(client, (known.id, 0.00001, 0)).status_code == 422
    assert client.get("/api/restock-requests/history").json() == []
    assert client.get("/api/restock-requests/summary").json()[0]["total_qty"] == 2

    assert client.put(f"/api/restock-requests/{missing.id}/shortfall", json={"shortfall_qty": 0.125}).status_code == 200
    assert _registration(client, (known.id, 2, 0), (missing.id, 0.125, 1)).status_code == 200
    assert client.get("/api/restock-requests/summary").json() == []


@pytest.mark.parametrize("second_qty", [4, 7], ids=["duplicate", "would-overfill"])
def test_concurrent_registrations_for_the_same_revision_only_apply_once(client_real_get_db, engine, second_qty):
    with Session(engine) as db:
        _seed_part(db)
        _seed_handcraft(db)
        request_id = _seed_restock(db, qty=10).id
        db.commit()
    barrier = Barrier(2)

    def submit(qty):
        barrier.wait(timeout=5)
        return _registration(client_real_get_db, (request_id, qty, 0))

    with ThreadPoolExecutor(max_workers=2) as executor:
        responses = list(executor.map(submit, [4, second_qty]))
    assert sorted(response.status_code for response in responses) == [200, 400]
    history = client_real_get_db.get("/api/restock-requests/history").json()
    assert len(history) == 1
    summary = client_real_get_db.get("/api/restock-requests/summary").json()[0]
    assert summary["total_qty"] == 10 - history[0]["qty"]


def test_summary_endpoint_aggregates_by_part(client, db):
    _seed_part(db, "PJ-X-00001", name="小圆环")
    _seed_part(db, "PJ-X-00002", name="银扣头")
    _seed_handcraft(db, "HC-0001")
    _seed_handcraft(db, "HC-0002")
    client.post("/api/restock-requests", json={
        "part_id": "PJ-X-00001", "handcraft_order_id": "HC-0001", "source": "picking",
    })
    client.post("/api/restock-requests", json={
        "part_id": "PJ-X-00001", "handcraft_order_id": "HC-0002", "source": "picking",
    })
    client.post("/api/restock-requests", json={
        "part_id": "PJ-X-00002", "handcraft_order_id": "HC-0001", "source": "picking",
    })

    body = client.get("/api/restock-requests/summary").json()
    by_part = {row["part_id"]: row for row in body}
    assert by_part["PJ-X-00001"]["source_count"] == 2
    assert by_part["PJ-X-00002"]["source_count"] == 1


def test_history_endpoint_keeps_legacy_completion_metadata(client, db):
    _seed_part(db)
    _seed_handcraft(db)
    rec = _seed_restock(db, qty=8, note="旧备注")
    rec.status = "done"
    rec.completed_at = now_beijing()
    db.flush()

    body = client.get("/api/restock-requests/history").json()
    assert len(body) == 1
    assert body[0]["id"] == rec.id
    assert body[0]["is_legacy"] is True
    assert body[0]["qty"] == 8
    assert body[0]["remaining_qty"] is None
    assert body[0]["note"] == "旧备注"
    assert body[0]["completed_at"] is not None


def test_list_restock_for_handcraft_endpoint(client, db):
    _seed_part(db, "PJ-X-00001")
    _seed_part(db, "PJ-X-00002")
    _seed_handcraft(db, "HC-0001")
    _seed_handcraft(db, "HC-0002")

    client.post("/api/restock-requests", json={
        "part_id": "PJ-X-00001", "handcraft_order_id": "HC-0001", "source": "picking",
    })
    client.post("/api/restock-requests", json={
        "part_id": "PJ-X-00002", "handcraft_order_id": "HC-0001", "source": "manual", "note": "x",
    })
    client.post("/api/restock-requests", json={
        "part_id": "PJ-X-00001", "handcraft_order_id": "HC-0002", "source": "picking",
    })

    body = client.get("/api/handcraft/HC-0001/restock-requests").json()
    assert len(body) == 2
    assert {r["part_id"] for r in body} == {"PJ-X-00001", "PJ-X-00002"}
    for row in body:
        assert row["handcraft_order_id"] == "HC-0001"


def test_put_shortfall_sets_and_clears(client, db):
    _seed_part(db)
    _seed_handcraft(db)
    rec = client.post("/api/restock-requests", json={
        "part_id": "PJ-X-00001", "handcraft_order_id": "HC-0001", "source": "picking",
    }).json()

    resp = client.put(f"/api/restock-requests/{rec['id']}/shortfall", json={"shortfall_qty": 7})
    assert resp.status_code == 200
    assert resp.json()["shortfall_qty"] == 7

    resp = client.put(f"/api/restock-requests/{rec['id']}/shortfall", json={"shortfall_qty": None})
    assert resp.status_code == 200
    assert resp.json()["shortfall_qty"] is None


def test_put_shortfall_400_when_done(client, db):
    _seed_part(db)
    _seed_handcraft(db)
    rec = _seed_restock(db, qty=6)
    client.patch(f"/api/restock-requests/{rec.id}", json={"status": "done"})

    resp = client.put(f"/api/restock-requests/{rec.id}/shortfall", json={"shortfall_qty": 5})
    assert resp.status_code == 400
    assert "不可修改差额" in resp.json()["detail"]


def test_put_shortfall_rejects_negative(client, db):
    _seed_part(db)
    _seed_handcraft(db)
    rec = client.post("/api/restock-requests", json={
        "part_id": "PJ-X-00001", "handcraft_order_id": "HC-0001", "source": "picking",
    }).json()

    resp = client.put(f"/api/restock-requests/{rec['id']}/shortfall", json={"shortfall_qty": -1})
    assert resp.status_code == 422
