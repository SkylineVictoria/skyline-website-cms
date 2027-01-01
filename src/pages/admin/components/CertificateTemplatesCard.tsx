import { rtoZone } from "@/lib/brandText";
import { useCallback, useEffect, useRef, useState } from "react";
import PdfPages from "@/components/signing/PdfPages";
import Drawer from "@/components/ui/Drawer";
import { Badge, Button, Card } from "@/pages/admin/components/ui";
import { CERTIFICATE_LAYOUTS, type CertUnit } from "@/lib/certificatePdf";
import {
  certificatePdf, createCertificateTemplate, deleteCertificateTemplate, draftOfCertificate, imageFileToDataUrl, listCertificateTemplates,
  saveCertificateTemplate, setDefaultCertificateTemplate, NRT_LOGO_DEFAULT_URL, type CertificateTemplate, type CertificateTemplateDraft,
} from "@/lib/certificateTemplates";
import { rto, type CourseDetail, type RtoCourse } from "@/pages/admin/lib/rto";
import { useDataChanged } from "@/lib/liveData";
import { useTemplateHistory } from "@/pages/admin/components/useTemplateHistory";
import { orgForAi, useLogiPlace, useLogiSettingsDesign } from "@/lib/designChat";
import LogiDesignSign from "@/components/assistant/LogiDesignSign";
import { signingAction } from "@/lib/signingApi";

/**
 * CERT-TEMPLATES (owner 2026-12-22: "Create templates for cert like flyer in course"): the certificate designs on the Templates page.
 * Edit opens a drawer with the design beside a live specimen (a made-up student on a real course's units, watermarked SPECIMEN).
 */
const ALERT = "mb-3 rounded-md border border-primary-200 bg-primary-50 px-3 py-2 text-sm text-primary-900";
const NOTICE = "mb-3 rounded-md border border-secondary-200 bg-secondary-50 px-3 py-2 text-sm text-secondary-900";
const INPUT = "w-full rounded-md border border-background-300 bg-background-50 px-2 py-1.5 text-sm";

