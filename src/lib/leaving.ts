// HR-JOB-FORM-TIDY (owner 2026-12-30): the last working day of somebody who leaves, as the lists and pages get it (hr.leaving_json).
import { fmtDate } from "@/lib/hrTime";

export interface Leaving { lastDay: string; removeAccess: boolean | null; note: string; /** Why they could not be made inactive after the last day. */ problem: string; /** They are inactive. */ done: boolean }
export const shortDay = (iso: string) => fmtDate(iso, { day: "numeric", month: "short", year: "numeric" });
export const leavingText = (l: Leaving) => (l.done ? `Last day ${shortDay(l.lastDay)}` : `Leaving ${shortDay(l.lastDay)}`);
