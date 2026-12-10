import { useLiveLocation } from "@/router/recordDrawerCore";
// STUDENTS-ONE-LIST (owner, 2026-12-02): the old Qualification / Enrolment addresses. /admin/lms/enrolments?enrolment=<id>(&tab=...) opens that
// student's page on the Qualification tab; any other link opens Students with its filters (status, q, attention, task).
import { useEffect, useState } from "react";
import { Navigate, useLocation } from "react-router-dom";
import { supabase } from "@/pages/admin/lib/supabase";

export default function EnrolmentRedirect() {
  const params = new URLSearchParams(useLocation().search);
  const enrolment = params.get("enrolment");
  const [to, setTo] = useState<string | null>(null);
  useEffect(() => {
    if (!enrolment) return;
    void supabase.from("intake_enrolments").select("student_id").eq("id", enrolment).maybeSingle().then(({ data }) => {
      const student = (data as { student_id?: string } | null)?.student_id;
      const next = new URLSearchParams({ enrolment });
      if (params.get("tab")) next.set("tab", params.get("tab")!);
      setTo(student ? `/admin/students/${student}?${next}` : "/admin/students");
    });
  // eslint-disable-next-line react-hooks/exhaustive-deps -- read once, from the address it was opened with
  }, [enrolment]);
  if (!enrolment) { params.delete("view"); const q = params.toString(); return <Navigate to={`/admin/students${q ? `?${q}` : ""}`} replace />; }
  return to ? <Navigate to={to} replace /> : <p className="p-6 text-sm text-foreground-600" role="status">Opening the student…</p>;
}
