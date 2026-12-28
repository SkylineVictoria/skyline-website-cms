// WIZARD-FRAMEWORK (owner 2026-12-26): the guided way to make any reusable part of Document Studio (a logo, colours, a font, a
// header, a footer, a letterhead, a language profile, a policy, a clause, a declaration, a reusable section): What it is -> (policies
// and clauses: the regulatory requirements it answers) -> Content -> Review. It ends with a draft, optionally sent for approval.
// rule-policy: technical wizard-framework 2026-12-26 owner (WIZARD-FRAMEWORK): the steps of the part wizard (fixed rules WIZARD-FRAMEWORK); display and steps the server enforces.
import { useEffect, useState } from "react";
import Drawer from "@/components/ui/Drawer";
import Wizard, { type WizardStep } from "@/components/ui/Wizard";
import { useWizardDraft } from "@/lib/wizardDraft";
import StudioContentEditor from "./StudioContent";
import VersionLegend from "./VersionLegend";
import { compliance, loadRegister, type RegRequirement, type RegSource } from "@/lib/studioCompliance";
import PartPicker from "./PartPicker";
import { policySteps } from "./PolicySteps";
import LetterheadPicker from "./LetterheadPicker";
import { KIND_LABEL, PICTURE_KINDS, pictureUrl, blankContent, byNumber, defaultOf, freeName, numberOf, studio, type ReleaseClass, type StudioContent, type StudioItem, type StudioKind, type StudioVersion } from "@/lib/studioApi";
import { useStudioShared } from "@/lib/studioContext";
import { BusinessStep, ColourStep, FontStep, ImageStep } from "./LogoSteps";
import { studioBrand, type LogoAnswers } from "@/lib/studioAi";

// NEW-VERSION-FIRST: these are usually one item that improves, so the wizard offers "a new version of the one you have" first
// owner 2026-12-28: a logo made here is always a separate new logo (a new version of one is made from its own screen)
// owner 2026-12-28 "only new logo": the logo wizard always makes a new logo (a new version of one is made by Edit on its row)
// owner 2026-12-28 ("fix all wizards"): New always makes a new item; a new version is made with Edit on the item's own row
const IMPROVES: StudioKind[] = [];

const ANSWERS: StudioKind[] = ["policy", "clause", "declaration"];
const HINT: Partial<Record<StudioKind, string>> = {
  logo: "Upload the logo as a picture. Documents print it from the letterhead.", brand_colour: "List your brand colours once; letterheads and Logi use them.", font: "The font documents print in.",
  header: "What prints at the top of each page: your organisation's details and where they sit.", footer: "What prints at the bottom of each page: address, contacts, RTO and CRICOS codes.",
  letterhead: "Puts a logo, header and footer together with the page settings. Pick a brand kit to fill it in one go.", language_profile: "The language, tone and formats documents are written in.",
  policy: "Approved wording that documents link instead of repeating.", clause: "One reusable paragraph of approved wording.", declaration: "A statement a person agrees to and signs under.", body: "A reusable section of text for more than one document.",
};

