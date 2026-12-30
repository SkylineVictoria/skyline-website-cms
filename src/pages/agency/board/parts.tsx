// STUDENT-BOARD (owner 2026-12-23): shared pieces of the student screens: big buttons, the five screen states, photos, the report drawer.
// rule-policy: technical student-board 2026-12-23 owner (STUDENT-BOARD): words, limits and display of the Student board; no configurable value.
import { brandText } from "@/lib/brandText";
import { useEffect, useState, type ReactNode } from "react";
import Drawer from "@/components/ui/Drawer";
import { board, categoryOf, isOffline, messageOf, noAccess, photoUrl, REPORT_REASONS, SAFETY_NOTICE, ORANGE, useDraft } from "@/lib/board";

export function Big({ children, onClick, kind = "main", disabled, title, testId, type = "button" }: {
  children: ReactNode; onClick?: () => void; kind?: "main" | "soft" | "line" | "danger"; disabled?: boolean; title?: string; testId?: string; type?: "button" | "submit";
}) {
  const look = kind === "main" ? "text-white" : kind === "danger" ? "border border-red-300 bg-white text-red-700" : kind === "line" ? "border border-background-300 bg-white text-[#23282D]" : "bg-[#FDECDC] text-[#9A4A06]";
  return <button type={type} onClick={onClick} disabled={disabled} title={title} data-testid={testId}
    style={kind === "main" ? { backgroundColor: disabled ? "#F9B77F" : ORANGE } : undefined}
    className={`inline-flex min-h-[48px] items-center justify-center gap-2 rounded-xl px-4 text-[15px] font-semibold ${look} ${disabled ? "cursor-not-allowed opacity-70" : ""}`}>{children}</button>;
}

/** Loading, error, no internet, no access and empty, in one place. */
export function States({ loading, error, empty, emptyText, onAgain, children }: {
  loading: boolean; error: unknown; empty: boolean; emptyText: ReactNode; onAgain: () => void; children: ReactNode;
}) {
  if (error && noAccess(error)) return <div role="alert" className="rounded-2xl border border-background-200 bg-white p-6 text-center" data-testid="board-no-access">
    <i className="ri-lock-line text-3xl text-foreground-400" aria-hidden /><p className="mt-2 font-semibold">You cannot open this</p><p className="mt-1 text-sm text-foreground-600">{messageOf(error)}</p></div>;
  if (error) return <div role="alert" className="rounded-2xl border border-red-200 bg-red-50 p-5 text-center" data-testid={isOffline(error) ? "board-offline" : "board-error"}>
    <i className={`${isOffline(error) ? "ri-wifi-off-line" : "ri-error-warning-line"} text-3xl text-red-600`} aria-hidden />
    <p className="mt-2 font-semibold text-red-800">{isOffline(error) ? "No internet connection" : "Something went wrong"}</p>
    <p className="mt-1 text-sm text-red-700">{messageOf(error)}</p>
    <div className="mt-3"><Big kind="line" onClick={onAgain} testId="board-try-again">Try again</Big></div></div>;
  if (loading && empty) return <div className="space-y-3" data-testid="board-loading" aria-busy="true">
    {[0, 1, 2].map((i) => <div key={i} className="h-24 animate-pulse rounded-2xl bg-background-100" />)}</div>;
  if (empty) return <div className="rounded-2xl border border-dashed border-background-300 bg-white p-6 text-center text-foreground-600" data-testid="board-empty">{emptyText}</div>;
  return <>{children}</>;
}

export function Photo({ path, alt, className = "" }: { path: string | null | undefined; alt: string; className?: string }) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    setUrl(null);
    if (path) void photoUrl(path).then((u) => { if (live) setUrl(u); });
    return () => { live = false; };
  }, [path]);
  if (!path) return null;
  return url ? <img src={url} alt={alt} className={`object-cover ${className}`} loading="lazy" /> : <div className={`animate-pulse bg-background-100 ${className}`} aria-hidden />;
}

export function CategoryIcon({ id, size = "h-11 w-11" }: { id: string; size?: string }) {
  const c = categoryOf(id);
  return <span className={`inline-flex shrink-0 items-center justify-center rounded-xl ${size}`} style={{ backgroundColor: c.soft, color: c.ink }} aria-hidden><i className={`${c.icon} text-xl`} /></span>;
}

