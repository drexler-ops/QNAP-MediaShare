import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { useLocation, useNavigationType, useSearchParams } from "react-router-dom";
import { api, DEFAULT_CONFIG, type AppConfig, type FileInfo } from "./api";
import { cls, duration, thumbUrl } from "./util";

/* ---------------- deployment config (app name, map tiles) ---------------- */

export function useAppConfig(): AppConfig {
  const q = useQuery({
    queryKey: ["app-config"],
    queryFn: () => api<AppConfig>("/api/config"),
    staleTime: Infinity,
  });
  const cfg = q.data ?? DEFAULT_CONFIG;
  useEffect(() => {
    document.title = cfg.app_name;
  }, [cfg.app_name]);
  return cfg;
}

export function Brand({ compact }: { compact?: boolean }) {
  const { app_name } = useAppConfig();
  return (
    <div className="brand" style={compact ? { padding: 0 } : undefined}>
      <div className="brand-mark" />
      {app_name}
    </div>
  );
}

/* ---------------- long-press (touch: hold a tile to start selecting) ---------------- */

export function useMediaQuery(query: string): boolean {
  const get = () => typeof window !== "undefined" && !!window.matchMedia?.(query).matches;
  const [match, setMatch] = useState(get);
  useEffect(() => {
    const mq = window.matchMedia?.(query);
    if (!mq) return;
    const on = () => setMatch(mq.matches);
    on();
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, [query]);
  return match;
}

/**
 * Multi-select for a grid of tiles.
 *
 * - Tap/click a tile while selecting to toggle it; Shift-click selects a range.
 * - Touch: long-press a tile to start selecting; keep the finger down and drag to select a range.
 * - Mouse: press on a tile and drag across others to select a range (`mouseDrag: "always"` also
 *   starts select mode; `"selecting"` only works once select mode is on, e.g. where plain dragging
 *   reorders tiles). Dragging from an already-selected tile deselects instead.
 * - Near the top/bottom edge while dragging, the page scrolls.
 * - Deselecting the last tile leaves select mode.
 *
 * Spread `tileProps(index)` on each tile and call `click(index, event)` first in its onClick:
 * it returns true when the click was handled as a selection.
 */
export function useTileSelection<K>(keys: K[], opts: { enabled?: boolean; mouseDrag?: "always" | "selecting" } = {}) {
  const enabled = opts.enabled ?? true;
  const mouseDrag = opts.mouseDrag ?? "always";
  const [selecting, setSelecting] = useState(false);
  const [selected, setSelected] = useState<Set<K>>(new Set());
  const st = useRef({ keys, selected, selecting, enabled, mouseDrag });
  st.current = { keys, selected, selecting, enabled, mouseDrag };
  const anchor = useRef<number | null>(null);
  const consumed = useRef(false);
  const timer = useRef<number | undefined>(undefined);
  const press = useRef<{ idx: number; x: number; y: number; type: string; id: number } | null>(null);
  const drag = useRef<{ from: number; to: number; add: boolean; base: Set<K>; result: Set<K>; x: number; y: number; scroller: HTMLElement } | null>(null);
  const raf = useRef<number | undefined>(undefined);

  const stop = useCallback(() => {
    setSelecting(false);
    setSelected(new Set());
    anchor.current = null;
  }, []);
  const start = useCallback(() => setSelecting(true), []);

  const paint = () => {
    const d = drag.current;
    if (!d) return;
    const n = new Set(d.base);
    const ks = st.current.keys;
    for (let i = Math.min(d.from, d.to); i <= Math.max(d.from, d.to); i++) {
      if (i >= ks.length) break;
      if (d.add) n.add(ks[i]);
      else n.delete(ks[i]);
    }
    d.result = n;
    setSelected(n);
  };
  const tileAt = (x: number, y: number): number | null => {
    const el = document.elementFromPoint(x, y)?.closest<HTMLElement>("[data-sel-idx]");
    return el ? Number(el.dataset.selIdx) : null;
  };
  const scrollParent = (el: Element | null): HTMLElement => {
    for (let n = el?.parentElement; n; n = n.parentElement) {
      const oy = getComputedStyle(n).overflowY;
      if ((oy === "auto" || oy === "scroll") && n.scrollHeight > n.clientHeight) return n;
    }
    return (document.scrollingElement as HTMLElement) ?? document.documentElement;
  };
  const autoScroll = () => {
    const d = drag.current;
    if (!d) return;
    const edge = 70;
    const r = d.scroller === document.scrollingElement ? { top: 0, bottom: window.innerHeight } : d.scroller.getBoundingClientRect();
    const v = d.y < r.top + edge ? -(r.top + edge - d.y) : d.y > r.bottom - edge ? d.y - (r.bottom - edge) : 0;
    if (v) {
      d.scroller.scrollTop += Math.max(-24, Math.min(24, v / 3));
      const i = tileAt(d.x, d.y);
      if (i !== null && i !== d.to) {
        d.to = i;
        paint();
      }
    }
    raf.current = requestAnimationFrame(autoScroll);
  };
  const beginDrag = (idx: number, x: number, y: number, target: Element) => {
    const { keys: ks, selected: sel, selecting: on } = st.current;
    const add = !(on && sel.has(ks[idx]));
    drag.current = { from: idx, to: idx, add, base: on ? new Set(sel) : new Set(), result: new Set(), x, y, scroller: scrollParent(target) };
    setSelecting(true);
    anchor.current = idx;
    consumed.current = true;
    paint();
    cancelAnimationFrame(raf.current!);
    raf.current = requestAnimationFrame(autoScroll);
  };

  // Window-level listeners: the finger/mouse leaves the starting tile while dragging.
  useEffect(() => {
    const move = (e: PointerEvent) => {
      const p = press.current;
      const d = drag.current;
      if (d) {
        d.x = e.clientX;
        d.y = e.clientY;
        const i = tileAt(e.clientX, e.clientY);
        if (i !== null && i !== d.to) {
          d.to = i;
          paint();
        }
        return;
      }
      if (!p || p.id !== e.pointerId) return;
      const moved = Math.hypot(e.clientX - p.x, e.clientY - p.y);
      if (p.type === "mouse") {
        if (moved > 6) {
          const target = document.elementFromPoint(p.x, p.y);
          press.current = null;
          if (target) beginDrag(p.idx, e.clientX, e.clientY, target);
        }
      } else if (moved > 10) {
        // Finger moved before the long-press fired: it's a scroll.
        window.clearTimeout(timer.current);
        press.current = null;
      }
    };
    const end = () => {
      window.clearTimeout(timer.current);
      press.current = null;
      const d = drag.current;
      if (!d) return;
      drag.current = null;
      cancelAnimationFrame(raf.current!);
      if (!d.add && d.result.size === 0) stop();
    };
    // While drag-selecting with a finger, stop the page from scrolling instead.
    const touchMove = (e: TouchEvent) => {
      if (drag.current && e.cancelable) e.preventDefault();
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", end);
    window.addEventListener("pointercancel", end);
    window.addEventListener("touchmove", touchMove, { passive: false });
    return () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", end);
      window.removeEventListener("pointercancel", end);
      window.removeEventListener("touchmove", touchMove);
      cancelAnimationFrame(raf.current!);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const lastType = useRef("mouse");

  const tileProps = (idx: number) => {
    const mouseOk = enabled && (mouseDrag === "always" || selecting);
    return {
      "data-sel-idx": idx,
      onPointerDown: (e: React.PointerEvent) => {
        consumed.current = false;
        lastType.current = e.pointerType;
        if (!st.current.enabled) return;
        if (e.pointerType === "mouse") {
          if (e.button !== 0 || e.shiftKey || !mouseOk) return;
          press.current = { idx, x: e.clientX, y: e.clientY, type: "mouse", id: e.pointerId };
          return;
        }
        press.current = { idx, x: e.clientX, y: e.clientY, type: e.pointerType, id: e.pointerId };
        window.clearTimeout(timer.current);
        const target = e.currentTarget as Element;
        timer.current = window.setTimeout(() => {
          if (!press.current || press.current.idx !== idx) return;
          press.current = null;
          navigator.vibrate?.(15);
          beginDrag(idx, e.clientX, e.clientY, target);
        }, 450);
      },
      onContextMenu: (e: React.MouseEvent) => {
        if (lastType.current !== "mouse") e.preventDefault(); // no long-press menu on touch
      },
      onDragStart: mouseOk ? (e: React.DragEvent) => e.preventDefault() : undefined,
    };
  };

  /** Call first in a tile's onClick. True = handled as selection (don't open the item). */
  const click = (idx: number, e: React.MouseEvent): boolean => {
    if (consumed.current) {
      consumed.current = false;
      return true;
    }
    if (!st.current.selecting) return false;
    const ks = st.current.keys;
    const n = new Set(st.current.selected);
    if (e.shiftKey && anchor.current !== null) {
      for (let i = Math.min(anchor.current, idx); i <= Math.max(anchor.current, idx); i++) n.add(ks[i]);
    } else if (n.has(ks[idx])) n.delete(ks[idx]);
    else n.add(ks[idx]);
    anchor.current = idx;
    if (n.size === 0) stop();
    else setSelected(n);
    return true;
  };

  return { selecting, selected, setSelected, start, stop, tileProps, click };
}

/* ---------------- list state kept in the address ---------------- */

// Page, filters and search live in the URL (?page=3&status=open), so Back, reload and a shared link all
// return to the same place. Changes replace the current history entry rather than adding one.
// Each change starts from the address as it is now (not as of the last render), so two changes made in
// the same click (say a new filter and "back to page 1") both stick.
function useWriteParams() {
  const [, setParams] = useSearchParams();
  return useCallback(
    (patch: Record<string, string | null>) =>
      setParams(
        () => {
          const next = new URLSearchParams(window.location.search);
          for (const [k, v] of Object.entries(patch)) {
            if (v === null || v === "") next.delete(k);
            else next.set(k, v);
          }
          return next;
        },
        { replace: true },
      ),
    [setParams],
  );
}

/** One text value from the URL; the fallback (usually "") means "no parameter". */
export function useParam(key: string, fallback = ""): [string, (v: string) => void] {
  const [params] = useSearchParams();
  const write = useWriteParams();
  const value = params.get(key) ?? fallback;
  const set = useCallback((v: string) => write({ [key]: v === fallback ? null : v }), [write, key, fallback]);
  return [value, set];
}

/** A whole set of filters from the URL. Keys left at their default are not written. */
export function useParamObject<T extends Record<string, string>>(defaults: T): [T, (v: T) => void] {
  const [params] = useSearchParams();
  const write = useWriteParams();
  const search = params.toString();
  const value = useMemo(() => {
    const out = { ...defaults };
    for (const k of Object.keys(defaults) as (keyof T & string)[]) {
      const v = params.get(k);
      if (v !== null) (out as Record<string, string>)[k] = v;
    }
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [search, defaults]);
  const set = useCallback(
    (v: T) => write(Object.fromEntries(Object.keys(defaults).map((k) => [k, v[k] === defaults[k] ? null : v[k]]))),
    [write, defaults],
  );
  return [value, set];
}

/** Current page from the URL (?page=2). Page 1 = no parameter. */
export function usePageParam(key = "page"): [number, (n: number) => void] {
  const [params] = useSearchParams();
  const write = useWriteParams();
  const page = Math.max(1, Math.floor(Number(params.get(key))) || 1);
  const set = useCallback((n: number) => write({ [key]: n <= 1 ? null : String(n) }), [key, write]);
  return [page, set];
}

/**
 * Remembers how far down each page you had scrolled. Going Back (or Forward) to a page returns there,
 * waiting for the list to load if needed; opening a new page starts at the top.
 */
export function ScrollMemory() {
  const loc = useLocation();
  const nav = useNavigationType();
  useEffect(() => {
    try {
      window.history.scrollRestoration = "manual";
    } catch {
      /* not supported */
    }
  }, []);
  // Save as you scroll (the last value is written when you leave, before the next page can change it).
  useEffect(() => {
    const key = `scroll:${loc.key}`;
    let last = window.scrollY;
    let t = 0;
    const write = () => {
      try {
        sessionStorage.setItem(key, String(Math.round(last)));
      } catch {
        /* storage unavailable */
      }
    };
    const onScroll = () => {
      last = window.scrollY;
      window.clearTimeout(t);
      t = window.setTimeout(write, 150);
    };
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      window.removeEventListener("scroll", onScroll);
      window.clearTimeout(t);
      write();
    };
  }, [loc.key]);
  // Restore on Back/Forward; top of page on a new page. Replacing within a page (page/filter changes) leaves
  // scroll alone; a replace that opens another page (a link out of the photo viewer) starts at the top.
  const path = useRef(loc.pathname);
  useEffect(() => {
    const samePage = path.current === loc.pathname;
    path.current = loc.pathname;
    if (nav === "PUSH" || (nav === "REPLACE" && !samePage)) {
      window.scrollTo(0, 0);
      return;
    }
    if (nav !== "POP") return;
    let target = 0;
    try {
      target = Number(sessionStorage.getItem(`scroll:${loc.key}`)) || 0;
    } catch {
      /* storage unavailable */
    }
    if (target <= 0) return;
    let frame = 0;
    const until = performance.now() + 4000;
    const stop = () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("wheel", stop);
      window.removeEventListener("touchstart", stop);
      window.removeEventListener("keydown", stop);
    };
    // The list may still be loading: keep trying until the page is tall enough, you scroll yourself, or 4 s pass.
    const tick = () => {
      window.scrollTo(0, target);
      if (Math.abs(window.scrollY - target) <= 2 || performance.now() > until) return stop();
      frame = requestAnimationFrame(tick);
    };
    window.addEventListener("wheel", stop, { passive: true });
    window.addEventListener("touchstart", stop, { passive: true });
    window.addEventListener("keydown", stop);
    tick();
    return stop;
  }, [loc.key, nav]);
  return null;
}

export const pageCount = (total: number, size: number) => Math.max(1, Math.ceil(total / size));
export const pageSlice = <T,>(list: T[], page: number, size: number): T[] => list.slice((page - 1) * size, page * size);

/** Prev / "Page x of y" / Next. Scrolls back to the top of the list when the page changes (bottom pager). */
export function Pager({ page, pages, onPage, top }: { page: number; pages: number; onPage: (n: number) => void; top?: boolean }) {
  if (pages <= 1) return null;
  const go = (n: number) => {
    onPage(Math.min(pages, Math.max(1, n)));
    if (!top) window.scrollTo({ top: 0 });
  };
  return (
    <nav className={cls("pager", top && "pager-top")} aria-label="Pages">
      <button className="btn sm" disabled={page <= 1} onClick={() => go(1)} aria-label="First page">«</button>
      <button className="btn sm" disabled={page <= 1} onClick={() => go(page - 1)}>‹ Prev</button>
      <span className="muted small">Page {page.toLocaleString()} of {pages.toLocaleString()}</span>
      <button className="btn sm" disabled={page >= pages} onClick={() => go(page + 1)}>Next ›</button>
      <button className="btn sm" disabled={page >= pages} onClick={() => go(pages)} aria-label="Last page">»</button>
    </nav>
  );
}

/* ---------------- toasts ---------------- */

type Toast = { id: number; text: string; error?: boolean };
const ToastCtx = createContext<(text: string, error?: boolean) => void>(() => {});

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const push = useCallback((text: string, error = false) => {
    const id = Date.now() + Math.random();
    setToasts((t) => [...t, { id, text, error }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), error ? 7000 : 4000);
  }, []);
  return (
    <ToastCtx.Provider value={push}>
      {children}
      <div className="toasts" role="status" aria-live="polite">
        {toasts.map((t) => (
          <div key={t.id} className={cls("toast", t.error && "error")}>
            {t.text}
          </div>
        ))}
      </div>
    </ToastCtx.Provider>
  );
}

export const useToast = () => useContext(ToastCtx);

/* ---------------- modal ---------------- */

export function Modal({
  title,
  onClose,
  children,
  footer,
  wide,
  z,
}: {
  title: ReactNode;
  onClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
  wide?: boolean;
  /** Stacking level; raise above the full-screen viewer (3000) when opened from it. */
  z?: number;
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  return (
    <div className="overlay" style={z ? { zIndex: z } : undefined} onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className={cls("modal", wide && "wide")} role="dialog" aria-modal="true">
        <div className="modal-head">
          <h2 style={{ margin: 0 }} className="grow">
            {title}
          </h2>
          <button className="btn ghost sm" onClick={onClose} aria-label="Close">
            ✕
          </button>
        </div>
        <div className="modal-body">{children}</div>
        {footer && <div className="modal-foot">{footer}</div>}
      </div>
    </div>
  );
}

export function Confirm({
  title,
  children,
  confirmLabel,
  danger,
  busy,
  onConfirm,
  onCancel,
}: {
  title: string;
  children: ReactNode;
  confirmLabel: string;
  danger?: boolean;
  busy?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  return (
    <Modal
      title={title}
      onClose={onCancel}
      footer={
        <>
          <button className="btn" onClick={onCancel}>
            Cancel
          </button>
          <button className={cls("btn", danger ? "danger" : "primary")} onClick={onConfirm} disabled={busy} autoFocus>
            {busy ? <span className="spinner" /> : null}
            {confirmLabel}
          </button>
        </>
      }
    >
      {children}
    </Modal>
  );
}

/* ---------------- thumbs ---------------- */

export function Thumb({
  file,
  size = 64,
  big,
  flag,
  className,
  live,
}: {
  file: Pick<FileInfo, "id" | "thumb" | "kind" | "duration" | "ext"> | null | undefined;
  size?: number | string;
  big?: boolean;
  /** Status shown as a badge (e.g. "In quarantine"). Images are never dimmed or filtered: that reads as "worse copy". */
  flag?: string | null;
  className?: string;
  live?: boolean;
}) {
  const [failed, setFailed] = useState(false);
  const style = typeof size === "number" ? { width: size, height: size } : { width: size };
  if (!file) return <div className="thumb" style={style} />;
  return (
    <div className={cls("thumb", flag && "flagged", className)} style={style}>
      {flag && <span className="badge thumb-flag">{flag}</span>}
      {file.thumb && !failed ? (
        <img src={thumbUrl(file.id, big ? "l" : "s")} loading="lazy" alt="" onError={() => setFailed(true)} />
      ) : (
        <div className="ph">{file.ext.toUpperCase()}</div>
      )}
      {(file.kind === "video" || live) && (
        <div className="corner">
          {file.kind === "video" && <span className="badge">▶ {duration(file.duration)}</span>}
          {live && <span className="badge">LIVE</span>}
        </div>
      )}
    </div>
  );
}

/* ---------------- search ---------------- */

const fold = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

/** True when every word of the query appears in one of the texts (case- and accent-insensitive). */
export function matchesQuery(query: string, ...texts: (string | null | undefined)[]): boolean {
  const words = fold(query).split(/\s+/).filter(Boolean);
  if (!words.length) return true;
  const hay = fold(texts.filter(Boolean).join(" "));
  return words.every((w) => hay.includes(w));
}

/** The app's standard search field: magnifier, clear button, Esc clears. */
export function SearchBox({
  value,
  onChange,
  placeholder = "Search",
  className,
  autoFocus,
}: {
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
  className?: string;
  autoFocus?: boolean;
}) {
  return (
    <div className={cls("searchbox", className)}>
      <span className="searchbox-icon" aria-hidden="true">⌕</span>
      <input
        type="search"
        value={value}
        placeholder={placeholder}
        aria-label={placeholder}
        autoFocus={autoFocus}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => { if (e.key === "Escape" && value) { e.stopPropagation(); onChange(""); } }}
      />
      {value && <button type="button" className="searchbox-clear" onClick={() => onChange("")} aria-label="Clear search">✕</button>}
    </div>
  );
}

export function Spinner() {
  return <span className="spinner" aria-label="Loading" />;
}

export function Loading({ what = "Loading" }: { what?: string }) {
  return (
    <div className="empty">
      <Spinner /> <div className="small" style={{ marginTop: 8 }}>{what}…</div>
    </div>
  );
}

/* ---------------- icons (inline SVG, stroke = currentColor) ---------------- */

const I = (d: ReactNode) => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
    {d}
  </svg>
);

export const Icons = {
  overview: I(<><rect x="3" y="3" width="7" height="7" rx="1.5" /><rect x="14" y="3" width="7" height="7" rx="1.5" /><rect x="3" y="14" width="7" height="7" rx="1.5" /><rect x="14" y="14" width="7" height="7" rx="1.5" /></>),
  review: I(<><rect x="2" y="5" width="9" height="14" rx="1.5" /><rect x="13" y="5" width="9" height="14" rx="1.5" /></>),
  albums: I(<><rect x="3" y="6" width="14" height="14" rx="2" /><path d="M7 3h12a2 2 0 0 1 2 2v12" /><path d="m3 16 4-4 4 4 2-2 4 4" /></>),
  people: I(<><circle cx="9" cy="8" r="3.5" /><path d="M2.5 20a6.5 6.5 0 0 1 13 0" /><circle cx="17" cy="9" r="2.5" /><path d="M16 14.2A5 5 0 0 1 21.5 19" /></>),
  upload: I(<><path d="M12 16V4" /><path d="m6 10 6-6 6 6" /><path d="M4 20h16" /></>),
  browse: I(<><rect x="3" y="4" width="18" height="16" rx="2" /><circle cx="9" cy="10" r="2" /><path d="m21 16-5-5-9 9" /></>),
  map: I(<><path d="M9 4 3 6v14l6-2 6 2 6-2V4l-6 2-6-2Z" /><path d="M9 4v14M15 6v14" /></>),
  pending: I(<><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></>),
  quarantine: I(<><path d="M4 7h16l-1.5 13h-13L4 7Z" /><path d="M9 7V4h6v3M10 11v6M14 11v6" /></>),
  audit: I(<><path d="M7 3h10l4 4v14H3V3h4" /><path d="M8 12h8M8 16h8M8 8h4" /></>),
  settings: I(<><circle cx="12" cy="12" r="3" /><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1Z" /></>),
};
