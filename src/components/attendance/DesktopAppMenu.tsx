// SKYLINE-DESKTOP (owner 2026-12-24): "Get the desktop app" in the staff and admin menus, on computers only (a phone keeps "Install app"), and only while an Admin
// has the download link on. Students and agencies never see it: the server answers staff only.
// rule-policy: technical skyline-desktop 2026-12-24 owner (SKYLINE-DESKTOP): menu item and drawer layout; the switch is in Settings › Attendance.
import { brandText } from "@/lib/brandText";
import { useCallback, useEffect, useState } from "react";
import { Modal } from "@/components/hr/HrDrawer";
import { Button } from "@/pages/admin/components/ui";
import { downloadApp, mb, releaseInfo, type ReleaseInfo } from "@/lib/attendance";
import { useDataChanged } from "@/lib/liveData";

export default function DesktopAppMenu({ info }: { info: ReleaseInfo }) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const r = info.release;
  const download = async () => {
    setBusy(true); setError("");
    try { window.location.assign(await downloadApp()); } catch (e) { setError(e instanceof Error ? e.message : "The download could not start."); } finally { setBusy(false); }
  };
  return <>
    <button type="button" onClick={() => setOpen(true)} data-testid="get-desktop-app" className="flex w-full cursor-pointer items-center gap-2.5 rounded-md px-3 py-2 text-left text-label font-medium text-foreground-950 transition-colors hover:bg-background-100">
      <i className="ri-computer-line text-lg" aria-hidden="true" />Get the desktop app</button>
    <Modal open={open} title={brandText("Skyline for Windows")} onClose={() => setOpen(false)}>
      {r ? <>
        <p className="text-sm text-foreground-700">Version {r.version} · {new Date(r.date).toLocaleDateString("en-AU", { timeZone: "Australia/Melbourne", day: "numeric", month: "long", year: "numeric" })} · {mb(r.bytes)}</p>
        {r.notes ? <p className="mt-1 text-sm text-foreground-600">{r.notes}</p> : null}
        <div className="mt-4"><Button icon="ri-download-2-line" disabled={busy} onClick={() => void download()} data-testid="download-app">{busy ? "Starting…" : "Download for Windows"}</Button></div>
        {error ? <p role="alert" className="mt-2 text-sm text-foreground-950">{error}</p> : null}
        <h3 className="mt-6 text-sm font-semibold text-foreground-950">Install it</h3>
        <ol className="mt-2 list-decimal space-y-1 pl-5 text-sm text-foreground-700"><li>Open the downloaded file. If Windows shows a blue message, choose More info, then Run anyway.</li><li>{brandText("Follow the steps. Skyline opens when it is done.")}</li><li>Sign in as you do here.</li><li>{brandText("Skyline starts with Windows and stays next to the clock. Punch in with the office QR code, there or on this website, and it starts by itself.")}</li></ol>
      </> : <p className="text-sm text-foreground-700" data-testid="app-not-available">Not available yet.</p>}
    </Modal>
  </>;
}
