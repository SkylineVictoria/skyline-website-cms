// STUDIO-ONE-ENGINE (owner 2026-12-28): the linked items of one record, each with the exact version and how it is related. Opens over the list.
import Drawer from "@/components/ui/Drawer";
import { KIND_LABEL } from "@/lib/studioApi";
import { relation, roleName, type LinkRow } from "@/lib/studioRecords";

export function LinksTable({ rows, onOpen, empty }: { rows: LinkRow[]; onOpen?: (item: string, version: string) => void; empty: string }) {
  return rows.length ? <div className="overflow-x-auto rounded-md border border-background-200"><table className="w-full text-left text-sm" data-testid="studio-links">
    <thead className="bg-background-50 text-xs font-semibold uppercase tracking-wide text-foreground-500"><tr><th className="px-2 py-2">Item</th><th className="px-2 py-2">Version</th><th className="px-2 py-2">Part</th><th className="px-2 py-2">Relationship</th></tr></thead>
    <tbody className="divide-y divide-background-200">{rows.map((r, i) => <tr key={i} data-testid="studio-link-row">
      <td className="px-2 py-1.5" style={{ paddingLeft: `${0.5 + (r.depth - 1) * 1.1}rem` }}>{r.depth > 1 ? <i className="ri-corner-down-right-line mr-1 text-foreground-400" aria-hidden="true" /> : null}
        {onOpen && r.number !== "not on file" && r.name !== "A deleted component" ? <button type="button" className="font-medium text-primary-700 hover:underline" onClick={() => onOpen(r.item, r.version)}>{r.name}</button> : <span className="font-medium">{r.name}</span>}
        {r.kind ? <span className="ml-1 text-xs text-foreground-500">{KIND_LABEL[r.kind].one}</span> : null}</td>
      <td className="px-2 py-1.5 font-mono">{r.number}</td><td className="px-2 py-1.5 text-foreground-600">{roleName(r.role)}</td><td className="px-2 py-1.5 text-foreground-700">{relation(r)}</td></tr>)}</tbody></table></div>
    : <p className="text-sm text-foreground-500">{empty}</p>;
}
export default function LinksDrawer({ title, rows, empty, onOpen, onClose }: { title: string; rows: LinkRow[]; empty: string; onOpen: (item: string, version: string) => void; onClose: () => void }) {
  return <Drawer title={title} onClose={onClose} testId="studio-links-drawer"><LinksTable rows={rows} empty={empty} onOpen={onOpen} /></Drawer>;
}
