// HR-PORTAL-TIDY (owner 2026-12-25): the shared look of the HR pages: one toolbar, a small menu that opens under its button, and a compact summary row
// whose counts filter the list. Grey, with orange only for what needs attention or is chosen.
// rule-policy: technical hr-portal-tidy 2026-12-25 owner (HR-PORTAL-TIDY): screen layout; no configurable value.
import { useEffect, useRef, useState, type ReactNode } from "react";
import Toast from "@/components/shared/application-form/Toast";
import { PILL_CLASS } from "@/components/shared/application-status/StatusBadge";
import { Button } from "@/pages/admin/components/ui";

/** The status chip of the Applications list in the HR greys; orange (with its sign) only for what needs somebody. */
type Tone = "primary" | "accent" | "secondary" | "success" | "muted" | "warn";
const CHIP: Record<Tone, [string, string]> = {
  success: ["border-background-300 bg-background-200 text-foreground-900", "ri-check-line"], primary: ["border-primary-200 bg-primary-100 text-primary-900", "ri-error-warning-line"], warn: ["border-primary-200 bg-primary-50 text-primary-900", ""],
  accent: ["border-background-300 bg-background-100 text-foreground-800", ""], secondary: ["border-background-300 bg-background-100 text-foreground-800", ""], muted: ["border-background-300 bg-background-50 text-foreground-600", ""],
};
export function Badge({ tone = "muted", icon, title, children }: { tone?: Tone; icon?: string; title?: string; children: ReactNode }) {
  const [look, sign] = CHIP[tone], mark = icon ?? sign;
  return <span title={title} className={`${PILL_CLASS} h-6 max-w-full px-2 text-[11px] transition-colors duration-200 ${look}`}>{mark ? <i className={`${mark} text-[0.95em] leading-none`} aria-hidden="true" /> : null}<span className="truncate">{children}</span></span>;
}

/** What was just saved: the Applications toast, a little longer for a longer text. */
export function Saved({ text, onDone, testId }: { text: string; onDone: () => void; testId?: string }) {
  const done = useRef(onDone);
  done.current = onDone;
  useEffect(() => { if (!text) return; const t = window.setTimeout(() => done.current(), Math.max(4500, text.length * 70)); return () => window.clearTimeout(t); }, [text]);
  return <Toast message={text ? { id: 1, text } : null} onDismiss={onDone} testId={testId} />;
}

/** What went wrong, and what was just saved. */
export const ALERT = "fade-in rounded-md border border-primary-200 bg-primary-50 px-3 py-2 text-sm text-primary-900";
export const NOTICE = "fade-in rounded-md border border-background-300 bg-background-100 px-3 py-2 text-sm text-foreground-900";
/** A file field: its button looks like the other secondary buttons. */
export const FILE = "block w-full cursor-pointer text-sm text-foreground-700 file:mr-3 file:cursor-pointer file:rounded-md file:border file:border-solid file:border-background-300 file:bg-background-50 file:px-3 file:py-1.5 file:text-sm file:font-medium file:text-foreground-800 hover:file:bg-background-100";
/** The small heading of a section inside a drawer. */
export const HEAD = "text-sm font-semibold text-foreground-950";

export function Toolbar({ children, testId }: { children: ReactNode; testId?: string }) {
  return <div className="mb-3 flex flex-wrap items-center gap-2 rounded-card border border-background-200 bg-background-50 p-2" data-testid={testId}>{children}</div>;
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

/** Counts in one row; pressing one filters the list. Zeros are muted. */
export function SummaryRow({ items, active, onPick, unit = "" }: { items: { key: string; label: string; count: number | null; alert?: boolean }[]; active: string; onPick: (key: string) => void; unit?: string }) {
  return <div role="group" aria-label="Summary" className="mb-3 flex flex-wrap gap-1.5">{items.map((i) => { const on = active === i.key, none = !i.count;
    return <button key={i.key} type="button" aria-pressed={on} disabled={none && !on} onClick={() => onPick(on ? "" : i.key)} data-testid={`tile-${i.key}`}
      className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-sm ${on ? "border-primary-500 bg-primary-100 text-primary-900" : none ? "cursor-default border-transparent text-foreground-500" : "cursor-pointer border-background-200 bg-background-50 text-foreground-800 hover:border-primary-300"}`}>
      <b className={none || on ? "" : i.alert ? "text-primary-700" : "text-foreground-950"}>{i.count ?? "–"}</b>{i.label}{unit && !none ? <span className="text-xs text-foreground-500">{unit}</span> : null}</button>; })}</div>;
}

/** A name that opens a record or drawer. */
export const LINK = "cursor-pointer text-left font-semibold text-foreground-950 underline decoration-background-300 underline-offset-2 hover:text-primary-700 hover:decoration-primary-500";
