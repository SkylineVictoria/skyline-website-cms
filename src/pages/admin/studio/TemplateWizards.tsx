// TEMPLATE-WIZARDS (owner 2026-12-26: "Finish"): the last two guided flows of the Document Studio programme. The variable wizard adds
// one detail to a document (where it comes from, its name, what happens when it is missing); the condition wizard makes one section
// print only in some cases, including "only when a Business rule is on". Both only build what the editor's own boxes build.
// rule-policy: technical template-wizards 2026-12-26 owner (TEMPLATE-WIZARDS): the steps of the variable and condition wizards (fixed rule TEMPLATE-WIZARDS); display, and checks the server repeats when the version is saved.
import { useMemo, useState } from "react";
import Drawer from "@/components/ui/Drawer";
import Wizard, { type WizardStep } from "@/components/ui/Wizard";
import { COND_OPS, VAR_TYPES, keyFrom, newId, type Block, type Condition, type DataSource, type VarType, type Variable } from "@/lib/studioAssembly";

const FIELD = "mt-1 block w-full rounded-md border border-background-300 px-3 py-2 text-sm font-normal";
const CHOICE = (on: boolean) => `block w-full rounded-md border p-3 text-left text-sm ${on ? "border-primary-600 bg-primary-50" : "border-background-300 hover:bg-background-50"}`;
const NEEDS_VALUE = ["eq", "ne", "gt", "lt", "contains"];
const freshKey = (base: string, vars: Variable[]) => { let key = keyFrom(base); let n = 2; while (vars.some((v) => v.key === key)) key = `${keyFrom(base)}_${n++}`.slice(0, 60); return key; };
const fromCatalogue = (src: DataSource, vars: Variable[]): Variable => ({ id: newId(), key: freshKey(src.key, vars), label: src.label, type: src.type, source: { kind: "record", field: src.key }, required: false, missing: "blank" });

