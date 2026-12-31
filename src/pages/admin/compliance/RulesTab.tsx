/**
 * COMPLIANCE-RULES (owner 2026-12-23, section C): Compliance › Rules. All rules (what each stops, Warn or Block, times stopped this
 * month, Open), the box "Never blocked", For the CEO (old and new value, signature, Approve and sign, Send back), and Blocks and
 * overrides (filter and search). A rule opens in a drawer (?open=rule:<id>): the law, what staff need first, mode, number, who it
 * starts for, who can override, its history, "Ask the CEO to approve", and the To fix list of old records with a link to fix each.
 */
import { brandText } from "@/lib/brandText";
import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import Drawer from "@/components/ui/Drawer";
import LoadingState from "@/components/ui/LoadingState";
import SignatureInput from "@/components/signing/SignatureInput";
import { VisaStepsDrawer } from "@/components/compliance/RuleGate";
import ValuesPanel from "./ValuesPanel";
import { useDataChanged } from "@/lib/liveData";
import { mySavedSignature } from "@/lib/compliancePolicies";
import {
  NEVER_BLOCKED, dayText, modeText, ruleAsk, ruleDecide, ruleDetail, ruleEvents, rulesList, rulesWaiting, timeText,
  type Rule, type RuleDetail, type RuleEvent, type RulesList, type Waiting,
} from "@/lib/complianceRules";

const input = "min-h-[44px] rounded-lg border border-background-300 bg-white px-3 text-sm";
const btn = "min-h-[44px] rounded-lg px-4 text-sm font-semibold disabled:cursor-not-allowed";
const primary = `${btn} bg-primary-600 text-white hover:bg-primary-700 disabled:bg-primary-200`;
const secondary = `${btn} border border-background-300 bg-white text-foreground-900 disabled:text-foreground-400`;
// rule-policy: technical compliance-rules 2026-12-23 owner (COMPLIANCE-RULES): what each log result is called; wording only.
const RESULT: Record<string, { label: string; chip: string }> = {
  blocked: { label: "Blocked", chip: "bg-red-100 text-red-800" },
  warned: { label: "Warned", chip: "bg-amber-100 text-amber-900" },
  overridden: { label: "Overridden", chip: "bg-sky-100 text-sky-900" },
};

function ModeChip({ mode }: { mode: string }) {
  return <span className={`inline-block whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-semibold ${mode === "block" ? "bg-red-100 text-red-800" : "bg-amber-100 text-amber-900"}`}>{modeText(mode)}</span>;
}

