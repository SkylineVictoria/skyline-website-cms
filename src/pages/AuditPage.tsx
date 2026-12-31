/**
 * COMPLIANCE-MODULE section 7 (owner 2026-12-23): the auditor's read-only page (/audit/<link>). No login and no edits. On first open on a
 * device a 6-digit code is emailed to the auditor; once typed in, the device keeps a session until the access ends or is stopped. The
 * banner says whose access it is and when it ends; tabs show only what was shared (?tab=), and every record opens in a right-side drawer
 * (?open=). Each page and file opened is recorded for SLIT. An ended or stopped link shows "This access has ended" with SLIT's contact.
 */
import { brandText } from "@/lib/brandText";
import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { useLocation, useNavigate, useParams, useSearchParams } from "react-router-dom";
import Drawer from "@/components/ui/Drawer";
import LoadingState from "@/components/ui/LoadingState";
import { AUDIT_PARTS, PRIVACY_NOTE, parseAuditOpen, partLabel, sessionKey, type AuditPart } from "@/lib/complianceAuditor";
import { supabase } from "@/pages/admin/lib/supabase";
import { institutionToday } from "@/lib/timeZone";

type Contact = { name?: string; logo?: string | null; phone?: string | null; email?: string | null };
type Meta = { state: "ok"; name: string; organisation: string; endsOn: string; parts: AuditPart[]; studentDownloads: boolean; contact: Contact };
type Gate = { state: "loading" } | { state: "ended"; contact?: Contact } | { state: "code"; name: string; endsOn: string; emailHint: string; codeSent: boolean; contact?: Contact } | Meta | { state: "error"; message: string };
type Row = Record<string, unknown>;

const fmt = (d: unknown) => typeof d === "string" && d ? new Date(`${d.slice(0, 10)}T00:00:00`).toLocaleDateString("en-AU", { day: "numeric", month: "short", year: "numeric" }) : "—";
const str = (v: unknown) => (v === null || v === undefined || v === "" ? "—" : String(v));
const input = "min-h-[44px] w-full rounded-lg border border-background-300 bg-white px-3 text-sm";
const btn = "min-h-[44px] rounded-lg px-4 text-sm font-semibold disabled:cursor-not-allowed";
const primary = `${btn} bg-primary-600 text-white hover:bg-primary-700 disabled:bg-primary-200`;
const secondary = `${btn} border border-background-300 bg-white text-foreground-900 disabled:text-foreground-400`;

async function call(body: Record<string, unknown>): Promise<Row> {
  const { data, error } = await supabase.functions.invoke("compliance-auditor", { body });
  if (error) {
    const ctx = (error as { context?: Response }).context;
    const j = ctx && typeof ctx.json === "function" ? await ctx.json().catch(() => null) as Row | null : null;
    throw new Error(typeof j?.error === "string" ? j.error : "This page could not be opened now. Please try again.");
  }
  return (data ?? {}) as Row;
}

export default function AuditPage() {
  const { token = "" } = useParams();
  const [gate, setGate] = useState<Gate>({ state: "loading" });
  const [session, setSession] = useState<string | null>(() => (typeof window !== "undefined" ? window.localStorage.getItem(sessionKey(token)) : null));
  const begin = useCallback(async () => {
    try { setGate(await call({ action: "open", token, session }) as unknown as Gate); } catch (e) { setGate({ state: "error", message: e instanceof Error ? e.message : "Try again." }); }
  }, [token, session]);
  useEffect(() => { void begin(); }, [begin]);
  const contact = gate.state === "ok" ? gate.contact : undefined;
  const ended = useCallback(() => setGate({ state: "ended", contact }), [contact]);
  const lost = useCallback(() => { window.localStorage.removeItem(sessionKey(token)); setSession(null); }, [token]);
  useEffect(() => { document.title = brandText("SLIT compliance records (read-only)"); const m = document.createElement("meta"); m.name = "robots"; m.content = "noindex, nofollow"; document.head.appendChild(m); return () => { m.remove(); }; }, []);

  if (gate.state === "loading") return <Shell><LoadingState variant="panel" label="Opening" /></Shell>;
  if (gate.state === "error") return <Shell><div role="alert" className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-700">{gate.message}
    <button type="button" className="ml-3 rounded-md border border-red-300 bg-white px-3 py-1 font-semibold" onClick={() => void begin()}>Try again</button></div></Shell>;
  if (gate.state === "ended") return <Shell contact={gate.contact}><Ended contact={gate.contact} /></Shell>;
  if (gate.state === "code") return <Shell contact={gate.contact}><CodeStep token={token} gate={gate} onDone={(m, s) => { window.localStorage.setItem(sessionKey(token), s); setSession(s); setGate(m); }} onEnded={(c) => setGate({ state: "ended", contact: c })} /></Shell>;
  return <Shell contact={gate.contact}><Viewer token={token} session={session ?? ""} meta={gate} onEnded={ended} onLost={lost} /></Shell>;
}

