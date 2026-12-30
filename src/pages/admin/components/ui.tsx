import { useOverlayRoot } from "@/router/recordDrawerCore";
import { holdPullToRefresh } from "@/lib/pullToRefresh";
import { useKeyboardInset } from "@/lib/keyboardInset";
import LoadingState, { BrandLoader, type LoadingVariant } from "@/components/ui/LoadingState";
import { Toast, ToastAction, ToastContext, useToast } from "./toastContext";
import { besideStyle, useLogiBeside } from "@/lib/designChat";
import { ModalSideContext, WizardBarContext } from "./sidePopups";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
  type ReactNode,
  type ButtonHTMLAttributes,
  type InputHTMLAttributes,
  type TextareaHTMLAttributes,
  type SelectHTMLAttributes,
} from "react";
import { createPortal } from "react-dom";
import SearchableSelect, { type SearchableSelectProps } from "@/components/ui/SearchableSelect";
import DatePicker from "@/components/ui/DatePicker";
import { uploadCmsImage } from "@/pages/admin/lib/storage";
import { ruleNumber } from "@/lib/businessRules";

/* ------------------------------------------------------------------ Button */

type Variant = "primary" | "secondary" | "outline" | "ghost" | "danger";
type Size = "sm" | "md";

const variantClass: Record<Variant, string> = {
  primary: "bg-primary-500 text-background-50 hover:bg-primary-600",
  secondary: "bg-secondary-100 text-foreground-900 hover:bg-secondary-200",
  outline: "border border-background-300 bg-background-50 text-foreground-800 hover:bg-background-100",
  ghost: "text-foreground-700 hover:bg-background-100",
  danger: "bg-foreground-900 text-background-50 hover:bg-foreground-950",
};

export function Button({
  variant = "primary",
  size = "md",
  icon,
  className = "",
  children,
  ...rest
}: {
  variant?: Variant;
  size?: Size;
  icon?: string;
} & ButtonHTMLAttributes<HTMLButtonElement>) {
  // HR-SCREENS-COMPACT (owner 2026-12-29): a button that is working ("Saving…") shows its own small spinner.
  const working = !!rest.disabled && typeof children === "string" && /ing\b.*…$/.test(children);
  return (
    <button
      type="button"
      aria-busy={working || undefined}
      className={`inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-md font-medium transition-colors duration-fast ease-out disabled:cursor-not-allowed disabled:opacity-50 ${
        size === "sm" ? "px-3 py-1.5 text-label" : "px-4 py-[var(--control-py)] text-sm"
      } ${variantClass[variant]} ${className}`}
      {...rest}
    >
      {working ? <i className="ri-loader-4-line animate-spin text-base leading-none" aria-hidden="true" /> : icon ? <i className={`${icon} text-base`} aria-hidden="true" /> : null}
      {children}
    </button>
  );
}

/* -------------------------------------------------------------------- Card */

export function Card({ className = "", children }: { className?: string; children: ReactNode }) {
  return (
    <div className={`rounded-card border border-background-200 bg-background-50 ${className}`}>
      {children}
    </div>
  );
}

/* -------------------------------------------------------------- PageHeader */

