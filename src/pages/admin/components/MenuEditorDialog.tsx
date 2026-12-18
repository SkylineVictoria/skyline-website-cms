// MENU-EDITOR (owner, 2026-12-04: "can u allow me to move menu items drag and drop from one place to other including edit name also in case
// admin want to change"). An Admin arranges the sidebar for everyone: drag a link to another place or group (or use its arrows and "Move to"
// on a phone), rename links and groups, add a group, move groups up and down. Saved by public.admin_menu_layout_save; "Standard menu" removes
// the saved layout. Only links that already exist are arranged; access to each page is unchanged.
// MENU-HIDE (owner, 2026-12-04: "allow me to hide from menu and delete option also"): Hide keeps a link in its place but out of the sidebar
// (Show brings it back); Delete takes it out of the menu into "Deleted links" (Restore puts it back); a group can be deleted with its links.
// The page itself is never deleted and still opens by its address.
// MENU-SUBLINKS (owner, 2026-12-04: "Can't control sub menu since I can't see them"): a link's sub-links (Courses › Units, Cohorts › Batches)
// open under it with "Sub-links"; each is renamed, hidden, deleted / restored and moved up or down within its link.
// rule-policy: technical menu-editor 2026-12-04 owner (MENU-EDITOR): the admin's stored arrangement and names of the sidebar; no configurable value.
import { useMemo, useState, type ReactElement } from "react";
import { Modal } from "@/pages/admin/components/ui";
import { supabase } from "@/pages/admin/lib/supabase";
import SearchableSelect from "@/components/ui/SearchableSelect";

export type MenuLayout = {
  groups: { id: string; label?: string; items: string[] }[]; labels?: Record<string, string>; hidden?: string[]; removed?: string[];
  /** A link's sub-link order (MENU-SUBLINKS). */
  subOrder?: Record<string, string[]>;
};
export type EditorEntry = { id: string; label: string; icon: string; children?: EditorEntry[]; related?: EditorEntry[] };
type Item = { id: string; label: string; base: string; icon: string; hidden?: boolean; from?: string; parent?: string; subs: Item[] };
type Group = { id: string; label: string; base: string; icon: string; items: Item[] };

const input = "min-w-0 flex-1 rounded-md border border-background-300 bg-white px-2 py-1 text-sm";
const iconBtn = "grid h-8 w-8 flex-none place-items-center rounded-md text-foreground-600 hover:bg-background-200 disabled:opacity-30";

/** Change the list at `path` (indices from the group's links down to the link that owns the list; [] = the group's links). */
function mapList(list: Item[], path: number[], fn: (list: Item[]) => Item[]): Item[] {
  if (!path.length) return fn(list);
  const [head, ...tail] = path;
  return list.map((item, k) => k === head ? { ...item, subs: mapList(item.subs, tail, fn) } : item);
}
function findPath(list: Item[], id: string): number[] | null {
  for (let k = 0; k < list.length; k++) {
    if (list[k].id === id) return [k];
    const inner = findPath(list[k].subs, id);
    if (inner) return [k, ...inner];
  }
  return null;
}
const walk = (list: Item[]): Item[] => list.flatMap((item) => [item, ...walk(item.subs)]);
const swap = (list: Item[], a: number, b: number) => { if (b < 0 || b >= list.length) return list; const next = [...list]; [next[a], next[b]] = [next[b], next[a]]; return next; };

