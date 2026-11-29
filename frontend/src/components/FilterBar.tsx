// The app's search + filter bar (Browse, Map). Pattern: one search box that also takes people as chips,
// type checkboxes, then a row of filter "pills" that each open a small menu; rarely used filters live
// under "More". Active filters stay visible on their pill, each with its own ✕. On phones the pills
// scroll sideways and their menus open as bottom sheets.
import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { api, type Facets } from "../api";
import { matchesQuery } from "../ui";
import { cls, date } from "../util";

export interface BrowseFilters {
  owner: string;
  kind: string;
  has_exif: string;
  has_gps: string;
  camera: string;
  date_from: string;
  date_to: string;
  q: string;
  status: string;
  sort: string;
  live: string;
  people: string;
  date_source: string;
  archived: string;
}

export const EMPTY_FILTERS: BrowseFilters = {
  owner: "", kind: "", has_exif: "", has_gps: "", camera: "", date_from: "", date_to: "", q: "", status: "",
  sort: "taken_desc", live: "", people: "", date_source: "", archived: "",
};

const SORTS: [string, string][] = [
  ["taken_desc", "Newest taken"],
  ["taken_asc", "Oldest taken"],
  ["added_desc", "Recently added"],
  ["size_desc", "Largest"],
  ["name", "Path"],
];
const STATUSES: [string, string][] = [
  ["", "Current files"],
  ["pending_delete", "Awaiting approval"],
  ["quarantined", "In quarantine"],
  ["missing", "Missing on disk"],
  ["all", "Everything"],
];

type Person = { id: number; name: string };

