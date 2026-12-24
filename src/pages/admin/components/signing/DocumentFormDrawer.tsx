import { useCallback, useEffect, useMemo, useState } from "react";
import { Badge, Button, Modal } from "@/pages/admin/components/ui";
import PdfPages from "@/components/signing/PdfPages";
import AddedFields from "@/components/shared/wizard/AddedFieldInput";
import DocumentFieldEditor from "./DocumentFieldEditor";
import { supabase } from "@/pages/admin/lib/supabase";
import { agentDocOf, formSpecOf, isLetter, letterHtml } from "@/lib/documentForms";
import { placedForm } from "../../../../../supabase/functions/_shared/letter-questions";
import { printedSpots } from "@/lib/agentFormSpots";
import { readBlankDocument, type BlankDocument } from "@/lib/documentFile";
import { formPreview } from "@/lib/documentPreview";
import { signingAction, type SigningTemplate } from "@/lib/signingApi";
import {
  CAN_REQUIRE, EMPTY_FORM, FIELD_TYPE_LABEL, answerProblem, applyForm, changeField, compareForm, conditionHolds, currentFields, describeChange, fieldProblem, isMajor, keepField, mergeForms, newField, readForm, removeField, resetField, sampleAnswer,
  detailReason, type AddedField, type CompareRow, type CurrentField, type FormDelta, type ReadField, type RowKind,
} from "../../../../../supabase/functions/_shared/document-form";

// DYNAMIC-DOCUMENTS (owner 2026-12-24): a new version of a document's form in four steps: the document (read by the AI, or edited by hand),
// the changes (an Admin decides each one), the preview with made-up answers, publish. Nothing changes until Publish.
// rules-register: DYNAMIC-DOCUMENTS (fixedRules.ts)
const STEPS = ["Document", "Changes", "Preview", "Publish"] as const;
const KIND: Record<RowKind, string> = { same: "Same", new: "New", removed: "Not in the new document", renamed: "Renamed", type: "Type changed", required: "Required changed", wording: "Wording changed", unsure: "Is it the same?" };
interface State { version: number; label: string; form: FormDelta; note: { sha256?: string; file?: string } | null; reasons: Record<string, string>; started: number | null; inUse: boolean; /** A letter's wording: its questions stand in it. */ html?: string | null }

