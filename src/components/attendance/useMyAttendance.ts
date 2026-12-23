// STAFF-ATTENDANCE (owner 2026-12-24): the person's own attendance, kept up to date by itself: a punch on the phone or in the tray shows within seconds.
// rule-policy: technical staff-attendance 2026-12-24 owner (STAFF-ATTENDANCE): how often the screen asks again; no configurable value.
import { useCallback, useEffect, useState } from "react";
import { myAttendance, type MyAttendance } from "@/lib/attendance";
import { useDataChanged } from "@/lib/liveData";

export function useMyAttendance(): { me: MyAttendance | null; error: string; load: () => Promise<void>; setMe: (m: MyAttendance) => void } {
  const [me, setMe] = useState<MyAttendance | null>(null);
  const [error, setError] = useState("");
  const load = useCallback(async () => {
    try { setMe(await myAttendance()); setError(""); } catch (e) { setError(e instanceof Error && e.message ? e.message : "Your attendance could not be loaded."); }
  }, []);
  useEffect(() => {
    void load();
    const timer = window.setInterval(() => { if (document.visibilityState === "visible") void load(); }, 15_000);
    return () => window.clearInterval(timer);
  }, [load]);
  useDataChanged(load);
  return { me, error, load, setMe };
}