export function FilterBar({
  value,
  onChange,
  facets,
  compact,
}: {
  value: BrowseFilters;
  onChange: (v: BrowseFilters) => void;
  facets?: Facets;
  /** Map page: no file-name search, sort, or "More" (those don't apply to map points). */
  compact?: boolean;
}) {
  const set = (patch: Partial<BrowseFilters>) => onChange({ ...value, ...patch });
  const people = useQuery({ queryKey: ["people-names"], queryFn: () => api<Person[]>("/api/people/names") });
  const chosen = (value.people || "").split(",").filter(Boolean).map(Number);

  const photos = value.kind !== "video";
  const videos = value.kind !== "image";
  const setKind = (p: boolean, v: boolean) => {
    if (!p && !v) return; // at least one stays on
    set({ kind: p && v ? "" : p ? "image" : "video" });
  };

  const moreCount = [value.has_exif, value.has_gps, value.status, value.date_source, value.archived].filter(Boolean).length;
  const anyActive =
    !!value.q || chosen.length > 0 || !!value.kind || !!value.owner || !!value.camera || !!value.date_from || !!value.date_to ||
    (!compact && moreCount > 0);
  const clearAll = () => onChange({ ...EMPTY_FILTERS, sort: value.sort });

  const ownerName = value.owner === "unassigned" ? "Unassigned" : facets?.owners.find((o) => String(o.id) === value.owner)?.name;

  return (
    <div className="fbar">
      <div className="fbar-top">
        <ChipSearch
          people={people.data ?? []}
          chosen={chosen}
          text={compact ? "" : value.q}
          searchText={!compact}
          onChange={(patch) =>
            set({ ...(patch.people && { people: patch.people.join(",") }), ...(!compact && patch.q !== undefined && { q: patch.q }) })
          }
          placeholder={compact ? "Filter by person…" : "Search names, folders, or people…"}
        />
        {!compact && (
          <label className="fbar-sort">
            <span className="sr-only">Sort</span>
            <select value={value.sort} onChange={(e) => set({ sort: e.target.value })} aria-label="Sort">
              {SORTS.map(([k, label]) => <option key={k} value={k}>{label}</option>)}
            </select>
          </label>
        )}
      </div>
      <div className="fbar-pills">
        <label className="check fbar-check">
          <input type="checkbox" checked={photos} disabled={photos && !videos} onChange={(e) => setKind(e.target.checked, videos)} /> Photos
        </label>
        <label className="check fbar-check">
          <input type="checkbox" checked={videos} disabled={videos && !photos} onChange={(e) => setKind(photos, e.target.checked)} /> Videos
        </label>

        <Pill label="Owner" active={value.owner ? ownerName ?? "?" : null} onClear={() => set({ owner: "" })}>
          {(close) => (
            <div className="fmenu-list">
              {[{ id: "", name: "Everyone" }, ...(facets?.owners ?? []).map((o) => ({ id: String(o.id), name: o.name })), { id: "unassigned", name: "Unassigned" }].map((o) => (
                <button key={o.id} className={cls("fmenu-item", value.owner === o.id && "on")} onClick={() => { set({ owner: o.id }); close(); }}>
                  {o.name}
                </button>
              ))}
            </div>
          )}
        </Pill>

        <Pill label="Date" active={dateLabel(value.date_from, value.date_to)} onClear={() => set({ date_from: "", date_to: "" })}>
          {(close) => <DateMenu facets={facets} from={value.date_from} to={value.date_to} onPick={(f, t) => set({ date_from: f, date_to: t })} close={close} />}
        </Pill>

        <Pill label="Camera" active={value.camera || null} onClear={() => set({ camera: "" })}>
          {(close) => <CameraMenu facets={facets} value={value.camera} onPick={(c) => { set({ camera: c }); close(); }} />}
        </Pill>

        {!compact && (
          <Pill label="More" active={moreCount ? `More · ${moreCount}` : null} onClear={() => set({ has_exif: "", has_gps: "", status: "", date_source: "", archived: "" })}>
            {() => (
              <div className="fmenu-form">
                <Seg label="Camera metadata (EXIF)" value={value.has_exif} onChange={(v) => set({ has_exif: v })} options={[["", "Any"], ["true", "Has"], ["false", "None"]]} />
                <Seg label="Location (GPS)" value={value.has_gps} onChange={(v) => set({ has_gps: v })} options={[["", "Any"], ["true", "Has"], ["false", "None"]]} />
                <Seg label="Archived photos" value={value.archived} onChange={(v) => set({ archived: v })} options={[["", "Hide"], ["all", "Include"], ["only", "Only archived"]]} />
                <label className="field">
                  Status
                  <select value={value.status} onChange={(e) => set({ status: e.target.value })}>
                    {STATUSES.map(([k, label]) => <option key={k} value={k}>{label}</option>)}
                  </select>
                </label>
                <label className="field">
                  Date may be wrong
                  <select value={value.date_source} onChange={(e) => set({ date_source: e.target.value })}>
                    <option value="">Don't filter</option>
                    <option value="suspect">Any reason</option>
                    <option value="takeout">Google upload date (Takeout)</option>
                    <option value="batch">Import batch (many photos in one minute)</option>
                    <option value="clock">Camera clock looks wrong</option>
                    <option value="adjusted">Adjusted by hand</option>
                  </select>
                </label>
              </div>
            )}
          </Pill>
        )}

        {anyActive && <button className="btn sm ghost fbar-clear" onClick={clearAll}>Clear all</button>}
      </div>
    </div>
  );
}

/* ---------------- search box with people chips ---------------- */

