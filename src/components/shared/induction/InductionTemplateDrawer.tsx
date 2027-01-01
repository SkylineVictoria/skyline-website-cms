// INDUCTION-ONLINE (owner 2026-12-08): the induction form as an editable template (like the offer letters): the checklist topics with
// their policy / handbook links, the declarations, the CCTV and media consent wording, the steps after the induction, and the letterhead.
// Each save is a new version (public.induction_template_save, Admin only); a signed induction keeps the version it showed. Preview
// builds the PDF with sample details.
// rule-policy: technical induction-online 2026-12-08 owner (INDUCTION-ONLINE): the induction template editor; the database checks the shape again; no configurable value.
import { rtoZone } from "@/lib/brandText";
import { useEffect, useState } from "react";
import Drawer from "@/components/ui/Drawer";
import { canOpenDocument, type PublishedDocument } from "@/lib/inductionInteractive";
import { publishedDocuments, buildInductionPdf, inductionTemplate, initialsOf, SAMPLE_DETAILS, saveInductionTemplate, type InductionContent, type InductionTemplate, type InductionTopic } from "@/lib/induction";
import { institutionToday } from "@/lib/timeZone";

const INPUT = "w-full rounded-md border border-background-300 bg-white px-2.5 py-1.5 text-sm";
const LABEL = "mb-1 block text-xs font-semibold text-foreground-700";
const BTN = "inline-flex items-center gap-1.5 rounded-md border px-3 py-1.5 text-sm font-semibold disabled:cursor-not-allowed disabled:opacity-50";
const lines = (v: string) => v.split(/\r?\n/).map((x) => x.trim()).filter(Boolean);

const TEXTS: { key: keyof InductionContent; label: string; rows?: number }[] = [
  { key: "instructionTitle", label: "Page 1 title" }, { key: "instructionIntro", label: "Page 1 introduction", rows: 2 },
  { key: "checklistTitle", label: "Checklist title" }, { key: "checklistConfirm", label: "The one tick (the student confirms every topic)", rows: 2 },
  { key: "checklistDeclaration", label: "Checklist declaration", rows: 2 }, { key: "enrolmentTitle", label: "Enrolment form title" },
  { key: "enrolmentDeclaration", label: "Enrolment form declaration", rows: 2 }, { key: "mediaFormTitle", label: "Page 4 title" },
  { key: "cctvTitle", label: "CCTV heading" }, { key: "cctvIntro", label: "CCTV introduction" }, { key: "cctvStatement", label: "CCTV statement", rows: 3 },
  { key: "consentTitle", label: "Consent heading" }, { key: "consentIntro", label: "Consent introduction", rows: 3 },
  { key: "consentNote", label: "Note above the two consent boxes (they start ticked)", rows: 2 }, { key: "consentWithdrawal", label: "Withdrawal sentence", rows: 2 },
  { key: "footerLabel", label: "Footer label (left of the page number)" },
];

