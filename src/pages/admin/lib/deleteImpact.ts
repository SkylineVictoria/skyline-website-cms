/**
 * DELETE-CLEANUP (owner 2026-12-05, item 4: "in the DELETE confirmation, show the affected students and anything aXcelerate-linked that a
 * re-import would bring back"): the lines the DELETE confirmations add, from the dry run of hard_delete_run (students, axcelerate) and
 * admin_student_delete_preview (axcelerate).
 */
export type DeleteStudent = { id: string; number: string | null; name: string | null; what: string[] };
export type DeleteAxcelerate = { id: string; entity: string; axcelerateId: string; label: string | null };

// rule-policy: technical delete-cleanup 2026-12-05 owner (DELETE-CLEANUP): readable names of the aXcelerate record kinds; no configurable value.
const ENTITY: Record<string, [string, string]> = {
  agency: ["business", "businesses"], agent: ["agent", "agents"], attendance: ["attendance register", "attendance registers"],
  // rule-policy: technical delete-cleanup 2026-12-05 owner (DELETE-CLEANUP): readable names of the aXcelerate record kinds; no configurable value.
  batch: ["batch", "batches"], break: ["break", "breaks"], class: ["class (intake)", "classes (intakes)"], class_day: ["class day", "class days"],
  class_unit: ["class unit", "class units"], course: ["course", "courses"], course_fee: ["course fee", "course fees"], invoice: ["invoice", "invoices"],
  // rule-policy: technical delete-cleanup 2026-12-05 owner (DELETE-CLEANUP): readable names of the aXcelerate record kinds; no configurable value.
  location: ["location", "locations"], master: ["master calendar", "master calendars"], qualification: ["qualification enrolment", "qualification enrolments"],
  room: ["room", "rooms"], student: ["student", "students"], trainer: ["trainer", "trainers"], unit: ["unit", "units"], unit_result: ["unit result", "unit results"],
};
const entityName = (entity: string, n: number) => (ENTITY[entity] ?? [entity.replace(/_/g, " "), `${entity.replace(/_/g, " ")} records`])[n === 1 ? 0 : 1];

/** "Students affected (n):" and one line per student with what of theirs goes; nothing when no student is touched. */
export function deleteStudentLines(students: DeleteStudent[] | null | undefined): string[] {
  const list = students ?? [];
  if (!list.length) return [];
  return [`Students affected (${list.length}):`,
    ...list.map((s) => `${[s.number, s.name || "Unnamed student"].filter(Boolean).join(" ")}: ${s.what.join(", ")}`)];
}

/** aXcelerate records whose Skyline copy goes, per kind (up to 3 named, else counted); nothing when none. */
export function deleteAxcelerateLines(records: DeleteAxcelerate[] | null | undefined): string[] {
  const list = records ?? [];
  if (!list.length) return [];
  const groups = new Map<string, DeleteAxcelerate[]>();
  for (const r of list) groups.set(r.entity, [...(groups.get(r.entity) ?? []), r]);
  const lines = [...groups.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([entity, rows]) => rows.length <= 3
    ? rows.map((r) => `aXcelerate ${entityName(entity, 1)}: ${r.label || r.axcelerateId} (aXcelerate ID ${r.axcelerateId})`).join("; ")
    : `${rows.length} aXcelerate ${entityName(entity, rows.length)}`);
  return [`From aXcelerate (${list.length}): an aXcelerate import would bring these back:`, ...lines];
}
