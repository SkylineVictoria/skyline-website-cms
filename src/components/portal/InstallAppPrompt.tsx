// PHONE-APP (owner 2026-12-19): "Install app" in the portal menu, and a one-line hint on phones until it is installed or dismissed.
// rule-policy: technical phone-app 2026-12-19 owner (PHONE-APP): installable app shell and install hint; no configurable value.
import { useEffect, useState } from "react";
import { canOfferInstall, installApp, isIos, onInstallChange, runningAsApp } from "@/lib/phoneApp";

const DISMISSED = "skyline-install-hint-dismissed";

function useInstallState() {
  const [, setTick] = useState(0);
  useEffect(() => onInstallChange(() => setTick((n) => n + 1)), []);
  const installed = runningAsApp();
  const offer = canOfferInstall();
  const ios = isIos();
  return { show: !installed && (offer || ios), offer, ios };
}

function IosSteps() {
  return <span>Tap <i className="ri-share-box-line align-middle" aria-label="Share" /> Share, then <b>Add to Home Screen</b>.</span>;
}

/** A menu entry: Install app (the browser's own dialog), or on iPhone the two steps to add it to the home screen. */
export function InstallAppMenuItem() {
  const { show, offer, ios } = useInstallState();
  const [steps, setSteps] = useState(false);
  if (!show) return null;
  return <div className="mb-1">
    <button type="button" data-testid="install-app"
      onClick={() => { if (offer) void installApp(); else if (ios) setSteps((v) => !v); }}
      className="flex w-full cursor-pointer items-center gap-2.5 rounded-md px-3 py-2 text-left text-label font-medium text-primary-700 transition-colors hover:bg-primary-50">
      <i className="ri-smartphone-line text-lg" aria-hidden="true" />Install app on this phone
    </button>
    {steps ? <p className="px-3 pb-1 text-xs text-foreground-600"><IosSteps /></p> : null}
  </div>;
}

/** On a phone: a slim hint above the page until the app is installed or the person closes it. */
export function InstallAppHint() {
  const { show, offer, ios } = useInstallState();
  const [dismissed, setDismissed] = useState(() => { try { return localStorage.getItem(DISMISSED) === "1"; } catch { return false; } });
  if (!show || dismissed) return null;
  const close = () => { setDismissed(true); try { localStorage.setItem(DISMISSED, "1"); } catch { /* storage blocked: hidden for this visit */ } };
  return <div className="flex items-center gap-3 border-b border-primary-100 bg-primary-50 px-4 py-2 text-sm text-foreground-800 md:hidden" data-testid="install-app-hint">
    <i className="ri-smartphone-line text-lg text-primary-600" aria-hidden="true" />
    <div className="min-w-0 flex-1">{offer ? "Add this portal to your home screen." : ios ? <IosSteps /> : null}</div>
    {offer ? <button type="button" onClick={() => void installApp()} className="min-h-[36px] shrink-0 rounded-md bg-primary-600 px-3 text-sm font-semibold text-white">Install</button> : null}
    <button type="button" onClick={close} aria-label="Hide" className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md text-foreground-500 hover:bg-primary-100">
      <i className="ri-close-line text-lg" aria-hidden="true" />
    </button>
  </div>;
}
