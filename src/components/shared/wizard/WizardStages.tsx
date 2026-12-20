import type { ReactNode } from "react";
/**
 * The progress of a wizard as a few stages (a slim bar each) instead of one pill per step: done stages are filled, the current one is
 * part filled, and the line under it says which step of how many this is. Clicking a stage goes to its first step (the wizard decides
 * whether that is allowed). `after` names the stage that follows the wizard (Review), shown as an unfilled bar that cannot be clicked.
 */
export interface WizardStage {
  id: string;
  title: string;
  /** Index of its first and last step in the wizard's step list. */
  from: number;
  to: number;
  /** A step of this stage is uploading or being read. */
  busy?: boolean;
  /** WIZARD-PROGRESS: how many counted items the stage has and how many are still to do (its bar fills by what is done). */
  total?: number;
  left?: number;
}

export default function WizardStages({ stages, current, total, stepTitle, onSelect, after, percent, timeLeft, message, extra }: {
  stages: readonly WizardStage[];
  /** Index of the current step in the wizard's step list. */
  current: number;
  total: number;
  /** The current step's title, shown under the bars. */
  stepTitle: string;
  onSelect: (index: number) => void;
  after?: string;
  /** WIZARD-PROGRESS: how much of the whole application is done (0-100); given, it replaces "Step N of M". */
  percent?: number;
  /** e.g. "about 4 minutes left". */
  timeLeft?: string;
  /** One short encouraging line under the bars. */
  message?: string;
  /** WIZARD-FIELD-TALLY: shown under the line (the counts of filled boxes). */
  extra?: ReactNode;
}) {
  const counted = percent !== undefined;
  return (
    // rule-policy: technical phone-app 2026-12-19 owner (PHONE-APP): tighter spacing on a phone; layout only, no configurable value.
    <div className="border-b border-background-200 px-4 pb-2.5 pt-3 sm:px-5 sm:pb-3.5 sm:pt-4 md:px-6" data-testid="wizard-stages">
      <ol className="flex gap-1.5" aria-label="Progress">
        {stages.map((stage, i) => {
          const here = current >= stage.from && current <= stage.to;
          const done = current > stage.to;
          const span = stage.to - stage.from + 1;
          // rule-policy: technical wizard-progress 2026-12-20 owner (WIZARD-PROGRESS): progress display (done / left per section); display only, no configurable value.
          const byItems = counted && stage.total ? Math.round(((stage.total - (stage.left ?? 0)) / stage.total) * 100) : null;
          const fill = byItems ?? (done ? 100 : here ? Math.round(((current - stage.from + 0.5) / span) * 100) : 0);
          // rule-policy: technical wizard-progress 2026-12-20 owner (WIZARD-PROGRESS): progress display (done / left per section); display only, no configurable value.
          const finished = counted ? !here && (stage.total ? (stage.left ?? 0) === 0 : done) : done;
          // rule-policy: technical wizard-progress 2026-12-20 owner (WIZARD-PROGRESS): progress display (done / left per section); display only, no configurable value.
          const note = !counted ? "" : finished ? "Done" : here && stage.left ? `${stage.left} left` : "";
          return (
            <li key={stage.id} className="min-w-0 flex-1">
              <button type="button" onClick={() => onSelect(stage.from)} aria-current={here ? "step" : undefined}
                className="group flex w-full cursor-pointer flex-col gap-1.5 text-left">
                <span className="h-1.5 w-full overflow-hidden rounded-full bg-background-200">
                  {/* // rule-policy: technical wizard-progress 2026-12-20 owner (WIZARD-PROGRESS): progress display (done / left per section); display only, no configurable value. */}
                  <span className={`block h-full rounded-full transition-[width] duration-300 ${finished ? "bg-green-600" : "bg-primary-500"}`} style={{ width: `${fill}%` }} />
                </span>
                <span className={`flex items-center gap-1 truncate text-xs ${here ? "font-semibold text-foreground-950" : "text-foreground-500 group-hover:text-foreground-800"}`}>
                  {/* // rule-policy: technical wizard-progress 2026-12-20 owner (WIZARD-PROGRESS): progress display (done / left per section); display only, no configurable value. */}
                  {stage.busy ? <i className="ri-loader-4-line animate-spin" aria-hidden="true" /> : finished ? <i className="ri-check-line text-green-700" aria-hidden="true" /> : null}
                  <span className="truncate">{counted ? stage.title : `${i + 1} · ${stage.title}`}</span>
                </span>
                {/* // rule-policy: technical wizard-progress 2026-12-20 owner (WIZARD-PROGRESS): progress display (done / left per section); display only, no configurable value. */}
                {note ? <span className={`-mt-1 truncate text-[11px] ${finished ? "text-green-700" : "text-foreground-500"}`} data-testid={`wizard-stage-note-${stage.id}`}>{note}</span> : null}
              </button>
            </li>
          );
        })}
        {after ? (
          <li className="min-w-0 flex-1" aria-hidden="true">
            <span className="flex w-full flex-col gap-1.5">
              <span className="h-1.5 w-full rounded-full bg-background-200" />
              {/* // rule-policy: technical wizard-progress 2026-12-20 owner (WIZARD-PROGRESS): progress display (done / left per section); display only, no configurable value. */}
              <span className="truncate text-xs text-foreground-400">{counted ? after : `${stages.length + 1} · ${after}`}</span>
            </span>
          </li>
        ) : null}
      </ol>
      {counted ? (
        <div className="mt-2.5" data-testid="wizard-progress">
          <p className="text-xs text-foreground-600"><span className="font-semibold text-foreground-950">{percent}% done</span>{timeLeft ? ` · ${timeLeft}` : ""} · <span className="text-foreground-700">{stepTitle}</span></p>
          {message ? <p className="mt-1 text-xs text-green-800" data-testid="wizard-progress-message">{message}</p> : null}
          {extra}
        </div>
      ) : (
        <p className="mt-2.5 text-xs text-foreground-500">Step {current + 1} of {total} · <span className="font-medium text-foreground-700">{stepTitle}</span></p>
      )}
    </div>
  );
}
