// INSTALL-BUTTON (owner 2026-12-24): is the desktop app download on for this person?
// rule-policy: technical install-button 2026-12-24 owner (INSTALL-BUTTON): reads the switch; the database decides who may download.
import { useCallback, useEffect, useState } from "react";
import { releaseInfo, type ReleaseInfo } from "@/lib/attendance";
import { useDataChanged } from "@/lib/liveData";

/** The download as the server answers it: undefined while asking, null when it is not for this person (or not asked). */
export function useDesktopApp(ask: boolean): ReleaseInfo | null | undefined {
  const [info, setInfo] = useState<ReleaseInfo | null | undefined>(ask ? undefined : null);
  const load = useCallback(() => { if (ask) void releaseInfo().then(setInfo, () => setInfo(null)); else setInfo(null); }, [ask]);
  useEffect(load, [load]);
  useDataChanged(load);
  return info;
}
