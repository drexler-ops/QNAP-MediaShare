// Confirm a Delete or Archive of one or more items (viewer, Browse, albums, people).
// Your own and unassigned files happen right away; anyone else's go to their owner for approval,
// labelled "Deletion" or "Archive" on the owner's Approvals page with the optional note.
import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { post, type Me } from "../api";
import { Modal, useToast } from "../ui";

export type RemoveAction = "delete" | "archive";
type Target = { id: number; owner_id: number | null; owner: string };
type Result = { done: number[]; requested: number[]; skipped: { id: number; error: string }[] };

const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString()} ${n === 1 ? one : many}`;

export function RemoveDialog({
  action,
  items,
  onClose,
  onDone,
  z,
}: {
  action: RemoveAction;
  items: Target[];
  onClose: () => void;
  /** Called after the request went through, with the items that were removed/archived immediately. */
  onDone?: (r: Result) => void;
  z?: number;
}) {
  const qc = useQueryClient();
  const toast = useToast();
  const me = qc.getQueryData<Me | null>(["me"]);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);

  const mine = items.filter((x) => x.owner_id === null || x.owner_id === me?.id);
  const others = items.filter((x) => !mine.includes(x));
  const owners = [...new Set(others.map((x) => x.owner))];
  const del = action === "delete";
  const what = plural(items.length, "item");

  const submit = async () => {
    setBusy(true);
    try {
      const r = await post<Result>("/api/items/remove", { item_ids: items.map((x) => x.id), action, note: note.trim() || null });
      const parts: string[] = [];
      if (r.done.length) parts.push(`${plural(r.done.length, "item")} ${del ? "moved to quarantine" : "archived"}`);
      if (r.requested.length) parts.push(`${plural(r.requested.length, "request")} sent for approval`);
      if (r.skipped.length) parts.push(`${r.skipped.length} skipped (${r.skipped[0].error})`);
      toast(parts.join(" · ") || "Nothing changed.", !r.done.length && !r.requested.length);
      for (const k of ["items", "item", "album", "person", "pending", "pending-count", "quarantine", "map", "groups"]) {
        qc.invalidateQueries({ queryKey: [k] });
      }
      onDone?.(r);
      onClose();
    } catch (e) {
      toast(e instanceof Error ? e.message : String(e), true);
      setBusy(false);
    }
  };

  return (
    <Modal
      title={del ? `Delete ${what}?` : `Archive ${what}?`}
      onClose={onClose}
      z={z}
      footer={
        <>
          <button className="btn" onClick={onClose}>Cancel</button>
          <button className={del ? "btn danger" : "btn primary"} disabled={busy} onClick={submit} autoFocus>
            {busy ? "Working…" : del ? "Delete" : "Archive"}
          </button>
        </>
      }
    >
      <div className="stack" style={{ gap: 10 }}>
        <p style={{ margin: 0 }}>
          {del
            ? "Deleted files move to quarantine on the NAS, where they can be restored for 30 days."
            : "Archived files disappear from Browse, Map and People but stay in their folder, in albums, and in backups. Find them under More → Archived in Browse."}
        </p>
        {mine.length > 0 && others.length > 0 && (
          <ul className="small" style={{ margin: 0, paddingLeft: 18 }}>
            <li><strong>{plural(mine.length, "item")}</strong> {mine.length === 1 ? "is yours" : "are yours"}: {del ? "deleted" : "archived"} right away.</li>
            <li><strong>{plural(others.length, "item")}</strong> belong to {owners.join(", ")}: sent to them for approval.</li>
          </ul>
        )}
        {mine.length === 0 && (
          <div className="banner info small">
            {items.length === 1 ? "This belongs" : "These belong"} to {owners.join(", ")}. {owners.length === 1 ? "They'll" : "Each owner will"} see it on
            the Approvals page as {del ? "a deletion" : "an archive"} request; nothing changes until they approve.
          </div>
        )}
        <label className="field">
          Note (optional)
          <input type="text" maxLength={300} value={note} onChange={(e) => setNote(e.target.value)} placeholder={del ? "e.g. blurry, screenshot" : "e.g. receipts, work photos"} />
        </label>
      </div>
    </Modal>
  );
}

/** "Archive" and "Delete" buttons for a selection bar; opens the confirmation for the selected items. */
export function RemoveButtons({ items, onDone }: { items: Target[]; onDone?: () => void }) {
  const [action, setAction] = useState<RemoveAction | null>(null);
  return (
    <>
      <button className="btn sm" disabled={!items.length} onClick={() => setAction("archive")}>▣ Archive</button>
      <button className="btn sm danger" disabled={!items.length} onClick={() => setAction("delete")}>🗑 Delete</button>
      {action && <RemoveDialog action={action} items={items} onClose={() => setAction(null)} onDone={() => onDone?.()} />}
    </>
  );
}
