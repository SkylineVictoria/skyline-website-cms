import { useEffect, useState } from "react";
import type { ImportFile } from "@/pages/admin/lib/bulkResources";

/** A file the AI has finished with (filed, rejected, left out, waiting for a person or failed). */
const finished = (file: ImportFile) => ["imported", "rejected", "excluded", "review", "failed"].includes(file.state);
const clock = (ms: number) => { const s = Math.max(0, Math.floor(ms / 1000)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`; };

/** While an upload is sent and read (owner 2026-12-04: "give a proper loader that the AI is reading files; if it takes more
 *  time give a proper message"): spinner, what is happening, files read so far, elapsed time, and a message that changes
 *  as the wait grows. Key it by the import, so the clock starts with each upload. Shows nothing once every file is done. */
export default function AiReadingProgress({ rows, sending, leaveHint }: {
  rows: ImportFile[]; sending: { sent: number; total: number } | null;
  /** How the person can leave while the AI keeps working ("close this window" / "leave this page"). */
  leaveHint: string;
}) {
  const [started] = useState(() => Date.now());
  const [now, setNow] = useState(() => Date.now());
  const zips = rows.filter(file => file.extension === "zip");
  const unpacking = zips.filter(file => !["extracted", "failed", "excluded"].includes(file.state)).length;
  const docs = rows.filter(file => file.extension !== "zip");
  const done = docs.filter(finished).length;
  const active = !!sending || unpacking > 0 || done < docs.length;
  // The last time anything moved (a ZIP unpacked, a file read): a long stall gets its own message.
  const progress = `${zips.length - unpacking}/${docs.length}/${done}/${sending?.sent ?? -1}`;
  const [moved, setMoved] = useState({ progress, at: started });
  if (moved.progress !== progress) setMoved({ progress, at: Date.now() });
  useEffect(() => {
    if (!active) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [active]);
  if (!active) return null;

  const elapsed = now - started;
  const stalled = now - moved.at;
  const title = sending ? `Uploading ${sending.sent} of ${sending.total}…`
    : unpacking > 0 ? `Unpacking ${unpacking} ZIP ${unpacking === 1 ? "package" : "packages"}…`
    : done === 0 ? `The AI is reading ${docs.length} ${docs.length === 1 ? "file" : "files"}…`
    : `The AI has read ${done} of ${docs.length} files…`;
  const detail = sending ? "Keep this open until the upload finishes."
    : "Each file is read in full to find its course, unit and folder.";
  const percent = sending ? (sending.sent / Math.max(1, sending.total)) * 100 : docs.length ? (done / docs.length) * 100 : 0;
  // rule-policy: technical lms-reading-wait The wait message changes after a minute, and after four minutes without progress.
  const slow = !sending && stalled > 240_000;
  const hint = sending ? "" : slow
    ? `This is taking longer than usual. The AI keeps trying each file (up to 3 attempts), so you can ${leaveHint} and check back later; a file that still fails shows Retry.`
    // rule-policy: technical lms-reading-wait Under a minute: the usual time; later: it keeps working and can be left.
    : elapsed < 60_000 ? "This usually takes 1 to 3 minutes."
    : `Still working: larger packages take a few minutes. You can ${leaveHint}; the AI keeps going and the files appear in their units when done.`;

  // rule-policy: technical lms-reading-wait The reading status is announced politely to screen readers.
  return <div className="space-y-2 rounded-lg border border-primary-200 bg-primary-50/60 p-3 dark:border-primary-800 dark:bg-primary-950/40" role="status" aria-live="polite">
    <div className="flex items-center gap-3">
      <i className="ri-loader-4-line animate-spin text-2xl text-primary-600 dark:text-primary-300" aria-hidden="true" />
      <div className="min-w-0 flex-1">
        <p className="text-sm font-semibold text-foreground-900">{title}</p>
        <p className="text-xs text-foreground-600">{detail}</p>
      </div>
      <span className="text-xs tabular-nums text-foreground-600" aria-label="Time elapsed">{clock(elapsed)}</span>
    </div>
    <div className="h-1.5 overflow-hidden rounded-full bg-background-200" aria-hidden="true">
      {/* // rule-policy: technical lms-reading-wait The bar fills with the files read; before the first one it pulses. */}
      {percent > 0
        ? <div className="h-full rounded-full bg-primary-600 transition-all duration-500" style={{ width: `${Math.min(100, percent)}%` }} />
        : <div className="h-full w-1/3 animate-pulse rounded-full bg-primary-400" />}
    </div>
    {hint && <p className={"text-xs " + (slow ? "font-semibold text-amber-800 dark:text-amber-300" : "text-foreground-700")}>{hint}</p>}
  </div>;
}
