import { brandText } from "@/lib/brandText";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import LoadingState from "@/components/ui/LoadingState";
import Drawer from "@/components/ui/Drawer";
import Toast from "@/components/shared/application-form/Toast";
import { useToast } from "@/components/shared/application-form/useToast";
import CheckPdf from "@/components/certificates/CheckPdf";
import ShareStatePill from "@/components/certificates/ShareStatePill";
import CertificateDocumentDrawer, { TextMenu } from "@/components/certificates/CertificateDocument";
import { useDataChanged } from "@/lib/liveData";
import { supabase } from "@/pages/admin/lib/supabase";
import { storeOfficialCopy } from "@/lib/certificateIssue";
import { listedOn } from "@/lib/certificateShareCore";
import { emailNote, kindName, shareDay, staffShares, stopShare, type CertificateShare } from "@/lib/certificateShare";
import { readyList, type Dues, type ReadyRow } from "@/lib/certificateStaff";
import IssueCertificateDrawer from "@/pages/admin/components/IssueCertificateDrawer";
import CertificateTemplatesCard from "@/pages/admin/components/CertificateTemplatesCard";
import { draftOfCertificate, listCertificateTemplates, saveCertificateTemplate, type CertificateTemplate } from "@/lib/certificateTemplates";
import type { Completion } from "@/pages/CertificatePage";

/**
 * CERT-ONE-SCREEN (owner 2026-12-23: "unwanted drop down and extra screens are there need to fix it"): LMS › Certificates is ONE screen with
 * three tabs kept in the address (Ready to issue | Issued | Shared links), one search box and a More menu (Check a certificate, Certificate
 * designs), each opening in a drawer. Issuing, dues, USI, signing, revoke and permission rules are unchanged: the database checks every one.
 */
type Tab = "ready" | "issued" | "links";
type Issued = Omit<Completion, "units"> & { unitCount: number; copies: number; activeShares: number; isTest?: boolean };
const aud = (cents: number) => (cents / 100).toLocaleString("en-AU", { style: "currency", currency: "AUD" });
const primary = "rounded-md bg-primary-600 px-3 py-1.5 text-sm font-semibold text-white hover:bg-primary-700 disabled:opacity-50";
const th = "px-3 py-2";
const empty = "rounded-xl border border-dashed border-background-300 bg-white px-4 py-8 text-center text-sm text-foreground-500";
const has = (q: string, ...texts: (string | null | undefined)[]) => { const w = q.trim().toLowerCase(); return !w || texts.some((t) => t?.toLowerCase().includes(w)); };
const achieved = (r: ReadyRow) => r.units.filter((u) => u.outcome === "C").length;
const allDone = (r: ReadyRow) => r.units.length > 0 && achieved(r) === r.units.length;

function Chips<T extends string>({ value, onChange, options }: { value: T; onChange: (v: T) => void; options: [T, string][] }) {
  return <div className="flex flex-wrap gap-2" role="group">{options.map(([v, l]) => <button key={v} type="button" aria-pressed={value === v} onClick={() => onChange(v)}
    className={"rounded-full border px-3 py-1 text-xs font-semibold " + (value === v ? "border-primary-600 bg-primary-50 text-primary-800" : "border-background-300 bg-white text-foreground-700")}>{l}</button>)}</div>;
}

