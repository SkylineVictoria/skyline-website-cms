import { useCallback } from "react";
import { useSearchParams } from "react-router-dom";
import { DeletedDrawer, VersionsDrawer, type HistoryKind } from "@/pages/admin/components/TemplateHistory";

// TEMPLATE-HISTORY: opens a kind's Versions / Deleted drawer over the current screen.
/** The Versions and Deleted drawers of one kind; the open one is in the address (?history=<id> / ?history=deleted). */
export function useTemplateHistory(kind: HistoryKind, onRestored: (message: string) => void) {
  const [params, setParams] = useSearchParams();
  const key = `${kind}-history`;
  const open = params.get(key);
  const show = useCallback((id: string | null) => setParams((p) => { const n = new URLSearchParams(p); if (id) n.set(key, id); else n.delete(key); return n; }, { replace: !id }), [key, setParams]);
  const drawer = !open ? null : open === "deleted"
    ? <DeletedDrawer kind={kind} onClose={() => show(null)} onRestored={onRestored} />
    : <VersionsDrawer kind={kind} templateId={open} onClose={() => show(null)} onRestored={onRestored} />;
  return { openVersions: (id: string) => show(id), openDeleted: () => show("deleted"), drawer };
}

