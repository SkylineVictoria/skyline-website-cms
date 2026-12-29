/**
 * UI-DATE (owner, 2026-12-18: "one themed DatePicker (date, and date + time in 12-hour format) ... with keyboard support, a clear button
 * where optional, and Melbourne dates"): the one date / date-and-time / time field of the app, used instead of the browser's own
 * <input type="date" | "datetime-local" | "time">.
 *
 * Like SearchableSelect it is a drop-in: the same props as the <input>. The real <input> stays in the page, invisible, holding the value
 * in the browser's own format (YYYY-MM-DD, YYYY-MM-DDTHH:mm, HH:mm), so onChange handlers read e.target.value as before, forms read it
 * through FormData / `name`, `required` / `min` / `max` are checked by the browser, refs reach the <input>, and tests can still fill it.
 * What the user sees is a trigger button and a calendar opened in a portal (never clipped inside tables or drawers, flipped up when there is
 * no room below):
 *   - Monday-first month grid; the month / year heading opens a month and a year picker; days outside min / max are greyed out;
 *   - "Today" is the Melbourne date (institutionToday), marked in the grid and offered as a button when it is allowed;
 *   - date + time and time: hour, minute and AM / PM (12-hour), typed or stepped with the arrow keys;
 *   - keyboard: arrows move a day / week, PageUp / PageDown a month (with Shift a year), Home / End the week, Enter picks, Escape closes;
 *     on the trigger: Enter / Space / ArrowDown open, Delete / Backspace clear an optional field;
 *   - the mouse only highlights a day (CSS): it never moves the month, the keyboard day or the value (CALENDAR-HOVER, owner 2026-12-29);
 *   - a clear button when the field is optional (not required) and has a value.
 */
import { forwardRef, useCallback, useEffect, useId, useImperativeHandle, useLayoutEffect, useRef, useState, type CSSProperties, type InputHTMLAttributes, type KeyboardEvent as ReactKeyboardEvent, type SyntheticEvent } from "react";
import { createPortal } from "react-dom";
import { useOverlayRoot } from "@/router/recordDrawerCore";
import { institutionToday } from "@/lib/timeZone";

export interface DatePickerProps extends Omit<InputHTMLAttributes<HTMLInputElement>, "type"> {
  type?: "date" | "datetime-local" | "time";
  /** Shows the clear button; by default an optional (not required) field is clearable. */
  clearable?: boolean;
  /** Shown on the button instead of the date (a week or a month that starts from it). */
  display?: string;
  "data-testid"?: string;
}

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const SHORT = MONTHS.map((m) => m.slice(0, 3));
const WEEK = ["Mo", "Tu", "We", "Th", "Fr", "Sa", "Su"];
const pad = (n: number) => String(n).padStart(2, "0");
const iso = (y: number, m: number, d: number) => `${y}-${pad(m + 1)}-${pad(d)}`;
const parts = (s: string) => { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s); return m ? { y: +m[1], m: +m[2] - 1, d: +m[3] } : null; };
const addDays = (s: string, n: number) => { const p = parts(s)!; const t = new Date(Date.UTC(p.y, p.m, p.d + n)); return iso(t.getUTCFullYear(), t.getUTCMonth(), t.getUTCDate()); };
const addMonths = (s: string, n: number) => {
  const p = parts(s)!; const first = new Date(Date.UTC(p.y, p.m + n, 1)); const y = first.getUTCFullYear(), m = first.getUTCMonth();
  return iso(y, m, Math.min(p.d, new Date(Date.UTC(y, m + 1, 0)).getUTCDate()));
};
const weekday = (s: string) => { const p = parts(s)!; return (new Date(Date.UTC(p.y, p.m, p.d)).getUTCDay() + 6) % 7; }; // Monday = 0

/** "2026-12-18" -> "18 Dec 2026". */
function formatPickedDate(s: string): string { const p = parts(s); return p ? `${p.d} ${SHORT[p.m]} ${p.y}` : s; }
/** "14:30" -> "2:30 pm". */
function formatPickedTime(s: string): string {
  const m = /^(\d{2}):(\d{2})/.exec(s); if (!m) return s;
  const h = +m[1]; return `${h % 12 === 0 ? 12 : h % 12}:${m[2]} ${h < 12 ? "am" : "pm"}`;
}