/** Add one variable: where it comes from, which one, what happens when it is missing. */
export function VariableWizard({ vars, catalogue, onClose, onAdd }: { vars: Variable[]; catalogue: DataSource[]; onClose: () => void; onAdd: (v: Variable, insert: boolean) => void }) {
  const [from, setFrom] = useState<"record" | "manual" | "fixed">("record");
  const [field, setField] = useState("");
  const [label, setLabel] = useState("");
  const [type, setType] = useState<VarType>("text");
  const [fixed, setFixed] = useState("");
  const [required, setRequired] = useState(true);
  const [fallback, setFallback] = useState("");
  const [insert, setInsert] = useState(true);
  const src = catalogue.find((c) => c.key === field);
  const name = from === "record" ? src?.label ?? "" : label.trim();
  const groups = useMemo(() => [...new Set(catalogue.map((c) => c.grp))], [catalogue]);
  const finish = () => {
    const missing = required ? "block" as const : fallback.trim() ? "default" as const : "blank" as const;
    const base = { id: newId(), key: freshKey(from === "record" && src ? src.key : label, vars), label: name.slice(0, 80), required, missing, ...(missing === "default" ? { default: fallback.trim() } : {}) };
    onAdd(from === "record" && src ? { ...base, type: src.type, source: { kind: "record", field: src.key } }
      : from === "fixed" ? { ...base, type: "text", required: false, missing: "blank", source: { kind: "fixed", value: fixed } }
      : { ...base, type, source: { kind: "manual" } }, insert);
  };
  const steps: WizardStep[] = [
    { id: "from", title: "Where from", body: <div className="space-y-2" data-testid="varwiz-from">
      <p className="text-sm text-foreground-700">A variable is a place in the document that is filled in each time the document is made. Where should this one come from?</p>
      {([["record", "From the record", "Filled in by the system from the student, application, staff member, course or your institute details."], ["manual", "Typed in each time", "The person making the document types it in."], ["fixed", "Always the same text", "A fixed value you set once here."]] as const).map(([id, t, d]) =>
        <button key={id} type="button" className={CHOICE(from === id)} onClick={() => setFrom(id)} data-testid={`varwiz-from-${id}`}><span className="font-semibold">{t}</span><span className="block text-xs text-foreground-600">{d}</span></button>)}</div> },
    { id: "which", title: "Which one", needs: from === "record" ? (!src ? "Pick the detail" : undefined) : label.trim().length < 2 ? "Give it a name" : from === "fixed" && !fixed.trim() ? "Type the text" : undefined, body: from === "record"
      ? <><label className="block text-sm font-medium">The detail<select className={FIELD} value={field} onChange={(e) => setField(e.target.value)} data-testid="varwiz-field"><option value="">Pick one…</option>
          {groups.map((g) => <optgroup key={g} label={g}>{catalogue.filter((c) => c.grp === g).map((c) => <option key={c.key} value={c.key}>{c.label}</option>)}</optgroup>)}</select></label>
          {src ? <p className="text-xs text-foreground-600">{src.description}{src.sample ? ` Example: ${src.sample}` : ""}</p> : null}</>
      : <><label className="block text-sm font-medium">Name<input className={FIELD} value={label} maxLength={80} placeholder="e.g. Meeting date" onChange={(e) => setLabel(e.target.value)} data-testid="varwiz-label" /></label>
          {from === "manual" ? <label className="block text-sm font-medium">Kind of answer<select className={FIELD} value={type} onChange={(e) => setType(e.target.value as VarType)} data-testid="varwiz-type">{VAR_TYPES.filter((t) => ["text", "number", "currency", "date", "boolean"].includes(t.id)).map((t) => <option key={t.id} value={t.id}>{t.label}</option>)}</select></label>
            : <label className="block text-sm font-medium">The text<input className={FIELD} value={fixed} maxLength={2000} onChange={(e) => setFixed(e.target.value)} data-testid="varwiz-fixed" /></label>}</> },
    ...(from === "fixed" ? [] : [{ id: "missing", title: "If missing", needs: undefined, body: <div className="space-y-2 text-sm" data-testid="varwiz-missing">
      <label className="flex items-start gap-2"><input type="checkbox" className="mt-0.5" checked={required} onChange={(e) => setRequired(e.target.checked)} data-testid="varwiz-required" /><span><strong>The document cannot be made without it.</strong> The person is told which detail is missing; nothing is made until it is there.</span></label>
      {!required ? <label className="block font-medium">Print this instead when it is missing (empty = print nothing)<input className={FIELD} value={fallback} maxLength={500} onChange={(e) => setFallback(e.target.value)} data-testid="varwiz-default" /></label> : null}</div> }]),
    { id: "review", title: "Review", body: <div className="space-y-2 text-sm" data-testid="varwiz-review">
      <p>You are adding <strong>{name || "—"}</strong>: {from === "record" ? "filled in from the record" : from === "manual" ? "typed in each time" : `always “${fixed}”`}{from === "fixed" ? "" : required ? "; the document is not made without it" : fallback.trim() ? `; prints “${fallback.trim()}” when missing` : "; left empty when missing"}.</p>
      <label className="flex items-center gap-2"><input type="checkbox" checked={insert} onChange={(e) => setInsert(e.target.checked)} />Also put it into the text where the cursor is</label></div> },
  ];
  return <Drawer title="Add a variable" onClose={onClose} testId="variable-wizard"><Wizard steps={steps} finishLabel="Add the variable" onFinish={finish} onCancel={onClose} testId="wizard" /></Drawer>;
}

