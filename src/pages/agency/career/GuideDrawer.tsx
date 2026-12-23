import { useCallback, useEffect, useRef, useState } from "react";
import Drawer from "@/components/ui/Drawer";
import LoadingState from "@/components/ui/LoadingState";
import { aiChoice, careerAnswersKeep, careerChoices, careerImprove, careerMine, careerSave, contactLines, type CareerMine, type ImproveKind } from "@/lib/careerProfile";
import {
  MAX_JOBS, QUESTIONS, TIPS, aboutText, applyAnswers, blankJob, choicesFor, courseOf, guideSteps, madePatch, needsEnglish, openProblems, pickList, realJobs, syncAnswers, textLines,
  type GuideAnswers, type GuideJob, type GuidePick, type GuideStep, type GuideText, type GuideTopic, type PickTopic, type TextTopic,
} from "@/lib/careerGuide";
import PermissionPanel from "./PermissionPanel";

/**
 * CAREER-GUIDED step 2 (owner 2026-12-23), design "Guided questions": one question per screen in a fixed order, kept after every answer (the
 * student can close it and carry on with another device), "Help me answer" without AI, "Improve my words" with a before and after, answers in
 * another language confirmed in English, "Check everything" with Edit beside each answer and "This is all true" before the resume is made.
 */
// rule-policy: technical career-guided 2026-12-23 owner (CAREER-GUIDED): the question screens, their wording and display; no configurable value.
const PICKS: GuideStep[] = ["want", "tools", "tickets", "langs", "when"];
const TEXTS: GuideStep[] = ["day", "course", "help"];
const field = "mt-1.5 min-h-[50px] w-full rounded-xl border border-foreground-400 bg-white px-3.5 text-base font-normal text-foreground-900 placeholder:text-foreground-400";
const main = "min-h-[52px] w-full rounded-xl bg-primary-600 px-4 text-base font-semibold text-white disabled:bg-background-200 disabled:text-foreground-600";
const second = "min-h-[48px] w-full rounded-xl border border-background-400 bg-white px-3 text-[15px] font-semibold text-foreground-900 disabled:opacity-50";
const title = "text-balance text-[26px] font-bold leading-tight text-foreground-900";
type Ask = { label: string; before: string; kind: ImproveKind; use: (lines: string[]) => void; then?: () => void };
type Answer = { lines: string[]; translated: boolean } | null;

