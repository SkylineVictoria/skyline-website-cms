import { useEffect, useRef, useState, type ReactNode, type SyntheticEvent } from "react";
import { createPortal } from "react-dom";
import { useOverlayRoot } from "@/router/recordDrawerCore";
import { useKeyboardInset } from "@/lib/keyboardInset";

/** Open drawers that stack (HR-PORTAL-TIDY), newest last: Escape closes only the top one. */
const stack: object[] = [];

/** HR-HOURS-DESK (owner 2026-12-25): a closed HR drawer slides away. The drawer is already gone for the screen (nothing waits for this); only its picture leaves. */
function slideOut(wrap: HTMLElement, host: HTMLElement, body: HTMLElement | null, scrolled: number) {
  if (wrap.isConnected || !host.isConnected || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  for (const el of [wrap, ...wrap.querySelectorAll<HTMLElement>("[data-testid], [role], [id]")]) { el.removeAttribute("data-testid"); el.removeAttribute("role"); el.removeAttribute("id"); }
  wrap.inert = true; wrap.setAttribute("aria-hidden", "true"); wrap.classList.add("hr-drawer-out");
  host.appendChild(wrap);
  if (body) body.scrollTop = scrolled;
  window.setTimeout(() => wrap.remove(), 260);
}

/**
 * A right-side drawer for an action that needs input (an offer letter, a reason): the same slide-over as the form's All steps
 * (StepDrawer), wider (440px), a full-height sheet on phones; Escape or the backdrop closes it unless it is busy.
 */
export default function ActionDrawer({ title, subtitle, busy, onClose, footer, children, testId, wide = false, status, width, guard = false, closable = true, backdropCloses = true, fresh }: {
  title: string;
  subtitle?: ReactNode;
  busy?: boolean;
  onClose: () => void;
  footer?: ReactNode;
  children: ReactNode;
  testId?: string;
  /** HR-PORTAL-TIDY (owner 2026-12-25), all optional, so the application drawers stay as they are: a status chip beside the title. */
  status?: ReactNode;
  /** Panel width from the sm breakpoint up, e.g. "sm:w-[640px]". */
  width?: string;
  /** Stacks with other drawers, keeps the Tab key inside, and asks before typed changes are lost. */
  guard?: boolean;
  closable?: boolean;
  backdropCloses?: boolean;
  /** When this changes, what was typed is saved or belongs to somebody else: closing asks nothing. */
  fresh?: string;
  /** Room for a document beside the controls (the offer letter preview). */
  wide?: boolean;
}) {
  const overlayRoot = useOverlayRoot();
  const keyboard = useKeyboardInset(guard);
  const panelRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  const busyRef = useRef(busy);
  busyRef.current = busy;
  const wrapRef = useRef<HTMLDivElement>(null), bodyRef = useRef<HTMLDivElement>(null);
  const dirty = useRef(false), [asking, setAsking] = useState(false);
  useEffect(() => { dirty.current = false; setAsking(false); }, [fresh]);
  const canClose = useRef(closable);
  canClose.current = closable;
  const tryClose = useRef(() => {});
  tryClose.current = () => { if (busyRef.current || !canClose.current) return; if (guard && dirty.current) setAsking(true); else closeRef.current(); };
  // a list or calendar opened from a field draws elsewhere on the page, but its events still arrive here
  const changed = (event: SyntheticEvent) => {
    const t = event.target as HTMLElement;
    if (event.type === "click" ? t.closest("[role=option], [role=gridcell]") : !t.closest("[data-dropdown-portal], [data-no-guard]")) dirty.current = true;
  };
  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null;
    const me = {}, wrap = wrapRef.current, body = bodyRef.current, host = wrap?.parentElement ?? null;
    let scrolled = 0;
    const onScroll = () => { scrolled = body?.scrollTop ?? 0; };
    if (guard) { stack.push(me); body?.addEventListener("scroll", onScroll, { passive: true }); }
    const onKey = (event: KeyboardEvent) => {
      if (!guard) { if (event.key === "Escape" && !busyRef.current) closeRef.current(); return; }
      if (stack[stack.length - 1] !== me || event.defaultPrevented) return;
      if (event.key === "Escape") { event.preventDefault(); tryClose.current(); return; }
      const panel = panelRef.current;
      if (event.key !== "Tab" || !panel?.contains(document.activeElement)) return;
      const stops = [...panel.querySelectorAll<HTMLElement>("a[href], button, input, select, textarea, [tabindex='0']")].filter((el) => !el.matches(":disabled, [tabindex='-1']") && el.offsetParent);
      const edge = event.shiftKey ? stops[0] : stops[stops.length - 1];
      if (stops.length && (document.activeElement === edge || document.activeElement === panel)) { event.preventDefault(); (event.shiftKey ? stops[stops.length - 1] : stops[0]).focus(); }
    };
    document.addEventListener("keydown", onKey);
    if (guard && !panelRef.current?.querySelector("textarea, input:not([type=hidden]), select, button[data-autofocus]")) panelRef.current?.focus();
    panelRef.current?.querySelector<HTMLElement>("textarea, input:not([type=hidden]), select, button[data-autofocus]")?.focus();
    return () => { if (guard) stack.splice(stack.indexOf(me), 1); document.removeEventListener("keydown", onKey); opener?.focus?.(); if (guard && wrap && host) slideOut(wrap, host, body, scrolled); };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, when the drawer opens
  }, []);

  return createPortal(
    <div ref={wrapRef} className={`fixed inset-0 z-[88] ${guard ? "hr-drawer" : ""}`} role="presentation">
      <div className="drawer-backdrop absolute inset-0 bg-foreground-950/30" aria-hidden="true" onClick={() => { if (backdropCloses) tryClose.current(); }} />
      <div ref={panelRef} role="dialog" aria-modal="true" aria-label={title} data-testid={testId} tabIndex={guard ? -1 : undefined}
        {...(guard ? { onInput: changed, onClickCapture: changed, style: keyboard ? { bottom: keyboard } : undefined } : {})}
        className={`drawer-panel absolute inset-x-0 bottom-0 top-0 flex flex-col bg-background-50 outline-none sm:left-auto ${width ?? (wide ? "sm:w-[min(1200px,96vw)]" : "sm:w-[440px]")} sm:border-l sm:border-background-200 sm:shadow-xl`}>
        <div className="flex items-start justify-between gap-3 border-b border-background-200 px-5 py-4">
          <div className="min-w-0">
            {status ? <div className="flex flex-wrap items-center gap-2"><h2 className="font-heading text-base font-semibold text-foreground-950">{title}</h2>{status}</div>
              : <h2 className="font-heading text-base font-semibold text-foreground-950">{title}</h2>}
            {subtitle ? <div className="mt-0.5 text-xs text-foreground-500">{subtitle}</div> : null}
          </div>
          {/* DRAWER-CLOSE-BUTTON (owner, 2026-12-07: "check all drawers and insert a cancel button"): a plain Close button on the right */}
          {closable ? <button type="button" onClick={() => tryClose.current()} disabled={busy} aria-label="Close" title="Close (Esc)" className="inline-flex h-9 shrink-0 cursor-pointer items-center gap-1 rounded-lg border border-background-300 bg-white px-2.5 text-sm font-semibold text-foreground-700 hover:bg-background-100 disabled:opacity-50">
            <i className="ri-close-line text-lg" aria-hidden="true" />Close
          </button> : null}
        </div>
        <div ref={bodyRef} className="min-h-0 flex-1 overflow-y-auto px-5 py-4">{children}</div>
        {asking ? <div role="alertdialog" aria-label="Changes not saved" className="open-in flex flex-wrap items-center justify-between gap-2 border-t border-primary-200 bg-primary-50 px-5 py-3 text-sm text-primary-900" data-testid="unsaved-changes">
          <span>Your changes are not saved.</span>
          <span className="flex gap-2"><button type="button" autoFocus onClick={() => setAsking(false)} className="h-9 cursor-pointer rounded-lg border border-background-300 bg-background-50 px-3 font-medium text-foreground-700 hover:bg-background-100">Keep editing</button>
            <button type="button" onClick={onClose} className="h-9 cursor-pointer rounded-lg px-3 font-medium text-red-700 hover:bg-red-50" data-testid="discard-changes">Discard</button></span></div> : null}
        {footer ? <div className={`flex ${guard ? "flex-wrap " : ""}items-center justify-end gap-2 border-t border-background-200 px-5 py-3`}>{footer}</div> : null}
      </div>
    </div>,
    overlayRoot,
  );
}

