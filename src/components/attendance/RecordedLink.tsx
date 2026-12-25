// ONE-PUNCH (owner 2026-12-24): My profile, what Skyline Desktop records in one line, with the date the person accepted it.
// NOTICE-ON-PAPER (owner 2026-12-25): the full text is on the paper notice, no longer here.
// rule-policy: technical one-punch 2026-12-24 owner (ONE-PUNCH): screen layout; the text comes from Settings › Attendance.
import { fmtDate } from "@/lib/hrTime";
import { useMyAttendance } from "./useMyAttendance";

export default function RecordedLink() {
  const { me } = useMyAttendance();
  const n = me?.notice, day = (iso: string) => fmtDate(new Date(iso).toLocaleDateString("en-CA", { timeZone: me?.timeZone }));
  if (!me?.agentOn || !n) return null;
  const accepted = n.acceptedAt ? `You accepted it on ${day(n.acceptedAt)}.` : n.earlier ? `It has changed since you accepted it on ${day(n.earlier.at)}. Nothing is recorded until you accept it in the app.` : "You have not accepted it, so nothing is recorded.";
  return <section className="mb-5 rounded-card border border-background-200 bg-background-50 p-5 text-sm" data-testid="recorded-link">
    <h2 className="font-semibold text-foreground-950">Skyline Desktop</h2>
    <p className="mt-1 text-foreground-700">Takes screenshots and notes active and idle time while you are punched in. Ask HR for a copy of the paper notice.</p>
    <p className="mt-1 text-foreground-600">{accepted}</p>
  </section>;
}
