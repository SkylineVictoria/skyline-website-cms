// WIZARD-FRAMEWORK (owner 2026-12-26: "Build the change default, update and restore wizards too"): three guided flows on the shared
// wizard frame. They use the same server steps as the review panels (studio_rel, studio): nothing here can skip a check.
//   * ChangeDefaultWizard: pick the replacement -> what it affects -> approve the change set.
//   * UpdateWizard: a part has a new approved version -> the documents that follow it -> approve them together.
//   * RestoreWizard: pick an old version -> compare -> what uses it -> restore as a new draft (optionally sent for approval).
// rule-policy: technical wizard-framework 2026-12-26 owner (WIZARD-FRAMEWORK): the steps of the change default, update and restore wizards (fixed rules WIZARD-FRAMEWORK); display and steps the server enforces.
import { useEffect, useMemo, useState } from "react";
import Drawer from "@/components/ui/Drawer";
import Wizard, { type WizardStep } from "@/components/ui/Wizard";
import { followConnections } from "@/lib/studioTemplates";
import {
  KIND_LABEL, STATE_LABEL, byNumber, currentOf, numberOf, studio, studioRel,
  type ChangePlan, type ReleaseClass, type Relations, type StudioContent, type StudioDefault, type StudioItem, type StudioKind, type StudioVersion,
} from "@/lib/studioApi";

const FIELD = "mt-1 block w-full rounded-md border border-background-300 px-3 py-2 text-sm";
const CLASS: Record<ReleaseClass, string> = { patch: "A correction (1.0.1.0)", minor: "An update (1.1.0.0)", major: "A big change (2.0.0.0)" };
const LEVEL: Record<StudioDefault["level"], string> = { organisation: "The whole organisation", department: "A department", document_type: "A document type" };
const SLOTS: StudioKind[] = ["brand_kit", "logo", "brand_colour", "font", "header", "footer", "letterhead", "language_profile"];

/** The plan as a table: what gets a new version, and what is in the way. */
function PlanTable({ plan, klass }: { plan: ChangePlan; klass: ReleaseClass }) {
  return <div className="space-y-2" data-testid="flow-plan">
    {plan.items.length ? <div className="overflow-x-auto rounded-md border border-background-200"><table className="w-full text-left text-sm">
      <thead className="bg-background-50 text-xs font-semibold uppercase tracking-wide text-foreground-500"><tr><th className="px-2 py-2">Document or part</th><th className="px-2 py-2">Now</th><th className="px-2 py-2">Becomes</th><th className="px-2 py-2">Notes</th></tr></thead>
      <tbody className="divide-y divide-background-200">{plan.items.map((i) => <tr key={i.item} data-testid="flow-plan-item"><td className="px-2 py-2"><span className="font-medium">{i.name}</span> <span className="text-xs text-foreground-500">{KIND_LABEL[i.kind].one}</span></td>
        <td className="px-2 py-2 font-mono">{i.from_number}</td><td className="px-2 py-2 font-mono font-semibold">{klass === "patch" ? i.to_number : `next ${klass}`}</td>
        <td className="px-2 py-2 text-xs">{i.blocked ? <span className="text-red-700">{i.blocked}</span> : i.automations.length ? `Used by: ${i.automations.map((x) => x.replace(/_/g, " ")).join(", ")}` : <span className="text-green-700">Ready</span>}</td></tr>)}</tbody></table></div>
      : <p className="rounded-md border border-green-300 bg-green-50 p-2 text-sm text-green-900" data-testid="flow-plan-none">Nothing else has to change.</p>}
    {plan.pinned.length ? <p className="text-xs text-foreground-700">Pinned, so left as they are: {plan.pinned.map((p) => p.name).join(", ")}.</p> : null}
    <p className="text-xs text-foreground-600">Each one gets its own new version, all together or none. The versions in use today stay on file; documents already made or sent for signing never change.</p>
  </div>;
}
const blockedNote = (plan: ChangePlan | null) => (plan?.items.some((i) => i.blocked) ? "Finish the items marked in red first" : undefined);
const ClassAndNote = ({ klass, setKlass, note, setNote }: { klass: ReleaseClass; setKlass: (k: ReleaseClass) => void; note: string; setNote: (n: string) => void }) => <div className="grid gap-2 sm:grid-cols-[14rem_1fr]">
  <label className="text-xs text-foreground-700">This change is<select className={FIELD} value={klass} onChange={(e) => setKlass(e.target.value as ReleaseClass)} data-testid="flow-class">{(Object.keys(CLASS) as ReleaseClass[]).map((c) => <option key={c} value={c}>{CLASS[c]}</option>)}</select></label>
  <label className="text-xs text-foreground-700">Note for the history (optional)<input className={FIELD} value={note} maxLength={500} onChange={(e) => setNote(e.target.value)} /></label></div>;