export default function CertificateTemplatesCard() {
  const [list, setList] = useState<CertificateTemplate[] | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState("");
  const [editing, setEditing] = useState<CertificateTemplate | null>(null);
  const [swap, setSwap] = useState<CertificateTemplate | null>(null);
  const load = useCallback(async () => {
    try { setList(await listCertificateTemplates()); setError(""); } catch (e) { setError(e instanceof Error ? e.message : "The certificate templates could not be loaded."); }
  }, []);
  useEffect(() => { void load(); }, [load]);
  const history = useTemplateHistory("certificate", (msg) => { setNotice(msg); setError(""); void load(); });
  useDataChanged(load);
  const act = async (key: string, work: () => Promise<unknown>, done: string) => {
    if (busy) return;
    setBusy(key); setError(""); setNotice("");
    try { await work(); await load(); setNotice(done); } catch (e) { setError(e instanceof Error ? e.message : "That could not be done."); } finally { setBusy(""); }
  };
  return (
    <Card className="p-5"><section data-testid="templates-certificates">
      <div className="mb-3">
        <div className="flex items-center justify-between gap-2"><h2 className="font-heading text-base font-bold text-foreground-950">Certificates</h2>
          <Button size="sm" variant="ghost" icon="ri-delete-bin-line" onClick={history.openDeleted}>Deleted</Button></div>
        {/* // rule-policy: technical cert-templates 2026-12-22 owner (CERT-TEMPLATES): part of the rule recorded in fixedRules.ts; no configurable value. */}
        <p className="text-sm text-foreground-600">Designs for the Certificate and Statement of Attainment with their record of results. The default is used when a certificate is
          issued. A design only changes the look: the student, qualification, units, outcomes, dates, number, RTO code and AQF wording always come from the record.</p>
      </div>
      {error ? <p role="alert" className={ALERT}>{error}</p> : null}
      {/* // rule-policy: technical cert-templates 2026-12-22 owner (CERT-TEMPLATES): part of the rule recorded in fixedRules.ts; no configurable value. */}
      {notice ? <p role="status" className={NOTICE}>{notice}</p> : null}
      {list === null ? <p className="text-sm text-foreground-500">Loading…</p> : !list.length ? <p className="text-sm text-foreground-500">No certificate templates yet.</p> : (
        <div className="overflow-x-auto rounded-md border border-background-200"><table className="w-full text-left text-sm" data-testid="certificate-templates-table">
          {/* CERT-PICK (owner 2026-12-29: "table view with all other things needed"): one row per design, as the other Document Studio lists */}
          {/* // rule-policy: technical cert-pick 2026-12-29 owner (CERT-PICK): certificate designs list and the default change preview; display only. */}
          <thead className="bg-background-50 text-xs font-semibold uppercase tracking-wide text-foreground-500"><tr><th className="px-3 py-2">Design</th><th className="px-3 py-2">Layout</th><th className="px-3 py-2">Signed by</th><th className="px-3 py-2">Signature</th><th className="px-3 py-2">Last changed</th><th className="px-3 py-2">Status</th><th className="px-3 py-2">Actions</th></tr></thead>
          <tbody className="divide-y divide-background-200">
          {/* the default is first and marked In use, as logos and letterheads */}
          {[...list].sort((a, b) => Number(b.is_default) - Number(a.is_default)).map((t) => (
            <tr key={t.id} data-testid="certificate-template-row">
              <td className="px-3 py-1.5"><span className="flex items-center gap-2"><span className="flex h-8 w-6 shrink-0 items-center justify-center rounded border-2 text-[8px] font-bold" style={{ borderColor: t.dark ?? "#111f3b", color: t.accent ?? (t.layout === "formal" ? "#b8892d" : "#ea6619") }} aria-hidden="true">CERT</span>
                <span className="font-medium text-foreground-950">{t.name}</span>{t.built_in ? <Badge tone="muted">Built-in</Badge> : null}</span></td>
              <td className="px-3 py-1.5">{CERTIFICATE_LAYOUTS.find((l) => l.id === t.layout)?.label ?? t.layout}</td>
              <td className="px-3 py-1.5">{t.signer_name ? <>{t.signer_name}{t.signer_title ? <span className="block text-xs text-foreground-500">{t.signer_title}</span> : null}</> : <span className="text-red-700">No signatory yet</span>}</td>
              <td className="px-3 py-1.5">{t.signature_image ? "Added" : <span className="text-red-700">Missing</span>}</td>
              <td className="whitespace-nowrap px-3 py-1.5">{new Date(t.updated_at).toLocaleDateString("en-AU", { day: "numeric", month: "short", year: "numeric", timeZone: rtoZone() })}</td>
              {/* // rule-policy: technical cert-pick 2026-12-29 owner (CERT-PICK): the default certificate design is the one used when a certificate is issued; display only. */}
              <td className="px-3 py-1.5">{t.is_default ? <Badge tone="success">Default · in use</Badge> : <span className="text-foreground-500">Not in use</span>}</td>
              <td className="whitespace-nowrap px-3 py-1.5">
              <div className="flex flex-wrap gap-1.5">
                <Button size="sm" variant="outline" disabled={!!busy} onClick={() => setEditing(t)}>Edit</Button>
                <Button size="sm" variant="outline" onClick={() => history.openVersions(t.id)}>Versions</Button>
                {/* // rule-policy: technical cert-templates 2026-12-22 owner (CERT-TEMPLATES): part of the rule recorded in fixedRules.ts; no configurable value. */}
                {t.is_default ? null : <Button size="sm" variant="outline" disabled={!!busy} onClick={() => setSwap(t)} data-testid="certificate-make-default">Make default</Button>}
                <Button size="sm" variant="outline" disabled={!!busy} onClick={() => void act(`copy-${t.id}`, () => createCertificateTemplate({ ...draftOfCertificate(t), name: `${t.name} (copy)`.slice(0, 80) }), "A copy was made.")}>Copy</Button>
                {/* // rule-policy: technical cert-templates 2026-12-22 owner (CERT-TEMPLATES): the built-in designs and the default cannot be deleted, as in the database; no configurable value. */}
                {/* Show only what can be done: built-in designs and the default stay (the database refuses deleting them); copy one to make your own */}
                <Button size="sm" variant="ghost" disabled={!!busy || t.built_in || t.is_default} title={t.is_default ? "The default cannot be deleted: make another design the default first" : t.built_in ? "A built-in design stays: copy it to make your own, which you can delete" : "Deletes this design (issued certificates keep theirs)"}
                  onClick={() => { if (window.confirm(`Delete the certificate template “${t.name}”?`)) void act(`delete-${t.id}`, () => deleteCertificateTemplate(t.id), "The template was deleted."); }} data-testid="certificate-delete">Delete</Button>
              </div></td>
            </tr>
          ))}
          </tbody></table></div>
      )}
      {history.drawer}
      {swap ? <DefaultSwap from={list?.find((x) => x.is_default) ?? null} to={swap} busy={Boolean(busy)} onClose={() => setSwap(null)}
        // rule-policy: technical cert-pick 2026-12-29 owner (CERT-PICK): certificate designs list and the default change preview; display only.
        onConfirm={() => { const t = swap; setSwap(null); void act(`default-${t.id}`, () => setDefaultCertificateTemplate(t.id), `“${t.name}” is now the default: certificates issued from now on use it; those already issued keep their design.`); }} /> : null}
      {editing ? <CertificateTemplateEditor template={editing} onClose={() => setEditing(null)} onSaved={(msg) => { setEditing(null); setNotice(msg); void load(); }} /> : null}
    </section></Card>
  );
}

