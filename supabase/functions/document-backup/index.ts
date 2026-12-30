/**
 * SHAREPOINT-BACKUP (owner 2026-12-22, PRISMS-SECURITY part 3): copies documents to SLIT's private SharePoint backup site.
 * Actions:
 *   run      (service role: the system-tick task document-backup) lists new / changed files and copies them in the owner's order,
 *            each checked by size and SHA-256; stops after ~110 s and the next tick resumes (large files resume mid-upload).
 *   check    (SLIT admin) signs in to Microsoft 365, finds the site and its library, reports the site's data location if Microsoft gives it.
 *   restore  (SLIT admin, reason) puts one backed-up storage file back at its original place when the original is missing; never replaces a file.
 *   download (SLIT admin, reason) returns one backup copy (named by its item ID), checked by SHA-256.
 *   retention_check (SLIT admin, reason) writes a sample file to _checks/, deletes it with Skyline's own app access, then looks for it in the
 *            site's recycle bin (or the Preservation Hold Library, if a retention policy is ever added): proves what Skyline deletes can be
 *            recovered. SLIT uses no retention policy for now (owner 2026-12-22): the recycle bin keeps a deleted file up to 93 days.
 *   restore_missing (SLIT admin, reason, optional group) full restore: puts back the latest copy of every storage file whose original is
 *            gone, in backup order, checked by SHA-256, never replacing a file; call again until remaining is 0.
 *   isolation_check (SLIT admin) proves the Skyline_ERP app cannot list, read, upload, change or delete files on the backup site, nor change the
 *            site or its permissions (tried on a sample file the backup app writes to _checks/ and removes again); seeing the site's name is allowed.
 *   samples_make / sample_remove (SLIT admin, sample mode only) create synthetic sample files, or delete one sample original, for the
 *            real-site test (copy, delete, restore, compare). Only the bucket document-backup-samples is ever touched.
 * The target is SharePoint, through SLIT's own app "Skyline Backup" (EF_SHAREPOINT_BACKUP_TENANT_ID / _CLIENT_ID / _CLIENT_SECRET / _SITE_ID;
 * owner 2026-12-22: never the Skyline_ERP app, no fallback); on a local lab project (not *.supabase.co) a private lab bucket stands in for it.
 */
import { forTenant } from "../_shared/tenant.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.57.4";
import { isServiceCaller } from "../_shared/service-role.ts";
import { BackupError, findSite, graphToken, sha256Hex, SharePointTarget, type BackupTarget, type Bytes } from "./target.ts";
import { contentTypeOf, runBackup, type BackupItem, type WorkerDeps } from "./worker.ts";
import { rtoEnv } from "../_shared/per-rto.ts";

const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info", "Access-Control-Allow-Methods": "POST, OPTIONS" };
// rule-policy: security sharepoint-backup 2026-12-22 owner (SHAREPOINT-BACKUP): document backup to SLIT's SharePoint site; rules in fixedRules (SHAREPOINT-BACKUP)
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

const SUPABASE_URL = Deno.env.get("SUPABASE_URL") ?? "";
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
const ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY") ?? "";
/** A local lab project: the stand-in target is used instead of SharePoint. Never true for a hosted (*.supabase.co) project. */
const LOCAL_LAB = !/\.supabase\.co\/?$/.test(SUPABASE_URL) && /^(http:\/\/(127\.0\.0\.1|localhost|kong|host\.docker\.internal)(:\d+)?)/.test(SUPABASE_URL);
const RUN_BUDGET_MS = 110_000;
const MOCK_BUCKET = "document-backup-mock";
/** Lab only: the stand-in site's limit, and whether it behaves as if SLIT's retention policy were set (keeps deleted files). */
const LAB_QUOTA = Number(Deno.env.get("LAB_BACKUP_QUOTA_BYTES") ?? "") || 100 * 1024 ** 3;
// rule-policy: security sharepoint-backup-space 2026-12-22 owner (SHAREPOINT-BACKUP-SPACE): backup site space, full-site stop and retention check; rules in fixedRules (SHAREPOINT-BACKUP-SPACE)
const LAB_RETENTION = (Deno.env.get("LAB_RETENTION_POLICY") ?? "on") === "on";