async function approveSet(set: string, klass: ReleaseClass, note: string): Promise<string> {
  const r = await studioRel<{ made: Array<{ name: string; number: string }>; follow: string[] }>("approve", { set, class: klass, note });
  const said = (await Promise.all((r.follow ?? []).map((id) => followConnections(id)))).filter(Boolean).join(" ");
  return `${r.made.length} updated${r.made.length ? `: ${r.made.map((m) => `${m.name} ${m.number}`).join(", ")}` : ""}.${said ? ` ${said}` : ""}`;
}

/** Change a default: pick the replacement, see what it affects, approve everything together. */
export function ChangeDefaultWizard({ items, versions, defaults, onClose, onDone }: { items: StudioItem[]; versions: StudioVersion[]; defaults: StudioDefault[]; onClose: () => void; onDone: (said: string) => Promise<void> | void }) {
  const [slot, setSlot] = useState<StudioKind>("letterhead");
  const [level, setLevel] = useState<StudioDefault["level"]>("organisation");
  const [scope, setScope] = useState("");
  const [item, setItem] = useState("");
  const [plan, setPlan] = useState<ChangePlan | null>(null);
  const [klass, setKlass] = useState<ReleaseClass>("patch");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const published = useMemo(() => items.filter((i) => i.kind === slot && i.status === "active" && versions.some((v) => v.item_id === i.id && v.state === "published")), [items, versions, slot]);
  const now = defaults.find((d) => d.slot === slot && d.level === level && d.scope === (level === "organisation" ? "" : scope.trim()));
  const nowName = items.find((i) => i.id === now?.item_id)?.name;
  const ready = Boolean(item) && (level === "organisation" || scope.trim().length >= 2) && item !== now?.item_id;
  useEffect(() => {
    setPlan(null);
    if (!ready) return;
    let live = true;
    void studioRel<ChangePlan>("impact", { item, level, scope: level === "organisation" ? "" : scope.trim() }).then((p) => { if (live) setPlan(p); }).catch((e) => { if (live) setError(e instanceof Error ? e.message : "The effect could not be worked out."); });
    return () => { live = false; };
  }, [item, level, scope, ready]);
  const finish = async () => {
    setBusy(true); setError("");
    try {
      const r = await studioRel<{ ok?: boolean; set?: string }>("set_default", { item, level, scope: level === "organisation" ? "" : scope.trim(), note });
      const said = r.set ? await approveSet(r.set, klass, note) : "";
      await onDone(`“${items.find((i) => i.id === item)?.name}” is now the default ${KIND_LABEL[slot].one.toLowerCase()}${level === "organisation" ? "" : ` for ${scope.trim()}`}. ${said}`.trim());
    } catch (e) { setError(e instanceof Error ? e.message : "The default could not be changed. Nothing was changed."); } finally { setBusy(false); }
  };
  const scopes = [...new Set(items.map((i) => (level === "department" ? i.department : i.doc_type) ?? "").filter(Boolean))].sort();
  const steps: WizardStep[] = [
    { id: "pick", title: "Replacement", needs: !item ? "Pick the new default" : level !== "organisation" && scope.trim().length < 2 ? "Name the department or document type" : item === now?.item_id ? "That one is already the default there" : undefined, body: <>
      <p className="text-sm text-foreground-700">A default is what documents use when they say Use the default. Choose which default to change and what replaces it.</p>
      <div className="grid gap-2 sm:grid-cols-2">
        <label className="text-sm font-medium">Default of<select className={FIELD} value={slot} onChange={(e) => { setSlot(e.target.value as StudioKind); setItem(""); }} data-testid="flow-default-kind">{SLOTS.map((k) => <option key={k} value={k}>{KIND_LABEL[k].one}</option>)}</select></label>
        <label className="text-sm font-medium">For<select className={FIELD} value={level} onChange={(e) => { setLevel(e.target.value as StudioDefault["level"]); setScope(""); }} data-testid="flow-default-level">{(Object.keys(LEVEL) as StudioDefault["level"][]).map((l) => <option key={l} value={l}>{LEVEL[l]}</option>)}</select></label>
      </div>
      {level !== "organisation" ? <label className="block text-sm font-medium">{level === "department" ? "Department" : "Document type"}<input className={FIELD} list="flow-scopes" value={scope} maxLength={80} onChange={(e) => setScope(e.target.value)} data-testid="flow-default-scope" /><datalist id="flow-scopes">{scopes.map((x) => <option key={x} value={x} />)}</datalist></label> : null}
      <p className="text-sm">The default there now: <strong>{nowName ?? "none"}</strong></p>
      <label className="block text-sm font-medium">New default<select className={FIELD} value={item} onChange={(e) => setItem(e.target.value)} data-testid="flow-default-item"><option value="">{published.length ? "Pick one…" : `No published ${KIND_LABEL[slot].many.toLowerCase()} yet`}</option>{published.map((i) => <option key={i.id} value={i.id}>{i.name}</option>)}</select></label></> },
    { id: "impact", title: "What it affects", needs: !plan ? "Working out what it affects…" : blockedNote(plan), body: plan ? <><p className="text-sm text-foreground-700">These use the default of this kind and would move to the new one.</p><PlanTable plan={plan} klass={klass} /></> : <p className="text-sm text-foreground-500">Working out what it affects…</p> },
    { id: "approve", title: "Approve", needs: blockedNote(plan), body: <div className="space-y-3" data-testid="flow-approve">
      <p className="text-sm">Make <strong>{items.find((i) => i.id === item)?.name}</strong> the default {KIND_LABEL[slot].one.toLowerCase()} for {level === "organisation" ? "the whole organisation" : scope.trim()}{plan?.items.length ? `, and give ${plan.items.length} connected item${plan.items.length === 1 ? "" : "s"} a new version` : ""}.</p>
      {plan?.items.length ? <ClassAndNote klass={klass} setKlass={setKlass} note={note} setNote={setNote} /> : null}</div> },
  ];
  return <Drawer title="Change a default" onClose={onClose} testId="change-default-wizard"><Wizard steps={steps} finishLabel="Approve the change" busy={busy} onFinish={() => void finish()} onCancel={onClose} error={error} testId="wizard" /></Drawer>;
}

