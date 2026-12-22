import LoadingState from "@/components/ui/LoadingState";
import { useCallback, useEffect, useState } from "react";
import { useDataChanged, useDataVersion } from "@/lib/liveData";
import { splitBySetup } from "@/pages/admin/lms/setupGate";
import UnfinishedSetup from "@/pages/admin/lms/UnfinishedSetup";
import { Link } from "react-router-dom";
import { supabase } from "@/pages/admin/lib/supabase";
import { rto, type RtoCourse } from "@/pages/admin/lib/rto";
import type { Completion } from "@/pages/CertificatePage";
import SearchableSelect from "@/components/ui/SearchableSelect";
import { storeOfficialCopy } from "@/lib/certificateIssue";
import { listedOn, unitsOnIt } from "@/lib/certificateShareCore";
import IssueCertificateDrawer from "@/pages/admin/components/IssueCertificateDrawer";
import { draftOfCertificate, listCertificateTemplates, saveCertificateTemplate, type CertificateTemplate } from "@/lib/certificateTemplates";

type Unit = { code: string; name: string; outcome: string | null; date: string | null; how?: string | null; avetmiss?: string | null };
type Row = { enrolmentId: string; studentId: string; studentName: string; enrolmentStatus: string; enrolmentType?: string; enrolledOn?: string; units: Unit[]; completions: Completion[] };

/** CERT-DUES (client 2026-12-14): what the student owes; the database refuses a certificate or statement while anything is owed. */
type Dues = { totalCents: number; items: { label: string; amountCents: number; dueDate: string | null }[] };
const aud = (cents: number) => (cents / 100).toLocaleString("en-AU", { style: "currency", currency: "AUD" });
const select = "w-full rounded-lg border border-background-300 bg-background-50 px-3 py-2 text-sm";
const btn = "rounded-md border border-background-300 px-2.5 py-1 text-xs font-semibold text-foreground-800 hover:bg-background-100 disabled:opacity-50";

/** LMS > Completion: each enrolment of a course with its unit results (CONTINUOUS-ENROLMENT 6.3: by course, no intake); issue a Certificate
 * (every unit achieved: Competent, RPL or credit transfer) or a Statement of Attainment. */