const nativeSetter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
/** The event props an <input> may be given that belong to the trigger; they are called with the hidden <input> as target. */
const TRIGGER_EVENTS = ["onBlur", "onFocus", "onKeyDown", "onKeyUp", "onClick", "onMouseDown", "onPointerDown"] as const;

const DatePicker = forwardRef<HTMLInputElement, DatePickerProps>(function DatePicker(props, forwarded) {
  const overlayRoot = useOverlayRoot();
  const { type = "date", className, style, id, title, value, defaultValue, onChange, onInput, name, required, disabled, readOnly, min, max, step, form, autoFocus,
    placeholder, "data-testid": testId, clearable: clearableProp, display, ...rest } = props;
  const inputRef = useRef<HTMLInputElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const popRef = useRef<HTMLDivElement>(null);
  const gridRef = useRef<HTMLDivElement>(null);
  useImperativeHandle(forwarded, () => inputRef.current as HTMLInputElement);
  const uid = useId().replace(/:/g, "");
  const hasDate = type !== "time"; const hasTime = type !== "date";

  const [current, setCurrent] = useState("");
  const sync = useCallback(() => { const v = inputRef.current?.value ?? ""; setCurrent((prev) => (prev === v ? prev : v)); }, []);
  useLayoutEffect(() => { sync(); });
  useEffect(() => {
    const el = inputRef.current; if (!el) return undefined;
    el.addEventListener("input", sync); el.addEventListener("change", sync);
    const formEl = el.form; const reset = () => window.setTimeout(sync, 0);
    formEl?.addEventListener("reset", reset);
    return () => { el.removeEventListener("input", sync); el.removeEventListener("change", sync); formEl?.removeEventListener("reset", reset); };
  }, [sync]);

  const today = institutionToday();
  const datePart = hasDate ? (parts(current) ? current.slice(0, 10) : "") : "";
  const timePart = type === "time" ? (/^\d{2}:\d{2}/.test(current) ? current.slice(0, 5) : "") : type === "datetime-local" ? (/T(\d{2}:\d{2})/.exec(current)?.[1] ?? "") : "";
  const minDate = typeof min === "string" && parts(min) ? min.slice(0, 10) : null;
  const maxDate = typeof max === "string" && parts(max) ? max.slice(0, 10) : null;
  const allowed = (d: string) => (!minDate || d >= minDate) && (!maxDate || d <= maxDate);
  const minuteStep = Math.max(1, Math.round((Number(step) || 60) / 60));

  const [open, setOpen] = useState(false);
  const [view, setView] = useState<"days" | "months" | "years">("days");
  const [focus, setFocus] = useState(today); // the day the keyboard is on; its month is the month shown
  const [time, setTime] = useState({ h: "9", m: "00", pm: false });
  const [pos, setPos] = useState<{ left: number; top?: number; bottom?: number } | null>(null);

  // set the hidden <input> as a user's typing would, so React's onChange, forms and listeners see a real change
  const commit = (v: string) => {
    const el = inputRef.current; if (!el || el.value === v) { sync(); return; }
    if (nativeSetter) nativeSetter.call(el, v); else el.value = v;
    el.dispatchEvent(new Event("input", { bubbles: true }));
    el.dispatchEvent(new Event("change", { bubbles: true }));
    sync();
  };
  const time24 = (t = time) => {
    const h = Math.min(12, Math.max(1, parseInt(t.h, 10) || 12)) % 12 + (t.pm ? 12 : 0);
    const m = Math.min(59, Math.max(0, parseInt(t.m, 10) || 0));
    return `${pad(h)}:${pad(m)}`;
  };
  const withTime = (d: string, t = time) => (type === "datetime-local" ? `${d}T${time24(t)}` : d);

  const pickDay = (d: string) => {
    if (!allowed(d)) return;
    setFocus(d);
    commit(withTime(d));
    if (type === "date") close(true);
  };
  const changeTime = (next: typeof time) => {
    setTime(next);
    if (type === "time") commit(time24(next));
    else if (datePart) commit(withTime(datePart, next));
  };
  const clearable = (clearableProp ?? !required) && !disabled && !readOnly && current !== "";
  const clear = () => commit("");

  const place = useCallback(() => {
    const t = triggerRef.current; if (!t) return;
    const r = t.getBoundingClientRect(); const vh = window.innerHeight; const vw = window.innerWidth;
    const want = (hasDate ? 330 : 0) + (hasTime ? 64 : 0) + 48; const width = 296;
    const below = vh - r.bottom - 8; const above = r.top - 8; const up = below < want && above > below;
    const left = Math.min(Math.max(8, r.left), vw - width - 8);
    setPos(up ? { left, bottom: vh - r.top + 4 } : { left, top: r.bottom + 4 });
  }, [hasDate, hasTime]);

  const openPicker = () => {
    if (disabled || readOnly) return;
    const start = datePart || (allowed(today) ? today : minDate && today < minDate ? minDate : maxDate ?? today);
    setFocus(start); setView("days");
    const t = timePart || "09:00"; const h = +t.slice(0, 2);
    setTime({ h: String(h % 12 === 0 ? 12 : h % 12), m: t.slice(3, 5), pm: h >= 12 });
    place(); setOpen(true);
  };
  const close = (focusTrigger: boolean) => { setOpen(false); if (focusTrigger) triggerRef.current?.focus(); };

  useLayoutEffect(() => {
    if (!open) return undefined;
    place();
    const onMove = () => place();
    window.addEventListener("resize", onMove); window.addEventListener("scroll", onMove, true);
    const onDown = (e: MouseEvent) => { const t = e.target as Node; if (!popRef.current?.contains(t) && !triggerRef.current?.contains(t)) close(false); };
    document.addEventListener("mousedown", onDown);
    if (hasDate) gridRef.current?.focus({ preventScroll: true });
    return () => { window.removeEventListener("resize", onMove); window.removeEventListener("scroll", onMove, true); document.removeEventListener("mousedown", onDown); };
  }, [open, place, hasDate]);

  const stop = (e: SyntheticEvent) => { e.stopPropagation(); e.nativeEvent.stopPropagation(); };
  const onGridKey = (e: ReactKeyboardEvent) => {
    const move: Record<string, () => string> = {
      ArrowLeft: () => addDays(focus, -1), ArrowRight: () => addDays(focus, 1), ArrowUp: () => addDays(focus, -7), ArrowDown: () => addDays(focus, 7),
      PageUp: () => addMonths(focus, e.shiftKey ? -12 : -1), PageDown: () => addMonths(focus, e.shiftKey ? 12 : 1),
      Home: () => addDays(focus, -weekday(focus)), End: () => addDays(focus, 6 - weekday(focus)),
    };
    if (move[e.key]) { e.preventDefault(); setFocus(move[e.key]()); }
    else if (e.key === "Enter" || e.key === " ") { e.preventDefault(); pickDay(focus); }
  };
  const onPopKey = (e: ReactKeyboardEvent) => {
    if (e.key === "Escape") { e.preventDefault(); stop(e); close(true); }
    else if (e.key === "Tab" && !popRef.current?.contains(document.activeElement)) close(false);
  };

  // the <input>'s own trigger-side handlers are called with the hidden <input> as the target
  const triggerEvents: Record<string, (e: SyntheticEvent) => void> = {};
  const restProps = { ...rest } as Record<string, unknown>;
  for (const k of TRIGGER_EVENTS) {
    const h = restProps[k] as ((e: SyntheticEvent) => void) | undefined;
    delete restProps[k];
    if (h) triggerEvents[k] = (e) => { const el = inputRef.current; const proxy = Object.create(e) as SyntheticEvent; Object.defineProperty(proxy, "target", { value: el }); Object.defineProperty(proxy, "currentTarget", { value: el }); h(proxy); };
  }
  const ariaProps: Record<string, unknown> = {}; const inputProps: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(restProps)) (k.startsWith("aria-") || k === "tabIndex" ? ariaProps : inputProps)[k] = v;

  const onTriggerKey = (e: ReactKeyboardEvent<HTMLButtonElement>) => {
    triggerEvents.onKeyDown?.(e);
    if (e.defaultPrevented || disabled || readOnly) return;
    if (["ArrowDown", "Enter", " "].includes(e.key) && !open) { e.preventDefault(); openPicker(); }
    else if ((e.key === "Delete" || e.key === "Backspace") && clearable) { e.preventDefault(); clear(); }
  };

  const label = display && datePart ? display : type === "date" ? (datePart ? formatPickedDate(datePart) : "")
    : type === "time" ? (timePart ? formatPickedTime(timePart) : "")
    : datePart ? `${formatPickedDate(datePart)}${timePart ? `, ${formatPickedTime(timePart)}` : ""}` : "";
  const empty = placeholder || (type === "date" ? "Pick a date" : type === "time" ? "Pick a time" : "Pick a date and time");
  const triggerClass = className?.trim() ? className : "h-10 w-full rounded-lg border border-background-300 bg-background-50 px-3 text-sm text-foreground-900";

  // the month grid: 6 weeks from the Monday on or before the 1st
  const fp = parts(focus)!;
  const first = iso(fp.y, fp.m, 1);
  const gridStart = addDays(first, -weekday(first));
  const days = Array.from({ length: 42 }, (_, k) => addDays(gridStart, k));
  const yearBase = fp.y - (fp.y % 12);
  const navBtn = "inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-md text-foreground-600 hover:bg-background-200 hover:text-foreground-900";
  const timeBox = "h-9 w-11 rounded-md border border-background-300 bg-background-50 text-center text-sm text-foreground-900 outline-none focus:border-primary-500 focus:ring-2 focus:ring-primary-500/20";
  const stepField = (k: "h" | "m", delta: number) => {
    if (k === "h") { const h = ((parseInt(time.h, 10) || 12) + delta + 11) % 12 + 1; changeTime({ ...time, h: String(h) }); }
    else { const m = ((parseInt(time.m, 10) || 0) + delta * minuteStep + 60) % 60; changeTime({ ...time, m: pad(m) }); }
  };

  const pop = open && pos ? createPortal(
    <div ref={popRef} data-dropdown-portal="" role="dialog" aria-label={type === "time" ? "Choose a time" : "Choose a date"}
      style={{ position: "fixed", left: pos.left, top: pos.top, bottom: pos.bottom, width: 296, zIndex: 1000 } as CSSProperties}
      className="overflow-hidden rounded-xl border border-background-200 bg-background-50 shadow-xl ring-1 ring-foreground-950/5"
      onMouseDown={stop} onClick={stop} onKeyDown={(e) => { stop(e); onPopKey(e); }}>
      {hasDate ? <div className="p-2">
        <div className="mb-1 flex items-center justify-between gap-1">
          <button type="button" className={navBtn} aria-label={view === "years" ? "Earlier years" : view === "months" ? "Previous year" : "Previous month"}
            onClick={() => setFocus(view === "years" ? addMonths(focus, -144) : view === "months" ? addMonths(focus, -12) : addMonths(focus, -1))}><i className="ri-arrow-left-s-line text-lg" aria-hidden="true" /></button>
          <button type="button" className="cursor-pointer rounded-md px-2 py-1 text-sm font-semibold text-foreground-900 hover:bg-background-200" aria-live="polite"
            onClick={() => setView(view === "days" ? "months" : view === "months" ? "years" : "days")}>
            {view === "years" ? `${yearBase} – ${yearBase + 11}` : view === "months" ? fp.y : `${MONTHS[fp.m]} ${fp.y}`}
            <i className="ri-arrow-down-s-line ml-0.5 align-middle text-foreground-500" aria-hidden="true" /></button>
          <button type="button" className={navBtn} aria-label={view === "years" ? "Later years" : view === "months" ? "Next year" : "Next month"}
            onClick={() => setFocus(view === "years" ? addMonths(focus, 144) : view === "months" ? addMonths(focus, 12) : addMonths(focus, 1))}><i className="ri-arrow-right-s-line text-lg" aria-hidden="true" /></button>
        </div>
        {view === "days" ? <>
          <div className="grid grid-cols-7 text-center text-[11px] font-semibold uppercase tracking-wide text-foreground-500" aria-hidden="true">{WEEK.map((w) => <span key={w} className="py-1">{w}</span>)}</div>
          <div ref={gridRef} role="grid" tabIndex={0} aria-activedescendant={`dp-${uid}-${focus}`} aria-label={`${MONTHS[fp.m]} ${fp.y}`} onKeyDown={onGridKey}
            className="grid grid-cols-7 gap-0.5 rounded-md outline-none focus-visible:ring-2 focus-visible:ring-primary-500/30">
            {days.map((d) => {
              const p = parts(d)!; const out = p.m !== fp.m; const ok = allowed(d); const sel = d === datePart; const isToday = d === today; const isFocus = d === focus;
              return <button key={d} id={`dp-${uid}-${d}`} type="button" role="gridcell" tabIndex={-1} aria-selected={sel} aria-disabled={!ok || undefined} aria-label={`${p.d} ${MONTHS[p.m]} ${p.y}${isToday ? ", today" : ""}`}
                disabled={!ok} onClick={() => pickDay(d)}
                className={`flex h-9 items-center justify-center rounded-md text-sm transition-colors ${!ok ? "cursor-not-allowed text-foreground-300 line-through decoration-foreground-300/60"
                  : sel ? "cursor-pointer bg-primary-500 font-semibold text-background-50"
                  : `cursor-pointer ${isFocus ? "bg-primary-50" : "hover:bg-background-200"} ${out ? "text-foreground-400" : "text-foreground-900"} ${isToday ? "font-bold text-primary-700 ring-1 ring-inset ring-primary-300" : ""}`}`}>{p.d}</button>;
            })}
          </div>
        </> : view === "months" ? <div className="grid grid-cols-3 gap-1 py-1">{SHORT.map((m, k) => {
          const ok = (!minDate || iso(fp.y, k, 31) >= minDate) && (!maxDate || iso(fp.y, k, 1) <= maxDate);
          return <button key={m} type="button" disabled={!ok} onClick={() => { setFocus(iso(fp.y, k, Math.min(fp.d, 28))); setView("days"); }}
            className={`h-10 rounded-md text-sm ${!ok ? "cursor-not-allowed text-foreground-300" : k === fp.m ? "cursor-pointer bg-primary-500 font-semibold text-background-50" : "cursor-pointer text-foreground-900 hover:bg-background-200"}`}>{m}</button>;
        })}</div> : <div className="grid grid-cols-3 gap-1 py-1">{Array.from({ length: 12 }, (_, k) => yearBase + k).map((y) => {
          const ok = (!minDate || `${y}-12-31` >= minDate) && (!maxDate || `${y}-01-01` <= maxDate);
          return <button key={y} type="button" disabled={!ok} onClick={() => { setFocus(iso(y, fp.m, Math.min(fp.d, 28))); setView("months"); }}
            className={`h-10 rounded-md text-sm ${!ok ? "cursor-not-allowed text-foreground-300" : y === fp.y ? "cursor-pointer bg-primary-500 font-semibold text-background-50" : "cursor-pointer text-foreground-900 hover:bg-background-200"}`}>{y}</button>;
        })}</div>}
      </div> : null}
      {hasTime ? <div className={`flex items-center gap-2 px-3 py-2.5 ${hasDate ? "border-t border-background-200" : ""}`}>
        <i className="ri-time-line text-foreground-500" aria-hidden="true" />
        <input aria-label="Hour" inputMode="numeric" maxLength={2} className={timeBox} value={time.h} autoFocus={!hasDate}
          onChange={(e) => changeTime({ ...time, h: e.target.value.replace(/\D/g, "") })}
          onBlur={() => changeTime({ ...time, h: String(Math.min(12, Math.max(1, parseInt(time.h, 10) || 12))) })}
          onKeyDown={(e) => { if (e.key === "ArrowUp" || e.key === "ArrowDown") { e.preventDefault(); stepField("h", e.key === "ArrowUp" ? 1 : -1); } }} />
        <span className="font-semibold text-foreground-500">:</span>
        <input aria-label="Minute" inputMode="numeric" maxLength={2} className={timeBox} value={time.m}
          onChange={(e) => changeTime({ ...time, m: e.target.value.replace(/\D/g, "") })}
          onBlur={() => changeTime({ ...time, m: pad(Math.min(59, Math.max(0, parseInt(time.m, 10) || 0))) })}
          onKeyDown={(e) => { if (e.key === "ArrowUp" || e.key === "ArrowDown") { e.preventDefault(); stepField("m", e.key === "ArrowUp" ? 1 : -1); } }} />
        <div role="radiogroup" aria-label="AM or PM" className="ml-1 inline-flex overflow-hidden rounded-md border border-background-300">
          {([false, true] as const).map((pm) => <button key={String(pm)} type="button" role="radio" aria-checked={time.pm === pm} onClick={() => changeTime({ ...time, pm })}
            className={`h-9 cursor-pointer px-2.5 text-xs font-semibold ${time.pm === pm ? "bg-primary-500 text-background-50" : "bg-background-50 text-foreground-700 hover:bg-background-100"}`}>{pm ? "PM" : "AM"}</button>)}
        </div>
      </div> : null}
      <div className="flex items-center justify-between gap-2 border-t border-background-200 px-3 py-2">
        {hasDate && allowed(today) ? <button type="button" className="cursor-pointer text-xs font-semibold text-primary-700 hover:underline" onClick={() => pickDay(today)}>Today</button> : <span />}
        <span className="flex items-center gap-3">
          {clearable ? <button type="button" className="cursor-pointer text-xs font-semibold text-foreground-600 hover:underline" onClick={() => { clear(); close(true); }}>Clear</button> : null}
          {hasTime ? <button type="button" className="cursor-pointer rounded-md bg-primary-500 px-3 py-1 text-xs font-semibold text-background-50 hover:bg-primary-600"
            onClick={() => { if (type === "time") commit(time24()); else if (datePart) commit(withTime(datePart)); close(true); }}>Done</button> : null}
        </span>
      </div>
    </div>,
    overlayRoot,
  ) : null;

  return (
    <>
      <button ref={triggerRef} type="button" id={id} title={title ?? (label || undefined)} disabled={disabled} autoFocus={autoFocus} style={style}
        aria-haspopup="dialog" aria-expanded={open} aria-required={required || undefined} data-date-trigger="" {...ariaProps} {...triggerEvents} onKeyDown={onTriggerKey}
        onClick={(e) => { triggerEvents.onClick?.(e); if (!e.defaultPrevented) { if (open) close(false); else openPicker(); } }}
        className={`inline-flex min-w-0 cursor-pointer items-center gap-1.5 text-left disabled:cursor-not-allowed disabled:opacity-60 ${readOnly ? "cursor-default" : ""} ${triggerClass}`}>
        <i className={`${type === "time" ? "ri-time-line" : "ri-calendar-line"} shrink-0 text-base text-foreground-500`} aria-hidden="true" />
        <span className={`min-w-0 flex-1 truncate ${label ? "" : "text-foreground-500"}`}>{label || empty}</span>
        {/* // rule-policy: technical ui-date 2026-12-18 owner (UI-DATE): the clear button shows only on an optional field; layout only, no configurable value. */}
        {clearable ? <span role="button" tabIndex={-1} aria-label="Clear" title="Clear" className="-my-1 shrink-0 rounded p-0.5 text-foreground-400 hover:bg-background-200 hover:text-foreground-800"
          onMouseDown={(e) => e.preventDefault()} onClick={(e) => { e.stopPropagation(); clear(); }}><i className="ri-close-line" aria-hidden="true" /></span> : null}
      </button>
      {/* // rule-policy: technical ui-date 2026-12-18 owner (UI-DATE): the hidden input keeps the field's own required / min / max; layout only, no configurable value. */}
      <input ref={inputRef} type={type} aria-hidden="true" tabIndex={-1} data-testid={testId} name={name} required={required} disabled={disabled} readOnly={readOnly}
        min={min} max={max} step={step} form={form} value={value} defaultValue={defaultValue} onChange={onChange} onInput={onInput} {...inputProps}
        style={{ position: "absolute", width: 1, height: 1, opacity: 0, pointerEvents: "none", margin: 0, padding: 0, border: 0 }} />
      {pop}
    </>
  );
});

export default DatePicker;
