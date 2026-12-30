/**
 * COMPLIANCE-MODULE section 8 (owner 2026-12-23): Compliance › More (?tab=more&more=<register>): training and assessment strategies,
 * industry engagement, marketing review, workforce plan and governance meetings. Each list has search, a state filter, a count and empty /
 * loading / error + Try again; a record opens in its drawer (?open=<kind>:<id>, new: <kind>:new) with "Discard changes?" inside, its file and
 * its history. Admins and RTO Managers keep the registers, the CEO reads and approves strategies with a signature, Switch view is read-only.
 */
import { brandText } from "@/lib/brandText";
import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { useSearchParams } from "react-router-dom";
import Drawer from "@/components/ui/Drawer";
import DatePicker from "@/components/ui/DatePicker";
import LoadingState from "@/components/ui/LoadingState";
import SignatureInput from "@/components/signing/SignatureInput";
import { announceDataChanged, useDataChanged } from "@/lib/liveData";
import { mySavedSignature } from "@/lib/compliancePolicies";
import { supabase } from "@/pages/admin/lib/supabase";
import {
  DELIVERY, FILTERS, HOW, ITEM_KINDS, MORE_REGS, actionWhy, approveWhy, blankForm, fileProblem, formOf, formWhy, gapOf, kindOfReg, label, matchesFilter, moreEditReason,
  parseMoreOpen, payload, regOf, regOfKind, rowSearch, rowState, type ActionRow, type MoreForm, type MoreKind, type MoreRow,
} from "@/lib/complianceMore";
import { Discard, Facts, Field, FormDrawer, History } from "./RegistersTab";
import type { Access } from "./PoliciesTab";

type Course = { id: string; code: string | null; name: string | null };
type Data = { rows: MoreRow[]; actions: ActionRow[]; courses: Course[] };
const COLS = "id,kind,on_date,plan_year,course_id,course_version,course_ids,cohort,delivery_mode,duration,resources,trainers,assessment,engagement_ids,state,approver_name,approved_on,organisation,person,how,what_said,what_changed,item_kind,item,result,fix_note,fixed_on,students_expected,trainers_needed,trainers_available,gap,action,attendees,decisions,file_path,file_name,created_at";
const fmt = (d: string | null | undefined) => d ? new Date(`${d.slice(0, 10)}T00:00:00`).toLocaleDateString("en-AU", { day: "numeric", month: "short", year: "numeric" }) : "—";
const melToday = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Australia/Melbourne" }).format(new Date());
const input = "min-h-[44px] w-full rounded-lg border border-background-300 bg-white px-3 text-sm";
const area = "w-full rounded-lg border border-background-300 bg-white px-3 py-2 text-sm";
const btn = "min-h-[44px] rounded-lg px-4 text-sm font-semibold disabled:cursor-not-allowed";
const primary = `${btn} bg-primary-600 text-white hover:bg-primary-700 disabled:bg-primary-200`;
const secondary = `${btn} border border-background-300 bg-white text-foreground-900 disabled:text-foreground-400`;

async function rpc<T>(fn: string, args: Record<string, unknown>): Promise<{ data?: T; error?: string }> {
  const { data, error } = await supabase.rpc(fn, args);
  if (error) return { error: error.message };
  announceDataChanged();
  return { data: data as T };
}

