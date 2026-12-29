// HR-PORTAL-TIDY (owner 2026-12-25): the one table of the HR pages, on the Applications table (ResponsiveTable): same header, row height and hover, a header
// that stays on screen, columns that sort, numbers on the right, a row that opens its drawer, and a card per row on a phone.
// rule-policy: technical hr-portal-tidy 2026-12-25 owner (HR-PORTAL-TIDY): screen layout; no configurable value.
import { useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type MouseEvent, type ReactNode, type TableHTMLAttributes } from "react";
import ResponsiveTable from "@/components/ui/ResponsiveTable";
import { useHeaderHeight } from "@/lib/headerHeight";
import { EmptyState } from "@/pages/admin/components/ui";

export interface HrColumn<T> {
  key: string; label: string; cell: (row: T) => ReactNode;
  /** Shown in the header instead of the label (a tick box for every row). */
  head?: ReactNode;
  /** Sorts by this value; empty values go last. */
  sort?: (row: T) => string | number | null | undefined;
  /** A number: right aligned. */
  num?: boolean; width?: string;
  /** Screen readers only (a menu, a tick box). */
  quiet?: boolean;
  /** Not shown on a narrow screen (it is in the drawer); a phone card still has it. */
  extra?: boolean;
  /** Nothing to show for this row: a phone card leaves the cell out. */
  blank?: (row: T) => boolean;
  /** Attributes of the cell (test ids). */
  testId?: (row: T) => string;
}

const CONTROL = "a, button, input, select, textarea, label, [role=menu], [role=combobox]";

/** The same table around rows written out by hand. */
export function HrRows({ children, className = "", ...props }: TableHTMLAttributes<HTMLTableElement>) {
  const top = useHeaderHeight();
  return <div style={{ "--hr-top": `${top}px` } as CSSProperties} className={`hr-table fade-in rounded-card border border-background-200 bg-background-50 ${className}`} data-content><ResponsiveTable {...props}>{children}</ResponsiveTable></div>;
}

// rule-policy: technical hours-columns-fit 2026-12-28 owner (HOURS-COLUMNS-FIT): column widths on the screen; no configurable value.
export default function HrTable<T>({ columns, rows, rowKey, onOpen, sort: first, empty = "Nothing here yet", emptyText, emptyIcon, rowTestId, selected, muted, testId, minWidth }: {
  columns: HrColumn<T>[]; rows: T[]; rowKey: (row: T) => string; onOpen?: (row: T) => void; sort?: { key: string; down?: boolean };
  empty?: string; emptyText?: string; emptyIcon?: string; rowTestId?: (row: T) => string; selected?: (row: T) => boolean; muted?: (row: T) => boolean; testId?: string;
  /** The width its columns need (rem). In a narrower place the table slides sideways, with the main column kept in view, instead of columns printing over each other. */
  minWidth?: number;
}) {
  const top = useHeaderHeight();
  const [sort, setSort] = useState(first ?? null);
  const box = useRef<HTMLDivElement>(null), [slides, setSlides] = useState(false), filled = rows.length > 0;
  useLayoutEffect(() => {
    const frame = box.current?.querySelector<HTMLElement>(".data-table-frame");
    // rule-policy: technical hours-columns-fit 2026-12-28 owner (HOURS-COLUMNS-FIT): column widths on the screen; no configurable value.
    if (!frame || !minWidth) { setSlides(false); return; }
    const measure = () => setSlides(frame.scrollWidth > frame.clientWidth + 1);
    measure();
    const watch = new ResizeObserver(measure); watch.observe(frame);
    return () => watch.disconnect();
  }, [minWidth, filled]);
  const shown = useMemo(() => {
    const value = sort && columns.find((c) => c.key === sort.key)?.sort;
    if (!value) return rows;
    return [...rows].sort((a, b) => {
      const x = value(a), y = value(b), none = (v: unknown) => v === null || v === undefined || v === "";
      if (none(x) || none(y)) return none(x) === none(y) ? 0 : none(x) ? 1 : -1;
      return (typeof x === "number" && typeof y === "number" ? x - y : String(x).localeCompare(String(y), "en-AU", { sensitivity: "base", numeric: true })) * (sort.down ? -1 : 1);
    });
  }, [rows, columns, sort]);
  if (!rows.length) return <div className="fade-in rounded-card border border-background-200 bg-background-50" data-testid={testId}><EmptyState icon={emptyIcon} title={empty} description={emptyText} /></div>;
  const main = columns.findIndex((c) => !c.quiet);
  const open = (row: T) => (e: MouseEvent) => { if (!(e.target as HTMLElement).closest(CONTROL) && !window.getSelection()?.toString()) onOpen?.(row); };
  // rule-policy: technical hours-columns-fit 2026-12-28 owner (HOURS-COLUMNS-FIT): column widths on the screen; no configurable value.
  return <div ref={box} style={{ "--hr-top": `${top}px`, ...(minWidth ? { "--hr-min": `${minWidth}rem` } : {}) } as CSSProperties} className={`hr-table ${slides ? "slides" : ""} fade-in rounded-card border border-background-200 bg-background-50`} data-testid={testId} data-content>
    <ResponsiveTable>
      <thead className="bg-background-100/70 text-xs font-medium text-foreground-600"><tr>{columns.map((c) => <th key={c.key} className={`${c.width ?? ""} ${c.num ? "num" : ""} ${c.extra ? "extra" : ""} ${c === columns[main] ? "cell-main" : ""}`} aria-sort={sort?.key === c.key ? (sort.down ? "descending" : "ascending") : undefined}>
        {c.head ?? (c.quiet ? <span className="sr-only">{c.label}</span> : c.sort ? <button type="button" onClick={() => setSort((s) => (s?.key === c.key ? { key: c.key, down: !s.down } : { key: c.key }))} className="inline-flex max-w-full cursor-pointer items-center gap-1 text-foreground-700 transition-colors hover:text-foreground-950">{c.label}
          <i className={sort?.key === c.key ? (sort.down ? "ri-arrow-down-s-line" : "ri-arrow-up-s-line") : "ri-arrow-up-down-line text-foreground-300"} aria-hidden="true" /></button> : c.label)}</th>)}</tr></thead>
      <tbody>{shown.map((row) => <tr key={rowKey(row)} data-testid={rowTestId?.(row)} onClick={onOpen ? open(row) : undefined} className={`${onOpen ? "cursor-pointer" : ""} ${selected?.(row) ? "is-selected" : ""} ${muted?.(row) ? "text-foreground-500" : ""}`}>
        {columns.map((c, i) => <td key={c.key} className={`${c.blank?.(row) ? "blank" : ""} ${c.num ? "num" : ""} ${c.extra ? "extra" : ""} ${c.key === "pick" ? "cell-pick" : c.quiet ? "cell-menu" : i === main ? "cell-main" : ""}`} data-testid={c.testId?.(row)} {...(i === main || c.quiet ? { "data-label": "" } : {})}>{c.cell(row)}</td>)}</tr>)}</tbody>
    </ResponsiveTable></div>;
}
