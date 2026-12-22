/**
 * SHAREPOINT-BACKUP (owner 2026-12-22, PRISMS-SECURITY part 3): where backup copies go.
 * - SharePointTarget: Microsoft Graph, app-only token of SLIT's own backup app "Skyline Backup" (EF_SHAREPOINT_BACKUP_*; owner 2026-12-22:
 *   never the Skyline_ERP app), Sites.Selected with write on the one backup site (EF_SHAREPOINT_BACKUP_SITE_ID). Never overwrites (conflictBehavior=fail); files over 4 MiB go through an upload session in 5 MiB chunks whose
 *   address and offset are saved after each chunk, so an interrupted copy resumes where it stopped.
 * - A stand-in target (the lab only) is built in index.ts from the same interface.
 * Pure TypeScript (fetch injected) so scripts/test-document-backup.ts runs it offline against a fake Graph.
 */
/** Bytes backed by a plain ArrayBuffer (what fetch bodies and crypto.subtle take). */
export type Bytes = Uint8Array<ArrayBuffer>;
export interface PutProgress { uploadUrl: string | null; uploadOffset: number }
export interface PutResult { itemId: string; size: number }
/** The backup site's space (Graph drive quota; the site storage limit SLIT's admin sets, e.g. 100 GB). */
export interface SpaceInfo { total: number; used: number; remaining: number }
export interface BackupTarget {
  /** Store bytes at path; never replaces an existing different file. `resume` continues an interrupted upload; `progress` is called after each chunk. */
  put(path: string, bytes: Bytes, contentType: string, resume: PutProgress, progress: (p: PutProgress) => Promise<void>): Promise<PutResult>;
  /** The stored bytes of an item (for the SHA-256 check, a restore or a download). */
  get(itemId: string): Promise<Bytes>;
  /** The site's space, when the target can tell. */
  space?(): Promise<SpaceInfo | null>;
  /** Retention check only: delete the item this check itself just wrote (never a backup copy). */
  removeCheckItem?(itemId: string): Promise<void>;
  /** Retention check only: where a deleted check file can still be recovered from: the Preservation Hold Library (retention policy), the recycle bin, or nowhere. */
  preserved?(fileName: string): Promise<"hold" | "recycle-bin" | null>;
}

export const GRAPH = "https://graph.microsoft.com/v1.0";
// rule-policy: security sharepoint-backup 2026-12-22 owner (SHAREPOINT-BACKUP): document backup to SLIT's SharePoint site; rules in fixedRules (SHAREPOINT-BACKUP)
export const SIMPLE_LIMIT = 4 * 1024 * 1024;
/** 5 MiB: a multiple of 320 KiB, as Graph upload sessions require. */
export const CHUNK = 16 * 320 * 1024;

export class BackupError extends Error {
  constructor(message: string, readonly code: string) { super(message); }
}

export async function sha256Hex(bytes: Bytes): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** The site path of https://<tenant>.sharepoint.com/sites/<name>. */
export function parseSiteUrl(siteUrl: string): { host: string; path: string } {
  const m = /^https:\/\/([a-z0-9-]+\.sharepoint\.com)\/sites\/([A-Za-z0-9_-]+)\/?$/.exec(siteUrl.trim());
  if (!m) throw new BackupError("The SharePoint site address is not in the form https://<tenant>.sharepoint.com/sites/<site>.", "site_url");
  return { host: m[1], path: `/sites/${m[2]}` };
}

/** Each path part URL-encoded (our parts are letters, digits, dashes and dots only). */
export const encodePath = (path: string) => path.split("/").map(encodeURIComponent).join("/");

export interface GraphCredentials { tenantId: string; clientId: string; clientSecret: string }

export async function graphToken(creds: GraphCredentials, request: typeof fetch = fetch): Promise<string> {
  const r = await request(`https://login.microsoftonline.com/${encodeURIComponent(creds.tenantId)}/oauth2/v2.0/token`, {
    method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" },
    // rule-policy: security sharepoint-backup 2026-12-22 owner (SHAREPOINT-BACKUP): document backup to SLIT's SharePoint site; rules in fixedRules (SHAREPOINT-BACKUP)
    body: new URLSearchParams({ client_id: creds.clientId, client_secret: creds.clientSecret, grant_type: "client_credentials", scope: "https://graph.microsoft.com/.default" }),
  });
  const body = await r.json().catch(() => ({})) as { access_token?: string };
  // rule-policy: security sharepoint-backup 2026-12-22 owner (SHAREPOINT-BACKUP): document backup to SLIT's SharePoint site; rules in fixedRules (SHAREPOINT-BACKUP)
  if (!r.ok || typeof body.access_token !== "string") throw new BackupError(`Microsoft 365 sign-in failed (${r.status}).`, "token");
  return body.access_token;
}

export interface SiteInfo { siteId: string; driveId: string; dataLocation: string | null }

