import { Navigate, useParams } from "react-router-dom";

/** The old course pages (/admin/courses/:id/:step, /admin/course-fees/:id) were removed (owner, 2026-11-30: one course page): they open the course on Courses. */
export default function OldCoursePage() {
  const { id = "" } = useParams();
  return <Navigate to={`/admin/lms/courses?course=${encodeURIComponent(id)}`} replace />;
}