export default function LmsCompletionPage() {
  const [courses, setCourses] = useState<RtoCourse[]>([]);
  const [unfinished, setUnfinished] = useState<RtoCourse[]>([]);
  const [courseId, setCourseId] = useState("");
  const [rows, setRows] = useState<Row[] | null>(null);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [dues, setDues] = useState<Record<string, Dues>>({});
  // CERT-ISSUE-USI (owner 2026-12-22): the enrolments whose student has no verified USI; the database refuses their documents.
  const [usiMissing, setUsiMissing] = useState<string[]>([]);

  // CERT-SIGNER (owner 2026-12-22: "Allow SLIT to name one time so in future they can change"): before the first certificate, SLIT names who
  // signs (name and title) once, here; it is kept on the default certificate template and changed later in Templates › Certificates.
  // Issuing waits until a signatory is named (every testamur carries an authorised signatory).
  const [signTemplate, setSignTemplate] = useState<CertificateTemplate | null | undefined>(undefined);
  const [allTemplates, setAllTemplates] = useState<CertificateTemplate[]>([]);
  const [signName, setSignName] = useState("");
  const [signTitle, setSignTitle] = useState("");
  const loadSigner = useCallback(async () => {
    // rule-policy: technical cert-signer 2026-12-22 owner (CERT-SIGNER): part of the rule recorded in fixedRules.ts; no configurable value.
    try { const l = await listCertificateTemplates(); setAllTemplates(l); setSignTemplate(l.find((t) => t.is_default) ?? l[0] ?? null); } catch { setSignTemplate(null); }
  }, []);
  useEffect(() => { void loadSigner(); }, [loadSigner]);
  useDataChanged(loadSigner);
  // rule-policy: technical cert-signer 2026-12-22 owner (CERT-SIGNER): no certificate is issued until a signatory is named; no configurable value.
  const noSigner = signTemplate !== undefined && !signTemplate?.signer_name;
  const saveSigner = async () => {
    if (!signTemplate || !signName.trim()) return;
    setBusy("signer"); setError("");
    try { await saveCertificateTemplate(signTemplate.id, { ...draftOfCertificate(signTemplate), signer_name: signName.trim(), signer_title: signTitle.trim() || null }); setMessage(`${signName.trim()} will sign SLIT's certificates. Change it any time in Templates › Certificates.`); await loadSigner(); }
    catch (e) { setError(e instanceof Error ? e.message : "The signatory could not be saved."); } finally { setBusy(""); }
  };
  const dataVersion = useDataVersion();
  useEffect(() => {
    rto<RtoCourse[]>("course_list").then((all) => splitBySetup(all)).then(({ finished: c, unfinished: u }) => { setCourses(c); setUnfinished(u); setCourseId((old) => c.some((x) => x.id === old) ? old : c[0]?.id ?? ""); }).catch((e) => setError(e.message));
  }, [dataVersion]);

  const load = useCallback(async () => {
    if (!courseId) { setRows([]); return; }
    const { data, error: e } = await supabase.rpc("course_completion_list_course", { p_course: courseId });
    if (e) { setError(e.message); return; }
    const list = (data ?? []) as Row[];
    const ids = { p_enrolments: list.map((x) => x.enrolmentId) };
    // rule-policy: regulatory usi-before-certificate 2026-12-22 owner (CERT-ISSUE-USI): part of the rule recorded in fixedRules.ts (Student Identifiers Act 2014 s53, https://www.legislation.gov.au/C2014A00036); no configurable value.
    const [{ data: owed }, { data: noUsi }] = await Promise.all([supabase.rpc("course_completion_dues", ids), supabase.rpc("course_completion_usi", ids)]);
    setDues((owed ?? {}) as Record<string, Dues>); setUsiMissing(Array.isArray(noUsi) ? noUsi as string[] : []);
    setRows(list);
  }, [courseId]);
  useEffect(() => { setRows(null); void load(); }, [load]);
  useDataChanged(load);

  // CERT-OFFICIAL-COPY (owner 2026-12-22): issuing stores the official PDF (default design, verification code, QR) at once.
  const issueOne = async (r: Row, kind: "certificate" | "statement", templateId?: string, units?: string[]): Promise<string> => {
    // rule-policy: technical cert-bulk 2026-12-22 owner (CERT-BULK): part of the rule recorded in fixedRules.ts; no configurable value.
    const { data, error: e } = await supabase.rpc("course_completion_issue", { p_enrolment: r.enrolmentId, p_kind: kind, ...(kind === "statement" && units ? { p_units: units } : {}) });
    if (e) throw new Error(`${r.studentName}: ${e.message}`);
    const doc = data as Completion;
    try { await storeOfficialCopy(doc, undefined, templateId); } catch (x) {
      return `${doc.certificateNo} issued for ${r.studentName}, but its official PDF was not stored (${x instanceof Error ? x.message : "unknown"}): open it and press Store the official copy.`;
    }
    return "";
  };
  // CERT-CHOOSE (owner 2026-12-22): Issue opens a drawer to pick the design and check the student's real certificate before issuing.
  const [issuing, setIssuing] = useState<{ r: Row; kind: "certificate" | "statement" } | null>(null);
  const issue = (r: Row, kind: "certificate" | "statement") => { setError(""); setMessage(""); setIssuing({ r, kind }); };
  const issueWith = async (templateId: string, units: string[]) => {
    if (!issuing) return;
    const { r, kind } = issuing;
    const warn = await issueOne(r, kind, templateId, units);
    setIssuing(null);
    setMessage(warn || `${kind === "certificate" ? "Certificate" : "Statement of attainment"} issued for ${r.studentName}; its official PDF is stored.`);
    void load();
  };
  const course = courses.find((x) => x.id === courseId);
  const [bulkTemplate, setBulkTemplate] = useState("");
  // CERT-DESIGN-PREVIEW (owner 2026-12-22: "Still don't see design preview on admin side"): Preview designs shows every certificate design on
  // this course's units with a made-up student, before anyone is ready to be issued.
  const [designPreview, setDesignPreview] = useState(false);
  const sampleUnits = (rows ?? []).reduce<Row["units"]>((best, r) => (r.units.length > best.length ? r.units : best), []);
  // CERT-BULK (owner 2026-12-22): issue the certificate for every student who is ready (every unit achieved, nothing owed, not withdrawn,
  // no certificate yet), one after another; each still passes every database check and a refusal is listed without stopping the others.
  // rule-policy: technical cert-bulk 2026-12-22 owner (CERT-BULK): part of the rule recorded in fixedRules.ts; no configurable value.
  const owedOf = (r: Row) => (dues[r.enrolmentId]?.totalCents ?? 0) > 0;
  // rule-policy: technical cert-bulk 2026-12-22 owner (CERT-BULK): who is ready for a certificate, as the single Issue button; no configurable value.
  const ready = (rows ?? []).filter((r) => r.units.length > 0 && r.units.every((u) => u.outcome === "C") && !r.completions.some((x) => x.kind === "certificate") && r.enrolmentStatus !== "withdrawn" && !owedOf(r) && !usiMissing.includes(r.enrolmentId));
  const issueAll = async () => {
    if (!ready.length || !window.confirm(`Issue the certificate and record of results for ${ready.length} student${ready.length === 1 ? "" : "s"}?`)) return;
    setBusy("bulk"); setError(""); setMessage("");
    const problems: string[] = []; let done = 0;
    for (const r of ready) {
      try { const warn = await issueOne(r, "certificate", bulkTemplate || undefined); done++; if (warn) problems.push(warn); } catch (e) { problems.push(e instanceof Error ? e.message : r.studentName); }
    }
    setBusy(""); setMessage(`${done} of ${ready.length} certificates issued.`); if (problems.length) setError(problems.join("\n"));
    void load();
  };
  const revoke = async (r: Row, c: Completion) => {
    const reason = window.prompt(`Why revoke ${c.certificateNo} for ${r.studentName}?`);
    if (!reason) return;
    setBusy(c.id); setError(""); setMessage("");
    const { error: e } = await supabase.rpc("course_completion_revoke", { p_id: c.id, p_reason: reason });
    setBusy("");
    if (e) setError(e.message); else { setMessage(`${c.certificateNo} revoked.`); void load(); }
  };

  return (
    <div className="mx-auto max-w-[1300px] space-y-5 pb-12">
      <header>
        <h1 className="font-heading text-2xl font-bold text-foreground-950">Issue certificates</h1>
        <p className="text-sm text-foreground-500">When every unit is achieved (Competent, RPL granted or credit transfer), issue the certificate and record of results. A statement of attainment lists the achieved units you choose. RTO Managers issue and revoke.</p>
      </header>
      <UnfinishedSetup courses={unfinished} />
      <div className="flex flex-wrap items-center gap-2 rounded-xl border border-background-200 bg-background-50 px-3 py-2 text-sm">
        <i className="ri-award-line text-primary-600" aria-hidden="true" />
        <span className="text-foreground-700">Certificate designs: see how certificates for this course will look.</span>
        <button type="button" data-testid="completion-preview-designs" className="rounded-md border border-primary-600 px-3 py-1 text-xs font-semibold text-primary-700 hover:bg-primary-50 disabled:opacity-50" disabled={!courseId} onClick={() => setDesignPreview(true)}>Preview designs</button>
        <Link to="/admin/staff/templates?module=certificates" className="text-xs font-semibold text-primary-700 hover:underline">Edit designs in Templates</Link>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="text-xs font-semibold text-foreground-500">Course<SearchableSelect className={select + " mt-1"} value={courseId} onChange={(e) => setCourseId(e.target.value)}>{courses.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}</SearchableSelect></label>
      </div>
      {noSigner ? <section data-testid="completion-signer-setup" className="rounded-xl border border-amber-300 bg-amber-50 p-4">
        <p className="text-sm font-semibold text-amber-900">Step 1: name who signs SLIT's certificates</p>
        <p className="mt-0.5 text-xs text-amber-900">Every certificate carries the authorised signatory's name and title. Set it once here; you can change it, or add a signature image, any time in Templates › Certificates.</p>
        {signTemplate ? <div className="mt-2 flex flex-wrap gap-2">
          {/* // rule-policy: technical cert-signer 2026-12-22 owner (CERT-SIGNER): part of the rule recorded in fixedRules.ts; no configurable value. */}
          <input aria-label="Signatory name" className="rounded-md border border-amber-300 bg-white px-2 py-1.5 text-sm" maxLength={80} placeholder="Full name, e.g. Hardik Amin" value={signName} onChange={(e) => setSignName(e.target.value)} />
          {/* // rule-policy: technical cert-signer 2026-12-22 owner (CERT-SIGNER): part of the rule recorded in fixedRules.ts; no configurable value. */}
          <input aria-label="Signatory title" className="rounded-md border border-amber-300 bg-white px-2 py-1.5 text-sm" maxLength={80} placeholder="Title, e.g. CEO" value={signTitle} onChange={(e) => setSignTitle(e.target.value)} />
          <button type="button" className="rounded-md bg-primary-600 px-3 py-1.5 text-sm font-semibold text-white disabled:opacity-50" disabled={!!busy || !signName.trim()} onClick={() => void saveSigner()}>{busy === "signer" ? "Saving…" : "Save signatory"}</button>
        </div> : <p className="mt-2 text-xs text-amber-900">Only an Admin or an RTO Manager can set it.</p>}
      </section> : null}
      {courseId && rows?.length ? <div className="flex flex-wrap items-center gap-3">
        <label className="flex items-center gap-2 text-sm text-foreground-700">Design
          <select data-testid="completion-bulk-design" className="rounded-md border border-background-300 bg-background-50 px-2 py-1.5 text-sm" value={bulkTemplate || signTemplate?.id || ""} onChange={(e) => setBulkTemplate(e.target.value)}>
            {/* // rule-policy: technical cert-choose 2026-12-22 owner (CERT-CHOOSE): part of the rule recorded in fixedRules.ts; no configurable value. */}
            {allTemplates.map((t) => <option key={t.id} value={t.id}>{t.name}{t.is_default ? " (default)" : ""}</option>)}</select></label>
        <button type="button" data-testid="completion-issue-all" className="rounded-lg bg-primary-600 px-3 py-2 text-sm font-semibold text-white hover:bg-primary-700 disabled:opacity-50" disabled={!!busy || noSigner || !ready.length} onClick={() => void issueAll()}>
          {busy === "bulk" ? "Issuing…" : `Issue certificates for everyone ready (${ready.length})`}</button>
        <span className="text-xs text-foreground-500">Ready = every unit achieved, USI verified, nothing owed, not withdrawn, no certificate yet.</span>
      </div> : null}
      {error ? <p role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700 whitespace-pre-line">{error}</p> : null}
      {message ? <p role="status" className="rounded-lg border border-green-200 bg-green-50 px-3 py-2 text-sm text-green-800">{message}</p> : null}
      <section className="rounded-2xl border border-background-200 bg-background-50 p-4 shadow-sm">
        {/* // rule-policy: technical continuous-enrolment-6-3 2026-11-29 owner (CONTINUOUS-ENROLMENT 6.3): the completion list is per course enrolment; fixed, no configurable value. */}
        {!courseId ? <p className="py-8 text-center text-sm text-foreground-500">Choose a course.</p> : rows === null ? (error ? null : <LoadingState variant="table" rows={6} columns={5} label="Loading completions" />)
          : !rows.length ? <p className="py-8 text-center text-sm text-foreground-500">No students enrolled in this course.</p> : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead><tr className="border-b border-background-200 text-xs font-semibold uppercase tracking-wide text-foreground-500">
                  <th className="px-3 py-2">Student</th><th className="px-3 py-2">Units competent</th><th className="px-3 py-2">Documents</th><th className="px-3 py-2">Issue</th>
                </tr></thead>
                <tbody>{rows.map((r) => {
                  const c = r.units.filter((u) => u.outcome === "C").length;
                  const all = r.units.length > 0 && c === r.units.length;
                  const has = (k: string) => r.completions.some((x) => x.kind === k);
                  return (
                    <tr key={r.enrolmentId} className="border-b border-background-100 align-top">
                      <td className="px-3 py-2"><Link to={`/admin/students/${r.studentId}`} className="font-semibold text-primary-700 hover:underline">{r.studentName}</Link>
                        {/* // rule-policy: technical continuous-enrolment-6-3 2026-11-29 owner (CONTINUOUS-ENROLMENT 6.3): a certificate needs every unit achieved; fixed, no configurable value. */}
                        <span className="block text-xs text-foreground-500"><span className="capitalize">{r.enrolmentStatus}</span>{r.enrolmentType ? ` · ${r.enrolmentType}` : ""}{r.enrolledOn ? ` · from ${new Date(`${r.enrolledOn}T00:00:00`).toLocaleDateString("en-AU", { dateStyle: "medium" })}` : ""}</span></td>
                      <td className="px-3 py-2">
                        <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${all ? "bg-green-100 text-green-800" : "bg-background-200 text-foreground-700"}`}>{c} of {r.units.length}</span>
                        <details className="mt-1 text-xs text-foreground-600"><summary className="cursor-pointer">Units</summary>
                          <ul className="mt-1 space-y-0.5">{r.units.map((u) => <li key={u.code + u.name}>{u.code} {u.name}: <strong className={u.outcome === "C" ? "text-green-700" : u.outcome === "NYC" ? "text-red-700" : "text-foreground-500"}>{u.outcome === "C" ? (u.how ?? "Competent") : u.outcome === "NYC" ? "Not yet competent" : "No result"}</strong></li>)}</ul>
                        </details>
                      </td>
                      <td className="px-3 py-2">{r.completions.length ? r.completions.map((x) => (
                        <div key={x.id} className="mb-1 flex flex-wrap items-center gap-2">
                          <Link to={`/certificate/${x.id}`} target="_blank" className="font-semibold text-primary-700 hover:underline">{x.kind === "certificate" ? "Certificate" : "Statement"} {x.certificateNo}</Link>
                          {x.kind === "statement" ? <span className="text-xs text-foreground-500" title={x.units.map((u) => u.code).join(", ")}>{unitsOnIt(x)}</span> : null}
                          <button type="button" className={btn} disabled={!!busy} onClick={() => void revoke(r, x)}>Revoke</button>
                        </div>)) : <span className="text-xs text-foreground-500">None</span>}</td>
                      <td className="px-3 py-2">{(() => {
                        // rule-policy: technical cert-dues CERT-DUES (client 2026-12-14): nothing may be owed when an award is issued; no configurable value.
                        const owed = (dues[r.enrolmentId]?.totalCents ?? 0) > 0 ? dues[r.enrolmentId] : null;
                        const owedWhy = owed ? `Fees owed: ${aud(owed.totalCents)}. Clear them in Fees & payments first.` : "";
                        // rule-policy: regulatory usi-before-certificate 2026-12-22 owner (CERT-ISSUE-USI): as the database checks (Student Identifiers Act 2014 s53, https://www.legislation.gov.au/C2014A00036); no configurable value.
                        const noUsi = usiMissing.includes(r.enrolmentId), usiWhy = noUsi ? "The student's USI is not verified." : "";
                        return <><div className="flex flex-wrap gap-2">
                        {/* // rule-policy: technical continuous-enrolment-6-3 2026-11-29 owner (CONTINUOUS-ENROLMENT 6.3): a certificate needs every unit achieved; fixed, no configurable value. */}
                        <button type="button" className={btn} disabled={!!busy || noSigner || !all || has("certificate") || r.enrolmentStatus === "withdrawn" || !!owed || noUsi} title={!all ? "Every unit must be achieved" : owedWhy || usiWhy} onClick={() => void issue(r, "certificate")}>{busy === r.enrolmentId + "certificate" ? "Issuing…" : "Issue certificate"}</button>
                        <button type="button" className={btn} disabled={!!busy || noSigner || c === 0 || r.enrolmentStatus === "withdrawn" || !!owed || noUsi} title={owedWhy || usiWhy} onClick={() => void issue(r, "statement")}>{busy === r.enrolmentId + "statement" ? "Issuing…" : "Statement of attainment"}</button>
                      </div>
                      {owed ? <div className="mt-1 max-w-xs text-xs text-amber-800" data-testid="completion-dues">
                        <p className="font-semibold">Fees owed {aud(owed.totalCents)}: no certificate or statement until they are cleared.</p>
                        <ul className="list-disc pl-4">{owed.items.slice(0, 5).map((x, k) => <li key={k}>{x.label} {aud(x.amountCents)}{x.dueDate ? ` due ${new Date(`${x.dueDate}T00:00:00`).toLocaleDateString("en-AU")}` : ""}</li>)}
                          {owed.items.length > 5 ? <li>and {owed.items.length - 5} more</li> : null}</ul>
                        <Link to={`/admin/students/${r.studentId}?tab=payments`} className="font-semibold text-primary-700 hover:underline">Open Fees &amp; payments</Link>
                      </div> : null}
                      {/* // rule-policy: regulatory usi-before-certificate 2026-12-22 owner (CERT-ISSUE-USI): part of the rule recorded in fixedRules.ts (Student Identifiers Act 2014 s53, https://www.legislation.gov.au/C2014A00036); no configurable value. */}
                      {noUsi && c > 0 && r.enrolmentStatus !== "withdrawn" ? <p className="mt-1 max-w-xs text-xs text-amber-800" data-testid="completion-usi"><span className="font-semibold">USI not verified: no certificate or statement until it is.</span>{" "}
                        <Link to={`/admin/students/${r.studentId}`} className="font-semibold text-primary-700 hover:underline">Open the student</Link></p> : null}</>;
                      })()}</td>
                    </tr>
                  );
                })}</tbody>
              </table>
            </div>
          )}
      </section>
      {designPreview ? <IssueCertificateDrawer sample onClose={() => setDesignPreview(false)} title={`Certificate designs · ${course?.code ?? ""}`} issueLabel=""
        subject={{ studentName: "ZZ Sample Student", courseCode: course?.code ?? "", courseName: course?.name ?? "", kind: "certificate",
          units: sampleUnits.length ? sampleUnits.map((u) => ({ code: u.code, name: u.name, outcome: "C", date: u.date })) : [{ code: "UNIT001", name: "Sample unit of competency", outcome: "C", date: null }] }} /> : null}
      {issuing ? <IssueCertificateDrawer listedOn={listedOn(issuing.r.completions)} onClose={() => setIssuing(null)} onIssue={issueWith}
        title={`${issuing.kind === "certificate" ? "Issue certificate" : "Issue statement of attainment"} · ${issuing.r.studentName}`}
        issueLabel={issuing.kind === "certificate" ? "Issue certificate" : "Issue statement"}
        subject={{ studentName: issuing.r.studentName, courseCode: course?.code ?? "", courseName: course?.name ?? "", kind: issuing.kind,
          units: issuing.r.units.filter((u) => issuing.kind === "certificate" || u.outcome === "C").map((u) => ({ code: u.code, name: u.name, outcome: u.outcome, date: u.date })) }} /> : null}
    </div>
  );
}
