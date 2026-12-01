// VIC-TERMS-SERVER (owner, 2026-12-01: "Victorian school holidays: Failed to fetch"): the school terms are read straight from data.vic.gov.au;
// when the browser cannot reach it, the database fetches the same address (vic_terms_request, pg_net) and the answer is read when it arrives.
import { supabase } from "@/pages/admin/lib/supabase";

const wait = (ms: number) => new Promise((resolve) => window.setTimeout(resolve, ms));

/** A fetch for fetchVicTerms: the browser first, the server when the browser's request cannot get through. */
export const vicFetch: typeof fetch = async (input, init) => {
  try {
    return await fetch(input, init);
  } catch (direct) {
    const { data: id, error } = await supabase.rpc("vic_terms_request");
    if (error || id == null) throw direct;
    for (let i = 0; i < 30; i++) {
      await wait(800);
      const { data } = await supabase.rpc("vic_terms_response", { p_id: id });
      const r = data as { status: number | null; error: string | null; timedOut: boolean | null; body: string | null } | null;
      if (!r) continue;
      if (r.error || r.timedOut || !r.body) throw new Error("The Victorian school calendar could not be read, from the browser or the server. Try again later, or add the term breaks by hand.");
      return new Response(r.body, { status: r.status ?? 200, headers: { "content-type": "application/json" } });
    }
    throw new Error("The Victorian school calendar did not answer in time. Try again later, or add the term breaks by hand.");
  }
};
