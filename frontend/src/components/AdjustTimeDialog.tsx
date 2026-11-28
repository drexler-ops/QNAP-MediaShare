// "Adjust date & time": fix photos whose camera clock was wrong. Either shift everything by a fixed amount,
// or type the correct time for the first photo and move the rest by the same difference (like Apple
// Photos / Lightroom). Stored as an offset in the app; the files themselves are not changed.
import { useMemo, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { post, type ItemInfo, type Me } from "../api";
import { Modal, useToast } from "../ui";

type Result = { done: number[]; skipped: { id: number; error: string }[] };


/** "2008-04-15T03:12" for <input type=datetime-local>, from the server's naive local timestamp. */
const toLocalInput = (iso: string) => iso.slice(0, 16);
const parse = (s: string) => new Date(s.length === 16 ? `${s}:00` : s);
const fmt = (d: Date) =>
  d.toLocaleString(undefined, { year: "numeric", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

function describe(sec: number): string {
  const sign = sec < 0 ? "−" : "+";
  let s = Math.abs(sec);
  const d = Math.floor(s / 86400);
  s -= d * 86400;
  const h = Math.floor(s / 3600);
  s -= h * 3600;
  const m = Math.floor(s / 60);
  return `${sign}${[d && `${d} d`, h && `${h} h`, m && `${m} min`].filter(Boolean).join(" ") || "0"}`;
}

export function AdjustTimeDialog({ items, onClose, onDone, z }: { items: ItemInfo[]; onClose: () => void; onDone?: () => void; z?: number }) {
  const qc = useQueryClient();
  const toast = useToast();
  const me = qc.getQueryData<Me | null>(["me"]);
  const dated = useMemo(
    () => items.filter((x) => x.primary.taken_at).sort((a, b) => a.primary.taken_at!.localeCompare(b.primary.taken_at!)),
    [items],
  );
  const editable = dated.filter((x) => x.owner_id === null || x.owner_id === me?.id || me?.is_admin);
  const first = editable[0];
  const last = editable[editable.length - 1];
  const [mode, setMode] = useState<"set" | "shift">("set");
  const [target, setTarget] = useState(first ? toLocalInput(first.primary.taken_at!) : "");
  const [sign, setSign] = useState<1 | -1>(1);
  const [days, setDays] = useState(0);
  const [hours, setHours] = useState(0);
  const [minutes, setMinutes] = useState(0);
  const [busy, setBusy] = useState(false);

  const shift = !first
    ? 0
    : mode === "set"
      ? Math.round((parse(target).getTime() - parse(first.primary.taken_at!).getTime()) / 1000)
      : sign * (days * 86400 + hours * 3600 + minutes * 60);
  const after = (it: ItemInfo) => new Date(parse(it.primary.taken_at!).getTime() + shift * 1000);
  const blocked = items.length - editable.length;

  const submit = async () => {
    setBusy(true);
    try {
      const r = await post<Result>("/api/items/adjust-time", { item_ids: editable.map((x) => x.id), shift_seconds: shift });
      toast(`Adjusted ${r.done.length} ${r.done.length === 1 ? "photo" : "photos"} by ${describe(shift)}.${r.skipped.length ? ` ${r.skipped.length} skipped.` : ""}`);
      for (const k of ["items", "item", "album", "person", "map", "groups"]) qc.invalidateQueries({ queryKey: [k] });
      onDone?.();
      onClose();
    } catch (e) {
      toast(e instanceof Error ? e.message : String(e), true);
      setBusy(false);
    }
  };

  return (
    <Modal
      title={`Adjust date & time · ${editable.length} ${editable.length === 1 ? "photo" : "photos"}`}
      onClose={onClose}
      z={z}
      footer={
        <>
          <button className="btn" onClick={onClose}>Cancel</button>
          <button className="btn primary" disabled={busy || !first || !shift || Number.isNaN(shift)} onClick={submit}>
            {busy ? "Adjusting…" : `Adjust by ${shift && !Number.isNaN(shift) ? describe(shift) : "…"}`}
          </button>
        </>
      }
    >
      {!first ? (
        <p style={{ margin: 0 }}>None of the selected photos has a date you can adjust{blocked ? " (the others belong to someone else)" : ""}.</p>
      ) : (
        <div className="stack" style={{ gap: 12 }}>
          <div className="seg" role="tablist">
            <button className={mode === "set" ? "on" : ""} onClick={() => setMode("set")}>Set the correct time</button>
            <button className={mode === "shift" ? "on" : ""} onClick={() => setMode("shift")}>Shift by an amount</button>
          </div>
          {mode === "set" ? (
            <label className="field">
              The first photo ({first.primary.name}) was really taken at
              <input type="datetime-local" value={target} onChange={(e) => setTarget(e.target.value)} />
              <span className="small faint">Every other selected photo moves by the same amount.</span>
            </label>
          ) : (
            <div className="row" style={{ gap: 8, alignItems: "flex-end" }}>
              <div className="seg">
                <button className={sign === 1 ? "on" : ""} onClick={() => setSign(1)}>Later +</button>
                <button className={sign === -1 ? "on" : ""} onClick={() => setSign(-1)}>Earlier −</button>
              </div>
              <label className="field" style={{ width: 80 }}>Days<input type="number" min={0} value={days} onChange={(e) => setDays(Math.max(0, Number(e.target.value) || 0))} /></label>
              <label className="field" style={{ width: 80 }}>Hours<input type="number" min={0} max={23} value={hours} onChange={(e) => setHours(Math.max(0, Number(e.target.value) || 0))} /></label>
              <label className="field" style={{ width: 80 }}>Minutes<input type="number" min={0} max={59} value={minutes} onChange={(e) => setMinutes(Math.max(0, Number(e.target.value) || 0))} /></label>
            </div>
          )}
          <table className="tbl small">
            <thead><tr><th /><th>Now</th><th>After</th></tr></thead>
            <tbody>
              <tr><td>First</td><td>{fmt(parse(first.primary.taken_at!))}</td><td><strong>{fmt(after(first))}</strong></td></tr>
              {last !== first && <tr><td>Last</td><td>{fmt(parse(last.primary.taken_at!))}</td><td><strong>{fmt(after(last))}</strong></td></tr>}
            </tbody>
          </table>
          <p className="small muted" style={{ margin: 0 }}>
            The photo files aren't changed; the corrected time is stored in the app and kept if the files are re-read. Duplicates and
            date warnings are re-checked afterwards.
            {blocked > 0 && ` ${blocked} selected ${blocked === 1 ? "photo belongs" : "photos belong"} to someone else (or ${blocked === 1 ? "has" : "have"} no date) and won't change.`}
          </p>
        </div>
      )}
    </Modal>
  );
}

export function AdjustTimeButton({ items, onDone }: { items: ItemInfo[]; onDone?: () => void }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button className="btn sm" disabled={!items.length} onClick={() => setOpen(true)} title="Fix photos whose camera clock was wrong">🕑 Adjust time</button>
      {open && <AdjustTimeDialog items={items} onClose={() => setOpen(false)} onDone={onDone} />}
    </>
  );
}


