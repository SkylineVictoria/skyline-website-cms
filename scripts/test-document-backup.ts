/**
 * SHAREPOINT-BACKUP (owner 2026-12-22): offline test of the backup copy loop and the SharePoint client against a fake Microsoft Graph
 * and a fake database. Sample bytes only. Checks: copy order (group 1 first), small and large uploads, a large upload interrupted
 * mid-way that resumes from the saved offset, a file already at its path (no overwrite; checked by SHA-256), a copy that reads back
 * differently (not counted), an original deleted or changed before copying, and a restore-style read back.
 * Run: npm run test:document-backup
 */
import { BackupError, CHUNK, SharePointTarget, sha256Hex, type Bytes } from "../supabase/functions/document-backup/target";
import { copyItem, runBackup, type BackupItem, type WorkerDeps } from "../supabase/functions/document-backup/worker";

let failures = 0;
const check = (ok: boolean, name: string) => { console.log(`${ok ? "ok" : "NOT OK"} - ${name}`); if (!ok) failures++; };
const bytesOf = (n: number, seed: number): Bytes => { const b = new Uint8Array(n); for (let i = 0; i < n; i++) b[i] = (i * 31 + seed) & 255; return b; };

// ---- a fake Graph drive ----
interface FakeFile { bytes: Bytes; id: string }
class FakeGraph {
  files = new Map<string, FakeFile>();          // path -> file
  sessions = new Map<string, { path: string; total: number; parts: Bytes[]; received: number }>();
  failChunkAt: number | null = null;            // drop the connection when this offset is sent (once)
  corruptReads = false;
  calls: string[] = [];
  private n = 0;
  fetch: typeof fetch = async (input, init) => {
    const url = String(input); const method = init?.method ?? "GET";
    this.calls.push(`${method} ${url.replace(/^https:\/\/graph\.microsoft\.com\/v1\.0/, "")}`);
    const res = (status: number, body?: unknown) => new Response(body === undefined ? null : body instanceof Uint8Array ? body : JSON.stringify(body), { status });
    let m = /\/drives\/d1\/root:\/(.+):\/content\?@microsoft\.graph\.conflictBehavior=fail$/.exec(url);
    if (m && method === "PUT") {
      const path = decodeURIComponent(m[1]); if (this.files.has(path)) return res(409, { error: { code: "nameAlreadyExists" } });
      const id = `item-${++this.n}`; this.files.set(path, { bytes: new Uint8Array(init!.body as Uint8Array), id }); return res(201, { id, size: (init!.body as Uint8Array).length });
    }
    m = /\/drives\/d1\/root:\/(.+):\/createUploadSession$/.exec(url);
    if (m && method === "POST") { const sid = `https://upload.example/s${++this.n}`; this.sessions.set(sid, { path: decodeURIComponent(m[1]), total: 0, parts: [], received: 0 }); return res(200, { uploadUrl: sid }); }
    const session = this.sessions.get(url);
    if (session && method === "GET") return res(200, { nextExpectedRanges: [`${session.received}-`] });
    if (session && method === "PUT") {
      const range = /bytes (\d+)-(\d+)\/(\d+)/.exec(String((init!.headers as Record<string, string>)["Content-Range"]))!;
      const start = Number(range[1]), end = Number(range[2]), total = Number(range[3]);
      if (this.failChunkAt === start) { this.failChunkAt = null; throw new Error("connection dropped"); }
      if (start !== session.received) return res(416, {});
      session.parts.push(new Uint8Array(init!.body as Uint8Array)); session.received = end + 1; session.total = total;
      if (session.received < total) return res(202, { nextExpectedRanges: [`${session.received}-`] });
      const all = new Uint8Array(total); let o = 0; for (const p of session.parts) { all.set(p, o); o += p.length; }
      if (this.files.has(session.path)) return res(409, {});
      const id = `item-${++this.n}`; this.files.set(session.path, { bytes: all, id }); this.sessions.delete(url); return res(201, { id, size: total });
    }
    m = /\/drives\/d1\/root:\/(.+)\?\$select=id,size$/.exec(url);
    if (m) { const f = this.files.get(decodeURIComponent(m[1])); return f ? res(200, { id: f.id, size: f.bytes.length }) : res(404, {}); }
    m = /\/drives\/d1\/items\/([^/]+)\/content$/.exec(url);
    if (m) {
      const f = [...this.files.values()].find((x) => x.id === decodeURIComponent(m![1])); if (!f) return res(404, {});
      const out = new Uint8Array(f.bytes); if (this.corruptReads && out.length) out[0] ^= 1; return res(200, out);
    }
    return res(400, { error: "unexpected " + method + " " + url });
  };
}

