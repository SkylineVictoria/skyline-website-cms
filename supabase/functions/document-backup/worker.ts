/**
 * SHAREPOINT-BACKUP (owner 2026-12-22): the copy loop. The database decides what to copy and in which order (document_backup_claim);
 * each file is read from its source, written to the target, read back and checked by size and SHA-256 before it counts as copied.
 * Nothing here deletes or replaces a backup. Errors carry no file names (only codes and statuses).
 * Pure TypeScript (everything injected) so scripts/test-document-backup.ts runs it offline.
 */
import { BackupError, sha256Hex, type BackupTarget, type Bytes } from "./target.ts";

/** Kept free on the backup site: a file that would leave less than this waits (nothing is ever deleted to make room). */
export const SPACE_RESERVE = 100 * 1024 * 1024;
// rule-policy: security sharepoint-backup-space 2026-12-22 owner (SHAREPOINT-BACKUP-SPACE): backup site space, full-site stop and retention check; rules in fixedRules (SHAREPOINT-BACKUP-SPACE)
export const FULL_MESSAGE = "The backup site is full: no more files are copied and nothing was deleted. Raise the site's storage limit; the backup carries on by itself.";

export interface BackupItem {
  id: string; source: "storage" | "database"; bucket: string | null; object_path: string | null; table_name: string | null; column_name: string | null;
  extension: string; content_type: string | null; size: number | null; sha256: string | null; target_path: string;
  upload_url: string | null; upload_offset: number; drive_item_id: string | null; status: string;
}
export interface WorkerDeps {
  /** A database function call with the service role; throws on error. */
  rpc<T = unknown>(fn: string, args: Record<string, unknown>): Promise<T>;
  /** The original file of a storage item, or null when it is gone. */
  readStorage(bucket: string, path: string): Promise<Bytes | null>;
  target: BackupTarget;
  now(): number;
}

export const CONTENT_TYPES: Record<string, string> = { pdf: "application/pdf", png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", webp: "image/webp", gif: "image/gif",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", txt: "text/plain", csv: "text/csv", zip: "application/zip" };
export const contentTypeOf = (item: Pick<BackupItem, "content_type" | "extension">) => item.content_type || CONTENT_TYPES[item.extension] || "application/octet-stream";

