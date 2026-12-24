// SKYLINE-DESKTOP (owner 2026-12-24): "Get the desktop app" in the staff menu, on computers only (a phone keeps "Install app"), and only while an Admin
// has the download link on. Students and agencies never see it: the server answers staff only.
// rule-policy: technical skyline-desktop 2026-12-24 owner (SKYLINE-DESKTOP): menu item and drawer layout; the switch is in Settings › Attendance.
import { useEffect, useState } from "react";
import { Button, Modal } from "@/pages/admin/components/ui";
import LoadingState from "@/components/ui/LoadingState";
import { downloadApp, mb, releaseInfo, type ReleaseInfo } from "@/lib/attendance";
import { inDesktopApp } from "@/lib/desktopApp";
import { useDataChanged } from "@/lib/liveData";
import NoticeText from "./NoticeText";

const isComputer = () => typeof window !== "undefined" && /Windows|Macintosh|Linux x86/.test(navigator.userAgent) && !window.matchMedia("(pointer: coarse) and (max-width: 1100px)").matches;
export default function DesktopAppMenu() {
  const [info, setInfo] = useState<ReleaseInfo | null>(null);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const offer = isComputer() && !inDesktopApp();
  const load = () => { if (offer) void releaseInfo().then(setInfo, () => setInfo(null)); };
  // eslint-disable-next-line react-hooks/exhaustive-deps -- once; useDataChanged loads it again
  useEffect(load, []);
  useDataChanged(load);
  if (!offer || !info?.on) return null;
  const r = info.release;
  const download = async () => {
    setBusy(true); setError("");
    try { window.location.assign(await downloadApp()); } catch (e) { setError(e instanceof Error ? e.message : "The download could not start."); } finally { setBusy(false); }
  };
  return <>
    <button type="button" onClick={() => setOpen(true)} data-testid="get-desktop-app" className="flex w-full cursor-pointer items-center gap-2.5 rounded-md px-3 py-2 text-left text-label font-medium text-primary-700 transition-colors hover:bg-primary-50">
      <i className="ri-computer-line text-lg" aria-hidden="true" />Get the desktop app</button>
    <Modal open={open} title="Skyline for Windows" onClose={() => setOpen(false)}>
      {!info ? <LoadingState variant="spinner" /> : r ? <>
        <p className="text-sm text-foreground-700">Version {r.version} · {new Date(r.date).toLocaleDateString("en-AU", { timeZone: "Australia/Melbourne", day: "numeric", month: "long", year: "numeric" })} · {mb(r.bytes)}</p>
        {r.notes ? <p className="mt-1 text-sm text-foreground-600">{r.notes}</p> : null}
        <div className="mt-4"><Button icon="ri-download-2-line" disabled={busy} onClick={() => void download()} data-testid="download-app">{busy ? "Starting…" : "Download for Windows"}</Button></div>
        {error ? <p role="alert" className="mt-2 text-sm text-primary-800">{error}</p> : null}
        <h3 className="mt-6 text-sm font-semibold text-foreground-950">Install it</h3>
        <ol className="mt-2 list-decimal space-y-1 pl-5 text-sm text-foreground-700"><li>Open the downloaded file. If Windows shows a blue message, choose More info, then Run anyway.</li><li>Follow the steps. Skyline opens when it is done.</li><li>Sign in as you do here. Read what is recorded and accept it.</li><li>Skyline stays next to the clock. Punch in and out from there or from this website.</li></ol>
      </> : <p className="text-sm text-foreground-700" data-testid="app-not-available">Not available yet.</p>}
      <h3 className="mb-2 mt-6 text-sm font-semibold text-foreground-950">What is recorded</h3>
      <NoticeText lines={info.notice ?? []} />
    </Modal>
  </>;
}
