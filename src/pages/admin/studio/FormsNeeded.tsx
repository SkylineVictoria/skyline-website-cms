// FORMS-CATALOGUE (owner 2026-12-29: "implement all allforms"): under the Forms table, every form the college needs, by department:
// in place (opens it) or missing (Make it, or add a whole department's missing forms as drafts). Drafts only: nothing is published.
// rule-policy: technical forms-catalogue 2026-12-29 owner (FORMS-CATALOGUE): the forms the college needs; making one creates a draft the server checks; display only.
import { useMemo, useState } from "react";
import { Button } from "@/pages/admin/components/ui";
import type { StudioItem } from "@/lib/studioApi";
import { FORMS_NEEDED, type FormNeed } from "@/lib/formsNeeded";

const norm = (s: string) => s.trim().toLowerCase();

export default function FormsNeeded({ items, query, make, onDone }: {
  items: StudioItem[]; query: string; make: (f: FormNeed) => Promise<void>; onDone: () => Promise<void> }) {
  // rule-policy: technical forms-catalogue 2026-12-29 owner (FORMS-CATALOGUE): the forms the college needs, made as drafts; display only.
  const forms = useMemo(() => items.filter((i) => i.kind === "form_template" && i.status === "active"), [items]);
  // a form is in place when one has its name, or starts with it (e.g. "Application for Enrolment (standard)")
  const found = (f: FormNeed) => forms.find((i) => norm(i.name) === norm(f.name)) ?? forms.find((i) => norm(i.name).startsWith(norm(f.name.replace(/ \(.*\)$/, ""))) && !f.name.includes("("));
  const q = norm(query);
  const missing = FORMS_NEEDED.filter((f) => !found(f));
  const groups = [...new Set(FORMS_NEEDED.map((f) => f.code))].map((code) => {
    const all = FORMS_NEEDED.filter((f) => f.code === code);
    // rule-policy: technical forms-catalogue 2026-12-29 owner (FORMS-CATALOGUE): the forms the college needs, made as drafts; display only.
    return { code, dept: all[0].dept, all, missing: all.filter((f) => !found(f) && (!q || `${f.name} ${f.policy} ${f.dept}`.toLowerCase().includes(q))) };
  }).filter((g) => g.missing.length);
  const [open, setOpen] = useState<string | null>(null);
  const [busy, setBusy] = useState<{ done: number; of: number } | null>(null);
  const [sure, setSure] = useState<string | null>(null);
  const [error, setError] = useState("");

  // rule-policy: technical forms-catalogue 2026-12-29 owner (FORMS-CATALOGUE): adding many makes each missing form once, as a draft; one that exists is skipped.
  async function addAll(list: FormNeed[]) {
    setSure(null); setError(""); setBusy({ done: 0, of: list.length });
    let done = 0;
    try { for (const f of list) { if (!found(f)) await make(f); done += 1; setBusy({ done, of: list.length }); } }
    catch (e) { setError(`${done} of ${list.length} added. ${e instanceof Error ? e.message : "The next form could not be made."}`); }
    finally { setBusy(null); await onDone(); }
  }

  const have = FORMS_NEEDED.length - missing.length;
  return <div className="mt-5 space-y-3 border-t border-background-200 pt-4" data-testid="forms-needed">
    <div className="flex flex-wrap items-center gap-3">
      <p className="flex-1 text-sm text-foreground-700" data-testid="forms-needed-count"><strong>{have} of {FORMS_NEEDED.length}</strong> forms the college needs are in Document Studio. <span className="text-foreground-500">A form added here is a draft: add its questions in the Form Builder, then publish it.</span></p>
      {/* // rule-policy: technical forms-catalogue 2026-12-29 owner (FORMS-CATALOGUE): adding all asks once more before it starts; display only. */}
      {missing.length ? sure === "all" ? <span className="flex items-center gap-2 text-sm"><span>Add {missing.length} draft forms?</span>
        <Button size="sm" disabled={!!busy} onClick={() => void addAll(missing)} data-testid="forms-add-all-yes">Yes, add them</Button>
        <Button size="sm" variant="outline" onClick={() => setSure(null)}>No</Button></span>
        : <Button size="sm" icon="ri-add-line" disabled={!!busy} onClick={() => setSure("all")} data-testid="forms-add-all">Add all {missing.length} missing as drafts</Button> : null}
    </div>
    {/* // rule-policy: technical forms-catalogue 2026-12-29 owner (FORMS-CATALOGUE): the forms the college needs, made as drafts; display only. */}
    {busy ? <p role="status" className="rounded-md border border-background-200 bg-background-50 p-2 text-sm">Adding draft forms… {busy.done} of {busy.of}</p> : null}
    {error ? <p role="alert" className="rounded-md border border-amber-300 bg-amber-50 p-2 text-sm text-amber-900">{error}</p> : null}
    {groups.map((g) => <section key={g.code} className="rounded-md border border-background-200">
      <div className="flex items-center gap-3 px-3 py-2">
        <button type="button" className="flex flex-1 items-center gap-2 text-left text-sm font-semibold text-foreground-900" onClick={() => setOpen(open === g.code ? null : g.code)} aria-expanded={open === g.code || !!q} data-testid="forms-needed-dept">
          <i className={open === g.code || q ? "ri-arrow-down-s-line" : "ri-arrow-right-s-line"} aria-hidden="true" />{g.code}. {g.dept}
          <span className="font-normal text-foreground-500">{g.all.length - g.all.filter((f) => !found(f)).length} of {g.all.length} in place · {g.missing.length} missing</span></button>
        {/* // rule-policy: technical forms-catalogue 2026-12-29 owner (FORMS-CATALOGUE): a department's missing forms are added as drafts after one more click; display only. */}
        {sure === g.code ? <span className="flex items-center gap-2 text-sm">Add {g.missing.length}?<Button size="sm" disabled={!!busy} onClick={() => void addAll(g.missing)}>Yes</Button><Button size="sm" variant="outline" onClick={() => setSure(null)}>No</Button></span>
          : <Button size="sm" variant="outline" disabled={!!busy} onClick={() => setSure(g.code)} data-testid="forms-add-dept">Add {g.missing.length} as drafts</Button>}
      </div>
      {open === g.code || q ? <ul className="divide-y divide-background-200 border-t border-background-200 text-sm">{g.missing.map((f) => <li key={f.name} className="flex items-center gap-3 px-3 py-2" data-testid="form-needed-row">
        <i className="ri-error-warning-line text-amber-600" aria-hidden="true" />
        {/* // rule-policy: technical forms-catalogue 2026-12-29 owner (FORMS-CATALOGUE): the forms the college needs, made as drafts; display only. */}
        <span className="min-w-0 flex-1"><span className="font-medium">{f.name}</span><span className="block text-xs text-foreground-500">For the {f.policy}{f.sends ? ` · can send a ${f.sends.toLowerCase()} (pick it in the Form Builder)` : ""}</span></span>
        <Button size="sm" icon="ri-add-line" disabled={!!busy} onClick={() => { setBusy({ done: 0, of: 1 }); setError(""); void make(f).then(onDone, (e: unknown) => setError(e instanceof Error ? e.message : "The form could not be made.")).finally(() => setBusy(null)); }} data-testid="form-make">Make it</Button>
      </li>)}</ul> : null}
    </section>)}
    {!missing.length ? <p className="text-sm text-green-800">Every form the college needs is in Document Studio.</p> : null}
  </div>;
}