export default function InductionTemplateDrawer({ onClose }: { onClose: () => void }) {
  const [tpl, setTpl] = useState<InductionTemplate | null>(null);
  const [c, setC] = useState<InductionContent | null>(null);
  const [header, setHeader] = useState("");
  const [footer, setFooter] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState("");
  const [documents, setDocuments] = useState<PublishedDocument[]>([]);
  useEffect(() => { publishedDocuments().then(setDocuments, () => undefined); }, []);

  const take = (t: InductionTemplate) => { setTpl(t); setC(structuredClone(t.content)); setHeader(t.headerHtml ?? ""); setFooter(t.footerHtml ?? ""); };
  useEffect(() => { inductionTemplate().then(take, (e) => setError(e instanceof Error ? e.message : String(e))); }, []);

  const set = <K extends keyof InductionContent>(key: K, value: InductionContent[K]) => setC((x) => (x ? { ...x, [key]: value } : x));
  const setTopic = (i: number, patch: Partial<InductionTopic>) => set("topics", c!.topics.map((t, k) => (k === i ? { ...t, ...patch } : t)));
  const moveTopic = (i: number, d: -1 | 1) => { const t = [...c!.topics]; const j = i + d; if (j < 0 || j >= t.length) return; [t[i], t[j]] = [t[j], t[i]]; set("topics", t); };
  const readOnly = !tpl?.canEdit;

  const preview = async () => {
    if (!c || !tpl) return;
    setBusy("preview"); setError("");
    try {
      const { loadLetterRegistry, sampleValues } = await import("@/lib/offerLetters");
      const registry = await loadLetterRegistry();
      const values = Object.fromEntries(Object.entries(sampleValues(registry)).filter(([k]) => k.startsWith("institute.")));
      const png = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";
      const pdf = await buildInductionPdf({ form: { template: { version: tpl.version, content: c, headerHtml: header.trim() || tpl.defaultHeaderHtml, footerHtml: footer.trim() || null },
        letterValues: values, details: SAMPLE_DETAILS, initials: initialsOf(SAMPLE_DETAILS.fullName), domestic: false },
        // rule-policy: technical multi-tenant 2026-12-31 owner (MULTI-TENANT): the day in the organisation's own time zone instead of London's; the rule itself is unchanged.
        signedOn: institutionToday(), signature: png, oshc: { provider: "Sample OSHC", policyNumber: "P0000000", expiry: "2027-12-31" }, media: { publications: true, events: true } });
      window.open(URL.createObjectURL(new Blob([pdf], { type: "application/pdf" })), "_blank", "noopener");
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
    finally { setBusy(""); }
  };
  const save = async () => {
    if (!c || !tpl) return;
    setBusy("save"); setError(""); setNotice("");
    try { const t = await saveInductionTemplate(tpl.version, c, header.trim() || null, footer.trim() || null); take(t); setNotice(`Saved as version ${t.version}. Inductions signed from now on use it; signed ones keep theirs.`); }
    catch (e) { setError(e instanceof Error ? e.message : String(e)); }
    finally { setBusy(""); }
  };

  return (
    <Drawer title={`Induction form${tpl ? ` (version ${tpl.version})` : ""}`} onClose={onClose} width="wide" testId="induction-template"
      actions={<>
        <button type="button" className={`${BTN} border-background-300`} disabled={!c || !!busy} onClick={() => void preview()}><i className="ri-eye-line" aria-hidden="true" />Preview PDF</button>
        {readOnly ? null : <button type="button" className={`${BTN} border-primary-600 bg-primary-600 text-white`} disabled={!c || !!busy} onClick={() => void save()} data-testid="induction-template-save">Save new version</button>}
      </>}>
      <div className="space-y-5 py-4 text-sm">
        {error ? <p role="alert" className="rounded-md bg-red-50 px-3 py-2 text-red-700">{error}</p> : null}
        {notice ? <p role="status" className="rounded-md bg-green-50 px-3 py-2 text-green-800">{notice}</p> : null}
        {tpl ? <p className="text-xs text-foreground-600">Saved by {tpl.savedBy || "System"} on {new Date(tpl.savedAt).toLocaleString("en-AU", { timeZone: rtoZone() })}; {tpl.used} induction{tpl.used === 1 ? "" : "s"} signed with this version.{readOnly ? " Only an Admin can change it." : ""}</p> : null}
        {c ? <fieldset disabled={readOnly} className="space-y-5">
          <section>
            <h3 className="mb-2 font-heading text-base font-semibold">Checklist topics ({c.topics.length})</h3>
            <ol className="space-y-2">{c.topics.map((t, i) => <li key={t.key} className="grid gap-2 rounded-md border border-background-200 p-2 sm:grid-cols-12">
              <div className="sm:col-span-4"><label className={LABEL}>Topic</label><input className={INPUT} value={t.label} maxLength={200} onChange={(e) => setTopic(i, { label: e.target.value })} /></div>
              <div className="sm:col-span-4"><label className={LABEL}>Sub-points (one per line)</label><textarea rows={2} className={INPUT} value={(t.details ?? []).join("\n")} onChange={(e) => setTopic(i, { details: lines(e.target.value) })} /></div>
              <div className="sm:col-span-3"><label className={LABEL}>Policy / handbook link (https://)</label><input className={INPUT} value={t.link ?? ""} maxLength={500} onChange={(e) => setTopic(i, { link: e.target.value.trim() || null })} /></div>
              <div className="flex items-end gap-1 sm:col-span-1">
                <button type="button" aria-label="Move up" className="rounded border px-1" onClick={() => moveTopic(i, -1)}><i className="ri-arrow-up-line" aria-hidden="true" /></button>
                <button type="button" aria-label="Move down" className="rounded border px-1" onClick={() => moveTopic(i, 1)}><i className="ri-arrow-down-line" aria-hidden="true" /></button>
                <button type="button" aria-label="Remove topic" className="rounded border px-1 text-red-700" onClick={() => set("topics", c.topics.filter((_, k) => k !== i))}><i className="ri-delete-bin-line" aria-hidden="true" /></button>
              </div>
              {/* INDUCTION-INTERACTIVE (owner 2026-12-22): what the student reads when they open the topic (not printed on the form) */}
              <details className="sm:col-span-12" data-testid={`induction-template-topic-${t.key}`}>
                <summary className="cursor-pointer text-xs font-semibold text-primary-700">Information and documents ({(t.documents?.length ?? 0) + (t.links?.length ?? 0)} linked)</summary>
                <div className="mt-2 grid gap-2 sm:grid-cols-2">
                  {/* // rule-policy: technical induction-interactive 2026-12-22 owner (INDUCTION-INTERACTIVE): layout, wording or size only; no configurable value. */}
                  <div><label className={LABEL} htmlFor={`topic-info-${t.key}`}>Information the student reads</label><textarea id={`topic-info-${t.key}`} rows={9} maxLength={4000} className={INPUT} value={t.info ?? ""} onChange={(e) => setTopic(i, { info: e.target.value })} />
                    {/* // rule-policy: technical induction-interactive 2026-12-22 owner (INDUCTION-INTERACTIVE): layout, wording or size only; no configurable value. */}
                    <label className={`${LABEL} mt-2`} htmlFor={`topic-links-${t.key}`}>Other links (one per line: Name | https://…)</label><textarea id={`topic-links-${t.key}`} rows={2} className={INPUT} defaultValue={(t.links ?? []).map((l) => `${l.label} | ${l.url}`).join("\n")}
                      onBlur={(e) => setTopic(i, { links: lines(e.target.value).map((x) => { const at = x.lastIndexOf("|"); return { label: x.slice(0, Math.max(at, 0)).trim(), url: x.slice(at + 1).trim() }; }) })} /></div>
                  <fieldset><legend className={LABEL}>Published documents (Website › Documents)</legend>
                    <div className="max-h-64 space-y-1 overflow-y-auto rounded-md border border-background-200 p-2">{documents.map((d) => <label key={d.id} className="flex items-start gap-2 text-xs">
                      <input type="checkbox" className="mt-0.5" checked={(t.documents ?? []).includes(d.id)} onChange={(e) => setTopic(i, { documents: e.target.checked ? [...(t.documents ?? []), d.id] : (t.documents ?? []).filter((x) => x !== d.id) })} />
                      <span>{d.name}{canOpenDocument(d.url) ? "" : <span className="text-amber-800"> (no file online yet)</span>}</span></label>)}</div></fieldset>
                </div>
              </details>
            </li>)}</ol>
            <button type="button" className={`${BTN} mt-2 border-background-300`} onClick={() => set("topics", [...c.topics, { key: `topic_${Date.now().toString(36)}`, label: "New topic", details: [], link: null }])}><i className="ri-add-line" aria-hidden="true" />Add topic</button>
          </section>
          <section className="grid gap-3 sm:grid-cols-2">
            {TEXTS.map((f) => <div key={f.key}><label className={LABEL}>{f.label}</label>
              <textarea rows={f.rows ?? 1} className={INPUT} value={String(c[f.key] ?? "")} onChange={(e) => set(f.key, e.target.value as never)} /></div>)}
          </section>
          <section className="grid gap-3 sm:grid-cols-2">
            {c.consentChoices.map((x, i) => <div key={x.key}><label className={LABEL}>Consent box: {x.key === "publications" ? "website, social media, publications" : "future events"}</label>
              <textarea rows={3} className={INPUT} value={x.label} onChange={(e) => set("consentChoices", c.consentChoices.map((y, k) => (k === i ? { ...y, label: e.target.value } : y)))} /></div>)}
            <div><label className={LABEL}>CCTV points (one per line)</label><textarea rows={5} className={INPUT} value={c.cctvPoints.join("\n")} onChange={(e) => set("cctvPoints", lines(e.target.value))} /></div>
            <div><label className={LABEL}>Important information (page 1, one per line)</label><textarea rows={5} className={INPUT} value={c.importantInfo.join("\n")} onChange={(e) => set("importantInfo", lines(e.target.value))} /></div>
          </section>
          <section>
            <h3 className="mb-2 font-heading text-base font-semibold">After the induction (shown on the student&apos;s portal, not signed)</h3>
            <ol className="space-y-2">{c.afterSteps.map((s, i) => <li key={i} className="grid gap-2 rounded-md border border-background-200 p-2 sm:grid-cols-12">
              <div className="sm:col-span-4"><label className={LABEL}>Step</label><input className={INPUT} value={s.title} maxLength={200} onChange={(e) => set("afterSteps", c.afterSteps.map((y, k) => (k === i ? { ...y, title: e.target.value } : y)))} /></div>
              <div className="sm:col-span-5"><label className={LABEL}>Text</label><textarea rows={2} className={INPUT} value={s.text ?? ""} onChange={(e) => set("afterSteps", c.afterSteps.map((y, k) => (k === i ? { ...y, text: e.target.value } : y)))} /></div>
              <div className="sm:col-span-2"><label className={LABEL}>Link (https://)</label><input className={INPUT} value={s.link ?? ""} onChange={(e) => set("afterSteps", c.afterSteps.map((y, k) => (k === i ? { ...y, link: e.target.value.trim() || null } : y)))} /></div>
              <div className="flex items-end sm:col-span-1"><button type="button" aria-label="Remove step" className="rounded border px-1 text-red-700" onClick={() => set("afterSteps", c.afterSteps.filter((_, k) => k !== i))}><i className="ri-delete-bin-line" aria-hidden="true" /></button></div>
            </li>)}</ol>
            <button type="button" className={`${BTN} mt-2 border-background-300`} onClick={() => set("afterSteps", [...c.afterSteps, { title: "New step", text: "", link: null }])}><i className="ri-add-line" aria-hidden="true" />Add step</button>
          </section>
          <section className="grid gap-3 sm:grid-cols-2">
            <div><label className={LABEL}>Letterhead header (HTML; blank = the standard letterhead of the offer letters)</label><textarea rows={4} className={`${INPUT} font-mono text-xs`} value={header} onChange={(e) => setHeader(e.target.value)} /></div>
            <div><label className={LABEL}>Extra footer (HTML, optional; page numbers are added)</label><textarea rows={4} className={`${INPUT} font-mono text-xs`} value={footer} onChange={(e) => setFooter(e.target.value)} /></div>
          </section>
        </fieldset> : !error ? <p className="text-foreground-600">Loading…</p> : null}
      </div>
    </Drawer>
  );
}
