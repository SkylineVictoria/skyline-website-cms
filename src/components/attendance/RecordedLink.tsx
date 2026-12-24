// ONE-PUNCH (owner 2026-12-24): My profile, one link to what Skyline Desktop records, with the date the person accepted it.
// rule-policy: technical one-punch 2026-12-24 owner (ONE-PUNCH): screen layout; the text comes from Settings › Attendance.
import { useState } from "react";
import { Modal } from "@/pages/admin/components/ui";
import { fmtDate } from "@/lib/hrTime";
import NoticeText from "./NoticeText";
import { useMyAttendance } from "./useMyAttendance";

export default function RecordedLink() {
  const { me } = useMyAttendance();
  const [open, setOpen] = useState(false);
  const n = me?.notice, day = (iso: string) => fmtDate(new Date(iso).toLocaleDateString("en-CA", { timeZone: me?.timeZone }));
  if (!me?.agentOn || !n) return null;
  const accepted = n.acceptedAt ? `You accepted it on ${day(n.acceptedAt)}.` : n.earlier ? `It has changed since you accepted it on ${day(n.earlier.at)}. Nothing is recorded until you accept it in the app.` : "You have not accepted it, so nothing is recorded.";
  return <section className="mb-5 rounded-card border border-background-200 bg-background-50 p-5 text-sm" data-testid="recorded-link">
    <button type="button" className="cursor-pointer font-semibold text-primary-800 underline" onClick={() => setOpen(true)}>What Skyline Desktop records</button>
    <p className="mt-1 text-foreground-600">{accepted}</p>
    <Modal open={open} title="What Skyline Desktop records" onClose={() => setOpen(false)}><p className="mb-4 text-sm text-foreground-700">{accepted}</p><NoticeText lines={n.lines} /></Modal>
  </section>;
}