export default function RulesTab({ open, onOpen, onClose }: { open: string | null; onOpen: (v: string) => void; onClose: () => void }) {
  const [list, setList] = useState<RulesList | null>(null);
  const [waiting, setWaiting] = useState<Waiting[]>([]);
  const [error, setError] = useState("");
  const load = useCallback(async () => {
    try { const [l, w] = await Promise.all([rulesList(), rulesWaiting()]); setList(l); setWaiting(w); setError(""); }
    catch (e) { setError((e as Error).message); }
  }, []);
  useEffect(() => { void load(); }, [load]);
  useDataChanged(load);
  const openRule = open?.startsWith("rule:") ? list?.rules.find((r) => r.id === open.slice(5)) ?? null : null;

  if (error && !list) return <p role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700" data-testid="rules-error">{error}</p>;
  if (!list) return <LoadingState variant="panel" label="Loading the rules" />;
  return (
    <section className="space-y-6" data-testid="rules-tab">
      <p className="text-sm text-foreground-700">Each rule stops a record moving into a wrong state. Every screen, import and direct call is checked by the same rule in the database. All rules start on Warn; only the CEO can sign a change to Block, one rule at a time.</p>
      {waiting.length ? <CeoPanel waiting={waiting} ceo={list.access.ceo} onDone={load} /> : null}

      {/* // rule-policy: technical compliance-values 2026-12-31 owner (COMPLIANCE-VALUES): display / steps of the compliance values; the database checks the law's limit; no configurable value. */}
      {/* COMPLIANCE-VALUES (owner 2026-12-31): the times and limits an Admin can change, with the regulator's defaults */}
      <ValuesPanel readOnly={list.access.switchView} open={open} onOpen={onOpen} onClose={onClose} />

      <div>
        <h3 className="mb-2 font-heading text-base font-semibold text-foreground-950">All rules</h3>
        <ul className="space-y-2 md:hidden" data-testid="rules-cards">{list.rules.map((r) => (
          <li key={r.id}><button type="button" onClick={() => onOpen(`rule:${r.id}`)} className="w-full rounded-xl border border-background-200 bg-white p-3 text-left" data-testid={`rule-card-${r.id}`}>
            <span className="flex items-center justify-between gap-2"><b className="text-sm text-foreground-950">{r.name}</b><ModeChip mode={r.mode} /></span>
            <span className="mt-1 block text-xs text-foreground-700">{r.stops}</span>
            <span className="mt-1 block text-xs text-foreground-500">Stopped this month: {r.stoppedThisMonth} · To fix: {r.toFix}{r.waiting ? " · change waiting for the CEO" : ""}</span>
          </button></li>))}</ul>
        <div className="hidden overflow-x-auto rounded-xl border border-background-200 bg-white md:block">
          <table className="min-w-full text-sm" data-testid="rules-table">
            <thead className="bg-background-100 text-left text-xs font-semibold text-foreground-600"><tr>
              <th className="px-3 py-2">Rule</th><th className="px-3 py-2">What it stops</th><th className="px-3 py-2">Mode</th><th className="px-3 py-2">Stopped this month</th><th className="px-3 py-2">To fix</th><th className="px-3 py-2"><span className="sr-only">Open</span></th>
            </tr></thead>
            <tbody className="divide-y divide-background-100">{list.rules.map((r) => (
              <tr key={r.id} data-testid={`rule-row-${r.id}`}>
                <td className="px-3 py-2 font-medium text-foreground-950">{r.name}{r.waiting ? <span className="block text-xs font-normal text-sky-800">Change to {modeText(r.waiting.toMode)} waiting for the CEO</span> : null}</td>
                <td className="px-3 py-2 text-foreground-700">{r.stops}</td>
                <td className="px-3 py-2"><ModeChip mode={r.mode} /></td>
                <td className="px-3 py-2">{r.stoppedThisMonth}{r.overriddenThisMonth ? <span className="block text-xs text-foreground-500">{r.overriddenThisMonth} overridden</span> : null}</td>
                <td className="px-3 py-2">{r.toFix}</td>
                <td className="px-3 py-2 text-right"><button type="button" className={secondary} onClick={() => onOpen(`rule:${r.id}`)} data-testid={`rule-open-${r.id}`}>Open</button></td>
              </tr>))}</tbody>
          </table>
        </div>
      </div>

      <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-4" data-testid="rules-never">
        <h3 className="font-semibold text-emerald-900">Never blocked</h3>
        <ul className="mt-1 list-disc pl-5 text-sm text-emerald-900">{NEVER_BLOCKED.map((n) => <li key={n}>{n}</li>)}</ul>
        <p className="mt-1 text-xs text-emerald-800">{brandText("Blocks that Skyline already had stay as they are; these rules never make them weaker.")}</p>
      </div>

      <EventsLog rules={list.rules} />
      {openRule ? <RuleDrawer rule={openRule} access={list.access} onClose={onClose} onChanged={load} /> : null}
    </section>
  );
}

function CeoPanel({ waiting, ceo, onDone }: { waiting: Waiting[]; ceo: boolean; onDone: () => void }) {
  return (
    <div className="rounded-xl border border-sky-200 bg-sky-50 p-4" data-testid="rules-ceo">
      <h3 className="font-semibold text-sky-950">For the CEO</h3>
      <p className="text-xs text-sky-900">{ceo ? "Sign to approve a change, or send it back. The rule stays as it is until you sign." : "These changes wait for the CEO's signature. The rule stays as it is until then."}</p>
      <ul className="mt-3 space-y-3">{waiting.map((w) => <CeoItem key={w.id} w={w} ceo={ceo} onDone={onDone} />)}</ul>
    </div>
  );
}

