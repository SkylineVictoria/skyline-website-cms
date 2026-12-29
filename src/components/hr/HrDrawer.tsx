// HR-PORTAL-TIDY (owner 2026-12-25): every HR dialog and detail opens in the Applications drawer (ActionDrawer): name and status on top, the content scrolling,
// the main action at the bottom. Escape and Close ask first when something was typed; the focus goes back to where it was.
// rule-policy: technical hr-portal-tidy 2026-12-25 owner (HR-PORTAL-TIDY): screen layout; no configurable value.
import type { ReactNode } from "react";
import ActionDrawer from "@/components/shared/application-status/ActionDrawer";
import { BusyCover, Button } from "@/pages/admin/components/ui";

const WIDTH = { narrow: "sm:w-[440px]", form: "sm:w-[560px]", wide: "sm:w-[min(760px,94vw)]", full: "sm:w-[min(1200px,96vw)]" };
export type HrDrawerWidth = keyof typeof WIDTH;

/** A record or a detail. */
export default function HrDrawer({ title, subtitle, status, width = "wide", footer, busy, fresh, guard = true, onClose, children, testId }: {
  title: string; subtitle?: ReactNode; status?: ReactNode; width?: HrDrawerWidth; footer?: ReactNode; busy?: boolean; /** Changes when what was typed is saved. */ fresh?: string; /** Off when every choice is saved at once, so there is nothing to lose. */ guard?: boolean; onClose: () => void; children: ReactNode; testId?: string;
}) {
  return <ActionDrawer guard={guard} fresh={fresh} title={title} subtitle={subtitle} status={status} width={WIDTH[width]} footer={footer} busy={busy} onClose={onClose} testId={testId}>{children}</ActionDrawer>;
}

/** A form or a question; takes what the CMS dialog takes. */
export function Modal({ open, title, status, onClose, children, footer, width = "max-w-lg", closable = true, keepOpen = false, busy, fresh }: {
  open: boolean; title: string; status?: ReactNode; onClose: () => void; children: ReactNode; footer?: ReactNode; width?: string; closable?: boolean; keepOpen?: boolean; busy?: string | boolean; /** Changes when what was typed is saved. */ fresh?: string;
}) {
  if (!open) return null;
  const size: HrDrawerWidth = /5xl/.test(width) ? "full" : /[23]xl/.test(width) ? "wide" : "form";
  return <ActionDrawer guard fresh={fresh} title={title} status={status} width={WIDTH[size]} footer={footer} closable={closable} backdropCloses={!keepOpen} busy={!!busy} onClose={onClose} testId="side-popup">
    {busy ? <div className="relative min-h-60" aria-busy="true"><BusyCover label={busy} /></div> : children}</ActionDrawer>;
}

/** A question before something is removed or becomes final. */
export function ConfirmDialog({ open, title, message, confirmLabel = "Confirm", tone = "danger", onConfirm, onCancel }: {
  open: boolean; title: string; message: string; confirmLabel?: string; tone?: "danger" | "primary"; onConfirm: () => void; onCancel: () => void;
}) {
  return <Modal open={open} title={title} width="max-w-md" onClose={onCancel} footer={<><Button variant="outline" onClick={onCancel}>Cancel</Button><Button variant={tone} onClick={onConfirm}>{confirmLabel}</Button></>}>
    <p className="text-sm text-foreground-700">{message}</p></Modal>;
}
