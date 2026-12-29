// HR-PORTAL-TIDY (owner 2026-12-25): the shared look of the HR pages: one toolbar, a small menu that opens under its button, and a compact summary row
// whose counts filter the list. Grey, with orange only for what needs attention or is chosen.
// rule-policy: technical hr-portal-tidy 2026-12-25 owner (HR-PORTAL-TIDY): screen layout; no configurable value.
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import Toast from "@/components/shared/application-form/Toast";
import { PILL_CLASS } from "@/components/shared/application-status/StatusBadge";
import { Button } from "@/pages/admin/components/ui";

/** The status chip of the Applications list in the HR greys; what needs somebody has a sign and a dark edge (HR-HOURS-DESK: orange is for the main action, what is chosen and the hours bars). */
type Tone = "primary" | "accent" | "secondary" | "success" | "muted" | "warn";
const CHIP: Record<Tone, [string, string]> = {
  success: ["border-background-300 bg-background-200 text-foreground-900", "ri-check-line"], primary: ["border-foreground-500 bg-background-50 text-foreground-950", "ri-error-warning-line"], warn: ["border-foreground-400 bg-background-50 text-foreground-900", ""],
  accent: ["border-background-300 bg-background-100 text-foreground-800", ""], secondary: ["border-background-300 bg-background-100 text-foreground-800", ""], muted: ["border-background-300 bg-background-50 text-foreground-600", ""],
};
export function Badge({ tone = "muted", icon, title, children }: { tone?: Tone; icon?: string; title?: string; children: ReactNode }) { // its colour changes smoothly when the status does
  const [look, sign] = CHIP[tone], mark = icon ?? sign;
  return <span title={title} className={`${PILL_CLASS} h-6 max-w-full px-2 text-[11px] transition-colors duration-300 ${look}`}>{mark ? <i className={`${mark} text-[0.95em] leading-none`} aria-hidden="true" /> : null}<span className="min-w-0 truncate py-0.5 leading-4">{children}</span></span>;
}

/** What was just saved: the Applications toast, a little longer for a longer text. */
export function Saved({ text, onDone, testId }: { text: string; onDone: () => void; testId?: string }) {
  const done = useRef(onDone);
  done.current = onDone;
  useEffect(() => { if (!text) return; const t = window.setTimeout(() => done.current(), Math.max(4500, text.length * 70)); return () => window.clearTimeout(t); }, [text]);
  return <Toast message={text ? { id: 1, text } : null} onDismiss={onDone} testId={testId} />;
}

/** What went wrong, and what was just saved. */
export const ALERT = "fade-in rounded-md border border-foreground-400 bg-background-50 px-3 py-2 text-sm text-foreground-950";
export const NOTICE = "fade-in rounded-md border border-background-300 bg-background-100 px-3 py-2 text-sm text-foreground-900";
// HR-SCREENS-COMPACT (owner 2026-12-29): one message look (a short title, one sentence, one button), and a long list of missing details is a number that opens.
// rule-policy: technical hr-screens-compact 2026-12-29 owner (HR-SCREENS-COMPACT): screen layout; no configurable value.
export function Message({ title, children, action, strong = false, testId }: { title: ReactNode; children?: ReactNode; action?: ReactNode; /** Something went wrong, or it stops the work. */ strong?: boolean; testId?: string }) {
  return <div role={strong ? "alert" : undefined} className={`${strong ? ALERT : NOTICE} flex flex-wrap items-center justify-between gap-x-4 gap-y-2`} data-testid={testId}>
    <div className="min-w-0 flex-1 basis-56 break-words"><b className="font-semibold">{title}</b>{children ? <> {children}</> : null}</div>{action ? <div className="flex shrink-0 flex-wrap gap-2">{action}</div> : null}</div>;
}
/** A quiet line that opens what belongs to it. */
export function Fold({ label, children, testId, className = "" }: { label: ReactNode; children: ReactNode; testId?: string; className?: string }) {
  return <details className={`group min-w-0 text-sm ${className}`} data-testid={testId}><summary className="inline-flex cursor-pointer list-none items-center gap-1 rounded font-medium text-foreground-800 hover:text-foreground-950 [&::-webkit-details-marker]:hidden">
    <i className="ri-arrow-right-s-line text-base leading-none transition-transform duration-150 group-open:rotate-90 motion-reduce:transition-none" aria-hidden="true" />{label}</summary><div className="mt-1.5 pl-5">{children}</div></details>;
}
/** "8 details left"; the details open as a small checklist. */
export function DetailsLeft({ items, testId }: { items: string[]; testId?: string }) {
  return items.length ? <Fold testId={testId} label={`${items.length} ${items.length === 1 ? "detail" : "details"} left`}><ul className="grid gap-x-4 gap-y-1 text-foreground-800 sm:grid-cols-2">{items.map((t) => <li key={t} className="flex min-w-0 items-start gap-2"><i className="ri-checkbox-blank-circle-line mt-0.5 text-xs text-foreground-500" aria-hidden="true" /><span className="min-w-0 break-words">{t}</span></li>)}</ul></Fold> : null;
}
/** Names for a sentence; two people with the same name also show their email. */
export function sameNames<T extends { profileId: string; name: string }>(people: T[]): Set<string> {
  const seen = new Map<string, string[]>(); for (const p of people) { const k = p.name.trim().toLowerCase(); seen.set(k, [...(seen.get(k) ?? []), p.profileId]); }
  return new Set([...seen.values()].filter((ids) => new Set(ids).size > 1).flat());
}
/** A file field: its button looks like the other secondary buttons. */
export const FILE = "block w-full cursor-pointer text-sm text-foreground-700 file:mr-3 file:cursor-pointer file:rounded-md file:border file:border-solid file:border-background-300 file:bg-background-50 file:px-3 file:py-1.5 file:text-sm file:font-medium file:text-foreground-800 hover:file:bg-background-100";
/** The small heading of a section inside a drawer. */
export const HEAD = "text-sm font-semibold text-foreground-950";

