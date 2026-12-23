// STUDENT-FOUR-FOLDERS (owner 2026-12-23): the student record as four folders (Profile, Qualifications, Payments, Communications). The
// selected folder opens directly below its card with its records as sections that open and close; a section loads only when it is opened.
// The folder and the open section are kept in the address (?folder=&section=), so links and Back work; the old ?tab= links still land on
// the right folder and section. Layout only: every record, button, permission and rule is the one the old tabs had.
// rule-policy: technical student-four-folders 2026-12-23 owner (STUDENT-FOUR-FOLDERS): the student record's layout; recorded in fixedRules.ts; no configurable value.
import { useId, type ReactNode } from "react";
import { FOLDERS, type FolderId } from "./studentFoldersCore";

/** The four folder cards in one row (2 x 2 on a phone); the selected one is orange with a pointer to its panel. */
export function FolderCards({ active, lines, onPick, panelId }: { active: FolderId; lines: Partial<Record<FolderId, string>>; onPick: (f: FolderId) => void; panelId: string }) {
  const move = (e: React.KeyboardEvent, i: number) => {
    const n = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
    if (!n) return;
    e.preventDefault();
    const next = FOLDERS[(i + n + FOLDERS.length) % FOLDERS.length];
    onPick(next.id);
    requestAnimationFrame(() => document.getElementById(`folder-tab-${next.id}`)?.focus());
  };
  return <div role="tablist" aria-label="Student record" className="grid grid-cols-2 gap-3 sm:grid-cols-4" data-testid="student-folders">
    {FOLDERS.map((f, i) => {
      const on = f.id === active;
      return <button key={f.id} id={`folder-tab-${f.id}`} type="button" role="tab" aria-selected={on} aria-controls={panelId} tabIndex={on ? 0 : -1}
        onClick={() => onPick(f.id)} onKeyDown={(e) => move(e, i)} data-testid={`folder-${f.id}`}
        // rule-policy: technical student-four-folders 2026-12-23 owner (STUDENT-FOUR-FOLDERS): student record layout and display only; no configurable value.
        className={`relative flex min-w-0 flex-col items-start gap-1 rounded-card border-2 p-3 text-left transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-500 sm:p-4 ${on
          ? "border-primary-500 bg-primary-50 text-primary-900" : "border-background-200 bg-background-100 text-foreground-800 hover:border-background-300 hover:bg-background-200"}`}>
        <span className={`flex h-9 w-9 items-center justify-center rounded-lg text-xl ${on ? "bg-primary-500 text-white" : "bg-background-200 text-foreground-600"}`}>
          <i className={on ? f.icon.replace("-line", "-fill") : f.icon} aria-hidden="true" /></span>
        <span className="font-heading text-sm font-semibold sm:text-base">{f.label}</span>
        <span className={`w-full truncate text-xs ${on ? "text-primary-800" : "text-foreground-600"}`} data-testid={`folder-line-${f.id}`}>{lines[f.id] ?? "\u00a0"}</span>
        {/* the small pointer from the selected folder to its panel */}
        {on ? <span aria-hidden="true" className="absolute -bottom-[9px] left-1/2 h-4 w-4 -translate-x-1/2 rotate-45 border-b-2 border-r-2 border-primary-500 bg-primary-50" /> : null}
      </button>;
    })}
  </div>;
}

/** One record section of a folder: opens and closes; its content is made (and so loaded) only while it is open. */
export function FolderSection({ id, label, open, onToggle, children, extra }: { id: string; label: string; open: boolean; onToggle: (id: string, open: boolean) => void; children: () => ReactNode; extra?: ReactNode }) {
  const uid = useId();
  return <section className="rounded-card border border-background-200 bg-background-50" data-testid={`section-${id}`}>
    <h3 className="m-0 flex items-center gap-2">
      <button type="button" aria-expanded={open} aria-controls={`${uid}-body`} id={`${uid}-head`} onClick={() => onToggle(id, !open)}
        className="flex min-w-0 flex-1 items-center gap-2 rounded-card px-4 py-3 text-left font-heading text-[15px] font-semibold text-foreground-900 hover:bg-background-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-500">
        {/* // rule-policy: technical student-four-folders 2026-12-23 owner (STUDENT-FOUR-FOLDERS): student record layout and display only; no configurable value. */}
        <i className={`ri-arrow-right-s-line text-lg text-foreground-500 transition-transform ${open ? "rotate-90" : ""}`} aria-hidden="true" />
        <span className="min-w-0 flex-1">{label}</span>
      </button>
      {extra ? <span className="pr-3">{extra}</span> : null}
    </h3>
    {open ? <div id={`${uid}-body`} role="region" aria-labelledby={`${uid}-head`} className="min-w-0 border-t border-background-200 p-3 sm:p-4">{children()}</div> : null}
  </section>;
}

