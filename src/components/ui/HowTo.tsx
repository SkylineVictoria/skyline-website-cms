import type { ReactNode } from "react";

/**
 * SCREEN-HINTS (owner 2026-12-26: "add hints on all screens"): a "How this works" box that opens with a tap (phones have no hover),
 * listing what each button on the screen does. Buttons also carry the same text as a hover hint (title) on a computer.
 */
export interface HowToItem { name: string; does: ReactNode }
export default function HowTo({ title = "How this works", intro, items, testId, open }: { title?: string; intro?: ReactNode; items: HowToItem[]; testId?: string; open?: boolean }) {
  return <details className="group rounded-md border border-sky-200 bg-sky-50 px-3 py-2 text-sm text-sky-950" data-testid={testId} open={open}>
    <summary className="flex cursor-pointer list-none items-center gap-1.5 font-semibold [&::-webkit-details-marker]:hidden">
      <i className="ri-question-line text-base" aria-hidden="true" />{title}
      <i className="ri-arrow-down-s-line ml-auto transition-transform group-open:rotate-180" aria-hidden="true" />
    </summary>
    {intro ? <div className="mt-2 text-sky-900">{intro}</div> : null}
    <dl className="mt-2 space-y-1.5">{items.map((i) => <div key={i.name} className="sm:flex sm:gap-2">
      <dt className="shrink-0 font-semibold sm:w-44">{i.name}</dt><dd className="text-sky-900">{i.does}</dd></div>)}</dl>
  </details>;
}