function CeoItem({ w, ceo, onDone }: { w: Waiting; ceo: boolean; onDone: () => void }) {
  const [saved, setSaved] = useState<string | null | undefined>(undefined);
  const [drawn, setDrawn] = useState<string | null>(null);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => { if (ceo) void mySavedSignature().then(setSaved); }, [ceo]);
  const decide = async (approve: boolean) => {
    setBusy(true); setError("");
    try { await ruleDecide(w.id, approve, approve ? drawn : null, note.trim() || null); onDone(); } catch (e) { setError((e as Error).message); setBusy(false); }
  };
  return (
    <li className="rounded-lg border border-sky-200 bg-white p-3 text-sm" data-testid={`ceo-request-${w.rule}`}>
      <p className="font-semibold text-foreground-950">{w.name}</p>
      <p className="mt-1 flex flex-wrap items-center gap-2">Old value <ModeChip mode={w.fromMode} /> <i className="ri-arrow-right-line" aria-hidden="true" /> New value <ModeChip mode={w.toMode} /></p>
      <p className="mt-1 text-foreground-700">Why: {w.reason}</p>
      <p className="text-xs text-foreground-500">Asked by {w.by}, {timeText(w.at)}{w.toMode === "block" && w.toFix ? ` · ${w.toFix} old record${w.toFix === 1 ? "" : "s"} on the To fix list (they keep working)` : ""}</p>
      {ceo && w.mine ? <p className="mt-2 text-xs text-foreground-700">You asked for this change, so someone else must sign it. You can send it back.</p> : null}
      {ceo ? <div className="mt-2 space-y-2">
        {!w.mine ? <>
          {saved ? <p className="text-xs text-foreground-700">Your saved signature from My signature is used. Or draw one below.</p> : saved === null ? <p className="text-xs text-foreground-700">Draw your signature (or save one in My signature).</p> : null}
          <SignatureInput defaultKind="drawn" testId={`ceo-signature-${w.rule}`} onChange={(v) => setDrawn(v && v.kind === "drawn" ? v.png.replace(/^data:image\/png;base64,/, "") : null)} />
        </> : null}
        <label className="block"><span className="mb-1 block text-xs font-semibold text-foreground-700">Note (needed to send back)</span>
          <textarea rows={2} maxLength={1000} value={note} onChange={(e) => setNote(e.target.value)} className={`${input} w-full py-2`} data-testid={`ceo-note-${w.rule}`} /></label>
        <div className="flex flex-wrap gap-2">
          {!w.mine ? <button type="button" className={primary} disabled={busy || (!saved && !drawn)} onClick={() => void decide(true)} data-testid={`ceo-approve-${w.rule}`}>Approve and sign</button> : null}
          <button type="button" className={secondary} disabled={busy || note.trim().length < 3} onClick={() => void decide(false)} data-testid={`ceo-send-back-${w.rule}`}>Send back</button>
        </div>
        {!w.mine && !saved && !drawn ? <p className="text-xs text-foreground-500">Draw your signature first.</p> : null}
        {error ? <p role="alert" className="text-sm text-red-700">{error}</p> : null}
      </div> : null}
    </li>
  );
}

function EventsLog({ rules }: { rules: Rule[] }) {
  const [rule, setRule] = useState("");
  const [result, setResult] = useState("");
  const [q, setQ] = useState("");
  const [rows, setRows] = useState<RuleEvent[] | null>(null);
  const [error, setError] = useState("");
  const load = useCallback(async () => {
    try { setRows(await ruleEvents({ rule, result, q })); setError(""); } catch (e) { setError((e as Error).message); }
  }, [rule, result, q]);
  useEffect(() => { const t = setTimeout(() => void load(), 250); return () => clearTimeout(t); }, [load]);
  useDataChanged(load);
  return (
    <div data-testid="rules-log">
      <h3 className="mb-2 font-heading text-base font-semibold text-foreground-950">Blocks and overrides</h3>
      <div className="mb-3 flex flex-wrap gap-2">
        <select className={input} value={rule} onChange={(e) => setRule(e.target.value)} aria-label="Rule" data-testid="rules-log-rule">
          <option value="">All rules</option>{rules.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}</select>
        <select className={input} value={result} onChange={(e) => setResult(e.target.value)} aria-label="Result" data-testid="rules-log-result">
          <option value="">Every result</option>{Object.entries(RESULT).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}</select>
        <input className={`${input} min-w-[12rem] flex-1`} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search a record, a person or a reason" aria-label="Search" data-testid="rules-log-search" />
      </div>
      {error ? <p role="alert" className="text-sm text-red-700">{error}</p> : !rows ? <LoadingState variant="table" rows={3} columns={5} label="Loading the log" />
        : !rows.length ? <p className="rounded-xl border border-background-200 bg-white p-4 text-sm text-foreground-600" data-testid="rules-log-empty">Nothing yet{rule || result || q ? " for this filter" : ""}. Every block, warning and override shows here, and cannot be changed or deleted.</p>
        : <ul className="divide-y divide-background-100 rounded-xl border border-background-200 bg-white">{rows.map((e) => (
          <li key={e.id} className="grid gap-1 p-3 text-sm md:grid-cols-[10rem_1fr_9rem_7rem]" data-testid={`rules-log-row-${e.id}`}>
            <span className="text-xs text-foreground-600">{timeText(e.at)}</span>
            <span><b className="font-medium text-foreground-950">{e.ruleName}</b> <span className="text-foreground-700">· {e.kind}: {e.label || e.record}</span>
              <span className="block text-xs text-foreground-600">{e.result === "overridden" ? `Reason: ${e.reason ?? ""}` : `Missing: ${e.missing.map((m) => m.label).join(", ")}`}</span></span>
            <span className="text-xs text-foreground-700">{e.by ?? "System"}</span>
            <span><span className={`inline-block rounded-full px-2.5 py-0.5 text-xs font-semibold ${RESULT[e.result]?.chip ?? ""}`}>{RESULT[e.result]?.label ?? e.result}</span> <span className="text-2xs text-foreground-500">{modeText(e.mode)}</span></span>
          </li>))}</ul>}
    </div>
  );
}