/** A small confirm dialog for an action that needs no input beyond an optional note. */
export function ConfirmDialog({ title, body, confirmLabel, tone = "primary", busy, onConfirm, onClose, children }: {
  title: string;
  body?: ReactNode;
  confirmLabel: string;
  tone?: "primary" | "danger";
  busy?: boolean;
  onConfirm: () => void;
  onClose: () => void;
  children?: ReactNode;
}) {
  const overlayRoot = useOverlayRoot();
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape" && !busy) onClose(); };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [busy, onClose]);
  return createPortal(
    <div className="popup-drawer fixed inset-0 z-[90] flex items-center justify-center bg-foreground-950/40 p-4" role="presentation" onClick={() => { if (!busy) onClose(); }}>
      <div role="alertdialog" aria-modal="true" aria-label={title} onClick={(event) => event.stopPropagation()} className="open-in w-full max-w-sm rounded-xl border border-background-200 bg-background-50 p-5 shadow-xl">
        <h2 className="font-heading text-base font-semibold text-foreground-950">{title}</h2>
        {body ? <div className="mt-1.5 text-sm text-foreground-600">{body}</div> : null}
        {children ? <div className="mt-3">{children}</div> : null}
        <div className="mt-5 flex justify-end gap-2">
          <button type="button" onClick={onClose} disabled={busy} className="h-9 cursor-pointer rounded-lg border border-background-300 px-3 text-sm font-medium text-foreground-700 hover:bg-background-100 disabled:opacity-50">Cancel</button>
          <button type="button" onClick={onConfirm} disabled={busy} data-autofocus
            className={`inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-lg px-3 text-sm font-medium text-background-50 disabled:opacity-60 ${tone === "danger" ? "bg-red-600 hover:bg-red-700" : "bg-primary-500 hover:bg-primary-600"}`}>
            {busy ? <i className="ri-loader-4-line animate-spin" aria-hidden="true" /> : null}
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>,
    overlayRoot,
  );
}