export default function GuideDrawer({ onClose, onMade, onByHand }: { onClose: () => void; onMade: (see: boolean) => Promise<void>; onByHand: () => void }) {
  const [mine, setMine] = useState<CareerMine | null>(null);
  const [a, setA] = useState<GuideAnswers>({});
  const [step, setStep] = useState<GuideStep | "done">("start");
  const [job, setJob] = useState(0);
  const [editing, setEditing] = useState(false);
  const [ai, setAi] = useState<boolean | null>(null);
  const [permission, setPermission] = useState<null | (() => void)>(null);
  const [asked, setAsked] = useState<Ask | null>(null);
  const [tips, setTips] = useState(false);
  const [need, setNeed] = useState("");
  const [error, setError] = useState("");
  const [kept, setKept] = useState<"" | "saving" | "saved" | "failed">("");
  const [allTrue, setAllTrue] = useState(false);
  const [busy, setBusy] = useState(false);
  const [shownOptions, setShownOptions] = useState<GuideAnswers["options"]>();

  // ---- keeping the answers: every change is sent shortly after it is made, and at once on Next, Back and Close
  const waiting = useRef<GuideAnswers>({}), timer = useRef<number | undefined>(undefined), line = useRef<Promise<void>>(Promise.resolve());
  const flush = useCallback(() => {
    window.clearTimeout(timer.current);
    line.current = line.current.then(async () => {
      const patch = waiting.current;
      if (!Object.keys(patch).length) return;
      waiting.current = {}; setKept("saving");
      try { await careerAnswersKeep(patch); setKept("saved"); }
      catch { waiting.current = { ...patch, ...waiting.current }; setKept("failed"); }
    });
    return line.current;
  }, []);
  useEffect(() => {
    const hide = () => { if (document.visibilityState === "hidden") void flush(); };
    document.addEventListener("visibilitychange", hide);
    return () => { document.removeEventListener("visibilitychange", hide); void flush(); };
  }, [flush]);
  const keep = useCallback((patch: GuideAnswers) => {
    waiting.current = { ...waiting.current, ...patch };
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => void flush(), 700);
  }, [flush]);
  const put = (patch: GuideAnswers, topic?: GuideTopic) => {
    const jobs = topic === "jobs" || topic === "had";
    const changed = topic ? [...new Set([...(a.changed ?? []), topic, ...(jobs ? ["jobs", "had"] as GuideTopic[] : [])])] : a.changed;
    const next = { ...a, ...patch, ...(topic ? { changed } : {}) };
    setA(next); if (topic) setAllTrue(false);
    keep({ ...patch, ...(topic ? { changed } : {}), ...(jobs ? { had: next.had, jobs: next.jobs ?? [], jobsBase: next.jobsBase ?? [] } : {}) });
  };

  useEffect(() => {
    let on = true;
    careerMine().then((m) => { if (on) { setMine(m); setAi(aiChoice(m)); setA(syncAnswers(m.answers ?? {}, m.profile)); } })
      .catch((e: unknown) => { if (on) setError(e instanceof Error ? e.message : "Your answers could not be loaded."); });
    return () => { on = false; };
  }, []);
  // tap choices for the student's course, asked once and kept; the standard choices are there meanwhile
  // rule-policy: technical career-guided 2026-12-23 owner (CAREER-GUIDED): truth check, permission and privacy steps and display; no configurable value.
  const code = mine ? courseOf(mine.profile, mine.skyline)?.code ?? "" : "";
  const wanted = useRef(false);
  useEffect(() => {
    // rule-policy: technical career-guided 2026-12-23 owner (CAREER-GUIDED): truth check, permission and privacy steps and display; no configurable value.
    if (!mine || ai !== true || !code || wanted.current || mine.answers?.options?.course === code) return;
    wanted.current = true;
    careerChoices().then((r) => { if (r.choices) { const options = { course: code, ...r.choices }; setA((x) => ({ ...x, options })); keep({ options }); } }).catch(() => undefined);
  }, [mine, ai, code, keep]);

  if (!mine) return (
    <Drawer title="Your resume" onClose={onClose} width="narrow" testId="career-ask">
      {error ? <p role="alert" className="my-4 rounded-lg bg-red-50 p-3 text-red-800">{error}</p> : <LoadingState variant="panel" label="Opening your answers" />}
    </Drawer>
  );

  const steps = guideSteps(a), jobs = a.jobs ?? [], at = steps.indexOf(step as GuideStep), current: GuideJob = jobs[job] ?? blankJob();
  const go = (to: GuideStep | "done", toJob = job, edit = editing) => {
    setStep(to); setJob(toJob); setEditing(edit); setTips(false); setNeed(""); setError(""); setAsked(null); setShownOptions(a.options);
    if (to !== "done") keep({ at: { step: to, job: toJob } });
    void flush();
    document.querySelector("[data-testid=career-ask] .overflow-y-auto")?.scrollTo?.(0, 0);
  };
  const setJobAt = (patch: Partial<GuideJob>) => put({ jobs: jobs.length ? jobs.map((j, i) => (i === job ? { ...j, ...patch } : j)) : [{ ...blankJob(), ...patch }] }, "jobs");
  const start = () => {
    const where = a.at?.step && a.at.step !== "start" ? a.at : { step: "want" as GuideStep, job: 0 };
    const known = where.step === "check" || where.step === "about" || steps.includes(where.step);
    go(known ? where.step : "want", Math.min(where.job, Math.max(0, jobs.length - 1)), false);
  };
  /** Runs `then` once the student has said yes; asks first when they have not. */
  const withAi = (then: () => void) => { if (ai === true) then(); else setPermission(() => then); };

  // ---- answers in another language: AI gives the English, the student confirms
  const [lineText] = [TEXTS.includes(step as GuideStep) ? (step === "day" ? current : a[step as TextTopic] ?? { text: "" }) : null];
  const setText = (patch: Partial<GuideText>) => { if (step === "day") setJobAt(patch); else { const k = step as TextTopic; put({ [k]: { ...(a[k] ?? { text: "" }), ...patch } }, k); } };
  const foreign = (): Ask | null => {
    if (ai !== true) return null;
    if (step === "job") for (const k of ["title", "place", "when"] as const) if (needsEnglish(current[k])) return { label: { title: "Your job", place: "Where", when: "When" }[k], before: current[k], kind: "short", use: (l) => setJobAt({ [k]: l[0] ?? current[k] }) };
    if (lineText && needsEnglish(lineText.text) && !lineText.fin?.length) return { label: "Your answer", before: lineText.text, kind: step as ImproveKind, use: (l) => setText({ fin: l }) };
    if (PICKS.includes(step as GuideStep)) { const k = step as PickTopic, own = a[k]?.own ?? ""; if (needsEnglish(own)) return { label: "Your answer", before: own, kind: "short", use: (l) => put({ [k]: { pick: a[k]?.pick ?? [], own: l.join(", ") } }, k) }; }
    return null;
  };
  const forward = () => {
    if (step === "about") return go("check", 0, false);
    if (step === "had" && !a.had) return go(steps[at + 1]);
    if (editing && !["had", "job", "day", "more"].includes(step)) return go("check", 0, false);
    if (step === "day" || step === "job" && !current.title.trim() && !current.place.trim() && !current.text.trim()) {
      const real = jobs.filter((j) => j.title.trim() || j.place.trim() || j.text.trim());
      if (real.length !== jobs.length) put({ jobs: real }, "jobs");
      return go("more", 0);
    }
    if (step === "had" && a.had === "no" && editing) return go("check", 0, false);
    if (step === "more") return editing ? go("check", 0, false) : go("course", 0);
    if (at === steps.length - 1) return go("check", 0, false);
    go(steps[at + 1], step === "had" ? 0 : job);
  };
  const next = () => { const f = foreign(); if (f) return setAsked({ ...f, then: forward }); forward(); };
  const back = () => {
    if (editing || step === "about") return go("check", 0, false);
    if (step === "job" && job > 0) return go("more", 0);
    go(at > 0 ? steps[at - 1] : "start", steps[at - 1] === "day" ? Math.max(0, jobs.length - 1) : job);
  };
  const make = async () => {
    setBusy(true); setError("");
    try {
      await flush();
      const fresh = await careerMine(); // the profile as it is now, also when another device changed it
      await careerSave(applyAnswers(fresh.profile, a, fresh.skyline));
      const done = madePatch(a, fresh.profile, fresh.skyline);
      await careerAnswersKeep(done).catch(() => undefined);
      setA((x) => ({ ...x, ...done })); setStep("done");
    } catch (e) { setError(e instanceof Error ? e.message : "Your resume could not be saved. Your answers are still here."); }
    finally { setBusy(false); }
  };
  const contact = contactLines(mine.profile, mine.skyline), course = courseOf(mine.profile, mine.skyline);
  const shell = (children: React.ReactNode, foot: React.ReactNode, name = "Your resume") => (
    <Drawer title={name} onClose={() => { void flush(); onClose(); }} width="narrow" testId="career-ask">
      <div className="flex min-h-full flex-col gap-4 pt-4 text-base text-foreground-800" data-testid={`career-step-${asked ? "suggest" : permission ? "permission" : step}`}>
        {children}
        {error ? <p role="alert" className="rounded-lg bg-red-50 p-3 text-[15px] text-red-800">{error}</p> : null}
        <div className="sticky -bottom-4 z-10 mt-auto space-y-3 bg-background-50 pb-4 pt-2">{foot}</div>
      </div>
    </Drawer>
  );

  if (permission) return <Drawer title="Before you start" onClose={() => { void flush(); onClose(); }} width="narrow" testId="career-ask">
    <PermissionPanel onChosen={(yes) => { setAi(yes); const then = permission; setPermission(null); if (yes || step === "start") then(); }} /></Drawer>;
  if (asked) return <Suggest key={asked.before} ask={asked} shell={shell} onKeep={() => { const then = asked.then; setAsked(null); then?.(); }} onUse={(lines) => { asked.use(lines); setAsked(null); }} />;

  if (step === "start") {
    const going = !!a.at && a.at.step !== "start" && (a.at.step !== "want" || !!pickList(a.want).length);
    return shell(<>
      <div className="space-y-2"><h3 className="text-[28px] font-bold leading-tight text-foreground-900">{a.made ? "Change your resume" : going ? "Welcome back" : "Let's make your resume"}</h3>
        {/* // rule-policy: technical career-guided 2026-12-23 owner (CAREER-GUIDED): truth check, permission and privacy steps and display; no configurable value. */}
        <p className="text-[17px] text-foreground-700">{a.made ? "Your answers are here. Change any of them and make it again." : going ? "Your answers are saved. Carry on where you stopped." : "Answer a few easy questions. It takes about 10 minutes, and you can stop and come back."}</p></div>
      <div className="space-y-3 rounded-2xl bg-white p-4 shadow-sm"><h4 className="font-bold text-foreground-900">Already filled in for you</h4>
        {/* // rule-policy: technical career-guided 2026-12-23 owner (CAREER-GUIDED): truth check, permission and privacy steps and display; no configurable value. */}
        <dl className="grid grid-cols-[84px_minmax(0,1fr)] gap-x-3 gap-y-2 text-[15px]">
          {/* // rule-policy: technical career-guided 2026-12-23 owner (CAREER-GUIDED): truth check, permission and privacy steps and display; no configurable value. */}
          {[["Name", contact.name], ["Mobile", contact.mobile], ["Course", course ? `${course.name} (${course.status === "completed" ? "completed" : "in progress"})` : ""], ["Finished", course?.finishedUnits.length ? `${course.finishedUnits.length} unit${course.finishedUnits.length === 1 ? "" : "s"}` : ""]].filter(([, v]) => v)
            .map(([k, v]) => <div key={k} className="contents"><dt className="text-foreground-600">{k}</dt><dd className="break-words">{v}</dd></div>)}
        </dl></div>
      {!going ? <p className="text-[15px] text-foreground-700">No job before? That is fine. Your course, skills and helping others all count.</p> : null}
    </>, <>
      <button type="button" className={main} data-testid="career-guide-start" onClick={() => (ai === null ? setPermission(() => start) : start())}>{a.made ? "Check my answers" : going ? "Carry on" : "Start the questions"}</button>
      <button type="button" className="min-h-[44px] w-full font-semibold text-primary-800" data-testid="career-by-hand" onClick={() => { void flush(); onByHand(); }}>Fill it in myself</button>
    </>);
  }

  if (step === "done") return shell(<>
    <div className="space-y-2" data-testid="career-made"><h3 className={title}>Your resume is ready</h3><p className="text-foreground-700">Made from your answers. You can change the design or your answers any time.</p></div>
  </>, <>
    <button type="button" className={main} data-testid="career-see" onClick={() => void onMade(true)}>See and download</button>
    <button type="button" className={second} onClick={() => void onMade(false)}>Choose a design</button>
    <button type="button" className="min-h-[44px] w-full font-semibold text-primary-800" onClick={() => go("check", 0, false)}>Change my answers</button>
  </>);

  if (step === "check") {
    const wrong = openProblems(a), real = realJobs(a);
    const rows: [string, string, GuideStep, GuideTopic][] = [
      ["Job you want", pickList(a.want).join(", "), "want", "want"],
      ["Work", real.map((j) => j.title.trim() || "Job without a title").join(", ") || (a.had === "no" ? "No job yet" : ""), real.length ? "more" : "had", "jobs"],
      ["Course practice", textLines(a.course).join(". "), "course", "course"], ["Tools and software", pickList(a.tools).join(", "), "tools", "tools"],
      ["Licences and tickets", pickList(a.tickets).join(", "), "tickets", "tickets"], ["Helping others", textLines(a.help).join(". "), "help", "help"],
      ["Languages", pickList(a.langs).join(", "), "langs", "langs"], ["When you can work", pickList(a.when).join(", "), "when", "when"],
      ["About me", aboutText(a, mine.profile, mine.skyline), "about", "about"],
    ];
    return shell(<>
      <div className="space-y-1.5"><h3 className={title}>Check everything</h3><p className="text-foreground-700">Tap Edit to change an answer.</p></div>
      <ul className="divide-y divide-background-200 rounded-2xl bg-white px-4 shadow-sm" data-testid="career-check">
        {rows.map(([label, value, to, topic]) => (
          <li key={label} className="flex items-center justify-between gap-3 py-2.5" data-testid={`career-check-${topic}`}>
            <div className="min-w-0"><p className="text-sm text-foreground-600">{label}</p><p className="break-words leading-snug">{value || "Not added"}</p>
              {wrong[topic] ? <p className="text-sm font-semibold text-amber-800">{wrong[topic]}</p> : null}</div>
            <button type="button" aria-label={`Edit ${label}`} className="min-h-[44px] min-w-[48px] shrink-0 font-semibold text-primary-800" onClick={() => go(to, 0, true)}>Edit</button>
          </li>
        ))}
      </ul>
    </>, <>
      <label className="flex min-h-[44px] items-center gap-3 font-semibold text-foreground-900"><input type="checkbox" className="h-6 w-6 accent-primary-600" checked={allTrue} onChange={(e) => setAllTrue(e.target.checked)} data-testid="career-all-true" />This is all true</label>
      <button type="button" className={main} disabled={!allTrue || busy} onClick={() => void make()} data-testid="career-make">{busy ? "Making your resume…" : "Make my resume"}</button>
    </>);
  }

  // ---- one question
  const q = QUESTIONS[step], pick: GuidePick | null = PICKS.includes(step) ? a[step as PickTopic] ?? { pick: [], own: "" } : null;
  const setPick = (patch: Partial<GuidePick>) => { const k = step as PickTopic; put({ [k]: { ...(pick ?? { pick: [], own: "" }), ...patch } }, k); };
  const typedNow = step === "job" ? `${current.title} ${current.place} ${current.when}` : lineText && !lineText.fin?.length ? lineText.text : pick?.own ?? "";
  const improve = () => {
    if (!lineText?.text.trim()) return setNeed("Write a few words first, then I can help you improve them.");
    withAi(() => setAsked({ label: "You wrote", before: lineText.text, kind: step as ImproveKind, use: (l) => setText({ fin: l }) }));
  };
  const label = step === "about" ? "Save" : step === "more" ? (editing ? "Done" : "That is all") : editing && step !== "job" && step !== "had" && step !== "day" ? "Save" : "Next";
  return shell(<>
    <div className="space-y-2">
      <div className="flex items-center justify-between">
        <button type="button" onClick={back} data-testid="career-back" className="flex min-h-[44px] items-center gap-1 text-[15px] font-semibold"><i className="ri-arrow-left-s-line text-2xl" aria-hidden="true" />Back</button>
        {at >= 0 && !editing ? <span className="text-sm text-foreground-600" data-testid="career-count">Question {at + 1} of {steps.length}</span> : null}
        {step !== "about" && step !== "more" && !editing ? <button type="button" onClick={forward} data-testid="career-skip" className="min-h-[44px] min-w-[48px] text-right text-[15px] font-semibold text-primary-800">Skip</button> : <span className="w-12" />}
      </div>
      {at >= 0 && !editing ? <div className="h-2 rounded-full bg-background-200" aria-hidden="true"><div className="h-2 rounded-full bg-primary-600" style={{ width: `${Math.round(((at + 1) / steps.length) * 100)}%` }} /></div> : null}
    </div>
    {step === "course" && a.had === "no" && !editing ? <p className="rounded-xl bg-secondary-50 p-3 text-[15px] text-secondary-900" data-testid="career-kind">No job yet is fine. Everyone starts somewhere, and your course and skills count.</p> : null}
    <div className="space-y-2"><h3 className={title}>{q.q}</h3><p className="text-foreground-700">{q.hint}{ai === true && lineText ? " Any language is fine." : ""}</p></div>

    {step === "had" ? <div className="space-y-3">{([["au", "Yes, in Australia"], ["os", "Yes, in another country"], ["no", "No, not yet"]] as const).map(([k, text]) => (
      <button key={k} type="button" aria-pressed={a.had === k} data-testid={`career-had-${k}`} onClick={() => put({ had: k, ...(k !== "no" && !jobs.length ? { jobs: [blankJob()] } : {}) }, "had")}
        className={`min-h-[64px] w-full rounded-2xl bg-white px-4 text-left text-[17px] font-semibold ${a.had === k ? "border-2 border-primary-600" : "border border-background-300"}`}>{text}</button>))}</div> : null}

    {step === "job" ? <div className="space-y-4">{([["title", "What was your job?", "Your job title"], ["place", "Where?", "Business and suburb or city"], ["when", "When?", "2025 to now"]] as const).map(([k, text, ph]) => (
      // rule-policy: technical career-guided 2026-12-23 owner (CAREER-GUIDED): truth check, permission and privacy steps and display; no configurable value.
      <label key={k} className="block text-[15px] font-semibold">{text}<input value={current[k]} maxLength={160} placeholder={ph} className={field} data-testid={`career-job-${k}`} onChange={(e) => setJobAt({ [k]: e.target.value })} /></label>))}</div> : null}

    {lineText ? <>
      <label className="block text-sm text-foreground-600">{step === "day" && current.title ? current.title : "Your answer"}
        {/* // rule-policy: technical career-guided 2026-12-23 owner (CAREER-GUIDED): truth check, permission and privacy steps and display; no configurable value. */}
        <textarea value={lineText.text} rows={5} maxLength={1200} data-testid="career-answer-text" className={`${field} py-3 text-[17px] leading-normal`}
          placeholder={step === "day" ? "I cleaned, I helped, I carried..." : step === "course" ? "We made, I practised..." : "I helped my..."} onChange={(e) => { setText({ text: e.target.value, fin: null }); setNeed(""); }} /></label>
      <div className="grid grid-cols-2 gap-2.5">
        <button type="button" className={second} aria-expanded={tips} data-testid="career-tips-open" onClick={() => setTips(!tips)}>Help me answer</button>
        {/* // rule-policy: technical career-guided 2026-12-23 owner (CAREER-GUIDED): truth check, permission and privacy steps and display; no configurable value. */}
        {mine.switchView && ai !== true ? null : <button type="button" className={second} data-testid="career-improve" onClick={improve}>Improve my words</button>}
      </div>
      {tips ? <div className="rounded-2xl bg-white px-4 py-3 shadow-sm" data-testid="career-tips"><h4 className="text-[15px] font-bold">Think about</h4><ul className="mt-1.5 list-disc space-y-1 pl-5">{TIPS[step as keyof typeof TIPS].map((t) => <li key={t}>{t}</li>)}</ul></div> : null}
      {/* // rule-policy: technical career-guided 2026-12-23 owner (CAREER-GUIDED): truth check, permission and privacy steps and display; no configurable value. */}
      {need ? <p role="status" className="text-[15px] font-semibold text-primary-800">{need}</p> : null}
      {lineText.fin?.length && lineText.fin.join("\n") !== lineText.text.trim() ? <div className="rounded-2xl border-2 border-secondary-600 bg-white px-4 py-3" data-testid="career-fin"><h4 className="text-[15px] font-semibold text-secondary-800">On your resume</h4>
        <ul className="mt-1 list-disc space-y-1 pl-5">{lineText.fin.map((t) => <li key={t} className="break-words">{t}</li>)}</ul>
        <button type="button" className="mt-1 min-h-[44px] text-[15px] font-semibold text-primary-800" onClick={() => setText({ fin: null })}>Use my own words</button></div> : null}
    </> : null}

    {pick ? <>
      <div className="flex flex-wrap gap-2.5">{choicesFor(step as PickTopic, { ...a, options: shownOptions }, code).map((o) => { const on = pick.pick.includes(o); return (
        <button key={o} type="button" aria-pressed={on} data-testid="career-option" onClick={() => setPick({ pick: on ? pick.pick.filter((x) => x !== o) : [...pick.pick, o].slice(0, 30) })}
          className={`min-h-[48px] rounded-full px-4 text-left font-semibold ${on ? "border-2 border-primary-600 bg-primary-50" : "border border-background-400 bg-white"}`}>{o}</button>); })}</div>
      {/* // rule-policy: technical career-guided 2026-12-23 owner (CAREER-GUIDED): truth check, permission and privacy steps and display; no configurable value. */}
      <label className="block text-[15px] font-semibold">Something else<input value={pick.own} maxLength={300} placeholder="Type it here" className={field} data-testid="career-own" onChange={(e) => setPick({ own: e.target.value })} /></label>
      {/* // rule-policy: technical career-guided 2026-12-23 owner (CAREER-GUIDED): truth check, permission and privacy steps and display; no configurable value. */}
      {step === "when" ? <p className="text-sm text-foreground-700">On a student visa? Check your work limits with Home Affairs.</p> : null}
    </> : null}

    {step === "more" ? <>
      <ul className="divide-y divide-background-200 rounded-2xl bg-white px-4 shadow-sm" data-testid="career-jobs">{jobs.length ? jobs.map((j, i) => (
        <li key={i} className="py-3"><p className="break-words text-[17px] font-bold">{j.title || `Job ${i + 1}`}</p><p className="break-words text-[15px] text-foreground-600">{[j.place, j.when].filter(Boolean).join(", ") || "No details yet"}</p>
          <div className="flex gap-4 text-[15px] font-semibold text-primary-800"><button type="button" className="min-h-[44px]" aria-label={`Edit ${j.title || `job ${i + 1}`}`} onClick={() => go("job", i)}>Edit</button>
            <button type="button" className="min-h-[44px]" aria-label={`Remove ${j.title || `job ${i + 1}`}`} onClick={() => put({ jobs: jobs.filter((_, k) => k !== i) }, "jobs")}>Remove</button></div></li>)) : <li className="py-3 text-foreground-700">No jobs added.</li>}</ul>
      {/* // rule-policy: technical career-guided 2026-12-23 owner (CAREER-GUIDED): truth check, permission and privacy steps and display; no configurable value. */}
      {jobs.length < MAX_JOBS ? <button type="button" className={second} data-testid="career-add-job" onClick={() => { put({ jobs: [...jobs, blankJob()] }, "jobs"); go("job", jobs.length); }}>{jobs.length ? "Add another job" : "Add a job"}</button> : <p className="text-[15px] text-foreground-700">That is four jobs, the most you can add here.</p>}
    </> : null}

    {/* // rule-policy: technical career-guided 2026-12-23 owner (CAREER-GUIDED): truth check, permission and privacy steps and display; no configurable value. */}
    {step === "about" ? <label className="block text-sm text-foreground-600">Your words<textarea rows={7} maxLength={1200} className={`${field} py-3 leading-normal`} data-testid="career-about-text"
      // rule-policy: technical career-guided 2026-12-23 owner (CAREER-GUIDED): truth check, permission and privacy steps and display; no configurable value.
      value={a.changed?.includes("about") && a.about ? a.about.text : aboutText(a, mine.profile, mine.skyline)} onChange={(e) => put({ about: { text: e.target.value } }, "about")} /></label> : null}
    {ai !== true && needsEnglish(typedNow) ? <p className="rounded-xl bg-amber-50 p-3 text-[15px] text-amber-900" data-testid="career-english">Your answer is saved. Resumes here are in English, so please add it in English when you can.</p> : null}
  </>, <>
    {/* // rule-policy: technical career-guided 2026-12-23 owner (CAREER-GUIDED): truth check, permission and privacy steps and display; no configurable value. */}
    {kept ? <p role="status" className={`text-center text-sm ${kept === "failed" ? "font-semibold text-red-700" : "text-foreground-600"}`} data-testid="career-kept">{kept === "failed" ? "Not saved yet. Check your internet: we try again when you tap Next." : kept === "saving" ? "Saving…" : "Saved"}</p> : null}
    <button type="button" className={main} data-testid="career-next" onClick={next}>{label}</button>
  </>);
}