function RuleDrawer({ rule, access, onClose, onChanged }: { rule: Rule; access: RulesList["access"]; onClose: () => void; onChanged: () => void }) {
  const [detail, setDetail] = useState<RuleDetail | null>(null);
  const [error, setError] = useState("");
  const [asking, setAsking] = useState(false);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [askError, setAskError] = useState("");
  const [visaTask, setVisaTask] = useState<string | null>(null);
  const [key] = useState(() => crypto.randomUUID());
  const load = useCallback(async () => {
    try { setDetail(await ruleDetail(rule.id)); setError(""); } catch (e) { setError((e as Error).message); }
  }, [rule.id]);
  useEffect(() => { void load(); }, [load]);
  useDataChanged(load);
  const toMode = rule.mode === "block" ? "warn" : "block";
  const ask = async () => {
    setBusy(true); setAskError("");
    try { await ruleAsk(rule.id, toMode, reason.trim(), key); setAsking(false); setReason(""); onChanged(); await load(); } catch (e) { setAskError((e as Error).message); } finally { setBusy(false); }
  };
  const askBlocked = !access.ask ? (access.switchView ? "Switch view is read-only." : "Only an Admin or RTO Manager can ask.") : rule.waiting ? "A change is already waiting for the CEO." : "";
  return (
    <Drawer title={<span className="flex flex-wrap items-center gap-2">{rule.name} <ModeChip mode={rule.mode} /></span>} onClose={onClose} width="wide" testId="rule-drawer">
      <div className="space-y-6 pb-4 text-sm">
        <dl className="grid gap-x-3 gap-y-2 sm:grid-cols-[11rem_1fr]">
          <dt className="text-foreground-500">What it stops</dt><dd>{rule.stops}</dd>
          <dt className="text-foreground-500">The law</dt><dd>{rule.law}</dd>
          <dt className="text-foreground-500">Staff need first</dt><dd><ul className="list-disc pl-5">{rule.needs.map((n) => <li key={n}>{n}</li>)}</ul></dd>
          <dt className="text-foreground-500">Mode</dt><dd>{modeText(rule.mode)} (version {rule.version}). {rule.isLaw ? "Based on law: it cannot be turned off." : ""}</dd>
          {rule.valueLabel ? <><dt className="text-foreground-500">Number</dt><dd>{rule.valueLabel}: <b>{rule.value}</b>{rule.valueLink ? <> · <Link to={rule.valueLink} className="font-medium text-primary-700 underline">Change it where it is kept</Link></> : null}</dd></> : null}
          <dt className="text-foreground-500">Starts for</dt><dd>{rule.startsFor}</dd>
          <dt className="text-foreground-500">Who can override</dt><dd>{rule.overrideBy}</dd>
          <dt className="text-foreground-500">Never blocks</dt><dd>{rule.neverBlocks}</dd>
        </dl>

        <div className="rounded-lg border border-background-200 bg-background-50 p-3">
          {!asking ? <div className="flex flex-wrap items-center gap-3">
            <button type="button" className={primary} disabled={!!askBlocked} title={askBlocked || undefined} onClick={() => setAsking(true)} data-testid="rule-ask">Ask the CEO to approve</button>
            <span className="text-xs text-foreground-600">{askBlocked || `Ask to change this rule from ${modeText(rule.mode)} to ${modeText(toMode)}.`}</span>
          </div> : <div className="space-y-2">
            <p className="flex flex-wrap items-center gap-2">Change <ModeChip mode={rule.mode} /> <i className="ri-arrow-right-line" aria-hidden="true" /> <ModeChip mode={toMode} /></p>
            {toMode === "block" && rule.toFix ? <p className="text-xs text-foreground-700">{rule.toFix} old record{rule.toFix === 1 ? "" : "s"} on the To fix list keep working; new actions on them will need everything first.</p> : null}
            <label className="block"><span className="mb-1 block text-xs font-semibold text-foreground-700">Why (10 letters or more)</span>
              <textarea rows={3} maxLength={1000} value={reason} onChange={(e) => setReason(e.target.value)} className={`${input} w-full py-2`} data-testid="rule-ask-reason" /></label>
            <div className="flex flex-wrap gap-2">
              <button type="button" className={primary} disabled={busy || reason.trim().length < 10} onClick={() => void ask()} data-testid="rule-ask-send">Send to the CEO</button>
              <button type="button" className={secondary} disabled={busy} onClick={() => setAsking(false)}>Cancel</button>
            </div>
            {reason.trim().length < 10 ? <p className="text-xs text-foreground-500">Write why first.</p> : null}
            {askError ? <p role="alert" className="text-sm text-red-700">{askError}</p> : null}
          </div>}
        </div>

        {error ? <p role="alert" className="text-red-700">{error}</p> : !detail ? <LoadingState variant="panel" label="Loading the rule" /> : <>
          <section data-testid="rule-to-fix">
            <h3 className="font-semibold text-foreground-950">To fix ({detail.toFix.length})</h3>
            <p className="text-xs text-foreground-600">Old records this rule would stop now. They keep working; fix each from its link.</p>
            {!detail.toFix.length ? <p className="mt-2 text-foreground-600">Nothing to fix.</p> : <ul className="mt-2 divide-y divide-background-100 rounded-lg border border-background-200">{detail.toFix.map((f) => (
              <li key={f.id} className="flex flex-wrap items-center justify-between gap-2 p-2.5">
                <span><b className="font-medium text-foreground-950">{f.label || f.id}</b><span className="block text-xs text-foreground-600">Missing: {f.missing.map((m) => m.label).join(", ")}</span></span>
                {f.fix?.kind === "visa_steps" ? <button type="button" className={secondary} onClick={() => setVisaTask(f.fix?.kind === "visa_steps" ? f.fix.taskId : null)}>Add now</button>
                  : <Link to={f.link} className="text-sm font-medium text-primary-700 underline">Fix it</Link>}
              </li>))}</ul>}
          </section>
          <section data-testid="rule-history">
            <h3 className="font-semibold text-foreground-950">History</h3>
            <ul className="mt-2 space-y-1.5">{detail.versions.map((v) => (
              <li key={v.no} className="rounded-lg bg-background-100 px-3 py-2"><b>Version {v.no}</b>: <ModeChip mode={v.mode} /> from {timeText(v.from)}{v.by ? `, signed by ${v.by}` : ""}{v.note ? ` · ${v.note}` : ""}</li>))}</ul>
            {detail.requests.length ? <ul className="mt-3 space-y-1.5">{detail.requests.map((q) => (
              <li key={q.id} className="text-xs text-foreground-700">{dayText(q.at)}: {q.by} asked {modeText(q.fromMode)} to {modeText(q.toMode)} ({q.reason}) · {q.state === "waiting" ? "waiting for the CEO" : q.state === "signed" ? `signed by ${q.decidedBy}` : `sent back by ${q.decidedBy}${q.note ? `: ${q.note}` : ""}`}</li>))}</ul> : null}
          </section>
        </>}
      </div>
      {visaTask ? <VisaStepsDrawer taskId={visaTask} onClose={() => { setVisaTask(null); void load(); }} /> : null}
    </Drawer>
  );
}
