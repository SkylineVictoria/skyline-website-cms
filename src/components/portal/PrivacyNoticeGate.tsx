import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { supabase } from "@/pages/admin/lib/supabase";

/**
 * AVETMISS-81-READINESS (owner 2026-12-09): the NCVER privacy notice for a student who has not acknowledged its current version
 * (students imported from aXcelerate never saw it on an application). Shown once on the student portal; "I have read this notice"
 * records the version, its hash, the time and the browser (portal_privacy_acknowledge). A failed read shows nothing.
 */
interface Notice { needed: boolean; version?: string; title?: string; body?: string }

export function PrivacyNoticeGate() {
  const [notice, setNotice] = useState<Notice | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    let live = true;
    void supabase.rpc("portal_privacy_notice").then(({ data, error: e }) => { if (live && !e && data) setNotice(data as Notice); });
    return () => { live = false; };
  }, []);
  if (!notice?.needed || !notice.version) return null;
  const acknowledge = async () => {
    setBusy(true); setError("");
    const { error: e } = await supabase.rpc("portal_privacy_acknowledge", { p_version: notice.version, p_user_agent: navigator.userAgent.slice(0, 500) });
    setBusy(false);
    if (e) setError(e.message); else setNotice({ needed: false });
  };
  // above every drawer: an application opened from its link lay over the notice, so its button could not be pressed
  return createPortal(<div className="popup-drawer fixed inset-0 z-[115] flex items-center justify-center bg-black/40 p-4" role="dialog" aria-modal="true" aria-labelledby="privacy-notice-title" data-testid="privacy-notice">
    <div className="flex max-h-[90vh] w-full max-w-2xl flex-col rounded-xl bg-white shadow-xl">
      <h2 id="privacy-notice-title" className="border-b border-background-200 px-5 py-4 text-base font-semibold text-foreground-900">{notice.title || "Privacy notice"}</h2>
      <div className="overflow-y-auto whitespace-pre-line px-5 py-4 text-sm text-foreground-700">{notice.body}</div>
      {error ? <p role="alert" className="mx-5 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p> : null}
      <div className="flex justify-end border-t border-background-200 px-5 py-3">
        <button type="button" className="rounded-lg bg-primary-600 px-4 py-2 text-sm font-semibold text-white hover:bg-primary-700 disabled:opacity-50" disabled={busy} onClick={() => void acknowledge()}>
          {busy ? "Saving…" : "I have read this notice"}
        </button>
      </div>
    </div>
  </div>, document.body);
}