function Shell({ children, contact }: { children: ReactNode; contact?: Contact }) {
  const logo = contact?.logo && /^(https:\/\/|\/)/.test(contact.logo) ? contact.logo : null;
  return <div className="min-h-screen bg-background-50" data-testid="audit-page">
    <header className="border-b border-background-200 bg-white"><div className="mx-auto flex max-w-[1100px] items-center gap-3 px-4 py-3">
      {logo ? <img src={logo} alt="" className="h-9 w-auto" /> : <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-primary-600 font-bold text-white">S</span>}
      <span className="font-heading text-lg font-bold text-foreground-950">{contact?.name ?? brandText("SLIT")}</span>
      <span className="ml-auto text-xs text-foreground-500">Compliance records · read-only</span>
    </div></header>
    <main className="mx-auto max-w-[1100px] space-y-4 px-4 py-6">{children}</main>
  </div>;
}

function Ended({ contact }: { contact?: Contact }) {
  return <section className="mx-auto max-w-lg space-y-2 rounded-xl border border-background-200 bg-white p-6 text-center" data-testid="audit-ended">
    <h1 className="font-heading text-xl font-bold text-foreground-950">This access has ended</h1>
    <p className="text-sm text-foreground-700">{brandText("The link has expired or was stopped. To see SLIT's records again, contact")} {contact?.name ?? brandText("SLIT")}.</p>
    <p className="text-sm text-foreground-700">{contact?.phone ? <>Phone {contact.phone}<br /></> : null}{contact?.email ? <a className="font-semibold text-primary-700" href={`mailto:${contact.email}`}>{contact.email}</a> : null}</p>
  </section>;
}

// rule-policy: security compliance-auditor 2026-12-23 owner (COMPLIANCE-MODULE): a new code at most once a minute; the code is 6 digits; no configurable value.
function CodeStep({ token, gate, onDone, onEnded }: { token: string; gate: Extract<Gate, { state: "code" }>; onDone: (m: Meta, session: string) => void; onEnded: (c?: Contact) => void }) {
  const [sent, setSent] = useState(gate.codeSent);
  const [wait, setWait] = useState(0);
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  useEffect(() => { if (wait <= 0) return; const t = window.setTimeout(() => setWait(wait - 1), 1000); return () => window.clearTimeout(t); }, [wait]);
  const send = async () => {
    setBusy(true); setErr("");
    try { const r = await call({ action: "code", token }); if (r.state === "ended") onEnded(gate.contact); else if (r.error) setErr(String(r.error)); else { setSent(true); setWait(60); } }
    catch (e) { setErr(e instanceof Error ? e.message : "Try again."); }
    setBusy(false);
  };
  const verify = async () => {
    setBusy(true); setErr("");
    try {
      const r = await call({ action: "verify", token, code });
      if (r.state === "ok" && typeof r.session === "string") onDone(r as unknown as Meta, r.session);
      else if (r.state === "ended") onEnded(gate.contact);
      else setErr(String(r.error ?? "That code is not right."));
    } catch (e) { setErr(e instanceof Error ? e.message : "Try again."); }
    setBusy(false);
  };
  const sendWhy = wait > 0 ? `You can ask for a new code in ${wait} seconds.` : "";
  const verifyWhy = !sent ? "Send the code first." : code.length !== 6 ? "Type the 6 digits from the email." : "";
  return <section className="mx-auto max-w-md space-y-3 rounded-xl border border-background-200 bg-white p-6 text-sm" data-testid="audit-code">
    <h1 className="font-heading text-xl font-bold text-foreground-950">Confirm it is you</h1>
    <p className="text-foreground-700">Read-only access for {gate.name}, ends {fmt(gate.endsOn)}. We email a 6-digit code to {gate.emailHint}. It works for 10 minutes.</p>
    {err ? <p role="alert" className="rounded-lg bg-red-50 p-3 text-red-700" data-testid="audit-code-error">{err}</p> : null}
    <button type="button" className={secondary} disabled={busy || wait > 0} title={sendWhy || undefined} onClick={() => void send()} data-testid="audit-send-code">{sent ? "Send a new code" : "Email me a code"}</button>
    {sendWhy ? <p className="text-xs text-foreground-500" data-testid="audit-send-why">{sendWhy}</p> : null}
    <label className="block space-y-1"><span className="font-semibold">Code</span>
      <input className={`${input} tracking-[0.4em]`} inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, 6))} data-testid="audit-code-input" /></label>
    {verifyWhy ? <p className="text-xs text-foreground-500" data-testid="audit-verify-why">{verifyWhy}</p> : null}
    <button type="button" className={primary} disabled={busy || Boolean(verifyWhy)} title={verifyWhy || undefined} onClick={() => void verify()} data-testid="audit-verify">Confirm</button>
  </section>;
}