export function SafetyBox({ testId = "board-safety" }: { testId?: string }) {
  return <div role="alert" className="rounded-2xl border-2 border-red-300 bg-red-50 p-4 text-red-900" data-testid={testId}>
    <p className="font-heading text-lg font-bold">Are you safe?</p>
    <p className="mt-1 text-sm">{SAFETY_NOTICE}</p>
    <div className="mt-3 grid grid-cols-2 gap-2">
      <a href="tel:000" className="flex min-h-[48px] items-center justify-center rounded-xl bg-red-700 font-semibold text-white">Call 000</a>
      <a href="tel:131114" className="flex min-h-[48px] items-center justify-center rounded-xl border border-red-300 bg-white font-semibold text-red-800">Lifeline 13 11 14</a>
    </div>
    <p className="mt-2 text-xs">{brandText("SLIT staff have been told. You can also talk to Student Support.")}</p>
  </div>;
}

/** Report: asks why. A student reports each thing once. */
export function ReportDrawer({ kind, id, onClose, onDone }: { kind: "ad" | "chat" | "topic" | "reply"; id: string; onClose: () => void; onDone?: (unsafe: boolean) => void }) {
  const [f, setF, clear] = useDraft(`report:${kind}:${id}`, { reason: "", note: "" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [unsafe, setUnsafe] = useState(false);
  const [sent, setSent] = useState(false);
  const send = async () => {
    setBusy(true); setError("");
    try {
      const r = await board<{ unsafe: boolean }>("board_report", { p: { kind, id, reason: f.reason, note: f.note } }, true);
      clear(); setSent(true); setUnsafe(r.unsafe); onDone?.(r.unsafe);
    } catch (e) { setError(messageOf(e)); } finally { setBusy(false); }
  };
  return <Drawer title="Report" width="narrow" testId="board-report" onClose={onClose}>
    {sent ? <div className="space-y-4 py-4">{unsafe ? <SafetyBox /> : null}
      <p className="text-[15px]" data-testid="board-report-done">{brandText("Thank you. A SLIT Admin will check it.")}</p><Big kind="line" onClick={onClose}>Close</Big></div>
      : <div className="space-y-3 py-4">
        <p className="text-[15px] font-semibold">Why are you reporting it?</p>
        {REPORT_REASONS.map((r) => <label key={r.id} className={`flex min-h-[48px] cursor-pointer items-center gap-3 rounded-xl border px-3 ${f.reason === r.id ? "border-[#F58220] bg-[#FDECDC]" : "border-background-200 bg-white"}`}>
          <input type="radio" name="reason" value={r.id} checked={f.reason === r.id} onChange={() => setF((p) => ({ ...p, reason: r.id }))} className="h-5 w-5 accent-[#F58220]" data-testid={`board-reason-${r.id}`} />
          <span className="text-[15px]">{r.label}</span></label>)}
        {f.reason === "unsafe" ? <SafetyBox testId="board-safety-now" /> : null}
        <label className="block text-sm font-medium">More details (optional)
          <textarea value={f.note} maxLength={500} onChange={(e) => setF((p) => ({ ...p, note: e.target.value }))} rows={3} className="mt-1 w-full rounded-xl border border-background-300 p-3 text-[15px]" /></label>
        {error ? <p role="alert" className="text-sm text-red-700">{error}</p> : null}
        <Big disabled={!f.reason || busy} onClick={() => void send()} testId="board-report-send">{busy ? "Sending…" : "Send report"}</Big>
      </div>}
  </Drawer>;
}

/** Delete with a second tap (no popup). */
export function TapTwice({ label, onConfirm, testId }: { label: string; onConfirm: () => void; testId?: string }) {
  const [armed, setArmed] = useState(false);
  useEffect(() => { if (!armed) return; const t = window.setTimeout(() => setArmed(false), 4000); return () => window.clearTimeout(t); }, [armed]);
  return <button type="button" data-testid={testId} onClick={() => { if (armed) { setArmed(false); onConfirm(); } else setArmed(true); }}
    className={`min-h-[44px] rounded-xl px-3 text-sm font-semibold ${armed ? "bg-red-600 text-white" : "text-red-700"}`}>{armed ? "Tap again to delete" : label}</button>;
}
