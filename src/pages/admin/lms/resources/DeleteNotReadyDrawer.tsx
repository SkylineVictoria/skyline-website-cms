import Drawer from "@/components/ui/Drawer";
import { dangerBtn, ghostBtn } from "./kit";

/**
 * DELETE-NOT-READY (owner 2026-12-10: "allow me to delete room trainer ... u can delete anything which is not ready"): the confirm drawer for
 * deleting rooms or trainers that are not ready (one, or every not-ready one shown). It says why each is not ready and what goes with it.
 */
// rule-policy: technical delete-not-ready 2026-12-10 owner (DELETE-NOT-READY): confirm drawer for deleting records that are not ready; wording only, no configurable value.
export default function DeleteNotReadyDrawer({ noun, items, goes, busy, error, onCancel, onConfirm }: {
  noun: string; items: { id: string; name: string; why: string }[]; goes: string[]; busy: boolean; error: string; onCancel: () => void; onConfirm: () => void;
}) {
  const many = items.length > 1;
  return <Drawer width="narrow" testId="delete-not-ready" onClose={() => { if (!busy) onCancel(); }}
    title={<span className="flex items-center gap-2"><span className="grid h-8 w-8 place-items-center rounded-lg bg-red-50 text-red-600"><i className="ri-delete-bin-line" aria-hidden="true" /></span>
      {many ? `Delete ${items.length} ${noun}s that are not ready?` : `Delete ${items[0]?.name ?? noun}?`}</span>}>
    <div className="space-y-4 text-sm">
      <ul className="divide-y divide-background-200 rounded-xl bg-white ring-1 ring-background-200">{items.map((x) => <li key={x.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
        <b className="text-foreground-950">{x.name}</b><span className="rounded-full bg-red-50 px-2 py-0.5 text-[11px] font-semibold text-red-800 ring-1 ring-red-200">Not ready: {x.why}</span></li>)}</ul>
      <div><p className="font-semibold text-foreground-900">What is deleted</p>
        <ul className="mt-1 list-disc space-y-0.5 pl-5 text-foreground-700">{goes.map((g) => <li key={g}>{g}</li>)}<li className="font-semibold text-red-700">This cannot be undone.</li></ul></div>
      {error ? <p role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-red-700">{error}</p> : null}
      <div className="flex justify-end gap-2 border-t border-background-200 pt-3">
        <button type="button" className={ghostBtn} disabled={busy} onClick={onCancel}>Cancel</button>
        <button type="button" className={`${dangerBtn} !bg-red-600 !text-white hover:!bg-red-700`} disabled={busy || !items.length} onClick={onConfirm} data-testid="delete-not-ready-confirm">
          <i className="ri-delete-bin-line" aria-hidden="true" />{busy ? "Deleting…" : many ? `Delete ${items.length}` : "Delete"}</button>
      </div>
    </div>
  </Drawer>;
}