/** A part has a new approved version: update everything that follows it, together. */
export function UpdateWizard({ item, relations, onClose, onDone }: { item: StudioItem; relations: Relations; onClose: () => void; onDone: (said: string) => Promise<void> | void }) {
  const [klass, setKlass] = useState<ReleaseClass>("patch");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const plan = relations.impact;
  const finish = async () => {
    setBusy(true); setError("");
    try { const p = await studioRel<{ set: string }>("prepare", { item: item.id, note }); await onDone(await approveSet(p.set, klass, note)); }
    catch (e) { setError(e instanceof Error ? e.message : "The update did not go through. Nothing was changed."); } finally { setBusy(false); }
  };
  const steps: WizardStep[] = [
    { id: "change", title: "The change", body: <div className="space-y-2 text-sm" data-testid="flow-update-change">
      <p><strong>{item.name}</strong> has a newer approved version than the one {plan.items.length} connected item{plan.items.length === 1 ? " uses" : "s use"}.</p>
      <p className="text-foreground-700">Updating gives each of them a new version that uses the new {KIND_LABEL[item.kind].one.toLowerCase()}. You review the list, then approve them together.</p></div> },
    { id: "impact", title: "What it affects", needs: blockedNote(plan), body: <PlanTable plan={plan} klass={klass} /> },
    { id: "approve", title: "Approve", needs: !plan.items.length ? "Nothing needs updating" : blockedNote(plan), body: <div className="space-y-3"><p className="text-sm">Approve a new version of {plan.items.length} item{plan.items.length === 1 ? "" : "s"}, all together.</p><ClassAndNote klass={klass} setKlass={setKlass} note={note} setNote={setNote} /></div> },
  ];
  return <Drawer title={`Update what uses ${item.name}`} onClose={onClose} testId="update-wizard"><Wizard steps={steps} finishLabel={`Approve and update all ${plan.items.length}`} busy={busy} onFinish={() => void finish()} onCancel={onClose} error={error} testId="wizard" /></Drawer>;
}

