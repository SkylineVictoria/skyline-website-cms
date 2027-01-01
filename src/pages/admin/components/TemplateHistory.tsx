import { rtoZone } from "@/lib/brandText";
import { useCallback, useEffect, useState } from "react";
import { Badge, Button, Modal } from "@/pages/admin/components/ui";
import { supabase } from "@/pages/admin/lib/supabase";
import { useDataChanged } from "@/lib/liveData";

// TEMPLATE-HISTORY (owner 2026-12-24: "push and finish remaining"): certificate, flyer and message templates keep every version
// (the database records each save and a deleted template's last version). Versions lists them with what changed; Bring back
// saves a version again as the newest one; Deleted lists deleted templates so they can be brought back.
// rule-policy: technical template-history 2026-12-24 owner (TEMPLATE-HISTORY): version history display; no configurable value.
// rules-register: TEMPLATE-HISTORY

export type HistoryKind = "certificate" | "flyer" | "message";
interface Version { id: number; version: number; action: "saved" | "deleted" | "brought back"; name: string | null; savedAt: string; savedBy: string | null; snapshot: Record<string, unknown> }
interface Deleted { id: number; templateId: string; version: number; name: string | null; deletedAt: string }

const SKIP = new Set(["id", "created_at", "created_by", "updated_at", "updated_by", "built_in", "is_system", "key"]);
const LABELS: Record<string, string> = {
  name: "name", layout: "layout", accent: "accent colour", dark: "main colour", signer_name: "signatory", signer_title: "signatory's title",
  signature_image: "signature", show_logo: "logo", nrt_logo_image: "NRT logo", show_qr: "QR code", show_contact: "contact details",
  photo_url: "photo", photo_credit: "photo credit", tagline: "tagline", show_fees: "fees", show_intakes: "intakes", show_units: "units",
  // rule-policy: technical template-history 2026-12-24 owner (TEMPLATE-HISTORY): Admin-only version history; no configurable value.
  is_default: "default choice", subject: "subject", body: "message", channels: "channels", status: "status", description: "description",
  category: "area", audience: "audience",
};
// rule-policy: technical template-history 2026-12-24 owner (TEMPLATE-HISTORY): Admin-only version history; no configurable value.
const when = (iso: string) => new Date(iso).toLocaleString("en-AU", { day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit", timeZone: rtoZone() });
const changed = (a: Record<string, unknown>, b: Record<string, unknown>) =>
  Object.keys({ ...a, ...b }).filter((k) => !SKIP.has(k) && JSON.stringify(a[k] ?? null) !== JSON.stringify(b[k] ?? null)).map((k) => LABELS[k] ?? k.replace(/_/g, " "));
const message = (e: unknown, fallback: string) => (e && typeof e === "object" && "message" in e ? String((e as { message: unknown }).message) : fallback);

async function call<T>(fn: string, args: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.rpc(fn, args);
  if (error) throw new Error(error.message);
  return data as T;
}

export function VersionsDrawer({ kind, templateId, onClose, onRestored }: { kind: HistoryKind; templateId: string; onClose: () => void; onRestored: (message: string) => void }) {
  const [list, setList] = useState<Version[] | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(0);
  const [shown, setShown] = useState(0);
  const load = useCallback(async () => {
    try { setList(await call<Version[]>("template_history_list", { p_kind: kind, p_template_id: templateId })); setError(""); }
    catch (e) { setError(message(e, "The versions could not be loaded.")); setList([]); }
  }, [kind, templateId]);
  useEffect(() => { void load(); }, [load]);
  useDataChanged(load);
  const bringBack = async (v: Version) => {
    if (busy || !window.confirm(`Bring back version ${v.version}? It is saved as the newest version; every version stays on file.`)) return;
    setBusy(v.id); setError("");
    try { await call("template_history_restore", { p_history_id: v.id }); await load(); onRestored(`Version ${v.version} was saved again as the newest version.`); }
    catch (e) { setError(message(e, "That version could not be brought back.")); } finally { setBusy(0); }
  };
  const title = list?.[0]?.name ?? "Template";
  return (
    <Modal open title={`Versions · ${title}`} width="max-w-2xl" onClose={onClose}>
      <div className="space-y-3" data-testid="template-history">
        <p className="text-sm text-foreground-600">Every saved version is kept and cannot be changed or removed.</p>
        {error ? <p role="alert" className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-800">{error}</p> : null}
        {list === null ? <p className="text-sm text-foreground-500">Loading versions…</p> : !list.length ? <p className="text-sm text-foreground-500">No versions are on file yet.</p> : (
          <ul className="divide-y divide-background-200 rounded-md border border-background-200">
            {list.map((v, i) => {
              const older = list[i + 1];
              const diff = older ? changed(v.snapshot, older.snapshot) : [];
              const isCurrent = i === 0 && v.action !== "deleted";
              return (
                <li key={v.id} className="px-3 py-2.5" data-testid="template-history-row">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-foreground-950">v{v.version}{" "}
                        {isCurrent ? <Badge tone="success">Current</Badge> : v.action === "deleted" ? <Badge tone="muted">Deleted</Badge> : v.action === "brought back" ? <Badge tone="muted">Brought back</Badge> : null}</p>
                      <p className="text-xs text-foreground-600">{when(v.savedAt)}{v.savedBy ? ` · ${v.savedBy}` : ""}
                        {older ? ` · ${diff.length ? `changed ${diff.join(", ")}` : "no visible change"}` : " · first version on file"}</p>
                    </div>
                    <div className="flex gap-1.5">
                      {kind === "message" ? <Button size="sm" variant="outline" onClick={() => setShown(shown === v.id ? 0 : v.id)}>{shown === v.id ? "Hide text" : "Show text"}</Button> : null}
                      {!isCurrent && v.action !== "deleted" ? <Button size="sm" variant="outline" disabled={Boolean(busy)} onClick={() => void bringBack(v)} data-testid="template-history-restore">Bring back</Button> : null}
                    </div>
                  </div>
                  {shown === v.id ? <div className="mt-2 rounded-md bg-background-100 p-2 text-sm">
                    {v.snapshot.subject ? <p className="font-medium text-foreground-900">{String(v.snapshot.subject)}</p> : null}
                    <p className="whitespace-pre-line text-foreground-700">{String(v.snapshot.body ?? "")}</p>
                  </div> : null}
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </Modal>
  );
}

export function DeletedDrawer({ kind, onClose, onRestored }: { kind: HistoryKind; onClose: () => void; onRestored: (message: string) => void }) {
  const [list, setList] = useState<Deleted[] | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(0);
  const load = useCallback(async () => {
    try { setList(await call<Deleted[]>("template_history_deleted", { p_kind: kind })); setError(""); }
    catch (e) { setError(message(e, "The deleted templates could not be loaded.")); setList([]); }
  }, [kind]);
  useEffect(() => { void load(); }, [load]);
  useDataChanged(load);
  const bringBack = async (d: Deleted) => {
    if (busy) return;
    setBusy(d.id); setError("");
    try { await call("template_history_restore", { p_history_id: d.id }); await load(); onRestored(`“${d.name ?? "The template"}” was brought back.`); }
    catch (e) { setError(message(e, "It could not be brought back.")); } finally { setBusy(0); }
  };
  return (
    <Modal open title="Deleted templates" width="max-w-xl" onClose={onClose}>
      <div className="space-y-3" data-testid="template-history-deleted">
        {/* // rule-policy: technical template-history 2026-12-24 owner (TEMPLATE-HISTORY): a brought-back template is not made the default; display only. */}
        <p className="text-sm text-foreground-600">A deleted template's last version is kept. Bring it back to use it again (it is not made the default).</p>
        {error ? <p role="alert" className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-800">{error}</p> : null}
        {list === null ? <p className="text-sm text-foreground-500">Loading…</p> : !list.length ? <p className="text-sm text-foreground-500">Nothing has been deleted.</p> : (
          <ul className="divide-y divide-background-200 rounded-md border border-background-200">
            {list.map((d) => (
              <li key={d.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2.5">
                <div className="min-w-0"><p className="text-sm font-semibold text-foreground-950">{d.name ?? "Untitled"}</p>
                  <p className="text-xs text-foreground-600">Deleted {when(d.deletedAt)} · v{d.version}</p></div>
                <Button size="sm" variant="outline" disabled={Boolean(busy)} onClick={() => void bringBack(d)}>Bring back</Button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </Modal>
  );
}