// ---- a fake database (the RPCs the worker calls) ----
function fakeDb(items: BackupItem[], originals: Map<string, Bytes | null>) {
  const results = new Map<string, Record<string, unknown>[]>();
  let claimed = new Set<string>();
  const deps = (graph: FakeGraph): WorkerDeps => ({
    target: new SharePointTarget("token", "d1", graph.fetch),
    now: () => Date.now(),
    readStorage: async (_b, path) => originals.get(path) ?? null,
    rpc: async <T,>(fn: string, args: Record<string, unknown>): Promise<T> => {
      if (fn === "document_backup_run_start") { claimed = new Set(); return { busy: false, runId: "run-1" } as T; }
      if (fn === "document_backup_claim") {
        const next = items.filter((i) => !claimed.has(i.id) && i.status !== "copied").sort((a, b) => a.target_path.localeCompare(b.target_path)).slice(0, Number(args.p_limit));
        next.forEach((i) => claimed.add(i.id)); return next as T;
      }
      if (fn === "document_backup_record") {
        const id = String(args.p_item); const r = args.p_result as Record<string, unknown>;
        results.set(id, [...(results.get(id) ?? []), r]);
        const item = items.find((i) => i.id === id)!;
        if (r.status === "progress") { item.upload_url = r.uploadUrl as string; item.upload_offset = Number(r.uploadOffset); }
        if (r.status === "copied") { item.status = "copied"; item.drive_item_id = String(r.driveItemId); item.sha256 = String(r.sha256); }
        return undefined as T;
      }
      if (fn === "document_backup_db_content") return null as T;
      if (fn === "document_backup_run_finish") return { status: "ok" } as T;
      throw new Error("unexpected rpc " + fn);
    },
  });
  return { deps, results };
}
const item = (id: string, path: string, size: number, extra: Partial<BackupItem> = {}): BackupItem => ({
  id, source: "storage", bucket: "document-backup-samples", object_path: `src/${id}`, table_name: null, column_name: null, extension: "pdf", content_type: "application/pdf",
  size, sha256: null, target_path: path, upload_url: null, upload_offset: 0, drive_item_id: null, status: "pending", ...extra,
});

