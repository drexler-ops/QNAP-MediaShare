import { useRef, useState } from "react";
import { EMPTY_FILTERS, FilterBar, type BrowseFilters } from "../components/FilterBar";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { api, qs, type Facets, type ItemInfo } from "../api";
import { useViewer } from "../components/MediaViewer";
import AlbumPicker from "../components/AlbumPicker";
import { AdjustTimeButton } from "../components/AdjustTimeDialog";
import { RemoveButtons } from "../components/RemoveDialog";
import { Loading, Pager, Thumb, usePageParam, useParamObject, useTileSelection } from "../ui";
import { date, DATE_FLAG_LABEL, DATE_FLAG_SHORT, STATUS_LABEL } from "../util";

const PAGE_SIZE = 60;
type ItemsPage = { total: number; page_size: number; items: ItemInfo[] };
const fetchPage = (filters: BrowseFilters, page: number) =>
  api<ItemsPage>(`/api/items${qs({ ...filters, page, page_size: PAGE_SIZE })}`);
const toEntry = (x: ItemInfo) => ({ item: x.id, file: x.primary.id });

export default function Browse() {
  const [filters, setFilters] = useParamObject<BrowseFilters>(EMPTY_FILTERS);
  const [page, setPage] = usePageParam();
  const qc = useQueryClient();
  const viewer = useViewer();
  const [picking, setPicking] = useState(false);
  const facets = useQuery({ queryKey: ["facets"], queryFn: () => api<Facets>("/api/facets") });
  const items = useQuery({
    queryKey: ["items", filters, page],
    queryFn: () => fetchPage(filters, page),
    placeholderData: (prev) => prev,
  });
  const pages = items.data ? Math.max(1, Math.ceil(items.data.total / items.data.page_size)) : 1;
  const list = items.data?.items ?? [];

  // Selection survives paging, so you can collect photos across several pages.
  const sel = useTileSelection(list.map((x) => x.id));
  const { selecting, selected, setSelected, stop: stopSelecting } = sel;
  // Owner info for selected items on other pages (the confirmation says whose approval each needs).
  const seen = useRef(new Map<number, ItemInfo>());
  for (const x of list) seen.current.set(x.id, x);
  const selectedItems = [...selected].map((id) => seen.current.get(id)).filter((x): x is ItemInfo => !!x);
  const clickTile = (idx: number, e: React.MouseEvent) => {
    if (sel.click(idx, e)) return;
    // The viewer carries on into the next/previous pages; closing it lands on the page you ended on.
    viewer.open(list.map(toEntry), idx, {
      paging: {
        page,
        pageSize: PAGE_SIZE,
        total: items.data?.total ?? list.length,
        fetch: (p) => qc.fetchQuery({ queryKey: ["items", filters, p], queryFn: () => fetchPage(filters, p) }).then((d) => d.items.map(toEntry)),
      },
      onClose: (pos) => setPage(Math.floor(pos / PAGE_SIZE) + 1),
    });
  };

  return (
    <>
      <div className="page-head">
        <h1>Browse</h1>
        <span className="muted">{items.data ? `${items.data.total.toLocaleString()} items` : ""}</span>
        <div className="spacer" />
        <Link to="/upload" className="btn">⬆ Upload</Link>
        <button className={selecting ? "btn primary" : "btn"} onClick={() => (selecting ? stopSelecting() : sel.start())}>
          {selecting ? "Done" : "Select"}
        </button>
      </div>
      <FilterBar value={filters} onChange={(v) => { setFilters(v); setPage(1); }} facets={facets.data} />
      {selecting && (
        <div className="card pad row select-bar">
          <strong>{selected.size} selected</strong>
          <span className="small faint hide-touch">Click to select · Shift-click or drag for a range</span>
          <span className="small faint show-touch-inline">Tap to select · long-press and drag for a range</span>
          <button className="btn sm" onClick={() => setSelected((cur) => new Set([...cur, ...list.map((x) => x.id)]))}>Select page</button>
          <button className="btn sm" disabled={!selected.size} onClick={() => setSelected(new Set())}>Clear</button>
          <div className="grow" />
          <button className="btn sm primary" disabled={!selected.size} onClick={() => setPicking(true)}>📚 Add to album</button>
          <AdjustTimeButton items={selectedItems} onDone={stopSelecting} />
          <RemoveButtons items={selectedItems} onDone={stopSelecting} />
        </div>
      )}
      <Pager top page={page} pages={pages} onPage={setPage} />
      {items.isLoading ? (
        <Loading />
      ) : list.length === 0 ? (
        <div className="card empty">No files match these filters.</div>
      ) : (
        <div className="grid">
          {list.map((it, idx) => (
            <div
              key={it.id}
              className={selecting && selected.has(it.id) ? "tile selected" : "tile"}
              {...sel.tileProps(idx)}
              onClick={(e) => clickTile(idx, e)}
            >
              <div style={{ position: "relative" }}>
                <Thumb file={it.primary} size="100%" live={it.is_live_photo} flag={it.primary.status !== "active" ? STATUS_LABEL[it.primary.status] ?? it.primary.status : null} />
                <div style={{ position: "absolute", top: 6, right: 6, display: "flex", gap: 4 }}>
                  {it.in_group && <span className="badge accent" title="Part of a duplicate group">DUP</span>}
                  {!it.primary.has_exif && <span className="badge warn" title="No EXIF metadata">no EXIF</span>}
                  {it.primary.date_flag && <span className="badge warn" title={DATE_FLAG_LABEL[it.primary.date_flag]}>{DATE_FLAG_SHORT[it.primary.date_flag]}</span>}
                </div>
                {selecting && <span className="tile-check">{selected.has(it.id) ? "✓" : ""}</span>}
              </div>
              <div className="tile-meta" title={it.primary.path}>
                {it.owner} · {date(it.primary.taken_at, false)}
              </div>
            </div>
          ))}
        </div>
      )}
      <Pager page={page} pages={pages} onPage={setPage} />
      {picking && <AlbumPicker itemIds={[...selected]} onClose={() => setPicking(false)} onDone={stopSelecting} />}
    </>
  );
}