function Viewer({ token, session, meta, onEnded, onLost }: { token: string; session: string; meta: Meta; onEnded: () => void; onLost: () => void }) {
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const location = useLocation();
  const tabs = useMemo(() => ["overview", ...AUDIT_PARTS.map(([k]) => k).filter((k) => meta.parts.includes(k))], [meta.parts]);
  const tab = tabs.includes(params.get("tab") ?? "") ? (params.get("tab") as string) : "overview";
  const open = params.get("open");
  const [data, setData] = useState<{ part: string; data: unknown } | null>(null);
  const [error, setError] = useState("");
  const [fileErr, setFileErr] = useState("");
  const load = useCallback(async () => {
    setData(null); setError("");
    try {
      const r = await call({ action: "view", token, session, part: tab });
      if (r.state === "ended") onEnded(); else if (r.state === "code") onLost();
      else if (r.error) setError(String(r.error)); else setData(r as { part: string; data: unknown });
    } catch (e) { setError(e instanceof Error ? e.message : "Try again."); }
  }, [token, session, tab, onEnded, onLost]);
  useEffect(() => { void load(); }, [load]);
  const setTab = (t: string) => setParams((p) => { const n = new URLSearchParams(p); n.set("tab", t); n.delete("open"); return n; });
  const onOpen = (v: string) => setParams((p) => { const n = new URLSearchParams(p); n.set("open", v); return n; }, { state: { auditDrawer: true } });
  const onClose = () => { if ((location.state as { auditDrawer?: boolean } | null)?.auditDrawer) navigate(-1); else setParams((p) => { const n = new URLSearchParams(p); n.delete("open"); return n; }, { replace: true }); };
  const openFile = async (body: Row) => {
    setFileErr("");
    const w = window.open("about:blank", "_blank");
    try {
      const r = await call({ action: "file", token, session, ...body });
      if (typeof r.url === "string") { if (w) { w.opener = null; w.location.href = r.url; } else window.location.assign(r.url); return; }
      w?.close(); if (r.state === "ended") onEnded(); else setFileErr(String(r.error ?? "This file could not be opened."));
    } catch (e) { w?.close(); setFileErr(e instanceof Error ? e.message : "This file could not be opened."); }
  };

  return <>
    <div className="rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900" data-testid="audit-banner">Read-only access for <b>{meta.name}</b> ({meta.organisation}), ends <b>{fmt(meta.endsOn)}</b>{brandText(". Every page and file you open is recorded for SLIT.")}</div>
    <div role="tablist" className="flex flex-wrap gap-x-5 border-b border-background-200" data-testid="audit-tabs">
      {tabs.map((t) => <button key={t} type="button" role="tab" aria-selected={tab === t} onClick={() => setTab(t)} data-testid={`audit-tab-${t}`}
        className={`border-b-2 py-3 text-sm ${tab === t ? "border-primary-600 font-semibold text-primary-700" : "border-transparent text-foreground-700"}`}>{t === "overview" ? "Overview" : partLabel(t)}</button>)}
    </div>
    {fileErr ? <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-700" data-testid="audit-file-error">{fileErr}</p> : null}
    {error ? <div role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{error}<button type="button" className="ml-3 rounded-md border border-red-300 bg-white px-3 py-1 font-semibold" onClick={() => void load()}>Try again</button></div>
      : !data || data.part !== tab ? <LoadingState variant="panel" label="Loading" />
      : <Part tab={tab} data={data.data} meta={meta} open={open} onOpen={onOpen} onClose={onClose} openFile={openFile} token={token} session={session} onEnded={onEnded} />}
  </>;
}

function ListBox<T extends Row>({ rows, filters, render, empty, testId }: { rows: T[]; filters?: [string, string, (r: T) => boolean][]; render: (r: T) => ReactNode; empty: string; testId: string }) {
  const [q, setQ] = useState("");
  const [f, setF] = useState(filters?.[0]?.[0] ?? "all");
  const shown = rows.filter((r) => (!filters || (filters.find(([k]) => k === f)?.[2] ?? (() => true))(r)) && (!q.trim() || JSON.stringify(r).toLowerCase().includes(q.trim().toLowerCase())));
  return <section className="space-y-2" data-testid={testId}>
    <div className="flex flex-wrap gap-2">
      <input type="search" className={`${input} max-w-xs`} placeholder="Search" aria-label="Search" value={q} onChange={(e) => setQ(e.target.value)} data-testid="audit-search" />
      {filters ? <select className={`${input} w-auto`} aria-label="State" value={f} onChange={(e) => setF(e.target.value)}>{filters.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select> : null}
      <span className="self-center text-sm text-foreground-600" data-testid="audit-count">{shown.length} of {rows.length}</span>
    </div>
    {!rows.length ? <p className="rounded-xl border border-dashed border-background-300 bg-white p-6 text-center text-sm text-foreground-600" data-testid="audit-empty">{empty}</p>
      : !shown.length ? <p className="rounded-xl border border-dashed border-background-300 bg-white p-6 text-center text-sm text-foreground-600" data-testid="audit-empty">Nothing matches the search and state.</p>
      : <ul className="divide-y divide-background-100 rounded-xl border border-background-200 bg-white">{shown.map((r, i) => <li key={String(r.id ?? r.code ?? i)}>{render(r)}</li>)}</ul>}
  </section>;
}
const RowBtn = ({ onClick, title, sub, right }: { onClick: () => void; title: ReactNode; sub?: ReactNode; right?: ReactNode }) =>
  <button type="button" onClick={onClick} className="flex w-full flex-wrap items-start gap-2 px-4 py-3 text-left text-sm hover:bg-background-50" data-testid="audit-row">
    <span className="min-w-0 flex-1 basis-48"><span className="block font-semibold text-foreground-950">{title}</span>{sub ? <span className="block text-foreground-600">{sub}</span> : null}</span>
    {right ? <span className="text-xs text-foreground-600">{right}</span> : null}</button>;
const Facts = ({ rows }: { rows: [string, ReactNode][] }) => <dl className="grid grid-cols-1 gap-x-4 gap-y-2 text-sm sm:grid-cols-[170px_1fr]">{rows.map(([k, v]) => <div key={k} className="contents"><dt className="text-foreground-500">{k}</dt><dd className="whitespace-pre-wrap text-foreground-900">{v}</dd></div>)}</dl>;
const open_ = (s: unknown) => s === "open" || s === "active";
const STATE_FILTERS: [string, string, (r: Row) => boolean][] = [["all", "All", () => true], ["open", "Open", (r) => open_(r.status)], ["closed", "Closed or ended", (r) => !open_(r.status)]];

function Part({ tab, data, meta, open, onOpen, onClose, openFile, token, session, onEnded }: { tab: string; data: unknown; meta: Meta; open: string | null; onOpen: (v: string) => void; onClose: () => void;
  openFile: (b: Row) => void; token: string; session: string; onEnded: () => void }) {
  const o = parseAuditOpen(open);
  if (tab === "overview") return <section className="space-y-3 rounded-xl border border-background-200 bg-white p-4 text-sm" data-testid="audit-overview">
    <h1 className="font-heading text-xl font-bold text-foreground-950">{brandText("What SLIT has shared with you")}</h1>
    <ul className="list-disc space-y-1 pl-5">{AUDIT_PARTS.filter(([k]) => meta.parts.includes(k)).map(([k, l, hint]) => <li key={k}><b>{l}</b>: {hint}</li>)}</ul>
    <p className="rounded-lg bg-sky-50 p-3 text-sky-900">{PRIVACY_NOTE}</p>
    <p className="text-foreground-700">Nothing can be changed here.{meta.parts.includes("students") ? (meta.studentDownloads ? " Student files can be downloaded." : " Student files can be viewed in the browser, not downloaded.") : ""} Questions: {meta.contact?.name ?? brandText("SLIT")}{meta.contact?.email ? `, ${meta.contact.email}` : ""}{meta.contact?.phone ? `, ${meta.contact.phone}` : ""}.</p>
  </section>;
  if (tab === "pack") {
    const k = (data ?? {}) as Row;
    return <section className="space-y-3 rounded-xl border border-background-200 bg-white p-4 text-sm" data-testid="audit-pack">
      <h2 className="font-heading text-lg font-bold">Self-assurance pack</h2>
      <Facts rows={[["Period", `${fmt(k.from)} to ${fmt(k.to)}`], ["State", k.state === "approved" ? `Approved ${fmt(k.approvedOn)} by ${str(k.approver)}` : "Built, not yet approved"], ["Built", fmt(k.builtAt)],
        ["Checks OK", k.scoreTotal ? `${str(k.scoreOk)} of ${str(k.scoreTotal)}` : "—"]]} />
      <button type="button" className={primary} disabled={!k.file} title={k.file ? undefined : "The pack file is not stored."} onClick={() => openFile({ kind: "pack" })} data-testid="audit-open-pack">Open the pack (PDF)</button>
    </section>;
  }
  if (tab === "policies") {
    const rows = (data ?? []) as Row[]; const p = o?.kind === "policy" ? rows.find((r) => r.id === o.id) : null;
    return <>
      <ListBox rows={rows} testId="audit-policies" empty="No current policy." render={(r) => <RowBtn onClick={() => onOpen(`policy:${r.id}`)} title={str(r.title)} sub={`Version ${str(r.version)} · approved ${fmt(r.approvedOn)}`} right={`Next review ${fmt(r.nextReview)}`} />} />
      {o?.kind === "policy" ? <Drawer title={p ? String(p.title) : "Not found"} onClose={onClose} width="narrow" testId="audit-drawer">{p ? <div className="space-y-3 text-sm">
        <Facts rows={[["Version", str(p.version)], ["Approved", `${fmt(p.approvedOn)} by ${str(p.approver)}`], ["Next review", fmt(p.nextReview)], ["What changed", str(p.summary)]]} />
        <button type="button" className={primary} disabled={!p.file} title={p.file ? undefined : "No file for this version."} onClick={() => openFile({ kind: "policy", id: String(p.id) })} data-testid="audit-open-file">Open the policy</button>
      </div> : <p className="text-sm">This policy is not shared with you.</p>}</Drawer> : null}
    </>;
  }
  if (tab === "registers") {
    const d = (data ?? {}) as Record<string, Row[]>;
    const lists: [string, string, (r: Row) => string, (r: Row) => string, (r: Row) => [string, ReactNode][]][] = [
      ["risks", "Risks", (r) => str(r.title), (r) => `Rating ${Number(r.likelihood ?? 0) * Number(r.consequence ?? 0)} · review by ${fmt(r.reviewDue)}`, (r) => [["Who it affects", str(r.affects)], ["Likelihood × consequence", `${str(r.likelihood)} × ${str(r.consequence)}`], ["Controls", str(r.controls)], ["Owner", str(r.owner)], ["Raised", fmt(r.raisedOn)], ["Last reviewed", fmt(r.lastReviewed)], ["Next review", fmt(r.reviewDue)], ["State", `${str(r.status)}${r.closedOn ? ` ${fmt(r.closedOn)}` : ""}`]]],
      ["improvements", "Improvements", (r) => str(r.title), (r) => `${str(r.status)} · due ${fmt(r.due)}`, (r) => [["Came from", str(r.source)], ["Action", str(r.action)], ["Owner", str(r.owner)], ["Raised", fmt(r.raisedOn)], ["Due", fmt(r.due)], ["State", `${str(r.status)}${r.closedOn ? ` ${fmt(r.closedOn)}` : ""}`], ["Result", str(r.result)], ["Did it work?", r.checkAnswer ? `${r.checkAnswer === "yes" ? "Yes" : "No"}, ${fmt(r.checkOn)}` : "—"]]],
      ["conflicts", "Conflicts of interest", (r) => str(r.person), (r) => (r.nothingToDeclare ? "Nothing to declare" : str(r.title)), (r) => [["Person", str(r.person)], ["Declared", r.nothingToDeclare ? "Nothing to declare" : str(r.title)], [brandText("How SLIT manages it"), str(r.action)], ["Date", fmt(r.raisedOn)], ["State", str(r.status)]]],
      ["cases", "Complaints and appeals", (r) => (r.kind === "appeal" ? "Appeal" : "Complaint") + ` of ${fmt(r.openedOn)}`, (r) => `${str(r.status)}${r.outcome ? ` · ${String(r.outcome).replace(/_/g, " ")}` : ""}`, (r) => [["Kind", r.kind === "appeal" ? "Appeal" : "Complaint"], ["Opened", fmt(r.openedOn)], ["Decide by", fmt(r.dueOn)], ["State", str(r.status)], ["Decided", fmt(r.decidedOn)], ["Outcome", r.outcome ? String(r.outcome).replace(/_/g, " ") : "—"], [brandText("Referred outside SLIT"), r.externalReferral ? "Yes" : "No"], ["Details", "The summary and the student are not shared."]]],
      ["thirdParties", "Third parties", (r) => str(r.name), (r) => `${str(r.kind)} · next review ${fmt(r.nextReview)}`, (r) => [["Kind", str(r.kind)], [brandText("What they do for SLIT"), str(r.services)], ["Who monitors them", str(r.monitor)], ["Agreement", `${fmt(r.agreementFrom)} to ${fmt(r.agreementTo)}`], ["Last review", fmt(r.lastReview)], ["Next review", fmt(r.nextReview)], ["State", str(r.status)]]],
    ];
    const sel = o?.kind === "reg" ? lists.find((x) => x[0] === o.list) : null; const rec = sel ? (d[sel[0]] ?? []).find((r) => r.id === o?.id) : null;
    return <div className="space-y-6">
      {lists.map(([k, label, title, sub]) => <div key={k} className="space-y-2"><h2 className="font-heading text-lg font-bold">{label}</h2>
        <ListBox rows={d[k] ?? []} filters={STATE_FILTERS} testId={`audit-reg-${k}`} empty={`No ${label.toLowerCase()} recorded.`} render={(r) => <RowBtn onClick={() => onOpen(`reg:${k}:${r.id}`)} title={title(r)} sub={sub(r)} />} /></div>)}
      {o?.kind === "reg" ? <Drawer title={rec && sel ? sel[2](rec) : "Not found"} onClose={onClose} width="narrow" testId="audit-drawer">{rec && sel ? <Facts rows={sel[4](rec)} /> : <p className="text-sm">This record is not shared with you.</p>}</Drawer> : null}
    </div>;
  }
  if (tab === "validation") {
    const rows = (data ?? []) as Row[]; const c = o?.kind === "course" ? rows.find((r) => r.code === o.id) : null;
    return <>
      <ListBox rows={rows} testId="audit-validation" empty="No course on scope." filters={[["all", "All courses", () => true], ["overdue", "Overdue", (r) => String(r.due) < institutionToday()]]}
        render={(r) => <RowBtn onClick={() => onOpen(`course:${r.code}`)} title={`${str(r.code)} ${str(r.name)}`} sub={`${String(r.risk ?? "").replace(/^./, (x) => x.toUpperCase())} risk · last validated ${r.last ? fmt(r.last) : "never"}`} right={`Due ${fmt(r.due)}`} />} />
      {o?.kind === "course" ? <Drawer title={c ? `${str(c.code)} ${str(c.name)}` : "Not found"} onClose={onClose} width="narrow" testId="audit-drawer">{c ? <div className="space-y-3 text-sm">
        <Facts rows={[["Risk", str(c.risk)], ["Last validated", c.last ? fmt(c.last) : "Never"], ["Next due", fmt(c.due)], ["Planned", fmt(c.plannedOn)]]} />
        <h3 className="font-semibold">Validations</h3>
        {((c.validations ?? []) as Row[]).length ? ((c.validations ?? []) as Row[]).map((v, i) => <div key={i} className="rounded-lg bg-background-50 p-3"><Facts rows={[["Date", fmt(v.on)], ["What", str(v.components)], ["Sample", str(v.sample)], ["Validators", str(v.validators)], ["Outcome", str(v.outcome)], ["Changes", str(v.changes)]]} /></div>)
          : <p className="text-foreground-600">No validation recorded.</p>}
      </div> : <p className="text-sm">This course is not shared with you.</p>}</Drawer> : null}
    </>;
  }
  const rows = (data ?? []) as Row[];
  return <>
    <p className="rounded-lg bg-sky-50 p-3 text-sm text-sky-900" data-testid="audit-privacy">{PRIVACY_NOTE} {meta.studentDownloads ? "These files can be downloaded." : "These files open in the browser; they cannot be downloaded."}</p>
    <ListBox rows={rows} testId="audit-students" empty="No student was picked." render={(r) => <RowBtn onClick={() => onOpen(`student:${r.id}`)} title={`${str(r.name)}${r.number ? ` (${r.number})` : ""}`} sub={((r.courses ?? []) as Row[]).map((c) => `${str(c.code)} ${str(c.status)}`).join(" · ") || "No course"} />} />
    {o?.kind === "student" ? <StudentDrawer id={o.id} token={token} session={session} downloads={meta.studentDownloads} onClose={onClose} openFile={openFile} onEnded={onEnded} /> : null}
  </>;
}

function StudentDrawer({ id, token, session, downloads, onClose, openFile, onEnded }: { id: string; token: string; session: string; downloads: boolean; onClose: () => void; openFile: (b: Row) => void; onEnded: () => void }) {
  const [s, setS] = useState<Row | null>(null);
  const [err, setErr] = useState("");
  useEffect(() => {
    void call({ action: "view", token, session, part: "student", id }).then((r) => { if (r.state === "ended") onEnded(); else if (r.error) setErr(String(r.error)); else setS((r.data ?? null) as Row); }, (e: Error) => setErr(e.message));
  }, [id, token, session, onEnded]);
  return <Drawer title={s ? `${str(s.name)}${s.number ? ` (${s.number})` : ""}` : "Student"} onClose={onClose} width="narrow" testId="audit-drawer">
    {err ? <p role="alert" className="text-sm text-red-700">{err}</p> : !s ? <LoadingState variant="panel" label="Loading" /> : <div className="space-y-4 text-sm">
      <p className="rounded-lg bg-sky-50 p-3 text-sky-900">{PRIVACY_NOTE}</p>
      <h3 className="font-semibold">Courses</h3>
      {((s.courses ?? []) as Row[]).map((c, i) => <p key={i}>{str(c.code)} {str(c.name)} · {str(c.status)} · {fmt(c.start)} to {fmt(c.end)}</p>)}
      <h3 className="font-semibold">Files</h3>
      {((s.files ?? []) as Row[]).length ? <ul className="space-y-1" data-testid="audit-files">{((s.files ?? []) as Row[]).map((f) => <li key={String(f.id)} className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-background-50 px-3 py-2">
        <span>{str(f.name)}<span className="block text-xs text-foreground-500">{str(f.kind)} · {fmt(f.added)}</span></span>
        <button type="button" className={secondary} onClick={() => openFile({ kind: "doc", source: String(f.source), id: String(f.id) })} data-testid="audit-open-doc">{downloads ? "Download" : "View"}</button></li>)}</ul>
        : <p className="text-foreground-600">No files for this student.</p>}
    </div>}
  </Drawer>;
}
