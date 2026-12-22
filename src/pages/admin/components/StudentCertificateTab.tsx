import { useCallback, useEffect, useRef, useState } from "react";
import PdfPages from "@/components/signing/PdfPages";
import { Badge, Button, Card } from "@/pages/admin/components/ui";
import { supabase } from "@/pages/admin/lib/supabase";
import { useDataChanged } from "@/lib/liveData";
import { certificatePdf, draftOfCertificate, listCertificateTemplates, type CertificateTemplate } from "@/lib/certificateTemplates";
import { documentPdfBlob, downloadDocument } from "@/lib/certificateIssue";
import type { Completion } from "@/pages/CertificatePage";

/**
 * CERT-STUDENT-PREVIEW (owner 2026-12-22: "put it with students record as preview cert so I can see cert how it looks"): the student record's
 * Certificate tab. An issued certificate / statement shows its stored official copy; before that, a preview of this student's certificate
 * and record of results with their real units and results so far, in any design (watermarked PREVIEW, not issued, no number). Pages are
 * drawn as images so they show on a phone. Issuing stays on LMS › Certificates › Issue certificates.
 */
type Unit = { code: string; name: string; outcome: string | null; date: string | null };
type Row = { enrolmentId: string; studentName: string; units: Unit[]; completions: Completion[] };

