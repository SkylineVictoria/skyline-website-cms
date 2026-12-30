// STAFF-USERS (owner 2026-12-24): one list of people for Users & Permissions and Employees. The database matches a staff record and an admin-site user
// (same login, else same email), counts them once and decides every change; this file holds the calls and the words the screens use.
// rule-policy: technical staff-users 2026-12-24 owner (STAFF-USERS): screen types, labels and filters; the rules are in the database and fixedRules.ts.
import { rtoZone } from "./brandText";
import type { Leaving } from "@/lib/leaving";
import { supabase } from "@/pages/admin/lib/supabase";

export type LoginState = "active" | "invited" | "none";
export type SystemAccess = "Admin" | "Editor" | "none";
export interface Person {
  key: string; staffId: string | null; staffNumber: string | null; staffStatus: "active" | "inactive" | null; staffRole: string | null; staffLinked: boolean; staffStage: string | null;
  cmsId: string | null; cmsRole: "Admin" | "Editor" | null; cmsStatus: string | null; rtoManager: boolean; name: string; email: string; active: boolean; matchedBy: "login" | "email" | null;
  /** A last working day is set (HR-JOB-FORM-TIDY). */ leaving?: Leaving | null;
  jobTitle: string | null; photo: string | null; finance: string[]; login: LoginState; lastSignInAt: string | null; mfa: boolean; me: boolean;
}
export interface PeopleCounts { people: number; staff: number; admins: number; both: number; noLogin: number; inactive: number; duplicates: number }
export interface Duplicate { a: string; b: string; why: string[] }
export interface People { counts: PeopleCounts; people: Person[]; duplicates: Duplicate[] }
export interface AccessChange { at: string; before: string | null; after: string | null; reason: string; by: string }

async function rpc<T>(name: string, args: Record<string, unknown> | undefined, fallback: string): Promise<T> {
  const { data, error } = await supabase.rpc(name, args);
  if (error) throw new Error(error.message || fallback);
  return data as T;
}
export const peopleList = () => rpc<People>("people_list", undefined, "The list could not be loaded.");
export const peopleCounts = () => rpc<PeopleCounts>("people_counts", undefined, "The count could not be loaded.");
export const setAccess = (key: string, access: SystemAccess, reason: string) => rpc<People>("people_access_set", { p_key: key, p_access: access, p_reason: reason }, "The access could not be changed.");
export const accessHistory = (key: string) => rpc<AccessChange[]>("people_access_history", { p_key: key }, "The log could not be loaded.");
export const addStaffRecord = (cmsId: string, first: string, last: string, jobType: string) => rpc<People>("people_staff_add", { p_cms: cmsId, p_first: first, p_last: last, p_job_type: jobType }, "The staff record could not be added.");
export const joinStaffRecord = (staffId: string) => rpc<People>("people_staff_link", { p_staff: staffId }, "The staff record could not be joined.");
export const notDuplicate = (a: string, b: string) => rpc<null>("people_not_duplicate", { p_a: a, p_b: b }, "Your answer could not be saved.");

/** Admin or Editor access that works now; null for staff only. */
export const accessOf = (p: Person): "Admin" | "Editor" | null => (p.cmsStatus === "Active" ? p.cmsRole : null);
const FINANCE: Record<string, string> = { "finance.ceo": "CEO", "finance.accountant": "Accountant" };
/** The words of the System access column, the main one first. */
export function accessLabels(p: Person): string[] {
  const access = accessOf(p);
  if (!access) return [p.staffStatus === "active" ? "Staff only" : "No access"];
  return [access, ...(p.rtoManager ? ["RTO Manager"] : []), ...p.finance.map((f) => FINANCE[f]).filter(Boolean)];
}
export const LOGIN_LABEL: Record<LoginState, string> = { active: "Active", invited: "Invited, no password yet", none: "No login" };
export type PeopleFilter = "all" | "admins" | "staff" | "nologin" | "inactive";
export const PEOPLE_FILTERS: { id: PeopleFilter; label: string; count: (c: PeopleCounts) => number }[] = [
  { id: "all", label: "All", count: (c) => c.people }, { id: "admins", label: "Admins", count: (c) => c.admins }, { id: "staff", label: "Staff", count: (c) => c.staff },
  { id: "nologin", label: "No login", count: (c) => c.noLogin }, { id: "inactive", label: "Inactive", count: (c) => c.inactive },
];
/** The same rules as people_counts, so every filter shows as many rows as its number. Admins holds Admins and Editors. */
export function filterPeople(people: Person[], filter: PeopleFilter, search = ""): Person[] {
  const q = search.trim().toLowerCase();
  return people.filter((p) => (filter === "inactive" ? !p.active : p.active && (filter === "all" || (filter === "admins" && !!accessOf(p)) || (filter === "staff" && p.staffStatus === "active") || (filter === "nologin" && p.login === "none")))
    && (!q || `${p.name} ${p.email} ${p.staffNumber ?? ""}`.toLowerCase().includes(q)));
}
export const roleLabel = (p: Person): string => p.staffStatus ? (p.jobTitle || (p.staffRole ? p.staffRole.charAt(0).toUpperCase() + p.staffRole.slice(1).replace(/_/g, " ") : "Staff")) : "Not a staff member";
export const initials = (name: string): string => name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join("").toUpperCase();
export const lastSignIn = (iso: string | null): string => iso ? new Date(iso).toLocaleString("en-AU", { timeZone: rtoZone(), day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit" }) : "Never";
