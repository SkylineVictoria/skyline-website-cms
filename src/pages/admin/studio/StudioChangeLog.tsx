// CHANGE-LOG (owner 2026-12-26: "Build the change log screen and tree view"): one list, newest first, of what changed in Document Studio:
// each approved change of an item, with everything that was updated because of it (old number -> new number), who approved it and
// when; each change of a default; and what still uses an older version. Read from what the system already records (versions, approvals
// done together, defaults log); nothing is written here.
// rule-policy: technical change-log 2026-12-26 owner (CHANGE-LOG): the change log and the tree view (fixed rule CHANGE-LOG); display only, no configurable value.
import { rtoZone } from "@/lib/brandText";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Card } from "@/pages/admin/components/ui";
import HowTo from "@/components/ui/HowTo";
import { supabase } from "@/pages/admin/lib/supabase";
import { useDataChanged } from "@/lib/liveData";
import { KIND_LABEL, numberOf, type StudioItem, type StudioKind, type StudioVersion } from "@/lib/studioApi";
import { latestPublished, loadLinks, newest, type StudioLink } from "@/lib/studioLinks";

interface ChangeSet { id: string; root_item: string; root_version: string | null; new_default: { level?: string; scope?: string; slot?: string } | null; state: string; note: string; closed_by: string | null; closed_at: string | null }
interface SetItem { set_id: string; item_id: string; from_version: string | null; to_version: string | null; depth: number }
const formatDateTime = (iso: string) => new Date(iso).toLocaleString("en-AU", { day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit", timeZone: rtoZone() });
const FIELD = "rounded-md border border-background-300 px-2 py-1.5 text-sm";

interface Entry { key: string; at: string; who: string | null; item: StudioItem; kind: "change" | "first" | "default"; number: string; note: string; versionId: string | null;
  updated: Array<{ item: StudioItem; from: string; to: string; depth: number }>; behind: Array<{ item: StudioItem; on: string; fixed: boolean; review?: boolean }>; scope?: string }

export default function StudioChangeLog({ items, versions, people, onOpen }: { items: StudioItem[]; versions: StudioVersion[]; people: Record<string, string>; onOpen: (id: string) => void }) {
  const [sets, setSets] = useState<ChangeSet[]>([]);
  const [setItems, setSetItems] = useState<SetItem[]>([]);
  const [links, setLinks] = useState<StudioLink[]>([]);
  const [error, setError] = useState("");
  const [q, setQ] = useState(""); const [kind, setKind] = useState(""); const [person, setPerson] = useState(""); const [from, setFrom] = useState(""); const [to, setTo] = useState("");
  const load = useCallback(() => {
    void Promise.all([
      supabase.from("studio_change_sets").select("id, root_item, root_version, new_default, state, note, closed_by, closed_at").eq("state", "published"),
      supabase.from("studio_change_set_items").select("set_id, item_id, from_version, to_version, depth"),
      loadLinks(),
    ]).then(([s, i, l]) => { if (s.error || i.error) throw new Error("The change log could not be loaded."); setSets((s.data ?? []) as ChangeSet[]); setSetItems((i.data ?? []) as SetItem[]); setLinks(l); setError(""); })
      .catch((e) => setError(e instanceof Error ? e.message : "The change log could not be loaded."));
  }, []);
  useEffect(load, [load, versions]);
  useDataChanged(load);

  const entries = useMemo<Entry[]>(() => {
    const itemOf = new Map(items.map((i) => [i.id, i])); const verOf = new Map(versions.map((v) => [v.id, v]));
    const num = (id: string | null) => { const v = id ? verOf.get(id) : undefined; return v ? numberOf(v) : "—"; };
    const cascaded = new Set(setItems.map((x) => x.to_version).filter(Boolean) as string[]);
    const rows = (set: ChangeSet) => setItems.filter((x) => x.set_id === set.id && x.to_version).map((x) => ({ item: itemOf.get(x.item_id)!, from: num(x.from_version), to: num(x.to_version), depth: x.depth })).filter((x) => x.item).sort((a, z) => a.depth - z.depth || a.item.name.localeCompare(z.item.name));
    const out: Entry[] = [];
    for (const v of versions) {
      if (v.state !== "published" || cascaded.has(v.id)) continue;
      const item = itemOf.get(v.item_id); if (!item) continue;
      const isLatest = latestPublished(versions, item.id)?.id === v.id;
      // parents whose version in use still points at an older version of this item
      const behind = !isLatest ? [] : items.flatMap((p) => { const pv = latestPublished(versions, p.id); if (!pv || p.status !== "active") return [];
        const l = links.find((x) => x.parent_version_id === pv.id && x.child_item_id === item.id && x.child_version_id !== v.id); return l ? [{ item: p, on: num(l.child_version_id), fixed: l.mode === "pin", review: l.role === "relies_on" }] : []; });
      out.push({ key: v.id, at: v.reviewed_at ?? v.created_at, who: v.reviewed_by ?? v.created_by, item, kind: v.major === 1 && v.minor === 0 && v.patch === 0 ? "first" : "change", number: numberOf(v), note: v.change_note, versionId: v.id,
        updated: sets.filter((s) => !s.new_default && s.root_version === v.id).flatMap(rows), behind });
    }
    for (const s of sets) {
      if (!s.new_default) continue;
      const item = itemOf.get(s.root_item); if (!item || !s.closed_at) continue;
      out.push({ key: s.id, at: s.closed_at, who: s.closed_by, item, kind: "default", number: num(s.root_version), note: s.note, versionId: null, updated: rows(s), behind: [],
        scope: s.new_default.level === "organisation" ? "for the whole organisation" : `for ${s.new_default.scope ?? ""}` });
    }
    return out.sort((a, z) => z.at.localeCompare(a.at));
  }, [items, versions, sets, setItems, links]);

  const shown = entries.filter((e) => (!kind || e.item.kind === kind) && (!person || e.who === person) && (!from || e.at.slice(0, 10) >= from) && (!to || e.at.slice(0, 10) <= to)
    && (!q.trim() || `${e.item.name} ${e.note} ${e.updated.map((u) => u.item.name).join(" ")}`.toLowerCase().includes(q.trim().toLowerCase())));
  const kinds = [...new Set(entries.map((e) => e.item.kind))].sort((a, z) => KIND_LABEL[a].one.localeCompare(KIND_LABEL[z].one));
  const persons = [...new Set(entries.map((e) => e.who).filter(Boolean) as string[])];
  return <Card><div className="space-y-3" data-testid="studio-change-log">
    <HowTo testId="studio-change-log-help" items={[
      { name: "One entry per change", does: "Each approved change of an item, newest first, with who approved it and when." },
      { name: "Updated with it", does: "Everything that got a new version because of that change, with its old and new number." },
      { name: "Still on an older version", does: "What uses the item but was not updated: either fixed to a version on purpose, or waiting to be updated (open it and use Relationships)." },
      { name: "Default changed", does: "When a different item became the default, and what moved to it." }]} />
    {error ? <p role="alert" className="rounded-md border border-amber-300 bg-amber-50 p-2 text-sm text-amber-900">{error}</p> : null}
    <div className="flex flex-wrap items-end gap-2">
      <input className={`${FIELD} min-w-[12rem] flex-1`} value={q} placeholder="Search a name or a note" aria-label="Search the change log" onChange={(e) => setQ(e.target.value)} data-testid="change-log-search" />
      <select className={FIELD} value={kind} onChange={(e) => setKind(e.target.value)} aria-label="Kind" data-testid="change-log-kind"><option value="">Every kind</option>{kinds.map((k) => <option key={k} value={k}>{KIND_LABEL[k as StudioKind].one}</option>)}</select>
      <select className={FIELD} value={person} onChange={(e) => setPerson(e.target.value)} aria-label="Person" data-testid="change-log-person"><option value="">Everyone</option>{persons.map((p) => <option key={p} value={p}>{people[p] ?? "Someone"}</option>)}</select>
      <label className="text-xs text-foreground-600">From<input type="date" className={`${FIELD} ml-1`} value={from} onChange={(e) => setFrom(e.target.value)} data-testid="change-log-from" /></label>
      <label className="text-xs text-foreground-600">To<input type="date" className={`${FIELD} ml-1`} value={to} onChange={(e) => setTo(e.target.value)} data-testid="change-log-to" /></label>
    </div>
    {shown.length ? <ol className="space-y-2">{shown.slice(0, 200).map((e) => <li key={e.key} className="rounded-lg border border-background-200 p-3" data-testid="change-log-entry">
      <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1 text-sm">
        <span className="text-xs text-foreground-500">{KIND_LABEL[e.item.kind].one}</span>
        <button type="button" className="font-semibold text-primary-700 hover:underline" onClick={() => onOpen(e.item.id)} data-testid="change-log-open">{e.item.name}</button>
        {e.kind === "default" ? <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs text-amber-900">became the default {e.scope}</span>
          : <span className="font-mono font-semibold">{e.number}</span>}
        {e.kind === "first" ? <span className="rounded-full bg-background-100 px-2 py-0.5 text-xs text-foreground-700">first published</span> : null}
        <span className="ml-auto text-xs text-foreground-600">{e.who ? people[e.who] ?? "Someone" : "—"} · {formatDateTime(e.at)}</span>
      </div>
      {e.note ? <p className="mt-0.5 text-sm text-foreground-700">{e.note}</p> : null}
      {e.updated.length ? <div className="mt-2 rounded-md bg-sky-50 p-2 text-xs" data-testid="change-log-updated"><p className="font-semibold text-sky-950">Updated with it ({e.updated.length})</p>
        <ul className="mt-1 space-y-0.5">{e.updated.map((u) => <li key={u.item.id} className="flex flex-wrap gap-x-2"><span className="text-foreground-500">{KIND_LABEL[u.item.kind].one}</span>
          <button type="button" className="font-medium text-primary-700 hover:underline" onClick={() => onOpen(u.item.id)}>{u.item.name}</button><span className="font-mono">{u.from} → {u.to}</span>
          <span className="text-foreground-500">{u.depth <= 1 ? "uses it directly" : `${u.depth} levels up`}</span></li>)}</ul></div> : null}
      {e.behind.length ? <div className="mt-2 rounded-md bg-amber-50 p-2 text-xs" data-testid="change-log-behind"><p className="font-semibold text-amber-950">Still on an older version ({e.behind.length})</p>
        <ul className="mt-1 space-y-0.5">{e.behind.map((b) => <li key={b.item.id} className="flex flex-wrap gap-x-2"><button type="button" className="font-medium text-primary-700 hover:underline" onClick={() => onOpen(b.item.id)}>{b.item.name}</button>
          <span className="font-mono">uses {b.on}</span><span className="text-foreground-600">{b.fixed ? "fixed to that version on purpose" : b.review ? "needs review: it relies on this" : "not updated yet"}</span></li>)}</ul></div> : null}
    </li>)}</ol> : <p className="text-sm text-foreground-500" data-testid="change-log-empty">{entries.length ? "Nothing matches." : "No approved changes yet."}</p>}
    {shown.length > 200 ? <p className="text-xs text-foreground-500">Showing the newest 200 of {shown.length}. Narrow the dates or search to see older ones.</p> : null}
  </div></Card>;
}

/** TREE VIEW: what an item is made of (down) and where it is used (up), each with the version in use; the newest change is marked. */
export function StudioTree({ item, items, versions, onOpen }: { item: StudioItem; items: StudioItem[]; versions: StudioVersion[]; onOpen?: (id: string) => void }) {
  const [links, setLinks] = useState<StudioLink[] | null>(null);
  useEffect(() => { let live = true; void loadLinks().then((l) => { if (live) setLinks(l); }).catch(() => { if (live) setLinks([]); }); return () => { live = false; }; }, [versions]);
  const tree = useMemo(() => {
    if (!links) return null;
    const itemOf = new Map(items.map((i) => [i.id, i])); const verOf = new Map(versions.map((v) => [v.id, v]));
    interface Node { item: StudioItem; version?: StudioVersion; role: string; mode: string; behind: boolean; depth: number }
    const down: Node[] = []; const up: Node[] = [];
    const root = latestPublished(versions, item.id) ?? newest(versions.filter((v) => v.item_id === item.id));
    const walk = (versionId: string, depth: number, seen: Set<string>) => {
      for (const l of links.filter((x) => x.parent_version_id === versionId).sort((a, z) => a.role.localeCompare(z.role))) {
        const child = itemOf.get(l.child_item_id); if (!child || seen.has(child.id)) continue;
        const used = verOf.get(l.child_version_id); const latest = latestPublished(versions, child.id);
        down.push({ item: child, version: used, role: l.role, mode: l.mode, behind: Boolean(latest && used && latest.id !== used.id), depth });
        if (depth < 8) walk(l.child_version_id, depth + 1, new Set([...seen, child.id]));
      }
    };
    if (root) walk(root.id, 1, new Set([item.id]));
    const climb = (childItem: string, depth: number, seen: Set<string>) => {
      for (const p of items) {
        if (p.status !== "active" || seen.has(p.id)) continue;
        const pv = latestPublished(versions, p.id); if (!pv) continue;
        const l = links.find((x) => x.parent_version_id === pv.id && x.child_item_id === childItem); if (!l) continue;
        const latest = latestPublished(versions, childItem);
        up.push({ item: p, version: pv, role: l.role, mode: l.mode, behind: Boolean(latest && latest.id !== l.child_version_id), depth });
        if (depth < 8) climb(p.id, depth + 1, new Set([...seen, p.id]));
      }
    };
    climb(item.id, 1, new Set([item.id]));
    const stamp = (v?: StudioVersion) => (v ? v.reviewed_at ?? v.created_at : "");
    const last = [root, ...down.map((n) => n.version)].filter(Boolean).sort((a, z) => stamp(z).localeCompare(stamp(a)))[0];
    return { root, down, up, last };
  }, [links, items, versions, item.id]);
  if (!tree) return <p className="text-xs text-foreground-500">Loading the tree…</p>;
  const MODE: Record<string, string> = { inherit: "default", follow: "follows", pin: "fixed" };
  const line = (n: { item: StudioItem; version?: StudioVersion; role: string; mode: string; behind: boolean; depth: number }, key: string, upward: boolean) => <li key={key} className="flex flex-wrap items-center gap-x-2 gap-y-0.5 py-0.5" style={{ paddingLeft: `${n.depth * 1.1}rem` }} data-testid={upward ? "studio-tree-up" : "studio-tree-down"}>
    <span className="text-foreground-400" aria-hidden="true">{upward ? "↑" : "└"}</span><span className="text-xs text-foreground-500">{KIND_LABEL[n.item.kind].one}</span>
    {onOpen ? <button type="button" className="font-medium text-primary-700 hover:underline" onClick={() => onOpen(n.item.id)}>{n.item.name}</button> : <span className="font-medium">{n.item.name}</span>}
    <span className="font-mono text-xs">{n.version ? numberOf(n.version) : "—"}</span><span className="text-[11px] text-foreground-500">{MODE[n.mode] ?? n.mode}</span>
    {n.behind ? <span className="rounded-full bg-amber-100 px-1.5 py-0.5 text-[11px] text-amber-900">{upward ? (n.mode === "pin" ? "fixed to an older version of this" : "not updated to the newest of this") : n.mode === "pin" ? "fixed to an older version" : "a newer version exists"}</span> : null}
    {!upward && tree.last && n.version?.id === tree.last.id ? <span className="rounded-full bg-sky-100 px-1.5 py-0.5 text-[11px] font-medium text-sky-900" data-testid="studio-tree-last">changed last</span> : null}
  </li>;
  return <section data-testid="studio-tree">
    <h3 className="mb-1 text-sm font-semibold text-foreground-900">Tree</h3>
    <div className="rounded-md border border-background-200 p-2 text-sm">
      {tree.up.length ? <><p className="text-xs font-semibold text-foreground-600">Used in</p><ul className="mb-2">{[...tree.up].reverse().map((n, i) => line(n, `u${i}`, true))}</ul></> : null}
      <p className="flex flex-wrap items-center gap-x-2 rounded bg-primary-50 px-2 py-1"><span className="text-xs text-foreground-500">{KIND_LABEL[item.kind].one}</span><span className="font-semibold">{item.name}</span><span className="font-mono text-xs">{tree.root ? numberOf(tree.root) : "—"}</span>
        {tree.last && tree.root?.id === tree.last.id && tree.down.length ? <span className="rounded-full bg-sky-100 px-1.5 py-0.5 text-[11px] font-medium text-sky-900" data-testid="studio-tree-last">changed last</span> : null}</p>
      {tree.down.length ? <ul>{tree.down.map((n, i) => line(n, `d${i}`, false))}</ul> : <p className="pl-4 text-xs text-foreground-500">It is not made of other parts.</p>}
      {!tree.up.length ? <p className="mt-1 text-xs text-foreground-500">Nothing uses it yet.</p> : null}
    </div>
  </section>;
}
