// HR-JOB-FORM-TIDY (owner 2026-12-30): what a Job form can choose from: the departments of HR settings with their division and its work location, the job titles in use, and every active employee as a manager.
// rule-policy: technical hr-job-form-tidy 2026-12-30 owner (HR-JOB-FORM-TIDY): screen types and calls; the database decides who may add a department and which one is the same (fixedRules.ts); no configurable value.
import { useCallback, useEffect, useState } from "react";
import { useDataChanged } from "@/lib/liveData";
import { showName } from "@/lib/personName";
import { adminListStaff } from "@/lib/staffApi";
import { supabase } from "@/pages/admin/lib/supabase";

export interface DepartmentChoice { id: string; name: string; divisionId: string; division: string; active: boolean; /** The work location of the division, filled in when the department is chosen. */ locationId: string | null }
export interface JobChoices { departments: DepartmentChoice[]; divisions: { id: string; name: string }[]; titles: string[] }

async function rpc<T>(name: string, args?: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.rpc(name, args);
  if (error) throw new Error(error.message || "That could not be done.");
  return data as T;
}
export const jobChoices = () => rpc<JobChoices>("hr_admin_job_choices");
/** Adds it to HR settings, or answers with the one that is there under the same name. */
export const addDepartment = (name: string, divisionId?: string) => rpc<{ id: string; name: string; choices: JobChoices }>("hr_admin_department_add", { p_name: name, p_division: divisionId ?? null });

/** Capitals and double spaces do not make another name. */
export const nameKey = (v: string) => v.trim().replace(/\s+/g, " ").toLowerCase();

export function useJobChoices(): { choices: JobChoices | null; setChoices: (c: JobChoices) => void; error: string } {
  const [choices, setChoices] = useState<JobChoices | null>(null), [error, setError] = useState("");
  const load = useCallback(async () => { try { setChoices(await jobChoices()); setError(""); } catch (e) { setError(e instanceof Error ? e.message : "The list could not be loaded."); } }, []);
  useEffect(() => { void load(); }, [load]);
  useDataChanged(load); // LIVE-DATA: reload when data changes
  return { choices, setChoices, error };
}

export interface ManagerChoice { id: string; name: string; email: string; /** Somebody else has the same name. */ twin: boolean }
/** Every active employee, however many there are, without the person themselves. */
export async function managerChoices(without: string): Promise<ManagerChoice[]> {
  const page = 200, first = await adminListStaff(["active"], "", page), rows = [...first.rows];
  while (rows.length < first.total) { const next = await adminListStaff(["active"], "", page, rows.length); if (!next.rows.length) break; rows.push(...next.rows); }
  const people = [...new Map(rows.map((r) => [r.id, r])).values()].filter((r) => r.id !== without).map((r) => ({ id: r.id, name: showName(r.name) || r.email, email: r.email })), seen = new Map<string, number>();
  for (const p of people) seen.set(nameKey(p.name), (seen.get(nameKey(p.name)) ?? 0) + 1);
  return people.map((p) => ({ ...p, twin: (seen.get(nameKey(p.name)) ?? 0) > 1 })).sort((a, b) => a.name.localeCompare(b.name, "en-AU", { sensitivity: "base" }) || a.email.localeCompare(b.email));
}
