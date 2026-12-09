// COURSE-UNIT-ORDER (owner 2026-12-08: "define the pattern in which SLIT is planning to deliver the course 1, 2, 3, 4 ..., move the selection
// up and down and type the number directly"; "we must pick prereq always first"): the delivery order of every unit the course will have,
// shown on the Add units step. A move that puts a unit before one it needs, or a non-prerequisite unit above a prerequisite unit, is refused.
// Saved by rto_course_units_order_save as cms_course_units.sort (the order Create the calendars lays the master calendars out in).
// ORDER-DRAG (owner 2026-12-09: "allow to move a unit by drag and drop and show properly that 1, 2, 3 are editable"): rows drag by their
// handle (same prerequisite checks as the arrows), and the number box looks like an input with a pencil hint.
// rule-policy: technical course-unit-order 2026-12-08 owner (COURSE-UNIT-ORDER): delivery order 1..N per course, prerequisites first; no configurable value.
import { useState } from "react";
import { isPrereq, orderProblem, unitKey as key, type OrderItem } from "@/pages/admin/lib/unitOrder";

export default function UnitDeliveryOrder({ items, order, onChange, disabled = false }: {
  items: OrderItem[]; order: string[]; onChange: (order: string[]) => void; disabled?: boolean;
}) {
  const [note, setNote] = useState("");
  const [typing, setTyping] = useState<Record<string, string>>({});
  const [drag, setDrag] = useState<string | null>(null);
  const [over, setOver] = useState<string | null>(null);
  const byKey = new Map(items.map((item) => [key(item.code), item]));
  const all = [...byKey.values()];
  const tryOrder = (next: string[]) => {
    const problem = orderProblem(next, items);
    if (problem) { setNote(`Not moved: ${problem}`); return false; }
    setNote("");
    onChange(next);
    return true;
  };
  const moveTo = (code: string, to: number) => {
    const from = order.indexOf(code);
    const target = Math.max(0, Math.min(order.length - 1, to));
    if (from < 0 || from === target) return;
    const next = [...order];
    next.splice(from, 1);
    next.splice(target, 0, code);
    tryOrder(next);
  };
  const commitTyped = (code: string) => {
    const raw = typing[code];
    setTyping((t) => { const next = { ...t }; delete next[code]; return next; });
    if (raw === undefined) return;
    const n = Number(raw);
    if (!Number.isInteger(n) || n < 1 || n > order.length) { setNote(`Type a number from 1 to ${order.length}.`); return; }
    moveTo(code, n - 1);
  };
  if (!order.length) return null;
  return <section aria-label="Delivery order" data-testid="unit-delivery-order">
    <div className="mb-1 flex flex-wrap items-baseline justify-between gap-2">
      <h4 className="text-xs font-semibold uppercase tracking-wide text-foreground-500">Delivery order ({order.length} units)</h4>
      <span className="text-xs text-foreground-500">Drag a unit by <i className="ri-draggable" aria-hidden="true" />, or type a new number in its box. Prerequisite units always come first.</span>
    </div>
    {note ? <p role="alert" className="mb-1 rounded-md bg-amber-50 px-3 py-1.5 text-xs text-amber-900">{note}</p> : null}
    <ol className="max-h-[40vh] divide-y divide-background-100 overflow-auto rounded-lg border border-background-200">
      {order.map((code, i) => {
        const item = byKey.get(code);
        const prereqUnit = isPrereq(item, all);
        return <li key={code} className={"flex items-center gap-2 px-2 py-1.5 text-sm " + (drag === code ? "opacity-40 " : "") + (over === code && drag && drag !== code ? "bg-primary-50 outline outline-2 -outline-offset-2 outline-primary-300" : "")} data-testid={`order-row-${code}`}
          draggable={!disabled} onDragStart={(e) => { setDrag(code); e.dataTransfer.effectAllowed = "move"; }} onDragEnd={() => { setDrag(null); setOver(null); }}
          onDragOver={(e) => { if (drag) { e.preventDefault(); setOver(code); } }}
          onDrop={(e) => { e.preventDefault(); if (drag && drag !== code) moveTo(drag, i); setDrag(null); setOver(null); }}>
          {!disabled ? <span className="cursor-grab rounded p-0.5 text-foreground-400 hover:bg-background-100 hover:text-foreground-700" title="Drag to move"><i className="ri-draggable text-lg" aria-hidden="true" /></span> : null}
          <span className="relative shrink-0">
          <input type="number" min={1} max={order.length} disabled={disabled} aria-label={`Place of ${code}`} title="Type a new number to move this unit"
            value={typing[code] ?? String(i + 1)}
            onChange={(e) => setTyping((t) => ({ ...t, [code]: e.target.value }))}
            onBlur={() => commitTyped(code)}
            onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); commitTyped(code); } }}
            className="w-16 rounded-md border-2 border-primary-300 bg-white py-1 pl-1.5 pr-5 text-center text-sm font-semibold text-primary-800 hover:border-primary-500 focus:border-primary-600 focus:outline-none disabled:border-background-200 disabled:text-foreground-500" />
          {!disabled ? <i className="ri-pencil-line pointer-events-none absolute right-1.5 top-1/2 -translate-y-1/2 text-xs text-primary-500" aria-hidden="true" /> : null}
          </span>
          <span className="min-w-0 flex-1">
            <b>{code}</b> <span className="text-foreground-800">{item?.name ?? ""}</span>
            <span className="block text-xs text-foreground-500">{[item?.hours ? `${item.hours} h` : "", prereqUnit ? "Prerequisite unit" : "",
              item?.prereqs.filter((p) => byKey.has(key(p))).length ? `Needs ${item.prereqs.filter((p) => byKey.has(key(p))).join(", ")} first` : "",
              item?.isNew ? "Being added" : ""].filter(Boolean).join(" · ")}</span>
          </span>
          <button type="button" disabled={disabled || i === 0} onClick={() => moveTo(code, i - 1)} aria-label={`Move ${code} up`}
            className="rounded-md border border-background-200 p-1 text-foreground-700 hover:bg-background-100 disabled:opacity-40"><i className="ri-arrow-up-line" aria-hidden="true" /></button>
          <button type="button" disabled={disabled || i === order.length - 1} onClick={() => moveTo(code, i + 1)} aria-label={`Move ${code} down`}
            className="rounded-md border border-background-200 p-1 text-foreground-700 hover:bg-background-100 disabled:opacity-40"><i className="ri-arrow-down-line" aria-hidden="true" /></button>
        </li>;
      })}
    </ol>
  </section>;
}
