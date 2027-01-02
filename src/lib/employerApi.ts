// EMPLOYER-JOBS (owner 2027-01-02): an outside employer's account: sign-up, their jobs and the students who applied.
// rule-policy: technical employer-jobs 2027-01-02 owner (EMPLOYER-JOBS): words and steps of the employer job board; the database decides who may do what; no configurable value.
import { supabase } from "@/pages/admin/lib/supabase";

export interface EmployerMe { id: string; business: string; abn: string; abnOk: boolean | null; contact: string; phone: string; email: string; status: string; boardOn: boolean }
export interface Applicant { name: string; interviewAt: string | null; message: string; phone: string; at: string }
export interface EmployerJob {
  id: string; title: string; details: string; status: string; endsOn: string; ended: boolean; showDays: number; removedReason: string | null; createdAt: string;
  extra: { hoursPerWeek?: number; jobType?: string; pay?: string; place?: string; interviewTimes?: string[] }; applicants: Applicant[];
}
export interface JobDraft { id?: string; title: string; details: string; hoursPerWeek: string; jobType: string; pay: string; place: string; days: string; interviewTimes: string[] }

const fail = (e: { message: string } | null) => { if (e) throw new Error(e.message); };
export async function employerMe(): Promise<EmployerMe | null> { const r = await supabase.rpc("board_employer_me"); fail(r.error); return (r.data as EmployerMe | null) ?? null; }
export async function employerJobs(): Promise<{ employer: EmployerMe; jobs: EmployerJob[] }> { const r = await supabase.rpc("board_employer_jobs"); fail(r.error); return r.data as { employer: EmployerMe; jobs: EmployerJob[] }; }
export async function saveEmployerJob(job: JobDraft, clientKey: string): Promise<void> {
  // rule-policy: technical website-cms-3 2027-01-02 owner (WEBSITE-CMS-3): drawing and steps of the website, its CMS screens and the employer job board; the database checks every value (fixed rules WEBSITE-CMS-3, EMPLOYER-JOBS); no configurable value.
  fail((await supabase.rpc("board_employer_job_save", { p: { id: job.id ?? "", clientKey: job.id ? "" : clientKey, title: job.title, details: job.details, hoursPerWeek: job.hoursPerWeek, jobType: job.jobType,
    // rule-policy: technical website-cms-3 2027-01-02 owner (WEBSITE-CMS-3): drawing and steps of the website, its CMS screens and the employer job board; the database checks every value (fixed rules WEBSITE-CMS-3, EMPLOYER-JOBS); no configurable value.
    pay: job.pay, place: job.place, days: Number(job.days) || 30, interviewTimes: job.interviewTimes.filter(Boolean).map((t) => new Date(t).toISOString()) } })).error);
}
export async function closeEmployerJob(id: string): Promise<void> { fail((await supabase.rpc("board_employer_job_close", { p_id: id })).error); }

export interface SignUp { businessName: string; abn: string; contactName: string; phone: string; email: string; password: string; agreed: boolean; captchaToken: string; website: string }
/** Makes the employer account. Returns "" on success, else what to fix (and the field it belongs to). */
export async function registerEmployer(form: SignUp): Promise<{ error: string; field?: string }> {
  const { data, error } = await supabase.functions.invoke("employer-register", { body: form });
  if (error) {
    let body: { error?: string; field?: string } = {};
    if (error.context instanceof Response) { try { body = await error.context.json(); } catch { /* plain message below */ } }
    return { error: body.error || "Sign-up did not work. Please try again.", field: body.field };
  }
  return (data as { ok?: boolean })?.ok ? { error: "" } : { error: "Sign-up did not work. Please try again." };
}
/** The 11 digits of an ABN pass its check (the same rule the server applies). */
export function abnLooksValid(value: string): boolean {
  const d = value.replace(/\s/g, ""); if (!/^\d{11}$/.test(d)) return false;
  const w = [10, 1, 3, 5, 7, 9, 11, 13, 15, 17, 19];
  return d.split("").reduce((sum, ch, i) => sum + (Number(ch) - (i === 0 ? 1 : 0)) * w[i], 0) % 89 === 0;
}
