// STUDIO-ONE-ENGINE (owner 2026-12-28): the letterhead a policy, form or document prints on: which one, its exact version and how it is
// linked, with the whole page to look at. When there is none it says so, and offers the one in use.
// rule-policy: technical studio-one-engine 2026-12-28 owner (STUDIO-ONE-ENGINE): Document Studio tables, exact versions and letterheads (fixed rules STUDIO-ONE-ENGINE); display and steps the server enforces, no configurable value.
import { useState } from "react";
import { Button } from "@/pages/admin/components/ui";
import { numberOf, versionInUse, type StudioContent, type StudioItem, type StudioVersion } from "@/lib/studioApi";
import { lacksLetterhead, letterheadLink, relation } from "@/lib/studioRecords";
import { LetterheadPreview } from "./StudioContent";

export default function LetterheadLine({ item, content, items, versions, fallback, onOpen, repair, busy }: { item: StudioItem; content: StudioContent; items: StudioItem[]; versions: StudioVersion[]; /** the default that applies to it */ fallback: string | null;
  onOpen?: (id: string, version?: string) => void; /** connects the one in use as a new version; null while it cannot be done here */ repair: (() => void) | null; busy: boolean }) {
  const [look, setLook] = useState(false);
  const l = letterheadLink(item.kind, content); const v = versions.find((x) => x.id === l?.version); const it = items.find((x) => x.id === l?.item);
  const def = items.find((x) => x.id === fallback); const ready = Boolean(versionInUse(versions, fallback));
  if (!l && !lacksLetterhead(item.kind, content)) return null;
  return <div className={`rounded-md border p-2 text-sm ${l ? "border-background-200 bg-background-50" : "border-red-300 bg-red-50"}`} data-testid="studio-letterhead-line">
    <div className="flex flex-wrap items-center gap-2"><i className="ri-file-paper-2-line" aria-hidden="true" />
      {l ? <><span>Letterhead: {onOpen && it ? <button type="button" className="font-medium text-primary-700 hover:underline" onClick={() => onOpen(it.id, l.version)}>{it.name}</button> : <strong>{it?.name ?? "A deleted letterhead"}</strong>} <span className="font-mono">{v ? numberOf(v) : ""}</span></span>
        <span className="rounded-full bg-background-100 px-2 py-0.5 text-xs">{relation({ role: "letterhead", mode: l.mode ?? "follow" })}</span>
        {v ? <button type="button" className="ml-auto text-xs text-primary-700 underline" onClick={() => setLook(!look)} data-testid="studio-letterhead-look">{look ? "Hide the page" : "See the whole page"}</button> : null}</>
      : <><strong className="flex-1 text-red-900">Missing letterhead: it is not connected to one, so it prints without it.</strong>
        <Button size="sm" icon="ri-links-line" disabled={busy || !ready || !repair} data-testid="studio-letterhead-connect" onClick={() => repair?.()}
          /* // rule-policy: technical studio-one-engine 2026-12-28 owner (STUDIO-ONE-ENGINE): versions, letterheads and linked content as the server enforces them (fixed rules STUDIO-ONE-ENGINE); no configurable value. */
          title={!ready ? "Approve a letterhead and make it the default first (Brand, Letterheads)" : !repair ? "Finish the editing or approval that is open first; it takes the letterhead when it is published" : `Makes a new approved version on ${def?.name ?? "the letterhead in use"}; the published one stays as it is`}>Connect {def?.name ?? "a letterhead"}</Button></>}
    </div>
    {look && v ? <div className="pt-2"><LetterheadPreview content={v.content} versions={versions} /></div> : null}
  </div>;
}