export default function LmsCompletionPage() {
  const [params, setParams] = useSearchParams();
  const tab = (["ready", "issued", "links"].includes(params.get("tab") ?? "") ? params.get("tab") : "ready") as Tab;
  const openId = params.get("open") ?? "";
  const extra = params.get("show") ?? "";
  const setParam = (changes: Record<string, string | null>) => setParams((p) => { const n = new URLSearchParams(p); for (const [k, v] of Object.entries(changes)) { if (v) n.set(k, v); else n.delete(k); } return n; }, { replace: true });
  const [q, setQ] = useState("");
  const [error, setError] = useState("");
  const { message, show: say, dismiss } = useToast();

  // ---------------------------------------------------------------- data
  const [ready, setReady] = useState<{ rows: ReadyRow[]; dues: Record<string, Dues>; usiMissing: string[]; duesKnown: boolean } | null>(null);
  const [issued, setIssued] = useState<Issued[] | null>(null);
  const [shares, setShares] = useState<{ canStop: boolean; shares: CertificateShare[] } | null>(null);
  const load = useCallback(async () => {
    const [r, i, s] = await Promise.allSettled([readyList(), supabase.rpc("certificate_issued_list"), staffShares()]);
    // rule-policy: technical cert-one-screen 2026-12-23 owner (CERT-ONE-SCREEN): certificate screens, steps and display; no configurable value.
    if (r.status === "fulfilled") setReady(r.value); else setError(r.reason instanceof Error ? r.reason.message : "The list could not be loaded.");
    // rule-policy: technical cert-one-screen 2026-12-23 owner (CERT-ONE-SCREEN): certificate screens, steps and display; no configurable value.
    if (i.status === "fulfilled" && !i.value.error) setIssued((i.value.data ?? []) as Issued[]);
    // rule-policy: technical cert-one-screen 2026-12-23 owner (CERT-ONE-SCREEN): certificate screens, steps and display; no configurable value.
    if (s.status === "fulfilled") setShares(s.value);
  }, []);
  useEffect(() => { void load(); }, [load]);
  useDataChanged(load);

  // CERT-SIGNER (owner 2026-12-22): before the first certificate SLIT names who signs, once; the setup shows only while no signatory is saved.
  const [signTemplate, setSignTemplate] = useState<CertificateTemplate | null | undefined>(undefined);
  const [signName, setSignName] = useState("");
  const [signTitle, setSignTitle] = useState("");
  const [busy, setBusy] = useState("");
  const loadSigner = useCallback(async () => {
    // rule-policy: technical cert-one-screen 2026-12-23 owner (CERT-ONE-SCREEN): certificate screens, steps and display; no configurable value.
    try { const l = await listCertificateTemplates(); setSignTemplate(l.find((t) => t.is_default) ?? l[0] ?? null); } catch { setSignTemplate(null); }
  }, []);
  useEffect(() => { void loadSigner(); }, [loadSigner]);
  useDataChanged(loadSigner);
  // rule-policy: technical cert-signer 2026-12-22 owner (CERT-SIGNER): no certificate is issued until a signatory is named; no configurable value.
  const noSigner = signTemplate !== undefined && !signTemplate?.signer_name;
  const saveSigner = async () => {
    if (!signTemplate || !signName.trim()) return;
    setBusy("signer");
    try { await saveCertificateTemplate(signTemplate.id, { ...draftOfCertificate(signTemplate), signer_name: signName.trim(), signer_title: signTitle.trim() || null }); say(brandText(`${signName.trim()} will sign SLIT's certificates.`)); await loadSigner(); }
    catch (e) { setError(e instanceof Error ? e.message : "The signatory could not be saved."); } finally { setBusy(""); }
  };

  // ---------------------------------------------------------------- ready to issue
  // rule-policy: technical cert-bulk 2026-12-22 owner (CERT-BULK): who is ready for a certificate: every unit achieved, nothing owed, USI verified, not withdrawn, no certificate yet; no configurable value.
  const blockOf = useCallback((r: ReadyRow): { why: string; fix: string; link: string } | null => {
    if (!ready) return null;
    const owed = ready.dues[r.enrolmentId];
    // rule-policy: technical cert-dues CERT-DUES (client 2026-12-14): nothing may be owed when an award is issued; no configurable value.
    if ((owed?.totalCents ?? 0) > 0) return { why: `Fees owed: ${aud(owed.totalCents)}`, fix: "Open Fees & payments", link: `/admin/students/${r.studentId}?tab=payments` };
    // rule-policy: regulatory usi-before-certificate 2026-12-22 owner (CERT-ISSUE-USI): as the database checks (Student Identifiers Act 2014 s53, https://www.legislation.gov.au/C2014A00036); no configurable value.
    if (ready.usiMissing.includes(r.enrolmentId)) return { why: "USI not verified", fix: "Open the student", link: `/admin/students/${r.studentId}` };
    return null;
  }, [ready]);
  const complete = useMemo(() => (ready?.rows ?? []).filter(allDone), [ready]);
  const readyRows = complete.filter((r) => !blockOf(r));
  const waiting = complete.filter((r) => !!blockOf(r));
  const partial = (ready?.rows ?? []).filter((r) => !allDone(r));
  const shownReady = readyRows.filter((r) => has(q, r.studentName, r.courseCode, r.courseName));
  const shownWaiting = waiting.filter((r) => has(q, r.studentName, r.courseCode, r.courseName));
  const shownPartial = q.trim() ? partial.filter((r) => has(q, r.studentName, r.courseCode, r.courseName)) : [];

  const issueOne = async (r: ReadyRow, kind: "certificate" | "statement", templateId?: string, units?: string[]): Promise<string> => {
    // rule-policy: technical cert-bulk 2026-12-22 owner (CERT-BULK): part of the rule recorded in fixedRules.ts; no configurable value.
    const { data, error: e } = await supabase.rpc("course_completion_issue", { p_enrolment: r.enrolmentId, p_kind: kind, ...(kind === "statement" && units ? { p_units: units } : {}) });
    if (e) throw new Error(`${r.studentName}: ${e.message}`);
    const doc = data as Completion;
    try { await storeOfficialCopy(doc, undefined, templateId); } catch (x) {
      return `${doc.certificateNo} issued for ${r.studentName}, but its official PDF was not stored (${x instanceof Error ? x.message : "unknown"}): open it in Issued and choose More › New official copy.`;
    }
    return "";
  };
  const [issuing, setIssuing] = useState<{ r: ReadyRow; kind: "certificate" | "statement" } | null>(null);
  const issueWith = async (templateId: string, units: string[]) => {
    if (!issuing) return;
    const { r, kind } = issuing;
    const warn = await issueOne(r, kind, templateId, units);
    setIssuing(null);
    if (warn) setError(warn); else say(`${kind === "certificate" ? "Certificate" : "Statement of attainment"} issued for ${r.studentName}.`);
    void load();
  };
  const [bulk, setBulk] = useState(false);
  const issueAll = async () => {
    setBusy("bulk"); setError("");
    const list = readyRows; const problems: string[] = []; let done = 0;
    for (const r of list) {
      try { const warn = await issueOne(r, "certificate"); done++; if (warn) problems.push(warn); } catch (e) { problems.push(e instanceof Error ? e.message : r.studentName); }
    }
    setBusy(""); setBulk(false); say(`${done} of ${list.length} certificates issued.`); if (problems.length) setError(problems.join("\n"));
    void load();
  };

  // ---------------------------------------------------------------- issued, shared links
  const [show, setShow] = useState<"all" | "valid" | "revoked" | "nocopy">("all");
  // rule-policy: technical cert-one-screen 2026-12-23 owner (CERT-ONE-SCREEN): the Issued chips; no configurable value.
  const issuedRows = (issued ?? []).filter((r) => has(q, r.studentName, r.certificateNo, r.courseCode, r.courseName)
    && (show === "all" || (show === "revoked" ? !!r.revokedAt : show === "nocopy" ? !r.revokedAt && !r.copies : !r.revokedAt && r.copies > 0)));
  const openDoc = (issued ?? []).find((r) => r.id === openId);
  const [linkShow, setLinkShow] = useState<"active" | "ended" | "all">("active");
  const shareRows = (shares?.shares ?? []).filter((s) => (linkShow === "all" || (linkShow === "active" ? s.state === "active" : s.state !== "active"))
    && has(q, s.studentName, s.recipientName, s.recipientEmail, ...s.documents.map((d) => `${d.certificateNo} ${d.courseCode} ${d.courseName}`)));
  const [stopping, setStopping] = useState<CertificateShare | null>(null);
  const stop = async () => {
    if (!stopping) return;
    setBusy(stopping.id);
    try { await stopShare(stopping.id); setStopping(null); await load(); say("Link stopped"); } catch (e) { say(e instanceof Error ? e.message : "The link could not be stopped."); } finally { setBusy(""); }
  };

  const counts: Record<Tab, number | null> = { ready: ready ? readyRows.length : null, issued: issued ? issued.length : null, links: shares ? shares.shares.filter((s) => s.state === "active").length : null };
  const tabs: [Tab, string][] = [["ready", "Ready to issue"], ["issued", "Issued"], ["links", "Shared links"]];

  return <div className="mx-auto max-w-[1300px] space-y-4 pb-12" data-testid="certificates-screen">
    <header className="flex flex-wrap items-start justify-between gap-3">
      <div className="min-w-0"><h1 className="font-heading text-2xl font-bold text-foreground-950">Certificates</h1>
        <p className="text-sm text-foreground-500">Issue, find and check Certificates and Statements of Attainment.</p></div>
      <TextMenu testId="certificates-more" items={[
        { label: "Check a certificate", testId: "menu-check", onClick: () => setParam({ show: "check" }) },
        { label: "Certificate designs", testId: "menu-designs", onClick: () => setParam({ show: "designs" }) },
      ]} />
    </header>
    <input type="search" aria-label="Search" data-testid="certificates-search" placeholder="Search a name, certificate number or course" value={q} onChange={(e) => setQ(e.target.value)}
      className="w-full rounded-lg border border-background-300 bg-white px-3 py-2 text-sm" />
    <nav className="flex overflow-x-auto border-b border-background-200 sm:gap-1" role="tablist">{tabs.map(([t, l]) => <button key={t} type="button" role="tab" aria-selected={tab === t} data-testid={`tab-${t}`}
      onClick={() => setParam({ tab: t === "ready" ? null : t, open: null })}
      className={"shrink-0 whitespace-nowrap border-b-2 px-2 py-2 text-sm font-semibold sm:px-3 " + (tab === t ? "border-primary-600 text-primary-800" : "border-transparent text-foreground-600 hover:text-foreground-900")}>
      {l}{counts[t] !== null ? <span className="ml-1.5 rounded-full bg-background-200 px-1.5 text-xs">{counts[t]}</span> : null}</button>)}</nav>

    {noSigner ? <section data-testid="completion-signer-setup" className="rounded-xl border border-amber-300 bg-amber-50 p-4">
      <p className="text-sm font-semibold text-amber-900">{brandText("Name who signs SLIT's certificates (once)")}</p>
      {signTemplate ? <div className="mt-2 flex flex-wrap gap-2">
        {/* // rule-policy: technical cert-signer 2026-12-22 owner (CERT-SIGNER): part of the rule recorded in fixedRules.ts; no configurable value. */}
        <input aria-label="Signatory name" className="rounded-md border border-amber-300 bg-white px-2 py-1.5 text-sm" maxLength={80} placeholder="Full name" value={signName} onChange={(e) => setSignName(e.target.value)} />
        {/* // rule-policy: technical cert-signer 2026-12-22 owner (CERT-SIGNER): part of the rule recorded in fixedRules.ts; no configurable value. */}
        <input aria-label="Signatory title" className="rounded-md border border-amber-300 bg-white px-2 py-1.5 text-sm" maxLength={80} placeholder="Title, e.g. CEO" value={signTitle} onChange={(e) => setSignTitle(e.target.value)} />
        <button type="button" className={primary} disabled={!!busy || !signName.trim()} onClick={() => void saveSigner()}>{busy === "signer" ? "Saving…" : "Save signatory"}</button>
      </div> : <p className="mt-1 text-xs text-amber-900">Only an Admin or an RTO Manager can set it.</p>}
    </section> : null}
    {error ? <p role="alert" className="whitespace-pre-line rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p> : null}

    {tab === "ready" ? <section className="space-y-3" data-testid="ready-tab">
      {ready === null ? <LoadingState variant="table" rows={5} columns={4} label="Loading students" /> : <>
        {readyRows.length ? <div className="flex justify-end"><button type="button" data-testid="completion-issue-all" className={primary} disabled={!!busy || noSigner} onClick={() => setBulk(true)}>Issue all ready ({readyRows.length})</button></div> : null}
        {!shownReady.length ? <p className={empty}>{readyRows.length ? "Nobody ready matches your search." : "Nobody is ready for a certificate yet."}</p>
          : <div className="overflow-x-auto rounded-xl border border-background-200 bg-white"><table className="phone-cards phone-cards-nonum w-full text-left text-sm">
            <thead><tr className="border-b border-background-200 text-xs font-semibold uppercase tracking-wide text-foreground-500"><th className={th}>Student</th><th className={th}>Course</th><th className={th}>Units done</th><th className={th}><span className="sr-only">Issue</span></th></tr></thead>
            {/* // rule-policy: technical cert-one-screen 2026-12-23 owner (CERT-ONE-SCREEN): certificate screens, steps and display; no configurable value. */}
            <tbody>{shownReady.map((r) => <tr key={r.enrolmentId} data-testid="ready-row" className="border-b border-background-100 last:border-0">
              <td className={th} data-label="Student"><Link to={`/admin/students/${r.studentId}?tab=certificate`} className="font-semibold text-primary-700 hover:underline">{r.studentName}</Link></td>
              <td className={th} data-label="Course">{r.courseCode} <span className="text-foreground-500">{r.courseName}</span></td>
              <td className={th} data-label="Units done">{achieved(r)} of {r.units.length}</td>
              <td className={th}><button type="button" data-testid="issue-certificate" className={primary + " w-full sm:w-auto"} disabled={!!busy || noSigner} onClick={() => { setError(""); setIssuing({ r, kind: "certificate" }); }}>Issue certificate</button></td>
            </tr>)}</tbody></table></div>}
        {shownWaiting.length ? <details className="rounded-xl border border-background-200 bg-white" data-testid="waiting">
          <summary className="cursor-pointer px-4 py-3 text-sm font-semibold text-foreground-800">Waiting on something ({shownWaiting.length})</summary>
          {/* // rule-policy: technical cert-one-screen 2026-12-23 owner (CERT-ONE-SCREEN): certificate screens, steps and display; no configurable value. */}
          <ul className="divide-y divide-background-100 border-t border-background-200">{shownWaiting.map((r) => { const b = blockOf(r)!; return <li key={r.enrolmentId} className="flex flex-wrap items-center justify-between gap-2 px-4 py-2 text-sm">
            <span><span className="font-semibold text-foreground-900">{r.studentName}</span> <span className="text-foreground-500">{r.courseCode}</span> · <span className="text-amber-800">{b.why}</span></span>
            <Link to={b.link} className="text-sm font-semibold text-primary-700 hover:underline">{b.fix}</Link></li>; })}</ul>
        </details> : null}
        {shownPartial.length ? <div className="rounded-xl border border-background-200 bg-white" data-testid="partial">
          <p className="border-b border-background-200 px-4 py-2 text-xs font-semibold uppercase tracking-wide text-foreground-500">Some units achieved</p>
          {/* // rule-policy: technical cert-one-screen 2026-12-23 owner (CERT-ONE-SCREEN): certificate screens, steps and display; no configurable value. */}
          <ul className="divide-y divide-background-100">{shownPartial.map((r) => { const b = blockOf(r); return <li key={r.enrolmentId} className="flex flex-wrap items-center justify-between gap-2 px-4 py-2 text-sm">
            <span><span className="font-semibold text-foreground-900">{r.studentName}</span> <span className="text-foreground-500">{r.courseCode} · {achieved(r)} of {r.units.length} units</span>{b ? <span className="text-amber-800"> · {b.why}</span> : null}</span>
            {/* // rule-policy: technical statement-units 2026-12-22 owner (STATEMENT-UNITS): a statement lists achieved units only, as the database checks; no configurable value. */}
            <TextMenu items={[{ label: "Statement of attainment", testId: "menu-statement", disabled: !!b || noSigner, hint: b ? `${b.why}: ${b.fix}.` : undefined, onClick: () => { setError(""); setIssuing({ r, kind: "statement" }); } }]} />
          </li>; })}</ul></div> : null}
      </>}
    </section> : null}

    {tab === "issued" ? <section className="space-y-3" data-testid="issued-tab">
      <Chips<"all" | "valid" | "revoked" | "nocopy"> value={show} onChange={setShow} options={[["all", "All"], ["valid", "Valid"], ["revoked", "Revoked"], ["nocopy", "PDF missing"]]} />
      {issued === null ? <LoadingState variant="table" rows={6} columns={4} label="Loading certificates" /> : !issuedRows.length ? <p className={empty}>{issued.length ? "Nothing matches." : "No certificates issued yet."}</p>
        : <div className="overflow-x-auto rounded-xl border border-background-200 bg-white"><table className="phone-cards phone-cards-nonum w-full text-left text-sm">
          {/* // rule-policy: technical cert-one-screen 2026-12-23 owner (CERT-ONE-SCREEN): certificate screens, steps and display; no configurable value. */}
          <thead><tr className="border-b border-background-200 text-xs font-semibold uppercase tracking-wide text-foreground-500"><th className={th}>Student</th><th className={th}>Document</th><th className={th}>Issued</th><th className={th}>Status</th></tr></thead>
          <tbody>{issuedRows.map((r) => <tr key={r.id} data-testid="issued-row" className="cursor-pointer border-b border-background-100 last:border-0 hover:bg-background-50" onClick={() => setParam({ open: r.id })}>
            <td className={th} data-label="Student"><button type="button" className="text-left font-semibold text-primary-700 hover:underline">{r.studentName}</button></td>
            <td className={th} data-label="Document">{kindName(r.kind)}: {r.courseCode}<span className="block text-xs text-foreground-500">No. {r.certificateNo}{r.isTest ? " · TEST" : ""}</span></td>
            <td className={th} data-label="Issued">{shareDay(r.issuedAt)}</td>
            {/* // rule-policy: technical cert-one-screen 2026-12-23 owner (CERT-ONE-SCREEN): certificate screens, steps and display; no configurable value. */}
            <td className={th} data-label="Status">{r.revokedAt ? <span className="font-semibold text-red-700">Revoked</span> : r.copies ? <span className="text-emerald-700">Valid</span> : <span className="text-amber-800">PDF missing</span>}</td>
          </tr>)}</tbody></table></div>}
    </section> : null}

    {tab === "links" ? <section className="space-y-3" data-testid="links-tab">
      <Chips<"active" | "ended" | "all"> value={linkShow} onChange={setLinkShow} options={[["active", "Active"], ["ended", "Ended"], ["all", "All"]]} />
      {shares === null ? <LoadingState variant="table" rows={6} columns={4} label="Loading shared links" /> : !shareRows.length ? <p className={empty}>{shares.shares.length ? "No links match." : "No student has shared a certificate yet."}</p>
        : <div className="overflow-x-auto rounded-xl border border-background-200 bg-white"><table className="phone-cards phone-cards-nonum w-full text-left text-sm">
          <thead><tr className="border-b border-background-200 text-xs font-semibold uppercase tracking-wide text-foreground-500"><th className={th}>Student</th><th className={th}>Shared with</th><th className={th}>Link</th><th className={th}><span className="sr-only">Stop</span></th></tr></thead>
          <tbody>{shareRows.map((s) => <tr key={s.id} data-testid="share-row" className="border-b border-background-100 last:border-0">
            <td className={th} data-label="Student"><span className="font-semibold text-foreground-900">{s.studentName ?? "Student"}</span><span className="block text-xs text-foreground-500">{s.documents.map((d) => `${kindName(d.kind)} ${d.courseCode}`).join(", ")}</span></td>
            <td className={th} data-label="Shared with">{s.recipientName || s.recipientEmail || "Link copied by the student"}{emailNote(s) ? <span className="block text-xs text-foreground-500">{emailNote(s)}</span> : null}</td>
            <td className={th} data-label="Link"><ShareStatePill state={s.state} /><span className="block text-xs text-foreground-500">{s.state === "stopped" ? s.stopNote : `${s.state === "expired" ? "Ended" : "Until"} ${shareDay(s.expiresAt)}`} · opened {s.openCount}×</span></td>
            <td className={th}>{s.state === "active" && shares.canStop ? <button type="button" className="w-full rounded-md border border-red-300 bg-white px-3 py-1.5 text-sm font-semibold text-red-700 hover:bg-red-50 disabled:opacity-50 sm:w-auto" disabled={!!busy} onClick={() => setStopping(s)}>Stop</button> : null}</td>
          </tr>)}</tbody></table></div>}
    </section> : null}

    {openDoc ? <CertificateDocumentDrawer id={openDoc.id} title={`${openDoc.studentName} · ${openDoc.certificateNo}`} onClose={() => setParam({ open: null })} /> : null}
    {issuing ? <IssueCertificateDrawer listedOn={listedOn(issuing.r.completions)} onClose={() => setIssuing(null)} onIssue={issueWith}
      title={`${issuing.kind === "certificate" ? "Issue certificate" : "Statement of attainment"} · ${issuing.r.studentName}`}
      issueLabel={issuing.kind === "certificate" ? "Issue certificate" : "Issue statement"}
      subject={{ studentName: issuing.r.studentName, courseCode: issuing.r.courseCode, courseName: issuing.r.courseName, kind: issuing.kind,
        units: issuing.r.units.filter((u) => issuing.kind === "certificate" || u.outcome === "C").map((u) => ({ code: u.code, name: u.name, outcome: u.outcome, date: u.date })) }} /> : null}
    {bulk ? <Drawer title={`Issue ${readyRows.length} certificate${readyRows.length === 1 ? "" : "s"}`} onClose={() => { if (!busy) setBulk(false); }} width="narrow" testId="issue-all-drawer"
      actions={<button type="button" data-testid="issue-all-confirm" className={primary} disabled={!!busy} onClick={() => void issueAll()}>{busy === "bulk" ? "Issuing…" : "Issue all"}</button>}>
      {/* // rule-policy: technical cert-one-screen 2026-12-23 owner (CERT-ONE-SCREEN): bulk issue lists the ready students; no configurable value. */}
      <div className="space-y-3 py-4 text-sm"><p className="text-foreground-700">Each gets the certificate and record of results in the default design, and its official PDF is stored.</p>
        <ul className="divide-y divide-background-100 rounded-md border border-background-200">{readyRows.map((r) => <li key={r.enrolmentId} className="px-3 py-2"><span className="font-semibold">{r.studentName}</span> <span className="text-foreground-500">{r.courseCode}</span></li>)}</ul></div>
    </Drawer> : null}
    {stopping ? <Drawer title="Stop this link?" onClose={() => setStopping(null)} width="narrow" testId="stop-link-drawer"
      actions={<button type="button" className="rounded-md bg-red-600 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50" disabled={!!busy} onClick={() => void stop()}>Stop link</button>}>
      <p className="py-4 text-sm text-foreground-700">{stopping.studentName ?? "The student"}'s link stops working at once and cannot be turned on again.</p></Drawer> : null}
    {extra === "check" ? <Drawer title="Check a certificate" onClose={() => setParam({ show: null })} width="wide" testId="check-drawer">
      <div className="max-w-2xl space-y-3 py-4"><p className="text-sm text-foreground-600">Only a code or a number? <a href="/verify" target="_blank" rel="noreferrer" className="font-semibold text-primary-700 hover:underline">Open the public check page</a></p><CheckPdf /></div></Drawer> : null}
    {extra === "designs" ? <Drawer title="Certificate designs" onClose={() => setParam({ show: null })} width="full" testId="designs-drawer"><div className="py-4"><CertificateTemplatesCard /></div></Drawer> : null}
    <Toast message={message} onDismiss={dismiss} />
  </div>;
}