export function PageHeader({
  title,
  description,
  breadcrumb,
  actions,
  titleSuffix,
}: {
  title: string;
  /** Shown right after the title, e.g. a WhatsApp link next to a person's name. */
  titleSuffix?: ReactNode;
  description?: string;
  breadcrumb?: string;
  actions?: ReactNode;
}) {
  return (
    <div className="mb-[var(--page-head-gap)] flex flex-col gap-3 border-b border-background-200 pb-[calc(var(--page-head-gap)*0.8)] lg:flex-row lg:items-end lg:justify-between">
      <div>
        {breadcrumb ? (
          <p className="mb-1 text-xs font-medium uppercase tracking-wide text-foreground-500">{breadcrumb}</p>
        ) : null}
        <h1 className="font-heading text-[length:var(--page-title)] font-bold leading-tight text-foreground-950">{title}{titleSuffix}</h1>
        {description ? <p className="mt-1.5 max-w-2xl text-sm text-foreground-600">{description}</p> : null}
      </div>
      {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
    </div>
  );
}

/* ------------------------------------------------------------------- Badge */

type Tone = "primary" | "accent" | "secondary" | "success" | "muted" | "warn";

const toneClass: Record<Tone, string> = {
  primary: "bg-primary-100 text-primary-800",
  accent: "bg-accent-100 text-accent-900",
  secondary: "bg-secondary-100 text-secondary-900",
  success: "bg-primary-100 text-primary-800",
  muted: "bg-background-200 text-foreground-600",
  warn: "bg-primary-50 text-primary-700",
};

export function Badge({ tone = "muted", children }: { tone?: Tone; children: ReactNode }) {
  return (
    <span
      className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-medium ${toneClass[tone]}`}
    >
      {children}
    </span>
  );
}

export function StatusBadge({ status }: { status: string }) {
  if (status === "Published") return <Badge tone="primary">Published</Badge>;
  if (status === "Archived") return <Badge tone="muted">Archived</Badge>;
  return <Badge tone="warn">Draft</Badge>;
}

/* ------------------------------------------------------------ Form controls */

export function Field({
  label,
  hint,
  required,
  children,
}: {
  label: string;
  hint?: string;
  required?: boolean;
  children: ReactNode;
}) {
  return (
    <label className="block">
      <span className="mb-1.5 block text-label font-medium text-foreground-800">
        {label}
        {required ? <span className="text-primary-600"> *</span> : null}
      </span>
      {children}
      {hint ? <span className="mt-1 block text-xs text-foreground-500">{hint}</span> : null}
    </label>
  );
}

const inputBase =
  "w-full rounded-md border border-background-300 bg-background-50 px-[var(--control-px)] py-[var(--control-py)] text-sm text-foreground-900 outline-none transition-colors duration-fast ease-out placeholder:text-foreground-400 focus:border-primary-400 focus:ring-2 focus:ring-primary-100";

export function TextInput({ className = "", ...rest }: InputHTMLAttributes<HTMLInputElement>) {
  // UI-DATE (owner 2026-12-18): a date, date-and-time or time field is the app's own DatePicker, never the browser's
  if (rest.type === "date" || rest.type === "datetime-local" || rest.type === "time") return <DatePicker className={`${inputBase} text-left ${className}`} {...rest} type={rest.type as "date" | "datetime-local" | "time"} />;
  return <input className={`${inputBase} ${className}`} {...rest} />;
}

export function TextArea({ className = "", rows = 4, ...rest }: TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return <textarea rows={rows} className={`${inputBase} ${className}`} {...rest} />;
}

/** UI-SELECT: the shared searchable dropdown (a drop-in for <select>: same props, <option> / <optgroup> children). */
export function Select({ className = "", children, ...rest }: SearchableSelectProps) {
  return (
    <SearchableSelect className={`${inputBase} cursor-pointer ${className}`} {...rest}>
      {children}
    </SearchableSelect>
  );
}

/**
 * Media URL field — accepts a pasted URL OR a direct file upload (read as a
 * data URL for the prototype). Shows a live preview and a clear button.
 */
export function MediaUrlInput({
  label,
  value,
  onChange,
  hint,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  hint?: string;
}) {
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState("");

  const upload = uploadCmsImage;

  const handleFile = async (file: File | undefined) => {
    if (!file) return;
    setError("");
    if (!file.type.startsWith("image/")) {
      setError("Please choose an image file.");
      return;
    }
    if (file.size > ruleNumber("cms.image_upload_limit_mib", 5) * 1024 * 1024) {
      setError(`Images must be ${ruleNumber("cms.image_upload_limit_mib", 5)} MB or smaller.`);
      return;
    }
    setUploading(true);
    try {
      // Assets are stored in the public `cms-media` Supabase Storage bucket and
      // served from a unique filename, so an update is never served from cache.
      const url = await upload(file);
      onChange(url);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Image upload failed.");
    } finally {
      setUploading(false);
    }
  };

  return (
    <div>
      <span className="mb-1.5 block text-label font-medium text-foreground-800">{label}</span>
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
        <div className="relative flex-1">
          <i className="ri-link absolute left-3 top-1/2 -translate-y-1/2 text-foreground-400" aria-hidden="true" />
          <TextInput aria-label={`${label} URL`} value={value} onChange={(e) => onChange(e.target.value)} placeholder="Paste a URL or upload a file" className="pl-9" />
        </div>
        <div className="flex items-center gap-2">
          <label className="inline-flex cursor-pointer items-center gap-2 whitespace-nowrap rounded-md border border-background-300 bg-background-50 px-3 py-2 text-sm font-medium text-foreground-800 hover:bg-background-100">
            <i className={uploading ? "ri-loader-4-line animate-spin" : "ri-upload-2-line"} aria-hidden="true" />
            {uploading ? "Uploading…" : "Upload"}
            <input
              type="file"
              accept="image/png,image/jpeg,image/webp,image/gif"
              aria-label={`${label} upload`}
              className="hidden"
              disabled={uploading}
              onChange={(e) => handleFile(e.target.files?.[0] ?? undefined)}
            />
          </label>
          {value ? (
            <button
              type="button"
              onClick={() => onChange("")}
              aria-label="Clear"
              className="flex h-9 w-9 cursor-pointer items-center justify-center rounded-md border border-background-300 text-foreground-500 hover:bg-background-100"
            >
              <i className="ri-close-line" aria-hidden="true" />
            </button>
          ) : null}
        </div>
      </div>
      {error ? <span className="mt-1 block text-xs text-primary-700">{error}</span> : null}
      {value ? (
        <div className="mt-2 inline-flex max-w-full items-center gap-3 rounded-md border border-background-200 bg-background-100 px-3 py-2">
          <span className="flex h-10 w-16 items-center justify-center overflow-hidden rounded bg-background-50">
            <img src={value} alt={`${label} preview`} className="max-h-full max-w-full object-contain" />
          </span>
          <span className="min-w-0 max-w-[240px] truncate text-xs text-foreground-500">{value.startsWith("data:") ? "Uploaded file" : value}</span>
        </div>
      ) : null}
      {hint ? <span className="mt-1 block text-xs text-foreground-500">{hint}</span> : null}
    </div>
  );
}

/**
 * The single canonical switch used across the whole application.
 * Compact, fixed dimensions (36 × 20 track, 16 × 16 thumb) that never stretch
 * inside flex/grid rows. Accessible: role="switch", aria-checked, focus ring.
 */
export function Toggle({
  checked,
  onChange,
  label,
  labelHidden = false,
  disabled = false,
}: {
  checked: boolean;
  onChange: (v: boolean) => void;
  label?: string;
  /** The words already stand beside the switch: they are only read out. */
  labelHidden?: boolean;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className="inline-flex shrink-0 cursor-pointer items-center gap-2.5 rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-300 disabled:cursor-not-allowed disabled:opacity-50"
    >
      <span
        className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors ${checked ? "bg-primary-500" : "bg-background-300"}`}
      >
        <span
          className="pointer-events-none block h-4 w-4 rounded-full bg-background-50 transition-transform duration-200"
          style={{ transform: checked ? "translateX(18px)" : "translateX(2px)" }}
        />
      </span>
      {label ? <span className={labelHidden ? "sr-only" : "text-sm text-foreground-700"}>{label}</span> : null}
    </button>
  );
}

