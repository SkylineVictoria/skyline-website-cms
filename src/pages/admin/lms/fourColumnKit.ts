import { useEffect, useMemo, useState } from "react";
import { rto, type RtoCourse } from "@/pages/admin/lib/rto";

export const fmtDate = (s: string | null | undefined) => (s ? new Date(s.slice(0, 10) + "T00:00:00Z").toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }) : "—");
export const fmtTime = (s: string) => s.slice(0, 5);
export const inputClass = "w-full rounded-lg border border-background-300 bg-background-50 px-3 py-2 text-sm";
export const btn = "rounded-md border border-background-300 px-3 py-1.5 text-xs font-semibold hover:bg-background-100 disabled:opacity-50";
export const btnPrimary = "rounded-md bg-primary-500 px-3 py-1.5 text-xs font-semibold text-background-50 disabled:opacity-50";

/** Courses (column 1) and the signed-in role. */
export function useCoursesAndRole(initialCourse = "") {
  const [courses, setCourses] = useState<RtoCourse[]>([]);
  const [role, setRole] = useState({ rtoManager: false, admin: false });
  const [courseId, setCourseId] = useState(initialCourse);
  const [search, setSearch] = useState("");
  const [error, setError] = useState("");
  useEffect(() => {
    Promise.all([rto<RtoCourse[]>("course_list"), rto<{ rtoManager: boolean; admin: boolean }>("me")])
      .then(([c, me]) => { setCourses(c); setRole(me); setCourseId((cur) => cur || c[0]?.id || ""); })
      .catch((e: Error) => setError(e.message));
  }, []);
  const shown = useMemo(() => courses.filter((c) => `${c.code} ${c.name}`.toLowerCase().includes(search.toLowerCase())), [courses, search]);
  return { courses: shown, role, courseId, setCourseId, search, setSearch, error, setError };
}

