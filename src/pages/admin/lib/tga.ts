// Calls to the tga-course-import Edge Function. training.gov.au answers from Australia only, so the function always runs in
// Sydney (forceFunctionRegion in the URL; the x-region header is refused by its CORS rules). An expired sign-in token gets a
// 401 from the function: the session is refreshed and the call made once more, so an import does not fail at random.
import { supabase } from "@/pages/admin/lib/supabase";

const URL = "tga-course-import?forceFunctionRegion=ap-southeast-2";

export async function invokeTga<T>(body: Record<string, unknown>) {
  await supabase.auth.getSession(); // refreshes a token that has expired
  let out = await supabase.functions.invoke<T>(URL, { body });
  const status = (out.error as { context?: Response } | null)?.context?.status;
  if (status === 401) {
    const { error } = await supabase.auth.refreshSession();
    if (!error) out = await supabase.functions.invoke<T>(URL, { body });
  }
  return out;
}

/** COURSE-REGISTER-ONCE (owner, 2026-12-04: "grab the data once; we can't call training.gov all the time"): stores a register answer
 * (Training.gov.au or CRICOS) on the course, so the course Overview reads it from the database instead of calling the register again.
 * rule-policy: technical course-register-once 2026-12-04 owner (COURSE-REGISTER-ONCE): register data read once and stored on the course; no configurable value. */
export async function saveRegisterSnapshot(courseId: string, kind: "tga" | "cricos", data: unknown): Promise<string | null> {
  const { data: at, error } = await supabase.rpc("course_register_snapshot_save", { p_course: courseId, p_kind: kind, p_data: data });
  return error ? null : (at as string);
}