/* -------------------------------------------------------------- Empty/Stat */

export function EmptyState({ icon = "ri-inbox-line", title, description }: { icon?: string; title: string; description?: string }) {
  return (
    <div className="flex flex-col items-center justify-center px-6 py-14 text-center">
      <span className="mb-3 flex h-12 w-12 items-center justify-center rounded-full bg-background-100 text-foreground-400">
        <i className={`${icon} text-2xl`} aria-hidden="true" />
      </span>
      <p className="font-heading text-base font-semibold text-foreground-900">{title}</p>
      {description ? <p className="mt-1 max-w-sm text-sm text-foreground-500">{description}</p> : null}
    </div>
  );
}

export function StatCard({ label, value, icon, hint }: { label: string; value: string | number; icon: string; hint?: string }) {
  return (
    <Card className="p-4">
      <div className="flex items-start justify-between">
        <div>
          <p className="text-label font-medium text-foreground-500">{label}</p>
          <p className="mt-1.5 font-heading text-2xl font-bold text-foreground-950">{value}</p>
          {hint ? <p className="mt-1 text-xs text-foreground-500">{hint}</p> : null}
        </div>
        <span className="flex h-10 w-10 items-center justify-center rounded-lg bg-primary-50 text-primary-600">
          <i className={`${icon} text-xl`} aria-hidden="true" />
        </span>
      </div>
    </Card>
  );
}