const service = () => createClient(SUPABASE_URL, SERVICE_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
type Service = ReturnType<typeof service>;

async function rpc<T>(db: Service, fn: string, args: Record<string, unknown>): Promise<T> {
  const { data, error } = await db.rpc(fn, args);
  if (error) throw new BackupError(`Database step ${fn} failed (${error.code ?? "error"}).`, "db");
  return data as T;
}

/** The lab's stand-in for SharePoint: a private bucket, written without upsert (never replaces). */
function mockTarget(db: Service): BackupTarget {
  return {
    async put(path, bytes, contentType) {
      const existing = await db.storage.from(MOCK_BUCKET).download(path);
      if (!existing.error && existing.data) return { itemId: path, size: existing.data.size };
      const { error } = await db.storage.from(MOCK_BUCKET).upload(path, bytes, { contentType, upsert: false });
      if (error) throw new BackupError("The stand-in target refused the file.", "upload");
      return { itemId: path, size: bytes.length };
    },
    async get(itemId) {
      const { data, error } = await db.storage.from(MOCK_BUCKET).download(itemId);
      if (error || !data) throw new BackupError("The backup copy could not be read.", "read");
      return new Uint8Array(await data.arrayBuffer());
    },
    async space() {
      // rule-policy: security sharepoint-backup-space 2026-12-22 owner (SHAREPOINT-BACKUP-SPACE): backup site space, full-site stop and retention check; rules in fixedRules (SHAREPOINT-BACKUP-SPACE)
      const { data } = await db.from("document_backup_items").select("size").eq("status", "copied");
      const used = (data ?? []).reduce((n: number, r: { size: number | null }) => n + (r.size ?? 0), 0);
      return { total: LAB_QUOTA, used, remaining: LAB_QUOTA - used };
    },
    async removeCheckItem(itemId) {
      if (!itemId.startsWith("_checks/")) throw new BackupError("Only the retention check's own sample file can be deleted.", "delete_guard");
      if (LAB_RETENTION) await db.storage.from(MOCK_BUCKET).copy(itemId, `_preservation-hold/${itemId.slice(8)}`);
      await db.storage.from(MOCK_BUCKET).remove([itemId]);
    },
    async preserved(fileName) {
      const { data } = await db.storage.from(MOCK_BUCKET).list("_preservation-hold", { search: fileName.replace(/\.[^.]+$/, "") });
      return (data ?? []).length > 0 ? "hold" : null;
    },
  };
}

interface Settings { enabled: boolean; mode: string; site_url: string | null; site_id: string | null; drive_id: string | null }

const BACKUP_ENV = ["EF_SHAREPOINT_BACKUP_TENANT_ID", "EF_SHAREPOINT_BACKUP_CLIENT_ID", "EF_SHAREPOINT_BACKUP_CLIENT_SECRET", "EF_SHAREPOINT_BACKUP_SITE_ID"] as const;
/** The backup app's own settings; never the Skyline_ERP app's (no fallback). Only the names of missing settings are reported. */
function backupApp(): { tenantId: string; clientId: string; clientSecret: string; siteId: string } {
  const missing = BACKUP_ENV.filter((n) => !(rtoEnv(n) ?? "").trim());
  // rule-policy: security sharepoint-backup-app 2026-12-22 owner (SHAREPOINT-BACKUP): only SLIT's own backup app is used; no fallback to the Skyline_ERP app.
  if (missing.length) throw new BackupError(`The backup app's settings are missing: ${missing.join(", ")}.`, "app_settings");
  const v = (n: string) => rtoEnv(n)!.trim();
  return { tenantId: v("EF_SHAREPOINT_BACKUP_TENANT_ID"), clientId: v("EF_SHAREPOINT_BACKUP_CLIENT_ID"), clientSecret: v("EF_SHAREPOINT_BACKUP_CLIENT_SECRET"), siteId: v("EF_SHAREPOINT_BACKUP_SITE_ID") };
}

async function target(db: Service, settings: Settings): Promise<{ target: BackupTarget; dataLocation?: string | null }> {
  if (LOCAL_LAB) return { target: mockTarget(db) };
  if (!settings.site_url) throw new BackupError("No SharePoint site address is set.", "site_url");
  const app = backupApp();
  const token = await graphToken({ tenantId: app.tenantId, clientId: app.clientId, clientSecret: app.clientSecret });
  let driveId = settings.drive_id;
  let siteId = settings.site_id ?? app.siteId;
  let dataLocation: string | null | undefined;
  if (!driveId) {
    const site = await findSite(token, app.siteId, settings.site_url);
    await rpc(db, "document_backup_site_save", { p_site_id: site.siteId, p_drive_id: site.driveId });
    driveId = site.driveId; siteId = site.siteId; dataLocation = site.dataLocation;
  }
  return { target: new SharePointTarget(token, driveId, fetch, siteId), dataLocation };
}

async function settingsOf(db: Service): Promise<Settings> {
  const { data, error } = await db.from("document_backup_settings").select("enabled, mode, site_url, site_id, drive_id").eq("id", 1).single();
  if (error || !data) throw new BackupError("The backup settings could not be read.", "db");
  return data as Settings;
}

/** A SLIT admin (the database check includes two-step sign-in once it is required). Returns the caller's auth user id. */
async function adminCaller(req: Request): Promise<string | null> {
  const authorization = req.headers.get("Authorization") ?? "";
  if (!authorization.startsWith("Bearer ")) return null;
  const caller = createClient(SUPABASE_URL, ANON_KEY, { global: { headers: { Authorization: authorization } }, auth: { persistSession: false } });
  const [{ data: user }, { data: isAdmin }] = await Promise.all([caller.auth.getUser(authorization.slice(7)), caller.rpc("cms_is_admin")]);
  return isAdmin === true && user?.user ? user.user.id : null;
}

Deno.serve(forTenant(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "Use POST." }, 405);
  const body = await req.json().catch(() => ({})) as { action?: string; trigger?: string; itemId?: string; reason?: string; group?: number };
  const db = service();
  try {
    if (body.action === "run") {
      // rule-policy: security sharepoint-backup 2026-12-22 owner (SHAREPOINT-BACKUP): document backup to SLIT's SharePoint site; rules in fixedRules (SHAREPOINT-BACKUP)
      if (!isServiceCaller(req.headers.get("Authorization"), SERVICE_KEY, SUPABASE_URL)) return json({ error: "Not allowed." }, 403);
      const settings = await settingsOf(db);
      if (!settings.enabled) return json({ off: true });
      const deps: WorkerDeps = {
        rpc: (fn, args) => rpc(db, fn, args),
        readStorage: async (bucket, path) => {
          const { data, error } = await db.storage.from(bucket).download(path);
          if (error || !data) return null;
          return new Uint8Array(await data.arrayBuffer());
        },
        target: (await target(db, settings)).target,
        now: () => Date.now(),
      };
      const trigger = ["daily", "manual", "resume"].includes(body.trigger ?? "") ? body.trigger! : "daily";
      return json(await runBackup(deps, trigger, RUN_BUDGET_MS));
    }

    const adminId = await adminCaller(req);
    // rule-policy: security sharepoint-backup 2026-12-22 owner (SHAREPOINT-BACKUP): document backup to SLIT's SharePoint site; rules in fixedRules (SHAREPOINT-BACKUP)
    if (!adminId) return json({ error: "Only a SLIT admin can do this." }, 403);

    if (body.action === "check") {
      const settings = await settingsOf(db);
      if (LOCAL_LAB) return json({ ok: true, lab: true });
      if (!settings.site_url) return json({ ok: false, problem: "Give the SharePoint site address first." });
      await rpc(db, "document_backup_site_save", { p_site_id: null, p_drive_id: null });
      const { dataLocation } = await target(db, { ...settings, drive_id: null });
      return json({ ok: true, siteFound: true, dataLocation: dataLocation ?? null });
    }

    if (body.action === "restore" || body.action === "download") {
      const reason = (body.reason ?? "").trim();
      if (reason.length < 5) return json({ error: "Give the reason (at least 5 characters)." }, 400);
      const item = await rpc<BackupItem | null>(db, "document_backup_item", { p_item: body.itemId ?? null });
      // rule-policy: security sharepoint-backup 2026-12-22 owner (SHAREPOINT-BACKUP): document backup to SLIT's SharePoint site; rules in fixedRules (SHAREPOINT-BACKUP)
      if (!item?.id || item.status !== "copied" || !item.drive_item_id) return json({ error: "That file has no finished backup copy." }, 404);
      const log = (result: string) => rpc(db, "document_backup_log", { p_item: item.id, p_kind: body.action, p_reason: reason, p_result: result, p_by: adminId });
      const settings = await settingsOf(db);
      const bytes = await (await target(db, settings)).target.get(item.drive_item_id);
      if ((await sha256Hex(bytes)) !== item.sha256) { await log("refused: the backup copy does not match its recorded SHA-256"); return json({ error: "The backup copy does not match its recorded SHA-256; nothing was restored." }, 409); }
      if (body.action === "download") {
        await log("downloaded");
        return new Response(bytes, { headers: { ...cors, "Content-Type": contentTypeOf(item), "Content-Disposition": `attachment; filename="${item.id}.${item.extension}"` } });
      }
      // rule-policy: security sharepoint-backup-restore 2026-12-22 owner (SHAREPOINT-BACKUP): a restore puts a missing file back; it never replaces an existing file.
      if (item.source !== "storage" || !item.bucket || !item.object_path) {
        await log("refused: a document stored in the database is restored by downloading its copy");
        return json({ error: "This document is stored in the database: download the backup copy and attach it to the record again." }, 409);
      }
      const present = await db.storage.from(item.bucket).download(item.object_path);
      if (!present.error && present.data) { await log("refused: the original file is still there"); return json({ error: "The original file is still there; nothing was replaced. Download the backup copy instead." }, 409); }
      const { error } = await db.storage.from(item.bucket).upload(item.object_path, bytes, { contentType: contentTypeOf(item), upsert: false });
      if (error) { await log("failed: storage refused the file"); return json({ error: "The file could not be put back." }, 500); }
      // Compare: read the restored original back and check it against the recorded SHA-256.
      const back = await db.storage.from(item.bucket).download(item.object_path);
      const restoredSha = back.data ? await sha256Hex(new Uint8Array(await back.data.arrayBuffer())) : null;
      await log(restoredSha === item.sha256 ? "restored to its original place (SHA-256 matches)" : "restored, but the read-back did not match");
      return json({ restored: true, sha256: item.sha256, restoredSha256: restoredSha, matches: restoredSha === item.sha256, size: bytes.length });
    }
    if (body.action === "retention_check") {
      const reason = (body.reason ?? "").trim();
      if (reason.length < 5) return json({ error: "Give the reason (at least 5 characters)." }, 400);
      const settings = await settingsOf(db);
      const store = (await target(db, settings)).target;
      if (!store.removeCheckItem || !store.preserved) return json({ error: "This target cannot run the retention check." }, 400);
      const fileName = `retention-check-${crypto.randomUUID()}.txt`;
      // A sample file only: no personal data.
      const bytes = new TextEncoder().encode(`Skyline backup retention check. Sample file, no personal data. ${new Date().toISOString()}\n`) as Bytes;
      const put = await store.put(`_checks/${fileName}`, bytes, "text/plain", { uploadUrl: null, uploadOffset: 0 }, async () => {});
      const copiedOk = (await sha256Hex(await store.get(put.itemId))) === (await sha256Hex(bytes));
      await store.removeCheckItem(put.itemId);
      let where: "hold" | "recycle-bin" | null = null;
      for (let i = 0; i < 4 && where === null; i++) {
        if (i) await new Promise((r) => setTimeout(r, 3000));
        where = (await store.preserved(fileName)) ?? where;
      }
      // recoverable = in the site's recycle bin (up to 93 days; SLIT's choice 2026-12-22, no retention policy) or kept by a retention policy.
      const recoverable = where === "hold" || where === "recycle-bin";
      // rule-policy: security sharepoint-backup-space 2026-12-22 owner (SHAREPOINT-BACKUP-SPACE): backup site space, full-site stop and retention check; rules in fixedRules (SHAREPOINT-BACKUP-SPACE)
      const result = { fileName, copiedOk, deletedWithAppAccess: true, recoverable, where, lab: LOCAL_LAB, by: adminId, reason };
      // rule-policy: security sharepoint-backup-retention 2026-12-22 owner (SHAREPOINT-BACKUP-SPACE): a file Skyline deletes must stay recoverable (recycle bin, 93 days); the result is kept.
      await rpc(db, "document_backup_retention_save", { p_result: result });
      return json(result);
    }
    if (body.action === "isolation_check") {
      if (LOCAL_LAB) return json({ lab: true });
      const app = backupApp();
      // The Skyline_ERP app's token is used ONLY to prove the backup site refuses it (on a sample file written for this test); never to copy anything.
      const erp = { tenantId: rtoEnv("EF_MICROSOFT365_TENANT_ID") ?? "", clientId: rtoEnv("EF_MICROSOFT365_CLIENT_ID") ?? "", clientSecret: rtoEnv("EF_MICROSOFT365_CLIENT_SECRET") ?? "" };
      const probe = async (token: string) => {
        const site = await fetch(`https://graph.microsoft.com/v1.0/sites/${encodeURIComponent(app.siteId)}?$select=id`, { headers: { Authorization: `Bearer ${token}` } });
        const files = await fetch(`https://graph.microsoft.com/v1.0/sites/${encodeURIComponent(app.siteId)}/drive/root/children?$top=1&$select=id`, { headers: { Authorization: `Bearer ${token}` } });
        return { site: site.status, files: files.status };
      };
      // The application permissions an app's token carries (permission names only, e.g. "Sites.Read.All"; never the token itself).
      const rolesOf = (token: string): string[] => {
        try { const p = JSON.parse(atob(token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(token.split(".")[1].length / 4) * 4, "=")));
          return Array.isArray(p.roles) ? (p.roles as unknown[]).map(String).sort() : []; } catch { return []; }
      };
      const backupToken = await graphToken(app);
      const backup = await probe(backupToken);
      let erpResult: { site: number; files: number } | { signIn: string };
      let erpRoles: string[] = [];
      try { const t = await graphToken(erp); erpRoles = rolesOf(t); erpResult = await probe(t); } catch { erpResult = { signIn: "the Skyline_ERP app could not get a token" }; }
      // blocked = refused the site and its files; siteOnly = it can read the site's details (name, address) but not its files; open = it can read the files.
      const erpAccess = "signIn" in erpResult || (erpResult.site >= 400 && erpResult.files >= 400) ? "blocked" : erpResult.files < 400 ? "open" : "siteOnly";
      // Every file and site action Skyline_ERP could try, on a sample file the backup app writes to _checks/ (no personal data).
      // Only the backup site is touched; anything Skyline_ERP manages to create is removed again and reported.
      const tests: Record<string, number> = {};
      const settings = await settingsOf(db);
      if (!("signIn" in erpResult) && settings.drive_id) {
        const G = "https://graph.microsoft.com/v1.0";
        const drive = `${G}/drives/${encodeURIComponent(settings.drive_id)}`;
        const site = `${G}/sites/${encodeURIComponent(app.siteId)}`;
        const erpToken = await graphToken(erp);
        const as = (token: string, method: string, url: string, body?: BodyInit, type = "application/json") =>
          fetch(url, { method, headers: { Authorization: `Bearer ${token}`, ...(body ? { "Content-Type": type } : {}) }, body, redirect: "manual" });
        const stem = `erp-test-${crypto.randomUUID()}`;
        const made = await as(backupToken, "PUT", `${drive}/root:/_checks/${stem}.txt:/content`, "SKYLINE BACKUP SAMPLE FILE - NO PERSONAL DATA - isolation test", "text/plain");
        const sample = made.ok ? (await made.json() as { id: string }).id : null;
        tests.sampleWrittenByBackupApp = made.status;
        if (sample) {
          const item = `${drive}/items/${encodeURIComponent(sample)}`;
          // rule-policy: security sharepoint-backup-app 2026-12-22 owner (SHAREPOINT-BACKUP-APP): Skyline_ERP isolation test on a sample file; rules in fixedRules (SHAREPOINT-BACKUP-APP)
          tests.siteLists = (await as(erpToken, "GET", `${site}/lists?$select=id&$top=1`)).status;
          tests.siteDrive = (await as(erpToken, "GET", `${site}/drive?$select=id`)).status;
          // rule-policy: security sharepoint-backup-app 2026-12-22 owner (SHAREPOINT-BACKUP-APP): Skyline_ERP isolation test on a sample file; rules in fixedRules (SHAREPOINT-BACKUP-APP)
          tests.listFiles = (await as(erpToken, "GET", `${drive}/root/children?$top=1&$select=id`)).status;
          tests.listChecksFolder = (await as(erpToken, "GET", `${drive}/root:/_checks:/children?$top=1&$select=id`)).status;
          // rule-policy: security sharepoint-backup-app 2026-12-22 owner (SHAREPOINT-BACKUP-APP): Skyline_ERP isolation test on a sample file; rules in fixedRules (SHAREPOINT-BACKUP-APP)
          tests.fileDetails = (await as(erpToken, "GET", `${item}?$select=id`)).status;
          tests.readFile = (await as(erpToken, "GET", `${item}/content`)).status;
          const up = await as(erpToken, "PUT", `${drive}/root:/_checks/${stem}-erp-upload.txt:/content`, "erp upload test", "text/plain");
          tests.uploadFile = up.status;
          // rule-policy: security sharepoint-backup-app 2026-12-22 owner (SHAREPOINT-BACKUP-APP): Skyline_ERP isolation test on a sample file; rules in fixedRules (SHAREPOINT-BACKUP-APP)
          tests.overwriteFile = (await as(erpToken, "PUT", `${item}/content`, "erp overwrite test", "text/plain")).status;
          tests.renameFile = (await as(erpToken, "PATCH", item, JSON.stringify({ name: `${stem}-renamed.txt` }))).status;
          // rule-policy: security sharepoint-backup-app 2026-12-22 owner (SHAREPOINT-BACKUP-APP): Skyline_ERP isolation test on a sample file; rules in fixedRules (SHAREPOINT-BACKUP-APP)
          tests.deleteFile = (await as(erpToken, "DELETE", item)).status;
          const list = await as(erpToken, "POST", `${site}/lists`, JSON.stringify({ displayName: `${stem}-list`, list: { template: "genericList" } }));
          tests.createList = list.status;
          // rule-policy: security sharepoint-backup-app 2026-12-22 owner (SHAREPOINT-BACKUP-APP): Skyline_ERP isolation test on a sample file; rules in fixedRules (SHAREPOINT-BACKUP-APP)
          tests.readSitePermissions = (await as(erpToken, "GET", `${site}/permissions`)).status;
          const grant = await as(erpToken, "POST", `${site}/permissions`, JSON.stringify({ roles: ["write"], grantedToIdentities: [{ application: { id: erp.clientId, displayName: "Skyline_ERP isolation test" } }] }));
          tests.grantItselfAccess = grant.status;
          // Clean up: whatever Skyline_ERP managed to create, and the sample file.
          if (up.ok) await as(backupToken, "DELETE", `${drive}/items/${encodeURIComponent((await up.json() as { id: string }).id)}`);
          if (list.ok) await as(erpToken, "DELETE", `${site}/lists/${encodeURIComponent((await list.json() as { id: string }).id)}`);
          if (grant.ok) await as(erpToken, "DELETE", `${site}/permissions/${encodeURIComponent((await grant.json() as { id: string }).id)}`);
          // rule-policy: security sharepoint-backup-app 2026-12-22 owner (SHAREPOINT-BACKUP-APP): Skyline_ERP may see the backup site's name only; the sample is always removed by the backup app.
          if (tests.deleteFile >= 300) tests.sampleRemovedByBackupApp = (await as(backupToken, "DELETE", item)).status;
        }
      }
      const fileAndSiteTests = Object.entries(tests).filter(([k]) => !["sampleWrittenByBackupApp", "sampleRemovedByBackupApp"].includes(k));
      // allowed for Skyline_ERP: reading the site's name and address only (owner 2026-12-22); every file and site action must be refused.
      const erpRefusedAll = fileAndSiteTests.length > 0 && fileAndSiteTests.every(([, v]) => v >= 400);
      return json({ backupApp: backup, backupAppOk: backup.site === 200 && backup.files === 200, backupAppRoles: rolesOf(backupToken),
        skylineErp: erpResult, skylineErpAccess: erpAccess, skylineErpBlocked: erpAccess === "blocked", skylineErpRoles: erpRoles,
        skylineErpTests: tests, skylineErpRefusedAll: erpRefusedAll });
    }
    if (body.action === "samples_make" || body.action === "sample_remove") {
      const settings = await settingsOf(db);
      // rule-policy: security sharepoint-backup-approval 2026-12-22 owner (SHAREPOINT-BACKUP): the sample test runs only in sample mode and only touches the samples bucket.
      if (settings.mode !== "samples") return json({ error: "The sample test runs only while the backup copies sample files." }, 409);
      if (body.action === "samples_make") {
        const made: string[] = [];
        for (let g = 1; g <= 7; g++) {
          const head = new TextEncoder().encode(`SKYLINE BACKUP SAMPLE FILE - NO PERSONAL DATA - group ${g} - ${new Date().toISOString()}\n`);
          const bytes = new Uint8Array(head.length + 2048); bytes.set(head); crypto.getRandomValues(bytes.subarray(head.length));
          const path = `g${g}/${crypto.randomUUID()}/sample-${g}.pdf`;
          const { error } = await db.storage.from("document-backup-samples").upload(path, bytes, { contentType: "application/pdf", upsert: false });
          if (!error) made.push(path);
        }
        const big = new Uint8Array(6 * 1024 * 1024 + 123);
        for (let o = 0; o < big.length; o += 65536) crypto.getRandomValues(big.subarray(o, Math.min(o + 65536, big.length)));
        const bigPath = `g5/${crypto.randomUUID()}/sample-large.bin`;
        const { error: bigError } = await db.storage.from("document-backup-samples").upload(bigPath, big, { contentType: "application/octet-stream", upsert: false });
        if (!bigError) made.push(bigPath);
        return json({ made: made.length });
      }
      const reason = (body.reason ?? "").trim();
      if (reason.length < 5) return json({ error: "Give the reason (at least 5 characters)." }, 400);
      const item = await rpc<BackupItem | null>(db, "document_backup_item", { p_item: body.itemId ?? null });
      // rule-policy: security sharepoint-backup-approval 2026-12-22 owner (SHAREPOINT-BACKUP): only a backed-up sample original can be deleted for the restore test.
      if (!item?.id || item.source !== "storage" || item.bucket !== "document-backup-samples" || !item.object_path || item.status !== "copied") {
        return json({ error: "Only a backed-up sample file can be deleted here." }, 409);
      }
      const { error } = await db.storage.from("document-backup-samples").remove([item.object_path]);
      if (error) return json({ error: "The sample file could not be deleted." }, 500);
      // rule-policy: security sharepoint-backup-app 2026-12-22 owner (SHAREPOINT-BACKUP-APP): real-site sample test and the backup app; rules in fixedRules (SHAREPOINT-BACKUP-APP, SHAREPOINT-BACKUP-SPACE)
      await rpc(db, "document_backup_log", { p_item: item.id, p_kind: "download", p_reason: `sample original deleted for the restore test: ${reason}`, p_result: "sample original deleted (restore test)", p_by: adminId });
      return json({ deleted: true });
    }
    if (body.action === "restore_missing") {
      const reason = (body.reason ?? "").trim();
      if (reason.length < 5) return json({ error: "Give the reason (at least 5 characters)." }, 400);
      const group = Number.isInteger(body.group) ? body.group : null;
      const started = Date.now();
      const settings = await settingsOf(db);
      const store = (await target(db, settings)).target;
      const result = { restored: 0, failed: 0, remaining: 0 };
      // rule-policy: security sharepoint-backup 2026-12-22 owner (SHAREPOINT-BACKUP): document backup to SLIT's SharePoint site; rules in fixedRules (SHAREPOINT-BACKUP)
      const items = await rpc<BackupItem[]>(db, "document_backup_missing", { p_group: group, p_limit: 200 });
      for (const item of items) {
        if (Date.now() - started > RUN_BUDGET_MS) { result.remaining++; continue; }
        // rule-policy: security sharepoint-backup 2026-12-22 owner (SHAREPOINT-BACKUP): document backup to SLIT's SharePoint site; rules in fixedRules (SHAREPOINT-BACKUP)
        const log = (r: string) => rpc(db, "document_backup_log", { p_item: item.id, p_kind: "restore", p_reason: reason, p_result: r, p_by: adminId });
        try {
          const bytes = await store.get(item.drive_item_id!);
          if ((await sha256Hex(bytes)) !== item.sha256) { result.failed++; await log("refused: the backup copy does not match its recorded SHA-256"); continue; }
          const { error } = await db.storage.from(item.bucket!).upload(item.object_path!, bytes, { contentType: contentTypeOf(item), upsert: false });
          if (error) { result.failed++; await log("failed: storage refused the file (it may be there already)"); continue; }
          result.restored++; await log("restored to its original place (full restore)");
        } catch { result.failed++; await log("failed: the backup copy could not be read"); }
      }
      if (items.length === 200) result.remaining++;
      return json(result);
    }
    return json({ error: "Unknown action." }, 400);
  } catch (e) {
    return json({ error: e instanceof BackupError ? e.message : "The backup step failed." }, 500);
  }
}));
