import { brandText, rtoZone } from "@/lib/brandText";
import { useCallback, useEffect, useState } from "react";
import Drawer from "@/components/ui/Drawer";
import { useDataChanged, useKept } from "@/lib/liveData";
import { supabase } from "@/pages/admin/lib/supabase";
import { PageHeader } from "@/pages/admin/components/ui";

/**
 * SHAREPOINT-BACKUP (owner 2026-12-22, PRISMS-SECURITY part 3): Settings › Backups. Last run, files copied per group, failures, Back up now,
 * the SharePoint site and data-location confirmation, restore / download one file, full restore, and the mapping list (backup file ->
 * record) as a CSV. The database decides everything (document_backup_*); copying real documents stays off until the owner approves.
 */
interface Run { id: string; trigger: string; status: string; started_at: string; finished_at: string | null; discovered: number; copied: number; failed: number; bytes: number; error: string | null }
interface Overview {
  settings: { enabled: boolean; mode: "samples" | "all"; siteUrl: string | null; siteConnected: boolean; locationConfirmed: boolean; locationNote: string | null; locationConfirmedBy: string | null; locationConfirmedAt: string | null; runRequestedAt: string | null; updatedBy: string | null; updatedAt: string };
  lastRun: Run | null; lastOk: string | null; runs: Run[];
  groups: { group: string; copied: number; waiting: number; failed: number; bytes: number }[];
  failures: { id: string; targetPath: string; error: string | null; attempts: number }[];
  restores: { at: string; kind: string; by: string | null; reason: string; result: string; targetPath: string }[];
  space?: { total: number | null; used: number | null; checkedAt: string | null; fullSince: string | null; percent: number | null };
  growth?: { month: string; files: number; bytes: number; videoBytes: number }[];
  video?: { files: number; bytes: number }; videoWaiting?: { files: number; bytes: number };
  secret?: { expiresOn: string | null; daysLeft: number | null };
  retentionCheck?: { at: string; recoverable: boolean; where?: "hold" | "recycle-bin" | null; copiedOk: boolean; lab?: boolean; reason?: string } | null;
}
// rule-policy: security sharepoint-backup 2026-12-22 owner (SHAREPOINT-BACKUP): document backup to SLIT's SharePoint site; rules in fixedRules (SHAREPOINT-BACKUP)
interface MapRow { id: string; targetPath: string; status: string; source: string; from: string; recordType: string; recordId: string | null; studentNumber: string | null; size: number | null; sha256: string | null; discoveredAt: string; copiedAt: string | null; originalGoneAt: string | null }
type Pending = { kind: "settings"; changes: Record<string, unknown>; title: string; text: string } | { kind: "file"; action: "restore" | "download"; row: MapRow } | { kind: "full" } | { kind: "retention" } | { kind: "sampleDelete"; row: MapRow };

const when = (v: string | null | undefined) => v ? new Date(v).toLocaleString("en-AU", { timeZone: rtoZone(), dateStyle: "medium", timeStyle: "short" }) : "never";
const mb = (n: number) => `${(n / 1048576).toFixed(1)} MB`;
const gb = (n: number) => `${(n / 1073741824).toFixed(1)} GB`;
const GROUP_NAMES: Record<string, string> = { "1": "Identity, visa and application documents", "2": "CoE, offer letters, signed forms, induction", "3": "Staff and signing documents",
  "4": "Finance and support files", "5": "Assessment evidence and marked copies", "6": "aXcelerate imports", "7": "Course files and templates", "8": "Other" };
const groupName = (slug: string) => slug.includes("samples") ? `Sample files (group ${slug[0]})` : `${slug[0]}. ${GROUP_NAMES[slug[0]] ?? slug}`;

