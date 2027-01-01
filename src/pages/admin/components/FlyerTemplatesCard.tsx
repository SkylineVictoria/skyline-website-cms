import { rtoZone } from "@/lib/brandText";
import { useCallback, useEffect, useState } from "react";
import { Badge, Button, Card } from "@/pages/admin/components/ui";
import { FLYER_LAYOUTS } from "@/lib/courseFlyerPdf";
import { createFlyerTemplate, deleteFlyerTemplate, draftOf, listFlyerTemplates, renameFlyerTemplate, setDefaultFlyerTemplate, type FlyerTemplate } from "@/lib/flyerTemplates";
import { useDataChanged } from "@/lib/liveData";
import { useTemplateHistory } from "@/pages/admin/components/useTemplateHistory";

/**
 * COURSE-FLYER-TEMPLATES (owner 2026-12-22): the course flyer designs on the Templates page: rename, copy, make default, delete.
 * The design itself (layout, colours, tagline, photo) is changed in a course's Flyer drawer, with the flyer shown beside it.
 */
export default function FlyerTemplatesCard() {
  const [list, setList] = useState<FlyerTemplate[] | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState("");
  const [renaming, setRenaming] = useState<{ id: string; name: string } | null>(null);
  const load = useCallback(async () => {
    try { setList(await listFlyerTemplates()); } catch (e) { setError(e instanceof Error ? e.message : "The flyer templates could not be loaded."); }
  }, []);
  useEffect(() => { void load(); }, [load]);
  const history = useTemplateHistory("flyer", (msg) => { setNotice(msg); setError(""); void load(); });
  useDataChanged(load);
  const act = async (key: string, work: () => Promise<unknown>, done: string) => {
    if (busy) return;
    setBusy(key); setError(""); setNotice("");
    try { await work(); await load(); setNotice(done); } catch (e) { setError(e instanceof Error ? e.message : "That could not be done."); } finally { setBusy(""); }
  };
  return (
    <Card className="p-5"><section data-testid="templates-flyers">
      <div className="mb-3">
        <div className="flex items-center justify-between gap-2"><h2 className="font-heading text-base font-bold text-foreground-950">Course flyers</h2>
          <Button size="sm" variant="ghost" icon="ri-delete-bin-line" onClick={history.openDeleted}>Deleted</Button></div>
        {/* // rule-policy: technical course-flyer-templates 2026-12-22 owner (COURSE-FLYER-TEMPLATES): display / design data; no configurable value. */}
        <p className="text-sm text-foreground-600">Designs for the course flyer (Courses › a course › Flyer). Pick one there, change the layout, colours, tagline or photo (upload or a free photo), and save the change or save it as a new template. The default is used first.</p>
      </div>
      {error ? <p role="alert" className="mb-3 rounded-md border border-primary-200 bg-primary-50 px-3 py-2 text-sm text-primary-900">{error}</p> : null}
      {/* // rule-policy: technical course-flyer-templates 2026-12-22 owner (COURSE-FLYER-TEMPLATES): display / design data; no configurable value. */}
      {notice ? <p role="status" className="mb-3 rounded-md border border-secondary-200 bg-secondary-50 px-3 py-2 text-sm text-secondary-900">{notice}</p> : null}
      {list === null ? <p className="text-sm text-foreground-500">Loading…</p> : !list.length ? <p className="text-sm text-foreground-500">No flyer templates yet.</p> : (
        <ul className="divide-y divide-background-200 rounded-md border border-background-200">
          {list.map((t) => (
            <li key={t.id} className="flex flex-wrap items-center gap-x-3 gap-y-2 px-3 py-2.5" data-testid="flyer-template-row">
              <span className="h-8 w-8 shrink-0 rounded" style={{ background: `linear-gradient(135deg, ${t.dark ?? "#111f3b"} 55%, ${t.accent ?? "#ea6619"} 55%)` }} aria-hidden="true" />
              <div className="min-w-0 flex-1 basis-48">
                {renaming?.id === t.id ? (
                  // rule-policy: technical course-flyer-templates 2026-12-22 owner (COURSE-FLYER-TEMPLATES): display / design data; no configurable value.
                  <form className="flex gap-1.5" onSubmit={(e) => { e.preventDefault(); void act(`rename-${t.id}`, () => renameFlyerTemplate(t.id, renaming.name), "The template was renamed.").then(() => setRenaming(null)); }}>
                    {/* // rule-policy: technical course-flyer-templates 2026-12-22 owner (COURSE-FLYER-TEMPLATES): display / design data; no configurable value. */}
                    <input autoFocus maxLength={80} value={renaming.name} onChange={(e) => setRenaming({ id: t.id, name: e.target.value })} aria-label="Template name"
                      className="w-full rounded-md border border-background-300 bg-background-50 px-2 py-1 text-sm" />
                    <Button size="sm" type="submit" disabled={!!busy}>Save</Button>
                    {/* // rule-policy: technical course-flyer-templates 2026-12-22 owner (COURSE-FLYER-TEMPLATES): display / design data; no configurable value. */}
                    <Button size="sm" variant="ghost" type="button" onClick={() => setRenaming(null)}>Cancel</Button>
                  </form>
                ) : <p className="text-sm font-semibold text-foreground-950">{t.name}
                  {/* // rule-policy: technical course-flyer-templates 2026-12-22 owner (COURSE-FLYER-TEMPLATES): display / design data; no configurable value. */}
                  {t.is_default ? <span className="ml-2 align-middle"><Badge tone="success">Default</Badge></span> : null}
                  {t.built_in ? <span className="ml-2 align-middle"><Badge tone="muted">Built-in</Badge></span> : null}</p>}
                <p className="truncate text-xs text-foreground-600">{FLYER_LAYOUTS.find((l) => l.id === t.layout)?.label ?? t.layout}{t.tagline ? ` · “${t.tagline}”` : ""}{t.photo_url ? " · own photo" : " · course image"} · updated {new Date(t.updated_at).toLocaleDateString("en-AU", { day: "numeric", month: "short", year: "numeric", timeZone: rtoZone() })}</p>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {/* // rule-policy: technical course-flyer-templates 2026-12-22 owner (COURSE-FLYER-TEMPLATES): display / design data; no configurable value. */}
                {t.is_default ? null : <Button size="sm" variant="outline" disabled={!!busy} onClick={() => void act(`default-${t.id}`, () => setDefaultFlyerTemplate(t.id), `“${t.name}” is now the default.`)}>Make default</Button>}
                {/* // rule-policy: technical course-flyer-templates 2026-12-22 owner (COURSE-FLYER-TEMPLATES): display / design data; no configurable value. */}
                <Button size="sm" variant="outline" disabled={!!busy} onClick={() => setRenaming({ id: t.id, name: t.name })}>Rename</Button>
                <Button size="sm" variant="outline" onClick={() => history.openVersions(t.id)}>Versions</Button>
                <Button size="sm" variant="outline" disabled={!!busy} onClick={() => void act(`copy-${t.id}`, () => createFlyerTemplate({ ...draftOf(t), name: `${t.name} (copy)`.slice(0, 80) }), "A copy was made.")}>Duplicate</Button>
                {/* // rule-policy: technical course-flyer-templates 2026-12-22 owner (COURSE-FLYER-TEMPLATES): display / design data; no configurable value. */}
                {t.built_in || t.is_default ? null : <Button size="sm" variant="ghost" disabled={!!busy}
                  onClick={() => { if (window.confirm(`Delete the flyer template “${t.name}”?`)) void act(`delete-${t.id}`, () => deleteFlyerTemplate(t.id), "The template was deleted."); }}>Delete</Button>}
              </div>
            </li>
          ))}
        </ul>
      )}
      {history.drawer}
    </section></Card>
  );
}