export default function MenuEditorDialog({ menu, standard, layout, onClose, onSaved }: {
  /** The menu with the saved layout, hidden and deleted links included, and as the standard menu would be (for the original names). */
  menu: EditorEntry[]; standard: EditorEntry[]; layout: MenuLayout | null; onClose: () => void; onSaved: (layout: MenuLayout | null) => void;
}) {
  const { baseNames, baseOrder } = useMemo(() => {
    const names = new Map<string, string>();
    const order = new Map<string, string>();
    const visit = (e: EditorEntry) => {
      names.set(e.id, e.label);
      if (e.related?.length) order.set(e.id, e.related.map((r) => r.id).join("|"));
      for (const c of [...(e.children ?? []), ...(e.related ?? [])]) visit(c);
    };
    standard.forEach(visit);
    return { baseNames: names, baseOrder: order };
  }, [standard]);
  const [initial] = useState(() => {
    const hiddenIds = new Set(Array.isArray(layout?.hidden) ? layout.hidden : []);
    const removedIds = new Set(Array.isArray(layout?.removed) ? layout.removed : []);
    const removedOut: Item[] = [];
    const itemOf = (c: EditorEntry, from: string, parent?: string): Item => {
      const subs = (c.related ?? []).flatMap((r) => { const it = itemOf(r, from, c.id); if (removedIds.has(r.id)) { removedOut.push(it); return []; } return [it]; });
      return { id: c.id, label: c.label, base: baseNames.get(c.id) ?? c.label, icon: c.icon, hidden: hiddenIds.has(c.id), from, parent, subs };
    };
    const groupsOut = menu.filter((g) => g.children?.length).map((g): Group => ({
      id: g.id, label: g.label, base: baseNames.get(g.id) ?? g.label, icon: g.icon,
      items: (g.children ?? []).flatMap((c) => { const it = itemOf(c, g.id); if (removedIds.has(c.id)) { removedOut.push(it); return []; } return [it]; }),
    })).filter((g) => g.items.length);
    return { groups: groupsOut, removed: removedOut };
  });
  const [groups, setGroups] = useState<Group[]>(initial.groups);
  const [removed, setRemoved] = useState<Item[]>(initial.removed);
  const [openSubs, setOpenSubs] = useState<Set<string>>(new Set());
  const [drag, setDrag] = useState<{ g: number; i: number } | null>(null);
  const [over, setOver] = useState<string>("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const editList = (g: number, path: number[], fn: (list: Item[]) => Item[]) =>
    setGroups((cur) => cur.map((x, k) => k === g ? { ...x, items: mapList(x.items, path, fn) } : x));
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
  const renameGroup = (g: number, label: string) => setGroups((cur) => cur.map((x, k) => k === g ? { ...x, label } : x));
  const addGroup = () => setGroups((cur) => [...cur, { id: `custom-${Date.now().toString(36)}`, label: "New group", base: "", icon: "ri-folder-line", items: [] }]);
  const deleteAt = (g: number, path: number[], i: number) => {
    const list = path.reduce<Item[]>((l, k) => l[k].subs, groups[g].items);
    const item = list[i];
    setRemoved((cur) => [...cur, { ...item, from: groups[g].id, hidden: false }]);
    editList(g, path, (l) => l.filter((_, j) => j !== i));
  };
  const removeGroup = (g: number) => {
    const group = groups[g];
    if (group.items.length && !window.confirm(`Delete the group ${group.label}? Its ${group.items.length} link(s) go to Deleted links, where you can restore them.`)) return;
    setRemoved((cur) => [...cur, ...group.items.map((it) => ({ ...it, from: group.id, parent: undefined, hidden: false }))]);
    setGroups((cur) => cur.filter((_, k) => k !== g));
  };
  const restore = (r: number) => {
    const item = removed[r];
    setRemoved((cur) => cur.filter((_, k) => k !== r));
    setGroups((cur) => {
      if (item.parent) {
        for (let g = 0; g < cur.length; g++) {
          const path = findPath(cur[g].items, item.parent);
          if (path) return cur.map((x, k) => k === g ? { ...x, items: mapList(x.items, path, (l) => [...l, item]) } : x);
        }
      }
      const top = { ...item, parent: undefined };
      const at = cur.findIndex((g) => g.id === item.from);
      if (at >= 0) return cur.map((g, k) => k === at ? { ...g, items: [...g.items, top] } : g);
      const standardGroup = standard.find((g) => g.id === item.from);
      return [...cur, { id: item.from ?? `custom-${Date.now().toString(36)}`, label: standardGroup?.label ?? "Restored", base: standardGroup?.label ?? "", icon: standardGroup?.icon ?? "ri-folder-line", items: [top] }];
    });
  };

  const save = async (next: MenuLayout | null) => {
    if (next && groups.some((g) => !g.label.trim() || walk(g.items).some((i) => !i.label.trim()))) { setError("Every group and link needs a name."); return; }
    setBusy(true); setError("");
    // rule-policy: technical menu-editor 2026-12-04 owner (MENU-EDITOR): saves through the Admin-only RPC; no configurable value.
    const { error: e } = await supabase.rpc("admin_menu_layout_save", { p_layout: next });
    setBusy(false);
    if (e) { setError(e.message); return; }
    onSaved(next);
  };
  const toLayout = (): MenuLayout => {
    const all = [...groups.flatMap((g) => walk(g.items)), ...walk(removed)];
    return {
      groups: groups.filter((g) => g.items.length).map((g) => ({ id: g.id, label: g.label.trim(), items: g.items.map((i) => i.id) })),
      labels: Object.fromEntries(all.filter((i) => i.label.trim() && i.label.trim() !== i.base).map((i) => [i.id, i.label.trim()])),
      hidden: all.filter((i) => i.hidden).map((i) => i.id),
      removed: removed.map((i) => i.id),
      subOrder: Object.fromEntries(all.filter((i) => i.subs.length && i.subs.map((s) => s.id).join("|") !== baseOrder.get(i.id)).map((i) => [i.id, i.subs.map((s) => s.id)])),
    };
  };
  const empties = groups.filter((g) => !g.items.length).length;

  /** Name, hide and delete for one link or sub-link. */
  const controls = (g: number, path: number[], i: number, it: Item) => <>
    {/* // rule-policy: technical menu-editor 2026-12-04 owner (MENU-EDITOR): link name, 60 characters as admin_menu_layout_save; no configurable value. */}
    <input className={input} value={it.label} maxLength={60} aria-label={`Name: ${it.base}`}
      onChange={(e) => { const label = e.target.value; editList(g, path, (l) => l.map((x, j) => j === i ? { ...x, label } : x)); }} />
    <button type="button" className={iconBtn} onClick={() => editList(g, path, (l) => l.map((x, j) => j === i ? { ...x, hidden: !x.hidden } : x))}
      aria-label={`${it.hidden ? "Show" : "Hide"} ${it.label}`} title={it.hidden ? "Show in the menu" : "Hide from the menu"}>
      <i className={it.hidden ? "ri-eye-line" : "ri-eye-off-line"} aria-hidden="true" /></button>
    <button type="button" className={iconBtn + " hover:text-red-700"} onClick={() => deleteAt(g, path, i)} aria-label={`Delete ${it.label} from the menu`} title="Delete from the menu">
      <i className="ri-delete-bin-line" aria-hidden="true" /></button>
  </>;
  const badges = (it: Item) => <>
    {it.label.trim() !== it.base ? <span className="text-xs text-foreground-500" title="Standard name">was {it.base}</span> : null}
    {it.hidden ? <span className="rounded bg-background-200 px-1.5 py-0.5 text-xs font-semibold text-foreground-600">Hidden</span> : null}
  </>;
  const subsToggle = (it: Item) => it.subs.length ? <button type="button" onClick={() => setOpenSubs((cur) => { const n = new Set(cur); if (n.has(it.id)) n.delete(it.id); else n.add(it.id); return n; })}
    aria-expanded={openSubs.has(it.id)} className="flex items-center gap-1 rounded-md px-2 py-1 text-xs font-semibold text-primary-700 hover:bg-primary-50" data-testid={`menu-subs-${it.id}`}>
    <i className={openSubs.has(it.id) ? "ri-arrow-down-s-line" : "ri-arrow-right-s-line"} aria-hidden="true" />Sub-links ({it.subs.length})</button> : null;
  const subRows = (g: number, path: number[], list: Item[]): ReactElement => <ul className="ml-3 border-l-2 border-background-200">
    {list.map((it, si) => <li key={it.id} className={"px-2 py-1 " + (it.hidden ? "bg-background-50 text-foreground-400" : "")}>
      <div className="flex items-center gap-1">
        <i className={`${it.icon} flex-none text-foreground-500`} aria-hidden="true" />
        {controls(g, path, si, it)}
      </div>
      <div className="flex flex-wrap items-center gap-1 pl-5">
        <button type="button" className={iconBtn} disabled={si === 0} onClick={() => editList(g, path, (l) => swap(l, si, si - 1))} aria-label={`Move ${it.label} up`}><i className="ri-arrow-up-s-line" aria-hidden="true" /></button>
        <button type="button" className={iconBtn} disabled={si === list.length - 1} onClick={() => editList(g, path, (l) => swap(l, si, si + 1))} aria-label={`Move ${it.label} down`}><i className="ri-arrow-down-s-line" aria-hidden="true" /></button>
        {subsToggle(it)}{badges(it)}
      </div>
      {it.subs.length && openSubs.has(it.id) ? subRows(g, [...path, si], it.subs) : null}
    </li>)}
  </ul>;

  return <Modal open title="Edit menu" width="max-w-2xl" onClose={onClose} footer={<div className="flex w-full flex-wrap items-center gap-2">
    <button type="button" disabled={busy} onClick={() => { if (window.confirm("Go back to the standard menu? Your arrangement and names are removed.")) void save(null); }}
      className="rounded-lg px-3 py-2 text-sm font-semibold text-red-700 hover:bg-red-50" data-testid="menu-standard">Standard menu</button>
    <span className="ml-auto" />
    <button type="button" onClick={onClose} disabled={busy} className="rounded-lg border border-background-300 bg-white px-3 py-2 text-sm font-semibold text-foreground-700 hover:bg-background-100">Cancel</button>
    <button type="button" disabled={busy} onClick={() => void save(toLayout())} data-testid="menu-save"
      className="rounded-lg bg-primary-600 px-4 py-2 text-sm font-semibold text-white hover:bg-primary-700 disabled:opacity-50">{busy ? "Saving…" : "Save menu"}</button>
  </div>}>
    <div className="space-y-3 text-sm" data-testid="menu-editor">
      <p className="text-foreground-600">Drag a link to a new place or group, or use its arrows and Move to. Type to rename. The eye hides a link (it stays in place); the bin deletes it to Deleted links. Sub-links opens a link&apos;s own links. The menu changes for everyone; who can open each page stays the same.</p>
      {error ? <p role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-red-700">{error}</p> : null}
      {groups.map((g, gi) => <section key={g.id} className="rounded-lg border border-background-200"
        onDragOver={(e) => { if (drag) { e.preventDefault(); setOver(`${gi}:end`); } }}
        onDrop={(e) => { e.preventDefault(); if (drag && over === `${gi}:end`) moveItem(drag, gi, g.items.length); setDrag(null); setOver(""); }}>
        <div className="flex items-center gap-1 border-b border-background-200 bg-background-100 px-2 py-1.5">
          <i className={`${g.icon} text-base text-foreground-600`} aria-hidden="true" />
          {/* // rule-policy: technical menu-editor 2026-12-04 owner (MENU-EDITOR): group name, 60 characters as admin_menu_layout_save; no configurable value. */}
          <input className={input + " font-semibold"} value={g.label} maxLength={60} aria-label={`Group name: ${g.base || g.label}`} onChange={(e) => renameGroup(gi, e.target.value)} />
          <button type="button" className={iconBtn} disabled={gi === 0} onClick={() => moveGroup(gi, -1)} aria-label={`Move ${g.label} up`}><i className="ri-arrow-up-line" aria-hidden="true" /></button>
          <button type="button" className={iconBtn} disabled={gi === groups.length - 1} onClick={() => moveGroup(gi, 1)} aria-label={`Move ${g.label} down`}><i className="ri-arrow-down-line" aria-hidden="true" /></button>
          <button type="button" className={iconBtn + " hover:text-red-700"} onClick={() => removeGroup(gi)} aria-label={`Delete the group ${g.label}`} title="Delete group"><i className="ri-delete-bin-line" aria-hidden="true" /></button>
        </div>
        <ul className="divide-y divide-background-100">
          {g.items.map((it, ii) => <li key={it.id} draggable={!busy}
            onDragStart={(e) => { setDrag({ g: gi, i: ii }); e.dataTransfer.effectAllowed = "move"; }}
            onDragOver={(e) => { if (drag) { e.preventDefault(); e.stopPropagation(); setOver(`${gi}:${ii}`); } }}
            onDrop={(e) => { e.preventDefault(); e.stopPropagation(); if (drag) moveItem(drag, gi, ii); setDrag(null); setOver(""); }}
            onDragEnd={() => { setDrag(null); setOver(""); }}
            className={"px-2 py-1.5 " + (it.hidden ? "bg-background-50 text-foreground-400 " : "") + (over === `${gi}:${ii}` && drag ? "border-t-2 border-t-primary-500" : "") + (drag?.g === gi && drag.i === ii ? " opacity-50" : "")}>
            <div className="flex items-center gap-1">
              <i className="ri-draggable hidden cursor-grab text-foreground-400 sm:inline" aria-hidden="true" title="Drag to move" />
              <i className={`${it.icon} flex-none text-foreground-500`} aria-hidden="true" />
              {controls(gi, [], ii, it)}
            </div>
            <div className="flex flex-wrap items-center gap-1 pl-5 pt-1">
              <button type="button" className={iconBtn} disabled={ii === 0} onClick={() => moveItem({ g: gi, i: ii }, gi, ii - 1)} aria-label={`Move ${it.label} up`}><i className="ri-arrow-up-s-line" aria-hidden="true" /></button>
              <button type="button" className={iconBtn} disabled={ii === g.items.length - 1} onClick={() => moveItem({ g: gi, i: ii }, gi, ii + 2)} aria-label={`Move ${it.label} down`}><i className="ri-arrow-down-s-line" aria-hidden="true" /></button>
              <SearchableSelect aria-label={`Move ${it.label} to`} value="" onChange={(e) => { const to = Number(e.target.value); if (e.target.value !== "") moveItem({ g: gi, i: ii }, to, groups[to].items.length); }}
                className="max-w-[9rem] rounded-md border border-background-300 bg-white px-1 py-1 text-xs">
                <option value="">Move to…</option>
                {groups.map((o, oi) => oi === gi ? null : <option key={o.id} value={oi}>{o.label || "Group"}</option>)}
              </SearchableSelect>
              {subsToggle(it)}
              {badges(it)}
            </div>
            {it.subs.length && openSubs.has(it.id) ? <div className="mt-1">{subRows(gi, [ii], it.subs)}</div> : null}
          </li>)}
          {!g.items.length ? <li className={"px-3 py-4 text-center text-xs text-foreground-500 " + (over === `${gi}:end` ? "bg-primary-50" : "")}>Drop links here</li> : null}
        </ul>
      </section>)}
      <button type="button" onClick={addGroup} className="rounded-lg border border-dashed border-background-300 px-3 py-2 text-sm font-semibold text-foreground-700 hover:bg-background-100">
        <i className="ri-add-line mr-1" aria-hidden="true" />Add a group</button>
      {empties ? <p className="text-xs text-foreground-500">Groups left empty are not shown.</p> : null}
      {removed.length ? <section className="rounded-lg border border-dashed border-background-300" data-testid="menu-deleted">
        <h3 className="border-b border-background-200 px-3 py-1.5 text-sm font-semibold text-foreground-700">Deleted links ({removed.length})</h3>
        <ul className="divide-y divide-background-100">
          {removed.map((it, ri) => <li key={it.id} className="flex items-center gap-2 px-3 py-1.5 text-foreground-500">
            <i className={`${it.icon}`} aria-hidden="true" /><span className="min-w-0 flex-1 truncate">{it.label}{it.parent ? <span className="text-xs"> (sub-link)</span> : null}</span>
            <button type="button" onClick={() => restore(ri)} className="rounded-md border border-background-300 bg-white px-2 py-1 text-xs font-semibold text-foreground-700 hover:bg-background-100">Restore</button>
          </li>)}
        </ul>
        <p className="px-3 py-1.5 text-xs text-foreground-500">Only the menu link is deleted; the page still opens by its address and access is unchanged.</p>
      </section> : null}
    </div>
  </Modal>;
}