async function main() {
  // 1. A run copies in order, small and large, each verified.
  const small = bytesOf(1000, 1), large = bytesOf(CHUNK * 2 + 12345, 2), other = bytesOf(5000, 3);
  const items = [item("b", "3-staff-signing/x/1/b.pdf", other.length), item("a", "1-identity-application/x/1/a.pdf", small.length), item("c", "2-coe-offers-signed-induction/x/1/c.pdf", large.length)];
  const originals = new Map<string, Bytes | null>([["src/a", small], ["src/b", other], ["src/c", large]]);
  const graph = new FakeGraph();
  const { deps } = fakeDb(items, originals);
  const summary = await runBackup(deps(graph), "manual", 60_000, 1);
  check(summary.copied === 3 && summary.failed === 0, "a run copies every pending file (3 copied, 0 failed)");
  const order = graph.calls.filter((c) => /content\?@|createUploadSession/.test(c)).map((c) => /root:\/(\d)/.exec(c)?.[1]).join(",");
  check(order === "1,2,3", `files go in the owner's order (group 1, then 2, then 3): ${order}`);
  check(graph.calls.some((c) => c.includes("createUploadSession")), "a file over 4 MiB goes through an upload session in chunks");
  for (const [id, bytes] of [["a", small], ["c", large]] as const) {
    const it = items.find((i) => i.id === id)!;
    check(it.sha256 === await sha256Hex(bytes), `item ${id}: the recorded SHA-256 is the original's`);
  }

  // 2. An interrupted large upload resumes from the saved offset (no restart).
  const big = bytesOf(CHUNK * 3 + 7, 4);
  const g2 = new FakeGraph(); g2.failChunkAt = CHUNK * 2;
  const it2 = [item("d", "5-assessments/x/1/d.pdf", big.length)];
  const db2 = fakeDb(it2, new Map([["src/d", big]]));
  const first = await copyItem(db2.deps(g2), it2[0]);
  check(first === "failed" && it2[0].upload_offset === CHUNK * 2 && !!it2[0].upload_url, "an interrupted upload is saved with its offset (2 chunks sent)");
  const putsBefore = g2.calls.filter((c) => c.startsWith("PUT https://upload.example")).length;
  const second = await copyItem(db2.deps(g2), it2[0]);
  const putsAfter = g2.calls.filter((c) => c.startsWith("PUT https://upload.example")).length;
  check(second === "copied" && putsAfter - putsBefore === 2, `the next run resumes from the saved offset (2 chunks, not 4): ${putsAfter - putsBefore}`);
  check(g2.calls.filter((c) => c.includes("createUploadSession")).length === 1, "the same upload session is reused");

  // 3. A file already at its path (finished before its result was saved) is checked, not replaced.
  const g3 = new FakeGraph();
  const it3 = [item("e", "1-identity-application/x/2/e.pdf", small.length)];
  const db3 = fakeDb(it3, new Map([["src/e", small]]));
  g3.files.set("1-identity-application/x/2/e.pdf", { bytes: new Uint8Array(small), id: "item-pre" });
  check(await copyItem(db3.deps(g3), it3[0]) === "copied" && !g3.calls.some((c) => c.startsWith("PUT")), "a copy already there with the same SHA-256 counts; nothing is written");
  const it3b = [item("f", "1-identity-application/x/2/f.pdf", small.length)];
  const db3b = fakeDb(it3b, new Map([["src/f", small]]));
  g3.files.set("1-identity-application/x/2/f.pdf", { bytes: bytesOf(small.length, 99), id: "item-other" });
  check(await copyItem(db3b.deps(g3), it3b[0]) === "failed" && g3.files.get("1-identity-application/x/2/f.pdf")!.id === "item-other", "a different file at the path is never overwritten (the copy fails)");

  // 4. A copy that reads back differently is not counted.
  const g4 = new FakeGraph(); g4.corruptReads = true;
  const it4 = [item("g", "4-finance-support/x/1/g.pdf", other.length)];
  const db4 = fakeDb(it4, new Map([["src/g", other]]));
  check(await copyItem(db4.deps(g4), it4[0]) === "failed" && it4[0].status !== "copied", "a copy whose SHA-256 differs when read back is not counted");
  check(String(db4.results.get("g")?.at(-1)?.error ?? "").includes("SHA-256"), "the failure says the SHA-256 check failed");

  // 5. Originals deleted or changed before copying.
  const g5 = new FakeGraph();
  const it5 = [item("h", "1-identity-application/x/3/h.pdf", 10), item("i", "2-coe-offers-signed-induction/x/3/i.pdf", 10, { sha256: "0".repeat(64) })];
  const db5 = fakeDb(it5, new Map([["src/h", null], ["src/i", small]]));
  check(await copyItem(db5.deps(g5), it5[0]) === "gone", "an original deleted before copying is marked, not copied");
  check(await copyItem(db5.deps(g5), it5[1]) === "gone", "an original changed since it was listed is left to its newer version");

  // 6. Read back for a restore: the bytes and SHA-256 of the backup copy equal the original.
  const back = await new SharePointTarget("token", "d1", graph.fetch).get(items.find((i) => i.id === "c")!.drive_item_id!);
  check(back.length === large.length && await sha256Hex(back) === await sha256Hex(large), "a restore reads back the exact original (size and SHA-256)");

  // 7. Errors carry no file names.
  const g7 = new FakeGraph(); g7.fetch = async () => new Response("{}", { status: 507 });
  const it7 = [item("j", "1-identity-application/x/4/j.pdf", 10)];
  const db7 = fakeDb(it7, new Map([["src/j", small]]));
  await copyItem(db7.deps(g7), it7[0]);
  const err = String(db7.results.get("j")?.at(-1)?.error ?? "");
  check(err.length > 0 && !err.includes("src/") && !err.includes("x/4"), `failure messages carry no paths: "${err}"`);
  check(new BackupError("x", "y") instanceof Error, "errors are BackupError");

  console.log(failures ? `\n${failures} check(s) failed.` : "\nDocument backup checks passed.");
  process.exit(failures ? 1 : 0);
}
void main();
