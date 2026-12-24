// STAFF-ATTENDANCE (owner 2026-12-24): Attendance: punch, today, week, month and requests; "My hours" is the read-only hours page
// of the old clock (ONE-PUNCH). A person's own screens carry no activity and no screenshots.
// rule-policy: technical staff-attendance 2026-12-24 owner (STAFF-ATTENDANCE): screen layout; no configurable value.
import { useState } from "react";
import { SectionTabs, TextInput } from "@/pages/admin/components/ui";
import LoadingState from "@/components/ui/LoadingState";
import { isoToday } from "@/lib/hrTime";
import MyHoursSummary from "@/pages/staff/components/MyHoursSummary";
import MyTimesheet from "@/pages/staff/components/MyTimesheet";
import DayView from "./DayView";
import MonthView from "./MonthView";
import PunchPanel from "./PunchPanel";
import { useMyAttendance } from "./useMyAttendance";

/** trainer: paid by the classes delivered, so My hours shows those; everyone else sees the hours of the pay period. */
export default function MyAttendance({ trainer = false }: { trainer?: boolean }) {
  const { me, error, load } = useMyAttendance();
  const [tab, setTab] = useState("day");
  const [picked, setPicked] = useState("");
  if (!me) return error ? <p role="alert" className="text-sm text-primary-800">{error}</p> : <LoadingState variant="page" />;
  if (!me.on) return <p className="rounded-card border border-background-200 bg-background-50 p-5 text-sm text-foreground-700" data-testid="attendance-off">Attendance is not switched on yet.</p>;
  const today = me.today ?? isoToday(me.timeZone), date = picked || today;
  return <div className="space-y-5" data-testid="my-attendance">
    <PunchPanel me={me} load={load} />
    <section className="rounded-card border border-background-200 bg-background-50 p-5">
      <SectionTabs active={tab} onChange={setTab} tabs={[{ id: "day", label: "Day" }, { id: "week", label: "Week" }, { id: "month", label: "Month" }, { id: "hours", label: "My hours" }]} />
      {tab === "day" ? <><div className="mb-4 w-48"><TextInput type="date" aria-label="Day" value={date} max={today} required onChange={(e) => setPicked(e.target.value)} /></div><DayView profileId={null} date={date} live={date === today} /></>
        : tab === "hours" ? <div data-testid="my-hours">{trainer ? <MyHoursSummary /> : <MyTimesheet />}</div> : <MonthView key={tab} profileId={null} today={today} span={tab as "week" | "month"} onDay={(d) => { setPicked(d); setTab("day"); }} />}
    </section>
  </div>;
}
