import { Badge } from "@/components/hr/HrUi";
import type { Shift } from "@/lib/hrmsApi";
import { FLAG_LABEL, fmtDate, fmtTime, minutesToHm, tzAbbrev } from "@/lib/hrTime";

const FLAG_TONE: Record<string, "primary" | "warn" | "muted"> = { missing_punch_out: "primary", unclosed_break: "primary", weekend: "muted", public_holiday: "muted" };

/** The time of a shift's punches in the HR zone, with the AEST/AEDT label. */
export default function ShiftLine({ shift, timezone }: { shift: Shift; timezone: string }) {
  return (
    <span className="text-sm text-foreground-800">
      {fmtDate(shift.workDate)}: {fmtTime(shift.startedAt, timezone)} – {shift.endedAt ? fmtTime(shift.endedAt, timezone) : "open"} {tzAbbrev(shift.startedAt, timezone)}
      {" · "}{minutesToHm(shift.workedMinutes)} worked{shift.breakMinutes ? `, ${minutesToHm(shift.breakMinutes)} break` : ""}
      {shift.flags.map((f) => <span key={f} className="ml-1.5"><Badge tone={FLAG_TONE[f] ?? "muted"}>{FLAG_LABEL[f] ?? f}</Badge></span>)}
    </span>
  );
}