/** Before and after: Use this, Keep mine or Change it. Nothing is used without the student's tap. */
function Suggest({ ask, shell, onKeep, onUse }: { ask: Ask; shell: (children: React.ReactNode, foot: React.ReactNode, name?: string) => React.ReactNode; onKeep: () => void; onUse: (lines: string[]) => void }) {
  const [out, setOut] = useState<Answer>(null);
  const [problem, setProblem] = useState("");
  const [change, setChange] = useState<string | null>(null);
  const { kind, before } = ask;
  const run = useRef(false);
  const load = useCallback(async () => {
    setProblem(""); setOut(null);
    try { const r = await careerImprove(kind, before); setOut(r); }
    catch (e) { setProblem(e instanceof Error ? e.message : "AI could not help this time. Your own words are kept."); }
  }, [kind, before]);
  useEffect(() => { if (!run.current) { run.current = true; void load(); } }, [load]);
  const card = "space-y-2 rounded-2xl bg-white p-4 shadow-sm";
  const wrote = <div className={card}><h4 className="text-[15px] font-semibold text-foreground-600">You wrote</h4><p className="whitespace-pre-line break-words text-[17px]">{before}</p></div>;
  const lines = (change ?? "").split("\n").map((x) => x.trim()).filter(Boolean);
  // rule-policy: technical career-guided 2026-12-23 owner (CAREER-GUIDED): truth check, permission and privacy steps and display; no configurable value.
  if (!out && !problem) return shell(<>{wrote}<LoadingState variant="panel" label="Looking at your words" /></>, <button type="button" className={second} onClick={onKeep}>Keep mine</button>);
  if (problem || !out?.lines.length) return shell(<><h3 className={title}>Your words are kept</h3>{wrote}
    <p className="text-foreground-700" data-testid="career-improve-none">{problem || (needsEnglish(before) ? "We could not get safe English for this answer. Please try other words, or write it in English." : "We have nothing better to suggest. Your own words are good to use.")}</p></>, <>
    {/* // rule-policy: technical career-guided 2026-12-23 owner (CAREER-GUIDED): truth check, permission and privacy steps and display; no configurable value. */}
    <button type="button" className={main} data-testid="career-keep" onClick={onKeep}>Keep mine</button>
    {problem ? <button type="button" className={second} onClick={() => void load()}>Try again</button> : null}</>);
  return shell(<>
    <h3 className={title}>{out.translated ? "Is this right in English?" : "Which one sounds like you?"}</h3>{wrote}
    <div className="space-y-2 rounded-2xl border-2 border-secondary-600 bg-white p-4" data-testid="career-suggested"><h4 className="text-[15px] font-semibold text-secondary-800">{out.translated ? "In English" : "Suggested wording"}</h4>
      {change === null ? <ul className="list-disc space-y-1.5 pl-5 text-[17px]">{out.lines.map((l) => <li key={l} className="break-words">{l}</li>)}</ul>
        // rule-policy: technical career-guided 2026-12-23 owner (CAREER-GUIDED): truth check, permission and privacy steps and display; no configurable value.
        : <textarea value={change} rows={Math.max(4, out.lines.length + 1)} maxLength={1200} aria-label="Change the wording, one line each" className={`${field} py-3`} data-testid="career-change-text" onChange={(e) => setChange(e.target.value)} />}</div>
    <p className="text-[15px] text-foreground-700">Only use it if every line is true.</p>
  </>, <>
    <button type="button" className={main} data-testid="career-use" disabled={change !== null && (!lines.length || needsEnglish(change))} onClick={() => onUse(change === null ? out.lines : lines)}>Use this</button>
    {/* // rule-policy: technical career-guided 2026-12-23 owner (CAREER-GUIDED): truth check, permission and privacy steps and display; no configurable value. */}
    <div className="grid grid-cols-2 gap-3"><button type="button" className={second} data-testid="career-keep" onClick={onKeep}>Keep mine</button>
      <button type="button" className={second} data-testid="career-change" disabled={change !== null} onClick={() => setChange(out.lines.join("\n"))}>Change it</button></div>
  </>);
}
