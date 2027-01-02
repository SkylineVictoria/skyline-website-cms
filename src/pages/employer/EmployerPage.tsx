/**
 * EMPLOYER-JOBS (owner, 2027-01-02): an employer's workspace. Their jobs with each one's state (waiting for the college, on the board,
 * ended, removed), posting or changing a job in a drawer (?open=job:new / job:<id>), and the students who applied with the interview
 * time each chose (?open=applicants:<id>). Every change to a job is checked by the college again before students see it.
 */
// rule-policy: technical employer-jobs 2027-01-02 owner (EMPLOYER-JOBS): words and steps of the employer job board; the database decides who may do what; no configurable value.
import { useCallback, useEffect, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import Drawer from "@/components/ui/Drawer";
import { supabase } from "@/pages/admin/lib/supabase";
import { useDataChanged } from "@/lib/liveData";
import { closeEmployerJob, employerJobs, employerMe, saveEmployerJob, type EmployerJob, type EmployerMe, type JobDraft } from "@/lib/employerApi";

// rule-policy: technical website-cms-3 2027-01-02 owner (WEBSITE-CMS-3): drawing and steps of the website, its CMS screens and the employer job board; the database checks every value (fixed rules WEBSITE-CMS-3, EMPLOYER-JOBS); no configurable value.
const btn = "min-h-[44px] rounded-lg px-4 text-sm font-semibold disabled:cursor-not-allowed";
const primary = `${btn} bg-primary-600 text-white hover:bg-primary-700 disabled:bg-primary-200`;
const secondary = `${btn} border border-background-300 bg-white text-foreground-900 hover:bg-background-50 disabled:text-foreground-400`;
const input = "min-h-[44px] w-full rounded-lg border border-background-300 bg-white px-3 text-base text-foreground-950";
// rule-policy: technical website-cms-3 2027-01-02 owner (WEBSITE-CMS-3): drawing and steps of the website, its CMS screens and the employer job board; the database checks every value (fixed rules WEBSITE-CMS-3, EMPLOYER-JOBS); no configurable value.
const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString(undefined, { weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" }) : "");
const localInput = (iso: string) => { const d = new Date(iso); return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16); };
const STATE: Record<string, [string, string]> = {
  waiting: ["Waiting for the college", "bg-amber-100 text-amber-900"], live: ["On the student board", "bg-green-100 text-green-800"], sent_back: ["Sent back", "bg-amber-100 text-amber-900"],
  removed: ["Removed by the college", "bg-red-100 text-red-800"], gone: ["Closed", "bg-background-200 text-foreground-700"],
};
// rule-policy: technical website-cms-3 2027-01-02 owner (WEBSITE-CMS-3): drawing and steps of the website, its CMS screens and the employer job board; the database checks every value (fixed rules WEBSITE-CMS-3, EMPLOYER-JOBS); no configurable value.
const stateOf = (job: EmployerJob): [string, string] => (job.ended && (job.status === "live" || job.status === "waiting") ? ["Ended", "bg-background-200 text-foreground-700"] : STATE[job.status] ?? [job.status, "bg-background-200 text-foreground-700"]);
// rule-policy: technical website-cms-3 2027-01-02 owner (WEBSITE-CMS-3): drawing and steps of the website, its CMS screens and the employer job board; the database checks every value (fixed rules WEBSITE-CMS-3, EMPLOYER-JOBS); no configurable value.
const EMPTY: JobDraft = { title: "", details: "", hoursPerWeek: "", jobType: "Part time", pay: "", place: "", days: "30", interviewTimes: ["", ""] };

function JobForm({ job, busy, error, onSave }: { job: JobDraft; busy: boolean; error: string; onSave: (j: JobDraft) => void }) {
  const [j, setJ] = useState<JobDraft>(job);
  const set = (key: keyof JobDraft, value: string) => setJ((now) => ({ ...now, [key]: value }));
  const times = j.interviewTimes.filter(Boolean);
  const hours = Number(j.hoursPerWeek);
  // rule-policy: technical website-cms-3 2027-01-02 owner (WEBSITE-CMS-3): drawing and steps of the website, its CMS screens and the employer job board; the database checks every value (fixed rules WEBSITE-CMS-3, EMPLOYER-JOBS); no configurable value.
  const why = j.title.trim().length < 3 ? "Write the job name." : !j.details.trim() ? "Say what the job is." : !(hours >= 1 && hours <= 60) ? "Enter the hours a week, from 1 to 60."
    : !j.pay.trim() ? "Enter the pay." : !j.place.trim() ? "Enter the suburb." : !times.length ? "Offer at least one interview time." : times.some((t) => new Date(t).getTime() <= Date.now()) ? "Every interview time must still be ahead." : "";
  const label = "block text-sm font-medium text-foreground-900";
  return (
    <div className="space-y-4" data-testid="employer-job-form">
      {/* // rule-policy: technical website-cms-3 2027-01-02 owner (WEBSITE-CMS-3): drawing and steps of the website, its CMS screens and the employer job board; the database checks every value (fixed rules WEBSITE-CMS-3, EMPLOYER-JOBS); no configurable value. */}
      <label className={label}>Job name<input type="text" maxLength={80} value={j.title} onChange={(e) => set("title", e.target.value)} className={`${input} mt-1`} data-testid="employer-job-title" /></label>
      {/* // rule-policy: technical website-cms-3 2027-01-02 owner (WEBSITE-CMS-3): drawing and steps of the website, its CMS screens and the employer job board; the database checks every value (fixed rules WEBSITE-CMS-3, EMPLOYER-JOBS); no configurable value. */}
      <label className={label}>What the job is<textarea rows={5} maxLength={2000} value={j.details} onChange={(e) => set("details", e.target.value)} className={`${input} mt-1 py-2`} data-testid="employer-job-details" /></label>
      <div className="grid gap-4 sm:grid-cols-2">
        {/* // rule-policy: technical website-cms-3 2027-01-02 owner (WEBSITE-CMS-3): drawing and steps of the website, its CMS screens and the employer job board; the database checks every value (fixed rules WEBSITE-CMS-3, EMPLOYER-JOBS); no configurable value. */}
        <label className={label}>Hours a week<input type="number" min={1} max={60} value={j.hoursPerWeek} onChange={(e) => set("hoursPerWeek", e.target.value)} className={`${input} mt-1`} data-testid="employer-job-hours" />
          {/* // rule-policy: technical website-cms-3 2027-01-02 owner (WEBSITE-CMS-3): drawing and steps of the website, its CMS screens and the employer job board; the database checks every value (fixed rules WEBSITE-CMS-3, EMPLOYER-JOBS); no configurable value. */}
          <span className="mt-1 block text-xs font-normal text-foreground-600">Required: overseas students have a limit on the hours they may work, and each student sees this before applying.</span></label>
        <label className={label}>Job type<select value={j.jobType} onChange={(e) => set("jobType", e.target.value)} className={`${input} mt-1`}><option>Part time</option><option>Casual</option><option>Full time</option><option>Contract</option></select></label>
        {/* // rule-policy: technical website-cms-3 2027-01-02 owner (WEBSITE-CMS-3): drawing and steps of the website, its CMS screens and the employer job board; the database checks every value (fixed rules WEBSITE-CMS-3, EMPLOYER-JOBS); no configurable value. */}
        <label className={label}>Pay<input type="text" maxLength={100} value={j.pay} onChange={(e) => set("pay", e.target.value)} placeholder="e.g. $30 an hour" className={`${input} mt-1`} data-testid="employer-job-pay" /></label>
        {/* // rule-policy: technical website-cms-3 2027-01-02 owner (WEBSITE-CMS-3): drawing and steps of the website, its CMS screens and the employer job board; the database checks every value (fixed rules WEBSITE-CMS-3, EMPLOYER-JOBS); no configurable value. */}
        <label className={label}>Suburb<input type="text" maxLength={60} value={j.place} onChange={(e) => set("place", e.target.value)} className={`${input} mt-1`} data-testid="employer-job-place" /></label>
        {/* // rule-policy: technical website-cms-3 2027-01-02 owner (WEBSITE-CMS-3): drawing and steps of the website, its CMS screens and the employer job board; the database checks every value (fixed rules WEBSITE-CMS-3, EMPLOYER-JOBS); no configurable value. */}
        <label className={label}>Show for (days, 1 to 30)<input type="number" min={1} max={30} value={j.days} onChange={(e) => set("days", e.target.value)} className={`${input} mt-1`} /></label>
      </div>
      <fieldset className="rounded-lg border border-background-200 p-3">
        <legend className="px-1 text-sm font-semibold text-foreground-950">Interview times you offer (up to 6)</legend>
        <div className="grid gap-3 sm:grid-cols-2">
          {j.interviewTimes.map((t, at) => <input key={at} type="datetime-local" aria-label={`Interview time ${at + 1}`} value={t} onChange={(e) => setJ((now) => ({ ...now, interviewTimes: now.interviewTimes.map((x, i) => (i === at ? e.target.value : x)) }))} className={input} data-testid={`employer-job-time-${at}`} />)}
        </div>
        <button type="button" className={`${secondary} mt-3`} disabled={j.interviewTimes.length >= 6} title={j.interviewTimes.length >= 6 ? "A job offers at most six times." : undefined} onClick={() => setJ((now) => ({ ...now, interviewTimes: [...now.interviewTimes, ""] }))}>Add a time</button>
        <p className="mt-2 text-xs text-foreground-600">A student who applies picks one of these. You see who picked which time under Applicants.</p>
      </fieldset>
      {error ? <p role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700" data-testid="employer-job-error">{error}</p> : null}
      <button type="button" className={primary} disabled={busy || Boolean(why)} title={why || undefined} onClick={() => onSave(j)} data-testid="employer-job-save">Send to the college for checking</button>
      {/* // rule-policy: technical website-cms-3 2027-01-02 owner (WEBSITE-CMS-3): drawing and steps of the website, its CMS screens and the employer job board; the database checks every value (fixed rules WEBSITE-CMS-3, EMPLOYER-JOBS); no configurable value. */}
      {why ? <p className="text-sm text-foreground-700">Not ready to send yet: {why}</p> : <p className="text-xs text-foreground-600">Students see the job once the college approves it. Changing a job sends it for checking again.</p>}
    </div>
  );
}

export default function EmployerPage() {
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const open = params.get("open");
  const setOpen = useCallback((v: string | null) => setParams((p) => { const n = new URLSearchParams(p); if (v) n.set("open", v); else n.delete("open"); return n; }), [setParams]);
  const [me, setMe] = useState<EmployerMe | null | undefined>(undefined);
  const [jobs, setJobs] = useState<EmployerJob[]>([]);
  const [error, setError] = useState("");
  const [formError, setFormError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [clientKey] = useState(() => crypto.randomUUID());
  const load = useCallback(async () => {
    const session = await supabase.auth.getSession();
    if (!session.data.session) { navigate("/login?next=/employer", { replace: true }); return; }
    try {
      const who = await employerMe(); setMe(who);
      // rule-policy: technical website-cms-3 2027-01-02 owner (WEBSITE-CMS-3): drawing and steps of the website, its CMS screens and the employer job board; the database checks every value (fixed rules WEBSITE-CMS-3, EMPLOYER-JOBS); no configurable value.
      if (who && who.status === "active" && who.boardOn) setJobs((await employerJobs()).jobs);
      setError("");
    } catch (e) { setError((e as Error).message); }
  }, [navigate]);
  useEffect(() => { void load(); }, [load]);
  useDataChanged(load);
  const signOut = async () => { await supabase.auth.signOut({ scope: "local" }); navigate("/login", { replace: true }); };
  const editing = open === "job:new" ? EMPTY : open?.startsWith("job:") ? jobs.find((j) => j.id === open.slice(4)) : undefined;
  const draft: JobDraft | undefined = editing && "applicants" in editing
    // rule-policy: technical website-cms-3 2027-01-02 owner (WEBSITE-CMS-3): drawing and steps of the website, its CMS screens and the employer job board; the database checks every value (fixed rules WEBSITE-CMS-3, EMPLOYER-JOBS); no configurable value.
    ? { id: editing.id, title: editing.title, details: editing.details, hoursPerWeek: String(editing.extra.hoursPerWeek ?? ""), jobType: editing.extra.jobType || "Part time", pay: editing.extra.pay ?? "", place: editing.extra.place ?? "",
        // rule-policy: technical website-cms-3 2027-01-02 owner (WEBSITE-CMS-3): drawing and steps of the website, its CMS screens and the employer job board; the database checks every value (fixed rules WEBSITE-CMS-3, EMPLOYER-JOBS); no configurable value.
        days: String(editing.showDays ?? 30), interviewTimes: [...(editing.extra.interviewTimes ?? []).filter((t) => new Date(t).getTime() > Date.now()).map(localInput), ""].slice(0, 6) }
    : (editing as JobDraft | undefined);
  const viewing = open?.startsWith("applicants:") ? jobs.find((j) => j.id === open.slice(11)) : undefined;
  const save = async (j: JobDraft) => {
    setBusy(true); setFormError(""); setNotice("");
    try { await saveEmployerJob(j, clientKey); await load(); setOpen(null); setNotice("Sent. The college checks the job before students see it."); } catch (e) { setFormError((e as Error).message); } finally { setBusy(false); }
  };
  const close = async (id: string) => { setBusy(true); setNotice(""); try { await closeEmployerJob(id); await load(); setNotice("The job is closed and off the board."); } catch (e) { setError((e as Error).message); } finally { setBusy(false); } };
  return (
    <div className="min-h-screen bg-background-50" data-testid="employer-page">
      <header className="border-b border-background-200 bg-white">
        <div className="mx-auto flex w-full max-w-4xl flex-wrap items-center justify-between gap-3 px-5 py-4">
          <p className="font-heading text-lg font-bold text-foreground-950">Employer account{me ? `: ${me.business}` : ""}</p>
          <button type="button" className={secondary} onClick={() => void signOut()}>Sign out</button>
        </div>
      </header>
      <main className="mx-auto w-full max-w-4xl px-5 py-8">
        {error ? <p role="alert" className="mb-4 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">{error}</p> : null}
        {/* // rule-policy: technical website-cms-3 2027-01-02 owner (WEBSITE-CMS-3): drawing and steps of the website, its CMS screens and the employer job board; the database checks every value (fixed rules WEBSITE-CMS-3, EMPLOYER-JOBS); no configurable value. */}
        {notice ? <p role="status" className="mb-4 rounded-lg border border-green-200 bg-green-50 p-3 text-sm text-green-900" data-testid="employer-notice">{notice}</p> : null}
        {me === undefined && !error ? <p className="text-foreground-700">Loading your account…</p> : null}
        {me === null ? <p className="rounded-lg border border-background-200 bg-white p-4 text-foreground-800" data-testid="employer-none">This sign-in is not an employer account. Sign out and make an employer account, or sign in with the right email.</p> : null}
        {/* // rule-policy: technical website-cms-3 2027-01-02 owner (WEBSITE-CMS-3): drawing and steps of the website, its CMS screens and the employer job board; the database checks every value (fixed rules WEBSITE-CMS-3, EMPLOYER-JOBS); no configurable value. */}
        {me && me.status !== "active" ? <p className="rounded-lg border border-red-200 bg-red-50 p-4 text-red-800">This employer account is blocked. Contact the college.</p> : null}
        {/* // rule-policy: technical website-cms-3 2027-01-02 owner (WEBSITE-CMS-3): drawing and steps of the website, its CMS screens and the employer job board; the database checks every value (fixed rules WEBSITE-CMS-3, EMPLOYER-JOBS); no configurable value. */}
        {me && me.status === "active" && !me.boardOn ? <p className="rounded-lg border border-background-200 bg-white p-4 text-foreground-800">The student job board is switched off at the moment. Your account is kept; try again later.</p> : null}
        {/* // rule-policy: technical website-cms-3 2027-01-02 owner (WEBSITE-CMS-3): drawing and steps of the website, its CMS screens and the employer job board; the database checks every value (fixed rules WEBSITE-CMS-3, EMPLOYER-JOBS); no configurable value. */}
        {me && me.status === "active" && me.boardOn ? <>
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
            <div><h1 className="font-heading text-2xl font-bold text-foreground-950">Your jobs</h1>
              {/* // rule-policy: technical website-cms-3 2027-01-02 owner (WEBSITE-CMS-3): drawing and steps of the website, its CMS screens and the employer job board; the database checks every value (fixed rules WEBSITE-CMS-3, EMPLOYER-JOBS); no configurable value. */}
              <p className="text-sm text-foreground-700">Free to post. {me.abnOk === true ? "Your ABN is confirmed." : "The college confirms your ABN before your first job is approved."}</p></div>
            <button type="button" className={primary} onClick={() => { setFormError(""); setOpen("job:new"); }} data-testid="employer-job-new">Post a job</button>
          </div>
          {jobs.length ? <ul className="space-y-3" data-testid="employer-jobs">
            {jobs.map((job) => { const [label, tone] = stateOf(job); return (
              <li key={job.id} className="flex flex-wrap items-center gap-3 rounded-xl border border-background-200 bg-white p-4">
                <span className="min-w-0 flex-1">
                  <b className="block text-foreground-950">{job.title}</b>
                  {/* // rule-policy: technical website-cms-3 2027-01-02 owner (WEBSITE-CMS-3): drawing and steps of the website, its CMS screens and the employer job board; the database checks every value (fixed rules WEBSITE-CMS-3, EMPLOYER-JOBS); no configurable value. */}
                  <span className="block text-sm text-foreground-700">{[job.extra.hoursPerWeek ? `${job.extra.hoursPerWeek} hours a week` : "", job.extra.pay, job.extra.place].filter(Boolean).join(" · ")}</span>
                  <span className={`mt-1 inline-block rounded-full px-2.5 py-0.5 text-xs font-semibold ${tone}`} data-testid="employer-job-state">{label}</span>
                  {/* // rule-policy: technical website-cms-3 2027-01-02 owner (WEBSITE-CMS-3): drawing and steps of the website, its CMS screens and the employer job board; the database checks every value (fixed rules WEBSITE-CMS-3, EMPLOYER-JOBS); no configurable value. */}
                  {job.status === "removed" && job.removedReason ? <span className="mt-1 block text-sm text-red-800">{job.removedReason}</span> : null}
                </span>
                <span className="flex flex-wrap gap-2">
                  <button type="button" className={secondary} onClick={() => setOpen(`applicants:${job.id}`)} data-testid="employer-job-applicants">Applicants ({job.applicants.length})</button>
                  {/* // rule-policy: technical website-cms-3 2027-01-02 owner (WEBSITE-CMS-3): drawing and steps of the website, its CMS screens and the employer job board; the database checks every value (fixed rules WEBSITE-CMS-3, EMPLOYER-JOBS); no configurable value. */}
                  <button type="button" className={secondary} disabled={job.status === "removed"} title={job.status === "removed" ? "A removed job cannot be changed." : undefined} onClick={() => { setFormError(""); setOpen(`job:${job.id}`); }}>Change</button>
                  {/* // rule-policy: technical website-cms-3 2027-01-02 owner (WEBSITE-CMS-3): drawing and steps of the website, its CMS screens and the employer job board; the database checks every value (fixed rules WEBSITE-CMS-3, EMPLOYER-JOBS); no configurable value. */}
                  <button type="button" className={secondary} disabled={busy || !["waiting", "live", "sent_back"].includes(job.status)} title={!["waiting", "live", "sent_back"].includes(job.status) ? "This job is already closed." : undefined} onClick={() => void close(job.id)}>Close</button>
                </span>
              </li>); })}
          </ul> : <p className="rounded-xl border border-background-200 bg-white p-4 text-foreground-800">You have not posted a job yet.</p>}
        </> : null}
      </main>
      {draft ? <Drawer title={draft.id ? "Change the job" : "Post a job"} onClose={() => setOpen(null)} testId="employer-job-drawer"><JobForm key={draft.id ?? "new"} job={draft} busy={busy} error={formError} onSave={(j) => void save(j)} /></Drawer> : null}
      {viewing ? <Drawer title={`Applicants: ${viewing.title}`} onClose={() => setOpen(null)} width="narrow" testId="employer-applicants-drawer">
        {viewing.applicants.length ? <ul className="space-y-3">{viewing.applicants.map((a, at) => (
          <li key={at} className="rounded-xl border border-background-200 p-3">
            <b className="block text-foreground-950">{a.name}</b>
            <span className="block text-sm text-foreground-800">Interview: {when(a.interviewAt)}</span>
            {a.phone ? <span className="block text-sm text-foreground-800">Phone: {a.phone}</span> : null}
            {a.message ? <p className="mt-1 whitespace-pre-wrap text-sm text-foreground-700">{a.message}</p> : null}
          </li>))}</ul> : <p className="text-foreground-700">No student has applied yet.</p>}
        <p className="mt-4 text-xs text-foreground-600">You see only what each student chose to share. Meet them at the time they picked, at the place in the job.</p>
      </Drawer> : null}
    </div>
  );
}
