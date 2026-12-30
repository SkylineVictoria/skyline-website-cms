import { brandText } from "@/lib/brandText";
import { useCallback, useEffect, useRef, useState } from "react";
import PdfPages from "@/components/signing/PdfPages";
import { Button, Card } from "@/pages/admin/components/ui";
import { supabase } from "@/pages/admin/lib/supabase";
import { useDataChanged } from "@/lib/liveData";
import { certificatePdf, draftOfCertificate, listCertificateTemplates, type CertificateTemplate } from "@/lib/certificateTemplates";
import { storeOfficialCopy } from "@/lib/certificateIssue";
import { listedOn } from "@/lib/certificateShareCore";
import { CertificateDocumentPanel } from "@/components/certificates/CertificateDocument";
import IssueCertificateDrawer from "@/pages/admin/components/IssueCertificateDrawer";
import type { Completion } from "@/pages/CertificatePage";

/**
 * CERT-ONE-SCREEN (owner 2026-12-23): the student record's Certificate tab. Before issue: a preview in the default design (watermarked
 * PREVIEW, no number) and ONE button that opens the same issue drawer as the Certificates screen, or the short reason it cannot be issued yet.
 * After issue: the document drawer's content (official PDF, Download, Share card, More). Statements of attainment are issued here too.
 */
type Unit = { code: string; name: string; outcome: string | null; date: string | null };
type Row = { enrolmentId: string; studentName: string; enrolmentStatus: string; units: Unit[]; completions: Completion[] };
type Dues = { totalCents: number };
const aud = (cents: number) => (cents / 100).toLocaleString("en-AU", { style: "currency", currency: "AUD" });

