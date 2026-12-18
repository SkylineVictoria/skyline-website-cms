// INHERIT-SIGNS (owner 2026-12-17: "Need to insert sign which shows its getting inherited", "do all screens, staff only").
// One sign for every date or status passed down master calendar -> batch -> student -> assessment:
// inherited (blue, names its source), changed here (violet), kept (grey: started, has a result, reported, open).
import { useEffect, useState } from "react";
import { useDataVersion } from "@/lib/liveData";
import { supabase } from "@/pages/admin/lib/supabase";

export type InheritState = "inherited" | "changed" | "kept";
export interface Sign { state: InheritState; from: string; why?: string | null }
export type Signs = Record<string, Sign>;

/** Builds a sign in place (for screens whose data already says where a value comes from). */
export const sign = (state: InheritState, from: string, why?: string | null): Sign => ({ state, from, why: why ?? null });

/** Signs from the database (inherit_signs): a batch's units (by batch unit id), an enrolment's units (by unit id) or an intake side's units ("unitId|start"). */
export function useInheritSigns(args: { batch?: string | null; enrolment?: string | null; group?: string | null }): Signs {
  const [signs, setSigns] = useState<Signs>({});
  const version = useDataVersion();
  const { batch = null, enrolment = null, group = null } = args;
  useEffect(() => {
    if (!batch && !enrolment && !group) { setSigns({}); return; }
    let live = true;
    void supabase.rpc("inherit_signs", { p_batch: batch, p_enrolment: enrolment, p_group: group }).then(({ data, error }) => {
      if (live && !error) setSigns((data ?? {}) as Signs);
    });
    return () => { live = false; };
  }, [batch, enrolment, group, version]);
  return signs;
}
