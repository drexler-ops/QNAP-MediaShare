"""Browse / search / map endpoints."""
from __future__ import annotations

from datetime import date, datetime, timedelta

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel
from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session, selectinload

from ..audit import audit
from ..jobs import enqueue
from ..deletion import workflow
from ..models import DupGroupMember, Face, File, Item, User
from .deps import current_user, get_db
from .serialize import Names, file_dict, item_dict

router = APIRouter(prefix="/api", tags=["items"])


def _filters(
    owner: str | None,
    kind: str | None,
    has_exif: bool | None,
    has_gps: bool | None,
    camera: str | None,
    date_from: date | None,
    date_to: date | None,
    status: str | None,
    q: str | None,
    live: bool | None = None,
    people: str | None = None,
    date_source: str | None = None,
    archived: str | None = None,
) -> list:
    conds: list = [File.role == "primary"]
    for pid in [int(x) for x in (people or "").split(",") if x.strip().isdigit()]:
        conds.append(File.id.in_(select(Face.file_id).where(Face.person_id == pid)))
    if status == "all":
        pass
    elif status:
        conds.append(File.status == status)
    else:
        conds.append(File.status.in_(("active", "pending_delete")))
    if owner == "unassigned":
        conds.append(File.owner_id.is_(None))
    elif owner:
        conds.append(File.owner_id == int(owner))
    if kind in ("image", "video"):
        conds.append(File.kind == kind)
    if has_exif is not None:
        conds.append(File.has_exif.is_(has_exif))
    if has_gps is True:
        conds.append(File.gps_lat.is_not(None))
    elif has_gps is False:
        conds.append(File.gps_lat.is_(None))
    if camera:
        like = f"%{camera.lower()}%"
        conds.append(or_(func.lower(File.model).like(like), func.lower(File.make).like(like)))
    if date_from:
        conds.append(File.taken_at >= datetime.combine(date_from, datetime.min.time()))
    if date_to:
        conds.append(File.taken_at < datetime.combine(date_to + timedelta(days=1), datetime.min.time()))
    if q:
        conds.append(func.lower(func.coalesce(File.original_path, File.path)).like(f"%{q.lower()}%"))
    if live is True:
        conds.append(File.item_id.in_(select(File.item_id).where(File.role == "live_video")))
    archived_items = select(Item.id).where(Item.archived_at.is_not(None))
    if archived == "only":
        conds.append(File.item_id.in_(archived_items))
    elif archived != "all":  # hidden unless asked for
        conds.append(File.item_id.not_in(archived_items))
    if date_source == "suspect":  # any reason to doubt the date (see dedup/dateflags.py)
        conds.append(File.date_flag.is_not(None))
    elif date_source in ("takeout", "batch", "clock"):
        conds.append(File.date_flag == date_source)
    elif date_source == "adjusted":
        conds.append(File.taken_shift.is_not(None))
    return conds


@router.get("/items")
def list_items(
    owner: str | None = None,
    kind: str | None = None,
    has_exif: bool | None = None,
    has_gps: bool | None = None,
    camera: str | None = None,
    date_from: date | None = None,
    date_to: date | None = None,
    status: str | None = None,
    q: str | None = None,
    live: bool | None = None,
    people: str | None = None,
    date_source: str | None = None,
    archived: str | None = None,
    sort: str = "taken_desc",
    page: int = Query(1, ge=1),
    page_size: int = Query(60, ge=1, le=200),
    db: Session = Depends(get_db),
    _: User = Depends(current_user),
):
    conds = _filters(owner, kind, has_exif, has_gps, camera, date_from, date_to, status, q, live, people, date_source, archived)
    total = db.scalar(select(func.count(File.id)).where(*conds)) or 0
    order = {
        "taken_desc": (File.taken_at.desc().nulls_last(), File.id.desc()),
        "taken_asc": (File.taken_at.asc().nulls_last(), File.id),
        "added_desc": (File.first_seen_at.desc(), File.id.desc()),
        "size_desc": (File.size.desc(), File.id),
        "name": (File.path, File.id),
    }.get(sort, (File.taken_at.desc().nulls_last(), File.id.desc()))
    item_ids = list(
        db.scalars(select(File.item_id).where(*conds).order_by(*order).offset((page - 1) * page_size).limit(page_size))
    )
    items = {
        it.id: it for it in db.scalars(select(Item).where(Item.id.in_(item_ids)).options(selectinload(Item.files)))
    }
    in_groups = set(
        db.scalars(select(DupGroupMember.item_id).where(DupGroupMember.item_id.in_(item_ids)).distinct())
    )
    names = Names(db)
    out = []
    for iid in item_ids:
        if iid in items:
            d = item_dict(items[iid], names)
            d["in_group"] = iid in in_groups
            out.append(d)
    return {"total": total, "page": page, "page_size": page_size, "items": out}


