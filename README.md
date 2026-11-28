# QNAP-MediaShare — Photo Audit

A self-hosted web app for a shared NAS media library (built and tested for QNAP, works on any Docker host). It finds duplicate photos and videos uploaded from phones and PCs, suggests which copy to keep, and runs a **manual, two-stage, audited** deletion process.

**Install:** see [INSTALL.md](INSTALL.md).

## What it does

- **Accounts.** An admin is seeded on first start and creates the other users. A new user, or one whose password an admin reset, chooses a password at their next sign-in. Admins only add user management; otherwise everyone has the same rights.
- **Indexes** the photo library. Each user's top-level folder (set by the admin) defines who owns a file. It reads EXIF/GPS with exiftool, makes thumbnails (HEIC included), computes perceptual hashes, and pairs iOS **Live Photos** (HEIC + MOV) so the two halves are always handled together.
- **Finds duplicates:**
  - *Same photo*: byte-identical copies plus re-encoded, resized or converted copies (HEIC→JPG, WhatsApp), matched by pHash with a BK-tree. Shots whose EXIF capture times differ are never treated as copies of each other.
  - *Videos*: the same clip in different encodings or sizes, matched by frame signatures.
  - *Similar shots*: bursts taken seconds apart. Nothing is suggested for deletion here by default.
- **Suggests a keeper.** The score favours EXIF richness and GPS first, then resolution, then original format (HEIC/RAW/MOV over JPG; copies named like messaging-app files are penalised). The UI explains the choice and warns when a decision would delete the only copy with GPS, EXIF, a capture date, Live Photo motion or the highest resolution.
- **Deletion workflow.** Marked files move to the quarantine folder (`QUARANTINE_DIRNAME`) on the same volume; your own and unassigned files go at once, files owned by someone else first need that **owner's** approval. From quarantine a file can be restored, or purged after N days. Deleting every copy in a group is allowed after an extra confirmation. Every action goes in the audit log.
- **In-app media viewer.** Full screen: photos at full resolution (HEIC/TIFF/RAW converted once on the server), zoom/pan, videos played in-browser (HEVC transcoded on demand), Live Photo motion, filmstrip and ← → through the current list, metadata panel. Originals are only downloaded through an explicit **Download** button.
- **People (face recognition).** Optional, runs entirely on the NAS (InsightFace buffalo_l via ONNX Runtime; models downloaded on first use, non-commercial license). Faces are grouped automatically; name a group once and new photos are recognised; uncertain matches go to a quick Yes/No review; "Not this person" is remembered. Faces can be shown and tagged in the viewer, and Browse/Map filter by one or more people. Public share pages never expose names.
- **Phones and tablets.** Slide-out menu below 1024 px (☰ or swipe from the left edge), viewer gestures (double-tap zoom, swipe for next/previous, swipe down to close), long-press to select, one-card-per-screen Review carousel, larger tap targets on touch screens.
- **Upload from devices.** PC drag-and-drop or phone/tablet photo picker; resumable 8 MB chunks; saved to `<user folder>/Uploads/<YYYY-MM>/` by capture month; exact duplicates skipped; processed immediately.
- **Albums and sharing.** Hand-picked albums (select in Browse, or press `A` in the viewer), drag to reorder, cover photo. Albums can be private, shared with other users (view or edit), or shared publicly with a link (optional expiry, password, per-link downloads incl. ZIP; revocable). Public links are served by a separate share-only container that exposes nothing else. If a photo in an album is approved for deletion as a duplicate, the album switches to the kept copy.
- **Other pages:** Browse (filters for owner, date, camera, EXIF, GPS, Live Photos), Map (Leaflet clusters), Settings (thresholds, keeper weights, users and folders (admin), scan schedule, system status, live NAS resources for admins).

## Importing from Apple Photos / iPhoto and Google Photos

Copy exports into the owner's folder (Finder: **Go → Connect to Server → `smb://<nas>/<share>`**), then **Scan now** in Settings. Sidecar files sitting beside the photos are read automatically, including ones copied in after the photos were indexed (each scan catches up).

- **Apple Photos / iPhoto.** Open the iPhoto library in Photos (it converts it), select all, **File → Export → Export Unmodified Originals** with **Export IPTC as XMP** on, File Name "Use File Name", Subfolder Format "Moment Name". You get the camera originals (full EXIF, HEIC, Live Photo pairs) plus `NAME.xmp` with what was set in Photos. Dates and locations from the `.xmp` **override** the file's own (they are deliberate corrections: wrong camera clocks, scanned prints, places added later); title, caption and keywords appear in the photo's details. Edits (crops, filters) are not part of an unmodified export; export the edited versions to a separate folder if wanted, and Review pairs each with its original.
- **Google Takeout.** Extract every zip of the export into the *same* folder so each photo sits beside its `….supplemental-metadata.json`. The JSON only **fills** a missing date or location; the photo's own metadata wins.
- Run `python -m app.cli takeout` in the worker container to apply sidecars immediately instead of waiting for the next scan.

## Configuration

Everything deployment-specific is an environment variable in `.env` (template: [.env.example](.env.example)); nothing about a particular NAS is hard-coded.