/** Finds the backup site by its ID (the backup app's setting) and its document library; the saved address must be that site's. */
export async function findSite(token: string, siteId: string, siteUrl: string, request: typeof fetch = fetch): Promise<SiteInfo> {
  parseSiteUrl(siteUrl);
  const auth = { Authorization: `Bearer ${token}` };
  const site = await request(`${GRAPH}/sites/${encodeURIComponent(siteId)}?$select=id,webUrl,siteCollection`, { headers: auth });
  // rule-policy: security sharepoint-backup 2026-12-22 owner (SHAREPOINT-BACKUP): document backup to SLIT's SharePoint site; rules in fixedRules (SHAREPOINT-BACKUP)
  if (site.status === 403 || site.status === 401) throw new BackupError("The Skyline app has no access to this site yet (Sites.Selected: grant write on the site).", "site_access");
  if (!site.ok) throw new BackupError(`The SharePoint site was not found (${site.status}).`, "site_missing");
  const s = await site.json() as { id: string; webUrl?: string; siteCollection?: { dataLocationCode?: string } };
  const norm = (u: string) => u.trim().replace(/\/+$/, "").toLowerCase();
  // rule-policy: security sharepoint-backup 2026-12-22 owner (SHAREPOINT-BACKUP): the saved site address must be the backup app's own site.
  if (!s.webUrl || norm(s.webUrl) !== norm(siteUrl)) throw new BackupError("The saved site address is not the backup app's site (EF_SHAREPOINT_BACKUP_SITE_ID).", "site_mismatch");
  const drive = await request(`${GRAPH}/sites/${encodeURIComponent(s.id)}/drive?$select=id`, { headers: auth });
  // rule-policy: security sharepoint-backup 2026-12-22 owner (SHAREPOINT-BACKUP): document backup to SLIT's SharePoint site; rules in fixedRules (SHAREPOINT-BACKUP)
  if (!drive.ok) throw new BackupError(`The site's document library could not be opened (${drive.status}).`, "drive");
  const d = await drive.json() as { id: string };
  return { siteId: s.id, driveId: d.id, dataLocation: s.siteCollection?.dataLocationCode ?? null };
}

export class SharePointTarget implements BackupTarget {
  constructor(private readonly token: string, private readonly driveId: string, private readonly request: typeof fetch = fetch, private readonly siteId: string | null = null) {}

  private headers(extra: Record<string, string> = {}) { return { Authorization: `Bearer ${this.token}`, ...extra }; }
  private drive() { return `${GRAPH}/drives/${encodeURIComponent(this.driveId)}`; }

  /** The item already at path (a copy that finished before its result was saved), else null. */
  private async existing(path: string): Promise<PutResult | null> {
    const r = await this.request(`${this.drive()}/root:/${encodePath(path)}?$select=id,size`, { headers: this.headers() });
    // rule-policy: security sharepoint-backup 2026-12-22 owner (SHAREPOINT-BACKUP): document backup to SLIT's SharePoint site; rules in fixedRules (SHAREPOINT-BACKUP)
    if (r.status === 404) return null;
    if (!r.ok) throw new BackupError(`Could not check the backup folder (${r.status}).`, "lookup");
    const item = await r.json() as { id: string; size: number };
    return { itemId: item.id, size: item.size };
  }

  async put(path: string, bytes: Bytes, contentType: string, resume: PutProgress, progress: (p: PutProgress) => Promise<void>): Promise<PutResult> {
    const already = await this.existing(path);
    if (already) return already;  // the caller verifies its SHA-256 against the original; nothing is replaced
    if (bytes.length <= SIMPLE_LIMIT) {
      const r = await this.request(`${this.drive()}/root:/${encodePath(path)}:/content?@microsoft.graph.conflictBehavior=fail`, {
        method: "PUT", headers: this.headers({ "Content-Type": contentType || "application/octet-stream" }), body: bytes,
      });
      // rule-policy: security sharepoint-backup 2026-12-22 owner (SHAREPOINT-BACKUP): document backup to SLIT's SharePoint site; rules in fixedRules (SHAREPOINT-BACKUP)
      if (!r.ok) throw new BackupError(`SharePoint refused the file (${r.status}).`, r.status === 409 ? "conflict" : "upload");
      const item = await r.json() as { id: string; size: number };
      return { itemId: item.id, size: item.size };
    }
    let uploadUrl = resume.uploadUrl;
    let offset = 0;
    if (uploadUrl) {
      const status = await this.request(uploadUrl);
      if (status.ok) {
        const s = await status.json() as { nextExpectedRanges?: string[] };
        offset = Number((s.nextExpectedRanges?.[0] ?? "0-").split("-")[0]) || 0;
      } else uploadUrl = null;  // expired session: start again
    }
    if (!uploadUrl) {
      const r = await this.request(`${this.drive()}/root:/${encodePath(path)}:/createUploadSession`, {
        method: "POST", headers: this.headers({ "Content-Type": "application/json" }),
        body: JSON.stringify({ item: { "@microsoft.graph.conflictBehavior": "fail" } }),
      });
      // rule-policy: security sharepoint-backup 2026-12-22 owner (SHAREPOINT-BACKUP): document backup to SLIT's SharePoint site; rules in fixedRules (SHAREPOINT-BACKUP)
      if (!r.ok) throw new BackupError(`SharePoint refused the upload (${r.status}).`, "session");
      uploadUrl = (await r.json() as { uploadUrl: string }).uploadUrl;
      offset = 0;
      await progress({ uploadUrl, uploadOffset: 0 });
    }
    while (offset < bytes.length) {
      const end = Math.min(offset + CHUNK, bytes.length);
      const r = await this.request(uploadUrl, {
        method: "PUT", headers: { "Content-Length": String(end - offset), "Content-Range": `bytes ${offset}-${end - 1}/${bytes.length}` }, body: bytes.subarray(offset, end),
      });
      // rule-policy: security sharepoint-backup 2026-12-22 owner (SHAREPOINT-BACKUP): document backup to SLIT's SharePoint site; rules in fixedRules (SHAREPOINT-BACKUP)
      if (r.status === 200 || r.status === 201) {
        const item = await r.json() as { id: string; size: number };
        return { itemId: item.id, size: item.size };
      }
      // rule-policy: security sharepoint-backup 2026-12-22 owner (SHAREPOINT-BACKUP): document backup to SLIT's SharePoint site; rules in fixedRules (SHAREPOINT-BACKUP)
      if (r.status !== 202) throw new BackupError(`SharePoint stopped the upload (${r.status}).`, "chunk");
      offset = end;
      await progress({ uploadUrl, uploadOffset: offset });
    }
    throw new BackupError("The upload ended without the file being saved.", "incomplete");
  }

