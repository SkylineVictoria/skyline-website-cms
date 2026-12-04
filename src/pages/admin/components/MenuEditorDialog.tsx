// MENU-EDITOR (owner, 2026-12-04: "can u allow me to move menu items drag and drop from one place to other including edit name also in case
// admin want to change"). An Admin arranges the sidebar for everyone: drag a link to another place or group (or use its arrows and "Move to"
// on a phone), rename links and groups, add a group, move groups up and down. Saved by public.admin_menu_layout_save; "Standard menu" removes
// the saved layout. Only links that already exist are arranged; access to each page is unchanged.
// rule-policy: technical menu-editor 2026-12-04 owner (MENU-EDITOR): the admin's stored arrangement and names of the sidebar; no configurable value.
import { useMemo, useState } from "react";
import { Modal } from "@/pages/admin/components/ui";
import { supabase } from "@/pages/admin/lib/supabase";

export type MenuLayout = { groups: { id: string; label?: string; items: string[] }[]; labels?: Record<string, string> };
export type EditorEntry = { id: string; label: string; icon: string; children?: EditorEntry[] };
type Item = { id: string; label: string; base: string; icon: string };
type Group = { id: string; label: string; base: string; icon: string; items: Item[] };

const input = "min-w-0 flex-1 rounded-md border border-background-300 bg-white px-2 py-1 text-sm";
const iconBtn = "grid h-7 w-7 flex-none place-items-center rounded-md text-foreground-600 hover:bg-background-200 disabled:opacity-30";