export function Toolbar({ children, testId }: { children: ReactNode; testId?: string }) {
  return <div className="mb-3 flex flex-wrap items-center gap-2" data-testid={testId}>{children}</div>;
}

/** A button with a small panel under it (filters, columns). Escape, or a click elsewhere, closes it. */
export function Pop({ label, icon, children, testId, count = 0, align = "left" }: { label: string; icon: string; children: ReactNode; testId?: string; count?: number; align?: "left" | "right" }) {
  const [open, setOpen] = useState(false), box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => { const t = e.target as HTMLElement; if (!box.current?.contains(t) && !t.closest("[data-dropdown-portal]")) setOpen(false); };
    const key = (e: KeyboardEvent) => { if (e.key === "Escape" && !e.defaultPrevented) { setOpen(false); box.current?.querySelector("button")?.focus(); } };
    document.addEventListener("pointerdown", away); document.addEventListener("keydown", key);
    return () => { document.removeEventListener("pointerdown", away); document.removeEventListener("keydown", key); };
  }, [open]);
  return <div ref={box} className="relative">
    <Button size="sm" variant="outline" icon={icon} aria-expanded={open} aria-haspopup="true" onClick={() => setOpen((o) => !o)} data-testid={testId}>{label}{count ? <span className="rounded-full bg-primary-100 px-1.5 text-xs font-semibold text-primary-900">{count}</span> : null}</Button>
    {open ? <div role="group" aria-label={label} className={`fade-in absolute top-full z-20 mt-1 w-64 max-w-[calc(100vw-3rem)] space-y-3 rounded-lg border border-background-200 bg-background-50 p-3 shadow-xl ${align === "right" ? "left-0 sm:left-auto sm:right-0" : "left-0"}`}>{children}</div> : null}
  </div>;
}

/** The title of an HR page and what can be done there, on one line. */
export function PageHeader({ title, titleSuffix, subtitle, actions }: { title: string; titleSuffix?: ReactNode; /** Of a person's own page: what they do and their email. */ subtitle?: string; actions?: ReactNode }) {
  return <div className="mb-3 flex min-h-9 flex-wrap items-center justify-between gap-x-4 gap-y-2"><div className="min-w-0"><h1 className="font-heading text-[length:var(--page-title)] font-bold leading-tight text-foreground-950">{title}{titleSuffix}</h1>{subtitle ? <p className="text-sm text-foreground-600">{subtitle}</p> : null}</div>
    {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}</div>;
}