  async space(): Promise<SpaceInfo | null> {
    const r = await this.request(`${this.drive()}?$select=quota`, { headers: this.headers() });
    if (!r.ok) return null;
    const q = (await r.json() as { quota?: { total?: number; used?: number; remaining?: number } }).quota;
    if (!q || typeof q.total !== "number" || typeof q.used !== "number") return null;
    return { total: q.total, used: q.used, remaining: typeof q.remaining === "number" ? q.remaining : q.total - q.used };
  }

  async removeCheckItem(itemId: string): Promise<void> {
    // Only a file in the _checks folder (the retention check's own sample) can be deleted here.
    const meta = await this.request(`${this.drive()}/items/${encodeURIComponent(itemId)}?$select=name,parentReference`, { headers: this.headers() });
    const parent = meta.ok ? ((await meta.json() as { parentReference?: { path?: string } }).parentReference?.path ?? "") : "";
    if (!/\/root:\/_checks$/.test(parent)) throw new BackupError("Only the retention check's own sample file can be deleted.", "delete_guard");
    const r = await this.request(`${this.drive()}/items/${encodeURIComponent(itemId)}`, { method: "DELETE", headers: this.headers() });
    // rule-policy: security sharepoint-backup-retention 2026-12-22 owner (SHAREPOINT-BACKUP-SPACE): only the retention check's own sample file is ever deleted.
    if (r.status !== 204 && r.status !== 200) throw new BackupError(`The check file could not be deleted (${r.status}).`, "delete");
  }

  /** Looks for the deleted check file in the site's Preservation Hold Library (where a retention policy keeps deleted files). */
  async preserved(fileName: string): Promise<"hold" | "recycle-bin" | null> {
    if (!this.siteId) return null;
    const site = `${GRAPH}/sites/${encodeURIComponent(this.siteId)}`;
    const stem = fileName.replace(/\.[^.]+$/, "");
    const lists = await this.request(`${site}/lists?$select=id,name,displayName&$top=200`, { headers: this.headers() });
    if (lists.ok) {
      const hold = ((await lists.json() as { value?: { id: string; name?: string; displayName?: string }[] }).value ?? [])
        .find((l) => /preservation\s*hold/i.test(l.displayName ?? "") || /preservationholdlibrary/i.test(l.name ?? ""));
      if (hold) {
        const items = await this.request(`${site}/lists/${encodeURIComponent(hold.id)}/items?$expand=fields($select=FileLeafRef)&$top=500`, { headers: this.headers() });
        if (items.ok && ((await items.json() as { value?: { fields?: { FileLeafRef?: string } }[] }).value ?? []).some((i) => (i.fields?.FileLeafRef ?? "").includes(stem))) return "hold";
      }
    }
    // The site recycle bin (Graph beta): recoverable for 93 days, but not protected against permanent deletion without a retention policy.
    const bin = await this.request(`${GRAPH.replace("/v1.0", "/beta")}/sites/${encodeURIComponent(this.siteId)}/recycleBin/items?$top=200`, { headers: this.headers() });
    if (bin.ok && ((await bin.json() as { value?: { name?: string; title?: string }[] }).value ?? []).some((i) => (i.name ?? i.title ?? "").includes(stem))) return "recycle-bin";
    return null;
  }

  async get(itemId: string): Promise<Bytes> {
    const r = await this.request(`${this.drive()}/items/${encodeURIComponent(itemId)}/content`, { headers: this.headers() });
    // rule-policy: security sharepoint-backup 2026-12-22 owner (SHAREPOINT-BACKUP): document backup to SLIT's SharePoint site; rules in fixedRules (SHAREPOINT-BACKUP)
    if (!r.ok) throw new BackupError(`The backup copy could not be read (${r.status}).`, "read");
    return new Uint8Array(await r.arrayBuffer());
  }
}
