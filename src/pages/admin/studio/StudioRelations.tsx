// STUDIO-RELATIONS (owner 2026-12-26): the relationships of one Document Studio item: what it uses, what uses it, where it is the
// default, and the connected documents that still use an older version, updated and approved together (all or none).
// rule-policy: technical studio-relations 2026-12-26 owner (STUDIO-RELATIONS): relationships, defaults and change sets as the server enforces them; display and steps only.
import { useCallback, useEffect, useState } from "react";
import { supabase } from "@/pages/admin/lib/supabase";
import { Button } from "@/pages/admin/components/ui";
import { StudioTree } from "./StudioChangeLog";
import HowTo from "@/components/ui/HowTo";
import { followConnections } from "@/lib/studioTemplates";
import {
  HTML_KINDS, KIND_LABEL, REF_MODE_LABEL, TEMPLATE_KINDS, setDefault, studio, studioRel, unsetDefault,
  type ChangePlan, type ReleaseClass, type Relations, type StudioDefault, type StudioItem, type StudioVersion,
} from "@/lib/studioApi";

const FIELD = "block w-full rounded-md border border-background-300 px-3 py-2 text-sm";
const LEVEL: Record<StudioDefault["level"], string> = { organisation: "The whole organisation", department: "A department", document_type: "A document type" };
import VersionLegend from "./VersionLegend";

/** One change with every document that follows it: reviewed here, approved together. */
export function ChangeReview({ title, plan, busy, onApprove, onCancel }: {
  title: string; plan: ChangePlan; busy: boolean; onApprove: (klass: ReleaseClass, note: string) => void; onCancel?: () => void;
}) {
  const [klass, setKlass] = useState<ReleaseClass>("patch");
  const [note, setNote] = useState("");
  const blocked = plan.items.filter((i) => i.blocked);
  return <section className="space-y-3 rounded-md border border-amber-300 bg-amber-50 p-3" data-testid="studio-change-review">
    <p className="text-sm font-semibold text-amber-950">{title}</p>
    <div className="overflow-x-auto rounded-md border border-amber-200 bg-white"><table className="w-full text-left text-sm">
      <thead className="bg-background-50 text-xs font-semibold uppercase tracking-wide text-foreground-500"><tr><th className="px-2 py-2">Document or part</th><th className="px-2 py-2">Now</th><th className="px-2 py-2">Becomes</th><th className="px-2 py-2">Notes</th></tr></thead>
      <tbody className="divide-y divide-background-200">{plan.items.map((i) => <tr key={i.item} data-testid="studio-change-item">
        <td className="px-2 py-2"><span className="font-medium">{i.name}</span> <span className="text-xs text-foreground-500">{KIND_LABEL[i.kind].one}</span></td>
        <td className="px-2 py-2 font-mono">{i.from_number}</td><td className="px-2 py-2 font-mono font-semibold">{i.to_number}</td>
        <td className="px-2 py-2 text-xs">{i.blocked ? <span className="text-red-700">{i.blocked}</span> : i.automations.length ? <span className="text-foreground-600">Used by: {i.automations.map((a) => a.replace(/_/g, " ")).join(", ")}</span> : <span className="text-green-700">Ready</span>}</td>
      </tr>)}</tbody></table></div>
    {plan.pinned.length ? <p className="text-xs text-foreground-700" data-testid="studio-change-pinned">Pinned, so left as they are: {plan.pinned.map((p) => p.name).join(", ")}.</p> : null}
    <p className="text-xs text-foreground-700">Each one gets a new version; the versions in use today stay on file, and documents already made or sent for signing do not change. Either every one is updated, or none is.</p>
    <div className="grid gap-2 sm:grid-cols-[14rem_1fr]">
      <VersionLegend testId="studio-change-legend" />
      {plan.review?.length ? <p className="rounded-md border border-amber-200 bg-amber-50 p-2 text-xs text-amber-900 sm:col-span-2" data-testid="studio-change-to-review">Not updated, needs review by a person: {plan.review.map((x) => x.name).join(", ")}.</p> : null}
      <label className="text-xs text-foreground-700">Note for the history (optional)<input className={FIELD} value={note} maxLength={500} onChange={(e) => setNote(e.target.value)} /></label>
    </div>
    <div className="flex flex-wrap gap-2">
      <Button size="sm" icon="ri-check-double-line" disabled={busy || blocked.length > 0 || !plan.items.length} title={blocked.length ? "Finish the items marked in red first" : "Makes and approves a new version of each one, all together"}
        onClick={() => onApprove(klass, note)} data-testid="studio-change-approve">{busy ? "Updating…" : `Approve and update all ${plan.items.length}`}</Button>
      {onCancel ? <Button size="sm" variant="outline" disabled={busy} onClick={onCancel}>Not now</Button> : null}
      {blocked.length ? <span className="self-center text-xs text-red-700">{blocked.length} to finish first</span> : null}
    </div>
  </section>;
}

