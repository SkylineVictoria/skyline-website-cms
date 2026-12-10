import { supabase } from "@/pages/admin/lib/supabase";

// WIZARD-ONLY (owner 2026-12-01: "if setup is not finished we must bring the user to the wizard only, nothing else"): the LMS working
// screens list only courses whose setup is finished (course_setup_list: setup wizard done and its intakes made); a course still being set
// up is shown only as a way into its setup wizard.

/** The courses split by their setup: finished ones work everywhere, the others only open the setup wizard. */
export async function splitBySetup<T extends { id: string }>(list: T[]): Promise<{ finished: T[]; unfinished: T[] }> {
  const { data, error } = await supabase.rpc("course_setup_list");
  // Unreadable: nothing is hidden (the server still refuses intakes for an unfinished course).
  if (error || !Array.isArray(data)) return { finished: list, unfinished: [] };
  const done = new Set((data as { course_id: string; finished: boolean }[]).filter((x) => x.finished).map((x) => x.course_id));
  return { finished: list.filter((c) => done.has(c.id)), unfinished: list.filter((c) => !done.has(c.id)) };
}
