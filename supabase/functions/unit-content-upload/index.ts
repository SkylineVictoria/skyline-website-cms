// UNIT-UPLOADS (owner, 2026-12-04): LMS › Units › a unit › Resources / Learning content uploads several files or a ZIP at once. Each
// document is checked here, on the server, before it is stored: the caller may edit learning content (unit_learning_file_limit, the same
// rule as the unit-content bucket's RLS: Admin or RTO Manager), the published LMS bulk upload size (lms.bulk_max_mib) per file and per
// ZIP, the type by content (files.ts), and ZIP safety (bombs, ../ paths, encryption). The file goes to the existing private bucket
// unit-content under the type's own content type; the unit_contents row is written with the caller's token, so RLS, the size trigger
// and the admin audit apply as for any other edit. One bad file never stops the others: every file gets its own result.
// rule-policy: technical unit-uploads 2026-12-04 owner (UNIT-UPLOADS): request shape and per-file results; sizes come from Business Rules.
import { createClient } from "npm:@supabase/supabase-js@2.57.4";
import { extractEntry, readArchive } from "../lms-bulk-worker/archive.ts";
import { CATEGORIES, type Category, contentMatches, extensionOf, MIME, safeName, skipReason, storedTitle, titleFromName } from "./files.ts";

const url = Deno.env.get("SUPABASE_URL") ?? "";
const anon = Deno.env.get("SUPABASE_ANON_KEY") ?? Deno.env.get("SUPABASE_PUBLISHABLE_KEY") ?? "";
const service = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
const headers = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-tenant-domain",
  "Access-Control-Allow-Methods": "POST, OPTIONS", "Cache-Control": "no-store" };
// rule-policy: technical unit-uploads 2026-12-04 owner (UNIT-UPLOADS): upload checks shared with AI Bulk Upload; sizes from Business Rules, no new value.
const json = (data: unknown, status = 200) => Response.json(data, { status, headers });
const MIB = 1048576;
// rule-policy: technical unit-uploads 2026-12-04 owner (UNIT-UPLOADS): upload checks shared with AI Bulk Upload; sizes from Business Rules, no new value.
const CEILING_MIB = 50; // UPLOAD-50MB (owner 2026-12-24): the same ceiling as lms-bulk-worker and the unit-content bucket's file_size_limit

type Item = { entry?: string; title?: string; description?: string; visible?: boolean; sort?: number; category?: string };
type Meta = { unitId?: string; category?: string; mode?: string; items?: Item[]; studentId?: string };
// UPLOAD-PATHS (owner, 2026-12-04: "no unchecked path left"): Add from documents sends each file in mode "file"; LMS › Results sends
// outcome evidence in mode "evidence" (checked the same way, stored under <unit>/outcome-evidence/<student>/, no unit_contents row; the
// path is returned for the result row). Once the screens use this, the bucket takes no browser upload (the UPLOAD-PATHS migration).
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
type Result = { key: string; ok: boolean; id?: string; error?: string };

