// ONE-PUNCH (owner 2026-12-24): when a staff member asks for their own data, an Admin downloads that person's activity and screenshots for a period as one
// file. The database checks the Admin and logs the export; every screenshot in it is logged as opened too.
// rule-policy: technical one-punch 2026-12-24 owner (ONE-PUNCH): file layout; who may export is decided in the database.
import { useState } from "react";
import { Modal } from "@/components/hr/HrDrawer";
import { Button, Field, TextInput } from "@/pages/admin/components/ui";
import { exportRecords, openShots, type RecordsExport } from "@/lib/attendance";
import { addDays, fmtTime, instantToZoned } from "@/lib/hrTime";

const cell = (v: unknown) => { const s = String(v ?? ""); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
const csv = (rows: unknown[][]) => `\uFEFF${rows.map((r) => r.map(cell).join(",")).join("\r\n")}\r\n`;
const stamp = (iso: string, zone: string) => instantToZoned(iso, zone).slice(0, 16).replace("T", " ");

async function build(x: RecordsExport, onStep: (text: string) => void): Promise<{ file: Blob; missing: number }> {
  const { strToU8, zipSync } = await import("fflate"), files: Record<string, Uint8Array> = {};
  files["days.csv"] = strToU8(csv([["Date", "Punch in", "Punch out", "Breaks (min)", "Worked (min)", "Active (min)", "Idle (min)", "Activity %"], ...x.days.map((d) => [d.date, fmtTime(d.firstIn, x.timeZone), fmtTime(d.lastOut, x.timeZone), d.breakMinutes, d.netMinutes, d.activeMinutes, d.idleMinutes, d.activityPercent])]));
  files["activity.csv"] = strToU8(csv([["From", "To", "Active or idle"], ...x.activity.map((a) => [stamp(a.from, x.timeZone), stamp(a.to, x.timeZone), a.kind])]));
  let missing = 0;
  for (let i = 0; i < x.shots.length; i += 16) {
    onStep(`Screenshots ${i} of ${x.shots.length}…`);
    const part = x.shots.slice(i, i + 16);
    const links = await openShots(part.map((s) => s.id));
    await Promise.all(part.map(async (s) => {
      const url = links.get(s.id), answer = url ? await fetch(url).catch(() => null) : null;
      if (!answer?.ok) { missing += 1; return; }
      files[`screenshots/${instantToZoned(s.at, x.timeZone).slice(0, 19).replace("T", "_").replace(/:/g, "-")}_screen${s.screen}_${s.id.slice(0, 4)}.jpg`] = new Uint8Array(await answer.arrayBuffer());
    }));
  }
  return { file: new Blob([zipSync(files, { level: 0 }).slice().buffer as ArrayBuffer], { type: "application/zip" }), missing };
}

export default function ExportRecords({ profileId, name, today }: { profileId: string; name: string; today: string }) {
  const [open, setOpen] = useState(false);
  const [from, setFrom] = useState(addDays(today, -6));
  const [to, setTo] = useState(today);
  const [step, setStep] = useState("");
  const [error, setError] = useState("");
  const [done, setDone] = useState("");
  const run = async () => {
    setError(""); setDone(""); setStep("Collecting…");
    try {
      const x = await exportRecords(profileId, from, to), { file, missing } = await build(x, setStep), url = URL.createObjectURL(file), a = document.createElement("a");
      a.href = url; a.download = `${name.replace(/[^\p{L}\p{N}]+/gu, "-")}-${from}-to-${to}.zip`; a.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
      setDone(`${x.days.length} day${x.days.length === 1 ? "" : "s"} and ${x.shots.length - missing} screenshot${x.shots.length - missing === 1 ? "" : "s"} saved.${missing ? ` ${missing} could not be opened: export again.` : ""}`);
    } catch (e) { setError(e instanceof Error ? e.message : "The export did not work. Please try again."); } finally { setStep(""); }
  };
  return <>
    <Button size="sm" variant="outline" icon="ri-download-2-line" onClick={() => { setDone(""); setError(""); setOpen(true); }} data-testid="export-records">Export this person's records</Button>
    <Modal open={open} title={`Export records of ${name}`} onClose={() => setOpen(false)}
      footer={<><Button variant="outline" onClick={() => setOpen(false)}>Close</Button><Button disabled={!!step || !from || !to} onClick={() => void run()} data-testid="export-run">{step || "Download"}</Button></>}>
      <p className="text-sm text-foreground-700">Use this when a staff member asks for their own data. The file holds their days, activity and screenshots for the period. The export is logged.</p>
      <div className="mt-4 grid max-w-md grid-cols-2 gap-3"><Field label="From"><TextInput type="date" value={from} max={to} onChange={(e) => setFrom(e.target.value)} data-testid="export-from" /></Field><Field label="To (up to 31 days)"><TextInput type="date" value={to} min={from} max={today} onChange={(e) => setTo(e.target.value)} /></Field></div>
      {done ? <p role="status" className="mt-4 text-sm text-foreground-900" data-testid="export-done">{done}</p> : null}
      {error ? <p role="alert" className="mt-4 text-sm text-foreground-950">{error}</p> : null}
    </Modal>
  </>;
}
