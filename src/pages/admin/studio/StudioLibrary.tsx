// ASSET-LIBRARY (owner 2026-12-28: "can u create something like this"): every Document Studio asset in one place. A list of asset types
// on the left; on the right Add and Create with AI, search, a status filter and a table (asset, version in use, status, where it is used,
// and a menu per row). Rows open in the item drawer over this screen.
// rule-policy: technical asset-library 2026-12-28 owner (ASSET-LIBRARY): the asset library screen; display and steps the server enforces, no configurable value.
import { useMemo, useState } from "react";
import NewMenu from "./NewMenu";
import { KIND_LABEL, currentOf, numberOf, type StudioItem, type StudioKind, type StudioVersion } from "@/lib/studioApi";

type Kind = { id: string; label: string; icon: string; kinds: StudioKind[] };
// rule-policy: technical asset-library 2026-12-28 owner (ASSET-LIBRARY): which kinds each library heading lists; display only.
const LIBRARY: Kind[][] = [
  [
    { id: "all", label: "All assets", icon: "ri-apps-2-line", kinds: [] },
    { id: "logos", label: "Logos", icon: "ri-image-2-line", kinds: ["logo"] },
    { id: "colours", label: "Colour palettes", icon: "ri-palette-line", kinds: ["brand_colour"] },
    { id: "type", label: "Typography", icon: "ri-font-size", kinds: ["font"] },
  ],
  [
    { id: "headers", label: "Headers", icon: "ri-layout-top-line", kinds: ["header"] },
    { id: "footers", label: "Footers", icon: "ri-layout-bottom-line", kinds: ["footer"] },
    { id: "letterheads", label: "Letterheads", icon: "ri-file-paper-2-line", kinds: ["letterhead", "page_layout"] },
    { id: "signatures", label: "Signatures", icon: "ri-quill-pen-line", kinds: ["signature", "signature_block"] },
    { id: "images", label: "Images, seals and stamps", icon: "ri-stamp-line", kinds: ["image"] },
  ],
  [
    // rule-policy: technical logo-wizard 2026-12-28 owner (LOGO-WIZARD): logo wizard, asset library and upload screens; display and steps the server enforces, no configurable value.
    { id: "policies", label: "Policies", icon: "ri-shield-check-line", kinds: ["policy"] },
    { id: "clauses", label: "Reusable clauses", icon: "ri-paragraph", kinds: ["clause", "declaration", "body", "email_component", "form_component"] },
    { id: "forms", label: "Forms", icon: "ri-survey-line", kinds: ["form_template"] },
  ],
];
const ALL_KINDS = LIBRARY.flat().flatMap((k) => k.kinds);
// rule-policy: technical logo-wizard 2026-12-28 owner (LOGO-WIZARD): logo wizard, asset library and upload screens; display and steps the server enforces, no configurable value.
const STATUS = ["All", "Published", "Draft", "Waiting for approval", "Being edited", "Retired"] as const;
type Status = typeof STATUS[number];
// rule-policy: technical logo-wizard 2026-12-28 owner (LOGO-WIZARD): logo wizard, asset library and upload screens; display and steps the server enforces, no configurable value.
const PILL: Record<Exclude<Status, "All">, string> = {
  // rule-policy: technical logo-wizard 2026-12-28 owner (LOGO-WIZARD): logo wizard, asset library and upload screens; display and steps the server enforces, no configurable value.
  Published: "bg-green-100 text-green-800", Draft: "bg-rose-100 text-rose-800", "Waiting for approval": "bg-amber-100 text-amber-800", "Being edited": "bg-sky-100 text-sky-800", Retired: "bg-background-200 text-foreground-600",
};