// rule-policy: security sharepoint-backup 2026-12-22 owner (SHAREPOINT-BACKUP): admin screen; every limit and refusal is enforced in the database and the function.
export default function BackupsPage() {
  const [data, setData] = useState<Overview | null>(null);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [pending, setPending] = useState<Pending | null>(null);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [siteUrl, setSiteUrl] = useState("");
  const [secretDate, setSecretDate] = useState("");
  const [search, setSearch] = useState("");
  const [found, setFound] = useState<MapRow[] | null>(null);
  const fillSiteUrl = useKept(setSiteUrl);
  const load = useCallback(async (live = false) => {
    const { data: next, error: failed } = await supabase.rpc("document_backup_overview");
    if (failed) { setError(failed.message); return; }
    setError(""); setData(next as Overview); fillSiteUrl((next as Overview).settings.siteUrl ?? "", live);
  }, [fillSiteUrl]);
  useEffect(() => { void load(); }, [load]);
  useDataChanged(() => load(true)); // LIVE-DATA: reload when data changes; what is typed and not saved stays

  const open = (p: Pending) => { setPending(p); setReason(""); setMessage(""); };
  const callFunction = async (body: Record<string, unknown>) => {
    const { data: out, error: failed } = await supabase.functions.invoke("document-backup", { body });
    if (failed) {
      const ctx = (failed as { context?: Response }).context;
      const detail = ctx ? await ctx.clone().json().then((j: { error?: string }) => j.error).catch(() => null) : null;
      throw new Error(detail ?? failed.message);
    }
    return out as unknown;
  };
  const confirm = async () => {
    if (!pending) return;
    setBusy(true); setMessage("");
    try {
      if (pending.kind === "settings") {
        const { error: failed } = await supabase.rpc("document_backup_configure", { p_changes: pending.changes, p_reason: reason.trim() });
        if (failed) throw failed;
        setMessage("Saved.");
      } else if (pending.kind === "retention") {
        const out = await callFunction({ action: "retention_check", reason: reason.trim() }) as { recoverable: boolean; where: string | null; copiedOk: boolean };
        // rule-policy: security sharepoint-backup-space 2026-12-22 owner (SHAREPOINT-BACKUP-SPACE): backup site space, full-site stop and retention check; rules in fixedRules (SHAREPOINT-BACKUP-SPACE)
        setMessage(out.where === "hold" ? brandText("Recovery check passed: the sample file Skyline deleted is kept by a retention policy (Preservation Hold Library).")
          : out.where === "recycle-bin" ? brandText("Recovery check passed: the sample file Skyline deleted is in the site's recycle bin and can be recovered for up to 93 days.")
          // rule-policy: security sharepoint-backup-app 2026-12-22 owner (SHAREPOINT-BACKUP-APP): real-site sample test and the backup app; rules in fixedRules (SHAREPOINT-BACKUP-APP, SHAREPOINT-BACKUP-SPACE)
          : brandText("Recovery check: the sample file Skyline deleted was NOT found in the site's recycle bin. Ask SLIT's Microsoft 365 admin to check the site's recycle bin is switched on."));
      } else if (pending.kind === "sampleDelete") {
        await callFunction({ action: "sample_remove", itemId: pending.row.id, reason: reason.trim() });
        setMessage("The sample original was deleted. Back up now (or wait for the next run) so it shows as gone, then restore it.");
      } else if (pending.kind === "full") {
        const out = await callFunction({ action: "restore_missing", reason: reason.trim() }) as { restored: number; failed: number; remaining: number };
        setMessage(`Full restore: ${out.restored} file(s) put back, ${out.failed} failed${out.remaining ? `, more remain: run it again` : ""}.`);
      } else if (pending.action === "restore") {
        const out = await callFunction({ action: "restore", itemId: pending.row.id, reason: reason.trim() }) as { matches?: boolean; sha256?: string };
        setMessage(out.matches ? `The file is back at its original place; read back, its SHA-256 matches the backup (${(out.sha256 ?? "").slice(0, 12)}…).` : "The file was put back, but reading it back did not match: check it.");
      } else {
        const { data: blob, error: failed } = await supabase.functions.invoke("document-backup", { body: { action: "download", itemId: pending.row.id, reason: reason.trim() } });
        if (failed) throw failed;
        const url = URL.createObjectURL(blob as Blob);
        const a = document.createElement("a"); a.href = url; a.download = pending.row.targetPath.split("/").pop() ?? "backup"; a.click(); URL.revokeObjectURL(url);
        setMessage("Downloaded.");
      }
      setPending(null); void load();
    } catch (e) { setMessage((e as { message?: string }).message ?? "That did not work."); }
    finally { setBusy(false); }
  };
  const backUpNow = async () => {
    setBusy(true); setMessage("");
    const { error: failed } = await supabase.rpc("document_backup_request_run");
    setBusy(false);
    setMessage(failed ? failed.message : "Back up started; it continues in the background and this page updates.");
    void load();
  };
  const check = async () => {
    setBusy(true); setMessage("");
    try {
      const out = await callFunction({ action: "check" }) as { ok: boolean; problem?: string; dataLocation?: string | null; lab?: boolean };
      setMessage(out.ok ? (out.lab ? "Lab: the stand-in target is used." : `Connected to the site.${out.dataLocation ? ` Microsoft reports its data location as ${out.dataLocation}.` : " Microsoft does not report the data location for this site: confirm it in the Microsoft 365 admin center."}`) : out.problem ?? "Not connected.");
    } catch (e) { setMessage((e as { message?: string }).message ?? "Not connected."); }
    finally { setBusy(false); void load(); }
  };
  const sampleTest = async (action: "samples_make" | "isolation_check") => {
    setBusy(true); setMessage("");
    try {
      if (action === "samples_make") {
        const out = await callFunction({ action }) as { made: number };
        setMessage(`${out.made} sample files created (no personal data). Back up now to copy them.`);
      } else {
        const out = await callFunction({ action }) as { backupAppOk: boolean; skylineErpAccess: "blocked" | "siteOnly" | "open"; skylineErpRoles?: string[]; skylineErpTests?: Record<string, number>; skylineErpRefusedAll?: boolean; backupApp: { site: number; files: number }; skylineErp: { site?: number; files?: number; signIn?: string } };
        const erp = out.skylineErpAccess === "blocked" ? "blocked from the site and its files" : out.skylineErpAccess === "siteOnly" ? "can see the site's name and address but is refused its files" : "CAN READ THE SITE'S FILES";
        setMessage(`Backup app: ${out.backupAppOk ? "can open the site" : "CANNOT open the site"} (${out.backupApp.site} / ${out.backupApp.files}). Skyline_ERP: ${erp} (${out.skylineErp.signIn ?? `${out.skylineErp.site} / ${out.skylineErp.files}`}); its Microsoft Graph permissions: ${(out.skylineErpRoles ?? []).join(", ") || "none"}. File and site actions on a sample file: ${out.skylineErpRefusedAll ? "all refused" : `NOT ALL REFUSED (${Object.entries(out.skylineErpTests ?? {}).filter(([k, v]) => !k.startsWith("sample") && v < 400).map(([k]) => k).join(", ") || "not run"})`}.`);
      }
    } catch (e) { setMessage((e as { message?: string }).message ?? "That did not work."); }
    finally { setBusy(false); void load(); }
  };
  const find = async () => {
    // rule-policy: security sharepoint-backup 2026-12-22 owner (SHAREPOINT-BACKUP): document backup to SLIT's SharePoint site; rules in fixedRules (SHAREPOINT-BACKUP)
    const { data: rows, error: failed } = await supabase.rpc("document_backup_map", { p_after: null, p_limit: 5000 });
    if (failed) { setMessage(failed.message); return; }
    const term = search.trim().toLowerCase();
    setFound((rows as MapRow[]).filter((r) => !term || [r.studentNumber, r.recordId, r.id, r.targetPath].some((v) => v?.toLowerCase().includes(term))).slice(-50).reverse());
  };
  const exportMap = async () => {
    const rows: MapRow[] = []; let after: string | null = null;
    for (;;) {
      // rule-policy: security sharepoint-backup 2026-12-22 owner (SHAREPOINT-BACKUP): document backup to SLIT's SharePoint site; rules in fixedRules (SHAREPOINT-BACKUP)
      const { data: page, error: failed } = await supabase.rpc("document_backup_map", { p_after: after, p_limit: 5000 });
      if (failed) { setMessage(failed.message); return; }
      const list = page as MapRow[]; rows.push(...list);
      if (list.length < 5000) break; after = list[list.length - 1].discoveredAt;
    }
    // rule-policy: security sharepoint-backup 2026-12-22 owner (SHAREPOINT-BACKUP): document backup to SLIT's SharePoint site; rules in fixedRules (SHAREPOINT-BACKUP)
    const cols: (keyof MapRow)[] = ["id", "targetPath", "status", "source", "from", "recordType", "recordId", "studentNumber", "size", "sha256", "discoveredAt", "copiedAt", "originalGoneAt"];
    const csv = [cols.join(","), ...rows.map((r) => cols.map((c) => `"${String(r[c] ?? "").replace(/"/g, '""')}"`).join(","))].join("\n");
    const url = URL.createObjectURL(new Blob([csv], { type: "text/csv" }));
    const a = document.createElement("a"); a.href = url; a.download = "backup-map.csv"; a.click(); URL.revokeObjectURL(url);
  };

  if (error) return <div><PageHeader title="Backups" breadcrumb="Settings" /><p className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-900" role="alert">{error}</p></div>;
  if (!data) return <div><PageHeader title="Backups" breadcrumb="Settings" /><p className="text-sm text-foreground-600">Loading backups…</p></div>;
  const s = data.settings;
  const copied = data.groups.reduce((n, g) => n + g.copied, 0), waiting = data.groups.reduce((n, g) => n + g.waiting, 0), failedCount = data.groups.reduce((n, g) => n + g.failed, 0);
  const canSwitchOn = !!s.siteUrl;
  const canAll = s.locationConfirmed;
  return <div className="space-y-5" data-testid="backups-page">
    <PageHeader title="Backups" breadcrumb="Settings" description={brandText("A daily copy of every uploaded document and every document stored in the database, to SLIT's private SharePoint site.")}
      actions={<button type="button" disabled={busy || !s.enabled} title={s.enabled ? undefined : "Switch the backup on first"} onClick={() => void backUpNow()} data-testid="backup-now"
        /* // rule-policy: security sharepoint-backup 2026-12-22 owner (SHAREPOINT-BACKUP): document backup to SLIT's SharePoint site; rules in fixedRules (SHAREPOINT-BACKUP) */
        className="rounded-md bg-primary-600 px-4 py-2 text-sm font-semibold text-white disabled:cursor-not-allowed disabled:opacity-50">Back up now</button>} />
    {/* // rule-policy: technical tasks-removed 2026-12-30 owner (TASKS-REMOVED): the timed job was removed, to be defined again; display only. */}
    <p role="status" className="rounded-md border border-amber-300 bg-amber-50 p-2 text-sm text-amber-900" data-testid="backup-timer-off">The daily run and the warning emails are not running for now: their timed job was removed on 30 Dec 2026 until the flow is defined again. Press Back up now to make a copy.</p>
    {message ? <p className="rounded-md border border-background-300 bg-white px-3 py-2 text-sm" role="status">{message}</p> : null}

    <section className="grid gap-3 sm:grid-cols-4">
      {/* // rule-policy: security sharepoint-backup 2026-12-22 owner (SHAREPOINT-BACKUP): document backup to SLIT's SharePoint site; rules in fixedRules (SHAREPOINT-BACKUP) */}
      {[["Status", s.enabled ? (s.mode === "all" ? "On: all documents" : "On: sample files only") : "Off"], ["Last run", data.lastRun ? `${when(data.lastRun.started_at)} (${data.lastRun.status})` : "never"],
        ["Last run without problems", when(data.lastOk)], ["Files", `${copied} copied, ${waiting} waiting, ${failedCount} failed`]].map(([k, v]) =>
        <div key={k} className="rounded-lg border border-background-200 bg-white p-3 text-sm"><p className="text-xs uppercase text-foreground-600">{k}</p><p className="mt-1 font-semibold">{v}</p></div>)}
    </section>

    {/* // rule-policy: security sharepoint-backup-space 2026-12-22 owner (SHAREPOINT-BACKUP-SPACE): space used, monthly growth and video size; alerts at 70% and 90%; a full site stops the backup. */}
    <section className="rounded-lg border border-background-200 bg-white p-4 text-sm space-y-2" data-testid="backup-space">
      <h2 className="font-semibold">Space on the backup site</h2>
      {data.space?.total ? <>
        {/* // rule-policy: security sharepoint-backup-space 2026-12-22 owner (SHAREPOINT-BACKUP-SPACE): backup site space, full-site stop and retention check; rules in fixedRules (SHAREPOINT-BACKUP-SPACE) */}
        <p>{gb(data.space.used ?? 0)} of {gb(data.space.total)} used ({data.space.percent}%), checked {when(data.space.checkedAt)}. Admins are emailed at 70% and 90%.</p>
        <div className="h-2 w-full rounded bg-background-100"><div className={`h-2 rounded ${(data.space.percent ?? 0) >= 90 ? "bg-red-600" : (data.space.percent ?? 0) >= 70 ? "bg-amber-500" : "bg-primary-600"}`} style={{ width: `${Math.min(100, data.space.percent ?? 0)}%` }} /></div>
        {/* // rule-policy: security sharepoint-backup-space 2026-12-22 owner (SHAREPOINT-BACKUP-SPACE): backup site space, full-site stop and retention check; rules in fixedRules (SHAREPOINT-BACKUP-SPACE) */}
        {data.space.fullSince ? <p className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-red-900" role="alert">The site has been full since {when(data.space.fullSince)}{brandText(": no more files are copied and nothing was deleted. Ask SLIT's Microsoft 365 admin to raise the site's storage limit; the backup carries on by itself.")}</p> : null}
      </> : <p className="text-foreground-600">Not known yet: the first run reads the site's storage limit (set it to 100 GB in the SharePoint admin center).</p>}
      <p>Video: {data.video?.files ?? 0} file(s), {mb(data.video?.bytes ?? 0)} backed up{data.videoWaiting?.files ? `; ${data.videoWaiting.files} waiting (${mb(data.videoWaiting.bytes)})` : ""}.</p>
      {data.growth?.length ? <table className="min-w-full"><thead className="text-left text-xs uppercase text-foreground-600"><tr><th className="py-1">Month</th><th>Files copied</th><th>Added</th><th>Of which video</th></tr></thead>
        <tbody>{data.growth.map((g) => <tr key={g.month} className="border-t border-background-100"><td className="py-1">{g.month}</td><td>{g.files}</td><td>{mb(g.bytes)}</td><td>{mb(g.videoBytes)}</td></tr>)}</tbody></table> : null}
    </section>

    <section className="rounded-lg border border-background-200 bg-white p-4 text-sm space-y-2" data-testid="backup-retention">
      <h2 className="font-semibold">Protection against deletion</h2>
      {/* // rule-policy: security sharepoint-backup-space 2026-12-22 owner (SHAREPOINT-BACKUP-SPACE): backup site space, full-site stop and retention check; rules in fixedRules (SHAREPOINT-BACKUP-SPACE) */}
      <p>{brandText("A file deleted on the backup site, even with Skyline's own access, stays in the site's recycle bin and can be recovered for up to 93 days; after that it is gone for good. SLIT uses no retention policy for now. The check writes a sample file (no personal data), deletes it with Skyline's access and looks for it in the recycle bin.")}</p>
      <p>{data.retentionCheck ? <>Last check {when(data.retentionCheck.at)}: {data.retentionCheck.where === "hold" ? <span className="font-semibold text-green-800">the deleted sample is kept by a retention policy</span> : data.retentionCheck.where === "recycle-bin" ? <span className="font-semibold text-green-800">the deleted sample is in the recycle bin, recoverable for up to 93 days</span> : <span className="font-semibold text-red-800">the deleted sample is NOT recoverable</span>}{data.retentionCheck.lab ? " (lab)" : ""}.</> : "Not checked yet."}</p>
      <div className="flex flex-wrap gap-2">
        <button type="button" disabled={busy || !s.siteConnected} title={s.siteConnected ? undefined : "Check the connection to the site first"} className="rounded border border-background-300 px-3 py-2 disabled:opacity-50" onClick={() => open({ kind: "retention" })} data-testid="backup-retention-check">Run the recovery check</button>
        <button type="button" disabled={busy || !s.siteConnected} title={s.siteConnected ? undefined : "Check the connection to the site first"} className="rounded border border-background-300 px-3 py-2 disabled:opacity-50" onClick={() => void sampleTest("isolation_check")} data-testid="backup-isolation-check">Check that Skyline_ERP cannot open the site</button>
        {s.mode === "samples" ? <button type="button" disabled={busy} className="rounded border border-background-300 px-3 py-2 disabled:opacity-50" onClick={() => void sampleTest("samples_make")} data-testid="backup-samples-make">Create sample files</button> : null}
      </div>
    </section>

    <section className="rounded-lg border border-background-200 bg-white p-4 text-sm space-y-3">
      <h2 className="font-semibold">Set-up</h2>
      <div className="flex flex-wrap items-end gap-2">
        <label className="min-w-[18rem] flex-1"><span className="text-xs font-medium">SharePoint site address</span>
          <input className="mt-1 w-full rounded border border-background-300 p-2" value={siteUrl} placeholder={brandText("https://<tenant>.sharepoint.com/sites/SLIT-Backup")} onChange={(e) => setSiteUrl(e.target.value)} data-testid="backup-site-url" /></label>
        <button type="button" disabled={busy || siteUrl.trim() === (s.siteUrl ?? "")} className="rounded border border-background-300 px-3 py-2 disabled:opacity-50"
          onClick={() => open({ kind: "settings", changes: { siteUrl: siteUrl.trim() }, title: "Change the SharePoint site", text: "Backups go to this site from the next run. Copies already made stay where they are." })}>Save address</button>
        <button type="button" disabled={busy || !s.siteUrl} title={s.siteUrl ? undefined : "Save the site address first"} className="rounded border border-background-300 px-3 py-2 disabled:opacity-50" onClick={() => void check()} data-testid="backup-check">Check connection</button>
      </div>
      <p>{s.siteConnected ? "Connected to the site." : "Not connected yet."} Data location: {s.locationConfirmed ? <>confirmed as Australia by {s.locationConfirmedBy} on {when(s.locationConfirmedAt)} ({s.locationNote})</> : <span className="text-amber-800">not confirmed</span>}.
        {" "}<button type="button" className="font-semibold text-primary-700 underline" onClick={() => open({ kind: "settings", changes: { locationConfirmed: !s.locationConfirmed }, title: s.locationConfirmed ? "Withdraw the data-location confirmation" : "Confirm the data location is Australia",
          // rule-policy: security sharepoint-backup 2026-12-22 owner (SHAREPOINT-BACKUP): document backup to SLIT's SharePoint site; rules in fixedRules (SHAREPOINT-BACKUP)
          text: s.locationConfirmed ? "Copying real documents stops being allowed (the backup goes back to sample files)." : "Only confirm after checking Microsoft 365 admin center › Settings › Org settings › Organization profile › Data location shows Australia for SharePoint. Say how it was checked in the reason." })}>{s.locationConfirmed ? "Withdraw" : "Confirm"}</button></p>
      <div className="flex flex-wrap items-end gap-2" data-testid="backup-secret">
        <p className="w-full">Backup app secret: {data.secret?.expiresOn
          // rule-policy: security sharepoint-backup-secret 2026-12-22 owner (SHAREPOINT-BACKUP-SECRET): the backup app secret expiry date and its 30 and 7 day reminders; rules in fixedRules (SHAREPOINT-BACKUP-SECRET)
          ? <>expires on <span className={(data.secret.daysLeft ?? 0) <= 30 ? "font-semibold text-red-800" : "font-semibold"}>{new Date(`${data.secret.expiresOn}T00:00:00`).toLocaleDateString("en-AU", { day: "numeric", month: "short", year: "numeric" })}</span>
            {" "}({(data.secret.daysLeft ?? 0) < 0 ? "expired: the backup cannot sign in" : `${data.secret.daysLeft} days left`}). Admins are emailed 30 and 7 days before.</>
          : "expiry date not entered yet. Enter the date shown in Microsoft Entra (App registrations › Skyline Backup › Certificates & secrets)."}</p>
        <label className="text-sm">Expires on
          <input type="date" className="mt-1 block rounded border border-background-300 p-2" value={secretDate} onChange={(e) => setSecretDate(e.target.value)} data-testid="backup-secret-date" />
        </label>
        <button type="button" disabled={busy || !secretDate || secretDate === (data.secret?.expiresOn ?? "")} className="rounded border border-background-300 px-3 py-2 disabled:opacity-50"
          /* // rule-policy: security sharepoint-backup-secret 2026-12-22 owner (SHAREPOINT-BACKUP-SECRET): the backup app secret expiry date and its 30 and 7 day reminders; rules in fixedRules (SHAREPOINT-BACKUP-SECRET) */
          onClick={() => open({ kind: "settings", changes: { secretExpiresOn: secretDate }, title: "Backup app secret expiry date", text: brandText(`Admins are emailed 30 and 7 days before ${secretDate}. Enter a new date each time SLIT adds a new secret.`) })}
          data-testid="backup-secret-save">Save date</button>
      </div>
      <div className="flex flex-wrap gap-2">
        <button type="button" disabled={busy || (!s.enabled && !canSwitchOn)} title={!s.enabled && !canSwitchOn ? "Save the site address first" : undefined} data-testid="backup-toggle"
          className="rounded border border-background-300 px-3 py-2 disabled:opacity-50"
          onClick={() => open({ kind: "settings", changes: { enabled: !s.enabled }, title: s.enabled ? "Switch the backup off" : "Switch the backup on", text: s.enabled ? "No more copies are made; the copies already made stay." : `Runs daily from 02:00 Melbourne time and copies ${s.mode === "all" ? "all documents" : "the sample files only"}.` })}>{s.enabled ? "Switch off" : "Switch on"}</button>
        {/* // rule-policy: security sharepoint-backup-approval 2026-12-22 owner (SHAREPOINT-BACKUP): all documents only after the data location is confirmed (and the owner's approval). */}
        <button type="button" disabled={busy || (s.mode === "samples" && !canAll)} title={s.mode === "samples" && !canAll ? "Confirm the data location is Australia first" : undefined} data-testid="backup-mode"
          className="rounded border border-background-300 px-3 py-2 disabled:opacity-50"
          onClick={() => open({ kind: "settings", changes: { mode: s.mode === "all" ? "samples" : "all" }, title: s.mode === "all" ? "Copy sample files only" : "Copy all real documents",
            // rule-policy: security sharepoint-backup 2026-12-22 owner (SHAREPOINT-BACKUP): document backup to SLIT's SharePoint site; rules in fixedRules (SHAREPOINT-BACKUP)
            text: s.mode === "all" ? "Only the sample files are copied from now on." : "Every uploaded document and every document stored in the database is copied to the SharePoint site, starting with identity, visa and application documents. Only with the owner's approval." })}>
          {s.mode === "all" ? "Back to sample files only" : "Copy all real documents"}</button>
        {s.mode === "samples" && !canAll ? <span className="self-center text-xs text-foreground-600">Copying real documents unlocks after the data location is confirmed as Australia.</span> : null}
      </div>
    </section>

    <section className="rounded-lg border border-background-200 bg-white p-4 text-sm">
      <h2 className="font-semibold">By group (backup order)</h2>
      <table className="mt-2 min-w-full"><thead className="text-left text-xs uppercase text-foreground-600"><tr><th className="py-1">Group</th><th>Copied</th><th>Waiting</th><th>Failed</th><th>Size</th></tr></thead>
        <tbody>{data.groups.length ? data.groups.map((g) => <tr key={g.group} className="border-t border-background-100"><td className="py-1">{groupName(g.group)}</td><td>{g.copied}</td><td>{g.waiting}</td><td className={g.failed ? "text-red-800" : ""}>{g.failed}</td><td>{mb(g.bytes)}</td></tr>)
          : <tr><td colSpan={5} className="py-2 text-foreground-600">Nothing backed up yet.</td></tr>}</tbody></table>
    </section>

    {data.failures.length ? <section className="rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-900">
      <h2 className="font-semibold">Failures (retried up to 5 times)</h2>
      <ul className="mt-2 space-y-1">{data.failures.map((f) => <li key={f.id}><code className="text-xs">{f.targetPath}</code>: {f.error} ({f.attempts} attempt{f.attempts === 1 ? "" : "s"})</li>)}</ul>
    </section> : null}

    <section className="rounded-lg border border-background-200 bg-white p-4 text-sm space-y-2">
      <h2 className="font-semibold">Find a file, restore or download</h2>
      <div className="flex flex-wrap gap-2">
        <input className="min-w-[16rem] flex-1 rounded border border-background-300 p-2" placeholder="Student number, record ID or backup ID" value={search} onChange={(e) => setSearch(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") void find(); }} data-testid="backup-search" />
        <button type="button" className="rounded border border-background-300 px-3 py-2" onClick={() => void find()}>Find</button>
        <button type="button" className="rounded border border-background-300 px-3 py-2" onClick={() => void exportMap()} data-testid="backup-map">Download the file list (CSV)</button>
        <button type="button" disabled={busy || copied === 0} title={copied ? undefined : "Nothing backed up yet"} className="rounded border border-red-300 px-3 py-2 text-red-800 disabled:opacity-50" onClick={() => open({ kind: "full" })} data-testid="backup-full-restore">Full restore…</button>
      </div>
      {/* // rule-policy: security sharepoint-backup 2026-12-22 owner (SHAREPOINT-BACKUP): document backup to SLIT's SharePoint site; rules in fixedRules (SHAREPOINT-BACKUP) */}
      {found ? (found.length ? <table className="min-w-full"><thead className="text-left text-xs uppercase text-foreground-600"><tr><th className="py-1">Backup file</th><th>Record</th><th>Status</th><th /></tr></thead>
        <tbody>{found.map((r) => <tr key={r.id} className="border-t border-background-100"><td className="py-1"><code className="text-xs">{r.targetPath}</code></td><td>{r.studentNumber ?? r.recordId ?? "—"} <span className="text-xs text-foreground-600">({r.recordType})</span></td>
          {/* // rule-policy: security sharepoint-backup 2026-12-22 owner (SHAREPOINT-BACKUP): document backup to SLIT's SharePoint site; rules in fixedRules (SHAREPOINT-BACKUP) */}
          <td>{r.status}{r.originalGoneAt ? ", original gone" : ""}</td>
          <td className="space-x-2 text-right">
            {/* // rule-policy: security sharepoint-backup-restore 2026-12-22 owner (SHAREPOINT-BACKUP): restore only puts back a missing stored file; database documents are downloaded. */}
            <button type="button" disabled={r.status !== "copied" || r.source !== "storage" || !r.originalGoneAt} title={r.source !== "storage" ? "Stored in the database: download the copy" : !r.originalGoneAt ? "The original is still there" : undefined}
              className="rounded border border-background-300 px-2 py-1 text-xs disabled:opacity-50" onClick={() => open({ kind: "file", action: "restore", row: r })}>Restore</button>
            {/* // rule-policy: security sharepoint-backup 2026-12-22 owner (SHAREPOINT-BACKUP): document backup to SLIT's SharePoint site; rules in fixedRules (SHAREPOINT-BACKUP) */}
            <button type="button" disabled={r.status !== "copied"} className="rounded border border-background-300 px-2 py-1 text-xs disabled:opacity-50" onClick={() => open({ kind: "file", action: "download", row: r })}>Download</button>
            {s.mode === "samples" && r.from.startsWith("document-backup-samples/") && r.status === "copied" && !r.originalGoneAt ? <button type="button" className="rounded border border-red-300 px-2 py-1 text-xs text-red-800" onClick={() => open({ kind: "sampleDelete", row: r })} data-testid="backup-sample-delete">Delete original (sample)</button> : null}
          </td></tr>)}</tbody></table> : <p className="text-foreground-600">No backup file matches.</p>) : null}
    </section>

    <section className="rounded-lg border border-background-200 bg-white p-4 text-sm">
      <h2 className="font-semibold">Recent runs</h2>
      {/* // rule-policy: security sharepoint-backup 2026-12-22 owner (SHAREPOINT-BACKUP): document backup to SLIT's SharePoint site; rules in fixedRules (SHAREPOINT-BACKUP) */}
      <ul className="mt-2 space-y-1">{data.runs.length ? data.runs.map((r) => <li key={r.id}>{when(r.started_at)}: {r.trigger}, {r.status}, {r.copied} copied, {r.failed} failed, {mb(r.bytes)}{r.error ? ` (${r.error})` : ""}</li>) : <li className="text-foreground-600">No runs yet.</li>}</ul>
      {data.restores.length ? <><h2 className="mt-3 font-semibold">Restores and downloads</h2>
        <ul className="mt-2 space-y-1">{data.restores.map((r, i) => <li key={i}>{when(r.at)}: {r.kind} of <code className="text-xs">{r.targetPath}</code> by {r.by ?? "an admin"}: {r.result} ({r.reason})</li>)}</ul></> : null}
    </section>

    {pending ? <Drawer title={pending.kind === "settings" ? pending.title : pending.kind === "retention" ? "Recovery check" : pending.kind === "sampleDelete" ? "Delete a sample original" : pending.kind === "full" ? "Full restore" : pending.action === "restore" ? "Restore one file" : "Download one backup copy"} width="narrow" onClose={() => setPending(null)} testId="backup-drawer"
      actions={<button type="button" disabled={busy || reason.trim().length < 5} onClick={() => void confirm()} className="rounded bg-primary-600 px-3 py-1.5 font-semibold text-white disabled:opacity-50" data-testid="backup-confirm">{busy ? "Working…" : "Confirm"}</button>}>
      <div className="space-y-3 text-sm">
        <p>{pending.kind === "settings" ? pending.text : pending.kind === "sampleDelete"
          ? `Deletes the original of the sample file ${pending.row.targetPath} (sample data only) so the restore can be tested. Its backup copy is kept.`
          : pending.kind === "retention"
          ? brandText("Writes a sample file (no personal data) to the backup site, deletes it with Skyline's own access, and checks it can still be recovered. No backup copy is touched.")
          : pending.kind === "full"
          ? "Puts back the latest backup copy of every stored file whose original is missing, starting with identity, visa and application documents. Each copy is checked by SHA-256. Nothing that exists is replaced. Documents stored in the database are not written back: download their copies from Find a file."
          : pending.action === "restore" ? `Puts ${pending.row.targetPath} back at its original place, checked by SHA-256. Refused if the original is there.` : `Downloads ${pending.row.targetPath}, checked by SHA-256.`}</p>
        <label className="block"><span className="font-medium">Reason (kept in the log)</span>
          <textarea className="mt-1 w-full rounded border border-background-300 p-2" rows={3} value={reason} onChange={(e) => setReason(e.target.value)} data-testid="backup-reason" /></label>
        {reason.trim().length < 5 ? <p className="text-xs text-foreground-600">Give the reason (at least 5 characters) to unlock Confirm.</p> : null}
        {message ? <p className="text-red-800" role="alert">{message}</p> : null}
      </div>
    </Drawer> : null}
  </div>;
}
