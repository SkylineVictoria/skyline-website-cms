import { useEffect, useState } from "react";
import { DESIGNS, designOf } from "@/lib/careerDesigns";
import { blockerOf, careerPatch, designIdOf, examplesLeft, type CareerLetter, type CareerMine } from "@/lib/careerProfile";
import { MAX_LETTERS } from "@/lib/careerLetter";
import DocThumb from "./DocThumb";

// rule-policy: technical career-guided 2026-12-23 owner (CAREER-GUIDED): the resume steps, designs and letters, their wording and display; no configurable value.
const card = "space-y-3 rounded-2xl bg-white p-4 shadow-sm";

/** The resume, step by step: answer, choose a design, see and download; then cover letters in the same design. */
export default function ResumeSection({ mine, readOnly, onAsk, onDesign, onPreview, onLetter }: {
  mine: CareerMine; readOnly: boolean; onAsk: () => void; onDesign: () => void; onPreview: (letter?: string) => void; onLetter: (id?: string) => void;
}) {
  // rule-policy: technical career-guided 2026-12-23 owner (CAREER-GUIDED): truth check, permission and privacy steps and display; no configurable value.
  const design = designOf(designIdOf(mine)), blocker = blockerOf(mine, "resume"), written = !!mine.profile.about?.text && !!mine.profile.skills?.length && !examplesLeft(mine.profile).length;
  // rule-policy: technical career-guided 2026-12-23 owner (CAREER-GUIDED): truth check, permission and privacy steps and display; no configurable value.
  const going = !!mine.answers?.at && mine.answers.at.step !== "start", letters = mine.profile.letters ?? [], letterBlocker = blockerOf(mine, "letter");
  const head = (n: number, title: string, done: boolean) => (
    <h2 className="flex items-center gap-3 text-lg font-semibold text-foreground-900">
      <span className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-sm ${done ? "bg-primary-600 text-white" : "bg-background-100 text-foreground-700"}`}>{done ? <i className="ri-check-line" aria-label="Done" /> : n}</span>{title}</h2>
  );
  return (
    <div className="space-y-3" data-testid="career-resume">
      <section className={card}>
        {head(1, "Answer a few questions", written)}
        <p className="text-[15px] text-foreground-700">{written ? "Your resume is made from your answers. Change them any time." : going ? "Your answers are saved. Carry on where you stopped." : "Easy questions made for your course. Tap an answer or use your own words. You can stop and come back."}</p>
        {!readOnly ? <button type="button" onClick={onAsk} data-testid="career-ask-open"
          className={`min-h-[48px] w-full rounded-xl font-semibold ${written ? "border border-background-300 text-foreground-900" : "bg-primary-600 text-white"}`}>{written ? "Change my answers" : going ? "Carry on" : "Start"}</button> : null}
      </section>
      <section className={card}>
        {head(2, "Choose a design", !!mine.profile.design)}
        <div className="flex items-center gap-4">
          {/* // rule-policy: technical career-guided 2026-12-23 owner (CAREER-GUIDED): truth check, permission and privacy steps and display; no configurable value. */}
          <DocThumb mine={mine} design={design.id} colour={mine.profile.colour} width={92} label={design.label} />
          <div className="min-w-0 flex-1 space-y-2"><p className="font-semibold text-foreground-900" data-testid="career-design-name">{design.label}</p><p className="text-sm text-foreground-600">{design.text}</p>
            {!readOnly ? <button type="button" onClick={onDesign} data-testid="career-design-open" className="min-h-[44px] rounded-xl border border-background-300 px-4 text-[15px] font-semibold">See all {DESIGNS.length} designs</button> : null}</div>
        </div>
      </section>
      <section className={card}>
        {head(3, "See and download", false)}
        {blocker ? <p className="rounded-xl bg-amber-50 p-3 text-sm text-amber-900">{blocker}</p> : null}
        <button type="button" disabled={!!blocker} onClick={() => onPreview()} data-testid="career-download" title={blocker || undefined}
          // rule-policy: technical career-guided 2026-12-23 owner (CAREER-GUIDED): truth check, permission and privacy steps and display; no configurable value.
          className="min-h-[48px] w-full rounded-xl bg-foreground-900 font-semibold text-white disabled:cursor-not-allowed disabled:opacity-40">See and download my resume</button>
      </section>
      <section className={card} data-testid="career-letters">
        <h2 className="text-lg font-semibold text-foreground-900">Cover letters</h2>
        {letters.length ? <ul className="divide-y divide-background-200">{letters.map((l) => <LetterRow key={l.id} letter={l} readOnly={readOnly} blocked={!!letterBlocker} onSee={() => onPreview(l.id)} onEdit={() => onLetter(l.id)} />)}</ul>
          : <p className="text-[15px] text-foreground-700">A letter for one job, in the same design as your resume. Made from what you told us.</p>}
        {letterBlocker ? <p className="rounded-xl bg-amber-50 p-3 text-sm text-amber-900">{letterBlocker}</p> : null}
        {/* // rule-policy: technical career-guided 2026-12-23 owner (CAREER-GUIDED): truth check, permission and privacy steps and display; no configurable value. */}
        {readOnly ? null : letters.length >= MAX_LETTERS ? <p className="text-sm text-foreground-600">You have {MAX_LETTERS} letters. Remove one to add another.</p>
          : <button type="button" disabled={!!letterBlocker} onClick={() => onLetter()} data-testid="career-letter-new" className="min-h-[48px] w-full rounded-xl border border-background-300 font-semibold disabled:opacity-40">New cover letter</button>}
      </section>
    </div>
  );
}

function LetterRow({ letter, readOnly, blocked, onSee, onEdit }: { letter: CareerLetter; readOnly: boolean; blocked: boolean; onSee: () => void; onEdit: () => void }) {
  const [sure, setSure] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => { if (!sure) return; const t = window.setTimeout(() => setSure(false), 5000); return () => window.clearTimeout(t); }, [sure]);
  const remove = async () => {
    if (!sure) return setSure(true);
    try { await careerPatch((p) => ({ ...p, letters: (p.letters ?? []).filter((x) => x.id !== letter.id) })); } catch (e) { setError(e instanceof Error ? e.message : "It could not be removed."); setSure(false); }
  };
  const link = "min-h-[44px] text-[15px] font-semibold text-primary-800 disabled:opacity-40";
  return <li className="py-2" data-testid="career-letter"><p className="break-words font-semibold text-foreground-900">{letter.job}</p><p className="break-words text-sm text-foreground-600">{[letter.employer, letter.date].filter(Boolean).join(" · ")}</p>
    <div className="flex gap-5"><button type="button" className={link} disabled={blocked} onClick={onSee}>See and download</button>{readOnly ? null : <><button type="button" className={link} onClick={onEdit}>Edit</button><button type="button" className={link} onClick={() => void remove()}>{sure ? "Tap again to remove" : "Remove"}</button></>}</div>
    {error ? <p role="alert" className="text-sm text-red-700">{error}</p> : null}</li>;
}
