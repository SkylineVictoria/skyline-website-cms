import { rtoZone } from "@/lib/brandText";
import { useState } from "react";
import type { OnboardingStep } from "@/lib/staffApi";

const day = (iso: string) => new Date(iso).toLocaleDateString("en-AU", { day: "numeric", month: "short", year: "numeric", timeZone: rtoZone() });
const full = (iso: string) => new Date(iso).toLocaleString("en-AU", { day: "numeric", month: "long", year: "numeric", hour: "numeric", minute: "2-digit", timeZone: rtoZone() });

/**
 * The nine onboarding stages: one line (where the person is, step N of 9, the date) over a thin progress bar; "Show all steps"
 * folds out the list with each step's date. `closed` (rejected / inactive): the steps reached stay filled and nothing is current.
 */
export default function OnboardingStepper({ steps, closed }: { steps: OnboardingStep[]; closed: "rejected" | "inactive" | null }) {
  // STAFF-TIDY (owner 2026-12-22, "don't make it clutter"): one line and a progress bar; the nine steps fold out on request.
  const [open, setOpen] = useState(false);
  const currentIndex = steps.findIndex((s) => s.state === "current");
  const reached = steps.filter((s) => s.state !== "todo").length;
  const now = currentIndex >= 0 ? steps[currentIndex] : [...steps].reverse().find((s) => s.state === "done") ?? null;
  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-2" data-testid="onboarding-stepper">
        <p className="text-sm text-foreground-800">
          <span className="font-semibold text-foreground-950">{closed ? (closed === "rejected" ? "Closed: rejected" : "Inactive") : now?.label ?? steps[0]?.label}</span>
          <span className="ml-2 text-xs text-foreground-500">Step {Math.max(reached, 1)} of {steps.length}{now?.at ? ` · ${day(now.at)}` : ""}</span>
        </p>
        <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open} className="text-xs font-semibold text-primary-700 hover:underline">
          {open ? "Hide steps" : "Show all steps"}<i className={`${open ? "ri-arrow-up-s-line" : "ri-arrow-down-s-line"} ml-0.5 align-middle`} aria-hidden="true" />
        </button>
      </div>
      <div className="mt-2 flex gap-1" aria-hidden="true">
        {steps.map((step) => (
          <span key={step.key} title={`${step.label}${step.at && step.state !== "todo" ? ` · ${day(step.at)}` : ""}`} data-testid={`onboarding-step-${step.key}`} data-state={step.state}
            className={`h-1.5 flex-1 rounded-full ${step.state === "done" ? "bg-primary-500" : step.state === "current" ? "bg-primary-300" : "bg-background-200"}`} />
        ))}
      </div>
      {open ? (
    <ol className="mt-4 flex flex-col" aria-label="Onboarding progress">
      {steps.map((step, i) => {
        const last = i === steps.length - 1;
        // The line after a step is filled once the NEXT step has been reached.
        const lineDone = !last && steps[i + 1].state !== "todo";
        const circle = step.state === "done" ? "border-primary-500 bg-primary-500 text-background-50"
          : step.state === "current" ? "border-primary-500 bg-background-50 text-primary-700 ring-4 ring-primary-100"
            : "border-background-300 bg-background-100 text-foreground-400";
        return (
          <li key={step.key} className="relative flex min-w-0 items-start gap-3 pb-3 last:pb-0" aria-current={step.state === "current" ? "step" : undefined}>
            {!last ? <>
              {/* vertical line (stacked) */}
              <span aria-hidden="true" className={`absolute left-[11px] top-6 bottom-0 w-0.5 ${lineDone ? "bg-primary-500" : "bg-background-300"}`} />
            </> : null}
            <span className={`relative z-10 flex h-6 w-6 shrink-0 items-center justify-center rounded-full border-2 text-2xs font-bold ${circle}`}>
              {step.state === "done" ? <i className="ri-check-line text-sm" aria-hidden="true" /> : i + 1}
            </span>
            <span className="flex min-w-0 flex-1 flex-wrap items-baseline justify-between gap-x-3 pt-0.5">
              <span className={`text-sm leading-tight ${step.state === "todo" ? "text-foreground-500" : "font-medium text-foreground-950"}`}>{step.label}
                {step.state === "current" ? <span className="ml-2 rounded-full bg-primary-100 px-1.5 py-0.5 text-2xs font-bold uppercase tracking-wide text-primary-800">Current</span> : null}</span>
              {step.at && step.state !== "todo" ? <time dateTime={step.at} title={full(step.at)} className="text-2xs text-foreground-500">{day(step.at)}</time> : null}
              <span className="sr-only">{step.state === "done" ? "completed" : step.state === "current" ? "current step" : "not started"}</span>
            </span>
          </li>
        );
      })}
      {closed ? <li className="sr-only">This application is {closed}.</li> : null}
    </ol>
      ) : null}
    </div>
  );
}
