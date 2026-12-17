/** A student's unit status as the student page and Move show it (admin_student_progress / student_my_progress). */
export const UNIT_STATUS: Record<string, { label: string; tone: string }> = {
  competent: { label: "Finished", tone: "bg-green-100 text-green-900" },
  in_progress: { label: "Studying now", tone: "bg-primary-100 text-primary-900" },
  upcoming: { label: "Coming up", tone: "bg-sky-100 text-sky-900" },
  awaiting_result: { label: "Waiting for result", tone: "bg-amber-100 text-amber-900" },
  not_yet_competent: { label: "Not yet competent", tone: "bg-red-100 text-red-900" },
  owed: { label: "Still to do (next intake)", tone: "bg-background-200 text-foreground-800" },
};
