"""Spot capture dates that are probably not when the photo was taken.

  * takeout: the date came only from Google Takeout's .json. For photos without their own date, Google
    records when they were uploaded.
  * batch:   many different photos stamped within the same minute (a device restore, an import, a
    delivered/scanned set). Nobody shoots 60 different photos a minute; without camera info, 20 is enough.
  * clock:   early-morning (0-7 h) shots from a camera whose photos mostly fall at night: its clock was
    set wrong, so the time (and possibly the day) is off.

A manual time adjustment (File.taken_shift set) clears the flag. Recomputed on every grouping run.
"""
from __future__ import annotations

from collections import defaultdict
from datetime import datetime, timedelta

from sqlalchemy import select, update
from sqlalchemy.orm import Session

from ..models import File

BATCH_PER_MINUTE = 60
BATCH_PER_MINUTE_NO_CAMERA = 20
BATCH_NEIGHBOUR_MINUTES = 2
CLOCK_MIN_PHOTOS = 200
CLOCK_NIGHT_SHARE = 0.40
NIGHT_END_HOUR = 8  # 0:00-7:59

FLAG_LABELS = {
    "takeout": "Date from Google Takeout: may be when it was uploaded to Google",
    "batch": "Many photos share this exact minute: likely when they were imported or restored",
    "clock": "This camera's clock looks wrong: the time (and maybe the day) may be off",
}
UNTRUSTED_DATE = ("takeout", "batch")  # the date itself means nothing
UNTRUSTED_TIME = ("takeout", "batch", "clock")  # the time of day can't be compared with other cameras


def _minute(t: datetime) -> datetime:
    return t.replace(second=0, microsecond=0)


def classify(rows: list[tuple]) -> dict[int, str]:
    """rows: (file_id, taken_at, make, model, sha256, takeout_note, has_dto, taken_shift). Pure (unit tested)."""
    flags: dict[int, str] = {}
    live = [r for r in rows if r[1] is not None and r[7] is None]
    for r in live:
        if isinstance(r[5], str) and r[5].startswith("date"):
            flags[r[0]] = "takeout"

    # Import batches
    per_min: dict[datetime, set] = defaultdict(set)
    nocam: dict[datetime, int] = defaultdict(int)
    for fid, taken, _make, model, sha, *_ in live:
        m = _minute(taken)
        per_min[m].add(sha or fid)
        if model is None:
            nocam[m] += 1
    dense = {m for m, s in per_min.items()
             if len(s) >= BATCH_PER_MINUTE or (nocam[m] >= BATCH_PER_MINUTE_NO_CAMERA and nocam[m] * 2 >= len(s))}
    run = set(dense)
    for m in dense:
        for k in range(-BATCH_NEIGHBOUR_MINUTES, BATCH_NEIGHBOUR_MINUTES + 1):
            n = m + timedelta(minutes=k)
            if len(per_min.get(n, ())) >= 5:
                run.add(n)
    for r in live:
        if r[0] not in flags and _minute(r[1]) in run:
            flags[r[0]] = "batch"

    # Cameras with a wrong clock
    by_cam: dict[tuple, list] = defaultdict(list)
    for r in live:
        if r[3] is not None and r[6]:
            by_cam[(r[2], r[3])].append(r)
    for cam_rows in by_cam.values():
        night = [r for r in cam_rows if r[1].hour < NIGHT_END_HOUR]
        if len(cam_rows) >= CLOCK_MIN_PHOTOS and len(night) >= CLOCK_NIGHT_SHARE * len(cam_rows):
            for r in night:
                flags.setdefault(r[0], "clock")
    return flags


def compute_date_flags(session: Session) -> dict[str, int]:
    """Recompute File.date_flag for every file (Live Photo videos follow their still). Returns counts."""
    rows = session.execute(
        select(
            File.id, File.taken_at, File.make, File.model, File.sha256,
            File.exif["Google Takeout"].as_string(), File.exif["DateTimeOriginal"].as_string().is_not(None),
            File.taken_shift,
        ).where(File.role == "primary", File.status.in_(("active", "pending_delete")))
    ).all()
    flags = classify([tuple(r) for r in rows])
    current = dict(session.execute(select(File.id, File.date_flag).where(File.role == "primary")).all())
    changes: dict[str | None, list[int]] = defaultdict(list)
    for fid, old in current.items():
        new = flags.get(fid)
        if new != old:
            changes[new].append(fid)
    for flag, ids in changes.items():
        for i in range(0, len(ids), 1000):
            session.execute(update(File).where(File.id.in_(ids[i:i + 1000])).values(date_flag=flag))
    # Live Photo videos follow their still
    primaries = dict(session.execute(select(File.item_id, File.date_flag).where(File.role == "primary")).all())
    for vid, item_id, old in session.execute(select(File.id, File.item_id, File.date_flag).where(File.role == "live_video")).all():
        if primaries.get(item_id) != old:
            session.execute(update(File).where(File.id == vid).values(date_flag=primaries.get(item_id)))
    counts: dict[str, int] = defaultdict(int)
    for f in flags.values():
        counts[f] += 1
    return dict(counts)