function ChipSearch({
  people,
  chosen,
  text,
  searchText,
  onChange,
  placeholder,
}: {
  people: Person[];
  chosen: number[];
  text: string;
  /** Free text also searches file names and folders (Browse). Off on the map. */
  searchText: boolean;
  /** One call per user action: separate calls would each patch the same old filters and undo one another. */
  onChange: (patch: { people?: number[]; q?: string }) => void;
  placeholder: string;
}) {
  // Typing updates the suggestion list immediately; the file-name search is applied after a short pause.
  const onPeople = (ids: number[]) => onChange({ people: ids });
  const onText = searchText ? (q: string) => onChange({ q }) : undefined;
  const [draft, setDraft] = useState(text);
  const [open, setOpen] = useState(false);
  const [hi, setHi] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const listId = useId();
  useEffect(() => setDraft(text), [text]);
  const latest = useRef(onChange);
  latest.current = onChange;
  useEffect(() => {
    if (!searchText || draft === text) return;
    const t = window.setTimeout(() => latest.current({ q: draft }), 300);
    return () => window.clearTimeout(t);
  }, [draft, text, searchText]);

  const suggestions = useMemo(
    () => (draft.trim() ? people.filter((p) => !chosen.includes(p.id) && matchesQuery(draft, p.name)).slice(0, 8) : []),
    [draft, people, chosen],
  );
  const showList = open && suggestions.length > 0;
  const name = (id: number) => people.find((p) => p.id === id)?.name ?? "?";
  const add = (p: Person) => {
    onChange({ people: [...chosen, p.id], q: "" });
    setDraft("");
    setHi(0);
    input.current?.focus();
  };

  return (
    <div className="chipsearch" onClick={() => input.current?.focus()}>
      <span className="searchbox-icon" aria-hidden="true">⌕</span>
      {chosen.map((id) => (
        <span key={id} className="fchip">
          <span aria-hidden="true">👤</span> {name(id)}
          <button onClick={(e) => { e.stopPropagation(); onPeople(chosen.filter((x) => x !== id)); }} aria-label={`Remove ${name(id)}`}>✕</button>
        </span>
      ))}
      <input
        ref={input}
        type="search"
        value={draft}
        placeholder={chosen.length ? "" : placeholder}
        aria-label={placeholder}
        role="combobox"
        aria-expanded={showList}
        aria-controls={listId}
        aria-autocomplete="list"
        onChange={(e) => { setDraft(e.target.value); setOpen(true); setHi(0); }}
        onFocus={() => setOpen(true)}
        onBlur={() => window.setTimeout(() => setOpen(false), 150)}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown" && showList) { e.preventDefault(); setHi((h) => Math.min(h + 1, suggestions.length - 1)); }
          else if (e.key === "ArrowUp" && showList) { e.preventDefault(); setHi((h) => Math.max(h - 1, 0)); }
          else if (e.key === "Enter" && showList) { e.preventDefault(); add(suggestions[hi]); }
          else if (e.key === "Enter" && onText) { onText(draft); setOpen(false); }
          else if (e.key === "Backspace" && !draft && chosen.length) onPeople(chosen.slice(0, -1));
          else if (e.key === "Escape") { if (showList) setOpen(false); else if (draft) { setDraft(""); onText?.(""); } }
        }}
      />
      {(draft || chosen.length > 0) && (
        <button type="button" className="searchbox-clear" onClick={(e) => { e.stopPropagation(); setDraft(""); onChange({ people: [], q: "" }); }} aria-label="Clear search">✕</button>
      )}
      {showList && (
        <div className="fsuggest" id={listId} role="listbox">
          {suggestions.map((p, i) => (
            <button key={p.id} role="option" aria-selected={i === hi} className={cls("fmenu-item", i === hi && "hi")}
              onMouseDown={(e) => e.preventDefault()} onMouseEnter={() => setHi(i)} onClick={(e) => { e.stopPropagation(); add(p); }}>
              <span aria-hidden="true">👤</span> {p.name} <span className="faint small">· person</span>
            </button>
          ))}
          {onText && <div className="fsuggest-hint small faint">Enter searches file names and folders for "{draft.trim()}"</div>}
        </div>
      )}
    </div>
  );
}

/* ---------------- pill + menu ---------------- */

function Pill({ label, active, onClear, children }: { label: string; active: string | null; onClear: () => void; children: (close: () => void) => ReactNode }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => { if (box.current && !box.current.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("pointerdown", away);
    document.addEventListener("keydown", esc);
    return () => { document.removeEventListener("pointerdown", away); document.removeEventListener("keydown", esc); };
  }, [open]);
  return (
    <div className={cls("pill-wrap", open && "open")} ref={box}>
      <span className={cls("pill", active && "on")}>
        <button className="pill-main" onClick={() => setOpen((o) => !o)} aria-expanded={open} aria-haspopup="dialog">
          {active ?? label} <span aria-hidden="true">▾</span>
        </button>
        {active && <button className="pill-x" onClick={onClear} aria-label={`Clear ${label}`}>✕</button>}
      </span>
      {open && (
        <>
          <div className="fmenu-backdrop" onClick={() => setOpen(false)} />
          <div className="fmenu" role="dialog" aria-label={label}>
            <div className="fmenu-title">{label}</div>
            {children(() => setOpen(false))}
          </div>
        </>
      )}
    </div>
  );
}

