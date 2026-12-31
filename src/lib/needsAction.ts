// NEEDS-ACTION-COUNT (owner 2026-12-21: "the Overview badge shows 1 while the card shows 0; badge and cards use the same count source"):
// the Overview cards ("Needs action today") and the Overview menu badge read the same data through this one loader, and the badge is the
// same total as "n things waiting". One load at a time is shared by everyone asking; a write anywhere loads it again.
// rule-policy: technical needs-action-count 2026-12-21 owner (NEEDS-ACTION-COUNT): one count source for the Overview cards and its menu badge; no configurable value.
import { useEffect, useState } from "react";
import { supabase } from "@/pages/admin/lib/supabase";
import { useDataVersion } from "@/lib/liveData";
import { institutionToday } from "@/lib/timeZone";
import { addMonths, scopeDay, scopeState } from "@/pages/admin/lib/courseScope";

export type NeedsItem = { id: string; title: string; detail: string; at?: string | null; to: string; profileTo?: string | null };
export type NeedsArea = { count: number; items: NeedsItem[]; isCeo?: boolean };
export type NeedsToday = Record<string, NeedsArea>;
type ScopeRow = { id: string; code: string; name: string; tga_scope_end_date: string | null; tga_on_scope: boolean | null };

/** The cards counted in "n things waiting" and in the Overview badge (Classes today is information, not an action). */
export const NEEDS_COUNTED = ["planChangesCeo", "scopeEnding", "hoursToFix", "references", "applications", "documents", "unsignedOffers", "unpaidDeposits",
  "lowAttendance", "marking", "tickets", "qualificationTasks", "outOfStep", "certificatesReady", "batchesWithoutClasses", "scheduledJobs"] as const;
export const needsTotal = (data: NeedsToday | null | undefined) => (data ? NEEDS_COUNTED.reduce((n, k) => n + (data[k]?.count ?? 0), 0) : 0);

// SCOPE-END: six months from today (institution time zone); the courses ending by then, ended ones first
const scopeArea = (rows: ScopeRow[]): NeedsArea => {
  const items = rows.map((c) => { const ended = scopeState({ endDate: c.tga_scope_end_date, onScope: c.tga_on_scope }) === "ended";
    return { id: c.id, title: `${c.code} · ${c.name}`, detail: ended ? "Scope ended: hidden from the website and the enrolment form" : `On scope until ${scopeDay(c.tga_scope_end_date)}`,
      at: null, to: `/admin/lms/courses?course=${encodeURIComponent(c.id)}`, ended }; }).sort((a, b) => Number(b.ended) - Number(a.ended));
  return { count: items.length, items: items.map(({ ended: _e, ...i }) => { void _e; return i; }) };
};

/** Everything the Overview cards show (null: this login cannot read it, e.g. a website editor). */
async function loadNeedsAction(): Promise<NeedsToday | null> {
  const [today, extra, tasks, outOfStep, ceo, hours, scope] = await Promise.all([supabase.rpc("admin_today"), supabase.rpc("lms_batches_without_classes"),
    supabase.rpc("qualification_tasks_open"), supabase.rpc("qualification_consistency"), supabase.rpc("payment_plan_changes_ceo"), supabase.rpc("course_units_hours_to_fix"),
    supabase.from("cms_courses").select("id,code,name,tga_scope_end_date,tga_on_scope").or(`tga_on_scope.eq.false,tga_scope_end_date.lte.${addMonths(institutionToday(), 6)}`)]);
  if (today.error) return null;
  return { ...(today.data as NeedsToday), ...(extra.error || !extra.data ? {} : { batchesWithoutClasses: extra.data as NeedsArea }),
    ...(tasks.error || !tasks.data ? {} : { qualificationTasks: tasks.data as NeedsArea }),
    ...(outOfStep.error || !outOfStep.data ? {} : { outOfStep: outOfStep.data as NeedsArea }),
    ...(ceo.error || !ceo.data || !(ceo.data as NeedsArea).isCeo ? {} : { planChangesCeo: ceo.data as NeedsArea }),
    ...(hours.error || !hours.data ? {} : { hoursToFix: hours.data as NeedsArea }),
    ...(scope.error || !scope.data ? {} : { scopeEnding: scopeArea(scope.data as ScopeRow[]) }) };
}

let latest: NeedsToday | null | undefined;
let loading: Promise<NeedsToday | null> | null = null;
let loadedAt = 0;
const listeners = new Set<() => void>();

/** Load again (one load shared by every caller; a load finished in the last second is reused). */
export function refreshNeedsAction(): Promise<NeedsToday | null> {
  if (loading) return loading;
  if (latest !== undefined && Date.now() - loadedAt < 1000) return Promise.resolve(latest);
  loading = loadNeedsAction().catch(() => null).then((d) => { latest = d; loadedAt = Date.now(); loading = null; listeners.forEach((l) => l()); return d; });
  return loading;
}

/** Who may read the Overview data: an Admin, or an Editor who is RTO Manager (asked once per login). Anyone else is not asked for it at all, so
 *  their screens make no refused requests. undefined while asking. */
export function useSeesNeeds(user: { id: string; role: string; mustChangePassword?: boolean } | null | undefined): boolean | undefined {
  const who = user && !user.mustChangePassword ? user.id : null, admin = user?.role === "Admin";
  const [manager, setManager] = useState<{ who: string; yes: boolean } | null>(null);
  useEffect(() => {
    if (!who || admin) return;
    let live = true;
    void supabase.rpc("lms_me").then(({ data }) => { if (live) setManager({ who, yes: Boolean((data as { rtoManager?: boolean } | null)?.rtoManager) }); });
    return () => { live = false; };
  }, [who, admin]);
  return !who ? false : admin ? true : manager?.who === who ? manager.yes : undefined;
}

/** The Overview data, loaded again after any write (undefined while the first load runs, null when this login cannot read it). */
export function useNeedsAction(enabled = true): NeedsToday | null | undefined {
  const [data, setData] = useState<NeedsToday | null | undefined>(latest);
  const version = useDataVersion();
  useEffect(() => { const l = () => setData(latest); listeners.add(l); return () => { listeners.delete(l); }; }, []);
  useEffect(() => { if (enabled) void refreshNeedsAction(); }, [version, enabled]);
  return enabled ? data : undefined;
}