/** One choice of a few (the tabs of a page, Day / Week / Month): the chosen one has the same soft orange everywhere, and it slides over. */
export function Choice({ items, active, onPick, label, tabs = false, testId }: { items: { id: string; label: ReactNode; icon?: string }[]; active: string; onPick: (id: string) => void; label: string; /** Read as tabs. */ tabs?: boolean; testId?: string }) {
  const box = useRef<HTMLDivElement>(null), [thumb, setThumb] = useState<{ x: number; w: number } | null>(null);
  useLayoutEffect(() => {
    const el = box.current, on = el?.querySelector<HTMLElement>("[data-on=true]");
    if (!el || !on) { setThumb(null); return; }
    const measure = () => setThumb((t) => (t?.x === on.offsetLeft && t.w === on.offsetWidth ? t : { x: on.offsetLeft, w: on.offsetWidth }));
    measure();
    if (el.scrollWidth > el.clientWidth) el.scrollTo({ left: on.offsetLeft - 24 });
    const watch = new ResizeObserver(measure); watch.observe(on); watch.observe(el);
    return () => watch.disconnect();
  }, [active, items.length]);
  return <div ref={box} role={tabs ? "tablist" : "group"} aria-label={label} data-testid={testId} className="relative inline-flex max-w-full gap-0.5 overflow-x-auto rounded-lg bg-background-200/70 p-0.5 [scrollbar-width:none]">
    {thumb ? <span aria-hidden="true" className="hr-thumb absolute bottom-0.5 left-0 top-0.5 rounded-md bg-primary-100" style={{ width: thumb.w, transform: `translateX(${thumb.x}px)` }} /> : null}
    {items.map((i) => { const on = i.id === active; return <button key={i.id} type="button" data-on={on} {...(tabs ? { role: "tab", "aria-selected": on } : { "aria-pressed": on })} onClick={() => onPick(i.id)} data-testid={testId ? `${testId}-${i.id}` : undefined}
      className={`relative inline-flex h-8 shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-md px-3 text-label font-medium transition-colors duration-200 ${on ? "text-primary-900" : "text-foreground-700 hover:text-foreground-950"}`}>
      {i.icon ? <i className={i.icon} aria-hidden="true" /> : null}{i.label}</button>; })}</div>;
}
/** The line under the title: the tabs, and at its end what the page counts. */
export function Line({ children }: { children: ReactNode }) { return <div className="mb-3 flex flex-wrap items-center justify-between gap-x-4 gap-y-2 empty:hidden">{children}</div>; }
/** The tabs of an HR page; what the page counts goes at the end of the same line. */
export function SectionTabs({ tabs, active, onChange, children }: { tabs: { id: string; label: string; icon?: string }[]; active: string; onChange: (id: string) => void; children?: ReactNode }) {
  return <Line><Choice label="Sections" items={tabs} active={active} onPick={onChange} />{children}</Line>;
}

/** How much of the expected hours is reached, in words and as a bar. */
export function HoursBar({ reached, expected, wide = false }: { reached: number; expected: number; wide?: boolean }) {
  const part = expected > 0 ? Math.min(100, (reached / expected) * 100) : reached > 0 ? 100 : 0, text = `${reached.toFixed(1)} of ${expected.toFixed(1)} h`;
  return <div className={`flex items-center gap-3 ${wide ? "w-full" : "w-full max-w-md"}`}><span className="h-2 min-w-16 flex-1 overflow-hidden rounded-full bg-background-200" aria-hidden="true"><span className="hr-bar block h-full rounded-full bg-primary-500" style={{ width: `${part}%` }} /></span>
    <span className="w-28 shrink-0 whitespace-nowrap text-sm tabular-nums text-foreground-900">{text}</span></div>;
}

/** The counts of a page: at the end of the line of its tabs when the page has a place for them there, otherwise on their own line. */
export function Counts({ slot, ...row }: Parameters<typeof SummaryRow>[0] & { slot?: HTMLElement | null }) {
  return slot ? createPortal(<SummaryRow {...row} />, slot) : slot === undefined ? <Line><SummaryRow {...row} /></Line> : null;
}
/** Counts that filter the list, as plain words; what is zero is left out. */
export function SummaryRow({ items, active, onPick, unit = "" }: { items: { key: string; label: string; count: number | null }[]; active: string; onPick: (key: string) => void; unit?: string }) {
  return <div role="group" aria-label="Summary" className="flex flex-wrap gap-0.5">{items.filter((i) => i.count || active === i.key).map((i) => { const on = active === i.key;
    return <button key={i.key} type="button" aria-pressed={on} onClick={() => onPick(on ? "" : i.key)} data-testid={`tile-${i.key}`}
      className={`inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-md px-2.5 text-label transition-colors duration-200 ${on ? "bg-primary-100 text-primary-900" : "text-foreground-700 hover:bg-background-200/70 hover:text-foreground-950"}`}>
      <b className={`tabular-nums ${on ? "" : "text-foreground-950"}`}>{i.count ?? "–"}</b>{i.label}{unit ? <span className="text-xs text-foreground-500">{unit}</span> : null}</button>; })}</div>;
}

/** A name that opens a record or drawer. */
export const LINK = "cursor-pointer text-left font-semibold text-foreground-950 underline decoration-background-300 underline-offset-2 transition-colors duration-150 hover:decoration-foreground-700";