/* ---------------------------------------------------------------- SectionTabs */

export function SectionTabs({
  tabs,
  active,
  onChange,
}: {
  tabs: { id: string; label: string; icon?: string }[];
  active: string;
  onChange: (id: string) => void;
}) {
  return (
    // one row that scrolls sideways on a phone instead of wrapping onto several rows (owner, 2026-12-04: "my application seems clutter fix ui")
    <div className="-mx-1 mb-5 flex gap-2 overflow-x-auto px-1 pb-1 [scrollbar-width:none] sm:flex-wrap sm:overflow-visible">
      {tabs.map((t) => (
        <button
          key={t.id}
          type="button"
          onClick={() => onChange(t.id)}
          /* // rule-policy: technical my-units-with-classes 2026-12-04 owner (MY-UNITS-WITH-CLASSES): tabs on one row on a phone; fixed layout, no configurable value. */
          className={`inline-flex shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-full border px-3.5 py-1.5 text-label font-medium transition-colors ${
            active === t.id
              ? "border-primary-500 bg-primary-500 text-background-50"
              : "border-background-300 bg-background-50 text-foreground-700 hover:bg-background-100"
          }`}
        >
          {t.icon ? <i className={`${t.icon} text-sm`} aria-hidden="true" /> : null}
          {t.label}
        </button>
      ))}
    </div>
  );
}

/* ------------------------------------------------------------------- Modal */

/** Inside a SidePopups block every Modal (and every Modal its screens open) slides in from the right instead of the centre. */
export function SidePopups({ children }: { children: ReactNode }) {
  return <ModalSideContext.Provider value>{children}</ModalSideContext.Provider>;
}


/** STEP-SWAP: wizard steps on screen now, and when the last one closed (a following step fades in instead of sliding). */
let keepOpenShown = 0;
let keepOpenClosedAt = 0;