/** The specimen units: a real course's active units, all Competent, dated over the last months. */
async function specimenUnits(courseId: string): Promise<{ code: string; name: string; units: CertUnit[] }> {
  const d = await rto<CourseDetail>("course_get", { courseId });
  const now = new Date();
  const units = d.units.filter((u) => u.isActive).map((u, i) => {
    const m = new Date(now.getFullYear(), now.getMonth() - (i % 9), 15);
    return { code: u.code, name: u.name, outcome: "C", date: `${m.getFullYear()}-${String(m.getMonth() + 1).padStart(2, "0")}-15` };
  });
  return { code: d.course.code, name: d.course.name, units };
}

export function CertificateTemplateEditor({ template, onClose, onSaved, layer }: { template: CertificateTemplate; onClose: () => void; onSaved: (message: string) => void; layer?: string }) {
  const [draft, setDraft] = useState<CertificateTemplateDraft>(() => draftOfCertificate(template));
  const [courses, setCourses] = useState<RtoCourse[]>([]);
  const [courseId, setCourseId] = useState("");
  const [kind, setKind] = useState<"certificate" | "statement">("certificate");
  const [url, setUrl] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [newName, setNewName] = useState("");
  const urlRef = useRef("");
  const set = <K extends keyof CertificateTemplateDraft>(k: K, v: CertificateTemplateDraft[K]) => setDraft((d) => ({ ...d, [k]: v }));
  // LOGI-DESIGN-MORE: Logi changes the look only (layout, colours, which parts show); the signer, the signature, the NRT logo and the
  // wording are never sent to it or changed by it. The specimen beside it follows; nothing is kept until Save.
  type CertLook = Pick<CertificateTemplateDraft, "layout" | "accent" | "dark" | "show_logo" | "show_qr" | "show_contact">;
  const look = (d: CertificateTemplateDraft): CertLook => ({ layout: d.layout, accent: d.accent, dark: d.dark, show_logo: d.show_logo, show_qr: d.show_qr, show_contact: d.show_contact });
  const logiOn = useLogiPlace("certificate");
  const logi = useLogiSettingsDesign<CertLook>({
    on: logiOn, label: "Certificate",
    // rule-policy: technical logi-design-more 2026-12-25 owner (LOGI-DESIGN-MORE): Logi design on this screen (display; design settings only, saved only by the admin); no configurable value.
    greeting: "I'm your certificate designer. Tell me the look you want (traditional, modern, formal gold, minimal, colours, logo or QR code), or upload a picture of a certificate you like. I change the look only, never the wording, the signer or the signature; the specimen beside you changes at once and Save keeps it.",
    suggestions: ["Formal with gold", "Modern and clean", "Use our brand colours", "Traditional double frame"],
    current: look(draft),
    apply: (next) => setDraft((d) => ({ ...d, ...next })),
    design: async ({ current: cur, ask, picture }) => {
      const org = await orgForAi();
      const r = await signingAction<{ settings: CertLook; reply: string; prompt?: string }>({ action: "design_settings", place: "certificate", current: cur, ask, picture, brand: org });
      return { settings: { ...cur, ...r.settings }, reply: r.reply, prompt: r.prompt };
    },
  });

  useEffect(() => {
    rto<RtoCourse[]>("course_list").then((list) => {
      const usable = list.filter((c) => c.units > 0);
      setCourses(usable);
      setCourseId((id) => id || (usable.find((c) => c.isActive) ?? usable[0])?.id || "");
    }).catch(() => undefined);
  }, []);

  useEffect(() => {
    let live = true;
    const timer = window.setTimeout(() => {
      (async () => {
        const course = courseId ? await specimenUnits(courseId) : { code: "ABC30120", name: "Certificate III in Sample Studies", units: [{ code: "ABCUNIT001", name: "Sample unit of competency", outcome: "C", date: null }] };
        const bytes = await certificatePdf({
          kind, certificateNo: "ZZ000001-0000001", studentName: "ZZ Sample Student", studentId: "ZZ000001", courseCode: course.code, courseName: course.name,
          units: kind === "statement" ? course.units.slice(0, Math.max(1, Math.ceil(course.units.length / 3))) : course.units,
          issuedAt: new Date().toISOString(), verifyUrl: `${window.location.origin}/verify/SPEC-IMEN-0000`, verifyCode: "SPEC-IMEN-0000", specimen: true,
        }, draft);
        if (!live) return;
        const next = URL.createObjectURL(new Blob([bytes as unknown as ArrayBuffer], { type: "application/pdf" }));
        if (urlRef.current) URL.revokeObjectURL(urlRef.current);
        urlRef.current = next; setUrl(next); setError("");
      })().catch((e) => { if (live) setError(e instanceof Error ? e.message : "The preview could not be made."); });
    }, 350);
    return () => { live = false; window.clearTimeout(timer); };
  }, [draft, courseId, kind]);
  useEffect(() => () => { if (urlRef.current) URL.revokeObjectURL(urlRef.current); }, []);

  const pickImage = async (field: "signature_image" | "nrt_logo_image", file: File | undefined) => {
    if (!file) return;
    try { set(field, await imageFileToDataUrl(file)); setError(""); } catch (e) { setError(e instanceof Error ? e.message : "The image could not be used."); }
  };
  const save = async (asNew: boolean) => {
    setBusy(true); setError("");
    try {
      if (asNew) { await createCertificateTemplate({ ...draft, name: newName }); onSaved(`“${newName.trim()}” was saved as a new template.`); }
      else { await saveCertificateTemplate(template.id, draft); onSaved(`“${draft.name}” was saved.`); }
    } catch (e) { setError(e instanceof Error ? e.message : "The template could not be saved."); } finally { setBusy(false); }
  };

  return <Drawer title={`Certificate design · ${template.name}`} onClose={onClose} width="full" testId="certificate-template-editor" layer={layer}
    actions={<Button size="sm" disabled={busy || !draft.name.trim()} onClick={() => void save(false)}>{busy ? "Saving…" : "Save"}</Button>}>
    <div className="grid gap-5 lg:grid-cols-[22rem_1fr]">
      <div className="space-y-4 text-sm">
        {error ? <p role="alert" className={ALERT}>{error}</p> : null}
        <LogiDesignSign on={logiOn} undo={logi.undo} lastPrompt={logi.lastPrompt} testId="certificate-logi-sign"
          text="Tell Logi the look you want, or upload a picture of a certificate you like. Only the look changes; Save keeps it." />
        <label className="block"><span className="mb-1 block font-semibold text-foreground-800">Name</span>
          {/* // rule-policy: technical cert-templates 2026-12-22 owner (CERT-TEMPLATES): part of the rule recorded in fixedRules.ts; no configurable value. */}
          <input className={INPUT} maxLength={80} value={draft.name} onChange={(e) => set("name", e.target.value)} /></label>
        <fieldset><legend className="mb-1 font-semibold text-foreground-800">Design</legend>
          <div className="grid gap-2">
            {CERTIFICATE_LAYOUTS.map((l) => <label key={l.id} className={"flex cursor-pointer gap-2 rounded-md border px-3 py-2 " + (draft.layout === l.id ? "border-primary-500 bg-primary-50" : "border-background-200")}>
              <input type="radio" name="cert-layout" checked={draft.layout === l.id} onChange={() => set("layout", l.id)} />
              <span><span className="font-semibold text-foreground-900">{l.label}</span><span className="block text-xs text-foreground-600">{l.hint}</span></span></label>)}
          </div></fieldset>
        <div className="grid grid-cols-2 gap-3">
          {(["accent", "dark"] as const).map((k) => <label key={k} className="block"><span className="mb-1 block font-semibold text-foreground-800">{k === "accent" ? "Accent colour" : "Main colour"}</span>
            <span className="flex items-center gap-2"><input type="color" value={draft[k] ?? (k === "dark" ? "#111f3b" : draft.layout === "formal" ? "#b8892d" : "#ea6619")} onChange={(e) => set(k, e.target.value)} className="h-8 w-10 rounded border border-background-300" />
              {/* // rule-policy: technical cert-templates 2026-12-22 owner (CERT-TEMPLATES): part of the rule recorded in fixedRules.ts; no configurable value. */}
              {draft[k] ? <button type="button" className="text-xs text-primary-700 hover:underline" onClick={() => set(k, null)}>Default</button> : <span className="text-xs text-foreground-500">Default</span>}</span></label>)}
        </div>
        <div className="grid grid-cols-2 gap-3">
          <label className="block"><span className="mb-1 block font-semibold text-foreground-800">Signed by</span>
            {/* // rule-policy: technical cert-templates 2026-12-22 owner (CERT-TEMPLATES): part of the rule recorded in fixedRules.ts; no configurable value. */}
            <input className={INPUT} maxLength={80} placeholder="e.g. Hardik Amin" value={draft.signer_name ?? ""} onChange={(e) => set("signer_name", e.target.value || null)} /></label>
          <label className="block"><span className="mb-1 block font-semibold text-foreground-800">Title</span>
            {/* // rule-policy: technical cert-templates 2026-12-22 owner (CERT-TEMPLATES): part of the rule recorded in fixedRules.ts; no configurable value. */}
            <input className={INPUT} maxLength={80} placeholder="e.g. CEO" value={draft.signer_title ?? ""} onChange={(e) => set("signer_title", e.target.value || null)} /></label>
        </div>
        {/* // rule-policy: regulatory cert-nrt-default 2026-12-23 owner (CERT-NRT-DEFAULT): the official NRT logo is the default, replaceable by an upload; source https://www.asqa.gov.au/node/1764; no configurable value. */}
        {([["signature_image", "Signature image", "A PNG with a transparent background looks best. Kept in the template, seen by staff only. Without one, the signatory's name and title are printed on the line."],
          ["nrt_logo_image", "Nationally Recognised Training logo", "The official logo is printed by default. Upload a file only to replace it."]] as const).map(([k, label, hint]) =>
          <div key={k}><span className="mb-1 block font-semibold text-foreground-800">{label}</span>
            <div className="flex flex-wrap items-center gap-2">
              {draft[k] ? <img src={draft[k] ?? ""} alt="" className="h-10 max-w-[10rem] rounded border border-background-200 bg-white object-contain" />
                // rule-policy: regulatory cert-nrt-default 2026-12-23 owner (CERT-NRT-DEFAULT): the official NRT logo is the default; source https://www.asqa.gov.au/node/1764; no configurable value.
                : k === "nrt_logo_image" ? <><img src={NRT_LOGO_DEFAULT_URL} alt="Nationally Recognised Training" className="h-10 max-w-[10rem] rounded border border-background-200 bg-white object-contain" /><span className="text-xs text-foreground-500">Official logo (default)</span></>
                : <span className="text-xs text-foreground-500">None</span>}
              <label className="cursor-pointer rounded-md border border-background-300 px-2 py-1 text-xs font-semibold hover:bg-background-100">{draft[k] || k === "nrt_logo_image" ? "Replace" : "Upload"}<input type="file" accept="image/png,image/jpeg" className="sr-only" onChange={(e) => { void pickImage(k, e.target.files?.[0]); e.target.value = ""; }} /></label>
              {draft[k] ? <button type="button" className="text-xs text-primary-700 hover:underline" onClick={() => set(k, null)}>{k === "nrt_logo_image" ? "Use the official logo" : "Remove"}</button> : null}
            </div><p className="mt-1 text-xs text-foreground-500">{hint}</p></div>)}
        <fieldset className="space-y-1.5"><legend className="mb-1 font-semibold text-foreground-800">Show</legend>
          {([["show_logo", "Logo (from Website Settings)"], ["show_qr", "QR code to check the certificate online"], ["show_contact", "Contact details footer"]] as const).map(([k, label]) =>
            <label key={k} className="flex items-center gap-2"><input type="checkbox" checked={draft[k]} onChange={(e) => set(k, e.target.checked)} />{label}</label>)}
        </fieldset>
        <div className="rounded-md border border-background-200 p-3">
          <span className="mb-1 block font-semibold text-foreground-800">Save as a new template</span>
          {/* // rule-policy: technical cert-templates 2026-12-22 owner (CERT-TEMPLATES): part of the rule recorded in fixedRules.ts; no configurable value. */}
          <div className="flex gap-2"><input className={INPUT} maxLength={80} placeholder="New template name" value={newName} onChange={(e) => setNewName(e.target.value)} />
            <Button size="sm" variant="outline" disabled={busy || !newName.trim()} onClick={() => void save(true)}>Save new</Button></div>
        </div>
      </div>
      <div className="flex min-h-[75vh] flex-col gap-2">
        <div className="flex flex-wrap items-center gap-3 text-sm">
          <label className="flex items-center gap-2"><span className="text-foreground-700">Preview with</span>
            <select className="rounded-md border border-background-300 bg-background-50 px-2 py-1 text-sm" value={courseId} onChange={(e) => setCourseId(e.target.value)}>
              {courses.map((c) => <option key={c.id} value={c.id}>{c.code} {c.name}</option>)}</select></label>
          <label className="flex items-center gap-2"><input type="radio" checked={kind === "certificate"} onChange={() => setKind("certificate")} />Certificate</label>
          <label className="flex items-center gap-2"><input type="radio" checked={kind === "statement"} onChange={() => setKind("statement")} />Statement of Attainment</label>
          <span className="text-xs text-foreground-500">A made-up student (ZZ Sample Student), watermarked SPECIMEN.</span>
        </div>
        {/* // rule-policy: technical cert-student-preview 2026-12-22 owner (CERT-STUDENT-PREVIEW): display only, recorded in fixedRules.ts; no configurable value. */}
        {url ? <div><a href={url} download={`${(draft.name || "certificate").replace(/[^A-Za-z0-9-]+/g, "-")}-sample.pdf`} data-testid="certificate-preview-download" className="mb-2 inline-flex items-center gap-1 rounded-md border border-primary-600 px-3 py-1.5 text-xs font-semibold text-primary-700 hover:bg-primary-50"><i className="ri-download-2-line" aria-hidden="true" />Download this PDF</a><div className="space-y-3 rounded-lg border border-background-200 bg-background-100 p-2"><PdfPages source={url} maxWidth={900} /></div></div> : <p className="text-sm text-foreground-500">Making the preview…</p>}
      </div>
    </div>
  </Drawer>;
}

