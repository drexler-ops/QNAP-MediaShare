"""Delete / archive from the viewer or a selection: own files at once, others via the owner's approval."""
import pytest
from fastapi.testclient import TestClient

from app.main import create_app

from .test_api import login
from .test_workflow import make_file


@pytest.fixture
def client(session, users):
    with TestClient(create_app()) as c:
        yield c


@pytest.fixture
def files(session, users):
    alex, sam = users["Alex"], users["Sam"]
    a = make_file(session, "Alex/a.jpg", alex, b"a")
    b = make_file(session, "Alex/b.jpg", alex, b"b")
    c = make_file(session, "Sam/c.jpg", sam, b"c")
    session.commit()
    return a, b, c


def browse_ids(client, **params):
    return {x["id"] for x in client.get("/api/items", params=params).json()["items"]}


def test_own_files_go_at_once_others_need_approval(client, files):
    a, b, c = files
    login(client, "Alex")
    r = client.post("/api/items/remove", json={"item_ids": [a.item_id, c.item_id], "action": "delete", "note": "blurry"}).json()
    assert r["done"] == [a.item_id] and r["requested"] == [c.item_id]
    assert client.get("/api/quarantine").json()["items"][0]["item"]["id"] == a.item_id  # own file: straight to quarantine

    login(client, "Sam")
    rows = client.get("/api/pending").json()["to_approve"]
    assert [(x["item"]["id"], x["designation"], x["note"], x["marked_by"]) for x in rows] == [(c.item_id, "deletion", "blurry", "Alex")]
    client.post("/api/decisions/approve", json={"ids": [rows[0]["decision_id"]]})
    assert {x["item"]["id"] for x in client.get("/api/quarantine").json()["items"]} == {a.item_id, c.item_id}


def test_archive_hides_without_moving_and_owner_approves(client, files):
    a, b, c = files
    login(client, "Alex")
    r = client.post("/api/items/remove", json={"item_ids": [b.item_id, c.item_id], "action": "archive"}).json()
    assert r["done"] == [b.item_id] and r["requested"] == [c.item_id]
    assert browse_ids(client) == {a.item_id, c.item_id}  # c still visible until Sam approves
    assert browse_ids(client, archived="only") == {b.item_id}
    got = client.get("/api/items", params={"archived": "only"}).json()["items"][0]
    assert got["archived"] and got["primary"]["status"] == "active" and got["primary"]["path"] == "Alex/b.jpg"

    login(client, "Sam")
    row = client.get("/api/pending").json()["to_approve"][0]
    assert row["designation"] == "archive"
    client.post("/api/decisions/approve", json={"ids": [row["decision_id"]]})
    assert c.item_id not in browse_ids(client)

    # the owner can unarchive; someone else who didn't archive it cannot
    login(client, "Alex")
    assert client.post("/api/items/unarchive", json={"item_ids": [c.item_id]}).status_code == 200  # Alex archived it
    login(client, "Sam")
    assert client.post("/api/items/unarchive", json={"item_ids": [b.item_id]}).status_code == 403
    login(client, "Alex")
    assert client.post("/api/items/unarchive", json={"item_ids": [b.item_id]}).json()["done"] == [b.item_id]
    assert browse_ids(client) == {a.item_id, b.item_id, c.item_id}


def test_rejected_and_repeated_requests(client, files):
    a, b, c = files
    login(client, "Alex")
    client.post("/api/items/remove", json={"item_ids": [c.item_id], "action": "delete"})
    again = client.post("/api/items/remove", json={"item_ids": [c.item_id], "action": "delete"}).json()
    assert again["skipped"][0]["error"] == "already waiting for approval"
    assert client.get("/api/items", params={"status": "pending_delete"}).json()["total"] == 1

    login(client, "Sam")
    row = client.get("/api/pending").json()["to_approve"][0]
    client.post("/api/decisions/reject", json={"ids": [row["decision_id"]]})
    assert c.item_id in browse_ids(client)
    assert client.get("/api/items", params={"status": "pending_delete"}).json()["total"] == 0


def test_adjust_time_shifts_own_files_and_survives_rereading(client, files, session):
    from datetime import datetime

    from app.models import File
    a, b, c = files
    for f in (a, b, c):
        session.get(File, f.id).taken_at = datetime(2008, 4, 15, 3, 0)
    session.commit()
    login(client, "Alex")
    r = client.post("/api/items/adjust-time", json={"item_ids": [a.item_id, c.item_id], "shift_seconds": 12 * 3600}).json()
    assert r["done"] == [a.item_id] and r["skipped"][0]["error"] == "belongs to someone else"
    got = {x["id"]: x["primary"] for x in client.get("/api/items").json()["items"]}
    assert got[a.item_id]["taken_at"].startswith("2008-04-15T15:00") and got[a.item_id]["taken_shift"] == 43200
    assert got[c.item_id]["taken_at"].startswith("2008-04-15T03:00")
    assert client.get("/api/items", params={"date_source": "adjusted"}).json()["total"] == 1