export default function MoreTab({ access, open, onOpen, onClose }: { access: Access; open: string | null; onOpen: (v: string) => void; onClose: () => void }) {
  const [params, setParams] = useSearchParams();
  const today = melToday();
  const reg = regOf(params.get("more"));
  const kind = kindOfReg(reg);
  const meta = MORE_REGS.find((r) => r.id === reg)!;
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState("");
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState("all");
  const load = useCallback(async () => {
    const [r, a, c] = await Promise.all([
      supabase.from("compliance_more_records").select(COLS).order("created_at", { ascending: false }).limit(2000),
      supabase.from("compliance_meeting_actions").select("id,meeting_id,action,owner_name,due_on,done_on,done_by_name").order("due_on").limit(5000),
      supabase.from("cms_courses").select("id,code,name").is("archived_at", null).order("code"),
    ]);
    const e = r.error ?? a.error ?? c.error;
    if (e) { setError(e.message || "The registers could not be loaded."); return; }
    setData({ rows: (r.data ?? []) as MoreRow[], actions: (a.data ?? []) as ActionRow[], courses: (c.data ?? []) as Course[] }); setError("");
  }, []);
  useEffect(() => { void load(); }, [load]);
  useDataChanged(load);
  const course = useCallback((id: string | null) => { const c = data?.courses.find((x) => x.id === id); return c ? `${c.code ?? ""} ${c.name ?? ""}`.trim() : id ?? ""; }, [data]);
  const setReg = (r: string) => { setFilter("all"); setSearch(""); setParams((p) => { const n = new URLSearchParams(p); n.set("more", r); n.delete("open"); return n; }); };
  const openSaved = (value: string) => setParams((p) => { const n = new URLSearchParams(p); n.set("open", value); return n; }, { replace: true, state: { complianceDrawer: true } });
  const all = useMemo(() => (data?.rows ?? []).filter((r) => r.kind === kind), [data, kind]);
  const shown = useMemo(() => all.filter((r) => matchesFilter(rowState(r, data?.actions ?? [], today), filter) && (!search.trim() || rowSearch(r, course).includes(search.trim().toLowerCase()))), [all, data, filter, search, today, course]);
  const why = moreEditReason(access);
  const p = parseMoreOpen(open);
  // A direct link to another register's record shows that register.
  useEffect(() => { if (p && regOfKind(p.kind) !== reg) setParams((x) => { const n = new URLSearchParams(x); n.set("more", regOfKind(p.kind)!); return n; }, { replace: true, state: { complianceDrawer: true } }); }, [p, reg, setParams]);

  return <div className="space-y-4" data-testid="more-tab">
    <div className="flex flex-wrap gap-2" role="tablist" aria-label="Registers" data-testid="more-regs">
      {MORE_REGS.map((r) => <button key={r.id} type="button" role="tab" aria-selected={r.id === reg} onClick={() => setReg(r.id)} data-testid={`more-reg-${r.id}`}
        className={`min-h-[40px] rounded-full border px-3 text-sm ${r.id === reg ? "border-primary-600 bg-primary-50 font-semibold text-primary-800" : "border-background-300 bg-white text-foreground-700"}`}>{r.label}</button>)}
    </div>
    <div className="flex flex-wrap items-end justify-between gap-2">
      <div><h2 className="font-heading text-lg font-bold text-foreground-950">{meta.label}</h2><p className="text-sm text-foreground-600">{meta.hint}</p></div>
      <button type="button" className={primary} disabled={Boolean(why)} title={why || undefined} onClick={() => onOpen(`${kind}:new`)} data-testid="more-add">{meta.add}</button>
    </div>
    {why ? <p className="text-xs text-foreground-500" data-testid="more-why">{why}</p> : null}
    {error ? <div role="alert" className="flex flex-wrap items-center gap-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700" data-testid="more-error">{error}
      <button type="button" onClick={() => void load()} className="rounded-md border border-red-300 bg-white px-3 py-1 font-semibold">Try again</button></div> : null}
    <div className="flex flex-wrap gap-2">
      <input type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search" aria-label="Search" className={`${input.replace("w-full", "w-full sm:w-72")}`} data-testid="more-search" />
      <select value={filter} onChange={(e) => setFilter(e.target.value)} aria-label="State" className={`${input.replace("w-full", "w-auto")}`} data-testid="more-state">{FILTERS[kind].map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
      <span className="self-center text-sm text-foreground-600" data-testid="more-count">{shown.length} of {all.length}</span>
    </div>
    {!data && !error ? <LoadingState variant="panel" label="Loading the register" />
      : data && !all.length ? <p className="rounded-xl border border-dashed border-background-300 bg-white p-6 text-center text-sm text-foreground-600" data-testid="more-empty">Nothing recorded yet.{why ? "" : ` Use ${meta.add} to add the first one.`}</p>
      : data && !shown.length ? <p className="rounded-xl border border-dashed border-background-300 bg-white p-6 text-center text-sm text-foreground-600" data-testid="more-empty">Nothing matches the search and state.</p>
      : data ? <ul className="divide-y divide-background-100 rounded-xl border border-background-200 bg-white" data-testid="more-list">{shown.map((r) => { const s = rowState(r, data.actions, today); return <li key={r.id}>
        <button type="button" onClick={() => onOpen(`${kind}:${r.id}`)} className="flex w-full flex-wrap items-start gap-3 px-4 py-3 text-left hover:bg-background-50" data-testid="more-row">
          <span className={`mt-0.5 shrink-0 rounded-full px-2 py-0.5 text-xs font-semibold ${s.chip}`}>{s.label}</span>
          <span className="min-w-0 flex-1 basis-48 text-sm"><span className="block font-semibold text-foreground-950">{titleOf(r, course)}</span><span className="block truncate text-foreground-600">{subOf(r, course, data.actions)}</span></span>
          <span className="w-full text-xs text-foreground-600 sm:w-auto sm:text-right">{dateOf(r)}</span>
        </button></li>; })}</ul> : null}

    {p && data ? (p.mode === "new" ? <RecordForm kind={p.kind} data={data} access={access} today={today} course={course} onClose={onClose} onSaved={(id) => openSaved(`${p.kind}:${id}`)} />
      : (() => { const r = data.rows.find((x) => x.id === p.id && x.kind === p.kind); return r ? <RecordDrawer key={r.id} r={r} data={data} access={access} today={today} course={course} onOpen={onOpen} onClose={onClose} />
        : <Drawer title="Not found" onClose={onClose} width="narrow" testId="more-missing"><p className="text-sm text-foreground-700">This record is not in the register, or it is not shown to you.</p></Drawer>; })()) : null}
    {p && !data && !error ? <Drawer title="Loading" onClose={onClose} width="narrow" testId="more-loading"><LoadingState variant="panel" label="Loading" /></Drawer> : null}
  </div>;
}

function titleOf(r: MoreRow, course: (id: string | null) => string): string {
  if (r.kind === "tas") return `${course(r.course_id)} · version ${r.course_version}`;
  if (r.kind === "engagement") return `${r.organisation}${r.person ? ` · ${r.person}` : ""}`;
  if (r.kind === "marketing") return `${label(ITEM_KINDS, r.item_kind)}: ${r.item}`;
  if (r.kind === "workforce") return `${r.plan_year} · ${course(r.course_id)}`;
  return `Meeting of ${fmt(r.on_date)}`;
}
function subOf(r: MoreRow, course: (id: string | null) => string, actions: ActionRow[]): string {
  if (r.kind === "tas") return `${label(DELIVERY, r.delivery_mode)}${r.approved_on ? ` · approved ${fmt(r.approved_on)} by ${r.approver_name}` : ""}`;
  if (r.kind === "engagement") return `${label(HOW, r.how)} · ${(r.course_ids ?? []).map(course).join(", ") || "All courses"}`;
  if (r.kind === "marketing") return r.result === "ok" ? "Found OK" : `${r.fix_note ?? ""}${r.fixed_on ? ` · fixed ${fmt(r.fixed_on)}` : ""}`;
  if (r.kind === "workforce") return `${r.students_expected} students · ${r.trainers_needed} trainers needed, ${r.trainers_available} available`;
  const n = actions.filter((a) => a.meeting_id === r.id).length;
  return `${r.attendees ?? ""} · ${n} action${n === 1 ? "" : "s"}`;
}
const dateOf = (r: MoreRow) => r.kind === "tas" ? `Added ${fmt(r.created_at)}` : r.kind === "workforce" ? `Year ${r.plan_year}` : fmt(r.on_date);

function CoursePicker({ value, courses, onChange, testId }: { value: string; courses: Course[]; onChange: (v: string) => void; testId: string }) {
  return <select className={input} value={value} onChange={(e) => onChange(e.target.value)} data-testid={testId}><option value="">Choose…</option>{courses.map((c) => <option key={c.id} value={c.id}>{c.code} {c.name}</option>)}</select>;
}
function MultiPick({ options, value, onChange, testId, empty }: { options: [string, string][]; value: string[]; onChange: (v: string[]) => void; testId: string; empty: string }) {
  if (!options.length) return <p className="text-xs text-foreground-500">{empty}</p>;
  return <div className="max-h-48 space-y-1 overflow-y-auto rounded-lg border border-background-200 bg-white p-2" data-testid={testId}>
    {options.map(([id, l]) => <label key={id} className="flex items-start gap-2"><input type="checkbox" className="mt-1" checked={value.includes(id)} onChange={() => onChange(value.includes(id) ? value.filter((x) => x !== id) : [...value, id])} /><span>{l}</span></label>)}
  </div>;
}

function Fields({ kind, f, setF, data, today, hint }: { kind: MoreKind; f: MoreForm; setF: (f: MoreForm) => void; data: Data; today: string; hint: number | null }) {
  const t = (k: keyof MoreForm) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  const eng = data.rows.filter((r) => r.kind === "engagement").map((r) => [r.id, `${fmt(r.on_date)} · ${r.organisation}`] as [string, string]);
  const courseOpts = data.courses.map((c) => [c.id, `${c.code ?? ""} ${c.name ?? ""}`.trim()] as [string, string]);
  if (kind === "tas") return <>
    <Field label="Course"><CoursePicker value={f.courseId} courses={data.courses} onChange={(v) => setF({ ...f, courseId: v })} testId="more-course" /></Field>
    <Field label="Course version" hint="As on training.gov.au, e.g. release 2."><input className={input} maxLength={40} value={f.version} onChange={t("version")} data-testid="more-version" /></Field>
    <Field label="Learner cohort"><textarea className={area} rows={2} maxLength={2000} value={f.cohort} onChange={t("cohort")} data-testid="more-cohort" /></Field>
    <Field label="Delivery mode"><select className={input} value={f.deliveryMode} onChange={t("deliveryMode")} data-testid="more-delivery"><option value="">Choose…</option>{DELIVERY.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></Field>
    <Field label="Duration and amount of training"><input className={input} maxLength={500} value={f.duration} onChange={t("duration")} data-testid="more-duration" /></Field>
    <Field label="Resources"><textarea className={area} rows={2} maxLength={4000} value={f.resources} onChange={t("resources")} data-testid="more-resources" /></Field>
    <Field label="Trainers"><textarea className={area} rows={2} maxLength={2000} value={f.trainers} onChange={t("trainers")} data-testid="more-trainers" /></Field>
    <Field label="Assessment"><textarea className={area} rows={3} maxLength={4000} value={f.assessment} onChange={t("assessment")} data-testid="more-assessment" /></Field>
    <Field label="Industry input" hint="Link the industry engagement records this strategy draws on."><MultiPick options={eng} value={f.engagementIds} onChange={(v) => setF({ ...f, engagementIds: v })} testId="more-engagements" empty="No industry engagement recorded yet." /></Field>
  </>;
  if (kind === "engagement") return <>
    <Field label="Date"><DatePicker className={input} max={today} value={f.onDate} onChange={(e) => setF({ ...f, onDate: e.target.value })} required /></Field>
    <Field label="Organisation"><input className={input} maxLength={200} value={f.organisation} onChange={t("organisation")} data-testid="more-org" /></Field>
    <Field label="Person (optional)"><input className={input} maxLength={200} value={f.person} onChange={t("person")} data-testid="more-person" /></Field>
    <Field label="How"><select className={input} value={f.how} onChange={t("how")} data-testid="more-how"><option value="">Choose…</option>{HOW.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></Field>
    <Field label="What they said"><textarea className={area} rows={3} maxLength={4000} value={f.whatSaid} onChange={t("whatSaid")} data-testid="more-said" /></Field>
    <Field label={brandText("What SLIT changed (optional)")}><textarea className={area} rows={2} maxLength={4000} value={f.whatChanged} onChange={t("whatChanged")} data-testid="more-changed" /></Field>
    <Field label="Courses it applies to" hint="None ticked = all courses."><MultiPick options={courseOpts} value={f.courseIds} onChange={(v) => setF({ ...f, courseIds: v })} testId="more-courses" empty="No course yet." /></Field>
  </>;
  if (kind === "marketing") return <>
    <Field label="Date"><DatePicker className={input} max={today} value={f.onDate} onChange={(e) => setF({ ...f, onDate: e.target.value })} required /></Field>
    <Field label="What was checked"><select className={input} value={f.itemKind} onChange={t("itemKind")} data-testid="more-itemkind"><option value="">Choose…</option>{ITEM_KINDS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></Field>
    <Field label="Which one" hint="The page address, ad, material or post."><input className={input} maxLength={500} value={f.item} onChange={t("item")} data-testid="more-item" /></Field>
    <fieldset className="space-y-1"><legend className="font-semibold">Found</legend>
      {[["ok", "OK"], ["fix", "To fix"]].map(([v, l]) => <label key={v} className="mr-4 inline-flex items-center gap-2"><input type="radio" name="result" checked={f.result === v} onChange={() => setF({ ...f, result: v })} data-testid={`more-result-${v}`} />{l}</label>)}
    </fieldset>
    {f.result === "fix" ? <>
      <Field label="What needs fixing"><textarea className={area} rows={2} maxLength={2000} value={f.fixNote} onChange={t("fixNote")} data-testid="more-fixnote" /></Field>
      <Field label="Fix done on (optional)" hint="On or after the review day."><DatePicker className={input} min={f.onDate} max={today} value={f.fixedOn} onChange={(e) => setF({ ...f, fixedOn: e.target.value })} /></Field>
    </> : null}
  </>;
  if (kind === "workforce") {
    const y = Number(today.slice(0, 4));
    return <>
      <Field label="Year"><select className={input} value={f.year} onChange={t("year")} data-testid="more-year">{[0, 1, 2, 3, 4, 5].map((i) => <option key={i} value={String(y + i)}>{y + i}</option>)}</select></Field>
      <Field label="Course"><CoursePicker value={f.courseId} courses={data.courses} onChange={(v) => setF({ ...f, courseId: v })} testId="more-course" /></Field>
      <Field label="Students expected"><input className={input} inputMode="numeric" value={f.studentsExpected} onChange={t("studentsExpected")} data-testid="more-students" /></Field>
      <Field label="Trainers needed"><input className={input} inputMode="numeric" value={f.trainersNeeded} onChange={t("trainersNeeded")} data-testid="more-needed" /></Field>
      <Field label="Trainers available" hint={hint === null ? undefined : `${hint} ${hint === 1 ? "person delivers" : "people deliver"} this course now.`}><input className={input} inputMode="numeric" value={f.trainersAvailable} onChange={t("trainersAvailable")} data-testid="more-available" /></Field>
      <p className="rounded-lg bg-background-100 p-3" data-testid="more-gap">Gap: <b>{gapOf(f)}</b> trainer{gapOf(f) === 1 ? "" : "s"}</p>
      <Field label={gapOf(f) > 0 ? "Action for the gap" : "Action (optional)"}><textarea className={area} rows={2} maxLength={2000} value={f.action} onChange={t("action")} data-testid="more-action" /></Field>
    </>;
  }
  return <>
    <Field label="Meeting date"><DatePicker className={input} value={f.onDate} onChange={(e) => setF({ ...f, onDate: e.target.value })} required /></Field>
    <Field label="Attendees"><textarea className={area} rows={2} maxLength={2000} value={f.attendees} onChange={t("attendees")} data-testid="more-attendees" /></Field>
    <Field label="Decisions (optional)"><textarea className={area} rows={3} maxLength={6000} value={f.decisions} onChange={t("decisions")} data-testid="more-decisions" /></Field>
    <p className="text-xs text-foreground-500">Add actions and the minutes file once the meeting is saved.</p>
  </>;
}

function useTrainerHint(kind: MoreKind, courseId: string) {
  const [hint, setHint] = useState<number | null>(null);
  useEffect(() => {
    if (kind !== "workforce" || !courseId) { setHint(null); return; }
    void supabase.rpc("compliance_more_course_trainers", { p_course: courseId }).then(({ data }) => setHint(typeof data === "number" ? data : null));
  }, [kind, courseId]);
  return hint;
}

function RecordForm({ kind, row, data, access, today, onClose, onSaved }: { kind: MoreKind; row?: MoreRow; data: Data; access: Access; today: string; course: (id: string | null) => string; onClose: () => void; onSaved: (id: string) => void }) {
  const [first] = useState(() => (row ? formOf(row, today) : blankForm(today)));
  const [f, setF] = useState<MoreForm>(first);
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const hint = useTrainerHint(kind, f.courseId);
  const why = moreEditReason(access) || formWhy(kind, f, today);
  const meta = MORE_REGS.find((r) => r.kind === kind)!;
  const save = async () => {
    setBusy(true); setError("");
    const r = await rpc<string>("compliance_more_save", { p: payload(kind, f, row?.id) });
    setBusy(false);
    if (r.error) { setError(r.error); return; }
    onSaved(r.data!);
  };
  return <FormDrawer title={row ? `Change: ${meta.label.toLowerCase()}` : meta.add} testId="more-form-drawer" form={{ dirty: JSON.stringify(f) !== JSON.stringify(first), asking, setAsking, busy, error }}
    onClose={onClose} save={() => void save()} saveLabel="Save" why={why}>
    <Fields kind={kind} f={f} setF={setF} data={data} today={today} hint={hint} />
  </FormDrawer>;
}

function RecordDrawer({ r, data, access, today, course, onOpen, onClose }: { r: MoreRow; data: Data; access: Access; today: string; course: (id: string | null) => string; onOpen: (v: string) => void; onClose: () => void }) {
  const [editing, setEditing] = useState(false);
  const [err, setErr] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const s = rowState(r, data.actions, today);
  const locked = r.kind === "tas" && r.state === "approved";
  const editWhy = moreEditReason(access) || (locked ? "An approved strategy is kept as it is. Add a new version to change it." : "");
  if (editing) return <RecordForm kind={r.kind} row={r} data={data} access={access} today={today} course={course} onClose={() => setEditing(false)} onSaved={() => setEditing(false)} />;
  const upload = async (file: File) => {
    const bad = fileProblem(file); if (bad) { setErr(bad); return; }
    setBusy(true); setErr(""); setNote("Uploading…");
    const path = `${r.id}/${Date.now()}-${file.name.replace(/[^A-Za-z0-9._-]+/g, "-").slice(-80)}`;
    const up = await supabase.storage.from("compliance-more").upload(path, file, { upsert: false, contentType: file.type });
    const res = up.error ? { error: up.error.message } : await rpc("compliance_more_file", { p_id: r.id, p_path: path, p_name: file.name });
    setBusy(false); setNote("");
    if (res.error) setErr(res.error);
  };
  const openFile = async () => {
    if (!r.file_path) return;
    const { data: sgn, error } = await supabase.storage.from("compliance-more").createSignedUrl(r.file_path, 300, { download: r.file_name ?? "file" });
    if (error || !sgn?.signedUrl) { setErr("The file could not be opened. Try again."); return; }
    const a = document.createElement("a"); a.href = sgn.signedUrl; a.rel = "noopener"; document.body.appendChild(a); a.click(); a.remove();
  };
  const facts: [string, ReactNode][] = r.kind === "tas" ? [["Course", course(r.course_id)], ["Version", r.course_version], ["Learner cohort", r.cohort], ["Delivery mode", label(DELIVERY, r.delivery_mode)],
      ["Duration", r.duration], ["Resources", r.resources], ["Trainers", r.trainers], ["Assessment", r.assessment],
      ["Industry input", r.engagement_ids.length ? <span className="flex flex-col items-start">{r.engagement_ids.map((id) => { const e = data.rows.find((x) => x.id === id); return <button key={id} type="button" className="text-left font-semibold text-primary-700 underline" onClick={() => onOpen(`engagement:${id}`)}>{e ? `${fmt(e.on_date)} · ${e.organisation}` : "Engagement record"}</button>; })}</span> : "—"],
      ["Approval", r.approved_on ? `Approved ${fmt(r.approved_on)} by ${r.approver_name}` : "Not approved yet"]]
    : r.kind === "engagement" ? [["Date", fmt(r.on_date)], ["Organisation", r.organisation], ["Person", r.person], ["How", label(HOW, r.how)], ["What they said", r.what_said], [brandText("What SLIT changed"), r.what_changed],
      ["Courses", (r.course_ids ?? []).map(course).join("\n") || "All courses"],
      ["Used in strategies", data.rows.filter((x) => x.kind === "tas" && x.engagement_ids.includes(r.id)).map((x) => `${course(x.course_id)} v${x.course_version}`).join("\n") || "—"]]
    : r.kind === "marketing" ? [["Date", fmt(r.on_date)], ["What was checked", label(ITEM_KINDS, r.item_kind)], ["Which one", r.item], ["Found", r.result === "ok" ? "OK" : "To fix"], ["What needs fixing", r.fix_note], ["Fix done", fmt(r.fixed_on)]]
    : r.kind === "workforce" ? [["Year", String(r.plan_year)], ["Course", course(r.course_id)], ["Students expected", String(r.students_expected)], ["Trainers needed", String(r.trainers_needed)],
      ["Trainers available", String(r.trainers_available)], ["Gap", String(r.gap)], ["Action", r.action]]
    : [["Date", fmt(r.on_date)], ["Attendees", r.attendees], ["Decisions", r.decisions]];
  return <Drawer title={<span className="flex flex-wrap items-center gap-2">{titleOf(r, course)} <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${s.chip}`}>{s.label}</span></span>} onClose={onClose} width="narrow" testId="more-record-drawer">
    <div className="space-y-5 pb-24 text-sm">
      {err ? <p role="alert" className="rounded-lg bg-red-50 p-3 text-red-700" data-testid="more-record-error">{err}</p> : null}
      <Facts rows={facts} />
      <div className="space-y-1">
        <button type="button" className={secondary} disabled={Boolean(editWhy)} title={editWhy || undefined} onClick={() => setEditing(true)} data-testid="more-edit">Change</button>
        {editWhy ? <p className="text-xs text-foreground-500" data-testid="more-edit-why">{editWhy}</p> : null}
      </div>
      {r.kind === "tas" ? <TasApproval r={r} access={access} /> : null}
      {r.kind === "meeting" ? <Actions meeting={r} actions={data.actions.filter((a) => a.meeting_id === r.id)} access={access} today={today} /> : null}
      <section className="space-y-2" data-testid="more-file"><h3 className="font-semibold text-foreground-950">{r.kind === "meeting" ? "Minutes" : "File"}</h3>
        {r.file_path ? <button type="button" className={secondary} onClick={() => void openFile()} data-testid="more-file-open">Open {r.file_name ?? "file"}</button> : <p className="text-foreground-500">No file yet.</p>}
        <label className={`${secondary} inline-flex cursor-pointer items-center ${editWhy || busy ? "pointer-events-none opacity-60" : ""}`} title={editWhy || undefined}>
          {r.file_path ? "Replace the file" : "Add a file"}<input type="file" className="sr-only" accept="application/pdf,.docx,image/png,image/jpeg" disabled={Boolean(editWhy) || busy} onChange={(e) => { const file = e.target.files?.[0]; e.target.value = ""; if (file) void upload(file); }} data-testid="more-file-input" />
        </label>
        <p className="text-xs text-foreground-500">{note || (editWhy ? editWhy : "PDF, Word or an image, at most 20 MB. Older files are kept.")}</p>
      </section>
      <History id={r.id} />
    </div>
  </Drawer>;
}

function TasApproval({ r, access }: { r: MoreRow; access: Access }) {
  const [saved, setSaved] = useState<string | null | undefined>(undefined);
  const [drawn, setDrawn] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  useEffect(() => { if (access.ceo && r.state !== "approved") void mySavedSignature().then(setSaved); }, [access.ceo, r.state]);
  const why = approveWhy(access, r, Boolean(saved || drawn));
  const approve = async () => {
    setBusy(true); setErr("");
    const res = await rpc("compliance_tas_approve", { p_id: r.id, p_signature: drawn });
    setBusy(false);
    if (res.error) setErr(res.error);
  };
  if (r.state === "approved") return null;
  return <section className="space-y-2 rounded-xl border border-background-200 bg-background-50 p-3" data-testid="more-approve-box"><h3 className="font-semibold text-foreground-950">CEO approval</h3>
    {err ? <p role="alert" className="text-red-700">{err}</p> : null}
    {access.ceo && !access.switchView ? <>
      {saved ? <p className="text-foreground-700">Your saved signature from My signature is used. Or draw one below.</p> : saved === null ? <p className="text-foreground-700">Draw your signature (or save one in My signature).</p> : null}
      <SignatureInput defaultKind="drawn" testId="more-signature" onChange={(v) => setDrawn(v && v.kind === "drawn" ? v.png.replace(/^data:image\/png;base64,/, "") : null)} />
    </> : null}
    <button type="button" className={primary} disabled={Boolean(why) || busy} title={why || undefined} onClick={() => void approve()} data-testid="more-approve">Approve with my signature</button>
    {why ? <p className="text-xs text-foreground-500" data-testid="more-approve-why">{why}</p> : null}
  </section>;
}

function Actions({ meeting, actions, access, today }: { meeting: MoreRow; actions: ActionRow[]; access: Access; today: string }) {
  const empty = { action: "", owner: "", dueOn: "" };
  const [f, setF] = useState(empty);
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const editWhy = moreEditReason(access);
  const why = editWhy || actionWhy(f);
  const add = async () => {
    setBusy(true); setErr("");
    const r = await rpc("compliance_meeting_action_add", { p_meeting: meeting.id, p: f });
    setBusy(false);
    if (r.error) setErr(r.error); else setF(empty);
  };
  const done = async (id: string) => {
    setBusy(true); setErr("");
    const r = await rpc("compliance_meeting_action_done", { p_id: id, p_on: today });
    setBusy(false);
    if (r.error) setErr(r.error);
  };
  return <section className="space-y-2" data-testid="more-actions"><h3 className="font-semibold text-foreground-950">Actions</h3>
    {err ? <p role="alert" className="text-red-700">{err}</p> : null}
    {actions.length ? <ul className="space-y-1">{actions.map((a) => <li key={a.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-white px-3 py-2" data-testid="more-action-row">
      <span><b>{a.action}</b><span className="block text-xs text-foreground-500">{a.owner_name} · due {fmt(a.due_on)}{a.done_on ? ` · done ${fmt(a.done_on)}${a.done_by_name ? ` by ${a.done_by_name}` : ""}` : a.due_on < today ? " · overdue" : ""}</span></span>
      {a.done_on ? <span className="text-xs font-semibold text-emerald-700">Done</span>
        : <button type="button" className={secondary} disabled={Boolean(editWhy) || busy} title={editWhy || undefined} onClick={() => void done(a.id)} data-testid="more-action-done">Mark done</button>}
    </li>)}</ul> : <p className="text-foreground-500">No actions yet.</p>}
    <div className="space-y-2 rounded-xl border border-background-200 bg-background-50 p-3">
      {asking ? <Discard onKeep={() => setAsking(false)} onDiscard={() => { setF(empty); setAsking(false); }} /> : null}
      <Field label="New action"><input className={input} maxLength={1000} value={f.action} onChange={(e) => setF({ ...f, action: e.target.value })} disabled={Boolean(editWhy)} data-testid="more-action-text" /></Field>
      <Field label="Owner"><input className={input} maxLength={120} value={f.owner} onChange={(e) => setF({ ...f, owner: e.target.value })} disabled={Boolean(editWhy)} data-testid="more-action-owner" /></Field>
      <Field label="Due" hint="Open actions show in the compliance calendar."><DatePicker className={input} value={f.dueOn} onChange={(e) => setF({ ...f, dueOn: e.target.value })} disabled={Boolean(editWhy)} /></Field>
      <div className="flex flex-wrap gap-2">
        <button type="button" className={primary} disabled={Boolean(why) || busy} title={why || undefined} onClick={() => void add()} data-testid="more-action-add">Add action</button>
        {JSON.stringify(f) !== JSON.stringify(empty) ? <button type="button" className={secondary} onClick={() => setAsking(true)}>Clear</button> : null}
      </div>
      {why ? <p className="text-xs text-foreground-500" data-testid="more-action-why">{why}</p> : null}
    </div>
  </section>;
}
