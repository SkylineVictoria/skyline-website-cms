// ASSESSMENT-PANEL (owner, 2026-12-04: "open the assessment in a drawer, like the student drawer"): one assessment (header, Preview as
// learner, Publish, PDF template, Unit mapping, Assignments, Versions, Settings) slides in from the right over the screen that opened it:
// the Assessments list, LMS › Units › Resources › Assessments, or a student's units. Same look and behaviour as the student drawer: close
// arrow, Previous / Next when the screen has a list, Esc or the dimmed screen closes it. Drafts open the same way as published ones.
// rule-policy: technical assessment-panel 2026-12-04 owner (ASSESSMENT-PANEL): the assessment as a drawer over the screen; fixed layout, no configurable value.
import { useEffect, useRef, useState } from "react";
import { AssessmentRecord } from "@/pages/admin/assessments/AssessmentDetailPage";

export default function AssessmentPanel({ id, name, prev, next, tab, onTab, onPick, onClose }: {
  id: string; name?: string;
  /** The assessments before and after this one in the list as it is shown (archived ones left out). */
  prev?: { id: string; name: string } | null; next?: { id: string; name: string } | null;
  /** The open tab; kept by the caller (the address on the Assessments list, local state elsewhere). */
  tab?: string; onTab?: (tab: string) => void;
  onPick?: (id: string) => void; onClose: () => void;
}) {
  const [shown, setShown] = useState(false);
  const [localTab, setLocalTab] = useState(tab ?? "pdf");
  const closeButton = useRef<HTMLButtonElement>(null);
  const body = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const frame = window.requestAnimationFrame(() => setShown(true));
    closeButton.current?.focus({ preventScroll: true });
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => { window.cancelAnimationFrame(frame); document.body.style.overflow = overflow; };
  }, []);
  useEffect(() => { body.current?.scrollTo({ top: 0 }); }, [id]);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      // Keys inside a field or an open dialog stay with them.
      // rule-policy: technical assessment-panel 2026-12-04 owner (ASSESSMENT-PANEL): the assessment as a drawer over the screen and its links; fixed layout, no configurable value.
      if (e.defaultPrevented || (e.target as HTMLElement | null)?.closest("input, textarea, select, [contenteditable=true], [role=dialog]:not([data-assessment-panel])")) return;
      if (e.key === "Escape") { e.preventDefault(); onClose(); }
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [onClose]);
  const activeTab = onTab ? (tab ?? "pdf") : localTab;
  const setTab = onTab ?? setLocalTab;

  return <div className="fixed inset-0 z-50" data-testid="assessment-panel-layer">
    {/* // rule-policy: technical assessment-panel 2026-12-04 owner (ASSESSMENT-PANEL): the assessment as a drawer over the screen and its links; fixed layout, no configurable value. */}
    <div aria-hidden="true" onClick={onClose} className={`absolute inset-0 bg-foreground-900/30 transition-opacity duration-200 ${shown ? "opacity-100" : "opacity-0"}`} />
    {/* // rule-policy: technical assessment-panel 2026-12-04 owner (ASSESSMENT-PANEL): the assessment as a drawer over the screen and its links; fixed layout, no configurable value. */}
    <section role="dialog" aria-modal="true" aria-label={name ? `Assessment: ${name}` : "Assessment"} data-assessment-panel data-assessment-id={id} data-testid="assessment-panel"
      className={`absolute inset-y-0 right-0 flex w-full max-w-[min(1180px,100vw)] flex-col bg-background-50 shadow-2xl transition-transform duration-300 ease-out motion-reduce:transition-none sm:w-[92vw] ${shown ? "translate-x-0" : "translate-x-full"}`}>
      <header className="flex flex-none items-center gap-2 border-b border-background-200 bg-white px-3 py-2 sm:px-4">
        <span className="min-w-0 flex-1 truncate text-sm font-semibold text-foreground-800">{name || "Assessment"}</span>
        {onPick ? <>
          <button type="button" disabled={!prev} onClick={() => prev && onPick(prev.id)} title={prev ? `Previous: ${prev.name}` : "First in the list"}
            className="inline-flex h-9 items-center gap-1 rounded-lg border border-background-300 bg-white px-2 text-sm font-semibold text-foreground-700 hover:bg-background-100 disabled:opacity-40" data-testid="assessment-panel-prev">
            <i className="ri-arrow-up-s-line" aria-hidden="true" /><span className="hidden sm:inline">Previous</span></button>
          <button type="button" disabled={!next} onClick={() => next && onPick(next.id)} title={next ? `Next: ${next.name}` : "Last in the list"}
            className="inline-flex h-9 items-center gap-1 rounded-lg border border-background-300 bg-white px-2 text-sm font-semibold text-foreground-700 hover:bg-background-100 disabled:opacity-40" data-testid="assessment-panel-next">
            <span className="hidden sm:inline">Next</span><i className="ri-arrow-down-s-line" aria-hidden="true" /></button>
        </> : null}
        {/* DRAWER-CLOSE-BUTTON (owner, 2026-12-07: "check all drawers and insert a cancel button"): a plain Close button on the right */}
        <button ref={closeButton} type="button" onClick={onClose} className="inline-flex h-9 items-center gap-1 rounded-lg border border-background-300 bg-white px-2.5 text-sm font-semibold text-foreground-700 hover:bg-background-100" aria-label="Close and go back" title="Close (Esc)" data-testid="assessment-panel-close">
          <i className="ri-close-line text-lg" aria-hidden="true" />Close</button>
      </header>
      <div ref={body} className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-3 sm:p-5">
        <AssessmentRecord key={id} id={id} tab={activeTab} onTab={setTab} onOpenOther={onPick} />
      </div>
    </section>
  </div>;
}
