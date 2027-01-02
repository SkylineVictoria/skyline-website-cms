// STUDIO-ONE-ENGINE (owner 2026-12-28): one exact policy version as it prints (title, its own version number, start date, wording with what
// it includes, on the letterhead linked in that version), and its PDF. The same renderer makes the PDF, so what is shown is what prints.
// rule-policy: technical studio-one-engine 2026-12-28 owner (STUDIO-ONE-ENGINE): a policy version as it prints, and what is missing (fixed rules STUDIO-ONE-ENGINE); display only, the server checks what is made.
import PolicyRules from "./PolicyRules";
import { useEffect, useMemo, useState } from "react";
import { Button } from "@/pages/admin/components/ui";
import { assemble, issueDocument, policyPdf, policyPrint } from "@/lib/studioTemplates";
import { numberOf, type StudioItem, type StudioVersion } from "@/lib/studioApi";
import { LetterheadPreview } from "./StudioContent";

const FIELD = "mt-1 block w-full rounded-md border border-background-300 px-2 py-1 text-sm";
export default function PolicyLook({ item, version, items, versions, onNotice, onError }: { item: StudioItem; version: StudioVersion; items: StudioItem[]; versions: StudioVersion[]; onNotice: (m: string) => void; onError: (m: string) => void}) {
  // POLICY-DOWNLOAD (owner 2026-12-29: "allow to download simple and save date and version and history"): the version's own record fills
  // its details: the date it took effect and the annual review a year later (no author or approver on the policy).
  // rule-policy: technical policy-download 2026-12-29 owner (POLICY-DOWNLOAD): a policy's version details come from its version record; display only.
  const own = useMemo(() => { const v = version as StudioVersion & { created_by?: string | null; reviewed_by?: string | null; reviewed_at?: string | null; effective_from?: string | null; created_at?: string };
    const from = (v.effective_from ?? v.reviewed_at ?? v.created_at ?? "").slice(0, 10); const review = from ? `${Number(from.slice(0, 4)) + 1}${from.slice(4)}` : "";
    return { from, review }; }, [version]);
  const [typed, setTyped] = useState<Record<string, string>>({});
  const [print, setPrint] = useState<Awaited<ReturnType<typeof policyPrint>> | null>(null);
  const [failed, setFailed] = useState("");
  const [busy, setBusy] = useState(false);
  const [made, setMade] = useState(0);
  // a double click keeps one copy; other details, another version or a new copy is a new request
  // eslint-disable-next-line react-hooks/exhaustive-deps -- a new id when any of these change
  const request = useMemo(() => crypto.randomUUID(), [version.id, typed, made]);
  // the details this version's record gives are filled in by themselves (a person still types any other)
  useEffect(() => { if (!print) return; const fill: Record<string, string> = {};
    for (const v of print.ask) { const k = v.key.toLowerCase(); if (typed[v.key]) continue;
      const val = /review/.test(k) ? own.review : /date|effective/.test(k) ? own.from : "";
      if (val) fill[v.key] = val; }
    if (Object.keys(fill).length) setTyped((t) => ({ ...t, ...fill })); }, [print, own]); // eslint-disable-line react-hooks/exhaustive-deps -- once the version is known
  useEffect(() => { let live = true; setFailed("");
    // rule-policy: technical studio-one-engine 2026-12-28 owner (STUDIO-ONE-ENGINE): versions, letterheads and linked content as the server enforces them (fixed rules STUDIO-ONE-ENGINE); no configurable value.
    void policyPrint(item, version, versions, typed).then((p) => { if (live) setPrint(p); }).catch((e) => { if (live) { setPrint(null); setFailed(e instanceof Error ? e.message : "This version could not be shown."); } });
    return () => { live = false; };
  }, [item, version, versions, typed]);
  // rule-policy: technical studio-one-engine 2026-12-28 owner (STUDIO-ONE-ENGINE): versions, letterheads and linked content as the server enforces them (fixed rules STUDIO-ONE-ENGINE); no configurable value.
  if (failed) return <p role="alert" className="rounded-md border border-amber-300 bg-amber-50 p-2 text-sm text-amber-900" data-testid="policy-look-error">{failed}</p>;
  if (!print) return <p className="text-sm text-foreground-500">Loading…</p>;
  // a detail not filled in yet shows its name, marked
  const shown = { ...print.values, ...Object.fromEntries((print.content.variables ?? []).filter((v) => !print.values[v.key]).map((v) => [v.key, `[${v.label}]`])) };
  const body = assemble(print.content, versions, shown).body;
  const lh = versions.find((v) => v.id === print.content.letterhead?.version); const lhItem = items.find((i) => i.id === lh?.item_id);
  const why = print.letterheadMissing ? "This version has no letterhead: connect one first" : print.missing.length ? `Fill in first: ${print.missing.join(", ")}` : version.state !== "published" ? "Publish it first" : "";
  const run = async (work: () => Promise<void>) => { setBusy(true); onError(""); try { await work(); } catch (e) { onError(e instanceof Error ? e.message : "The PDF could not be made."); } finally { setBusy(false); } };
  // rule-policy: technical studio-one-engine 2026-12-28 owner (STUDIO-ONE-ENGINE): versions, letterheads and linked content as the server enforces them (fixed rules STUDIO-ONE-ENGINE); no configurable value.
  return <div className="space-y-3" data-testid="policy-look">
    <div className="flex flex-wrap items-center gap-2 text-sm">
      {/* // rule-policy: technical studio-one-engine 2026-12-28 owner (STUDIO-ONE-ENGINE): versions, letterheads and linked content as the server enforces them (fixed rules STUDIO-ONE-ENGINE); no configurable value. */}
      <span className="flex-1 text-foreground-700" data-testid="policy-look-letterhead">Letterhead: {lh ? <><strong>{lhItem?.name ?? "Letterhead"}</strong> <span className="font-mono">{numberOf(lh)}</span></> : <strong className="text-red-700">not connected</strong>}</span>
      {/* // rule-policy: technical studio-one-engine 2026-12-28 owner (STUDIO-ONE-ENGINE): versions, letterheads and linked content as the server enforces them (fixed rules STUDIO-ONE-ENGINE); no configurable value. */}
      <Button size="sm" variant="outline" icon="ri-file-pdf-2-line" disabled={busy || Boolean(why)} title={why || "Opens this exact version as a PDF"} data-testid="policy-pdf"
        /* // rule-policy: technical studio-one-engine 2026-12-28 owner (STUDIO-ONE-ENGINE): versions, letterheads and linked content as the server enforces them (fixed rules STUDIO-ONE-ENGINE); no configurable value. */
        onClick={() => void run(async () => { const bytes = await policyPdf(item, version, versions, typed); const url = URL.createObjectURL(new Blob([bytes.slice().buffer as ArrayBuffer], { type: "application/pdf" })); const a = document.createElement("a"); a.href = url; a.download = `${item.name} ${numberOf(version)}.pdf`; a.click(); setTimeout(() => URL.revokeObjectURL(url), 60_000); })}>Download PDF</Button>
      {/* // rule-policy: technical studio-one-engine 2026-12-28 owner (STUDIO-ONE-ENGINE): versions, letterheads and linked content as the server enforces them (fixed rules STUDIO-ONE-ENGINE); no configurable value. */}
      <Button size="sm" variant="outline" icon="ri-archive-line" disabled={busy || Boolean(why)} title={why || "Makes the PDF on the server and keeps it, with every exact version it was made of, under Made in Studio"} data-testid="policy-official"
        /* // rule-policy: technical studio-one-engine 2026-12-28 owner (STUDIO-ONE-ENGINE): versions, letterheads and linked content as the server enforces them (fixed rules STUDIO-ONE-ENGINE); no configurable value. */
        onClick={() => void run(async () => { await issueDocument({ item, version, items, versions, given: typed, subject: { kind: "manual", label: "Policy copy" }, requestId: request }); setMade((n) => n + 1); onNotice(`An official copy of ${item.name} ${numberOf(version)} is kept under Other, Made in Studio.`); })}>Keep an official copy</Button>
    </div>
    {/* // rule-policy: technical studio-one-engine 2026-12-28 owner (STUDIO-ONE-ENGINE): versions, letterheads and linked content as the server enforces them (fixed rules STUDIO-ONE-ENGINE); no configurable value. */}
    {print.ask.some((v) => !typed[v.key]) ? <div className="grid gap-2 rounded-md border border-amber-200 bg-amber-50 p-2 text-xs sm:grid-cols-3" data-testid="policy-look-ask"><p className="text-amber-900 sm:col-span-3">Not in the records: type them in to print it.</p>
      {print.ask.filter((v) => !typed[v.key] || document.activeElement?.getAttribute("name") === v.key).map((v) => <label key={v.id}>{v.label}<input name={v.key} className={FIELD} type={v.type === "date" ? "date" : "text"} value={typed[v.key] ?? ""} onChange={(e) => setTyped({ ...typed, [v.key]: e.target.value })} /></label>)}</div> : null}
    <LetterheadPreview content={lh?.content ?? { page: undefined }} versions={versions} body={body} />
    {/* // rule-policy: technical policy-rule-variables 2027-01-02 owner (POLICY-RULE-VARIABLES): words and steps of a policy's rule variables; the database keeps and checks them; no configurable value. */}
    {/* POLICY-RULE-VARIABLES (owner 2027-01-02): the rules this policy uses, with the value each has now */}
    <PolicyRules item={item.id} canChange />
  </div>;
}