export function Modal({
  open,
  title,
  onClose,
  children,
  footer,
  width = "max-w-lg",
  fill = false,
  keepOpen = false,
  sheet = false,
  closable = true,
  busy,
}: {
  open: boolean;
  title: string;
  onClose: () => void;
  /** A wizard step: a click outside the dialog does not close it (only its X and buttons do). */
  keepOpen?: boolean;
  children: ReactNode;
  footer?: ReactNode;
  width?: string;
  /** A tall dialog whose content manages its own scrolling (the PDF field editor): the body never scrolls, header and footer stay put. */
  fill?: boolean;
  /** On a phone the dialog fills the screen (a full-screen sheet); from the sm breakpoint up it is the usual centred dialog. */
  sheet?: boolean;
  /** false: no X (a wizard step that must be finished before it can be left). */
  closable?: boolean;
  /** BUSY-COVER: while it is working, the body and footer are covered (text: what it is doing), so nothing in it can be clicked. */
  busy?: string | boolean;
}) {
  const overlayRoot = useOverlayRoot();
  const wizardBar = useContext(WizardBarContext);
  const keyboard = useKeyboardInset(open);
  const logiBeside = useLogiBeside();
  // ALL-DRAWERS (owner 2026-12-10: "drawers plz no popups"): every Modal of the app slides in from the right as a drawer; the centred
  // dialog is gone (a SidePopups block still marks screens shown inside one, see useSidePopups).
  // rule-policy: technical all-drawers 2026-12-10 owner (ALL-DRAWERS): every dialog is a right-side drawer; no configurable value.
  void sheet;
  // STEP-SWAP (owner 2026-12-13: "transiting between screens is not smooth"): a wizard step (keepOpen) that opens while another one is
  // still on screen, or right after it closed, does not slide in again; its content fades in place, with no backdrop flash.
  // rule-policy: technical step-swap 2026-12-13 owner (STEP-SWAP): how a following wizard step appears; no configurable value.
  const [swap] = useState(() => !!keepOpen && (keepOpenShown > 0 || Date.now() - keepOpenClosedAt < 600));
  useEffect(() => {
    if (!open || !keepOpen) return;
    keepOpenShown += 1;
    return () => { keepOpenShown -= 1; keepOpenClosedAt = Date.now(); };
  }, [open, keepOpen]);
  // NO-PULL-RELOAD: no pull-to-refresh under an open dialog (a swipe in it reloaded the app and lost the wizard).
  useEffect(() => (open ? holdPullToRefresh() : undefined), [open]);
  useEffect(() => {
    if (!open || !closable || busy) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open, closable, onClose, busy]);
  if (!open) return null;
  return createPortal(
    <div className="fixed inset-0 z-[80]" role="presentation">
      <div className={`${swap ? "" : "drawer-backdrop "}absolute inset-0 bg-foreground-950/55 backdrop-blur-[3px]`} onClick={keepOpen ? undefined : onClose} aria-hidden="true" />
      <div role="dialog" aria-modal="true" aria-label={title} data-testid="side-popup" style={{ ...(keyboard ? { bottom: keyboard } : {}), ...besideStyle(logiBeside) }}
        className={`${swap ? "step-swap-in" : "drawer-panel"} absolute inset-y-0 right-0 flex w-full ${width} flex-col border-l border-background-200 bg-background-50 shadow-xl`}>
        <div className="flex shrink-0 items-center justify-between border-b border-background-200 px-5 py-3.5">
          <h2 className="font-heading text-base font-semibold text-foreground-950">{title}</h2>
          {/* DRAWER-CLOSE-BUTTON (owner, 2026-12-07: "check all drawers and insert a cancel button"): a plain Close button on the right */}
          {closable && !busy ? <button type="button" onClick={onClose} aria-label="Close" title="Close (Esc)"
            className="inline-flex h-9 items-center gap-1 rounded-lg border border-background-300 bg-white px-2.5 text-sm font-semibold text-foreground-700 hover:bg-background-100 cursor-pointer">
            <i className="ri-close-line text-lg" aria-hidden="true" />Close
          </button> : null}
        </div>
        <div className="relative flex min-h-0 flex-1 flex-col" aria-busy={busy ? true : undefined}>
          <div className={fill ? "flex min-h-0 flex-1 flex-col overflow-hidden px-5 py-4" : "min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 py-4"}>{wizardBar ? <div className="mb-3 shrink-0">{wizardBar}</div> : null}<WizardBarContext.Provider value={null}>{children}</WizardBarContext.Provider></div>
          {footer ? <div className="flex shrink-0 items-start justify-end gap-2 border-t border-background-200 px-5 py-3.5">{footer}</div> : null}
          {busy ? <BusyCover label={busy} /> : null}
        </div>
      </div>
    </div>,
    overlayRoot,
  );
}

// BUSY-COVER (owner 2026-12-12: "When it's processing it must hide other things so user don't click"): while a drawer saves or builds,
// its content and buttons are hidden behind this cover with what is happening; it lifts when the work ends (or fails, with the error shown).
// rule-policy: technical busy-cover 2026-12-12 owner (BUSY-COVER): a drawer that is working is covered; no configurable value.
export function BusyCover({ label }: { label: string | boolean }) {
  // rule-policy: technical busy-cover 2026-12-12 owner (BUSY-COVER): a drawer that is working is covered; no configurable value.
  return <div className="modal-backdrop-in absolute inset-0 z-30 flex cursor-wait flex-col items-center justify-center gap-3 bg-background-50/95 px-6 text-center backdrop-blur-sm"
    role="status" aria-live="polite" data-testid="busy-cover" onClick={(e) => e.stopPropagation()}>
    {/* LOADER-JOY (owner 2026-12-13: "put proper loaders on whole wizard"): the brand loader with messages that fit the work and a timer */}
    <span className="sr-only">{typeof label === "string" && label ? label : "Working on it…"}</span>
    <BrandLoader label={(typeof label === "string" && label ? label : "Working on it…").replace(/…$/, "")} note="The screen comes back when it is done." />
  </div>;
}