export default function StudentCertificateTab({ enrolmentId, courseId, courseCode, courseName, studentName }: {
  enrolmentId: string; courseId: string; courseCode: string; courseName: string; studentName: string;
}) {
  const [row, setRow] = useState<Row | null | undefined>(undefined);
  const [templates, setTemplates] = useState<CertificateTemplate[]>([]);
  const [design, setDesign] = useState("");
  const [showing, setShowing] = useState<string>("preview");
  const [url, setUrl] = useState("");
  const [error, setError] = useState("");
  const urlRef = useRef("");
  const setPdf = (next: string) => { if (urlRef.current) URL.revokeObjectURL(urlRef.current); urlRef.current = next; setUrl(next); };
  useEffect(() => () => { if (urlRef.current) URL.revokeObjectURL(urlRef.current); }, []);

  const load = useCallback(async () => {
    const [{ data, error: e }, list] = await Promise.all([
      supabase.rpc("course_completion_list_course", { p_course: courseId }),
      listCertificateTemplates().catch(() => [] as CertificateTemplate[]),
    ]);
    if (e) { setError(e.message); setRow(null); return; }
    setRow(((data ?? []) as Row[]).find((r) => r.enrolmentId === enrolmentId) ?? null);
    setTemplates(list);
    // rule-policy: technical cert-student-preview 2026-12-22 owner (CERT-STUDENT-PREVIEW): display only, recorded in fixedRules.ts; no configurable value.
    setDesign((old) => (list.some((t) => t.id === old) ? old : (list.find((t) => t.is_default) ?? list[0])?.id ?? ""));
  }, [courseId, enrolmentId]);
  useEffect(() => { void load(); }, [load]);
  useDataChanged(load);

  const issued = (row?.completions ?? []).filter((c) => !c.revokedAt);
  const current = templates.find((t) => t.id === design) ?? null;
  const unitsKey = JSON.stringify(row?.units ?? []);

  useEffect(() => {
    let live = true; setError("");
    const done = (b: Blob) => { if (live) setPdf(URL.createObjectURL(b)); };
    const fail = (e: unknown) => { if (live) setError(e instanceof Error ? e.message : "The certificate could not be shown."); };
    const doc = issued.find((c) => c.id === showing);
    if (doc) { void documentPdfBlob(doc).then(done, fail); return () => { live = false; }; }
    if (!row || !current) return () => { live = false; };
    // rule-policy: technical cert-student-preview 2026-12-22 owner (CERT-STUDENT-PREVIEW): a preview only, watermarked and without a number; no configurable value.
    void certificatePdf({
      kind: "certificate", certificateNo: "Not issued yet", studentName: row.studentName || studentName, studentId: null, courseCode, courseName,
      units: row.units.map((u) => ({ code: u.code, name: u.name, outcome: u.outcome, date: u.date })), issuedAt: new Date().toISOString(),
      verifyUrl: `${window.location.origin}/verify`, verifyCode: "Not issued yet", specimen: true, watermark: "Preview",
    }, draftOfCertificate(current)).then((bytes) => done(new Blob([bytes as unknown as ArrayBuffer], { type: "application/pdf" })), fail);
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- units compared by content (unitsKey); issued by the chosen id
  }, [showing, current, unitsKey, row?.completions.length, courseCode, courseName, studentName]);

  if (row === undefined) return <Card className="p-5"><p className="text-sm text-foreground-500">Loading…</p></Card>;
  const achieved = row?.units.filter((u) => u.outcome === "C").length ?? 0;
  const total = row?.units.length ?? 0;
  const doc = issued.find((c) => c.id === showing);

  return <Card className="space-y-4 p-4 sm:p-5" data-testid="student-certificate-tab">
    <div>
      <h2 className="font-heading text-base font-semibold text-foreground-900">Certificate</h2>
      <p className="text-sm text-foreground-600">{courseCode} {courseName} · {achieved} of {total} units achieved</p>
    </div>
    {error ? <p role="alert" className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">{error}</p> : null}
    <div className="flex flex-wrap gap-2">
      <button type="button" onClick={() => setShowing("preview")} className={"rounded-full border px-3 py-1 text-xs font-semibold " + (showing === "preview" ? "border-primary-600 bg-primary-50 text-primary-800" : "border-background-300 text-foreground-700")}>Preview certificate</button>
      {issued.map((c) => <button key={c.id} type="button" onClick={() => setShowing(c.id)} className={"rounded-full border px-3 py-1 text-xs font-semibold " + (showing === c.id ? "border-green-700 bg-green-50 text-green-900" : "border-background-300 text-foreground-700")}>
        {c.kind === "certificate" ? "Certificate" : "Statement"} {c.certificateNo}</button>)}
    </div>
    {doc ? <div className="flex flex-wrap items-center gap-2 text-sm">
      <Badge tone="success">Issued</Badge><span className="text-foreground-700">The official copy, exactly as the student sees it.</span>
      <Button size="sm" variant="outline" onClick={() => void downloadDocument(doc).catch(() => undefined)}>Download PDF</Button>
    </div> : <div className="flex flex-wrap items-center gap-2 text-sm">
      <span className="text-foreground-700">Design</span>
      <select aria-label="Certificate design" value={design} onChange={(e) => setDesign(e.target.value)} className="rounded-md border border-background-300 bg-background-50 px-2 py-1.5 text-sm">
        {/* // rule-policy: technical cert-student-preview 2026-12-22 owner (CERT-STUDENT-PREVIEW): display only, recorded in fixedRules.ts; no configurable value. */}
        {templates.map((t) => <option key={t.id} value={t.id}>{t.name}{t.is_default ? " (default)" : ""}</option>)}</select>
      <span className="w-full text-xs text-foreground-500">A preview with this student's real units and results so far, marked PREVIEW. It is not issued and has no number: issue it on LMS › Completion &amp; certificates once every unit is achieved.</span>
    </div>}
    {/* // rule-policy: technical cert-student-preview 2026-12-22 owner (CERT-STUDENT-PREVIEW): display only, recorded in fixedRules.ts; no configurable value. */}
    {url ? <div><a href={url} download={`${courseCode}-${(doc ? doc.certificateNo : (current?.name ?? "preview")).replace(/[^A-Za-z0-9-]+/g, "-")}.pdf`} data-testid="certificate-preview-download" className="mb-2 inline-flex items-center gap-1 rounded-md border border-primary-600 px-3 py-1.5 text-xs font-semibold text-primary-700 hover:bg-primary-50"><i className="ri-download-2-line" aria-hidden="true" />Download this PDF</a><div className="space-y-3 rounded-lg border border-background-200 bg-background-100 p-2"><PdfPages source={url} maxWidth={900} /></div></div>
      : <p className="text-sm text-foreground-500">{templates.length || doc ? "Making the preview…" : "No certificate designs yet (Templates › Certificates)."}</p>}
  </Card>;
}
