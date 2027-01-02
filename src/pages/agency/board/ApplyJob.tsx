// EMPLOYER-JOBS (owner 2027-01-02): a student applies for an outside employer's job by choosing one of the interview times the employer
// offers. The employer sees the student's name, the message and the time, and the phone number only when the student ticks it.
// rule-policy: technical employer-jobs 2027-01-02 owner (EMPLOYER-JOBS): words and steps of the employer job board; the database decides who may do what; no configurable value.
import { useState } from "react";
import { board, dayTime, messageOf, useBoardData, type Ad } from "@/lib/board";
import { Big } from "./parts";

interface Mine { applied: boolean; interviewAt?: string; message?: string; sharePhone?: boolean }

export default function ApplyJob({ ad }: { ad: Ad }) {
  // rule-policy: technical website-cms-3 2027-01-02 owner (WEBSITE-CMS-3): drawing and steps of the website, its CMS screens and the employer job board; the database checks every value (fixed rules WEBSITE-CMS-3, EMPLOYER-JOBS); no configurable value.
  const { data: mine, again } = useBoardData<Mine>("board_job_mine", { p_ad: ad.id });
  const times = (Array.isArray(ad.extra.interviewTimes) ? (ad.extra.interviewTimes as string[]) : []).filter((t) => new Date(t).getTime() > Date.now());
  const [time, setTime] = useState("");
  const [message, setMessage] = useState("");
  const [share, setShare] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const run = async (fn: () => Promise<unknown>) => { setBusy(true); setErr(""); try { await fn(); again(); } catch (e) { setErr(messageOf(e)); } finally { setBusy(false); } };
  if (!mine) return null;
  if (mine.applied) return (
    <div className="space-y-2 rounded-2xl border border-background-200 p-3" data-testid="board-job-applied">
      {/* // rule-policy: technical website-cms-3 2027-01-02 owner (WEBSITE-CMS-3): drawing and steps of the website, its CMS screens and the employer job board; the database checks every value (fixed rules WEBSITE-CMS-3, EMPLOYER-JOBS); no configurable value. */}
      <p className="font-semibold text-[#23282D]"><i className="ri-check-line" aria-hidden /> You applied. Interview: {dayTime(mine.interviewAt)}</p>
      {/* // rule-policy: technical website-cms-3 2027-01-02 owner (WEBSITE-CMS-3): drawing and steps of the website, its CMS screens and the employer job board; the database checks every value (fixed rules WEBSITE-CMS-3, EMPLOYER-JOBS); no configurable value. */}
      <p className="text-sm text-foreground-600">{ad.who} can see your name, your message and this time{mine.sharePhone ? ", and your phone number" : ""}. Go to the interview at the place in the job.</p>
      <Big kind="line" disabled={busy} onClick={() => void run(() => board("board_job_withdraw", { p_ad: ad.id }, true))} testId="board-job-withdraw">Withdraw my application</Big>
      {err ? <p role="alert" className="text-sm text-red-700">{err}</p> : null}
    </div>
  );
  return (
    <div className="space-y-3 rounded-2xl border border-background-200 p-3" data-testid="board-job-apply">
      <p className="font-semibold text-[#23282D]">Apply: choose an interview time</p>
      {times.length ? <div role="radiogroup" aria-label="Interview time" className="flex flex-col gap-2">
        {times.map((t) => <label key={t} className={`flex min-h-[44px] cursor-pointer items-center gap-3 rounded-xl border px-3 ${time === t ? "border-[#23282D] bg-background-50" : "border-background-200"}`}>
          <input type="radio" name="interview" checked={time === t} onChange={() => setTime(t)} className="h-5 w-5" />{dayTime(t)}</label>)}
      </div> : <p className="text-sm text-foreground-600">Every interview time for this job has passed. The employer can add new ones.</p>}
      <label className="block text-sm font-medium">A short message to the employer (optional)
        {/* // rule-policy: technical website-cms-3 2027-01-02 owner (WEBSITE-CMS-3): drawing and steps of the website, its CMS screens and the employer job board; the database checks every value (fixed rules WEBSITE-CMS-3, EMPLOYER-JOBS); no configurable value. */}
        <textarea rows={3} maxLength={600} value={message} onChange={(e) => setMessage(e.target.value)} className="mt-1 w-full rounded-xl border border-background-300 px-3 py-2 text-[15px]" data-testid="board-job-message" /></label>
      <label className="flex min-h-[44px] items-center gap-3 text-sm"><input type="checkbox" checked={share} onChange={(e) => setShare(e.target.checked)} className="h-5 w-5" />Also show the employer my phone number</label>
      <p className="text-xs text-foreground-600">{ad.who} will see your name, your message and the time you choose. Nothing else from your student record is shown.</p>
      <div className="[&>button]:w-full"><Big disabled={busy || !time} title={!time ? "Choose an interview time first." : undefined} onClick={() => void run(() => board("board_job_apply", { p_ad: ad.id, p_interview: time, p_message: message, p_share_phone: share }, true))} testId="board-job-apply-go">Apply for this job</Big></div>
      {err ? <p role="alert" className="text-sm text-red-700">{err}</p> : null}
    </div>
  );
}
