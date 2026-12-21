// INDUCTION-MOVE (owner 2026-12-21): one student's induction date is changed by moving the student to a session on the new date (an existing
// one, or a new one made for that date and time); the session's own date stays. The database decides and checks everything
// (public.induction_move_options / induction_student_move, migration 20261221100000_induction_move). When a date printed on the signed form
// changes, the form is rebuilt here with the new date and stored by the database as a new copy (earlier copies kept).
import { supabase } from "@/pages/admin/lib/supabase";
import { buildInductionPdf, inductionForm, toBase64, witnessLabel, type InductionSession } from "@/lib/induction";

export type MemberState = "attended" | "scanned" | "signed" | "not_present" | "did_not_join" | "expected";
export interface SessionCounts { expectedCount: number; attended: number; didNotJoin: number }
export type MoveSession = InductionSession & SessionCounts & { backdated?: boolean; state?: MemberState };
export interface MoveOptions {
  applicationId: string; name: string | null; reference: string | null; status: string; today: string;
  inducted: boolean; inductedOn: string | null; signed: boolean; signedOn: string | null; signedSession: string | null; inductedSession: string | null;
  floors: { submitted: string | null; offerSigned: string | null; coeIssued: string | null };
  /** the sessions the student is in, newest first */
  sessions: MoveSession[];
  day: string | null;
  /** every session on the chosen date */
  onDay: MoveSession[];
}

async function rpc<T>(name: string, args: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.rpc(name, args);
  if (error) throw Object.assign(new Error(error.message), { code: error.code });
  return data as T;
}

export const inductionMoveOptions = (applicationId: string, day: string | null) => rpc<MoveOptions>("induction_move_options", { p_application: applicationId, p_day: day });
export const deleteInductionSession = (sessionId: string) => rpc<{ deleted: string }>("induction_session_delete", { p_session: sessionId });

/**
 * rule-policy: technical induction-move 2026-12-21 owner (INDUCTION-MOVE): the warnings the screen shows before saving; the database checks again.
 * The dates the induction should not be before (submitted, offer signed, CoE / VoE issued) that the new date is earlier than.
 */
export function earlyWarnings(floors: MoveOptions["floors"], day: string): { what: string; date: string }[] {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return [];
  return ([["the application was submitted", floors.submitted], ["the offer letter was signed", floors.offerSigned], ["the CoE / VoE was issued", floors.coeIssued]] as const)
    .filter(([, d]) => d && day < d).map(([what, date]) => ({ what, date: date as string }));
}
/** Why the move cannot be saved (null when it can): a completed induction or a form signed in the session never moves ahead of today. */
export function moveBlock(o: Pick<MoveOptions, "inducted" | "signed" | "signedSession" | "today">, fromSession: string | null, day: string, startsAt: Date | null, now: Date = new Date()): string | null {
  if (!day) return null;
  if (o.inducted && (day > o.today || (startsAt && startsAt.getTime() > now.getTime())))
    return "The student has completed the induction: choose a date and time that has passed.";
  if (o.signed && fromSession && o.signedSession === fromSession && day > o.today)
    return "The student signed the induction form in this session: choose today or an earlier date.";
  return null;
}

export interface MoveInput { applicationId: string; from: string | null; to: string | null; day: string; start: string; end: string; reason: string; earlyOk: boolean; options: MoveOptions }
export async function moveInductionStudent(input: MoveInput): Promise<{ session: InductionSession; created: boolean; fromEmpty: boolean; revision: number | null }> {
  const o = input.options;
  const day = input.to ? (o.onDay.find((s) => s.id === input.to)?.day ?? input.day) : input.day;
  const indChange = o.inducted && o.inductedOn !== day;
  const signChange = o.signed && !!input.from && o.signedSession === input.from && o.signedOn !== day;
  let pdf: { name: string; content: string } | null = null;
  if (o.signed && (indChange || signChange)) {
    const form = await inductionForm(input.applicationId);
    const sub = form.submission;
    if (sub) {
      const inducted = form.inducted;
      const date = indChange ? day : inducted?.on ?? null;
      const inPerson = inducted?.witness && date ? { campus: inducted.campus, room: inducted.room, witness: witnessLabel(inducted.witness, inducted.witnessRole), date } : null;
      const bytes = await buildInductionPdf({ form, signedOn: signChange ? day : sub.signedOn, signature: sub.signature, oshc: form.oshc,
        media: { publications: sub.media.publicationsSigned, events: sub.media.eventsSigned },
        office: { smsBy: sub.office.smsBy, smsOn: sub.office.smsOn, prismsBy: sub.office.prismsBy, prismsOn: sub.office.prismsOn, inPerson } });
      pdf = { name: "induction.pdf", content: toBase64(bytes) };
    }
  }
  return rpc("induction_student_move", {
    p_application: input.applicationId, p_from: input.from, p_to: input.to, p_day: input.to ? null : input.day,
    p_start: input.to ? null : input.start, p_end: input.to ? null : input.end, p_reason: input.reason, p_early_ok: input.earlyOk, p_pdf: pdf,
  });
}