/** Make one section print only in some cases. */
export function ConditionWizard({ blocks, vars, catalogue, blockName, onClose, onApply }: {
  blocks: Block[]; vars: Variable[]; catalogue: DataSource[]; blockName: (b: Block) => string; onClose: () => void; onApply: (index: number, when: Condition | undefined, added: Variable | null) => void;
}) {
  const [index, setIndex] = useState(-1);
  const [mode, setMode] = useState<"variable" | "rule" | "always">("variable");
  const [varId, setVarId] = useState(vars[0]?.id ?? "");
  const [op, setOp] = useState("set");
  const [val, setVal] = useState("");
  const [rule, setRule] = useState("");
  const rules = catalogue.filter((c) => c.key.startsWith("rule."));
  const block = blocks[index];
  const v = vars.find((x) => x.id === varId);
  const ruleSrc = rules.find((r) => r.key === rule);
  const words = mode === "always" ? "always prints" : mode === "rule" ? `prints only while the Business rule “${ruleSrc?.label ?? "—"}” is on` : `prints only when “${v?.label ?? "—"}” ${COND_OPS.find((o) => o.id === op)?.label ?? op}${NEEDS_VALUE.includes(op) ? ` “${val}”` : ""}`;
  const finish = () => {
    if (mode === "always") return onApply(index, undefined, null);
    if (mode === "rule" && ruleSrc) {
      const had = vars.find((x) => x.source.kind === "record" && x.source.field === ruleSrc.key);
      const added = had ? null : fromCatalogue(ruleSrc, vars);
      return onApply(index, { var: (had ?? added)!.id, op: "true" }, added);
    }
    onApply(index, { var: varId, op, ...(NEEDS_VALUE.includes(op) ? { value: val } : {}) }, null);
  };
  const steps: WizardStep[] = [
    { id: "section", title: "Section", needs: index < 0 ? "Pick the section" : undefined, body: <div className="space-y-2" data-testid="condwiz-sections">
      <p className="text-sm text-foreground-700">Which section of the document should print only in some cases?</p>
      {blocks.map((b, i) => <button key={i} type="button" className={CHOICE(index === i)} onClick={() => setIndex(i)} data-testid="condwiz-section"><span className="font-semibold">{i + 1}. {blockName(b)}</span>{b.when ? <span className="ml-2 rounded bg-amber-100 px-1 text-[11px] text-amber-900">has a condition now</span> : null}</button>)}</div> },
    { id: "when", title: "When", needs: mode === "variable" ? (!v ? "Pick the variable (add one first if there is none)" : NEEDS_VALUE.includes(op) && !val.trim() ? "Type the value to compare with" : undefined) : mode === "rule" && !ruleSrc ? "Pick the Business rule" : undefined, body: <div className="space-y-2" data-testid="condwiz-when">
      {([["variable", "Depending on a detail", "For example only when the student is under 18, or only when a discount was given."], ["rule", "Only while a Business rule is on", "Follows a Yes / No rule from Settings & Policies › Business rules, read at the moment the document is made."], ["always", "Always (remove the condition)", "The section prints every time."]] as const).map(([id, t, d]) =>
        <button key={id} type="button" className={CHOICE(mode === id)} onClick={() => setMode(id)} data-testid={`condwiz-mode-${id}`}><span className="font-semibold">{t}</span><span className="block text-xs text-foreground-600">{d}</span></button>)}
      {mode === "variable" ? <div className="grid gap-2 sm:grid-cols-3">
        <select className={FIELD} value={varId} onChange={(e) => setVarId(e.target.value)} aria-label="Variable" data-testid="condwiz-var">{vars.map((x) => <option key={x.id} value={x.id}>{x.label}</option>)}</select>
        <select className={FIELD} value={op} onChange={(e) => setOp(e.target.value)} aria-label="Test" data-testid="condwiz-op">{COND_OPS.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}</select>
        {NEEDS_VALUE.includes(op) ? <input className={FIELD} value={val} maxLength={200} placeholder="Value" onChange={(e) => setVal(e.target.value)} aria-label="Value" data-testid="condwiz-value" /> : null}</div> : null}
      {mode === "rule" ? <select className={FIELD} value={rule} onChange={(e) => setRule(e.target.value)} aria-label="Business rule" data-testid="condwiz-rule"><option value="">Pick the Business rule…</option>{rules.map((r) => <option key={r.key} value={r.key}>{r.label}</option>)}</select> : null}</div> },
    { id: "review", title: "Review", body: <p className="text-sm" data-testid="condwiz-review">Section <strong>{block ? blockName(block) : "—"}</strong> {words}. Use “Test the conditions” afterwards to see which sections print for a given case.</p> },
  ];
  return <Drawer title="Add a condition" onClose={onClose} testId="condition-wizard"><Wizard steps={steps} finishLabel="Apply" onFinish={finish} onCancel={onClose} testId="wizard" /></Drawer>;
}