@router.get("/items/{item_id}")
def get_item(item_id: int, db: Session = Depends(get_db), _: User = Depends(current_user)):
    item = db.scalar(select(Item).where(Item.id == item_id).options(selectinload(Item.files)))
    if item is None:
        raise HTTPException(404, "Not found")
    names = Names(db)
    groups = list(db.scalars(select(DupGroupMember.group_id).where(DupGroupMember.item_id == item_id)))
    return {**item_dict(item, names), "group_ids": groups}


@router.get("/files/{file_id}")
def get_file(file_id: int, db: Session = Depends(get_db), _: User = Depends(current_user)):
    f = db.get(File, file_id)
    if f is None:
        raise HTTPException(404, "Not found")
    return file_dict(f, Names(db))


@router.get("/facets")
def facets(db: Session = Depends(get_db), _: User = Depends(current_user)):
    live = (File.role == "primary", File.status.in_(("active", "pending_delete")))
    cameras = db.execute(
        select(File.model, func.count(File.id))
        .where(*live, File.model.is_not(None))
        .group_by(File.model)
        .order_by(func.count(File.id).desc())
        .limit(60)
    ).all()
    lo, hi = db.execute(select(func.min(File.taken_at), func.max(File.taken_at)).where(*live)).one()
    return {
        "owners": [{"id": u.id, "name": u.name} for u in db.scalars(select(User).order_by(User.name))],
        "cameras": [{"model": m, "count": c} for m, c in cameras],
        "date_min": lo.date().isoformat() if lo else None,
        "date_max": hi.date().isoformat() if hi else None,
    }


@router.get("/map/points")
def map_points(
    owner: str | None = None,
    kind: str | None = None,
    camera: str | None = None,
    date_from: date | None = None,
    date_to: date | None = None,
    people: str | None = None,
    db: Session = Depends(get_db),
    _: User = Depends(current_user),
):
    conds = _filters(owner, kind, None, True, camera, date_from, date_to, None, None, None, people)
    rows = db.execute(select(File.id, File.item_id, File.gps_lat, File.gps_lon).where(*conds).limit(300_000)).all()
    return {"points": [[fid, iid, round(lat, 6), round(lon, 6)] for fid, iid, lat, lon in rows]}


class RemovalIn(BaseModel):
    item_ids: list[int]
    action: str  # delete | archive
    note: str | None = None


class ItemIdsIn(BaseModel):
    item_ids: list[int]


@router.post("/items/remove")
def remove_items(body: RemovalIn, db: Session = Depends(get_db), user: User = Depends(current_user)):
    """Delete (to quarantine) or archive. Your own/unassigned files happen at once; others go to their owner."""
    try:
        return workflow.request_removal(db, user, body.item_ids, body.action, body.note)
    except workflow.WorkflowError as e:
        raise HTTPException(e.status, str(e)) from e


@router.post("/items/unarchive")
def unarchive_items(body: ItemIdsIn, db: Session = Depends(get_db), user: User = Depends(current_user)):
    try:
        return {"done": workflow.unarchive(db, user, body.item_ids)}
    except workflow.WorkflowError as e:
        raise HTTPException(e.status, str(e)) from e


class AdjustIn(BaseModel):
    item_ids: list[int]
    shift_seconds: int


@router.post("/items/adjust-time")
def adjust_time(body: AdjustIn, db: Session = Depends(get_db), user: User = Depends(current_user)):
    """Shift capture times (camera clock was wrong). Owner, unassigned files, or an admin. Stored as an offset
    so it survives re-reading the file; the photo files themselves are not modified."""
    if not body.shift_seconds or abs(body.shift_seconds) > 200 * 365 * 86400:
        raise HTTPException(400, "Choose a shift")
    items = list(db.scalars(select(Item).where(Item.id.in_(body.item_ids)).options(selectinload(Item.files))))
    done, skipped = [], []
    for it in items:
        p = it.primary
        if p is None or p.taken_at is None:
            skipped.append({"id": it.id, "error": "has no date to adjust"})
            continue
        if p.owner_id not in (None, user.id) and not user.is_admin:
            skipped.append({"id": it.id, "error": "belongs to someone else"})
            continue
        for f in it.files:
            if f.taken_at is not None:
                f.taken_at += timedelta(seconds=body.shift_seconds)
                f.taken_shift = (f.taken_shift or 0) + body.shift_seconds
                f.date_flag = None
        done.append(it.id)
    if done:
        audit(db, user.id, "adjust_time", "item", done[0], items=done, shift_seconds=body.shift_seconds)
        enqueue(db, "group", unique=True, priority=5)  # re-check duplicates and date flags with the new times
    return {"done": done, "skipped": skipped}
