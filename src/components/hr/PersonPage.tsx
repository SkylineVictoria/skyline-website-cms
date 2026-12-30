// HR-SCREENS-FINISH (owner 2026-12-30): the top of a person's page, the same for an employee and for somebody still onboarding: who, what they do, their status, one main button and the rest in the menu; then the tabs.
// rule-policy: technical hr-screens-finish 2026-12-30 owner (HR-SCREENS-FINISH): screen layout; no configurable value.
import { useEffect, useRef, type ReactNode } from "react";
import { Link } from "react-router-dom";
import AxcelerateBadge from "@/components/axcelerate/AxcelerateBadge";
import { Avatar } from "@/pages/admin/components/cohorts-simple/batchKit";
import { MoreMenu, type MenuItem } from "@/pages/admin/components/rto/overlay";
import { STAFF_EMPLOYEES_PATH } from "@/pages/admin/lib/staffRoutes";

export function PersonHeader({ id, name, status, line, main, menu, testId }: { id: string; name: string; status: ReactNode; /** What they do and when they start. */ line: string; /** The one main button. */ main?: ReactNode; menu: MenuItem[]; testId?: string }) {
  return <>
    <Link to={STAFF_EMPLOYEES_PATH} className="mb-3 inline-flex items-center gap-1 text-sm font-medium text-foreground-600 hover:text-foreground-900"><i className="ri-arrow-left-line" aria-hidden="true" /> Employees</Link>
    <header className="mb-4 flex flex-wrap items-center justify-between gap-x-4 gap-y-3" data-testid={testId}>
      <div className="flex min-w-0 flex-1 basis-64 items-center gap-3"><Avatar name={name} />
        <div className="min-w-0"><div className="flex flex-wrap items-center gap-x-2 gap-y-1"><h1 className="min-w-0 break-words font-heading text-[length:var(--page-title)] font-bold leading-tight text-foreground-950">{name}</h1>{status}<AxcelerateBadge table="hr.staff_profiles" id={id} /></div>
          <p className="mt-0.5 break-words text-sm text-foreground-600">{line}</p></div></div>
      {main || menu.length ? <div className="flex items-center gap-2">{main}<MoreMenu size="md" label={`More for ${name}`} items={menu} /></div> : null}
    </header></>;
}

export function PersonTabs({ tabs, active, onPick, testId }: { tabs: { id: string; label: string; count?: number | string }[]; active: string; onPick: (id: string) => void; testId: string }) {
  const box = useRef<HTMLElement>(null);
  // on a phone the row slides: the open tab is brought into view
  useEffect(() => { const el = box.current, on = el?.querySelector<HTMLElement>("[aria-current=page]"); if (el && on && el.scrollWidth > el.clientWidth) el.scrollTo({ left: on.offsetLeft - el.offsetLeft - 48 }); }, [active]);
  return <nav ref={box} className="mb-4 flex gap-1 overflow-x-auto overflow-y-hidden border-b border-background-200 [scrollbar-width:none]" aria-label="Employee sections">
    {tabs.map((t) => <button key={t.id} type="button" aria-current={active === t.id ? "page" : undefined} onClick={() => onPick(t.id)} data-testid={`${testId}-${t.id}`}
      className={`shrink-0 cursor-pointer whitespace-nowrap border-b-2 px-3 py-2 text-sm font-medium sm:px-4 ${active === t.id ? "border-primary-500 text-primary-700" : "border-transparent text-foreground-600 hover:text-foreground-900"}`}>
      {t.label}{t.count !== undefined ? <span className="ml-1.5 rounded-full bg-background-200 px-1.5 py-0.5 text-2xs tabular-nums text-foreground-700">{t.count}</span> : null}</button>)}</nav>;
}
