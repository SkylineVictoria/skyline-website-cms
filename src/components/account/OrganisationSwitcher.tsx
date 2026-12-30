import { useEffect, useState } from "react";
import { myOrganisations, openOrganisation, type Organisation } from "@/lib/accountPassword";
import { flushPortalBeforeSwitch } from "@/lib/portalScope";

/** MULTI-TENANT: the other organisations this person belongs to, in the user menu. Nothing shows for a person with one organisation. */
export default function OrganisationSwitcher() {
  const [list, setList] = useState<Organisation[]>([]);
  const [opening, setOpening] = useState("");
  const [error, setError] = useState("");
  useEffect(() => { let on = true; void myOrganisations().then((l) => { if (on) setList(l.filter((o) => !o.here)); }); return () => { on = false; }; }, []);
  if (!list.length) return null;
  const open = async (o: Organisation) => {
    setOpening(o.id); setError("");
    try { await flushPortalBeforeSwitch(); setError(await openOrganisation(o.id) ?? ""); }
    catch { setError("Save your changes first, then try again."); }
    setOpening("");
  };
  return (
    <div className="border-b border-background-200 px-3 py-2.5" data-testid="organisation-switcher">
      <p className="mb-1.5 text-xs font-medium text-foreground-600">Open another organisation</p>
      {list.map((o) => (
        <button key={o.id} type="button" disabled={opening !== ""} onClick={() => void open(o)}
          className="flex w-full items-center gap-2 rounded px-1.5 py-1.5 text-left text-label text-foreground-800 hover:bg-background-100 disabled:opacity-60">
          {o.logo ? <img src={o.logo} alt="" className="h-5 w-5 rounded object-contain" /> : <i className="ri-building-2-line text-base" aria-hidden="true" />}
          <span className="min-w-0 flex-1 truncate">{opening === o.id ? "Opening…" : o.name}</span>
        </button>
      ))}
      {error ? <p role="alert" className="mt-1.5 text-xs text-primary-800">{error}</p> : null}
    </div>
  );
}
