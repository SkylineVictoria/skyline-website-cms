// SOCIAL: the look of the module (charcoal top, page grey, white cards with 20 px corners, orange main buttons with charcoal words) and the
// states every screen has: loading, empty, no internet, error, no access.
import { otherRto } from "@/lib/rto";
import { ownColour } from "@/lib/ownColour";
import type { ButtonHTMLAttributes, ReactNode } from "react";
import LoadingState from "@/components/ui/LoadingState";

export const LOOKS = { orange: { label: otherRto() ? "Our colour" : "Orange", bg: ownColour().bg, ink: ownColour().ink }, charcoal: { label: "Charcoal", bg: "#23282D", ink: "#FFFFFF" }, white: { label: "White", bg: "#FFFFFF", ink: "#23282D" }, teal: { label: "Teal", bg: "#0F766E", ink: "#FFFFFF" } };
export const input = "mt-1 w-full rounded-xl border border-[#8A9097] bg-white px-3 py-2.5 text-base text-[#23282D] placeholder:text-[#6B7178] disabled:bg-[#ECEEF0]";

export function Panel({ title, note, children, actions, testId }: { title?: string; note?: string; children: ReactNode; actions?: ReactNode; testId?: string }) {
  return <section className="rounded-[20px] bg-white p-4 sm:p-6" data-testid={testId}>
    {title ? <div className="mb-4 flex flex-wrap items-start justify-between gap-3"><div><h2 className="m-0 font-heading text-lg font-bold text-[#23282D]">{title}</h2>{note ? <p className="m-0 mt-1 text-sm text-[#55595E]">{note}</p> : null}</div>{actions}</div> : null}
    {children}</section>;
}
export function Btn({ kind = "main", icon, children, className = "", ...rest }: { kind?: "main" | "quiet" | "danger"; icon?: string } & ButtonHTMLAttributes<HTMLButtonElement>) {
  const look = kind === "main" ? "bg-[#F58220] text-[#23282D] hover:bg-[#E2741A]" : kind === "danger" ? "border border-red-700 bg-white text-red-700 hover:bg-red-50" : "border border-[#8A9097] bg-white text-[#23282D] hover:bg-[#ECEEF0]";
  // rule-policy: technical social 2026-12-23 owner (SOCIAL): words, limits and display of the Social module, or a check the rules list names; no configurable value.
  return <button type="button" className={`inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl px-4 text-base font-semibold disabled:cursor-not-allowed disabled:opacity-50 ${look} ${className}`} {...rest}>
    {icon ? <i className={icon} aria-hidden="true" /> : null}{children}</button>;
}
export function Loading({ label }: { label: string }) { return <div className="rounded-[20px] bg-white p-6"><LoadingState variant="panel" label={label} /></div>; }
export function Empty({ icon, title, note, action }: { icon: string; title: string; note?: string; action?: ReactNode }) {
  return <div className="rounded-[20px] bg-white px-6 py-10 text-center" data-testid="social-empty"><i className={`${icon} text-4xl text-[#55595E]`} aria-hidden="true" /><p className="m-0 mt-2 font-heading text-lg font-bold text-[#23282D]">{title}</p>
    {note ? <p className="m-0 mt-1 text-[#55595E]">{note}</p> : null}{action ? <div className="mt-4">{action}</div> : null}</div>;
}
export function Problem({ message, retry }: { message: string; retry?: () => void }) {
  return <div role="alert" className="flex flex-wrap items-center gap-3 rounded-[20px] border border-red-200 bg-red-50 p-4 text-red-800"><p className="m-0 flex-1 basis-60">{message}</p>{retry ? <Btn kind="quiet" onClick={retry}>Try again</Btn> : null}</div>;
}
export function Note({ children, bad }: { children: ReactNode; bad?: boolean }) {
  // rule-policy: technical social 2026-12-23 owner (SOCIAL): words, limits and display of the Social module, or a check the rules list names; no configurable value.
  return <p role={bad ? "alert" : "status"} className={`m-0 rounded-xl px-3 py-2 text-sm font-semibold ${bad ? "bg-red-50 text-red-800" : "bg-emerald-50 text-emerald-900"}`}>{children}</p>;
}
