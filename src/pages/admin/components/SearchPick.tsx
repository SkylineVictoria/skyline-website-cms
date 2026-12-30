import { useEffect, useId, useRef, useState, type ReactNode } from "react";

export interface PickOption {
  id: string;
  label: string;
  /** Second line: email, place, code. */
  meta?: string;
  /** Right-hand badge, e.g. a status. */
  tag?: ReactNode;
}

/**
 * Type to search, pick with mouse or keyboard. When nothing fits, the last row offers
 * "Add “typed text”" so the record can be created without leaving the form.
 */
export default function SearchPick({
  label,
  placeholder,
  search,
  onPick,
  onAddNew,
  addNoun,
  disabled,
  autoFocus,
  resetKey,
  searchWhenEmpty = false,
  onHighlight,
  openOnMount = false,
  addPlain = false,
  onType,
  onDismiss,
  required,
  invalid,
  maxLength,
  emptyText,
  testId,
}: {
  label: string;
  placeholder: string;
  search: (q: string) => Promise<PickOption[]>;
  onPick: (option: PickOption) => void;
  onAddNew?: (typed: string) => void;
  /** "business", "agent": shown as "Add new business “…”". */
  addNoun: string;
  disabled?: boolean;
  autoFocus?: boolean;
  /** Change to re-run the search (e.g. a parent filter changed). */
  resetKey?: string;
  /** Called when an option is highlighted (hover, arrow keys, or first result), e.g. to prefetch what picking it will need. */
  onHighlight?: (option: PickOption) => void;
  /** Load options on focus when an empty query is meaningful, such as a scoped team list. */
  searchWhenEmpty?: boolean;
  /** Show the dropdown immediately when the picker is mounted. */
  openOnMount?: boolean;
  /** The last row says only: Add “typed text”. */
  addPlain?: boolean;
  /** What is typed so far. */
  onType?: (typed: string) => void;
  /** The list closed without a choice (a click elsewhere, Escape or Tab). */
  onDismiss?: () => void;
  required?: boolean;
  invalid?: boolean;
  maxLength?: number;
  /** Instead of "No … yet. Type a name to add one." */
  emptyText?: string;
  /** On the search box. */
  testId?: string;
}) {
  const id = useId();
  const [q, setQ] = useState("");
  const [open, setOpen] = useState(openOnMount);
  const [options, setOptions] = useState<PickOption[]>([]);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  const [active, setActive] = useState(0);
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    const option = options[active];
    if (open && option && onHighlight) onHighlight(option);
  }, [open, options, active, onHighlight]);
  const dismissRef = useRef(onDismiss);
  useEffect(() => { dismissRef.current = onDismiss; });
  const boxRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLUListElement>(null);

  // The list sits in the page flow (a floating dropdown is clipped by scrolling dialogs), so bring it into view when it opens.
  useEffect(() => {
    if (open) listRef.current?.scrollIntoView({ block: "nearest" });
  }, [open, options.length]);

  useEffect(() => {
    if (!open) return;
    let live = true;
    const query = q.trim();
    if (!query && !searchWhenEmpty) {
      setOptions([]);
      setLoading(false);
      setFailed(false);
      setActive(0);
      return () => { live = false; };
    }
    setLoading(true);
    setFailed(false);
    // Typing is debounced; the first list (empty query) loads straight away.
    const timer = window.setTimeout(() => {
      // A request that never answers must not leave the list on "Searching…" forever.
      const slow = new Promise<never>((_, reject) => window.setTimeout(() => reject(new Error("timeout")), 12000));
      Promise.race([search(query), slow])
        .then((rows) => { if (live) { setOptions(rows); setActive(0); } })
        .catch(() => { if (live) { setOptions([]); setFailed(true); } })
        .finally(() => { if (live) setLoading(false); });
    }, query ? 220 : 0);
    return () => { live = false; window.clearTimeout(timer); };
  }, [q, open, search, resetKey, searchWhenEmpty, retry]);

  useEffect(() => {
    // Listen from the next tick: the click that made this box appear (e.g. picking the business above) is still on its way
    // to the document and would otherwise count as a click outside, closing the list that openOnMount just opened.
    // The list is in the page flow: it closes after the click, so that a button under it does not move away between pressing and letting go.
    let outside = false;
    const onDown = (e: MouseEvent) => { outside = !!boxRef.current && !boxRef.current.contains(e.target as Node); };
    const onClick = () => { if (outside) { outside = false; setOpen(false); dismissRef.current?.(); } };
    const timer = window.setTimeout(() => { document.addEventListener("mousedown", onDown); document.addEventListener("click", onClick); }, 0);
    return () => { window.clearTimeout(timer); document.removeEventListener("mousedown", onDown); document.removeEventListener("click", onClick); };
  }, []);

  const typed = q.trim();
  const plain = (v: string) => v.trim().replace(/\s+/g, " ").toLowerCase();
  const exact = options.some((o) => plain(o.label) === plain(typed));
  const showAdd = Boolean(onAddNew && typed && !exact && !loading);
  const count = options.length + (showAdd ? 1 : 0);

  const choose = (index: number) => {
    if (index < options.length) { onPick(options[index]); setQ(""); setOpen(false); }
    else if (showAdd && onAddNew) { onAddNew(typed); setQ(""); setOpen(false); }
  };

  return (
    <div ref={boxRef} className="relative">
      <label htmlFor={id} className="mb-1.5 block text-label font-medium text-foreground-800">{label}{required ? <span className="text-primary-600"> *</span> : null}</label>
      <div className="relative">
        <i className="ri-search-line pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-foreground-400" aria-hidden="true" />
        <input
          id={id}
          role="combobox"
          aria-expanded={open}
          aria-controls={`${id}-list`}
          aria-autocomplete="list"
          autoFocus={autoFocus}
          disabled={disabled}
          value={q}
          placeholder={placeholder}
          maxLength={maxLength}
          aria-invalid={invalid || undefined}
          autoComplete="off"
          data-testid={testId}
          onFocus={() => setOpen(true)}
          onChange={(e) => { setQ(e.target.value); setOpen(true); onType?.(e.target.value); }}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown") { e.preventDefault(); setOpen(true); setActive((a) => Math.min(a + 1, count - 1)); }
            else if (e.key === "ArrowUp") { e.preventDefault(); setActive((a) => Math.max(a - 1, 0)); }
            else if (e.key === "Enter" && open && count) { e.preventDefault(); choose(active); }
            else if (e.key === "Escape" || e.key === "Tab") { setOpen(false); onDismiss?.(); }
          }}
          className="w-full rounded-md border border-background-300 bg-background-50 py-2 pl-9 pr-3 text-sm text-foreground-950 placeholder:text-foreground-400 focus:border-primary-500 focus:outline-none focus:ring-2 focus:ring-primary-400/40 disabled:bg-background-100"
        />
      </div>
      {open && !disabled ? (
        <ul ref={listRef} id={`${id}-list`} role="listbox" className="mt-1 max-h-64 w-full overflow-y-auto rounded-md border border-background-200 bg-background-50 py-1 shadow-sm">
          {loading && options.length === 0 ? <li className="px-3 py-2.5 text-sm text-foreground-500">{typed ? "Searching…" : `Loading ${addNoun}s…`}</li> : null}
          {failed ? (
            <li className="flex items-center justify-between gap-3 px-3 py-2.5 text-sm text-red-700">
              The list did not load.
              <button type="button" onMouseDown={(e) => { e.preventDefault(); setRetry((n) => n + 1); }} className="font-semibold text-primary-700 hover:text-primary-800">Try again</button>
            </li>
          ) : null}
          {!loading && !failed && options.length === 0 && !showAdd ? (
            <li className="px-3 py-2.5 text-sm text-foreground-500">{typed ? "No matches." : searchWhenEmpty ? emptyText ?? `No ${addNoun}s yet. Type a name to add one.` : `Start typing to search.`}</li>
          ) : null}
          {options.map((o, i) => (
            <li key={o.id} role="option" aria-selected={i === active}
              onMouseEnter={() => setActive(i)} onMouseDown={(e) => { e.preventDefault(); choose(i); }}
              className={`flex cursor-pointer items-center justify-between gap-3 px-3 py-2 ${i === active ? "bg-primary-50" : ""}`}>
              <span className="min-w-0">
                <span className="block truncate text-sm font-medium text-foreground-900">{o.label}</span>
                {o.meta ? <span className="block truncate text-xs text-foreground-500">{o.meta}</span> : null}
              </span>
              {o.tag ? <span className="shrink-0">{o.tag}</span> : null}
            </li>
          ))}
          {showAdd ? (
            <li role="option" aria-selected={active === options.length}
              onMouseEnter={() => setActive(options.length)} onMouseDown={(e) => { e.preventDefault(); choose(options.length); }}
              className={`flex cursor-pointer items-center gap-2 border-t border-background-200 px-3 py-2.5 text-sm font-semibold text-primary-700 ${active === options.length ? "bg-primary-50" : ""}`}>
              <i className="ri-add-line" aria-hidden="true" />{addPlain ? "Add" : `Add new ${addNoun}`} “{typed}”
            </li>
          ) : null}
        </ul>
      ) : null}
    </div>
  );
}
