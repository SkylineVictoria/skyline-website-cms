import { rtoZone } from "@/lib/brandText";
import { useState } from "react";
import Drawer from "@/components/ui/Drawer";
import { pickList } from "@/lib/careerGuide";
import { LETTER_STARTS, MAX_LETTERS, firstLetter } from "@/lib/careerLetter";
import { careerPatch, designIdOf, type CareerLetter, type CareerMine, type LetterStart } from "@/lib/careerProfile";

/** CAREER-GUIDED step 3, design page "New cover letter": the job, the employer and how to start; the letter is put together from what the
 * student already said (no AI), then edited and ticked as true. */
// rule-policy: technical career-guided 2026-12-23 owner (CAREER-GUIDED): the cover letter steps, their wording and display; no configurable value.
const field = "mt-1.5 min-h-[48px] w-full rounded-xl border border-foreground-400 bg-white px-3.5 text-base font-normal";
export default function LetterDrawer({ mine, letterId, onClose, onSaved }: { mine: CareerMine; letterId?: string; onClose: () => void; onSaved: (id: string) => void }) {
  const old = mine.profile.letters?.find((l) => l.id === letterId);
  // rule-policy: technical career-guided 2026-12-23 owner (CAREER-GUIDED): truth check, permission and privacy steps and display; no configurable value.
  const [job, setJob] = useState(old?.job ?? pickList(mine.answers?.want)[0] ?? "");
  const [employer, setEmployer] = useState(old?.employer ?? "");
  // rule-policy: technical career-guided 2026-12-23 owner (CAREER-GUIDED): truth check, permission and privacy steps and display; no configurable value.
  const [start, setStart] = useState<LetterStart>(old?.start ?? ((mine.profile.work ?? []).some((w) => w.role) ? "job" : "new"));
  const [match, setMatch] = useState(!old?.design);
  const [text, setText] = useState(old?.text ?? "");
  const [writing, setWriting] = useState(!!old);
  const [allTrue, setAllTrue] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  // rule-policy: technical career-guided 2026-12-23 owner (CAREER-GUIDED): truth check, permission and privacy steps and display; no configurable value.
  const write = () => { setText(firstLetter(start, job, employer, mine.profile, mine.skyline, mine.answers)); setAllTrue(false); setWriting(true); };
  const save = async () => {
    setBusy(true); setError("");
    const id = old?.id ?? crypto.randomUUID(), date = new Intl.DateTimeFormat("en-AU", { day: "numeric", month: "long", year: "numeric", timeZone: rtoZone() }).format(new Date());
    const letter: CareerLetter = { id, job: job.trim(), employer: employer.trim(), start, date, text: text.trim(), ...(match ? {} : { design: old?.design ?? designIdOf(mine) }) };
    try {
      // rule-policy: technical career-guided 2026-12-23 owner (CAREER-GUIDED): truth check, permission and privacy steps and display; no configurable value.
      await careerPatch((p) => { const list = p.letters ?? []; if (!old && list.length >= MAX_LETTERS) throw new Error(`Keep up to ${MAX_LETTERS} cover letters.`); return { ...p, letters: old ? list.map((l) => (l.id === id ? letter : l)) : [letter, ...list] }; });
      onSaved(id);
    } catch (e) { setError(e instanceof Error ? e.message : "Your letter could not be saved."); setBusy(false); }
  };
  const main = "min-h-[52px] w-full rounded-xl bg-primary-600 font-semibold text-white disabled:bg-background-200 disabled:text-foreground-600";
  return (
    <Drawer title={old ? "Your cover letter" : "New cover letter"} onClose={onClose} width="narrow" testId="career-letter-drawer">
      <div className="flex min-h-full flex-col gap-4 pt-4 text-base text-foreground-900">
        {!writing ? <>
          <p className="text-[15px] text-foreground-700">Your name, course and contact details are added for you.</p>
          {/* // rule-policy: technical career-guided 2026-12-23 owner (CAREER-GUIDED): truth check, permission and privacy steps and display; no configurable value. */}
          <label className="block text-sm font-semibold">Job title<input value={job} maxLength={120} className={field} data-testid="career-letter-job" onChange={(e) => setJob(e.target.value)} /></label>
          {/* // rule-policy: technical career-guided 2026-12-23 owner (CAREER-GUIDED): truth check, permission and privacy steps and display; no configurable value. */}
          <label className="block text-sm font-semibold">Employer<input value={employer} maxLength={160} placeholder="Business and suburb" className={field} data-testid="career-letter-employer" onChange={(e) => setEmployer(e.target.value)} /></label>
          <fieldset className="space-y-2"><legend className="mb-2 text-sm font-semibold">Start from</legend>{LETTER_STARTS.map((s) => (
            <button key={s.id} type="button" aria-pressed={start === s.id} onClick={() => setStart(s.id)} data-testid={`career-letter-start-${s.id}`} className={`min-h-[52px] w-full rounded-xl bg-white px-4 text-left text-[15px] font-semibold ${start === s.id ? "border-2 border-primary-600" : "border border-background-300"}`}>{s.label}</button>))}</fieldset>
        </> : <>
          <div><h3 className="break-words text-xl font-bold">{job}</h3><p className="break-words text-[15px] text-foreground-700">{employer}</p><button type="button" className="min-h-[44px] text-[15px] font-semibold text-primary-800" onClick={() => setWriting(false)}>Change the job or start again</button></div>
          {/* // rule-policy: technical career-guided 2026-12-23 owner (CAREER-GUIDED): truth check, permission and privacy steps and display; no configurable value. */}
          <label className="block text-sm font-semibold">Your letter<textarea value={text} rows={14} maxLength={2000} className={`${field} py-3 leading-normal`} data-testid="career-letter-text" onChange={(e) => { setText(e.target.value); setAllTrue(false); }} /></label>
          <p className="text-[15px] text-foreground-700">Add a line on why you want this job. "Dear Hiring Manager" and your name are added for you.</p>
        </>}
        <label className="flex min-h-[44px] items-center justify-between gap-3 text-[15px] font-semibold">Match my resume design<input type="checkbox" role="switch" className="h-6 w-6 accent-primary-600" checked={match} onChange={(e) => setMatch(e.target.checked)} data-testid="career-letter-match" /></label>
        {!match ? <p className="-mt-3 text-sm text-foreground-700">You can choose the letter's own design when you see it.</p> : null}
        {error ? <p role="alert" className="text-sm text-red-700">{error}</p> : null}
        <div className="sticky -bottom-4 z-10 mt-auto space-y-3 bg-background-50 pb-4 pt-2">
          {!writing ? <button type="button" className={main} disabled={!job.trim()} onClick={write} data-testid="career-letter-write">Write my letter</button> : <>
            <label className="flex min-h-[44px] items-center gap-3 font-semibold"><input type="checkbox" className="h-6 w-6 accent-primary-600" checked={allTrue} onChange={(e) => setAllTrue(e.target.checked)} data-testid="career-all-true" />This is all true</label>
            <button type="button" className={main} disabled={!allTrue || !text.trim() || busy} onClick={() => void save()} data-testid="career-letter-save">{busy ? "Saving…" : "Save and see my letter"}</button></>}
        </div>
      </div>
    </Drawer>
  );
}
