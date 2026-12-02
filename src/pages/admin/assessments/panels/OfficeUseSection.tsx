import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Badge, Button } from "@/pages/admin/components/ui";
import { loadOfficeLayout, saveOfficeLayout, scanOfficeLayout, type OfficeLayout } from "@/lib/assessment/pdfTemplate/api";
import type { OfficeField } from "@/lib/assessment/pdfTemplate/stamp";

const LABEL: Record<OfficeField["key"], string> = { initial_tick: "Initial ✓", initials: "Initials", updated_tick: "Updated ✓", date: "Date" };
// rule-policy: technical office-use-in-box OFFICE-USE-IN-BOX (owner 2026-12-02): one nudge = 1 point of a page; no configurable value.
const NUDGE_PT = 1;

/**
 * OFFICE-USE-IN-BOX (owner 2026-12-02): office use is stamped into the workbook's own office-use box, never on an added page. The
 * rows ("Office Use Only", "Administrative use only", "Entered onto Student Management ... Initial / Updated") are found on upload and,
 * for an existing assessment, the first time this opens; the admin checks them (Preview), nudges them and confirms. Nothing found:
 * a warning, and office use falls back to the extra page.
 */
export default function OfficeUseSection({ versionId, pdf, editable, scanToken }: { versionId: string | null; pdf: Uint8Array | null; editable: boolean; scanToken: number }) {
  const [layout, setLayout] = useState<OfficeLayout | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [fields, setFields] = useState<OfficeField[]>([]);
  const [dirty, setDirty] = useState(false);
  const sizes = useRef<Record<number, { W: number; H: number }>>({});

  const scan = useCallback(async (confirm = false) => {
    if (!versionId || !pdf) return;
    setBusy("Finding the office-use box…"); setError(null);
    try {
      const found = await scanOfficeLayout(pdf);
      setFields(found.fields); setDirty(false);
      if (editable) setLayout(await saveOfficeLayout(versionId, found.fields, found.found, confirm, "auto"));
      else setLayout({ versionId, fields: found.fields, found: found.found, source: "auto", scannedAt: new Date().toISOString(), confirmedAt: null, confirmedBy: null });
    } catch (e) { setError((e as Error).message); } finally { setBusy(null); }
  }, [versionId, pdf, editable]);

  // the stored placement, or a first scan (on upload, and for an existing assessment the first time it opens)
  useEffect(() => {
    let live = true;
    setLoaded(false); setLayout(null); setFields([]); setDirty(false);
    if (!versionId) return;
    void loadOfficeLayout(versionId).then((l) => { if (!live) return; setLayout(l); setFields(l?.fields ?? []); setLoaded(true); }, (e) => { if (live) { setError((e as Error).message); setLoaded(true); } });
    return () => { live = false; };
  }, [versionId]);
  useEffect(() => { if (loaded && !layout && pdf && !busy) void scan(); }, [loaded, layout, pdf, busy, scan]);
  // a new workbook (Replace PDF / upload): find the box again
  const lastToken = useRef(scanToken);
  useEffect(() => { if (scanToken !== lastToken.current && pdf) { lastToken.current = scanToken; void scan(); } }, [scanToken, pdf, scan]);

  // page sizes for the nudge (fractions of the page)
  useEffect(() => {
    if (!pdf) return;
    void (async () => {
      const { PDFDocument } = await import("pdf-lib");
      const doc = await PDFDocument.load(pdf.slice(), { ignoreEncryption: true, updateMetadata: false });
      sizes.current = Object.fromEntries(doc.getPages().map((p, i) => [i + 1, { W: p.getWidth(), H: p.getHeight() }]));
    })().catch(() => undefined);
  }, [pdf]);

  const rows = useMemo(() => {
    const m = new Map<string, OfficeField[]>();
    for (const f of fields) { const k = `${f.page}|${f.row ?? ""}|${f.id.split("-").slice(0, 3).join("-")}`; m.set(k, [...(m.get(k) ?? []), f]); }
    return [...m.entries()].map(([k, list]) => ({ k, page: list[0].page, text: list[0].row ?? "Office use", list })).sort((a, b) => a.page - b.page);
  }, [fields]);

  const nudge = (k: string, dx: number, dy: number) => {
    const row = rows.find((r) => r.k === k); if (!row) return;
    const s = sizes.current[row.page] ?? { W: 595, H: 842 };
    const ids = new Set(row.list.map((f) => f.id));
    setFields(fields.map((f) => ids.has(f.id) ? { ...f, x: Math.min(1 - f.w, Math.max(0, f.x + dx * NUDGE_PT / s.W)), y: Math.min(1 - f.h, Math.max(0, f.y + dy * NUDGE_PT / s.H)) } : f));
    setDirty(true);
  };
  const remove = (k: string) => { const row = rows.find((r) => r.k === k); if (!row) return; const ids = new Set(row.list.map((f) => f.id)); setFields(fields.filter((f) => !ids.has(f.id))); setDirty(true); };
  const confirm = async () => {
    if (!versionId) return;
    setBusy("Saving…"); setError(null);
    try { setLayout(await saveOfficeLayout(versionId, fields, fields.length > 0, true, dirty ? "admin" : (layout?.source ?? "auto"))); setDirty(false); }
    catch (e) { setError((e as Error).message); } finally { setBusy(null); }
  };
  const preview = async () => {
    if (!pdf) return;
    setBusy("Preparing the preview…");
    try {
      const { stampOfficeUse } = await import("@/lib/assessment/pdfTemplate/stamp");
      const d = new Date(); const date = `${String(d.getDate()).padStart(2, "0")}/${String(d.getMonth() + 1).padStart(2, "0")}/${d.getFullYear()}`;
      const out = await stampOfficeUse(pdf.slice(), fields, { initials: "AB", date });
      const url = URL.createObjectURL(new Blob([out.bytes.slice()], { type: "application/pdf" }));
      window.open(`${url}#page=${out.pages[0] ?? 1}`, "_blank", "noopener");
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
    } catch (e) { setError((e as Error).message); } finally { setBusy(null); }
  };

  if (!versionId || !pdf) return null;
  const none = loaded && !busy && layout && !fields.length;
  return <section className="space-y-2 rounded-xl border border-background-200 bg-white px-4 py-3" data-testid="office-use-section">
    <div className="flex flex-wrap items-start justify-between gap-2">
      <div className="min-w-0">
        <p className="text-sm font-semibold text-foreground-900">Office use box</p>
        <p className="text-xs text-foreground-600">When an Admin completes office use, their initials, a tick in Initial and in Updated, and the date are stamped here, in the workbook's own box. The result, attempts and who completed it stay in the record and the audit log.</p>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {layout?.confirmedAt && !dirty ? <Badge tone="success">Confirmed{layout.confirmedBy ? ` by ${layout.confirmedBy}` : ""}</Badge> : fields.length ? <Badge tone="accent">Placed automatically: check and confirm</Badge> : null}
        {fields.length ? <Button size="sm" variant="outline" icon="ri-eye-line" disabled={!!busy} onClick={() => void preview()} data-testid="office-use-preview">Preview</Button> : null}
        {editable ? <Button size="sm" variant="outline" icon="ri-refresh-line" disabled={!!busy} onClick={() => void scan()} data-testid="office-use-scan">Find again</Button> : null}
        {editable && fields.length ? <Button size="sm" icon="ri-check-line" disabled={!!busy || (!!layout?.confirmedAt && !dirty)} onClick={() => void confirm()} data-testid="office-use-confirm">Confirm placement</Button> : null}
      </div>
    </div>
    {busy ? <p role="status" className="text-xs text-foreground-600">{busy}</p> : null}
    {error ? <p role="alert" className="text-xs text-red-700">{error}</p> : null}
    {none ? <p role="alert" className="rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-950" data-testid="office-use-none">
      No office-use box was found in this workbook (no "Office Use Only" / "Administrative use only" row with Initial / Updated). Office use will be printed on an extra page at the end of the official copy instead.</p> : null}
    {rows.length ? <ul className="divide-y divide-background-100 text-xs" data-testid="office-use-rows">
      {rows.map((r) => <li key={r.k} className="flex flex-wrap items-center justify-between gap-2 py-1.5">
        <span className="min-w-0"><span className="font-semibold">Page {r.page}</span> · {r.text} · <span className="text-foreground-500">{r.list.map((f) => LABEL[f.key]).join(", ")}</span></span>
        {editable ? <span className="flex items-center gap-1" aria-label={`Adjust page ${r.page}`}>
          {([["←", -1, 0], ["→", 1, 0], ["↑", 0, -1], ["↓", 0, 1]] as const).map(([t, dx, dy]) =>
            <button key={t} type="button" className="rounded border border-background-300 px-1.5" title={`Move ${NUDGE_PT} pt`} onClick={() => nudge(r.k, dx, dy)}>{t}</button>)}
          <button type="button" className="ml-1 text-red-700 underline" onClick={() => remove(r.k)}>Not office use</button>
        </span> : null}
      </li>)}
    </ul> : null}
  </section>;
}