export default function StudentCertificateTab({ enrolmentId, courseId, courseCode, courseName, studentName }: {
  enrolmentId: string; courseId: string; courseCode: string; courseName: string; studentName: string;
}) {
  const [row, setRow] = useState<Row | null | undefined>(undefined);
  const [template, setTemplate] = useState<CertificateTemplate | null>(null);
  const [owed, setOwed] = useState(0);
  const [noUsi, setNoUsi] = useState(false);
  const [url, setUrl] = useState("");
  const [error, setError] = useState("");
  const [note, setNote] = useState("");
  const [issuing, setIssuing] = useState<"certificate" | "statement" | "">("");
  const [showing, setShowing] = useState("");
  const urlRef = useRef("");
  useEffect(() => () => { if (urlRef.current) URL.revokeObjectURL(urlRef.current); }, []);

  const load = useCallback(async () => {
    const ids = { p_enrolments: [enrolmentId] };
    const [{ data, error: e }, list, { data: dues }, { data: usi }] = await Promise.all([
      supabase.rpc("course_completion_list_course", { p_course: courseId }),
      listCertificateTemplates().catch(() => [] as CertificateTemplate[]),
      supabase.rpc("course_completion_dues", ids), supabase.rpc("course_completion_usi", ids),
    ]);
    if (e) { setError(e.message); setRow(null); return; }
    setRow(((data ?? []) as Row[]).find((r) => r.enrolmentId === enrolmentId) ?? null);
    // rule-policy: technical cert-one-screen 2026-12-23 owner (CERT-ONE-SCREEN): certificate screens, steps and display; no configurable value.
    setTemplate(list.find((t) => t.is_default) ?? list[0] ?? null);
    // rule-policy: technical cert-one-screen 2026-12-23 owner (CERT-ONE-SCREEN): certificate screens, steps and display; no configurable value.
    setOwed(((dues ?? {}) as Record<string, Dues>)[enrolmentId]?.totalCents ?? 0);
    setNoUsi(Array.isArray(usi) && (usi as string[]).includes(enrolmentId));
  }, [courseId, enrolmentId]);
  useEffect(() => { void load(); }, [load]);
  useDataChanged(load);

  const issued = (row?.completions ?? []).filter((c) => !c.revokedAt);
  const cert = issued.find((c) => c.kind === "certificate");
  const doc = issued.find((c) => c.id === showing) ?? cert ?? null;
  const unitsKey = JSON.stringify(row?.units ?? []);
  useEffect(() => {
    if (doc || !row || !template) return;
    let live = true;
    // rule-policy: technical cert-student-preview 2026-12-22 owner (CERT-STUDENT-PREVIEW): a preview only, watermarked and without a number; no configurable value.
    void certificatePdf({
      kind: "certificate", certificateNo: "Not issued yet", studentName: row.studentName || studentName, studentId: null, courseCode, courseName,
      units: row.units.map((u) => ({ code: u.code, name: u.name, outcome: u.outcome, date: u.date })), issuedAt: new Date().toISOString(),
      verifyUrl: `${window.location.origin}/verify`, verifyCode: "Not issued yet", specimen: true, watermark: "Preview",
    }, draftOfCertificate(template)).then((bytes) => {
      if (!live) return;
      const next = URL.createObjectURL(new Blob([bytes as unknown as ArrayBuffer], { type: "application/pdf" }));
      if (urlRef.current) URL.revokeObjectURL(urlRef.current); urlRef.current = next; setUrl(next);
    }, (e) => { if (live) setError(e instanceof Error ? e.message : "The preview could not be made."); });
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- units compared by content (unitsKey)
  }, [doc?.id, template, unitsKey, courseCode, courseName, studentName]);

  if (row === undefined) return <Card className="p-5"><p className="text-sm text-foreground-500">Loading…</p></Card>;
  const achieved = row?.units.filter((u) => u.outcome === "C").length ?? 0;
  const total = row?.units.length ?? 0;
  // rule-policy: technical cert-one-screen 2026-12-23 owner (CERT-ONE-SCREEN): the short reason a certificate cannot be issued yet, as the database checks; no configurable value.
  const why = !row ? "This Qualification has no units yet." : row.enrolmentStatus === "withdrawn" ? "The student withdrew from this Qualification."
    : achieved < total || !total ? `${total - achieved} of ${total} units still to be achieved.` : owed > 0 ? `Fees owed: ${aud(owed)}. Clear them in Fees & payments first.`
    : noUsi ? "The student's USI is not verified." : !template?.signer_name ? brandText("Name who signs SLIT's certificates first (LMS › Certificates).") : "";
  // rule-policy: technical statement-units 2026-12-22 owner (STATEMENT-UNITS): a statement needs at least one achieved unit, nothing owed and a verified USI; no configurable value.
  const statementWhy = !row || !achieved ? "No unit achieved yet." : row.enrolmentStatus === "withdrawn" ? "The student withdrew." : owed > 0 ? `Fees owed: ${aud(owed)}.` : noUsi ? "USI not verified." : !template?.signer_name ? "No signatory named yet." : "";
  const issueWith = async (templateId: string, units: string[]) => {
    if (!issuing) return;
    // rule-policy: technical cert-one-screen 2026-12-23 owner (CERT-ONE-SCREEN): certificate screens, steps and display; no configurable value.
    const { data, error: e } = await supabase.rpc("course_completion_issue", { p_enrolment: enrolmentId, p_kind: issuing, ...(issuing === "statement" ? { p_units: units } : {}) });
    if (e) throw new Error(e.message);
    const made = data as Completion;
    try { await storeOfficialCopy(made, undefined, templateId); setNote(`${made.certificateNo} issued.`); }
    catch (x) { setNote(`${made.certificateNo} issued, but its official PDF was not stored (${x instanceof Error ? x.message : "unknown"}): choose More › New official copy.`); }
    setIssuing(""); setShowing(made.id); void load();
  };

  return <Card className="space-y-4 p-4 sm:p-5" data-testid="student-certificate-tab">
    <div>
      <h2 className="font-heading text-base font-semibold text-foreground-900">Certificate</h2>
      <p className="text-sm text-foreground-600">{courseCode} {courseName} · {achieved} of {total} units achieved</p>
    </div>
    {error ? <p role="alert" className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">{error}</p> : null}
    {/* // rule-policy: technical cert-one-screen 2026-12-23 owner (CERT-ONE-SCREEN): certificate screens, steps and display; no configurable value. */}
    {note ? <p role="status" className="rounded-md border border-green-200 bg-green-50 px-3 py-2 text-sm text-green-800">{note}</p> : null}
    {issued.length > 1 || (issued.length && !cert) ? <div className="flex flex-wrap gap-2">{issued.map((c) => <button key={c.id} type="button" onClick={() => setShowing(c.id)}
      className={"rounded-full border px-3 py-1 text-xs font-semibold " + (doc?.id === c.id ? "border-green-700 bg-green-50 text-green-900" : "border-background-300 text-foreground-700")}>
      {c.kind === "certificate" ? "Certificate" : "Statement"} {c.certificateNo}</button>)}</div> : null}
    {doc ? <CertificateDocumentPanel key={doc.id} id={doc.id} /> : <>
      <div className="flex flex-wrap items-center gap-2">
        <Button size="sm" data-testid="student-issue-certificate" disabled={!!why} onClick={() => setIssuing("certificate")}>Issue certificate</Button>
        {!cert ? <Button size="sm" variant="outline" disabled={!!statementWhy} onClick={() => setIssuing("statement")}>Statement of attainment</Button> : null}
        {why ? <span className="text-sm text-amber-800" data-testid="student-certificate-why">{why}</span> : null}
      </div>
      {/* // rule-policy: technical cert-student-preview 2026-12-22 owner (CERT-STUDENT-PREVIEW): display only, recorded in fixedRules.ts; no configurable value. */}
      {url ? <div className="space-y-3 rounded-lg border border-background-200 bg-background-100 p-2"><PdfPages source={url} maxWidth={900} /></div>
        : <p className="text-sm text-foreground-500">{template ? "Making the preview…" : "No certificate designs yet."}</p>}
    </>}
    {issuing && row ? <IssueCertificateDrawer listedOn={listedOn(row.completions)} onClose={() => setIssuing("")} onIssue={issueWith}
      title={`${issuing === "certificate" ? "Issue certificate" : "Statement of attainment"} · ${row.studentName || studentName}`}
      issueLabel={issuing === "certificate" ? "Issue certificate" : "Issue statement"}
      subject={{ studentName: row.studentName || studentName, courseCode, courseName, kind: issuing,
        units: row.units.filter((u) => issuing === "certificate" || u.outcome === "C").map((u) => ({ code: u.code, name: u.name, outcome: u.outcome, date: u.date })) }} /> : null}
  </Card>;
}