/** CERT-PICK: before another design becomes the default, the one in use and the new one are shown side by side on the same made-up certificate. */
// rule-policy: technical cert-pick 2026-12-29 owner (CERT-PICK): changing the default certificate design is previewed and confirmed first; display only.
function DefaultSwap({ from, to, busy, onClose, onConfirm }: { from: CertificateTemplate | null; to: CertificateTemplate; busy: boolean; onClose: () => void; onConfirm: () => void }) {
  const [pdfs, setPdfs] = useState<{ from: Uint8Array | null; to: Uint8Array | null }>({ from: null, to: null });
  const [error, setError] = useState("");
  useEffect(() => {
    let live = true;
    const spec = { kind: "certificate" as const, certificateNo: "ZZ000001-0000001", studentName: "ZZ Sample Student", studentId: "ZZ000001", courseCode: "ABC30120", courseName: "Certificate III in Sample Studies",
      units: [{ code: "ABCUNIT001", name: "Sample unit of competency", outcome: "C", date: null }], issuedAt: new Date().toISOString(), verifyUrl: `${window.location.origin}/verify/SPEC-IMEN-0000`, verifyCode: "SPEC-IMEN-0000", specimen: true };
    void Promise.all([from ? certificatePdf(spec, draftOfCertificate(from)) : Promise.resolve(null), certificatePdf(spec, draftOfCertificate(to))])
      .then(([a, b]) => { if (live) setPdfs({ from: a, to: b }); }, (e: Error) => { if (live) setError(e.message || "The preview could not be made."); });
    return () => { live = false; };
  }, [from, to]);
  // rule-policy: technical cert-pick 2026-12-29 owner (CERT-PICK): certificate designs list and the default change preview; display only.
  return <Drawer title={`Make “${to.name}” the default`} onClose={onClose} width="full" testId="certificate-default-swap"
    // rule-policy: technical cert-pick 2026-12-29 owner (CERT-PICK): certificate designs list and the default change preview; display only.
    actions={<Button size="sm" disabled={busy} onClick={onConfirm} data-testid="certificate-default-confirm">Yes, make it the default</Button>}>
    <div className="space-y-3 text-sm">
      {/* // rule-policy: technical cert-pick 2026-12-29 owner (CERT-PICK): certificate designs list and the default change preview; display only. */}
      <p className="text-foreground-700">Certificates issued from now on use the new default. Those already issued keep the design they were issued with.</p>
      {error ? <p role="alert" className={ALERT}>{error}</p> : null}
      <div className="grid gap-4 lg:grid-cols-2">
        {/* // rule-policy: technical cert-pick 2026-12-29 owner (CERT-PICK): certificate designs list and the default change preview; display only. */}
        <section><h3 className="mb-2 font-semibold">In use now{from ? `: ${from.name}` : ""}</h3>{pdfs.from ? <PdfPages source={pdfs.from} maxWidth={560} /> : <p className="text-foreground-500">{from ? "Making the sample…" : "No default yet."}</p>}</section>
        {/* // rule-policy: technical cert-pick 2026-12-29 owner (CERT-PICK): certificate designs list and the default change preview; display only. */}
        <section><h3 className="mb-2 font-semibold">After: {to.name}</h3>{pdfs.to ? <PdfPages source={pdfs.to} maxWidth={560} /> : <p className="text-foreground-500">Making the sample…</p>}</section>
      </div>
    </div>
  </Drawer>;
}