Deno.serve(async (request) => {
  // rule-policy: technical unit-uploads 2026-12-04 owner (UNIT-UPLOADS): upload checks shared with AI Bulk Upload; sizes from Business Rules, no new value.
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers });
  // rule-policy: technical unit-uploads 2026-12-04 owner (UNIT-UPLOADS): upload checks shared with AI Bulk Upload; sizes from Business Rules, no new value.
  if (request.method !== "POST") return json({ message: "Method not allowed." }, 405);
  const token = request.headers.get("Authorization");
  if (!token?.startsWith("Bearer ")) return json({ message: "Sign in to upload unit files." }, 401);
  if (!url || !anon || !service) return json({ message: "Uploads are unavailable." }, 503);
  const tenant = request.headers.get("x-tenant-domain");
  const caller = createClient(url, anon, { global: { headers: { Authorization: token, ...(tenant ? { "x-tenant-domain": tenant } : {}) } }, auth: { persistSession: false } });
  const admin = createClient(url, service, { auth: { persistSession: false, autoRefreshToken: false } });

  let form: FormData;
  try { form = await request.formData(); } catch { return json({ message: "Send the files as a form upload." }, 400); }
  let meta: Meta;
  try { meta = JSON.parse(String(form.get("meta") ?? "{}")) as Meta; } catch { return json({ message: "The upload details are not valid." }, 400); }
  const file = form.get("file");
  const unitId = typeof meta.unitId === "string" ? meta.unitId : "";
  const category = (CATEGORIES as readonly string[]).includes(meta.category ?? "") ? meta.category as Category : null;
  const items = Array.isArray(meta.items) ? meta.items : [];
  const studentId = typeof meta.studentId === "string" && UUID.test(meta.studentId) ? meta.studentId : "";
  if (!unitId || !/^[A-Za-z0-9._-]+$/.test(unitId) || !(file instanceof File) || !["file", "zip", "evidence"].includes(meta.mode ?? "")) {
    return json({ message: "Choose a unit, a category and at least one file." }, 400);
  }
  if (meta.mode === "evidence" ? !studentId : !category || !items.length) {
    return json({ message: meta.mode === "evidence" ? "Choose the student the evidence is for." : "Choose a unit, a category and at least one file." }, 400);
  }

  // Permission and the unit's own limit (raises 42501 unless the caller may edit this unit's learning content).
  const limits = new Map<string, number>();
  const limitFor = async (extension: string) => {
    if (limits.has(extension)) return limits.get(extension)!;
    // rule-policy: technical unit-uploads 2026-12-04 owner (UNIT-UPLOADS): upload checks shared with AI Bulk Upload; sizes from Business Rules, no new value.
    const { data, error } = await caller.rpc("unit_learning_file_limit", { p_unit_id: unitId, p_extension: extension || null });
    // rule-policy: technical unit-uploads 2026-12-04 owner (UNIT-UPLOADS): upload checks shared with AI Bulk Upload; sizes from Business Rules, no new value.
    if (error) throw Object.assign(new Error(error.code === "42501" ? "Only an Admin or RTO Manager can upload unit files." : "The unit's file limit could not be checked."), { status: error.code === "42501" ? 403 : 500 });
    limits.set(extension, Number(data));
    return Number(data);
  };
  let policy: Record<string, unknown>;
  try {
    await limitFor(extensionOf(file.name));
    const unit = await admin.from("cms_course_units").select("tenant_id").eq("id", unitId).maybeSingle();
    if (unit.error || !unit.data) return json({ message: "This unit is not available." }, 404);
    // rule-policy: technical unit-uploads 2026-12-04 owner (UNIT-UPLOADS): upload checks shared with AI Bulk Upload; sizes from Business Rules, no new value.
    const read = await admin.rpc("lms_bulk_policy", { p_tenant: unit.data.tenant_id });
    if (read.error) return json({ message: read.error.code === "22023" ? read.error.message : "The upload settings could not be read." }, read.error.code === "22023" ? 409 : 500);
    policy = read.data as Record<string, unknown>;
  } catch (error) {
    // rule-policy: technical unit-uploads 2026-12-04 owner (UNIT-UPLOADS): upload checks shared with AI Bulk Upload; sizes from Business Rules, no new value.
    return json({ message: (error as Error).message }, (error as { status?: number }).status ?? 500);
  }
  const maxMib = Math.floor(Number(policy.max_mib));
  // rule-policy: technical unit-uploads 2026-12-04 owner (UNIT-UPLOADS): upload checks shared with AI Bulk Upload; sizes from Business Rules, no new value.
  if (!Number.isFinite(maxMib) || maxMib < 1) return json({ message: "The LMS bulk upload size setting is not valid." }, 409);
  // The AI Bulk Upload worker's limits exactly: min(50, lms.bulk_max_mib) MiB per file and per ZIP, lms.bulk_max_files entries.
  const maxBytes = Math.min(CEILING_MIB, maxMib) * MIB;
  // rule-policy: technical unit-uploads 2026-12-04 owner (UNIT-UPLOADS): upload checks shared with AI Bulk Upload; sizes from Business Rules, no new value.
  const maxFiles = Math.max(1, Math.floor(Number(policy.max_files) || 1));
  // rule-policy: technical unit-uploads 2026-12-04 owner (UNIT-UPLOADS): upload checks shared with AI Bulk Upload; sizes from Business Rules, no new value.
  if (items.length > maxFiles) return json({ message: `Upload at most ${maxFiles} files at a time.` }, 413);
  // rule-policy: technical unit-uploads 2026-12-04 owner (UNIT-UPLOADS): upload checks shared with AI Bulk Upload; sizes from Business Rules, no new value.
  const labels = { learning: String(policy.learning_label ?? ""), assessment: String(policy.assessment_label ?? ""),
    // rule-policy: technical unit-uploads 2026-12-04 owner (UNIT-UPLOADS): upload checks shared with AI Bulk Upload; sizes from Business Rules, no new value.
    self_assessment: String(policy.self_assessment_label ?? ""), assessor: String(policy.assessor_label ?? "") };

  const storage = admin.storage.from("unit-content");
  /** Checks one document (type, size, content); throws with a message for its row. */
  const check = async (bytes: Uint8Array, name: string): Promise<string> => {
    const extension = extensionOf(name);
    if (!Object.hasOwn(MIME, extension)) throw new Error(`.${extension || "?"} files are not accepted. Use PDF, Word, PowerPoint, Excel or an image.`);
    const limit = Math.min(maxBytes, await limitFor(extension));
    if (bytes.byteLength < 1) throw new Error("The file is empty.");
    // rule-policy: technical unit-uploads 2026-12-04 owner (UNIT-UPLOADS): upload checks shared with AI Bulk Upload; sizes from Business Rules, no new value.
    if (bytes.byteLength > limit) throw new Error(`The file is larger than the ${Math.floor(limit / MIB)} MiB limit.`);
    // rule-policy: technical unit-uploads 2026-12-04 owner (UNIT-UPLOADS): upload checks shared with AI Bulk Upload; sizes from Business Rules, no new value.
    if (!contentMatches(bytes, extension, maxBytes)) throw new Error(`The content is not a real .${extension} file.`);
    return extension;
  };
  /** Checks and saves one document; throws with a message for its row. */
  const save = async (bytes: Uint8Array, name: string, item: Item): Promise<string> => {
    const extension = await check(bytes, name);
    const path = `${unitId}/${crypto.randomUUID().slice(0, 8)}-${safeName(name.split("/").at(-1) ?? name)}`;
    const up = await storage.upload(path, bytes, { contentType: MIME[extension], upsert: false });
    if (up.error) throw new Error("The file could not be stored. Try again.");
    // UPLOAD-REVIEW (owner, 2026-12-04): each file may carry its own folder (the uploader's per-file choice); only Learning Materials and
    // Self-Assessment are ever shown to students (never Assessments or Assessor Resources).
    const folder: Category = (CATEGORIES as readonly string[]).includes(item.category ?? "") ? item.category as Category : category ?? "learning";
    const visible = (folder === "learning" || folder === "self_assessment") && item.visible !== false;
    const row = await caller.from("unit_contents").insert({
      unit_id: unitId, kind: "file", title: storedTitle(folder, item.title || titleFromName(name), labels),
      body: String(item.description ?? "").slice(0, 20000), storage_path: path, file_name: (name.split("/").at(-1) ?? name).slice(0, 200),
      mime_type: MIME[extension], size_bytes: bytes.byteLength, sort: Number.isInteger(item.sort) ? item.sort : 0, visible_to_students: visible,
    }).select("id").single();
    if (row.error || !row.data) {
      await storage.remove([path]);
      throw new Error(row.error?.code === "23514" || row.error?.code === "22023" ? row.error.message : "The file could not be added to the unit.");
    }
    return row.data.id as string;
  };

  // Outcome evidence (LMS › Results): one checked file, stored where the Results screen kept it; the path goes on the result row.
  if (meta.mode === "evidence") {
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      const extension = await check(bytes, file.name);
      // rule-policy: technical upload-paths 2026-12-04 owner (UPLOAD-PATHS): evidence file name length as the Results screen kept it; no configurable value.
      const path = `${unitId}/outcome-evidence/${studentId}/${crypto.randomUUID()}-${safeName(file.name).slice(-80)}`;
      const up = await storage.upload(path, bytes, { contentType: MIME[extension], upsert: false });
      if (up.error) return json({ message: "The file could not be stored. Try again." }, 500);
      return json({ path });
    } catch (error) { return json({ message: (error as Error).message }, 422); }
  }

  const results: Result[] = [];
  const skipped: { name: string; reason: string }[] = [];
  if (meta.mode === "file") {
    const item = items[0];
    try {
      const id = await save(new Uint8Array(await file.arrayBuffer()), file.name, item);
      results.push({ key: file.name, ok: true, id });
    } catch (error) { results.push({ key: file.name, ok: false, error: (error as Error).message }); }
    return json({ results, skipped });
  }

  // ZIP: the archive itself is held to the same size limit, read and checked whole before any entry is inflated.
  if (extensionOf(file.name) !== "zip") return json({ message: "Choose a .zip file." }, 400);
  // rule-policy: technical unit-uploads 2026-12-04 owner (UNIT-UPLOADS): upload checks shared with AI Bulk Upload; sizes from Business Rules, no new value.
  if (file.size > maxBytes) return json({ message: `The ZIP is larger than the ${Math.floor(maxBytes / MIB)} MiB limit.` }, 413);
  const bytes = new Uint8Array(await file.arrayBuffer());
  let entries;
  try {
    if (!(bytes[0] === 0x50 && bytes[1] === 0x4b)) throw new Error("The file is not a real ZIP.");
    entries = readArchive(bytes, maxBytes, maxFiles);
  } catch (error) {
    const reason = (error as Error).message;
    return json({ message: reason.startsWith("The file") ? reason : /expansion/i.test(reason)
      // rule-policy: technical unit-uploads 2026-12-04 owner (UNIT-UPLOADS): upload checks shared with AI Bulk Upload; sizes from Business Rules, no new value.
      ? `The ZIP was refused: it expands beyond the safe limits (a file over ${Math.floor(maxBytes / MIB)} MiB, more than ${maxFiles} files, or a possible ZIP bomb).`
      : "The ZIP was refused: it is damaged, encrypted, has an empty file or an unsafe path (for example ../)." }, 422);
  }
  const wanted = new Map(items.filter((item) => typeof item.entry === "string").map((item) => [item.entry!, item]));
  for (const entry of entries) {
    const reason = skipReason(entry.path);
    if (reason) {
      if (wanted.delete(entry.path)) results.push({ key: entry.path, ok: false, error: `${reason}: not saved.` });
      else skipped.push({ name: entry.path, reason });
      continue;
    }
    const item = wanted.get(entry.path);
    if (!item) { skipped.push({ name: entry.path, reason: "Not selected" }); continue; }
    wanted.delete(entry.path);
    try {
      // rule-policy: technical unit-uploads 2026-12-04 owner (UNIT-UPLOADS): upload checks shared with AI Bulk Upload; sizes from Business Rules, no new value.
      if (entry.size > maxBytes) throw new Error(`The file is larger than the ${Math.floor(maxBytes / MIB)} MiB limit.`);
      const id = await save(extractEntry(bytes, entry), entry.path, item);
      results.push({ key: entry.path, ok: true, id });
    } catch (error) { results.push({ key: entry.path, ok: false, error: (error as Error).message }); }
  }
  for (const missing of wanted.keys()) results.push({ key: missing, ok: false, error: "This file is not in the ZIP or cannot be saved from it." });
  return json({ results, skipped });
});
