// ONE-CONSENT (owner 2026-12-25): My profile always says what the desktop app monitors, only to read. No setting hides it while monitoring is on.
// rule-policy: technical one-consent 2026-12-25 owner (ONE-CONSENT): fixed words; what is recorded is in Settings › Attendance.
import { brandText } from "../../lib/brandText";
import { useMyAttendance } from "./useMyAttendance";

export default function MonitoringDisclosure() {
  const { me } = useMyAttendance();
  if (!me?.agentOn) return null;
  return <section className="mb-5 rounded-card border border-background-200 bg-background-50 p-5 text-sm" data-testid="monitoring-disclosure">
    <h2 className="font-semibold text-foreground-950">Monitoring on your work computer</h2>
    <p className="mt-1 text-foreground-700">{brandText("While you are punched in, Skyline Desktop takes occasional screenshots and notes active and idle time. The Skyline icon next to the clock shows when it runs.")}</p>
    {/*
    -- rule-policy: technical one-consent 2026-12-25 owner (ONE-CONSENT): fixed words; what is recorded is in Settings › Attendance.
    */}
    <p className="mt-1 text-foreground-600">{brandText("Your consent was recorded at onboarding. See the SLIT Workplace Monitoring policy, or ask HR for a copy.")}</p>
  </section>;
}
