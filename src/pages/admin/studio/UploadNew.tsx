// UPLOAD-NEW (owner 2026-12-28: "new should be drop down Create with AI wizard, upload new. When new item is uploaded it added as new version
// show how many items are depending on it or inheriting it"): upload a picture as the next version of an existing one (or as a new one).
// Before saving, it lists everything that uses the one being replaced, so the admin sees what moves to the new version once it is approved.
// rule-policy: technical upload-new 2026-12-28 owner (UPLOAD-NEW): upload a picture as a next version and show what depends on it; display and steps the server enforces, no configurable value.
import { useEffect, useState } from "react";
import Drawer from "@/components/ui/Drawer";
import { PAGE_PRESETS } from "@/lib/studioAi";
import { KIND_LABEL, ONE_IN_USE, PICTURE_TYPES, byNumber, freeName, numberOf, studio, uploadPicture, type StudioContent, type StudioItem, type StudioKind, type StudioVersion, type WhereUsed } from "@/lib/studioApi";

const FIELD = "mt-1 block w-full rounded-md border border-background-300 px-3 py-2 text-sm font-normal";
const BTN = "rounded-md px-4 py-2 text-sm font-semibold disabled:opacity-50";

export default function UploadNew({ kinds, items, versions, onClose, onMade, onOpen }: {
  kinds: StudioKind[]; items: StudioItem[]; versions: StudioVersion[]; onClose: () => void; onMade: (id: string) => Promise<void> | void; onOpen: (id: string) => void;
}) {
  const [kind, setKind] = useState<StudioKind>(kinds[0]);
  // rule-policy: technical logo-wizard 2026-12-28 owner (LOGO-WIZARD): logo wizard, asset library and upload screens; display and steps the server enforces, no configurable value.
  const existing = items.filter((i) => i.kind === kind && i.status === "active");
  // rule-policy: technical logo-wizard 2026-12-28 owner (LOGO-WIZARD): logo wizard, asset library and upload screens; display and steps the server enforces, no configurable value.
  const [target, setTarget] = useState<string>(existing.find((i) => i.is_default)?.id ?? existing[0]?.id ?? "");
  const [note, setNote] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState("");
  const [used, setUsed] = useState<WhereUsed[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  // a logo is never given a new version: an upload is always a new logo
  const item = ONE_IN_USE.includes(kind) ? undefined : existing.find((i) => i.id === target);
  const inUse = item ? versions.filter((v) => v.item_id === item.id && v.state === "published").sort(byNumber)[0] : undefined;
  useEffect(() => {
    setUsed(null);
    if (!target) return;
    let on = true;
    void studio<WhereUsed[]>("where_used", { item: target }).then((u) => { if (on) setUsed(u ?? []); }).catch(() => { if (on) setUsed([]); });
    return () => { on = false; };
  }, [target]);
  const direct = (used ?? []).filter((u) => u.depth <= 1);
  const further = (used ?? []).filter((u) => u.depth > 1);
  const ready = Boolean(file) && (item ? note.trim().length >= 3 : true);
  const inUseRef = (k: StudioKind) => { const top = (id: string) => versions.filter((v) => v.item_id === id && v.state === "published").sort(byNumber)[0];
    // rule-policy: technical one-in-use 2026-12-28 owner (LOGO-WIZARD): one logo, header, footer and letterhead in use, never edited; uploads and picked designs; the server checks every step.
    const own = items.filter((i) => i.kind === k && i.status === "active" && top(i.id)); const it = own.find((i) => i.is_default) ?? own[0];
    return it ? { item: it.id, version: top(it.id).id, mode: "follow" } : undefined; };
  const save = async () => {
    if (!file) return;
    setBusy(true); setError("");
    try {
      const picture = await uploadPicture(file);
      // a header or footer upload keeps the picture; it prints across the page
      const content = (kind === "header" || kind === "footer" ? { file: picture, html: `<p><img alt="${KIND_LABEL[kind].one}"></p>` }
        // an uploaded letterhead: the picture across the top of an A4 page, with the footer in use (else the logo in use) at the bottom
        : kind === "letterhead" ? { file: picture, page: PAGE_PRESETS[0].page, ...((): Record<string, unknown> => { const f = inUseRef("footer"); if (f) return { footer: f }; const l = inUseRef("logo"); return l ? { logo: l } : {}; })() }
        : { file: picture }) as StudioContent;
      if (kind === "letterhead" && !content.footer && !content.logo) throw new Error("Publish a footer or a logo first: a letterhead needs one of them.");
      if (item) {
        // the existing one gets this as its next version (after approval); everything that follows it moves with it then
        // rule-policy: technical logo-wizard 2026-12-28 owner (LOGO-WIZARD): logo wizard, asset library and upload screens; display and steps the server enforces, no configurable value.
        await studio("checkout", { item: item.id, class: "minor" });
        await studio("checkin", { item: item.id, note: note.trim(), content });
        await studio("submit", { item: item.id, note: "Uploaded as a new version" });
        await onMade(item.id);
      } else {
        const r = await studio<{ item: string }>("create", { kind, name: freeName(items, kind), description: "Uploaded", content });
        await studio("submit", { item: r.item, note: "Uploaded" });
        await onMade(r.item);
      }
    } catch (e) { setError(e instanceof Error ? e.message : "It could not be uploaded."); } finally { setBusy(false); }
  };
  return <Drawer title={`Upload a new ${KIND_LABEL[kind].one.toLowerCase()}`} onClose={onClose} testId="upload-new">
    <div className="space-y-4">
      {/* // rule-policy: technical logo-wizard 2026-12-28 owner (LOGO-WIZARD): logo wizard, asset library and upload screens; display and steps the server enforces, no configurable value. */}
      {kinds.length > 1 ? <div className="flex flex-wrap gap-2">{kinds.map((k) => <button key={k} type="button" onClick={() => { setKind(k); const e = items.filter((i) => i.kind === k && i.status === "active"); setTarget(e.find((i) => i.is_default)?.id ?? e[0]?.id ?? ""); }}
        className={`rounded-md border px-3 py-1.5 text-sm ${k === kind ? "border-primary-600 bg-primary-50 font-semibold" : "border-background-300"}`}>{KIND_LABEL[k].one}</button>)}</div> : null}
      {ONE_IN_USE.includes(kind) ? null : <label className="block text-sm font-medium">What is it?
        <select className={FIELD} value={target} onChange={(e) => setTarget(e.target.value)} data-testid="upload-target">
          {/* // rule-policy: technical logo-wizard 2026-12-28 owner (LOGO-WIZARD): logo wizard, asset library and upload screens; display and steps the server enforces, no configurable value. */}
          {(ONE_IN_USE.includes(kind) ? [] : existing).map((i) => { const v = versions.filter((x) => x.item_id === i.id && x.state === "published").sort(byNumber)[0]; return <option key={i.id} value={i.id}>A new version of {i.name}{v ? ` (now ${numberOf(v)})` : ""}{i.is_default ? " · default" : ""}</option>; })}
          <option value="">A separate new {KIND_LABEL[kind].one.toLowerCase()}</option>
        </select></label>}
      {/* // rule-policy: technical logo-wizard 2026-12-28 owner (LOGO-WIZARD): logo wizard, asset library and upload screens; display and steps the server enforces, no configurable value. */}
      {item ? <label className="block text-sm font-medium">What changed<input className={FIELD} value={note} maxLength={300} placeholder="e.g. New logo artwork" onChange={(e) => setNote(e.target.value)} data-testid="upload-note" /></label>
        // rule-policy: technical logo-wizard 2026-12-28 owner (LOGO-WIZARD): logo wizard, asset library and upload screens; display and steps the server enforces, no configurable value.
        : <p className="text-sm text-foreground-700" data-testid="upload-name">It will be called <strong>{freeName(items, kind)}</strong> (the system names it).</p>}
      <label className="flex cursor-pointer flex-col items-center gap-2 rounded-lg border-2 border-dashed border-background-300 bg-white p-6 text-sm text-foreground-700 hover:border-primary-400">
        {preview ? <img src={preview} alt="" className="max-h-32 object-contain" /> : <i className="ri-upload-cloud-2-line text-3xl text-foreground-400" aria-hidden="true" />}
        <span>{file ? file.name : "Choose the picture (PNG, JPG or WebP, up to 5 MB)"}</span>
        <input type="file" className="hidden" accept={Object.keys(PICTURE_TYPES).join(",")} data-testid="upload-file" onChange={(e) => { const f = e.target.files?.[0] ?? null; setFile(f); setPreview(f ? URL.createObjectURL(f) : ""); }} />
      </label>
      {item ? <section className="space-y-2 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm" data-testid="upload-dependents">
        {used === null ? <p className="text-amber-900"><i className="ri-loader-4-line mr-1 animate-spin" aria-hidden="true" />Checking what uses {item.name}…</p>
          : used.length ? <>
            <p className="font-semibold text-amber-950">{used.length} item{used.length === 1 ? "" : "s"} use{used.length === 1 ? "s" : ""} {item.name}{inUse ? ` ${numberOf(inUse)}` : ""}</p>
            {/* // rule-policy: technical logo-wizard 2026-12-28 owner (LOGO-WIZARD): logo wizard, asset library and upload screens; display and steps the server enforces, no configurable value. */}
            <p className="text-xs text-amber-900">When this new version is approved, the ones that follow the latest version move to it; the ones fixed to a version keep theirs. Open any of them to change it first.</p>
            <ul className="space-y-1">{[...direct, ...further].map((u) => <li key={`${u.item}-${u.version}`} className="flex flex-wrap items-center gap-2 rounded bg-white px-2 py-1">
              <span className="text-xs text-foreground-500">{KIND_LABEL[u.kind].one}{u.depth > 1 ? " (through another)" : ""}</span>
              <button type="button" className="font-medium text-primary-700 hover:underline" onClick={() => onOpen(u.item)}>{u.name}</button>
              <span className="font-mono text-xs text-foreground-500">{u.number}</span>
              <span className="ml-auto text-xs text-foreground-600">uses {item.name} {u.uses}</span></li>)}</ul>
          </> : <p className="text-amber-900">Nothing uses {item.name} yet: the new version changes nothing else.</p>}
      </section> : null}
      {error ? <p role="alert" className="rounded-md bg-red-50 p-2 text-sm text-red-900">{error}</p> : null}
      <div className="flex flex-wrap items-center gap-2 border-t border-background-200 pt-3">
        <button type="button" className={`${BTN} border border-background-300 bg-white`} onClick={onClose}>Close</button>
        <span className="flex-1 text-right text-xs text-amber-800">{!file ? "Choose the picture" : item && note.trim().length < 3 ? "Say what changed" : ""}</span>
        {/* // rule-policy: technical logo-wizard 2026-12-28 owner (LOGO-WIZARD): logo wizard, asset library and upload screens; display and steps the server enforces, no configurable value. */}
        <button type="button" className={`${BTN} bg-primary-600 text-white hover:bg-primary-700`} disabled={!ready || busy} onClick={() => void save()} data-testid="upload-save">{busy ? "Uploading…" : item ? "Upload as the next version and send for approval" : "Upload and send for approval"}</button>
      </div>
    </div>
  </Drawer>;
}