function Seg({ label, value, onChange, options }: { label: string; value: string; onChange: (v: string) => void; options: [string, string][] }) {
  return (
    <div className="field">
      {label}
      <div className="seg" role="radiogroup" aria-label={label}>
        {options.map(([k, l]) => (
          <button key={k} role="radio" aria-checked={value === k} className={cls("seg-btn", value === k && "on")} onClick={() => onChange(k)}>{l}</button>
        ))}
      </div>
    </div>
  );
}

/* ---------------- date ---------------- */

const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

function dateLabel(from: string, to: string): string | null {
  if (!from && !to) return null;
  const y = (s: string) => s.slice(0, 4);
  if (from && to && from.endsWith("-01-01") && to.endsWith("-12-31") && y(from) === y(to)) return y(from);
  if (from && to && from.endsWith("-01-01") && to.endsWith("-12-31")) return `${y(from)}–${y(to)}`;
  if (from && to) return `${date(from, false)} – ${date(to, false)}`;
  return from ? `From ${date(from, false)}` : `Until ${date(to, false)}`;
}

function DateMenu({ facets, from, to, onPick, close }: { facets?: Facets; from: string; to: string; onPick: (f: string, t: string) => void; close: () => void }) {
  const now = new Date();
  const thisYear = now.getFullYear();
  const lo = facets?.date_min ? Number(facets.date_min.slice(0, 4)) : thisYear;
  const hi = facets?.date_max ? Number(facets.date_max.slice(0, 4)) : thisYear;
  const years: number[] = [];
  for (let y = Math.min(hi, thisYear); y >= lo && years.length < 60; y--) years.push(y);
  const year = (y: number) => [`${y}-01-01`, `${y}-12-31`] as const;
  const back = (days: number) => { const d = new Date(now); d.setDate(d.getDate() - days); return iso(d); };
  const pick = (f: string, t: string) => { onPick(f, t); close(); };
  return (
    <div className="fmenu-form">
      <div className="fmenu-chips">
        <button className="seg-btn" onClick={() => pick(back(30), iso(now))}>Last 30 days</button>
        <button className="seg-btn" onClick={() => pick(...year(thisYear))}>This year</button>
        <button className="seg-btn" onClick={() => pick(...year(thisYear - 1))}>Last year</button>
      </div>
      <div className="fmenu-years">
        {years.map((y) => (
          <button key={y} className={cls("seg-btn", from === `${y}-01-01` && to === `${y}-12-31` && "on")} onClick={() => pick(...year(y))}>{y}</button>
        ))}
      </div>
      <div className="row" style={{ gap: 8 }}>
        <label className="field grow">From<input type="date" value={from} onChange={(e) => onPick(e.target.value, to)} /></label>
        <label className="field grow">To<input type="date" value={to} onChange={(e) => onPick(from, e.target.value)} /></label>
      </div>
    </div>
  );
}

/* ---------------- camera ---------------- */

function CameraMenu({ facets, value, onPick }: { facets?: Facets; value: string; onPick: (c: string) => void }) {
  const [q, setQ] = useState("");
  const list = (facets?.cameras ?? []).filter((c) => matchesQuery(q, c.model));
  return (
    <>
      <input type="search" className="fmenu-search" placeholder="Find a camera" value={q} onChange={(e) => setQ(e.target.value)} autoFocus />
      <div className="fmenu-list">
        <button className={cls("fmenu-item", !value && "on")} onClick={() => onPick("")}>Any camera</button>
        {list.map((c) => (
          <button key={c.model} className={cls("fmenu-item", value === c.model && "on")} onClick={() => onPick(c.model)}>
            {c.model} <span className="faint small">{c.count.toLocaleString()}</span>
          </button>
        ))}
        {!list.length && <div className="small faint" style={{ padding: 8 }}>No camera matches.</div>}
      </div>
    </>
  );
}
