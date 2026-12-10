// STUDENT-PANEL (owner, 2026-12-04: "make it one page application so student don't move from one screen when click on student name menu
// should be coming from right to left with all same sub thing which we have today but no need to go here and there changing screens"):
// clicking a student on the Students list slides their whole record in from the right, over the list, with the same tabs as the student page
// (Qualification, Profile & applications, Fees, Documents, Progress & attendance, Signing, aXcelerate). The list stays where it was behind it;
// Previous / Next walk the list in its current order and filters; Esc, the close button or the dimmed list closes it. The address carries
// ?student=<id> (or /admin/students/<id>) so a reload or a shared link reopens it.
// rule-policy: technical student-panel 2026-12-04 owner (STUDENT-PANEL): the student record as a panel over the Students list; fixed layout, no configurable value.
import { useEffect, useRef, useState } from "react";
import { StudentRecord } from "@/pages/admin/StudentDetailPage";

export default function StudentPanel({ id, name, prev, next, onPick, onClose }: {
  id: string; name?: string;
  /** The students before and after this one in the list as it is shown. */
  prev?: { id: string; name: string } | null; next?: { id: string; name: string } | null;
  onPick: (id: string) => void; onClose: () => void;
}) {
  const [shown, setShown] = useState(false);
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
      if (e.defaultPrevented || (e.target as HTMLElement | null)?.closest("input, textarea, select, [contenteditable=true], [role=dialog]:not([data-student-panel])")) return;
      if (e.key === "Escape") { e.preventDefault(); onClose(); }
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [onClose]);

  return <div className="fixed inset-0 z-40" data-testid="student-panel-layer">
    <div aria-hidden="true" onClick={onClose} className={`absolute inset-0 bg-foreground-900/30 transition-opacity duration-200 ${shown ? "opacity-100" : "opacity-0"}`} />
    <section role="dialog" aria-modal="true" aria-label={name ? `Student: ${name}` : "Student"} data-student-panel data-testid="student-panel"
      className={`absolute inset-y-0 right-0 flex w-full max-w-[min(1180px,100vw)] flex-col bg-background-50 shadow-2xl transition-transform duration-300 ease-out motion-reduce:transition-none sm:w-[92vw] ${shown ? "translate-x-0" : "translate-x-full"}`}>
      <header className="flex flex-none items-center gap-2 border-b border-background-200 bg-white px-3 py-2 sm:px-4">
        <span className="min-w-0 flex-1 truncate text-sm font-semibold text-foreground-800">{name || "Student"}</span>
        <button type="button" disabled={!prev} onClick={() => prev && onPick(prev.id)} title={prev ? `Previous: ${prev.name}` : "First in the list"}
          className="inline-flex h-9 items-center gap-1 rounded-lg border border-background-300 bg-white px-2 text-sm font-semibold text-foreground-700 hover:bg-background-100 disabled:opacity-40" data-testid="student-panel-prev">
          <i className="ri-arrow-up-s-line" aria-hidden="true" /><span className="hidden sm:inline">Previous</span></button>
        <button type="button" disabled={!next} onClick={() => next && onPick(next.id)} title={next ? `Next: ${next.name}` : "Last in the list"}
          className="inline-flex h-9 items-center gap-1 rounded-lg border border-background-300 bg-white px-2 text-sm font-semibold text-foreground-700 hover:bg-background-100 disabled:opacity-40" data-testid="student-panel-next">
          <span className="hidden sm:inline">Next</span><i className="ri-arrow-down-s-line" aria-hidden="true" /></button>
        {/* DRAWER-CLOSE-BUTTON (owner, 2026-12-07: "check all drawers and insert a cancel button"): a plain Close button on the right */}
        <button ref={closeButton} type="button" onClick={onClose} className="inline-flex h-9 items-center gap-1 rounded-lg border border-background-300 bg-white px-2.5 text-sm font-semibold text-foreground-700 hover:bg-background-100" aria-label="Close and go back to the list" title="Close (Esc)" data-testid="student-panel-close">
          <i className="ri-close-line text-lg" aria-hidden="true" />Close</button>
      </header>
      <div ref={body} className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-3 sm:p-5">
        <StudentRecord key={id} id={id} onClose={onClose} />
      </div>
    </section>
  </div>;
}
