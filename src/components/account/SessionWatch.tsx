import { useEffect } from "react";
import { signedOutElsewhere } from "@/lib/accountPassword";
import { loginUrl } from "@/lib/loginRouting";
import { inSwitchView, returnToAdmin } from "@/lib/viewAs";

const EVERY = 5 * 60_000, AT_MOST = 30_000;

/** CHANGE-PASSWORD: a screen left open on another device (or in Skyline Desktop) goes to sign in once a password change has ended its session. */
// rule-policy: technical change-password 2026-12-24 owner (CHANGE-PASSWORD): how often an open screen asks whether it is still signed in; no configurable value.
export default function SessionWatch() {
  useEffect(() => {
    let last = Date.now(), live = true;
    const check = async () => {
      if (document.visibilityState === "hidden" || Date.now() - last < AT_MOST || !/^\/(admin|agency|staff)(\/|$)/.test(window.location.pathname)) return;
      last = Date.now();
      if (!(await signedOutElsewhere().catch(() => false)) || !live) return;
      if (inSwitchView()) { await returnToAdmin(); return; }
      window.location.assign(loginUrl(window.location.pathname + window.location.search, true));
    };
    const run = () => { void check(); };
    const timer = window.setInterval(run, EVERY);
    window.addEventListener("focus", run); document.addEventListener("visibilitychange", run);
    return () => { live = false; window.clearInterval(timer); window.removeEventListener("focus", run); document.removeEventListener("visibilitychange", run); };
  }, []);
  return null;
}