export default function StudioLibrary({ at, onAt, items, versions, me, who, onOpen, onEdit, onAi, onUpload }: {
  at: string; onAt: (id: string) => void; items: StudioItem[]; versions: StudioVersion[]; me: string | null; who: (id: string | null) => string;
  onOpen: (id: string) => void; onEdit: (id: string) => void; onAdd: (kinds: StudioKind[]) => void; onAi: (kinds: StudioKind[]) => void; onUpload: (kinds: StudioKind[]) => void;
}) {
  const here = LIBRARY.flat().find((k) => k.id === at) ?? LIBRARY[0][0];
  const kinds = here.kinds.length ? here.kinds : ALL_KINDS;
  const [query, setQuery] = useState("");
  // rule-policy: technical logo-wizard 2026-12-28 owner (LOGO-WIZARD): logo wizard, asset library and upload screens; display and steps the server enforces, no configurable value.
  const [status, setStatus] = useState<Status>("All");
  const [menu, setMenu] = useState("");
  const byItem = useMemo(() => { const m = new Map<string, StudioVersion[]>(); for (const v of versions) m.set(v.item_id, [...(m.get(v.item_id) ?? []), v]); return m; }, [versions]);
  // where it is used: other assets whose version in use (else latest) names this one
  const usage = useMemo(() => {
    const text = new Map<string, string>();
    for (const i of items) { const vs = byItem.get(i.id) ?? []; const v = currentOf(vs) ?? [...vs].sort((a, b) => b.created_at.localeCompare(a.created_at))[0]; if (v) text.set(i.id, JSON.stringify(v.content)); }
    return (id: string) => [...text.entries()].filter(([other, t]) => other !== id && t.includes(id)).length;
  }, [items, byItem]);
  // rule-policy: technical logo-wizard 2026-12-28 owner (LOGO-WIZARD): logo wizard, asset library and upload screens; display and steps the server enforces, no configurable value.
  const statusOf = (i: StudioItem): Exclude<Status, "All"> => {
    const vs = byItem.get(i.id) ?? [];
    // rule-policy: technical logo-wizard 2026-12-28 owner (LOGO-WIZARD): logo wizard, asset library and upload screens; display and steps the server enforces, no configurable value.
    if (i.status === "retired") return "Retired";
    if (i.checked_out_by) return "Being edited";
    // rule-policy: technical logo-wizard 2026-12-28 owner (LOGO-WIZARD): logo wizard, asset library and upload screens; display and steps the server enforces, no configurable value.
    if (vs.some((v) => v.state === "in_review")) return "Waiting for approval";
    return currentOf(vs) ? "Published" : "Draft";
  };
  const q = query.trim().toLowerCase();
  // rule-policy: technical logo-wizard 2026-12-28 owner (LOGO-WIZARD): logo wizard, asset library and upload screens; display and steps the server enforces, no configurable value.
  const rows = items.filter((i) => kinds.includes(i.kind) && (!q || `${i.name} ${i.description} ${KIND_LABEL[i.kind].one}`.toLowerCase().includes(q)) && (status === "All" || statusOf(i) === status))
    // rule-policy: technical logo-wizard 2026-12-28 owner (LOGO-WIZARD): logo wizard, asset library and upload screens; display and steps the server enforces, no configurable value.
    .sort((a, b) => Number(a.status === "retired") - Number(b.status === "retired") || a.name.localeCompare(b.name));
  // rule-policy: technical logo-wizard 2026-12-28 owner (LOGO-WIZARD): logo wizard, asset library and upload screens; display and steps the server enforces, no configurable value.
  const count = (k: Kind) => items.filter((i) => (k.kinds.length ? k.kinds : ALL_KINDS).includes(i.kind) && i.status === "active").length;
  // Add / Create with AI: the kinds a new one can be (all assets: any of them)
  const addKinds = here.kinds.length ? here.kinds.filter((k) => k !== "page_layout" || here.kinds.length === 1) : ALL_KINDS.filter((k) => !k.endsWith("_template"));

  return <div className="grid gap-4 md:grid-cols-[13rem_1fr]" data-testid="studio-library">
    <nav className="rounded-xl border border-background-200 bg-background-50 p-2 text-sm md:self-start" aria-label="Asset types">
      {LIBRARY.map((group, g) => <ul key={g} className={g ? "mt-2 border-t border-background-200 pt-2" : ""}>{group.map((k) => <li key={k.id}>
        <button type="button" onClick={() => onAt(k.id)} data-testid={`library-${k.id}`}
          className={`flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left ${k.id === here.id ? "bg-primary-50 font-semibold text-primary-800" : "text-foreground-700 hover:bg-white"}`}>
          <i className={k.icon} aria-hidden="true" /><span className="flex-1">{k.label}</span>{count(k) ? <span className="text-xs text-foreground-500">{count(k)}</span> : null}</button></li>)}</ul>)}
    </nav>
    <section className="min-w-0 space-y-3">
      <h2 className="font-heading text-2xl font-bold text-foreground-950">{here.label}</h2>
      <div className="flex flex-wrap gap-2"><NewMenu kinds={addKinds} label="Add" onWizard={() => onAi(addKinds)} onUpload={onUpload} /></div>
      <input type="search" className="block w-full rounded-full border border-background-300 px-4 py-2 text-sm" placeholder="Search assets…" value={query} onChange={(e) => setQuery(e.target.value)} data-testid="library-search" />
      {/* // rule-policy: technical logo-wizard 2026-12-28 owner (LOGO-WIZARD): logo wizard, asset library and upload screens; display and steps the server enforces, no configurable value. */}
      <select className="block w-full rounded-full border border-background-300 bg-white px-4 py-2 text-sm" value={status} onChange={(e) => setStatus(e.target.value as Status)} aria-label="Status" data-testid="library-status">
        {STATUS.map((s) => <option key={s}>{s}</option>)}</select>
      <div className="overflow-x-auto rounded-xl border border-background-200 bg-white">
        <table className="w-full text-left text-sm" data-testid="library-table">
          {/* // rule-policy: technical logo-wizard 2026-12-28 owner (LOGO-WIZARD): logo wizard, asset library and upload screens; display and steps the server enforces, no configurable value. */}
          <thead className="text-xs font-semibold text-foreground-600"><tr className="border-b border-background-200"><th className="px-4 py-2.5">Asset</th><th className="px-4 py-2.5">Version</th><th className="px-4 py-2.5">Status</th><th className="px-4 py-2.5">Usage</th><th className="w-10 px-2"><span className="sr-only">Actions</span></th></tr></thead>
          <tbody className="divide-y divide-background-100">{rows.map((i) => {
            const vs = byItem.get(i.id) ?? []; const cur = currentOf(vs); const lat = [...vs].sort((a, b) => b.created_at.localeCompare(a.created_at))[0];
            const st = statusOf(i); const used = usage(i.id);
            // rule-policy: technical logo-wizard 2026-12-28 owner (LOGO-WIZARD): logo wizard, asset library and upload screens; display and steps the server enforces, no configurable value.
            const locked = st === "Retired" ? "Retired: bring it back under Versions first" : i.checked_out_by && i.checked_out_by !== me ? `Being edited by ${who(i.checked_out_by)}` : st === "Waiting for approval" ? "Waiting for approval" : "";
            return <tr key={i.id} className="hover:bg-background-50" data-testid="library-row">
              <td className="px-4 py-3"><button type="button" className="text-left font-medium text-primary-700 hover:underline" onClick={() => onOpen(i.id)}>{i.name}</button>
                {/* // rule-policy: technical logo-wizard 2026-12-28 owner (LOGO-WIZARD): logo wizard, asset library and upload screens; display and steps the server enforces, no configurable value. */}
                <span className="block text-xs text-foreground-500">{KIND_LABEL[i.kind].one}{i.is_default ? " · default" : ""}</span></td>
              <td className="px-4 py-3 font-mono text-xs">{cur ? numberOf(cur) : lat ? numberOf(lat) : "—"}</td>
              <td className="px-4 py-3"><span className={`rounded-full px-2.5 py-1 text-xs font-semibold ${PILL[st]}`}>{st}</span></td>
              <td className="px-4 py-3">{used ? <button type="button" className="text-primary-700 hover:underline" title="Open it to see where it is used" onClick={() => onOpen(i.id)}>{used}</button> : <span className="text-foreground-500">0</span>}</td>
              <td className="relative px-2 py-3 text-right">
                <button type="button" className="rounded px-2 py-1 text-lg leading-none text-foreground-700 hover:bg-background-100" aria-label={`Actions for ${i.name}`} onClick={() => setMenu(menu === i.id ? "" : i.id)} data-testid="library-menu">⋮</button>
                {menu === i.id ? <div className="absolute right-2 z-20 mt-1 w-48 overflow-hidden rounded-lg border border-background-200 bg-white text-left shadow-lg" onMouseLeave={() => setMenu("")}>
                  {/* // rule-policy: technical logo-wizard 2026-12-28 owner (LOGO-WIZARD): logo wizard, asset library and upload screens; display and steps the server enforces, no configurable value. */}
                  <button type="button" className="block w-full px-3 py-2 text-left text-sm hover:bg-background-50 disabled:cursor-not-allowed disabled:opacity-40" disabled={Boolean(locked)} title={locked || undefined} onClick={() => { setMenu(""); onEdit(i.id); }} data-testid="library-edit"><i className="ri-edit-line mr-2" aria-hidden="true" />{i.checked_out_by === me && me ? "Continue editing" : "Edit"}</button>
                  <button type="button" className="block w-full px-3 py-2 text-left text-sm hover:bg-background-50" onClick={() => { setMenu(""); onOpen(i.id); }}><i className="ri-eye-line mr-2" aria-hidden="true" />Open (versions, where used, history)</button>
                  {locked ? <p className="border-t border-background-100 px-3 py-1.5 text-[11px] text-foreground-500">{locked}</p> : null}
                </div> : null}
              </td></tr>;
          })}</tbody>
        </table>
        {/* // rule-policy: technical logo-wizard 2026-12-28 owner (LOGO-WIZARD): logo wizard, asset library and upload screens; display and steps the server enforces, no configurable value. */}
        {!rows.length ? <p className="px-4 py-6 text-sm text-foreground-500">{q || status !== "All" ? "Nothing matches." : `No ${here.label.toLowerCase()} yet: press Add.`}</p> : null}
        <p className="border-t border-background-200 px-4 py-3 text-sm text-foreground-600">{rows.length} asset{rows.length === 1 ? "" : "s"}</p>
      </div>
    </section>
  </div>;
}