export default function DocumentFormDrawer({ template, onClose, onPublished }: { template: SigningTemplate; onClose: () => void; onPublished: (message: string) => void }) {
  const [step, setStep] = useState(0);
  const [state, setState] = useState<State | null>(null);
  const letter = isLetter(template);
  // a letter as it is saved now (the list may still hold an earlier version)
  const live = letter && state ? { ...template, body_html: state.html ?? null, form: state.form } : template;
  const spec = useMemo(() => formSpecOf(live)!, [template.id, state?.html]); // eslint-disable-line react-hooks/exhaustive-deps -- the form depends on the kind of document, a letter's also on its wording
  const [form, setForm] = useState<FormDelta>(EMPTY_FORM);
  const [blank, setBlank] = useState(false);
  const [doc, setDoc] = useState<BlankDocument | null>(null);
  const [rows, setRows] = useState<CompareRow[]>([]);
  const [decided, setDecided] = useState<Record<string, string>>({});
  const [keys, setKeys] = useState<Record<string, string>>({});
  const [same, setSame] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const [all, setAll] = useState(false);
  const [phone, setPhone] = useState(false);
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [pdf, setPdf] = useState<Uint8Array | null>(null);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [conflict, setConflict] = useState("");
  // the printed words of renamed and removed questions on the pages of a PDF document
  const [spots, setSpots] = useState<Awaited<ReturnType<typeof printedSpots>> | null>(null);
  const [notice, setNotice] = useState("");
  const skyline = useMemo(() => currentFields(spec.sections, null, spec.steps), [spec]);

  const fetchState = useCallback(async (): Promise<State> => {
    const { data, error: e } = await supabase.rpc("document_form_state", { p_id: template.id, p_names: letter ? [] : skyline.map((f) => f.name) });
    if (e || !data) throw new Error(e?.message ?? "The document could not be opened.");
    const d = data as Omit<State, "form"> & { form: unknown };
    const saved = readForm(d.form) ?? EMPTY_FORM;
    if (!letter) return { ...d, form: saved };
    const html = letterHtml({ body_html: d.html && /<[a-z]/i.test(d.html) ? d.html : null, body: d.html ?? "" });
    return { ...d, html, form: placedForm(html, saved).form };
  }, [template.id]); // eslint-disable-line react-hooks/exhaustive-deps -- Skyline's own questions depend on the kind of document only
  useEffect(() => { let live = true; void fetchState().then((s) => { if (live) { setState(s); setForm(s.form); } }, (e: Error) => { if (live) setError(e.message); }); return () => { live = false; }; }, [fetchState]);
  const run = async (key: string, work: () => Promise<void>) => { if (busy) return; setBusy(key); setError(""); try { await work(); } catch (e) { setError(e instanceof Error ? e.message : "Please try again."); } finally { setBusy(""); } };

  const base = state?.form ?? EMPTY_FORM;
  const inUseFields = useMemo(() => currentFields(spec.sections, base, spec.steps), [spec, base]);
  const nowFields = useMemo(() => currentFields(spec.sections, form, spec.steps), [spec, form]);
  const labelOf = useCallback((n: string) => skyline.find((f) => f.name === n)?.label ?? n, [skyline]);
  const change = describeChange(base, form, labelOf);
  const lines = [...change.added.map((l) => `Added: ${l}`), ...change.removed.map((l) => `Removed: ${l}`), ...change.changed.map((l) => `Changed: ${l}`), ...change.wording.map((l) => `Wording: ${l}`)];
  const major = isMajor(change);
  const [v1, v2] = (state?.label ?? "1.0").split(".").map(Number);
  const next = major ? `${v1 + 1}.0` : `${v1}.${v2 + 1}`;
  const problems = form.added.map((f) => fieldProblem(f)).filter(Boolean);

  /** A letter: what Skyline fills is changed in the wording (Edit), and a signature is not a question to staff. */
  const letterRows = (list: CompareRow[]): CompareRow[] => (!letter ? list : list.filter((r) => !(r.kinds[0] === "new" && ["file", "signature"].includes(r.read?.type ?? "")))
    .map((r) => {
      const kinds = r.kinds.filter((k) => (r.current?.name.startsWith("x_") ? k !== "required" : ["removed", "unsure", "new", "same"].includes(k)));
      return { ...r, kinds: kinds.length ? kinds : ["same" as const] };
    }));
  const created = (read: ReadField, f: FormDelta): AddedField => { const made = newField(read, f, { steps: spec.steps, who: spec.who, current: nowFields }); return letter ? { ...made, required: true, showIf: undefined } : made; };
  const reset = () => { setRows([]); setDecided({}); setKeys({}); setSame(false); setForm(base); };
  const read = (file: File) => run("read", async () => {
    reset();
    const d = await readBlankDocument(file);
    setDoc(d);
    if (state?.note?.sha256 && state.note.sha256 === d.sha256) { setSame(true); return; }
    const result = await signingAction<{ fields: ReadField[] }>({
      action: "document_read", blank: true, text: d.text, pages: d.pages, current: inUseFields.map((f) => ({ name: f.name, label: f.label, type: f.type })),
      steps: spec.steps.map((s) => ({ id: s.id, label: s.label })), who: spec.who,
    });
    const compared = letterRows(compareForm(inUseFields, result.fields));
    if (compared.every((r) => r.kinds[0] === "same")) { setSame(true); return; }
    setRows(compared); setStep(1);
  });

  const reasonOf = (name: string) => (letter && !name.startsWith("x_") ? detailReason(name) || "it is part of the wording (change it with Edit)" : state?.reasons[name] ?? "");
  const removable = (f: CurrentField) => f.name.startsWith("x_") || !reasonOf(f.name);
  // whether a question of Skyline's own form can be switched between required and optional
  const canSwitch = (f: CurrentField) => removable(f) && (f.name.startsWith("x_") || f.name in CAN_REQUIRE || Boolean(skyline.find((s) => s.name === f.name)?.required));
  const shown = rows.filter((r) => r.kinds[0] !== "same");
  const kept = shown.filter((r) => r.kinds[0] === "removed" && !removable(r.current!));
  const asked = shown.filter((r) => !kept.includes(r));
  const waiting = asked.filter((r) => !decided[r.id]).length;
  const decide = (r: CompareRow, said: string, nextForm: FormDelta) => { setForm(nextForm); setDecided((d) => ({ ...d, [r.id]: said })); };
  const undo = (r: CompareRow) => {
    let f = r.current ? resetField(form, base, r.current.name) : form;
    if (keys[r.id]) f = removeField(f, keys[r.id]);
    setForm(f); setDecided((d) => { const n = { ...d }; delete n[r.id]; return n; });
  };
  const add = (r: CompareRow, f: FormDelta, said: string) => { const made = created(r.read!, f); setKeys((k) => ({ ...k, [r.id]: made.key })); setOpen(made.key); decide(r, said, { ...f, added: [...f.added, made] }); };
  const accept = (r: CompareRow) => {
    const c = r.current!, n = r.read!; let f = form;
    if (r.kinds.includes("type")) { if (removable(c)) { add(r, removeField(f, c.name), "A new question replaces the old one; old answers stay"); return; } }
    const patch: Parameters<typeof changeField>[2] = {};
    if (r.kinds.includes("renamed")) patch.label = n.label;
    if (r.kinds.includes("wording")) patch.help = n.help ?? "";
    if (r.kinds.includes("required") && (canSwitch(c) || (n.required && skyline.find((s) => s.name === c.name)?.required))) patch.required = n.required;
    if (Object.keys(patch).length) f = changeField(f, c.name, patch);
    decide(r, "The new document's version is used", f);
  };
  // The Admin answered an unsure pair: it becomes the matched question with its differences, or a new one and a missing one.
  const answerUnsure = (r: CompareRow, yes: boolean) => setRows((list) => list.flatMap((x) => {
    if (x.id !== r.id) return [x];
    if (yes) return letterRows(compareForm([r.current!], [{ ...r.read!, matches: r.current!.name, sure: true }]));
    return [{ id: `new-u-${r.current!.name}`, kinds: ["new"], read: r.read }, { id: `removed-${r.current!.name}`, kinds: ["removed"], current: r.current }] as CompareRow[];
  }));
  const edit = (f: AddedField) => setForm((x) => ({ ...x, added: x.added.map((a) => (a.key === f.key ? f : a)) }));
  const addByHand = () => {
    // its own name for good: a question added by hand in another document, by another Admin or in a later version is never taken for this one
    const made = { ...created({ label: "New question", type: "text" }, form), key: `x_new_question_${Array.from(crypto.getRandomValues(new Uint8Array(10)), (b) => String.fromCharCode(97 + (b % 26))).join("")}` };
    setForm({ ...form, added: [...form.added, made] }); setOpen(made.key); setAll(true);
  };

  useEffect(() => { if (step !== 2) return; const sample = Object.fromEntries(form.added.map((f) => [f.key, sampleAnswer(f)])); setAnswers(sample); setPdf(null); setSpots(null);
    void run("preview", async () => {
      const found = agentDocOf(template) ? await printedSpots(template, form, labelOf) : null; setSpots(found);
      setPdf(await formPreview(live, found?.printed ? { ...form, printed: found.printed } as FormDelta : form, sample));
    }); // eslint-disable-next-line react-hooks/exhaustive-deps -- when the preview opens
  }, [step]);
  const publish = () => run("publish", async () => {
    try {
      const clean = { ...form, added: form.added.map((f) => ({ ...f, choices: f.choices?.map((c) => c.trim()).filter(Boolean) })), names: Object.fromEntries(skyline.map((f) => [f.name, f.label])), ...(spots?.printed ? { printed: spots.printed } : {}) };
      const r = await signingAction<{ unchanged: boolean; label: string }>({ action: "document_form_publish", id: template.id, version: state!.version, form: clean, note: { changes: lines } }, doc?.file);
      onPublished(r.unchanged ? `No changes found. “${template.name}” stays at v${r.label}.` : `“${template.name}” is now v${r.label}: the form, the steps and the PDF together. ${letter ? "Staff are asked its questions before a letter is made. Letters already made keep theirs." : "Applications already started keep theirs."}`);
    } catch (e) {
      const said = e instanceof Error ? e.message : "";
      if (/Nothing was overwritten/.test(said)) { setConflict(said); return; }
      throw e;
    }
  });
  const takeTheirs = () => run("merge", async () => {
    const theirs = await fetchState();
    const merged = mergeForms(base, form, theirs.form);
    setState(theirs); setForm(merged.form); setConflict(""); setRows([]); setDecided({}); setStep(1); setAll(true);
    setNotice(`Your changes are now on top of v${theirs.label}.${merged.both.length ? ` You both changed ${merged.both.map((n) => merged.form.added.find((f) => f.key === n)?.label ?? labelOf(n)).join(", ")}: yours is shown, check it.` : ""}`);
  });

  const typeText = (f?: { type: CurrentField["type"]; choices?: string[] }) => (f ? FIELD_TYPE_LABEL[f.type] : "");
  const row = (r: CompareRow) => {
    const said = decided[r.id], key = keys[r.id], field = key ? form.added.find((f) => f.key === key) : undefined, c = r.current, n = r.read;
    return <li key={r.id} className="px-3 py-3" data-testid="form-change" data-kind={r.kinds.join(" ")}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0 text-sm">
          <p className="font-semibold text-foreground-950">{field?.label ?? n?.label ?? c?.label} {r.kinds.map((k) => <Badge key={k} tone={k === "new" ? "success" : k === "removed" || k === "unsure" ? "warn" : "secondary"}>{KIND[k]}</Badge>)}</p>
          {r.kinds[0] === "unsure" ? <p className="mt-1 text-foreground-700">Is “{n?.label}” in the new document the same question as “{c?.label}”?</p> : null}
          {r.kinds.includes("renamed") ? <p className="mt-1 text-foreground-600">Now: {c?.label}</p> : null}
          {r.kinds.includes("type") ? <p className="mt-1 text-foreground-600">{typeText(c)} → {typeText(n)}{removable(c!) ? "" : ` (Skyline keeps its own answers: ${reasonOf(c!.name)})`}</p> : null}
          {r.kinds.includes("required") ? <p className="mt-1 text-foreground-600">{c?.required ? "Required" : "Optional"} → {n?.required ? "Required" : "Optional"}{canSwitch(c!) ? "" : n?.required ? " (Skyline leaves it optional; add a new question to require it)" : ` (stays required: ${reasonOf(c!.name)})`}</p> : null}
          {r.kinds.includes("wording") ? <p className="mt-1 text-foreground-600">Help text: {n?.help}</p> : null}
          {r.kinds[0] === "new" && !said ? <p className="mt-1 text-foreground-600">{typeText(n)} · {n?.required ? "required" : "optional"}</p> : null}
          {r.kinds[0] === "removed" && !said ? <p className="mt-1 text-foreground-600">Removed from new forms only; old answers stay.</p> : null}
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          {said ? <><span className="text-xs font-medium text-success-800">{said}</span><Button size="sm" variant="ghost" onClick={() => undo(r)}>Undo</Button></>
            : r.kinds[0] === "unsure" ? <><Button size="sm" variant="outline" onClick={() => answerUnsure(r, true)} data-testid="change-same">Yes, the same</Button><Button size="sm" variant="outline" onClick={() => answerUnsure(r, false)} data-testid="change-different">No, a new one</Button></>
            : r.kinds[0] === "new" ? <><Button size="sm" onClick={() => add(r, form, "Added")} data-testid="change-accept">Add</Button><Button size="sm" variant="outline" onClick={() => decide(r, "Left out", form)} data-testid="change-keep">Leave out</Button></>
            : r.kinds[0] === "removed" ? <><Button size="sm" onClick={() => decide(r, "Removed from new forms", removeField(form, c!.name))} data-testid="change-accept">Remove</Button><Button size="sm" variant="outline" onClick={() => decide(r, "Kept", form)} data-testid="change-keep">Keep</Button></>
            : <><Button size="sm" onClick={() => accept(r)} data-testid="change-accept">Use the new one</Button><Button size="sm" variant="outline" onClick={() => decide(r, "Kept as it is", form)} data-testid="change-keep">Keep as it is</Button></>}
        </div>
      </div>
      {field ? <DocumentFieldEditor field={field} spec={spec} fields={nowFields} fixedType={false} onChange={edit} /> : null}
    </li>;
  };

  const allQuestions = () => <div className="space-y-3" data-testid="form-all">
    {spec.steps.map((s) => {
      const own = nowFields.filter((f) => f.step === s.id), gone = skyline.filter((f) => f.step === s.id && form.removed.includes(f.name));
      if (!own.length && !gone.length) return null;
      return <section key={s.id}><h4 className="text-xs font-semibold uppercase tracking-wide text-foreground-600">{s.label}</h4>
        <ul className="divide-y divide-background-200 rounded-md border border-background-200">{own.map((f) => {
          const mine = form.added.find((a) => a.key === f.name), why = mine ? "" : reasonOf(f.name);
          return <li key={f.name} className="px-3 py-2 text-sm" data-testid={`form-question-${f.name}`}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span>{f.label} <span className="text-xs text-foreground-500">{typeText(f)}{f.required ? " · required" : ""}</span> {mine ? <Badge tone="success">{base.added.some((a) => a.key === f.name) ? "Added" : "New"}</Badge> : null}</span>
              <span className="flex items-center gap-1.5">{why ? <span className="text-xs text-foreground-500" title={why}><i className="ri-lock-line" aria-hidden="true" /> Stays: {why}</span> : null}
                <Button size="sm" variant="ghost" onClick={() => setOpen(open === f.name ? null : f.name)} data-testid="question-edit">{open === f.name ? "Close" : "Edit"}</Button>
                {why ? null : <Button size="sm" variant="ghost" onClick={() => setForm(removeField(form, f.name))} data-testid="question-remove">Remove</Button>}</span></div>
            {open === f.name ? (mine ? <DocumentFieldEditor field={mine} spec={spec} fields={nowFields} fixedType={base.added.some((a) => a.key === f.name)} onChange={edit} />
              : <div className="mt-2 grid gap-2 sm:grid-cols-2">
                <label className="text-xs text-foreground-600">Label<input className="mt-1 w-full rounded-md border border-background-300 px-3 py-2 text-sm text-foreground-950" value={f.label} maxLength={200} onChange={(e) => setForm(changeField(form, f.name, { label: e.target.value }))} data-testid="question-label" /></label>
                <label className="text-xs text-foreground-600">Help text<input className="mt-1 w-full rounded-md border border-background-300 px-3 py-2 text-sm text-foreground-950" value={f.help ?? ""} maxLength={500} onChange={(e) => setForm(changeField(form, f.name, { help: e.target.value }))} /></label>
                {!canSwitch(f) ? null : <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={f.required} onChange={(e) => setForm(changeField(form, f.name, { required: e.target.checked }))} data-testid="question-required" /> Must be answered</label>}
              </div>) : null}
          </li>;
        })}{gone.map((f) => <li key={f.name} className="flex items-center justify-between px-3 py-2 text-sm text-foreground-500"><s>{f.label}</s><Button size="sm" variant="ghost" onClick={() => setForm(keepField(form, f.name))}>Put back</Button></li>)}</ul></section>;
    })}
    {letter && skyline.length ? <details className="rounded-md border border-background-200 px-3 py-2 text-sm" data-testid="form-details"><summary className="cursor-pointer font-medium">{skyline.length} details Skyline fills by itself</summary>
      <p className="mt-2 text-foreground-600">{skyline.map((f) => f.label).join(", ")}. To change them, use Edit.</p></details> : null}</div>;

  const sections = applyForm(spec.sections as { title?: string; fields: { name: string; label: string; type: string; required?: boolean; added?: AddedField }[] }[], form, spec.steps);
  const ready = [Boolean(state), !waiting && !problems.length && lines.length > 0, !busy, lines.length > 0][step];
  const footer = <div className="flex w-full flex-wrap justify-between gap-2">
    <Button variant="outline" disabled={Boolean(busy) || step === 0} onClick={() => setStep(step - 1)}>Back</Button>
    {step === 3 ? <Button disabled={Boolean(busy) || Boolean(conflict) || !ready} onClick={() => void publish()} data-testid="form-publish">{busy === "publish" ? "Publishing…" : `Publish v${next}`}</Button>
      : step === 0 ? <Button variant="outline" disabled={!state || Boolean(busy)} onClick={() => { setAll(true); setStep(1); }} data-testid="form-by-hand">Change the fields by hand</Button>
      : <Button disabled={Boolean(busy) || !ready} onClick={() => setStep(step + 1)} data-testid="form-next">Next</Button>}</div>;

  return <Modal open title={`Fields: ${template.name}`} width="max-w-3xl" onClose={onClose} footer={footer} busy={Boolean(busy)}>
    <ol className="mb-4 flex flex-wrap gap-1 text-xs">{STEPS.map((s, i) => <li key={s} className={`rounded-full px-2.5 py-1 ${i === step ? "bg-primary-600 text-white" : i < step ? "bg-success-100 text-success-800" : "bg-background-100 text-foreground-600"}`}>{i + 1}. {s}</li>)}</ol>
    {error ? <p className="mb-3 rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800" role="alert" data-testid="form-error">{error}</p> : null}
    {notice ? <p className="mb-3 rounded-md bg-primary-50 px-3 py-2 text-sm">{notice}</p> : null}
    {conflict ? <div className="mb-3 rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm" role="alert" data-testid="form-conflict"><p>{conflict}</p>
      <Button size="sm" className="mt-2" onClick={() => void takeTheirs()} data-testid="form-merge">Put my changes on top of theirs</Button></div> : null}

    {!state ? <p className="text-sm text-foreground-600">{error ? "" : "Loading…"}</p>
    : step === 0 ? <div className="space-y-4 text-sm" data-testid="form-step-document">
      <p>In use: <b>v{state.label}</b>, {inUseFields.length} questions{state.note?.file ? `, from ${state.note.file}` : ""}.</p>
      <label className="flex items-start gap-2"><input type="checkbox" className="mt-0.5 h-4 w-4" checked={blank} onChange={(e) => setBlank(e.target.checked)} data-testid="form-blank" /><span>This is a blank document: nobody has filled it in or signed it.</span></label>
      <label className={`block rounded-lg border border-dashed border-background-400 p-4 ${blank ? "" : "opacity-50"}`}><span className="font-semibold">Upload the new document (PDF or Word)</span>
        <span className="mt-1 block text-foreground-600">The AI lists its questions and compares them with the version in use. You decide every change.</span>
        <input type="file" accept=".pdf,.docx,application/pdf" className="mt-2 block" disabled={!blank || Boolean(busy)} data-testid="form-file" onChange={(e) => { const f = e.target.files?.[0]; if (f) void read(f); e.target.value = ""; }} /></label>
      {busy === "read" ? <p role="status" className="text-foreground-600">Reading the document… (up to a minute)</p> : null}
      {same ? <p className="rounded-md bg-success-50 px-3 py-2 font-medium text-success-800" data-testid="form-same">No changes found. The version in use stays v{state.label}.</p> : null}
    </div>

    : step === 1 ? <div className="space-y-4" data-testid="form-step-changes">
      {asked.length ? <><p className="text-sm text-foreground-600">{waiting ? `${waiting} ${waiting === 1 ? "change needs" : "changes need"} your decision.` : "Every change is decided."} {rows.length - shown.length} questions are the same.</p>
        <ul className="divide-y divide-background-200 rounded-md border border-background-200">{asked.map(row)}</ul></> : null}
      {kept.length ? <details className="rounded-md border border-background-200 px-3 py-2 text-sm" data-testid="form-protected"><summary className="cursor-pointer font-medium">{kept.length} question{kept.length === 1 ? "" : "s"} not in the new document stay{kept.length === 1 ? "s" : ""}: Skyline needs {kept.length === 1 ? "it" : "them"}</summary>
        <ul className="mt-2 space-y-1">{kept.map((r) => <li key={r.id}><b className="font-medium">{r.current!.label}</b>: {reasonOf(r.current!.name)}</li>)}</ul></details> : null}
      <div className="flex flex-wrap gap-2"><Button size="sm" variant="outline" onClick={() => setAll(!all)} data-testid="form-show-all">{all ? "Hide all questions" : "Show all questions"}</Button>
        <Button size="sm" variant="outline" icon="ri-add-line" onClick={addByHand} data-testid="form-add">Add a question</Button></div>
      {all ? allQuestions() : null}
      {!lines.length && !waiting ? <p className="text-sm text-foreground-600">Nothing changes yet.</p> : null}
    </div>

    : step === 2 ? <div className="space-y-4 text-sm" data-testid="form-step-preview">
      <div className="flex items-center justify-between"><h3 className="font-heading font-semibold">{letter ? "What staff are asked, with made-up answers" : "The form, with made-up answers"}</h3>
        <span className="flex gap-1"><Button size="sm" variant={phone ? "outline" : "primary"} onClick={() => setPhone(false)}>Computer</Button><Button size="sm" variant={phone ? "primary" : "outline"} onClick={() => setPhone(true)}>Phone</Button></span></div>
      <div className={`mx-auto space-y-3 ${phone ? "max-w-[390px]" : ""}`} data-testid="form-preview">{letter && !form.added.length ? <p>Staff are asked nothing.</p> : null}{sections.filter((s) => s.fields.some((f) => f.added || form.changed[f.name]) || (!letter && spec.steps.length < 2)).map((s, i) => <section key={i} className="rounded-md border border-background-200 p-3">
        <h4 className="font-semibold">{s.title}</h4>
        <ul className="mt-1 text-foreground-600">{s.fields.filter((f) => !f.added && !["static", "table", "terms"].includes(f.type)).map((f) => <li key={f.name}>{f.label}{f.required ? " *" : ""}</li>)}</ul>
        <AddedFields idPrefix="preview-" fields={s.fields.flatMap((f) => (f.added ? [f.added] : []))} answers={answers} onChange={(n, v) => setAnswers((a) => ({ ...a, [n]: v }))} note={(f) => `${spec.whoLabel[f.by]} answers this.`}
          errors={Object.fromEntries(form.added.filter((f) => conditionHolds(f.showIf, answers)).map((f) => [f.key, answerProblem(f, answers[f.key])]))} /></section>)}
        {change.removed.length ? <p>No longer asked: {change.removed.join(", ")}.</p> : null}</div>
      <h3 className="font-heading font-semibold">The PDF</h3>
      {spots?.unfound.length ? <p className="rounded-md bg-amber-50 px-3 py-2" data-testid="form-unfound">The printed page keeps its old words for {spots.unfound.map(labelOf).join(", ")} until you replace its PDF.</p> : null}
      {pdf ? <PdfPages source={pdf} maxWidth={680} /> : <p className="text-foreground-600">{busy ? "Making the PDF…" : "The PDF could not be made."}</p>}
    </div>

    : <div className="space-y-3 text-sm" data-testid="form-step-publish">
      <p>v{state.label} → <b>v{next}</b> ({major ? "major: the fields change" : "minor: only the wording"})</p>
      <ul className="ml-4 list-disc">{lines.map((l) => <li key={l}>{l}</li>)}</ul>
      <p className="text-foreground-600">{letter ? "Staff answer the questions before each letter is made. Letters already made never change. " : "New ones use this version. "}{state.started ? `${state.started} started and unsigned ${state.started === 1 ? "application keeps" : "applications keep"} theirs; an Admin can move one from its own page. ` : ""}{letter ? "" : "Signed ones never change. "}v{state.label} stays on file and can be brought back.</p>
    </div>}
  </Modal>;
}
