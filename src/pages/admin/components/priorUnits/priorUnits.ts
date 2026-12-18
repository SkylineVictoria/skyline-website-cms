// PRIOR-UNITS (owner 2026-12-18): helpers for the prior units step (types, the summary line, opening a proof file).
// rule-policy: technical prior-units 2026-12-18 owner (PRIOR-UNITS): wording and file opening only; the database checks every rule; no configurable value.
import { supabase } from "@/pages/admin/lib/supabase";

export type PriorSuggest = { from: string; outcome: "60" | "51"; start: string | null; end: string | null; proof: string | null };
export type PriorUnit = { unitId: string; code: string; name: string | null; prereq: boolean; done: boolean; doneText: string | null; status: string;
  proof: string | null; suggest: PriorSuggest | null };
export type PriorOptions = { units: PriorUnit[]; total: number; done: number; prereqTotal: number; prereqDone: number };
export type PriorCounts = Pick<PriorOptions, "total" | "done" | "prereqTotal" | "prereqDone">;

/** Proof files: a transcript, statement of attainment or RPL assessment (PDF or image). */
export const PROOF_ACCEPT = ".pdf,.png,.jpg,.jpeg,.webp";

/** "5 units already finished · 31 to do · PreReq: 0 of 3 to do → no PreReq batch needed" */
export function priorSummary(c: PriorCounts): string {
  const toDo = Math.max(0, c.total - c.done);
  const preToDo = Math.max(0, c.prereqTotal - c.prereqDone);
  const head = `${c.done} unit${c.done === 1 ? "" : "s"} already finished · ${toDo} to do`;
  if (!c.prereqTotal) return `${head} · this course has no PreReq units`;
  if (!preToDo) return `${head} · PreReq: 0 of ${c.prereqTotal} to do → no PreReq batch needed`;
  if (c.prereqDone) return `${head} · ${preToDo} of ${c.prereqTotal} PreReq to do: only ${preToDo === 1 ? "that unit is" : "those units are"} placed in PreReq`;
  return `${head} · PreReq: ${preToDo} of ${c.prereqTotal} to do`;
}

/** Opens a proof file (private bucket) in a new tab through a short signed link. */
export async function openProof(path: string): Promise<string | null> {
  const { data, error } = await supabase.storage.from("unit-content").createSignedUrl(path, 60);
  if (error || !data?.signedUrl) return `The proof could not be opened: ${error?.message ?? "no link"}`;
  window.open(data.signedUrl, "_blank", "noopener");
  return null;
}

export const proofName = (path: string) => (path.split("/").at(-1) ?? path).replace(/^[0-9a-f-]{36}-/, "");
