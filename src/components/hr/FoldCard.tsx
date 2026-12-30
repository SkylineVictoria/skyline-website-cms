// HR-PEOPLE-CLEAR (owner 2026-12-30): a card that is closed until it is needed: its name and one line that says what is in it.
// rule-policy: technical hr-people-clear 2026-12-30 owner (HR-PEOPLE-CLEAR): screen layout; no configurable value.
import { useId, useState, type ReactNode } from "react";

export default function FoldCard({ title, summary, children, testId }: { title: string; /** What is in it, in one line. */ summary?: ReactNode; children: ReactNode; testId?: string }) {
  const [open, setOpen] = useState(false), id = useId();
  return <section className="min-w-0 rounded-card border border-background-200 bg-background-50" data-testid={testId}>
    <h2><button type="button" aria-expanded={open} aria-controls={id} onClick={() => setOpen((o) => !o)} className="flex w-full cursor-pointer items-center gap-3 rounded-card px-4 py-3 text-left hover:bg-background-100/60" data-testid={testId ? `${testId}-open` : undefined}>
      <span className="flex min-w-0 flex-1 flex-wrap items-baseline gap-x-3 gap-y-0.5"><span className="font-heading text-base font-semibold text-foreground-950">{title}</span>{summary ? <span className="min-w-0 break-words text-sm font-normal text-foreground-600">{summary}</span> : null}</span>
      <i className={`ri-arrow-down-s-line shrink-0 text-xl leading-none text-foreground-600 transition-transform duration-150 motion-reduce:transition-none ${open ? "rotate-180" : ""}`} aria-hidden="true" /></button></h2>
    {open ? <div id={id} className="fade-in border-t border-background-200 px-4 py-4">{children}</div> : null}
  </section>;
}