export default function ComponentWizard({ kinds, items, versions, onClose, onMade, presetName }: { kinds: StudioKind[]; items: StudioItem[]; versions: StudioVersion[]; onClose: () => void; onMade: (id: string) => Promise<void> | void; presetName?: string }) {
  const shared = useStudioShared();
  // rule-policy: technical new-version-first 2026-12-26 owner (NEW-VERSION-FIRST): the next-version choice in the part wizard (fixed rule NEW-VERSION-FIRST); display and steps the server enforces, no configurable value.
  const targetsOf = (k: StudioKind) => (IMPROVES.includes(k) ? items.filter((i) => i.kind === k && i.status === "active" && !i.checked_out_by) : []);
  // rule-policy: technical new-version-first 2026-12-26 owner (NEW-VERSION-FIRST): the next-version choice in the part wizard (fixed rule NEW-VERSION-FIRST); display and steps the server enforces, no configurable value.
  const firstTarget = (k: StudioKind) => { const t = targetsOf(k); return (t.find((i) => i.id === defaultOf(shared.defaults, k)) ?? t[0])?.id ?? ""; };
  const latest = (id: string, k: StudioKind) => (versions.filter((v) => v.item_id === id).sort(byNumber)[0]?.content ?? blankContent(k)) as StudioContent;
  const t0 = firstTarget(kinds[0]);
  // rule-policy: technical new-version-first 2026-12-26 owner (NEW-VERSION-FIRST): the next-version choice in the part wizard (fixed rule NEW-VERSION-FIRST); display and steps the server enforces, no configurable value.
  const [a, set, clear, resumed] = useWizardDraft(`studio-part2-${kinds.join("-")}${presetName ? `-${presetName}` : ""}`, { kind: kinds[0], target: t0, cls: "minor" as ReleaseClass, note: "", name: "", description: "", requirements: [] as string[], submit: true, publish: true, logoAsk: {} as LogoAnswers, content: (t0 ? latest(t0, kinds[0]) : blankContent(kinds[0])) as StudioContent });
  const targets = targetsOf(a.kind);
  const target = targets.find((i) => i.id === a.target);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [register, setRegister] = useState<{ sources: RegSource[]; requirements: RegRequirement[] } | null>(null);
  const answers = ANSWERS.includes(a.kind);
  // LOGO-QUESTIONS (owner 2026-12-28: "at time of creation of logo we ask these questions and create based on answers"): name, colours
  // from what was uploaded under Brand colours, Font and Image, plus a description for the AI; the Content step draws logos from them
  // rule-policy: technical logo-questions 2026-12-28 owner (LOGO-QUESTIONS): the questions asked before logos are drawn; display only, no configurable value.
  // what was uploaded under Brand colours, Font and Image (published), newest version of each
  // the published version, else the latest one (a new one saved here shows straight away, marked as waiting for approval)
  // rule-policy: technical logo-wizard 2026-12-28 owner (LOGO-WIZARD): logo options keep the admin's colours, font, symbol and words; display only, no configurable value.
  const publishedOf = (k: StudioKind) => items.filter((i) => i.kind === k && i.status === "active").map((i) => {
    const mine = versions.filter((x) => x.item_id === i.id).sort(byNumber);
    // rule-policy: technical logo-wizard 2026-12-28 owner (LOGO-WIZARD): logo options keep the admin's colours, font, symbol and words; display only, no configurable value.
    const pub = mine.find((x) => x.state === "published");
    // rule-policy: technical logo-wizard 2026-12-28 owner (LOGO-WIZARD): logo options keep the admin's colours, font, symbol and words; display only, no configurable value.
    return { item: pub ? i : { ...i, name: `${i.name} (waiting for approval)` }, v: pub ?? mine[0] };
  }).filter((x) => x.v);
  const sets = publishedOf("brand_colour").map(({ item, v }) => { const c = (v!.content as StudioContent).colours; return { name: item.name, colours: Array.isArray(c) ? c.map((x) => x.hex).filter(Boolean) : [] }; }).filter((x) => x.colours.length);
  const fonts = publishedOf("font").map(({ item, v }) => { const c = v!.content as StudioContent & { family?: string; fallback?: string }; return { name: item.name, css: `"${c.family ?? "Arial"}", ${c.fallback ?? "Arial, sans-serif"}` }; });
  const images = publishedOf("image").map(({ item, v }) => ({ name: item.name, path: (v!.content as StudioContent).file?.path ?? "" })).filter((x) => x.path);
  const [thumbs, setThumbs] = useState<Record<string, string>>({});
  const imageKey = images.map((i) => i.path).join("|");
  useEffect(() => {
    if (a.kind !== "logo" || !imageKey) return;
    let on = true;
    void Promise.all(imageKey.split("|").map(async (p) => [p, await pictureUrl(p).catch(() => "")] as const)).then((all) => { if (on) setThumbs(Object.fromEntries(all)); });
    return () => { on = false; };
  }, [a.kind, imageKey]);
  useEffect(() => {
    if (a.kind === "logo" && !a.logoAsk?.name) void studioBrand().then((b) => { if (b.name) set({ logoAsk: { ...a.logoAsk, name: b.name } }); }).catch(() => undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, when Logo is picked
  }, [a.kind]);
  // owner 2026-12-28 "remove logo type": the logo types are no longer asked; old picks in a kept draft are ignored
  const ask: LogoAnswers = { ...(a.logoAsk ?? {}), types: undefined };
  const setAsk = (p: Partial<LogoAnswers>) => set({ logoAsk: { ...ask, ...p } });
  const PICK = (on: boolean) => `rounded-md border px-3 py-1.5 text-xs ${on ? "border-primary-600 bg-primary-50 font-semibold" : "border-background-300 hover:bg-background-50"}`;
  // LOGO-STEPS (owner 2026-12-28: "add in wizard"): brand colours, font and image are steps of the logo wizard: pick one already
  // uploaded or add a new one there (it is saved under its own kind and sent for approval, and used for this logo straight away)
  // rule-policy: technical logo-steps 2026-12-28 owner (LOGO-STEPS): brand colours, font and image as steps of the logo wizard; display and steps the server enforces, no configurable value.
  const [adding, setAdding] = useState("");
  const [madeNote, setMadeNote] = useState("");
  const addPart = async (kind: StudioKind, name: string, content: StudioContent, after: () => void) => {
    setAdding(kind); setError("");
    // rule-policy: technical logo-wizard 2026-12-28 owner (LOGO-WIZARD): the logo wizard's steps and suggestions; display and steps the server enforces, no configurable value.
    try { const r = await studio<{ item: string }>("create", { kind, name, description: "Made in the logo wizard", content }); await studio("submit", { item: r.item, note: "Sent from the logo wizard" }); after(); setMadeNote(`“${name}” is saved under ${KIND_LABEL[kind].many} and sent for approval.`); }
    catch (e) { setError(e instanceof Error ? e.message : "It could not be saved."); } finally { setAdding(""); }
  };
  const note = madeNote ? <p className="rounded-md bg-green-50 p-2 text-xs text-green-900">{madeNote}</p> : null;
  const colourStep = <ColourStep ask={ask} setAsk={setAsk} sets={sets} save={addPart} adding={adding} />;
  const fontStep = <FontStep ask={ask} setAsk={setAsk} fonts={fonts} save={addPart} adding={adding} />;
  const imageStep = <ImageStep ask={ask} setAsk={setAsk} images={images} thumbs={thumbs} onThumb={(p, u) => setThumbs((t) => ({ ...t, [p]: u }))} save={addPart} adding={adding} />;
  const logoSteps: WizardStep[] = a.kind === "logo" ? [
    { id: "business", title: "Business", needs: !(ask.name ?? "").trim() ? "Give the name shown on the logo" : !(ask.initials ?? "").trim() ? "Give the initials" : !(ask.industry ?? "").trim() ? "Say the industry" : !(ask.products ?? "").trim() && !(ask.description ?? "").trim() ? "Say what the business does or offers" : ask.taglineMode === "custom" && !(ask.tagline ?? "").trim() ? "Write the tagline (or pick No tagline)" : undefined, body: <BusinessStep ask={ask} setAsk={setAsk} /> },
    { id: "colours", title: "Colours", body: colourStep },
    { id: "font", title: "Font", body: fontStep },
    { id: "image", title: "Image", body: imageStep },
  ] : [];
  // rule-policy: technical logo-steps 2026-12-28 owner (LOGO-STEPS): brand colours, font and image as steps of the logo wizard; display and steps the server enforces, no configurable value.
  useEffect(() => { if (answers && !register) void loadRegister().then((r) => setRegister({ sources: r.sources, requirements: r.requirements.filter((q) => q.status === "active") })).catch(() => setRegister({ sources: [], requirements: [] })); }, [answers, register]);
  const one = KIND_LABEL[a.kind].one.toLowerCase();
  const text = (a.content.html ?? "").replace(/<[^>]*>/g, "").trim();
  // STUDIO-UNIQUE-NAMES: names are unique per kind (the database refuses a repeat); the wizard fills in a free one and warns before Continue
  const nameTaken = items.some((i) => i.kind === a.kind && i.name.trim().toLowerCase() === a.name.trim().toLowerCase());

  // owner 2026-12-28 "dont allow manual names": a new logo is named by the system (the next free "Logo n"), never typed
  const autoName = !target;
  useEffect(() => { if (presetName) { if (a.name !== presetName) set({ name: presetName }); return; } if (autoName && (!a.name.trim() || nameTaken || !new RegExp(`^${KIND_LABEL[a.kind].one} \\d+$`).test(a.name))) set({ name: freeName(items, a.kind) }); });
  // rule-policy: technical one-in-use 2026-12-28 owner (LOGO-WIZARD): one logo, header, footer and letterhead in use, never edited; uploads and picked designs; the server checks every step.
  const contentNeeds = a.kind === "letterhead" && !target ? (a.content.logo || a.content.header ? undefined : "Click a letterhead") : PICTURE_KINDS.includes(a.kind) ? (a.content.file ? undefined : "Upload the picture") : a.content.html !== undefined || ["header", "footer", "policy", "clause", "declaration", "body", "signature_block", "form_component", "email_component"].includes(a.kind) ? (text ? undefined : "Write the content") : undefined;
  const finish = async () => {
    setBusy(true); setError("");
    try {
      if (target) {
        // the existing item gets this as its next version (after approval); no second item is made
        await studio("checkout", { item: target.id, class: a.cls });
        await studio("checkin", { item: target.id, note: a.note.trim(), content: a.content });
        if (a.submit) await studio("submit", { item: target.id, note: "Sent from the wizard" });
        clear();
        await onMade(target.id);
        return;
      }
      // POLICY-ON-LETTERHEAD (owner 2026-12-28): a new policy inherits the letterhead in use, so a new letterhead moves its version
      let content = a.content;
      // rule-policy: technical policy-writer 2026-12-28 owner (POLICY-WRITER): new policies are written by the AI on the letterhead in use and can inherit other policies; display and steps the server checks.
      if (a.kind === "policy") {
        // rule-policy: technical policy-writer 2026-12-28 owner (POLICY-WRITER): new policies are written by the AI on the letterhead in use and can inherit other policies; display and steps the server checks.
        const lh = items.find((i) => i.kind === "letterhead" && i.status === "active" && i.is_default);
        const lv = lh ? versions.filter((v) => v.item_id === lh.id && v.state === "published").sort(byNumber)[0] : undefined;
        const parts = (Array.isArray((content as Record<string, unknown>).parts) ? (content as Record<string, unknown>).parts : []) as Array<Record<string, unknown>>;
        if (lh && lv && !parts.some((p) => p.role === "letterhead")) content = { ...content, parts: [...parts, { role: "letterhead", item: lh.id, version: lv.id, mode: "inherit" }] } as StudioContent;
      }
      const r = await studio<{ item: string }>("create", { kind: a.kind, name: a.name.trim(), description: a.description.trim(), content });
      for (const q of answers ? a.requirements : []) await compliance("link", { requirement: q, item: r.item });
      // rule-policy: technical policy-steps 2026-12-28 owner (POLICY-STEPS): a new policy goes Inherits, Write, Variables, Publish; publishing now makes 1.0.0.0, the server checks who may approve.
      if (a.submit || policyFlow) await studio("submit", { item: r.item, note: "Sent from the wizard" });
      // POLICY-STEPS: Publish it now makes it version 1.0.0.0 (the server checks who may approve)
      // rule-policy: technical policy-steps 2026-12-28 owner (POLICY-STEPS): a new policy goes Inherits, Write, Variables, Publish; publishing now makes 1.0.0.0, the server checks who may approve.
      if (policyFlow && a.publish) await studio("approve", { item: r.item, note: "Published from the wizard" });
      clear();
      await onMade(r.item);
    } catch (e) { setError(e instanceof Error ? e.message : "It could not be made. Please try again."); } finally { setBusy(false); }
  };
  // rule-policy: technical policy-steps 2026-12-28 owner (POLICY-STEPS): a new policy goes Inherits, Write, Variables, Publish; publishing now makes 1.0.0.0, the server checks who may approve.
  const policyFlow = a.kind === "policy" && !target && kinds.length === 1;
  // rule-policy: technical policy-steps 2026-12-28 owner (POLICY-STEPS): a new policy goes Inherits, Write, Variables, Publish; publishing now makes 1.0.0.0, the server checks who may approve.
  const lhName = items.find((i) => i.kind === "letterhead" && i.status === "active" && i.is_default)?.name;
  const steps: WizardStep[] = policyFlow ? policySteps({ name: a.name, content: a.content, set: (c) => set({ content: c }), items, versions, onError: setError, publish: a.publish, setPublish: (v) => set({ publish: v }), letterhead: lhName }) : [
    { id: "what", title: "What", needs: target ? (a.note.trim().length < 3 ? "Say what changed" : undefined) : a.name.trim().length < 2 ? "Give it a name" : nameTaken ? "That name is taken: pick another" : undefined, body: <>
      {/* // rule-policy: technical new-version-first 2026-12-26 owner (NEW-VERSION-FIRST): the next-version choice in the part wizard (fixed rule NEW-VERSION-FIRST); display and steps the server enforces, no configurable value. */}
      {kinds.length > 1 ? <div className="flex flex-wrap gap-2">{kinds.map((k) => <button key={k} type="button" onClick={() => { const t = firstTarget(k); set({ kind: k, target: t, content: t ? latest(t, k) : blankContent(k) as StudioContent, requirements: [] }); }} data-testid={`part-kind-${k}`}
        className={`rounded-md border px-3 py-1.5 text-sm ${k === a.kind ? "border-primary-600 bg-primary-50 font-semibold" : "border-background-300 hover:bg-background-50"}`}><i className={`${KIND_LABEL[k].icon} mr-1`} aria-hidden="true" />{KIND_LABEL[k].one}</button>)}</div> : null}
      {a.kind === "logo" ? null : <p className="text-sm text-foreground-700">{HINT[a.kind] ?? `A ${one} you can reuse in documents.`}</p>}
      {/* // rule-policy: technical new-version-first 2026-12-26 owner (NEW-VERSION-FIRST): the wizard offers the next version of an existing item first (fixed rule NEW-VERSION-FIRST); display and steps the server enforces. */}
      {targets.length ? <div className="space-y-2" data-testid="part-version-choice">
        <button type="button" className={`block w-full rounded-md border p-3 text-left text-sm ${target ? "border-primary-600 bg-primary-50" : "border-background-300 hover:bg-background-50"}`} onClick={() => { const t = a.target || firstTarget(a.kind); set({ target: t, content: latest(t, a.kind) }); }} data-testid="part-as-version">
          <span className="font-semibold">A new version of a {one} you already have</span><span className="block text-xs text-foreground-600">It keeps its name and its place in every document. Its number moves on (for example 1.0.0.0 to 1.1.0.0) and whatever inherits it updates with it.</span></button>
        <button type="button" className={`block w-full rounded-md border p-3 text-left text-sm ${!target ? "border-primary-600 bg-primary-50" : "border-background-300 hover:bg-background-50"}`} onClick={() => set({ target: "", content: blankContent(a.kind) as StudioContent })} data-testid="part-as-new">
          <span className="font-semibold">A separate new {one}</span><span className="block text-xs text-foreground-600">A different item with its own versions. It starts at 1.0.0.0 and nothing uses it until you pick it somewhere.</span></button>
      </div> : null}
      {target ? <div className="grid gap-2 sm:grid-cols-2">
        <label className="block text-sm font-medium">Which one<select className="mt-1 block w-full rounded-md border border-background-300 px-3 py-2 text-sm font-normal" value={a.target} onChange={(e) => set({ target: e.target.value, content: latest(e.target.value, a.kind) })} data-testid="part-target">
          {/* // rule-policy: technical new-version-first 2026-12-26 owner (NEW-VERSION-FIRST): the next-version choice in the part wizard (fixed rule NEW-VERSION-FIRST); display and steps the server enforces, no configurable value. */}
          {targets.map((i) => { const v = versions.filter((x) => x.item_id === i.id && x.state === "published").sort(byNumber)[0]; return <option key={i.id} value={i.id}>{i.name}{v ? ` (now ${numberOf(v)})` : ""}{i.id === defaultOf(shared.defaults, a.kind) ? " · default" : ""}</option>; })}</select></label>
        <VersionLegend own testId="part-legend" />
        {/* // rule-policy: technical new-version-first 2026-12-26 owner (NEW-VERSION-FIRST): the next-version choice in the part wizard (fixed rule NEW-VERSION-FIRST); display and steps the server enforces, no configurable value. */}
        <label className="block text-sm font-medium sm:col-span-2">What changed<input className="mt-1 block w-full rounded-md border border-background-300 px-3 py-2 text-sm font-normal" value={a.note} maxLength={500} placeholder="e.g. New logo artwork" onChange={(e) => set({ note: e.target.value })} data-testid="part-note" /></label>
      </div> : null}
      <div className={target ? "hidden" : "space-y-3"}>
      <p className="text-sm text-foreground-700" data-testid="part-name">It will be called <strong>{a.name}</strong> (the system names it).</p>
      {nameTaken ? <p className="text-xs text-red-700" data-testid="part-name-taken">There is already a {one} called “{a.name.trim()}”. Pick another name.</p> : null}
      {/* // rule-policy: technical new-version-first 2026-12-26 owner (NEW-VERSION-FIRST): the next-version choice in the part wizard (fixed rule NEW-VERSION-FIRST); display and steps the server enforces, no configurable value. */}
      <label className="hidden">What it is for (optional)<input className="mt-1 block w-full rounded-md border border-background-300 px-3 py-2 text-sm" value={a.description} maxLength={1000} onChange={(e) => set({ description: e.target.value })} /></label>
</div></> },
    ...logoSteps,
    // rule-policy: technical policy-writer 2026-12-28 owner (POLICY-WRITER): new policies are written by the AI on the letterhead in use and can inherit other policies; display and steps the server checks.
    ...(answers && !presetName ? [{ id: "requirements", title: "Requirements", body: <div className="space-y-2 text-sm" data-testid="part-requirements">
      <p className="text-foreground-700">Which regulatory requirements does this {one} answer? Tick them and each document's compliance review will show this {one} against them. You can leave this empty and link them later in the register.</p>
      {!register ? <p className="text-foreground-500">Loading the Regulatory Register…</p> : register.requirements.length ? <ul className="max-h-72 space-y-1 overflow-y-auto rounded-md border border-background-200 p-2">{register.requirements.map((q) => <li key={q.id}>
        <label className="flex items-start gap-2"><input type="checkbox" className="mt-1" checked={a.requirements.includes(q.id)} onChange={(e) => set({ requirements: e.target.checked ? [...a.requirements, q.id] : a.requirements.filter((x) => x !== q.id) })} />
          <span><span className="font-medium">{q.title}</span><span className="block text-xs text-foreground-500">{register.sources.find((s) => s.id === q.source_id)?.title} · {q.clause_ref}</span></span></label></li>)}</ul>
        : <p className="text-foreground-500">The Regulatory Register has no requirements yet. Add them under Shared Content › Regulatory requirements, then link this {one} there.</p>}
    </div> } as WizardStep] : []),
    { id: "content", title: "Content", needs: contentNeeds, body: <div data-testid="part-content">{(a.kind === "header" || a.kind === "footer") && !target ? <PartPicker kind={a.kind} value={a.content} onChange={(c) => set({ content: c })} items={items} versions={versions} />
      // rule-policy: technical policy-writer 2026-12-28 owner (POLICY-WRITER): new policies are written by the AI on the letterhead in use and can inherit other policies; display and steps the server checks.
      : a.kind === "letterhead" && !target ? <LetterheadPicker value={a.content} onChange={(c) => set({ content: c })} items={items} versions={versions} /> : <StudioContentEditor logoAsk={a.kind === "logo" ? ask : undefined} key={a.target || "new"} kind={a.kind} value={a.content} onChange={(c) => set({ content: c })} items={items} versions={versions} onError={setError} />}</div> },
    { id: "review", title: "Review", body: <div className="space-y-2 text-sm" data-testid="part-review">
      {target ? <p data-testid="part-review-version">You are about to save this as the <strong>next version of “{target.name}”</strong> ({a.note || "—"}). No new {one} is made.</p>
        : <p>You are about to make <strong>{a.name || "—"}</strong>, a separate {one}, as a draft (version 0.1.0.1).</p>}
      {answers ? <p>It answers {a.requirements.length} regulatory requirement{a.requirements.length === 1 ? "" : "s"}.</p> : null}
      <label className="flex items-center gap-2"><input type="checkbox" checked={a.submit} onChange={(e) => set({ submit: e.target.checked })} data-testid="part-submit" />Send it for approval straight away</label>
      {/* // rule-policy: technical new-version-first 2026-12-26 owner (NEW-VERSION-FIRST): the next-version choice in the part wizard (fixed rule NEW-VERSION-FIRST); display and steps the server enforces, no configurable value. */}
      <p className="text-xs text-foreground-600">{target ? "Approving it moves the version number on and updates whatever inherits it. Until then the version in use stays." : "Approving it publishes version 1.0.0.0. Until then nothing uses it."}</p></div> },
  ];
  return <Drawer title={`New ${kinds.length === 1 ? KIND_LABEL[kinds[0]].one.toLowerCase() : "part"}`} onClose={onClose} testId="component-wizard">
    {/* // rule-policy: technical new-version-first 2026-12-26 owner (NEW-VERSION-FIRST): the next-version choice in the part wizard (fixed rule NEW-VERSION-FIRST); display and steps the server enforces, no configurable value. */}
    <Wizard steps={autoName && kinds.length === 1 ? steps.filter((x) => x.id !== "what") : steps} finishLabel={policyFlow ? (a.publish ? "Publish it" : "Send for approval") : target ? (a.submit ? "Save the next version and send for approval" : "Save the next version as a draft") : a.submit ? "Make it and send for approval" : "Make the draft"} busy={busy} onFinish={() => void finish()} onCancel={onClose} error={error} testId="wizard"
      notice={resumed ? <p className="rounded-md border border-sky-200 bg-sky-50 p-2 text-xs text-sky-950">You started this earlier: your answers are back.</p> : null} />
  </Drawer>;
}