export function fromBase64(b64: string): Bytes {
  const bin = atob(b64.replace(/\s+/g, ""));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/** The original bytes of an item, or null when it was deleted or changed since it was listed. */
export async function readOriginal(deps: WorkerDeps, item: BackupItem): Promise<Bytes | null> {
  if (item.source === "storage") return item.bucket && item.object_path ? await deps.readStorage(item.bucket, item.object_path) : null;
  const b64 = await deps.rpc<string | null>("document_backup_db_content", { p_item: item.id });
  return b64 ? fromBase64(b64) : null;
}

export async function copyItem(deps: WorkerDeps, item: BackupItem): Promise<"copied" | "failed" | "gone"> {
  const record = (result: Record<string, unknown>) => deps.rpc("document_backup_record", { p_item: item.id, p_result: result });
  try {
    const bytes = await readOriginal(deps, item);
    // rule-policy: security sharepoint-backup 2026-12-22 owner (SHAREPOINT-BACKUP): document backup to SLIT's SharePoint site; rules in fixedRules (SHAREPOINT-BACKUP)
    if (!bytes) { await record({ status: "gone" }); return "gone"; }
    const sha = await sha256Hex(bytes);
    // rule-policy: security sharepoint-backup 2026-12-22 owner (SHAREPOINT-BACKUP): document backup to SLIT's SharePoint site; rules in fixedRules (SHAREPOINT-BACKUP)
    if (item.sha256 && item.sha256 !== sha) { await record({ status: "gone" }); return "gone"; }
    const put = await deps.target.put(item.target_path, bytes, contentTypeOf(item), { uploadUrl: item.upload_url, uploadOffset: item.upload_offset ?? 0 },
      // rule-policy: security sharepoint-backup 2026-12-22 owner (SHAREPOINT-BACKUP): document backup to SLIT's SharePoint site; rules in fixedRules (SHAREPOINT-BACKUP)
      (p) => record({ status: "progress", uploadUrl: p.uploadUrl, uploadOffset: p.uploadOffset }) as Promise<void>);
    // rule-policy: security sharepoint-backup-verify 2026-12-22 owner (SHAREPOINT-BACKUP): a copy counts only when read back with the same size and SHA-256.
    const back = await deps.target.get(put.itemId);
    if (back.length !== bytes.length || (await sha256Hex(back)) !== sha) {
      // rule-policy: security sharepoint-backup 2026-12-22 owner (SHAREPOINT-BACKUP): document backup to SLIT's SharePoint site; rules in fixedRules (SHAREPOINT-BACKUP)
      await record({ status: "failed", error: "The copy did not match the original (size or SHA-256); it was not counted." });
      return "failed";
    }
    // rule-policy: security sharepoint-backup 2026-12-22 owner (SHAREPOINT-BACKUP): document backup to SLIT's SharePoint site; rules in fixedRules (SHAREPOINT-BACKUP)
    await record({ status: "copied", sha256: sha, size: bytes.length, driveItemId: put.itemId });
    return "copied";
  } catch (e) {
    const message = e instanceof BackupError ? e.message : "Copy failed (unexpected error).";
    // rule-policy: security sharepoint-backup 2026-12-22 owner (SHAREPOINT-BACKUP): document backup to SLIT's SharePoint site; rules in fixedRules (SHAREPOINT-BACKUP)
    await record({ status: "failed", error: message }).catch(() => undefined);
    return "failed";
  }
}

export interface RunSummary { busy?: boolean; runId?: string; copied: number; failed: number; gone: number; finish?: unknown; stoppedForTime?: boolean; full?: boolean }

/** One run: list new / changed files, copy in order until done or out of time (the next tick resumes). */
export async function runBackup(deps: WorkerDeps, trigger: string, budgetMs: number, batch = 3): Promise<RunSummary> {
  const started = deps.now();
  const start = await deps.rpc<{ busy: boolean; runId?: string }>("document_backup_run_start", { p_trigger: trigger });
  const summary: RunSummary = { copied: 0, failed: 0, gone: 0 };
  if (start.busy || !start.runId) return { ...summary, busy: true, runId: start.runId };
  summary.runId = start.runId;
  let error: string | null = null;
  try {
    // SHAREPOINT-BACKUP-SPACE: read the site's space first; a file that would not fit waits and the run stops.
    const space = deps.target.space ? await deps.target.space().catch(() => null) : null;
    let left = space ? space.remaining : null;
    if (space) await deps.rpc("document_backup_space_save", { p_total: space.total, p_used: space.used, p_full: false });
    for (;;) {
      if (deps.now() - started > budgetMs) { summary.stoppedForTime = true; break; }
      // rule-policy: security sharepoint-backup 2026-12-22 owner (SHAREPOINT-BACKUP): document backup to SLIT's SharePoint site; rules in fixedRules (SHAREPOINT-BACKUP)
      const items = await deps.rpc<BackupItem[]>("document_backup_claim", { p_run: start.runId, p_limit: batch });
      if (!items?.length) break;
      for (const item of items) {
        // rule-policy: security sharepoint-backup-space 2026-12-22 owner (SHAREPOINT-BACKUP-SPACE): stop when full; the file waits, nothing is deleted to make room.
        if (summary.full || (left !== null && (item.size ?? 0) + SPACE_RESERVE > left)) {
          summary.full = true;
          // rule-policy: security sharepoint-backup-space 2026-12-22 owner (SHAREPOINT-BACKUP-SPACE): backup site space, full-site stop and retention check; rules in fixedRules (SHAREPOINT-BACKUP-SPACE)
          await deps.rpc("document_backup_record", { p_item: item.id, p_result: { status: "release" } });
          continue;
        }
        const result = await copyItem(deps, item);
        summary[result]++;
        if (result === "copied" && left !== null) left -= item.size ?? 0;
      }
      if (summary.full) break;
    }
    if (summary.full && space) {
      await deps.rpc("document_backup_space_save", { p_total: space.total, p_used: space.total - (left ?? 0), p_full: true });
      error = FULL_MESSAGE;
    }
  } catch (e) {
    error = e instanceof BackupError ? e.message : "The run stopped (unexpected error).";
  }
  summary.finish = await deps.rpc("document_backup_run_finish", { p_run: start.runId, p_error: error });
  return summary;
}
