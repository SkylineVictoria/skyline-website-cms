// PHONE-APP (owner 2026-12-19): "Install app" in the portal menu, and a one-line hint on phones until it is installed or dismissed.
// Owner 2026-12-19 ("from ui only u must install"): on Android the button is always there; it opens Chrome's own Install dialog when
// Chrome offers it, else it shows Chrome's two steps right under it. A website cannot install itself without that confirmation.
// rule-policy: technical phone-app 2026-12-19 owner (PHONE-APP): installable app shell and install hint; no configurable value.
import { brandText } from "@/lib/brandText";
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { canOfferInstall, installApp, isAndroid, isIos, onInstallChange, runningAsApp } from "@/lib/phoneApp";
import { appButtons, thisDevice } from "@/lib/device";
import { inDesktopApp } from "@/lib/desktopApp";
import DesktopAppMenu from "@/components/attendance/DesktopAppMenu";
import { useDesktopApp } from "@/lib/useDesktopApp";

const DISMISSED = "skyline-install-hint-dismissed-2";

function useInstallState() {
  const [, setTick] = useState(0);
  useEffect(() => onInstallChange(() => setTick((n) => n + 1)), []);
  const installed = runningAsApp();
  const offer = canOfferInstall();
  const ios = isIos();
  const android = isAndroid();
  return { show: !installed && !inDesktopApp() && thisDevice() === "handheld" && (offer || ios || android), offer, ios, android, installed };
}

/** What to do when the browser gives no one-tap install: the steps for this phone. */
function Steps({ ios }: { ios: boolean }) {
  if (ios) return <span>In Safari tap <i className="ri-share-box-line align-middle" aria-label="Share" /> <b>Share</b>, then <b>Add to Home Screen</b>, then <b>Add</b>.</span>;
  return <span>In Chrome tap <b>⋮</b> (top right), then <b>Install app</b> (or <b>Add to Home screen</b>), then <b>Install</b>. Opened from WhatsApp or email? Open this page in Chrome first.</span>;
}

/** Tapping Install: Chrome's own dialog when it is offered, else the steps. Returns true when the steps should show. */
async function tapInstall(offer: boolean): Promise<boolean> {
  if (!offer) return true;
  await installApp();
  return false;
}

/** A menu entry: Install app (the browser's own dialog), or the steps for this phone. */
function InstallAppMenuItem() {
  const { show, offer, ios } = useInstallState();
  const [steps, setSteps] = useState(false);
  if (!show) return null;
  return <div className="mb-1">
    <button type="button" data-testid="install-app"
      onClick={() => { if (steps) { setSteps(false); return; } void tapInstall(offer).then(setSteps); }}
      className="flex w-full cursor-pointer items-center gap-2.5 rounded-md px-3 py-2 text-left text-label font-medium text-primary-700 transition-colors hover:bg-primary-50">
      <i className="ri-smartphone-line text-lg" aria-hidden="true" />Install app on this phone
    </button>
    {steps ? <p className="px-3 pb-1 text-xs text-foreground-600" data-testid="install-app-steps"><Steps ios={ios} /></p> : null}
  </div>;
}

const ITEM = "flex w-full cursor-pointer items-center gap-2.5 rounded-md px-3 py-2 text-left text-label font-medium transition-colors";
/** INSTALL-BUTTON (owner 2026-12-24): the app buttons at the bottom of a menu. A phone or tablet gets "Install app on this phone"; a computer gets one install
 *  button at most: "Get the desktop app" for staff while its download is on, else "Install Skyline on this computer" when the browser offers it. `staff`: ask for
 *  the desktop app (the server answers staff and Admins only); an Admin sees "Desktop app: off" while it is off. */
export function AppMenuItems({ staff = false }: { staff?: boolean }) {
  const { offer, ios, android, installed } = useInstallState();
  const device = thisDevice(), info = useDesktopApp(staff && device === "computer" && !inDesktopApp());
  const shown = appButtons({ device, inDesktopApp: inDesktopApp(), installed, offer, phone: offer || ios || android, desktop: !staff ? null : info && { on: info.on, admin: "release" in info } });
  return <>
    {shown.includes("phone") ? <InstallAppMenuItem /> : null}
    {shown.includes("computer") ? <button type="button" data-testid="install-computer" onClick={() => void installApp()} className={`${ITEM} text-primary-700 hover:bg-primary-50`}><i className="ri-computer-line text-lg" aria-hidden="true" />{brandText("Install Skyline on this computer")}</button> : null}
    {shown.includes("desktop") && info ? <DesktopAppMenu info={info} /> : null}
    {shown.includes("desktop-off") ? <Link to="/admin/settings/attendance?tab=app" data-testid="desktop-app-off" className={`${ITEM} text-foreground-500 hover:bg-background-100`}><i className="ri-computer-line text-lg" aria-hidden="true" />Desktop app: off</Link> : null}
  </>;
}

/** On a phone: a slim bar above the page with an Install button until the app is installed or the person closes it. */
export function InstallAppHint() {
  const { show, offer, ios } = useInstallState();
  const [steps, setSteps] = useState(false);
  const [dismissed, setDismissed] = useState(() => { try { return localStorage.getItem(DISMISSED) === "1"; } catch { return false; } });
  if (!show || dismissed) return null;
  const close = () => { setDismissed(true); try { localStorage.setItem(DISMISSED, "1"); } catch { /* storage blocked: hidden for this visit */ } };
  return <div className="border-b border-primary-100 bg-primary-50 px-4 py-2 text-sm text-foreground-800 md:hidden" data-testid="install-app-hint">
    <div className="flex items-center gap-3">
      <i className="ri-smartphone-line text-lg text-primary-600" aria-hidden="true" />
      <div className="min-w-0 flex-1">Get the Skyline app on this phone.</div>
      {!steps ? <button type="button" onClick={() => void tapInstall(offer).then(setSteps)} data-testid="install-app-hint-install"
        className="min-h-[36px] shrink-0 rounded-md bg-primary-600 px-3 text-sm font-semibold text-white">Install</button> : null}
      <button type="button" onClick={close} aria-label="Hide" className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md text-foreground-500 hover:bg-primary-100">
        <i className="ri-close-line text-lg" aria-hidden="true" />
      </button>
    </div>
    {steps ? <p className="mt-1 pl-8 text-xs text-foreground-700" data-testid="install-app-hint-steps"><Steps ios={ios} /></p> : null}
  </div>;
}
