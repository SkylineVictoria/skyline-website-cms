// WIZARD-INTAKE-FIELD (owner 2026-12-21: "'Start Date' becomes 'Intake' ... labelled with its date. Where the course has PreReq units, the
// date shown is the student's PreReq start date ... Otherwise show the regular intake start date"): the one wording of the Intake answer,
// shared by the application wizard, its review screen and the signed application PDF. Pure and deterministic (no locale, no clock).
// rule-policy: technical wizard-intake-field 2026-12-21 owner (WIZARD-INTAKE-FIELD): display only; the intake and its dates come from the LMS. No configurable value.

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "2027-01-25" -> "25 Jan 2027"; anything that is not an ISO date -> "". */
export function intakeDay(iso: string | null | undefined): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso ?? "").trim());
  if (!m || Number(m[2]) < 1 || Number(m[2]) > 12) return "";
  return `${Number(m[3])} ${MONTHS[Number(m[2]) - 1]} ${m[1]}`;
}

/**
 * The Intake as shown: the intake the student applies for, labelled with its start. With a PreReq start (prereq_join_date) the start is
 * the PreReq run's first day, then the Regular start: "CoE intake · starts 25 Jan 2027 (PreReq, then Regular from 15 Feb 2027)".
 * Without one, the intake's own label when it already names its start ("CoE intake · starts 15 Feb 2027"), else the label and the Regular
 * start (intake_join_date).
 */
export function intakeShownText(label: string | null | undefined, joinDate?: string | null, prereqDate?: string | null): string {
  const name = String(label ?? "").trim();
  const join = intakeDay(joinDate);
  const pre = intakeDay(prereqDate);
  if (pre) {
    const bare = name.replace(/\s*·\s*starts\s[^·]*/i, "").trim();
    const then = join && join !== pre ? ` (PreReq, then Regular from ${join})` : " (PreReq)";
    return `${bare ? `${bare} · ` : ""}starts ${pre}${then}`;
  }
  if (!name) return join ? `starts ${join}` : "";
  if (!join || /\bstarts\b/i.test(name)) return name;
  return `${name} · starts ${join}`;
}
