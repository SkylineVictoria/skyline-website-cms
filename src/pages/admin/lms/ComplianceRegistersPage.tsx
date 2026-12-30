/**
 * COMPLIANCE-REGISTERS (owner 2026-12-22, "implement all so no exception happen"): one register for the National Code matters with a
 * statutory clock: complaints and appeals (Std 10), transfer-release requests (Std 7), course progress / attendance interventions (Std 8)
 * and provider suspension / cancellation notices (Std 9). The database sets each due date and appeal period (working days); this screen
 * records, lists and decides them. Overdue open cases show on Compliance › Compliance check.
 */
import { brandText } from "@/lib/brandText";
import { useCallback, useEffect, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { supabase } from "@/pages/admin/lib/supabase";
import Drawer from "@/components/ui/Drawer";
import DatePicker from "@/components/ui/DatePicker";
import { melDay } from "@/lib/annualReports";
import AssessmentValidationsCard from "./AssessmentValidationsCard";

type Kind = "complaint" | "appeal" | "transfer_release" | "intervention" | "provider_notice" | "data_breach" | "privacy_request" | "critical_incident";
interface Case {
  id: string; kind: Kind; student_id: string | null; summary: string; opened_on: string; due_on: string | null; status: string;
  decided_on: string | null; outcome: string | null; outcome_note: string | null; appeal_until: string | null;
  prisms_reported_on: string | null; external_referral: boolean; oaic_notified_on?: string | null; people_notified_on?: string | null;
}
interface Student { id: string; first_name: string | null; last_name: string | null; student_number: string | null }

// rule-policy: regulatory compliance-registers 2026-12-22 owner (COMPLIANCE-REGISTERS): the National Code registers and the outcomes each can have; source https://www.education.gov.au/esos-framework; no configurable value.
const KINDS: { id: Kind; label: string; one: string; outcomes: [string, string][] }[] = [
  { id: "complaint", label: "Complaints", one: "complaint", outcomes: [["upheld", "Upheld"], ["not_upheld", "Not upheld"], ["resolved", "Resolved"], ["withdrawn", "Withdrawn"]] },
  { id: "appeal", label: "Appeals", one: "appeal", outcomes: [["upheld", "Upheld"], ["not_upheld", "Not upheld"], ["withdrawn", "Withdrawn"]] },
  { id: "transfer_release", label: "Transfer releases", one: "transfer-release request", outcomes: [["release_granted", "Release granted"], ["release_refused", "Release refused"], ["withdrawn", "Withdrawn"]] },
  { id: "intervention", label: "Interventions", one: "intervention", outcomes: [["resolved", "Back on track"], ["reported", "Reported in PRISMS"], ["not_reported", "Not reported"]] },
  { id: "provider_notice", label: "Provider notices", one: "suspension / cancellation notice", outcomes: [["reported", "Took effect, reported"], ["not_reported", "Not proceeded"], ["withdrawn", "Withdrawn"]] },
  // rule-policy: regulatory overseas-student-support 2026-12-23 owner (OVERSEAS-STUDENT-SUPPORT): critical incidents and the action taken are kept on record (National Code Std 6.8, https://www.legislation.gov.au/F2017L01182/latest/text); no configurable value.
  { id: "critical_incident", label: "Critical incidents", one: "critical incident", outcomes: [["resolved", "Resolved: action taken written below"]] },
  // rule-policy: technical privacy-registers 2026-12-22 owner (PRIVACY-REGISTERS): register labels and display; no configurable value.
  { id: "data_breach", label: "Data breaches", one: "suspected data breach", outcomes: [["breach_notified", "Notifiable: OAIC and the people affected told"], ["breach_not_eligible", "Assessed: not notifiable"]] },
  { id: "privacy_request", label: "Privacy requests", one: "privacy request", outcomes: [["request_met", "Access given or details corrected"], ["request_refused", "Refused, with written reasons"], ["withdrawn", "Withdrawn"]] },
];
// COMPLIANCE-MODULE section 5: complaints and appeals are kept in Compliance › Registers; this page keeps the other matters.
const SHOWN = KINDS.filter((k) => k.id !== "complaint" && k.id !== "appeal");
// rule-policy: regulatory privacy-registers 2026-12-22 owner (PRIVACY-REGISTERS): the matters under the Privacy Act (30 calendar days, no National Code appeal); source https://www.oaic.gov.au/privacy/notifiable-data-breaches; no configurable value.
const PRIVACY_KINDS: Kind[] = ["data_breach", "privacy_request"];
const name = (s?: Student) => s ? `${s.first_name ?? ""} ${s.last_name ?? ""}`.trim() + (s.student_number ? ` (${s.student_number})` : "") : "—";
const box = "w-full rounded-lg border border-background-300 px-3 py-2 text-sm";

export default function ComplianceRegistersPage() {
  const today = melDay(new Date().toISOString());
  const navigate = useNavigate();
  const [kind, setKind] = useState<Kind>("transfer_release");
  const [cases, setCases] = useState<Case[]>([]);
  const [students, setStudents] = useState<Record<string, Student>>({});
  const [error, setError] = useState("");
  const [adding, setAdding] = useState(false);
  const [deciding, setDeciding] = useState<Case | null>(null);
  // COMPLIANCE-MODULE section 3: a case opened from Compliance › Calendar (?case=<id>) shows its register with the case marked.
  const focus = useSearchParams()[0].get("case");
  useEffect(() => {
    const c = focus ? cases.find((x) => x.id === focus) : undefined;
    if (!c) return;
    // COMPLIANCE-MODULE section 5: complaints and appeals moved to Compliance › Registers; an old link opens the case there.
    if (c.kind === "complaint" || c.kind === "appeal") { navigate(`/admin/compliance?tab=registers&reg=complaints&open=case:${c.id}`, { replace: true }); return; }
    setKind(c.kind);
    requestAnimationFrame(() => document.querySelector(`[data-case-id="${focus}"]`)?.scrollIntoView({ block: "center" }));
  }, [focus, cases, navigate]);

  const load = useCallback(async () => {
    // rule-policy: technical compliance-registers 2026-12-22 owner (COMPLIANCE-REGISTERS): display / design data; no configurable value.
    const { data, error: e } = await supabase.from("compliance_cases").select("*").order("opened_on", { ascending: false }).limit(1000);
    if (e) { setError(e.message); return; }
    const rows = (data ?? []) as Case[];
    setCases(rows);
    const ids = [...new Set(rows.map((r) => r.student_id).filter(Boolean))] as string[];
    if (ids.length) {
      // rule-policy: technical compliance-registers 2026-12-22 owner (COMPLIANCE-REGISTERS): display / design data; no configurable value.
      const { data: st } = await supabase.from("enrollment_students").select("id,first_name,last_name,student_number").in("id", ids.slice(0, 500));
      setStudents(Object.fromEntries(((st ?? []) as Student[]).map((s) => [s.id, s])));
    }
  }, []);
  useEffect(() => { void load(); }, [load]);

  const spec = SHOWN.find((k) => k.id === kind) ?? SHOWN[0];
  const list = cases.filter((c) => c.kind === kind);
  // rule-policy: technical compliance-registers 2026-12-22 owner (COMPLIANCE-REGISTERS): an open case past its due date is overdue; no configurable value.
  const overdue = (c: Case) => c.status === "open" && !!c.due_on && c.due_on < today;
  return <div className="mx-auto max-w-[1300px] space-y-4 pb-12" data-testid="compliance-registers">
    <header className="flex flex-wrap items-end justify-between gap-2">
      <div>
        <h1 className="font-heading text-2xl font-bold text-foreground-950">Complaints, privacy and notices</h1>
        {/* // rule-policy: technical privacy-registers 2026-12-22 owner (PRIVACY-REGISTERS): register labels and display; no configurable value. */}
        <p className="text-sm text-foreground-500">{brandText("Skyline sets the due dates and the 20-working-day appeal periods from the National Code, and the 30 days for data breaches and privacy requests. Record each case when it starts.")}</p>
      </div>
      <button type="button" data-testid="case-add" onClick={() => setAdding(true)} className="rounded-lg bg-primary-600 px-4 py-2 text-sm font-semibold text-white hover:bg-primary-700"><i className="ri-add-line mr-1" />Record a {spec.one}</button>
    </header>
    {error ? <p role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p> : null}
    <nav className="flex flex-wrap gap-2">
      {/* // rule-policy: technical compliance-registers 2026-12-22 owner (COMPLIANCE-REGISTERS): display / design data; no configurable value. */}
      {SHOWN.map((k) => { const n = cases.filter((c) => c.kind === k.id && overdue(c)).length; const open = cases.filter((c) => c.kind === k.id && c.status === "open").length; return <button key={k.id} type="button" data-testid={`case-tab-${k.id}`} onClick={() => setKind(k.id)}
        className={`rounded-full px-3 py-1 text-sm font-semibold ${kind === k.id ? "bg-primary-600 text-white" : "border border-background-300 bg-white text-foreground-800 hover:bg-background-100"}`}>
        {k.label} {open ? <span className="ml-1 text-xs opacity-80">{open} open</span> : null}{n ? <span className="ml-1 rounded-full bg-red-600 px-1.5 text-xs text-white">{n} overdue</span> : null}</button>; })}
    </nav>
    {list.length ? <ul className="divide-y divide-background-100 rounded-xl border border-background-200 bg-white">
      {list.map((c) => <li key={c.id} data-testid="case-row" data-case-id={c.id} className={`flex flex-wrap items-start gap-3 px-4 py-3 ${c.id === focus ? "bg-primary-50 ring-2 ring-inset ring-primary-400" : ""}`}>
        {/* // rule-policy: technical compliance-registers 2026-12-22 owner (COMPLIANCE-REGISTERS): display / design data; no configurable value. */}
        <span className={`mt-0.5 w-24 shrink-0 rounded-full px-2 py-0.5 text-center text-xs font-semibold ${overdue(c) ? "bg-red-100 text-red-800" : c.status === "open" ? "bg-amber-100 text-amber-800" : "bg-emerald-100 text-emerald-800"}`}>{overdue(c) ? "Overdue" : c.status === "open" ? "Open" : "Decided"}</span>
        <div className="min-w-0 flex-1 text-sm">
          <p className="font-semibold text-foreground-950">{!c.student_id && PRIVACY_KINDS.includes(c.kind) ? spec.one[0].toUpperCase() + spec.one.slice(1) : name(students[c.student_id ?? ""])}</p>
          <p className="text-foreground-700">{c.summary}</p>
          {/* // rule-policy: technical compliance-registers 2026-12-22 owner (COMPLIANCE-REGISTERS): display / design data; no configurable value. */}
          <p className="text-xs text-foreground-500">Opened {c.opened_on}{c.status === "open" && c.due_on ? ` · decide by ${c.due_on}` : ""}
            {c.decided_on ? ` · decided ${c.decided_on}: ${spec.outcomes.find(([v]) => v === c.outcome)?.[1] ?? c.outcome}` : ""}
            {c.appeal_until ? ` · appeal until ${c.appeal_until}` : ""}{c.prisms_reported_on ? ` · PRISMS ${c.prisms_reported_on}` : ""}{c.external_referral ? " · referred externally" : ""}{c.oaic_notified_on ? ` · OAIC told ${c.oaic_notified_on}` : ""}{c.people_notified_on ? ` · people told ${c.people_notified_on}` : ""}</p>
        </div>
        {/* // rule-policy: technical compliance-registers 2026-12-22 owner (COMPLIANCE-REGISTERS): display / design data; no configurable value. */}
        {c.status === "open" ? <button type="button" data-testid="case-decide" onClick={() => setDeciding(c)} className="shrink-0 rounded-lg border border-primary-300 px-3 py-1.5 text-xs font-semibold text-primary-700 hover:bg-primary-50">Record decision</button> : null}
      </li>)}
    </ul> : <p className="rounded-xl border border-dashed border-background-300 bg-white px-4 py-6 text-center text-sm text-foreground-500">No {spec.label.toLowerCase()} recorded.</p>}
    {adding ? <AddCase kind={kind} spec={spec} today={today} onClose={() => setAdding(false)} onSaved={() => { setAdding(false); void load(); }} /> : null}
    {deciding ? <Decide c={deciding} spec={spec} today={today} onClose={() => setDeciding(null)} onSaved={() => { setDeciding(null); void load(); }} /> : null}
    <p className="rounded-xl border border-background-200 bg-white px-4 py-3 text-sm text-foreground-700" data-testid="moved-to-compliance">Complaints and appeals, risks, improvements and conflicts of interest are now in{" "}
      <button type="button" className="font-semibold text-primary-700 underline" onClick={() => navigate("/admin/compliance?tab=registers")}>Compliance › Registers</button>.</p>
    <AssessmentValidationsCard />
  </div>;
}

function AddCase({ kind, spec, today, onClose, onSaved }: { kind: Kind; spec: (typeof KINDS)[number]; today: string; onClose: () => void; onSaved: () => void }) {
  const [q, setQ] = useState("");
  const [found, setFound] = useState<Student[]>([]);
  const [student, setStudent] = useState<Student | null>(null);
  const [summary, setSummary] = useState("");
  const [opened, setOpened] = useState(today);
  const [error, setError] = useState("");
  useEffect(() => {
    const t = q.trim().replace(/[%,()]/g, "");
    if (t.length < 2) { setFound([]); return; }
    // rule-policy: technical compliance-registers 2026-12-22 owner (COMPLIANCE-REGISTERS): display / design data; no configurable value.
    const h = window.setTimeout(() => { void supabase.from("enrollment_students").select("id,first_name,last_name,student_number")
      // rule-policy: technical compliance-registers 2026-12-22 owner (COMPLIANCE-REGISTERS): display / design data; no configurable value.
      .or(`first_name.ilike.%${t}%,last_name.ilike.%${t}%,student_number.ilike.%${t}%`).limit(8).then(({ data }) => setFound((data ?? []) as Student[])); }, 250);
    return () => window.clearTimeout(h);
  }, [q]);
  const save = async () => {
    const { error: e } = await supabase.from("compliance_cases").insert({ kind, student_id: student?.id ?? null, summary: summary.trim(), opened_on: opened });
    if (e) setError(e.message); else onSaved();
  };
  return <Drawer title={`Record a ${spec.one}`} onClose={onClose} width="narrow" testId="case-add-drawer">
    <div className="space-y-3 text-sm">
      <label className="block font-semibold">{PRIVACY_KINDS.includes(kind) ? "Student (if it is about one)" : "Student"}
        {student ? <div className="mt-1 flex items-center justify-between rounded-lg border border-background-300 px-3 py-2 font-normal">{name(student)}<button type="button" className="text-xs text-primary-700" onClick={() => setStudent(null)}>Change</button></div>
          : <><input className={`${box} mt-1 font-normal`} placeholder="Search name or student number" value={q} onChange={(e) => setQ(e.target.value)} />
            {found.map((s) => <button key={s.id} type="button" className="block w-full rounded px-3 py-1.5 text-left font-normal hover:bg-background-100" onClick={() => setStudent(s)}>{name(s)}</button>)}</>}
      </label>
      <label className="block font-semibold">What it is about
        {/* // rule-policy: technical compliance-registers 2026-12-22 owner (COMPLIANCE-REGISTERS): display / design data; no configurable value. */}
        <textarea className={`${box} mt-1 font-normal`} rows={4} maxLength={2000} value={summary} onChange={(e) => setSummary(e.target.value)} />
      </label>
      <label className="block font-semibold">{kind === "data_breach" ? "First suspected on" : "Received / started on"}
        {/* // rule-policy: technical compliance-registers 2026-12-22 owner (COMPLIANCE-REGISTERS): display / design data; no configurable value. */}
        <DatePicker className={`${box} mt-1 font-normal`} max={today} required value={opened} onChange={(e) => setOpened(e.target.value)} />
      </label>
      <p className="text-xs text-foreground-500">{brandText("Skyline sets the date it must be decided by.")}</p>
      {error ? <p role="alert" className="text-red-700">{error}</p> : null}
      <button type="button" data-testid="case-save" disabled={summary.trim().length < 3 || !opened} onClick={() => void save()} className="rounded-lg bg-primary-600 px-4 py-2 font-semibold text-white hover:bg-primary-700 disabled:opacity-50">Save</button>
    </div>
  </Drawer>;
}

function Decide({ c, spec, today, onClose, onSaved }: { c: Case; spec: (typeof KINDS)[number]; today: string; onClose: () => void; onSaved: () => void }) {
  const [outcome, setOutcome] = useState("");
  const [on, setOn] = useState(today);
  const [note, setNote] = useState("");
  const [prisms, setPrisms] = useState("");
  const [external, setExternal] = useState(false);
  const [oaic, setOaic] = useState("");
  const [people, setPeople] = useState("");
  const [error, setError] = useState("");
  const privacy = PRIVACY_KINDS.includes(c.kind);
  // rule-policy: regulatory privacy-registers 2026-12-22 owner (PRIVACY-REGISTERS): reasons for a refusal or a breach not notified, and the OAIC date of a notified one (the database refuses without them); source https://www.oaic.gov.au/privacy/notifiable-data-breaches; no configurable value.
  const needsReason = outcome === "breach_not_eligible" || outcome === "request_refused", notified = outcome === "breach_notified";
  const missing = (needsReason && note.trim().length < 3) || (notified && !oaic);
  const save = async () => {
    const dates = notified ? { oaic_notified_on: oaic || null, people_notified_on: people || null } : {};
    const { error: e } = await supabase.from("compliance_cases").update({ outcome, decided_on: on, outcome_note: note.trim() || null, prisms_reported_on: prisms || null, external_referral: external, ...dates }).eq("id", c.id);
    if (e) setError(e.message); else onSaved();
  };
  return <Drawer title="Record the decision" onClose={onClose} width="narrow" testId="case-decide-drawer">
    <div className="space-y-3 text-sm">
      <p className="text-foreground-700">{c.summary}</p>
      <fieldset className="space-y-1"><legend className="font-semibold">Outcome</legend>
        {spec.outcomes.map(([v, l]) => <label key={v} className="flex items-center gap-2"><input type="radio" name="outcome" checked={outcome === v} onChange={() => setOutcome(v)} />{l}</label>)}
      </fieldset>
      <label className="block font-semibold">{c.kind === "data_breach" ? "Assessment finished on" : "Decided on (written outcome given)"}
        {/* // rule-policy: technical compliance-registers 2026-12-22 owner (COMPLIANCE-REGISTERS): display / design data; no configurable value. */}
        <DatePicker className={`${box} mt-1 font-normal`} min={c.opened_on} max={today} required value={on} onChange={(e) => setOn(e.target.value)} />
      </label>
      <label className="block font-semibold">{privacy ? `Reasons and what was done${needsReason ? "" : " (optional)"}` : "Reasons given to the student (optional)"}
        {/* // rule-policy: technical compliance-registers 2026-12-22 owner (COMPLIANCE-REGISTERS): display / design data; no configurable value. */}
        <textarea className={`${box} mt-1 font-normal`} rows={3} maxLength={2000} value={note} onChange={(e) => setNote(e.target.value)} />
      </label>
      {notified ? <>
        {/* // rule-policy: technical privacy-registers 2026-12-22 owner (PRIVACY-REGISTERS): register labels and display; no configurable value. */}
        <label className="block font-semibold">OAIC notified on<DatePicker className={`${box} mt-1 font-normal`} min={c.opened_on} max={today} required value={oaic} onChange={(e) => setOaic(e.target.value)} /></label>
        <label className="block font-semibold">People affected told on<DatePicker className={`${box} mt-1 font-normal`} min={c.opened_on} max={today} value={people} onChange={(e) => setPeople(e.target.value)} /></label>
      </> : null}
      {outcome === "reported" ? <label className="block font-semibold">Reported in PRISMS on
        <DatePicker className={`${box} mt-1 font-normal`} min={c.opened_on} max={today} value={prisms} onChange={(e) => setPrisms(e.target.value)} />
      </label> : null}
      {c.kind === "complaint" || c.kind === "appeal" ? <label className="flex items-center gap-2"><input type="checkbox" checked={external} onChange={(e) => setExternal(e.target.checked)} />Student referred to the external appeal (Overseas Students Ombudsman)</label> : null}
      {/* // rule-policy: technical compliance-registers 2026-12-22 owner (COMPLIANCE-REGISTERS): display / design data; no configurable value. */}
      <p className="text-xs text-foreground-500">{c.kind === "data_breach" ? "A breach likely to cause serious harm must be reported to the OAIC and the people affected as soon as practicable; do not wait for the 30 days." : c.kind === "privacy_request" ? "A refusal needs written reasons and must tell the person they can complain to the OAIC." : brandText("A refusal or report gives the student 20 working days to appeal; Skyline works out the date.")}</p>
      {error ? <p role="alert" className="text-red-700">{error}</p> : null}
      <button type="button" data-testid="case-decide-save" disabled={!outcome || !on || missing} onClick={() => void save()} className="rounded-lg bg-primary-600 px-4 py-2 font-semibold text-white hover:bg-primary-700 disabled:opacity-50">Save decision</button>
    </div>
  </Drawer>;
}