export function ConfirmDialog({
  open,
  title,
  message,
  confirmLabel = "Confirm",
  onConfirm,
  onCancel,
}: {
  open: boolean;
  title: string;
  message: string;
  confirmLabel?: string;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  return (
    <Modal
      open={open}
      title={title}
      onClose={onCancel}
      footer={
        <>
          <Button variant="outline" onClick={onCancel}>
            Cancel
          </Button>
          <Button variant="danger" onClick={onConfirm}>
            {confirmLabel}
          </Button>
        </>
      }
    >
      <p className="text-sm text-foreground-700">{message}</p>
    </Modal>
  );
}

/** A warning before something is deleted for good: what goes with it, and (for the biggest deletes) a word to type. */
export function DangerDialog({ open, title, intro, items, confirmLabel = "Delete", confirmWord, reasonLabel, alternative, busy = false, error, onConfirm, onCancel }: {
  open: boolean; title: string; intro?: string;
  /** What is deleted or changed, one line each. */
  items: string[];
  confirmLabel?: string;
  /** When given, the button works only after this is typed exactly. */
  confirmWord?: string;
  /** When given, a reason (at least 5 characters) is required and passed to onConfirm (FEES-SAFETY: the course delete is logged with it). */
  reasonLabel?: string;
  /** A safer way out offered next to the delete (e.g. "Make inactive instead"). */
  alternative?: { label: string; icon?: string; onClick: () => void };
  busy?: boolean; error?: string;
  onConfirm: (reason: string) => void; onCancel: () => void;
}) {
  const [typed, setTyped] = useState("");
  const [reason, setReason] = useState("");
  useEffect(() => { if (open) { setTyped(""); setReason(""); } }, [open, confirmWord]);
  // Owner (2026-11-20): case and extra spaces do not matter ("delete cpc33020" works).
  const norm = (t: string) => t.trim().replace(/\s+/g, " ").toLowerCase();
  const ready = (!confirmWord || norm(typed) === norm(confirmWord)) && (!reasonLabel || reason.trim().length >= 5);
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-[90] flex items-center justify-center bg-foreground-950/50 p-4" role="alertdialog" aria-modal="true" aria-labelledby="danger-title">
      <div className="max-h-[95vh] w-full max-w-md overflow-y-auto rounded-2xl bg-background-50 shadow-2xl">
        <div className="flex items-start gap-3 p-5">
          <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-red-100 text-red-600"><i className="ri-error-warning-line text-2xl" aria-hidden="true" /></span>
          <div className="min-w-0">
            <h2 id="danger-title" className="font-heading text-lg font-bold text-foreground-950">{title}</h2>
            {intro ? <p className="mt-1 text-sm text-foreground-600">{intro}</p> : null}
          </div>
        </div>
        <ul className="mx-5 max-h-[40vh] space-y-1.5 overflow-y-auto rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-900">
          {items.map((line) => <li key={line} className="flex gap-2"><i className="ri-close-circle-line mt-0.5 text-red-500" aria-hidden="true" /><span>{line}</span></li>)}
        </ul>
        <p className="mx-5 mt-3 text-xs font-semibold text-red-700">This cannot be undone.</p>
        {confirmWord ? <label className="mx-5 mt-3 block text-sm text-foreground-700">Type <b className="font-mono">{confirmWord}</b> to confirm
          <input autoFocus value={typed} onChange={(e) => setTyped(e.target.value)} disabled={busy} spellCheck={false}
            className="mt-1 block w-full rounded-lg border border-background-300 bg-background-50 px-3 py-2 font-mono text-sm focus:border-red-400 focus:outline-none focus:ring-2 focus:ring-red-200" /></label> : null}
        {reasonLabel ? <label className="mx-5 mt-3 block text-sm text-foreground-700">{reasonLabel}
          <textarea value={reason} onChange={(e) => setReason(e.target.value)} disabled={busy} rows={2} data-testid="danger-reason"
            className="mt-1 block w-full rounded-lg border border-background-300 bg-background-50 px-3 py-2 text-sm focus:border-red-400 focus:outline-none focus:ring-2 focus:ring-red-200" /></label> : null}
        {error ? <p role="alert" className="mx-5 mt-3 rounded-lg border border-red-300 bg-red-50 p-2 text-sm text-red-800">{error}</p> : null}
        <div className="mt-5 flex justify-end gap-2 border-t border-background-200 bg-background-100 px-5 py-3">
          <Button variant="outline" disabled={busy} onClick={onCancel}>{confirmWord ? "Cancel" : "No"}</Button>
          {alternative ? <Button variant="outline" icon={alternative.icon} disabled={busy} onClick={alternative.onClick}>{alternative.label}</Button> : null}
          <Button variant="danger" icon="ri-delete-bin-line" disabled={busy || !ready} onClick={() => onConfirm(reason.trim())}>{busy ? "Deleting…" : confirmLabel}</Button>
        </div>
      </div>
    </div>
  );
}

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);

  const push = useCallback((message: string, tone: Toast["tone"] = "success", action?: ToastAction) => {
    const id = Date.now() + Math.random();
    setToasts((prev) => [...prev, { id, message, tone, action }]);
    window.setTimeout(() => setToasts((prev) => prev.filter((t) => t.id !== id)), action ? 7000 : 3200);
  }, []);
  const dismiss = (id: number) => setToasts((prev) => prev.filter((t) => t.id !== id));

  return (
    <ToastContext.Provider value={{ push }}>
      {children}
      <div className="pointer-events-none fixed bottom-5 right-5 z-[100] flex w-80 flex-col gap-2">
        {toasts.map((t) => (
          <div
            key={t.id}
            className="pointer-events-auto flex items-start gap-2.5 rounded-md border border-background-200 bg-background-50 px-4 py-3 shadow-lg animate-fade-in"
          >
            <i
              className={`${t.tone === "error" ? "ri-error-warning-line text-primary-600" : t.tone === "info" ? "ri-information-line text-foreground-500" : "ri-checkbox-circle-line text-primary-600"} mt-0.5 text-lg`}
              aria-hidden="true"
            />
            <span className="min-w-0 flex-1 text-sm text-foreground-800">{t.message}</span>
            {t.action ? (
              <button type="button" className="shrink-0 rounded px-1.5 text-sm font-semibold text-primary-600 hover:bg-primary-50 hover:underline"
                onClick={() => { dismiss(t.id); t.action?.onClick(); }}>{t.action.label}</button>
            ) : null}
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}

/* -------------------------------------------------------- Loading / Error */

// LOADING-STATES (owner 2026-12-03): the shared LoadingState (skeleton after ~200 ms); a whole page by default.
// rule-policy: technical loading-states 2026-12-03 owner (LOADING-STATES): loading skeleton or error while data loads; no configurable value.
export function AdminLoading({ label = "Loading your content…", variant = "page", rows }: { label?: string; variant?: LoadingVariant; rows?: number }) {
  return <LoadingState variant={variant} label={label} rows={rows} />;
}

/** compact: a small version for a panel or a table row (less padding, "loading this" heading, small button). */
// rule-policy: technical loading-states 2026-12-03 owner (LOADING-STATES): loading skeleton or error while data loads; no configurable value.
export function AdminError({ message, onRetry, compact = false }: { message?: string; onRetry: () => void; compact?: boolean }) {
  return (
    <div className={`flex flex-col items-center justify-center text-center ${compact ? "py-6" : "py-20"}`} role="alert">
      <span className="mb-3 flex h-12 w-12 items-center justify-center rounded-full bg-primary-50 text-primary-600">
        <i className="ri-error-warning-line text-2xl" aria-hidden="true" />
      </span>
      <p className="font-heading text-base font-semibold text-foreground-900">{compact ? "Something went wrong loading this" : "Something went wrong loading the CMS"}</p>
      <p className="mt-1 max-w-sm text-sm text-foreground-500">
        {message || "We couldn't load your content. Please try again."}
      </p>
      <div className="mt-4">
        <Button icon="ri-refresh-line" size={compact ? "sm" : undefined} onClick={onRetry}>
          Try again
        </Button>
      </div>
    </div>
  );
}

export function InlineLoader({ label = "Saving…" }: { label?: string }) {
  return (
    <span className="inline-flex items-center gap-2 text-label text-foreground-500">
      <i className="ri-loader-4-line animate-spin" aria-hidden="true" />
      {label}
    </span>
  );
}