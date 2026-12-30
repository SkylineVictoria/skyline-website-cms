// board-photo (STUDENT-BOARD, owner 2026-12-23): "upload" puts a photo on an ad (the person's own login decides if they may; the type and
// size are checked from the file itself and its hidden details, such as location, are taken out); "sweep" (service role only: the daily
// clean-up) deletes the photo files whose ad is gone. Photos are kept in the private bucket board-photos. verify_jwt stays on.
import { forTenant } from "../_shared/tenant.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.57.4";
import { isServiceCaller } from "../_shared/service-role.ts";
import { cleanPhoto, PHOTO_MAX_BYTES, PHOTO_TYPES } from "../_shared/board/photo.ts";

const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info, x-tenant-domain", "Access-Control-Allow-Methods": "POST, OPTIONS" };
const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { ...cors, "Content-Type": "application/json", "Cache-Control": "no-store" } });

// deno-lint-ignore no-explicit-any
async function sweep(admin: any, limit: number): Promise<number> {
  const taken = await admin.rpc("board_file_queue_take", { p_limit: limit });
  const paths = (taken.data ?? []) as string[];
  if (!paths.length) return 0;
  const removed = await admin.storage.from("board-photos").remove(paths);
  if (removed.error) throw new Error("remove_failed");
  await admin.rpc("board_file_queue_done", { p_paths: paths });
  return paths.length;
}

Deno.serve(forTenant(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "Method not allowed." }, 405);
  const url = Deno.env.get("SUPABASE_URL") ?? "", service = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "", auth = req.headers.get("Authorization") ?? "";
  const admin = createClient(url, service, { auth: { persistSession: false, autoRefreshToken: false } });
  try {
    const type = req.headers.get("content-type") ?? "";
    if (type.startsWith("application/json")) {
      let b: Record<string, unknown> = {};
      try { b = JSON.parse((await req.text()).slice(0, 2000)); } catch { return json({ error: "Invalid request." }, 400); }
      if (b.action !== "sweep") return json({ error: "Unknown action." }, 400);
      if (!isServiceCaller(auth, service, url)) return json({ error: "Worker access only." }, 403);
      let done = 0;
      for (let round = 0; round < 10; round++) { const n = await sweep(admin, 200); done += n; if (n < 200) break; }
      return json({ ok: true, deleted: done });
    }
    if (!type.startsWith("multipart/form-data")) return json({ error: "Invalid request." }, 400);
    // rule-policy: security student-board 2026-12-23 owner (STUDENT-BOARD): a request larger than one photo is refused before it is read; no configurable value.
    if (Number(req.headers.get("content-length") ?? "0") > PHOTO_MAX_BYTES + 100_000) return json({ error: "The photo is too big. Use one under 5 MB." }, 413);
    const form = await req.formData();
    const adId = String(form.get("adId") ?? "");
    const file = form.get("file");
    if (!/^[0-9a-f-]{36}$/.test(adId) || !(file instanceof File)) return json({ error: "Add a photo." }, 400);
    const site = req.headers.get("x-tenant-domain");
    const caller = createClient(url, Deno.env.get("SUPABASE_ANON_KEY") ?? "", { global: { headers: { Authorization: auth, ...(site ? { "x-tenant-domain": site } : {}) } }, auth: { persistSession: false, autoRefreshToken: false } });
    // the person's own login: may they put a photo on this ad? (the switch, their role and the ad are checked in the database)
    const check = await caller.rpc("board_ad_photo_check", { p_ad: adId });
    if (check.error) return json({ error: check.error.message }, 403);
    const folder = (check.data as { folder: string }).folder;
    const cleaned = cleanPhoto(new Uint8Array(await file.arrayBuffer()));
    if (!cleaned.ok) return json({ error: cleaned.error }, 400);
    const path = `${folder}/${crypto.randomUUID()}.${cleaned.kind}`;
    const up = await admin.storage.from("board-photos").upload(path, cleaned.bytes, { contentType: PHOTO_TYPES[cleaned.kind], upsert: false });
    if (up.error) return json({ error: "The photo could not be saved. Please try again." }, 500);
    const set = await caller.rpc("board_ad_photo_set", { p_ad: adId, p_path: path });
    if (set.error) { await admin.storage.from("board-photos").remove([path]); return json({ error: set.error.message }, 400); }
    // files of deleted ads are also taken out a few at a time here, besides the daily sweep
    try { await sweep(admin, 20); } catch { /* the daily sweep tries again */ }
    return json({ ok: true, photo: path });
  } catch {
    return json({ error: "That did not work. Please try again." }, 500);
  }
}));