const lines = (c: StudioContent): string[] => {
  if (c.html !== undefined) { const d = new DOMParser().parseFromString(c.html, "text/html"); return [...d.body.querySelectorAll("p, h1, h2, h3, h4, li, td, th")].map((e) => e.textContent?.trim() ?? "").filter(Boolean); }
  return JSON.stringify(c, null, 1).split("\n").map((l) => l.trim()).filter((l) => l && l !== "{" && l !== "}");
};

/** Restore an old version: it becomes a new draft version; nothing published is rewritten. */
export function RestoreWizard({ item, versions, relations, onClose, onDone }: { item: StudioItem; versions: StudioVersion[]; relations: Relations | null; onClose: () => void; onDone: (said: string) => Promise<void> | void }) {
  const mine = useMemo(() => versions.filter((v) => v.item_id === item.id).sort(byNumber), [versions, item.id]);
  const current = currentOf(mine);
  const older = mine.filter((v) => v.id !== current?.id && (v.state === "published" || v.state === "approved" || v.state === "draft" || v.state === "rejected"));
  const [from, setFrom] = useState("");
  const [note, setNote] = useState("");
  const [klass, setKlass] = useState<ReleaseClass>("minor");
  const [submit, setSubmit] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const old = mine.find((v) => v.id === from);
  const a = old ? lines(old.content) : [], b = current ? lines(current.content) : [];
  const inA = new Set(a), inB = new Set(b);
  const finish = async () => {
    if (!old) return;
    setBusy(true); setError("");
    try {
      await studio("checkout", { item: item.id, from: old.id, ...(current ? { class: klass } : {}) });
      const r = await studio<{ number: string }>("checkin", { item: item.id, note: note.trim() || `Restored from ${numberOf(old)}` });
      if (submit) await studio("submit", { item: item.id, note: `Restored from ${numberOf(old)}` });
      await onDone(`Version ${numberOf(old)} was restored as the new draft ${r.number}${submit ? " and sent for approval" : ""}. The version in use stays until it is approved.`);
    } catch (e) { setError(e instanceof Error ? e.message : "The version could not be restored."); } finally { setBusy(false); }
  };
  const blocked = item.checked_out_by ? "It is checked out: check it in or release it first" : mine.some((v) => v.state === "in_review") ? "A version is waiting for approval: finish that first" : item.status === "retired" ? "It is retired: bring it back first" : undefined;
  const steps: WizardStep[] = [
    { id: "pick", title: "Version", needs: blocked ?? (!from ? "Pick the version to restore" : undefined), body: <>
      <p className="text-sm text-foreground-700">Restoring never rewrites history: the old content becomes a new draft version of <strong>{item.name}</strong>, and it is used only once approved.</p>
      <p className="text-sm">In use now: <strong className="font-mono">{current ? numberOf(current) : "not published yet"}</strong></p>
      {older.length ? <ul className="divide-y divide-background-200 rounded-md border border-background-200" data-testid="flow-restore-versions">{older.map((v) => <li key={v.id}><label className="flex cursor-pointer items-center gap-3 px-3 py-2 text-sm">
        <input type="radio" name="restore-from" checked={from === v.id} onChange={() => setFrom(v.id)} data-testid="flow-restore-pick" /><span className="font-mono font-semibold">{numberOf(v)}</span><span className="text-xs text-foreground-600">{STATE_LABEL[v.state]}</span><span className="flex-1 text-foreground-700">{v.change_note}</span></label></li>)}</ul>
        : <p className="text-sm text-foreground-500">There is no earlier version to restore.</p>}</> },
    { id: "compare", title: "Compare", body: old ? <div className="grid gap-3 md:grid-cols-2" data-testid="flow-restore-compare">
      {([[old, a, inB, "bg-green-50", "Comes back"], [current, b, inA, "bg-red-50 line-through decoration-red-400", "Goes away"]] as const).map(([v, ls, other, mark, word]) => <div key={word} className="rounded-md border border-background-200 p-3">
        <p className="mb-2 text-xs font-semibold text-foreground-700">{v ? numberOf(v) : "Nothing in use"} · {v === old ? "the version you restore" : "in use now"}</p>
        <ul className="space-y-1 text-sm">{ls.map((l, i) => <li key={i} className={other.has(l) ? "text-foreground-700" : `rounded px-1 ${mark}`} title={other.has(l) ? undefined : word}>{l}</li>)}{!ls.length ? <li className="text-foreground-500">No text.</li> : null}</ul></div>)}</div> : <p className="text-sm text-foreground-500">Pick a version first.</p> },
    { id: "impact", title: "What uses it", body: <div className="space-y-2 text-sm" data-testid="flow-restore-impact">
      {relations?.used_by.length ? <><p>{relations.used_by.length} item{relations.used_by.length === 1 ? " uses" : "s use"} this {KIND_LABEL[item.kind].one.toLowerCase()}. They keep the version they have until the restored one is approved; then you can update them together from Relationships.</p>
        <ul className="list-disc pl-5">{relations.used_by.map((u) => <li key={u.item + u.mode}>{u.name} <span className="text-xs text-foreground-500">{KIND_LABEL[u.kind].one} · {u.number}</span></li>)}</ul></> : <p>Nothing else uses this {KIND_LABEL[item.kind].one.toLowerCase()}.</p>}
      {relations?.automations.length ? <p className="text-amber-900">Connected: {relations.automations.map((x) => x.workflow.replace(/_/g, " ")).join(", ")}. The workflow changes only when the restored version is approved.</p> : null}</div> },
    { id: "restore", title: "Restore", needs: blocked ?? (!old ? "Pick the version to restore" : undefined), body: <div className="space-y-3" data-testid="flow-restore-finish">
      <p className="text-sm">Restore <strong className="font-mono">{old ? numberOf(old) : "—"}</strong> as a new version.</p>
      {current ? <label className="block text-xs text-foreground-700">The restored version is<select className={FIELD} value={klass} onChange={(e) => setKlass(e.target.value as ReleaseClass)}>{(Object.keys(CLASS) as ReleaseClass[]).map((c) => <option key={c} value={c}>{CLASS[c]}</option>)}</select></label> : null}
      <label className="block text-xs text-foreground-700">Why it is restored<input className={FIELD} value={note} maxLength={500} placeholder={old ? `Restored from ${numberOf(old)}` : ""} onChange={(e) => setNote(e.target.value)} data-testid="flow-restore-note" /></label>
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={submit} onChange={(e) => setSubmit(e.target.checked)} data-testid="flow-restore-submit" />Send it for approval straight away</label></div> },
  ];
  return <Drawer title={`Restore a version of ${item.name}`} onClose={onClose} testId="restore-wizard"><Wizard steps={steps} finishLabel={submit ? "Restore and send for approval" : "Restore as a draft"} busy={busy} onFinish={() => void finish()} onCancel={onClose} error={error} testId="wizard" /></Drawer>;
}
