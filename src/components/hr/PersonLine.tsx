// HR-HOURS-DESK (owner 2026-12-25: "Show an email or staff ID under every name so two people with the same name can be told apart"): the line under a name.
// The addresses are read once for the screen (only of the people the signed-in person looks after); the line keeps its height while they load.
// rule-policy: technical hr-hours-desk 2026-12-25 owner (HR-HOURS-DESK): what a name shows; no configurable value.
import { useEffect, useSyncExternalStore } from "react";
import { personIds } from "@/lib/hrmsApi";

type Ids = Record<string, [string, string | null]>;
let ids: Ids | null = null, busy = false;
const heard = new Set<() => void>(), asked = new Set<string>(); // each unknown person is asked for once
function read() {
  if (busy) return;
  busy = true;
  void personIds().then((r) => { ids = r; heard.forEach((f) => f()); }, () => undefined).finally(() => { busy = false; });
}
const listen = (f: () => void) => { heard.add(f); return () => { heard.delete(f); }; };

/** The email of a person, or their staff ID when there is no email. */
function usePersonId(profileId: string | null | undefined): string {
  const known = useSyncExternalStore(listen, () => ids);
  const missing = !!profileId && !known?.[profileId];
  useEffect(() => { if (missing && profileId && !asked.has(profileId)) { asked.add(profileId); read(); } }, [missing, profileId]);
  const [email, number] = (profileId && known?.[profileId]) || ["", null];
  return email || (number ? `Staff ID ${number}` : "");
}
export default function PersonLine({ profileId, text }: { profileId?: string | null; /** Known already. */ text?: string | null }) {
  const read = usePersonId(text ? null : profileId), line = text || read;
  return <span className="block min-h-4 truncate text-xs font-normal text-foreground-600" title={line} data-testid="person-line">{line || "\u00a0"}</span>;
}