| Variable | Default | Purpose |
|---|---|---|
| `DB_PASSWORD` | — (required) | Postgres password |
| `SECRET_KEY` | — (required) | Signs session cookies |
| `LIBRARY_PATH` | — (required) | Host path of the media share; one top-level folder per user |
| `THUMBS_PATH` | — (required) | Host path for thumbnails / video previews |
| `ADMIN_USERNAME` | `admin` | Admin account created on first start (if no admin exists) |
| `ADMIN_PASSWORD` | random, printed in log | Initial admin password |
| `APP_NAME` | `Photo Audit` | Name in the browser tab, sidebar and sign-in page |
| `APP_PORT` | `8090` | Web port on the host (8080 is avoided because QNAP's admin page uses it) |
| `NAS_WORKER_CONCURRENCY` | `2` | Processing processes on the NAS |
| `QUARANTINE_DIRNAME` | `.quarantine` | Folder inside the library for approved deletions (must start with `.` or `@`) |
| `MAP_TILE_URL` | OpenStreetMap | Leaflet tile URL template; your own tile server for offline use; `off` hides the Map page |
| `MAP_ATTRIBUTION` | `© OpenStreetMap contributors` | Attribution shown on the map |
| `TZ` | `UTC` | Container timezone (schedules, logs) |
| `DB_PUBLISH_PORT` | `5432` | Database port exposed on the LAN (for the helper-PC worker) |
| `COMPOSE_PROFILES` | — | `remote` (family access via Tailscale), `public` (share-only service + Funnel), or `remote,public` |
| `TS_AUTHKEY`, `TS_HOSTNAME` | —, `photo-audit` | Tailscale machine for private app access (key only needed for first start) |
| `TS_SHARE_AUTHKEY`, `TS_SHARE_HOSTNAME` | —, `photo-share` | Tailscale Funnel machine for public share links |
| `PUBLIC_SHARE_URL` | same as app | Public base address shown when copying share links |
| `FACE_THREADS` | `2` | CPU threads per worker process for face detection/recognition |
| `MAX_UPLOAD_MB` | `20480` | Largest single upload |
| `EXTRA_VOLUME_PATH`, `EXTRA_VOLUME_LABEL` | —, `Second volume` | Another volume shown (free space only, read-only mount) in Settings → NAS resources |
| `DB_BACKUP_PATH`, `DB_BACKUP_TIME`, `DB_BACKUP_KEEP` | `../backups`, `01:30`, `7` | Nightly database snapshots: folder on the host (outside the app folder), time of day (in `TZ`), how many to keep. See INSTALL.md "Backups" |
| `DB_SHARED_BUFFERS`, `DB_MEM_LIMIT`, `API_MEM_LIMIT`, `WORKER_MEM_LIMIT` | `512MB`, `1g`, `1g`, `2g` | Resource tuning |

Helper-PC worker ([.env.pc-worker.example](.env.pc-worker.example)): `NAS_IP`, `DB_PORT`, `DB_PASSWORD`, `SMB_LIBRARY_SHARE`, `SMB_THUMBS_PATH`, `SMB_USER`, `SMB_PASSWORD`, `SMB_VERSION`, `QUARANTINE_DIRNAME`, `PC_WORKER_CONCURRENCY`, `PC_WORKER_NAME` (unique per helper when several run at once).

Duplicate-detection thresholds, keeper weights, scan interval and purge policy are edited in the app (**Settings**) and stored in the database.

## Architecture

```
            browser ──► api (FastAPI + built React app, host :8090) ──┐
                                                                 ├─► PostgreSQL (jobs, files, groups, decisions, audit)
 NAS worker (scheduler + 2 procs) ─┐                             │
 PC worker (temporary, N procs)  ──┴─ claim jobs (SKIP LOCKED) ──┘
        │  scan → process (exiftool, hashes, thumbs, ffmpeg) → sha pass → group
        └─ /library = LIBRARY_PATH (media share)     /thumbs = THUMBS_PATH
```

| Path | Purpose |
|---|---|
| `backend/app/scanner/` | walk, metadata, hashing, thumbnails, video, Live Photo pairing |
| `backend/app/dedup/` | clustering (`grouping.py`) and keeper scoring (`keeper.py`) |
| `backend/app/deletion/` | mark → approve → quarantine → restore/purge state machine |
| `backend/app/api/` | REST endpoints |
| `backend/app/jobs.py`, `worker.py` | Postgres job queue and worker processes |
| `frontend/src/pages/Review.tsx` | side-by-side review screen |

## Development

```sh
# Backend tests. The pipeline test needs exiftool + ffmpeg, so run the full suite in Docker:
docker build --target test .

# Local stack against a generated sample library
docker run --rm -v "$PWD/backend:/app/backend" -v "$PWD/data/library:/fixture" photo-audit:latest python -m tests.fixtures_gen /fixture
cp .env.example .env   # set LIBRARY_PATH=./data/library, THUMBS_PATH=./data/thumbs (and APP_PORT / DB_PUBLISH_PORT if taken)
docker compose up -d --build

# Frontend dev server with hot reload (proxies /api to :8080)
cd frontend && npm install && npm run dev
```
