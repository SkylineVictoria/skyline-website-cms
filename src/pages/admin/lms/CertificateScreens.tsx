/** CERT-SHARE (owner 2026-12-22: "create seprate drop-down for certificates"): LMS › Certificates › Issued certificates, Shared links, Check a certificate. */
import { useCallback, useEffect, useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import LoadingState from "@/components/ui/LoadingState";
import Drawer from "@/components/ui/Drawer";
import PdfPages from "@/components/signing/PdfPages";
import CheckPdf from "@/components/certificates/CheckPdf";
import ShareStatePill from "@/components/certificates/ShareStatePill";
import { useDataChanged } from "@/lib/liveData";
import { supabase } from "@/pages/admin/lib/supabase";
import { documentPdfBlob, downloadDocument } from "@/lib/certificateIssue";
import { emailNote, kindName, shareDay, staffShares, stopShare, type CertificateShare } from "@/lib/certificateShare";
import type { Completion } from "@/pages/CertificatePage";

type Issued = Omit<Completion, "units"> & { unitCount: number; copies: number; activeShares: number };
const btn = "rounded-md border border-background-300 bg-white px-2.5 py-1 text-xs font-semibold text-foreground-800 hover:bg-background-100 disabled:opacity-50";
const th = "px-3 py-2";

function Screen({ title, text, error, children, testId }: { title: string; text: string; error?: string; children: ReactNode; testId: string }) {
  return <div className="mx-auto max-w-[1300px] space-y-4 pb-12" data-testid={testId}>
    <header><h1 className="font-heading text-2xl font-bold text-foreground-950">{title}</h1><p className="text-sm text-foreground-500">{text}</p></header>
    {error ? <p role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p> : null}
    {children}
  </div>;
}
function Filter({ q, setQ, value, setValue, options }: { q: string; setQ: (v: string) => void; value: string; setValue: (v: string) => void; options: [string, string][] }) {
  return <div className="flex flex-wrap gap-2">
    <input type="search" aria-label="Search" placeholder="Search a name, number or course" value={q} onChange={(e) => setQ(e.target.value)} className="min-w-0 flex-1 basis-60 rounded-lg border border-background-300 bg-white px-3 py-2 text-sm" />
    <select aria-label="Show" value={value} onChange={(e) => setValue(e.target.value)} className="rounded-lg border border-background-300 bg-white px-3 py-2 text-sm">{options.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
  </div>;
}
const has = (q: string, ...texts: (string | null | undefined)[]) => { const w = q.trim().toLowerCase(); return !w || texts.some((t) => t?.toLowerCase().includes(w)); };
const empty = "rounded-xl border border-dashed border-background-300 bg-white px-4 py-8 text-center text-sm text-foreground-500";

export function IssuedCertificatesPage() {
  const [rows, setRows] = useState<Issued[] | null>(null);
  const [error, setError] = useState("");
  const [q, setQ] = useState("");
  const [show, setShow] = useState("all");
  const [busy, setBusy] = useState("");
  const [open, setOpen] = useState<{ c: Completion; url: string } | null>(null);
  const load = useCallback(async () => {
    const { data, error: e } = await supabase.rpc("certificate_issued_list");
    if (e) setError(e.message); else { setRows((data ?? []) as Issued[]); setError(""); }
  }, []);
  useEffect(() => { void load(); }, [load]);
  useDataChanged(load);
  useEffect(() => () => { if (open) URL.revokeObjectURL(open.url); }, [open]);
  const view = async (id: string) => {
    setBusy(id); setError("");
    try {
      const { data, error: e } = await supabase.rpc("course_completion_get", { p_id: id });
      if (e || !data) throw new Error(e?.message ?? "This certificate could not be found.");
      setOpen({ c: data as Completion, url: URL.createObjectURL(await documentPdfBlob(data as Completion)) });
    } catch (x) { setError(x instanceof Error ? x.message : "The certificate could not be opened."); } finally { setBusy(""); }
  };
  // rule-policy: technical cert-share 2026-12-22 owner (CERT-SHARE): filters of the issued certificates list; no configurable value.
  const list = (rows ?? []).filter((r) => has(q, r.studentName, r.certificateNo, r.courseCode, r.courseName) && (show === "all" || (show === "revoked" ? !!r.revokedAt : show === "nocopy" ? !r.revokedAt && !r.copies : r.kind === show && !r.revokedAt)));
  return <Screen testId="certificates-issued" title="Issued certificates" text="Every certificate and statement of attainment Skyline has issued." error={error}>
    <Filter q={q} setQ={setQ} value={show} setValue={setShow} options={[["all", "All"], ["certificate", "Certificates"], ["statement", "Statements of attainment"], ["nocopy", "Official PDF missing"], ["revoked", "Revoked"]]} />
    {rows === null ? (error ? null : <LoadingState variant="table" rows={6} columns={5} label="Loading certificates" />) : !list.length ? <p className={empty}>{rows.length ? "Nothing matches your search." : <>No certificates issued yet. <Link to="/admin/lms/completion" className="font-semibold text-primary-700 hover:underline">Issue certificates</Link></>}</p>
      : <div className="overflow-x-auto rounded-xl border border-background-200 bg-white"><table className="phone-cards phone-cards-nonum w-full text-left text-sm">
        <thead><tr className="border-b border-background-200 text-xs font-semibold uppercase tracking-wide text-foreground-500"><th className={th}>Student</th><th className={th}>Document</th><th className={th}>Issued</th><th className={th}>Status</th><th className={th}><span className="sr-only">Actions</span></th></tr></thead>
        <tbody>{list.map((r) => <tr key={r.id} data-testid="issued-row" className="border-b border-background-100 last:border-0">
          <td className={th} data-label="Student"><Link to={`/admin/students/${r.studentId}`} className="font-semibold text-primary-700 hover:underline">{r.studentName}</Link></td>
          <td className={th} data-label="Document">{kindName(r.kind)}: {r.courseCode} {r.courseName}<br /><span className="text-xs text-foreground-500">No. {r.certificateNo} · {r.unitCount} unit{r.unitCount === 1 ? "" : "s"}</span></td>
          <td className={th} data-label="Issued">{shareDay(r.issuedAt)}</td>
          <td className={th} data-label="Status">{r.revokedAt ? <span className="font-semibold text-red-700" title={r.revokeReason ?? ""}>Revoked {shareDay(r.revokedAt)}</span> : r.copies ? <span className="text-emerald-700">Valid</span> : <span className="text-amber-800">Official PDF missing</span>}
            {r.activeShares ? <span className="block text-xs text-foreground-500">{r.activeShares} open link{r.activeShares === 1 ? "" : "s"}</span> : null}</td>
          <td className={th}>{!r.revokedAt ? <button type="button" className={btn} disabled={!!busy} onClick={() => void view(r.id)}>{busy === r.id ? "Opening…" : "View"}</button> : null}</td>
        </tr>)}</tbody></table></div>}
    {open ? <Drawer title={`${open.c.studentName} · ${open.c.certificateNo}`} onClose={() => setOpen(null)} width="full" testId="issued-certificate-drawer"
      actions={<><button type="button" className="rounded-md bg-primary-600 px-3 py-1.5 text-sm font-semibold text-white" onClick={() => void downloadDocument(open.c).catch(() => setError("The PDF could not be downloaded."))}>Download PDF</button>
        <a href={`/certificate/${open.c.id}`} target="_blank" rel="noreferrer" className="px-2 text-sm font-semibold text-primary-700 hover:underline">New official copy</a></>}>
      <div className="mt-4 space-y-3 rounded-lg border border-background-200 bg-background-100 p-2"><PdfPages source={open.url} maxWidth={900} /></div></Drawer> : null}
  </Screen>;
}

export function CertificateSharesPage() {
  const [data, setData] = useState<{ canStop: boolean; shares: CertificateShare[] } | null>(null);
  const [error, setError] = useState("");
  const [q, setQ] = useState("");
  const [show, setShow] = useState("active");
  const [busy, setBusy] = useState("");
  const load = useCallback(async () => { try { setData(await staffShares()); setError(""); } catch (e) { setError(e instanceof Error ? e.message : "The links could not be loaded."); } }, []);
  useEffect(() => { void load(); }, [load]);
  useDataChanged(load);
  const stop = async (s: CertificateShare) => {
    if (!window.confirm(`Stop ${s.studentName ?? "this student"}'s link? It stops working at once and cannot be turned on again.`)) return;
    setBusy(s.id);
    try { await stopShare(s.id); await load(); } catch (e) { setError(e instanceof Error ? e.message : "The link could not be stopped."); } finally { setBusy(""); }
  };
  const list = (data?.shares ?? []).filter((s) => (show === "all" || s.state === show) && has(q, s.studentName, s.recipientName, s.recipientEmail, ...s.documents.map((d) => `${d.certificateNo} ${d.courseCode} ${d.courseName}`)));
  return <Screen testId="certificate-shares" title="Shared links" text="Links students made to show their certificates to employers and others. Students make them in their portal, under My certificates." error={error}>
    <Filter q={q} setQ={setQ} value={show} setValue={setShow} options={[["active", "Active"], ["expired", "Expired"], ["stopped", "Stopped"], ["all", "All"]]} />
    {data === null ? (error ? null : <LoadingState variant="table" rows={6} columns={5} label="Loading shared links" />) : !list.length ? <p className={empty}>{data.shares.length ? "No links match." : "No student has shared a certificate yet."}</p>
      : <div className="overflow-x-auto rounded-xl border border-background-200 bg-white"><table className="phone-cards phone-cards-nonum w-full text-left text-sm">
        <thead><tr className="border-b border-background-200 text-xs font-semibold uppercase tracking-wide text-foreground-500"><th className={th}>Student</th><th className={th}>Documents</th><th className={th}>Shared with</th><th className={th}>Link</th><th className={th}>Opened</th><th className={th}><span className="sr-only">Actions</span></th></tr></thead>
        <tbody>{list.map((s) => <tr key={s.id} data-testid="share-row" className="border-b border-background-100 last:border-0">
          <td className={th} data-label="Student"><Link to={`/admin/students/${s.studentId}`} className="font-semibold text-primary-700 hover:underline">{s.studentName ?? "Student"}</Link></td>
          <td className={th} data-label="Documents">{s.documents.map((d) => <span key={d.id} className="block">{kindName(d.kind)} {d.courseCode} <span className="text-xs text-foreground-500">{d.certificateNo}</span></span>)}</td>
          <td className={th} data-label="Shared with">{s.recipientName || s.recipientEmail || "Link copied by the student"}{emailNote(s) ? <span className="block text-xs text-foreground-500">{emailNote(s)}</span> : null}</td>
          <td className={th} data-label="Link"><ShareStatePill state={s.state} /><span className="block text-xs text-foreground-500">{s.state === "stopped" ? s.stopNote : `${s.state === "expired" ? "Ended" : "Until"} ${shareDay(s.expiresAt)}`} · {s.hasPin ? "PIN" : "No PIN"}</span></td>
          <td className={th} data-label="Opened">{s.openCount ? `${s.openCount} time${s.openCount === 1 ? "" : "s"}, last ${shareDay(s.lastOpenedAt ?? s.createdAt)}` : "Not yet"}</td>
          <td className={th}>{s.state === "active" && data.canStop ? <button type="button" className="rounded-md border border-red-300 bg-white px-2.5 py-1 text-xs font-semibold text-red-700 hover:bg-red-50 disabled:opacity-50" disabled={!!busy} onClick={() => void stop(s)}>Stop</button> : null}</td>
        </tr>)}</tbody></table></div>}
  </Screen>;
}

export function CheckCertificatePage() {
  return <Screen testId="certificate-check" title="Check a certificate" text="Someone sent you a Skyline certificate? Check here that it is genuine.">
    <div className="max-w-2xl space-y-3"><CheckPdf />
      <p className="text-sm text-foreground-600">No PDF, only a code or a number? <a href="/verify" target="_blank" rel="noreferrer" className="font-semibold text-primary-700 hover:underline">Open the public check page</a>. Employers use the same page.</p></div>
  </Screen>;
}
