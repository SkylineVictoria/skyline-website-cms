import { useState } from "react";
import { Button, Card } from "@/pages/admin/components/ui";
import Drawer from "@/components/ui/Drawer";
import { messageOf, social, useSocialState, type SocialState } from "./api";

/** SOCIAL: the one on / off switch of the module, for an Admin, in Website Settings. */
export default function SocialSwitchCard() {
  const state = useSocialState();
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  if (!state?.canSwitch) return null;
  const go = async () => {
    setBusy(true); setError("");
    try { await social<SocialState>("social_switch", { p_on: !state.on }, true); setAsking(false); } catch (e) { setError(messageOf(e)); } finally { setBusy(false); }
  };
  return <Card className="p-5 xl:col-span-2">
    <div className="flex flex-wrap items-center justify-between gap-3" data-testid="social-switch">
      <div><h2 className="font-heading text-base font-semibold text-foreground-950">Social posts module: {state.on ? "On" : "Off"}</h2>
        {/* // rule-policy: technical social 2026-12-23 owner (SOCIAL): words, limits and display of the Social module, or a check the rules list names; no configurable value. */}
        <p className="mt-1 text-sm text-foreground-500">{state.on ? "Admins and the Social team see it under Website › Social." : "Nobody sees it and nothing can be posted."}</p></div>
      <Button variant={state.on ? "outline" : "primary"} data-testid="social-switch-open" onClick={() => setAsking(true)}>{state.on ? "Turn off" : "Turn on"}</Button>
    </div>
    {asking ? <Drawer title={state.on ? "Turn Social off?" : "Turn Social on?"} width="narrow" testId="social-switch-drawer" onClose={() => { if (!busy) setAsking(false); }}
      actions={<Button disabled={busy} data-testid="social-switch-confirm" onClick={() => void go()}>{busy ? "Saving…" : state.on ? "Turn off" : "Turn on"}</Button>}>
      {/* // rule-policy: technical social 2026-12-23 owner (SOCIAL): words, limits and display of the Social module, or a check the rules list names; no configurable value. */}
      <div className="space-y-3 py-4 text-sm"><p>{state.on ? "It leaves the menu for everyone, and waiting posts do not go out. Nothing is deleted." : "Admins and the people you add to the Social team will see it in the menu."}</p>
        {error ? <p role="alert" className="text-red-700">{error}</p> : null}</div></Drawer> : null}
  </Card>;
}