export default function MenuEditorDialog({ menu, standard, onClose, onSaved }: {
  /** The menu as it is shown now (with any saved layout) and as the standard menu would be (for the original names). */
  menu: EditorEntry[]; standard: EditorEntry[]; onClose: () => void; onSaved: (layout: MenuLayout | null) => void;
}) {
  const baseNames = useMemo(() => {
    const out = new Map<string, string>();
    for (const g of standard) { out.set(g.id, g.label); for (const c of g.children ?? []) out.set(c.id, c.label); }
    return out;
  }, [standard]);
  const [groups, setGroups] = useState<Group[]>(() => menu.filter((g) => g.children?.length).map((g) => ({
    id: g.id, label: g.label, base: baseNames.get(g.id) ?? g.label, icon: g.icon,
    items: (g.children ?? []).map((c) => ({ id: c.id, label: c.label, base: baseNames.get(c.id) ?? c.label, icon: c.icon })) })));
  const [drag, setDrag] = useState<{ g: number; i: number } | null>(null);
  const [over, setOver] = useState<string>("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const moveItem = (from: { g: number; i: number }, toG: number, toI: number) => setGroups((cur) => {
    const next = cur.map((g) => ({ ...g, items: [...g.items] }));
    const [item] = next[from.g].items.splice(from.i, 1);
    const at = from.g === toG && from.i < toI ? toI - 1 : toI;
    next[toG].items.splice(Math.max(0, Math.min(at, next[toG].items.length)), 0, item);
    return next;
  });
  const moveGroup = (g: number, by: -1 | 1) => setGroups((cur) => {
    const next = [...cur]; const to = g + by;
    if (to < 0 || to >= next.length) return cur;
    [next[g], next[to]] = [next[to], next[g]];
    return next;
  });
  const rename = (g: number, i: number | null, label: string) => setGroups((cur) => cur.map((x, k) => k !== g ? x
    : i === null ? { ...x, label } : { ...x, items: x.items.map((it, j) => j === i ? { ...it, label } : it) }));
  const addGroup = () => setGroups((cur) => [...cur, { id: `custom-${Date.now().toString(36)}`, label: "New group", base: "", icon: "ri-folder-line", items: [] }]);
  const removeGroup = (g: number) => setGroups((cur) => cur.filter((_, k) => k !== g));

  const save = async (layout: MenuLayout | null) => {
    if (layout && groups.some((g) => !g.label.trim() || g.items.some((i) => !i.label.trim()))) { setError("Every group and link needs a name."); return; }
    setBusy(true); setError("");
    const { error: e } = await supabase.rpc("admin_menu_layout_save", { p_layout: layout });
    setBusy(false);
    if (e) { setError(e.message); return; }
    onSaved(layout);
  };
  const toLayout = (): MenuLayout => ({
    groups: groups.filter((g) => g.items.length).map((g) => ({ id: g.id, label: g.label.trim(), items: g.items.map((i) => i.id) })),
    labels: Object.fromEntries(groups.flatMap((g) => g.items).filter((i) => i.label.trim() !== i.base).map((i) => [i.id, i.label.trim()])),
  });
  const empties = groups.filter((g) => !g.items.length).length;

  return <Modal open title="Edit menu" width="max-w-2xl" onClose={onClose} footer={<div className="flex w-full flex-wrap items-center gap-2">
    <button type="button" disabled={busy} onClick={() => { if (window.confirm("Go back to the standard menu? Your arrangement and names are removed.")) void save(null); }}
      className="rounded-lg px-3 py-2 text-sm font-semibold text-red-700 hover:bg-red-50" data-testid="menu-standard">Standard menu</button>
    <span className="ml-auto" />
    <button type="button" onClick={onClose} disabled={busy} className="rounded-lg border border-background-300 bg-white px-3 py-2 text-sm font-semibold text-foreground-700 hover:bg-background-100">Cancel</button>
    <button type="button" disabled={busy} onClick={() => void save(toLayout())} data-testid="menu-save"
      className="rounded-lg bg-primary-600 px-4 py-2 text-sm font-semibold text-white hover:bg-primary-700 disabled:opacity-50">{busy ? "Saving…" : "Save menu"}</button>
  </div>}>
    <div className="space-y-3 text-sm" data-testid="menu-editor">
      <p className="text-foreground-600">Drag a link to a new place or group, or use its arrows and Move to. Type to rename. The menu changes for everyone; who can open each page stays the same.</p>
      {error ? <p role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-red-700">{error}</p> : null}
      {groups.map((g, gi) => <section key={g.id} className="rounded-lg border border-background-200"
        onDragOver={(e) => { if (drag) { e.preventDefault(); setOver(`${gi}:end`); } }}
        onDrop={(e) => { e.preventDefault(); if (drag && over === `${gi}:end`) moveItem(drag, gi, g.items.length); setDrag(null); setOver(""); }}>
        <div className="flex items-center gap-1.5 border-b border-background-200 bg-background-100 px-2 py-1.5">
          <i className={`${g.icon} text-base text-foreground-600`} aria-hidden="true" />
          <input className={input + " font-semibold"} value={g.label} maxLength={60} aria-label={`Group name: ${g.base || g.label}`} onChange={(e) => rename(gi, null, e.target.value)} />
          <button type="button" className={iconBtn} disabled={gi === 0} onClick={() => moveGroup(gi, -1)} aria-label={`Move ${g.label} up`}><i className="ri-arrow-up-line" aria-hidden="true" /></button>
          <button type="button" className={iconBtn} disabled={gi === groups.length - 1} onClick={() => moveGroup(gi, 1)} aria-label={`Move ${g.label} down`}><i className="ri-arrow-down-line" aria-hidden="true" /></button>
          {!g.items.length ? <button type="button" className={iconBtn} onClick={() => removeGroup(gi)} aria-label={`Remove the empty group ${g.label}`}><i className="ri-delete-bin-line" aria-hidden="true" /></button> : null}
        </div>
        <ul className="divide-y divide-background-100">
          {g.items.map((it, ii) => <li key={it.id} draggable={!busy}
            onDragStart={(e) => { setDrag({ g: gi, i: ii }); e.dataTransfer.effectAllowed = "move"; }}
            onDragOver={(e) => { if (drag) { e.preventDefault(); e.stopPropagation(); setOver(`${gi}:${ii}`); } }}
            onDrop={(e) => { e.preventDefault(); e.stopPropagation(); if (drag) moveItem(drag, gi, ii); setDrag(null); setOver(""); }}
            onDragEnd={() => { setDrag(null); setOver(""); }}
            className={"flex flex-wrap items-center gap-1.5 px-2 py-1.5 " + (over === `${gi}:${ii}` && drag ? "border-t-2 border-t-primary-500" : "") + (drag?.g === gi && drag.i === ii ? " opacity-50" : "")}>
            <i className="ri-draggable cursor-grab text-foreground-400" aria-hidden="true" title="Drag to move" />
            <i className={`${it.icon} text-foreground-500`} aria-hidden="true" />
            <input className={input} value={it.label} maxLength={60} aria-label={`Name: ${it.base}`} onChange={(e) => rename(gi, ii, e.target.value)} />
            {it.label.trim() !== it.base ? <span className="text-xs text-foreground-500" title="Standard name">was {it.base}</span> : null}
            <button type="button" className={iconBtn} disabled={ii === 0} onClick={() => moveItem({ g: gi, i: ii }, gi, ii - 1)} aria-label={`Move ${it.label} up`}><i className="ri-arrow-up-s-line" aria-hidden="true" /></button>
            <button type="button" className={iconBtn} disabled={ii === g.items.length - 1} onClick={() => moveItem({ g: gi, i: ii }, gi, ii + 2)} aria-label={`Move ${it.label} down`}><i className="ri-arrow-down-s-line" aria-hidden="true" /></button>
            <select aria-label={`Move ${it.label} to`} value="" onChange={(e) => { const to = Number(e.target.value); if (e.target.value !== "") moveItem({ g: gi, i: ii }, to, groups[to].items.length); }}
              className="rounded-md border border-background-300 bg-white px-1 py-1 text-xs">
              <option value="">Move to…</option>
              {groups.map((o, oi) => oi === gi ? null : <option key={o.id} value={oi}>{o.label || "Group"}</option>)}
            </select>
          </li>)}
          {!g.items.length ? <li className={"px-3 py-4 text-center text-xs text-foreground-500 " + (over === `${gi}:end` ? "bg-primary-50" : "")}>Drop links here</li> : null}
        </ul>
      </section>)}
      <button type="button" onClick={addGroup} className="rounded-lg border border-dashed border-background-300 px-3 py-2 text-sm font-semibold text-foreground-700 hover:bg-background-100">
        <i className="ri-add-line mr-1" aria-hidden="true" />Add a group</button>
      {empties ? <p className="text-xs text-foreground-500">Groups left empty are not shown.</p> : null}
    </div>
  </Modal>;
}