interface TranslationList { original: { item: string; name: string; number: string | null }; is_translation: boolean; language: string; translations: Array<{ item: string; name: string; language: string; number: string | null; behind: boolean }> }
const LANGUAGES: Array<[string, string]> = [["hi", "Hindi"], ["pa", "Punjabi"], ["gu", "Gujarati"], ["ne", "Nepali"], ["zh-CN", "Chinese (Simplified)"], ["vi", "Vietnamese"], ["th", "Thai"], ["es", "Spanish"], ["pt", "Portuguese"], ["ar", "Arabic"], ["ko", "Korean"], ["ja", "Japanese"], ["id", "Indonesian"], ["tl", "Filipino"], ["ur", "Urdu"], ["bn", "Bengali"], ["si", "Sinhala"], ["ta", "Tamil"]];
const languageName = (code: string) => LANGUAGES.find(([c]) => c === code)?.[1] ?? code;

// rule-policy: technical studio-remaining 2026-12-26 owner (STUDIO-REMAINING): brand kits on headers and footers, translations, rule conditions, server generation and file import (fixed rules STUDIO-REMAINING); no configurable value.
/** STUDIO-REMAINING: a document's translations. A translation is its own document with its own versions; it is flagged when its original has moved on. */
function Translations({ item, versions, onOpen, onChanged }: { item: StudioItem; versions: StudioVersion[]; onOpen?: (id: string) => void; onChanged: () => Promise<void> | void }) {
  const [list, setList] = useState<TranslationList | null>(null);
  const [lang, setLang] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const load = useCallback(() => { void supabase.rpc("studio_translations", { p_action: "list", p_args: { item: item.id } }).then(({ data }) => setList((data ?? null) as TranslationList | null)); }, [item.id]);
  useEffect(load, [load, versions]);
  if (!list) return null;
  // rule-policy: technical studio-remaining 2026-12-26 owner (STUDIO-REMAINING): Document Studio screens and helpers for the remaining items (fixed rules STUDIO-REMAINING); display and steps the server enforces, no configurable value.
  const source = versions.filter((v) => v.item_id === item.id).sort((a, z) => z.major - a.major || z.minor - a.minor || z.patch - a.patch || z.revision - a.revision)[0];
  const add = async () => {
    setBusy(true); setError("");
    try {
      const made = await studio<{ item: string }>("copy", { version: source.id, name: `${item.name} (${languageName(lang)})`.slice(0, 120) });
      const { error: bad } = await supabase.rpc("studio_translations", { p_action: "set", p_args: { item: made.item, of: item.id, language: lang } });
      if (bad) throw new Error(bad.message);
      await onChanged(); load(); setLang("");
      onOpen?.(made.item);
    } catch (e) { setError(e instanceof Error ? e.message : "The translation could not be started."); } finally { setBusy(false); }
  };
  return <section data-testid="studio-translations">
    <h3 className="mb-1 text-sm font-semibold text-foreground-900">Translations</h3>
    {error ? <p role="alert" className="mb-2 rounded-md border border-amber-300 bg-amber-50 p-2 text-xs text-amber-900">{error}</p> : null}
    {list.is_translation ? <p className="mb-2 text-xs text-foreground-700">This is the {languageName(list.language)} translation of {onOpen ? <button type="button" className="font-medium text-primary-700 underline" onClick={() => onOpen(list.original.item)}>{list.original.name}</button> : <strong>{list.original.name}</strong>}{list.original.number ? <span className="font-mono"> {list.original.number}</span> : null}.</p> : null}
    {list.translations.length ? <ul className="mb-2 divide-y divide-background-200 rounded-md border border-background-200 text-sm">{list.translations.map((t) => <li key={t.item} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2" data-testid="studio-translation">
      <span className="w-40 text-xs text-foreground-600">{languageName(t.language)}</span>{onOpen ? <button type="button" className="font-medium text-primary-700 hover:underline" onClick={() => onOpen(t.item)}>{t.name}</button> : <span className="font-medium">{t.name}</span>}
      <span className="font-mono text-xs">{t.number ?? "not published yet"}</span>
      {t.behind ? <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs text-amber-900">The original has changed since: update this translation</span> : <span className="text-xs text-green-700">Up to date</span>}</li>)}</ul>
      : !list.is_translation ? <p className="mb-2 text-xs text-foreground-600">No translations yet.</p> : null}
    {!list.is_translation ? <div className="grid gap-2 sm:grid-cols-[14rem_auto]">
      <select className={FIELD} value={lang} onChange={(e) => setLang(e.target.value)} aria-label="Language of the translation" data-testid="studio-translation-language"><option value="">Add a translation in…</option>{LANGUAGES.filter(([c]) => !list.translations.some((t) => t.language === c)).map(([c, n]) => <option key={c} value={c}>{n}</option>)}</select>
      {/* // rule-policy: technical studio-remaining 2026-12-26 owner (STUDIO-REMAINING): Document Studio screens and helpers for the remaining items (fixed rules STUDIO-REMAINING); display and steps the server enforces, no configurable value. */}
      <Button size="sm" variant="outline" icon="ri-translate-2" disabled={busy || !lang || !source} title="Makes a copy of this document as its own document for that language. Translate its text there; it has its own versions and approval." onClick={() => void add()} data-testid="studio-translation-add">{busy ? "Starting…" : "Start the translation"}</Button>
    </div> : null}
    {/* // rule-policy: technical studio-remaining 2026-12-26 owner (STUDIO-REMAINING): Document Studio screens and helpers for the remaining items (fixed rules STUDIO-REMAINING); display and steps the server enforces, no configurable value. */}
    <p className="mt-1 text-[11px] text-foreground-500">The system does not translate by itself: a person (or Logi, from the editor) writes the translated text, and it is approved like any document.</p>
  </section>;
}

export default function StudioRelations({ item, items, versions, relations, onOpen, onChanged }: {
  item: StudioItem; items: StudioItem[]; versions?: StudioVersion[]; relations: Relations | null; onOpen?: (id: string) => void; onChanged: () => Promise<void> | void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [level, setLevel] = useState<StudioDefault["level"]>("organisation");
  const [scope, setScope] = useState("");
  const [pending, setPending] = useState<{ set: string; plan: ChangePlan; title: string } | null>(null);
  const [dept, setDept] = useState(item.department ?? "");
  const [docType, setDocType] = useState(item.doc_type ?? "");
  if (!relations) return <p className="text-sm text-foreground-500">Loading…</p>;
  const run = async (work: () => Promise<unknown>, done?: string) => {
    setBusy(true); setError(""); setNotice("");
    try { await work(); await onChanged(); if (done) setNotice(done); } catch (e) { setError(e instanceof Error ? e.message : "That did not work. Please try again."); } finally { setBusy(false); }
  };
  const approve = (set: string, klass: ReleaseClass, note: string) => run(async () => {
    const r = await studioRel<{ made: Array<{ name: string; number: string }>; follow: string[] }>("approve", { set, class: klass, note });
    const said = (await Promise.all((r.follow ?? []).map((id) => followConnections(id)))).filter(Boolean).join(" ");
    setPending(null);
    setNotice(`${r.made.length} updated: ${r.made.map((m) => `${m.name} ${m.number}`).join(", ") || "nothing needed a new version"}.${said ? ` ${said}` : ""}`);
  });
  const link = (id: string, name: string) => (onOpen ? <button type="button" className="font-medium text-primary-700 hover:underline" onClick={() => onOpen(id)}>{name}</button> : <span className="font-medium">{name}</span>);
  const kindName = KIND_LABEL[item.kind].one.toLowerCase();
  const publishedOk = items.some((i) => i.id === item.id && i.status === "active");
  const scopes = (l: StudioDefault["level"]) => [...new Set(items.map((i) => (l === "department" ? i.department : i.doc_type) ?? "").filter(Boolean))].sort();
  const translatable = TEMPLATE_KINDS.includes(item.kind) || HTML_KINDS.includes(item.kind);
  return <div className="space-y-4" data-testid="studio-relations">
    <HowTo testId="studio-relations-help" items={[
      { name: "Uses", does: "The parts this one is made of. Each part uses the default, follows the one picked, or is pinned to a version." },
      { name: "Used by", does: "Everything that uses this one. When this gets a new approved version, they can all be updated together here." },
      { name: "Default", does: "The one documents use when they say Use the default. Set it for the whole organisation, a department or a document type; the most specific wins." },
      { name: "Update together", does: "Each connected document gets its own new version, all approved at once or not at all. Pinned ones are left alone. Documents already made or sent for signing never change." }]} />
    {error ? <p role="alert" className="rounded-md border border-amber-300 bg-amber-50 p-2 text-sm text-amber-900" data-testid="studio-relations-error">{error}</p> : null}
    {notice ? <p role="status" className="rounded-md border border-green-300 bg-green-50 p-2 text-sm text-green-900" data-testid="studio-relations-notice">{notice}</p> : null}

    {pending ? <ChangeReview title={pending.title} plan={pending.plan} busy={busy} onApprove={(k, n) => void approve(pending.set, k, n)}
        onCancel={() => void run(async () => { await studioRel("cancel", { set: pending.set }); setPending(null); })} />
      : relations.impact.items.length ? <ChangeReview title={`${relations.impact.items.length} connected ${relations.impact.items.length === 1 ? "item still uses" : "items still use"} an older version of this ${kindName}`} plan={relations.impact} busy={busy}
          onApprove={(k, n) => void run(async () => { const p = await studioRel<{ set: string }>("prepare", { item: item.id, note: n }); await approve(p.set, k, n); })} />
      : null}

    <section>
      <h3 className="mb-1 text-sm font-semibold text-foreground-900">Default</h3>
      {relations.default_for.length ? <ul className="mb-2 flex flex-wrap gap-2">{relations.default_for.map((d) => <li key={d.level + d.scope} className="flex items-center gap-2 rounded-full bg-primary-50 px-3 py-1 text-xs text-primary-900" data-testid="studio-default-for">
        <i className="ri-star-fill" aria-hidden="true" />Default {kindName} for {d.level === "organisation" ? "the whole organisation" : d.scope}
        <button type="button" className="underline" disabled={busy} onClick={() => void run(() => unsetDefault(item.kind, d.level, d.scope), "It is no longer the default there.")}>Remove</button></li>)}</ul>
        : <p className="mb-2 text-xs text-foreground-600">Not a default yet.</p>}
      <div className="grid gap-2 sm:grid-cols-[13rem_1fr_auto]">
        <select className={FIELD} value={level} onChange={(e) => { setLevel(e.target.value as StudioDefault["level"]); setScope(""); }} aria-label="Default for" data-testid="studio-default-level">{(Object.keys(LEVEL) as StudioDefault["level"][]).map((l) => <option key={l} value={l}>{LEVEL[l]}</option>)}</select>
        {level === "organisation" ? <span /> : <><input className={FIELD} list="studio-scopes" value={scope} maxLength={80} placeholder={level === "department" ? "Department, e.g. Admissions" : "Document type, e.g. Letter of Offer"} onChange={(e) => setScope(e.target.value)} data-testid="studio-default-scope" />
          <datalist id="studio-scopes">{scopes(level).map((x) => <option key={x} value={x} />)}</datalist></>}
        <Button size="sm" variant="outline" icon="ri-star-line" disabled={busy || !publishedOk || (level !== "organisation" && scope.trim().length < 2)} title="Documents that say Use the default then use this one; those already using another default are shown for review first"
          onClick={() => void run(async () => {
            const r = await setDefault(item.id, level, scope.trim());
            if (r.set && r.plan) setPending({ set: r.set, plan: r.plan, title: `Making this the default changes ${r.plan.items.length} connected ${r.plan.items.length === 1 ? "item" : "items"}` });
            else setNotice("It is now the default.");
          })} data-testid="studio-default-set">Make default</Button>
      </div>
    </section>

    <section className="grid gap-2 sm:grid-cols-[1fr_1fr_auto]">
      <label className="text-xs text-foreground-700">Department (picks its department defaults)<input className={FIELD} value={dept} maxLength={80} placeholder="e.g. Admissions" onChange={(e) => setDept(e.target.value)} data-testid="studio-item-department" /></label>
      <label className="text-xs text-foreground-700">Document type (picks its document-type defaults)<input className={FIELD} value={docType} maxLength={80} placeholder="e.g. Letter of Offer" onChange={(e) => setDocType(e.target.value)} data-testid="studio-item-doctype" /></label>
      <Button size="sm" variant="outline" className="self-end" disabled={busy || (dept === (item.department ?? "") && docType === (item.doc_type ?? ""))} onClick={() => void run(() => studioRel("set_scope", { item: item.id, department: dept, doc_type: docType }), "Saved.")} data-testid="studio-item-scope-save">Save</Button>
    </section>

    <StudioTree item={item} items={items} versions={versions ?? []} onOpen={onOpen} />
    {translatable ? <Translations item={item} versions={versions ?? []} onOpen={onOpen} onChanged={onChanged} /> : null}
    <section>
      <h3 className="mb-1 text-sm font-semibold text-foreground-900">Uses</h3>
      {relations.uses.length ? <ul className="divide-y divide-background-200 rounded-md border border-background-200 text-sm" data-testid="studio-uses">{relations.uses.map((u, i) => <li key={i} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2">
        <span className="w-28 text-xs capitalize text-foreground-500">{u.role === "relies_on" ? "relies on" : u.role.replace(/^override_/, "").replace(/_/g, " ")}</span>{link(u.item, u.name)}<span className="font-mono text-xs">{u.number}</span>
        <span className="rounded-full bg-background-100 px-2 py-0.5 text-xs text-foreground-700" title={REF_MODE_LABEL[u.mode].hint}>{REF_MODE_LABEL[u.mode].label}</span>
        {u.update ? <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs text-amber-900">Update available: {u.latest}</span> : null}</li>)}</ul>
        : <p className="text-xs text-foreground-600">It uses no other part.</p>}
    </section>
    <section>
      <h3 className="mb-1 text-sm font-semibold text-foreground-900">Used by</h3>
      {relations.used_by.length ? <ul className="divide-y divide-background-200 rounded-md border border-background-200 text-sm" data-testid="studio-used-by">{relations.used_by.map((u) => <li key={u.item + u.mode} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2">
        {link(u.item, u.name)}<span className="text-xs text-foreground-500">{KIND_LABEL[u.kind].one}</span><span className="font-mono text-xs">{u.number}</span>
        <span className="rounded-full bg-background-100 px-2 py-0.5 text-xs text-foreground-700">{REF_MODE_LABEL[u.mode].label}</span>
        {u.current ? <span className="text-xs text-green-700">Up to date</span> : <span className="text-xs text-amber-800">{u.mode === "pin" ? "On a pinned older version" : "On an older version"}</span>}</li>)}</ul>
        : <p className="text-xs text-foreground-600">Nothing uses this {kindName} yet.</p>}
      {relations.automations.length ? <p className="mt-2 text-xs text-foreground-700" data-testid="studio-automations">Connected: {relations.automations.map((a) => `${a.workflow.replace(/_/g, " ")} (${a.policy === "latest" ? "follows the version in use" : "pinned"})`).join(", ")}.</p> : null}
    </section>
  </div>;
}
