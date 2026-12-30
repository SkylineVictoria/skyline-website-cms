import { forTenant } from "../_shared/tenant.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { backendConfiguration } from "../_shared/config.ts";
import { deleteDrafts, DeleteStepError, MAX_BULK_DELETE, type DeletePort } from "../_shared/draft-delete.ts";
import { loadRules, ruleNumber } from "../_shared/business-rules.ts";
import { isServiceCaller } from "../_shared/service-role.ts";

const url = Deno.env.get("SUPABASE_URL") ?? "";
const anonKey = Deno.env.get("SUPABASE_ANON_KEY") ?? Deno.env.get("SUPABASE_PUBLISHABLE_KEY") ?? "";
const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
const headers = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-tenant-domain", "Content-Type": "application/json" };
const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers });

// Rules (draft only, caller can edit, no student submission) are enforced by the database functions under the caller's own token.
// This function only adds what the browser cannot do: removing private storage objects with the service role, in the right order.
Deno.serve(forTenant(async (request) => {
  if (request.method === "OPTIONS") return new Response("ok", { headers });
  const configuration = backendConfiguration(url, serviceKey, anonKey);
  if (configuration) return reply(configuration, 503);
  if (request.method !== "POST") return reply({ ok: false, error: "Method not allowed." }, 405);
  const token = (request.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
  if (!token) return reply({ ok: false, error: "Authentication required." }, 401);
  const body = await request.json().catch(() => ({}));
  // STUDENT-DELETE-FILES-NOW (owner 2026-12-25: "cant u delete those files when file is deleted"; "no jobs"): started by the database the
  // moment files are queued (storage_cleanup_queue_kick), never by a browser. Removes every queued file, a whole folder for a path
  // ending in "/", except a file a live application document still uses; marks the rows done. What fails stays queued for the next start.
  if (body.action === "cleanup_queue") {
    // rule-policy: technical student-delete-files-now 2026-12-25 owner (STUDENT-DELETE-FILES-NOW): only the database start may clear the queue; no configurable value.
    if (!isServiceCaller(request.headers.get("Authorization"), serviceKey, url)) return reply({ ok: false, error: "Not allowed." }, 403);
    return reply(await cleanupQueue(createClient(url, serviceKey, { auth: { persistSession: false } })));
  }
  const caller = createClient(url, anonKey, { global: { headers: { Authorization: `Bearer ${token}`, ...(request.headers.has("x-tenant-domain") ? { "x-tenant-domain": request.headers.get("x-tenant-domain")! } : {}) } }, auth: { persistSession: false } });
  const { data: user } = await caller.auth.getUser(token);
  if (!user?.user) return reply({ ok: false, error: "Authentication required." }, 401);
  const admin = createClient(url, serviceKey, { auth: { persistSession: false } });

  // STUDENT-DELETE-FILES (2026-11-26): after admin_student_delete_all, remove the deleted student's application files: the
  // storage_cleanup_queue rows that call queued, plus anything left in each deleted application's folder. Admins only; only
  // applications that no longer exist; nothing else in the queue is touched.
  if (body.action === "student_files") {
    const { error: notAdmin } = await caller.rpc("admin_business_require");
    if (notAdmin) return reply({ ok: false, error: "Administrator access required." }, 403);
    const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    const appIds: string[] = Array.isArray(body.applicationIds) ? body.applicationIds.filter((v: unknown) => typeof v === "string" && uuid.test(v)).slice(0, 200) : [];
    const queueIds: number[] = Array.isArray(body.cleanupIds) ? body.cleanupIds.filter((v: unknown) => Number.isSafeInteger(v)).slice(0, 2000) : [];
    if (appIds.length) {
      const { data: alive, error } = await admin.from("enrollment_applications").select("id").in("id", appIds);
      if (error) return reply({ ok: false, error: "Files could not be checked." }, 500);
      if (alive?.length) return reply({ ok: false, error: "These applications still exist; their files are kept." }, 409);
    }
    const byBucket = new Map<string, Set<string>>();
    const add = (bucket: string, path: string) => { if (!byBucket.has(bucket)) byBucket.set(bucket, new Set()); byBucket.get(bucket)!.add(path); };
    if (queueIds.length) {
      const { data: rows, error } = await admin.from("storage_cleanup_queue").select("id,bucket_name,storage_path").in("id", queueIds).is("done_at", null);
      if (error) return reply({ ok: false, error: "Files could not be read." }, 500);
      for (const row of rows ?? []) add(row.bucket_name, row.storage_path);
    }
    for (const id of appIds) {
      const { data: objects } = await admin.storage.from("enrollment-documents").list(id, { limit: 1000 });
      for (const object of objects ?? []) if (object.name && object.id) add("enrollment-documents", `${id}/${object.name}`);
    }
    let removed = 0; const failed: string[] = [];
    for (const [bucket, paths] of byBucket) {
      const list = [...paths];
      for (let i = 0; i < list.length; i += 100) {
        const chunk = list.slice(i, i + 100);
        const { data, error } = await admin.storage.from(bucket).remove(chunk);
        if (error) failed.push(...chunk); else removed += data?.length ?? 0;
      }
    }
    if (queueIds.length && !failed.length) await admin.from("storage_cleanup_queue").update({ done_at: new Date().toISOString() }).in("id", queueIds);
    if (failed.length) console.error(JSON.stringify({ event: "student_files_remove_failed", count: failed.length }));
    return reply({ ok: failed.length === 0, removed, failed: failed.length });
  }

  // A rule message from the database (errcode 55000) is safe to show; anything else becomes a generic message.
  const step = (error: { code?: string; message?: string }) => new DeleteStepError(error.code === "55000" || error.code === "PT409" ? String(error.message) : "This draft can't be deleted.");
  const port: DeletePort = {
    prepare: async (id) => {
      const { data, error } = await caller.rpc("portal_delete_draft_prepare", { p_application: id });
      if (error || !data) throw step(error ?? {});
      return data;
    },
    removeObjects: async (bucket, paths) => {
      // An object that is already gone is the intended outcome of a retry.
      const failedWith = (error: { message: string } | null) => Boolean(error) && !/not found|does not exist|unknown key/i.test(error!.message);
      if (!failedWith((await admin.storage.from(bucket).remove(paths)).error)) return { ok: true };
      // The batch failed: remove one by one so the answer can say which files are left.
      const failed: string[] = [];
      for (const path of paths) if (failedWith((await admin.storage.from(bucket).remove([path])).error)) failed.push(path);
      return failed.length ? { ok: false, failed } : { ok: true };
    },
    finalize: async (id, expected) => {
      const { data, error } = await caller.rpc("portal_delete_draft_application", { p_application: id, p_expected_documents: expected });
      if (error || !data) throw step(error ?? {});
      return data;
    },
  };
  const outcomes = await deleteDrafts(port, body.applicationIds, ruleNumber(await loadRules(admin, ["admissions.draft_bulk_delete_max"]), "admissions.draft_bulk_delete_max", MAX_BULK_DELETE));
  if (!Array.isArray(outcomes)) return reply({ ok: false, error: outcomes.error }, 400);
  for (const outcome of outcomes) if (!outcome.ok) console.error(JSON.stringify({ event: "draft_delete_failed" }));
  return reply({ ok: true, results: outcomes });
}));

// deno-lint-ignore no-explicit-any -- the untyped service client, as passed around elsewhere
type Admin = any;
/** STUDENT-DELETE-FILES-NOW: the files under a folder (and its sub-folders), as full paths. */
async function folderFiles(admin: Admin, bucket: string, folder: string, depth = 0): Promise<string[]> {
  const out: string[] = [];
  for (let offset = 0; depth < 4; offset += 1000) {
    // rule-policy: technical student-delete-files-now 2026-12-25 owner (STUDENT-DELETE-FILES-NOW): every file of a queued folder, 1000 at a time; no configurable value.
    const { data, error } = await admin.storage.from(bucket).list(folder.replace(/\/$/, ""), { limit: 1000, offset });
    if (error) throw error;
    for (const item of data ?? []) {
      const path = `${folder}${item.name}`;
      if (item.id) out.push(path); else out.push(...await folderFiles(admin, bucket, `${path}/`, depth + 1));
    }
    if ((data ?? []).length < 1000) break;
  }
  return out;
}

// rule-policy: technical student-delete-files-now 2026-12-25 owner (STUDENT-DELETE-FILES-NOW): a file a live application document still uses is never removed; no configurable value.
async function cleanupQueue(admin: Admin): Promise<{ ok: boolean; removed: number; rows: number; failed: number }> {
  const { data: rows, error } = await admin.from("storage_cleanup_queue").select("id,bucket_name,storage_path").is("done_at", null).order("id").limit(500);
  if (error) return { ok: false, removed: 0, rows: 0, failed: 1 };
  let removed = 0, failed = 0;
  const done: number[] = [];
  for (const row of rows ?? []) {
    try {
      const bucket = String(row.bucket_name), path = String(row.storage_path);
      let paths = path.endsWith("/") ? await folderFiles(admin, bucket, path) : [path];
      // rule-policy: technical student-delete-files-now 2026-12-25 owner (STUDENT-DELETE-FILES-NOW): a file a live application document still uses is never removed; no configurable value.
      if (bucket === "enrollment-documents" && paths.length) {
        const { data: live, error: liveError } = await admin.from("enrollment_application_documents").select("storage_path").in("storage_path", paths.slice(0, 1000));
        if (liveError) throw liveError;
        const used = new Set((live ?? []).map((d: { storage_path: string }) => String(d.storage_path)));
        paths = paths.filter((p) => !used.has(p));
      }
      for (let i = 0; i < paths.length; i += 100) {
        const { data, error: removeError } = await admin.storage.from(bucket).remove(paths.slice(i, i + 100));
        if (removeError) throw removeError;
        removed += data?.length ?? 0;
      }
      done.push(Number(row.id));
    } catch {
      failed += 1;
    }
  }
  if (done.length) await admin.from("storage_cleanup_queue").update({ done_at: new Date().toISOString() }).in("id", done);
  if (failed) console.error(JSON.stringify({ event: "storage_cleanup_failed", count: failed }));
  return { ok: failed === 0, removed, rows: done.length, failed };
}
