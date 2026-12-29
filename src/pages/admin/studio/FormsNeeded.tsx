// FORMS-CATALOGUE (owner 2026-12-29: "implement all allforms") and FORMS-MATCH (owner 2026-12-29, spec "Complete and Simplify" section 16):
// under the Forms table, every form the policy catalogue names, by department: in Document Studio, already handled by an existing SLIT
// screen (never offered again), or not found. A form is created one at a time after a person checks it is really missing; no bulk creation.
// rule-policy: technical forms-catalogue 2026-12-29 owner (FORMS-CATALOGUE): the forms the college needs; creating one makes a single draft the server checks; display only.
import { useMemo, useState } from "react";
import { Button } from "@/pages/admin/components/ui";
import type { StudioItem } from "@/lib/studioApi";
import { FORMS_NEEDED, type FormNeed } from "@/lib/formsNeeded";

const norm = (s: string) => s.trim().toLowerCase();
// FORMS-AUDIENCE (owner 2026-12-29: "staff should display its forms not others"): who fills in a department's forms, for the audience filter
// rule-policy: technical forms-catalogue 2026-12-29 owner (FORMS-CATALOGUE): the audience of each department's forms; display only.
const AUDIENCE_OF: Record<string, string> = { A: "student", B: "student", C: "student", D: "student", E: "agent", F: "staff", G: "management", H: "staff" };
type State = "studio" | "handled" | "missing";

export default function FormsNeeded({ items, query, audience = "", make, onDone }: {
  items: StudioItem[]; query: string; /** FORMS-AUDIENCE: the audience picked above the table ("" = everyone) */ audience?: string; make: (f: FormNeed) => Promise<void>; onDone: () => Promise<void> }) {
  const forms = useMemo(() => items.filter((i) => i.kind === "form_template" && i.status === "active"), [items]);
  // in Document Studio: a form with its name, or one starting with it (e.g. "Application for Enrolment (standard)")
  const inStudio = (f: FormNeed) => forms.some((i) => norm(i.name) === norm(f.name) || (!f.name.includes("(") && norm(i.name).startsWith(norm(f.name))));
  // rule-policy: technical forms-catalogue 2026-12-29 owner (FORMS-CATALOGUE): an entry SLIT already handles is never offered as a new form; display only.
  const state = (f: FormNeed): State => (inStudio(f) ? "studio" : f.handled ? "handled" : "missing");
  const q = norm(query);
  const rows = FORMS_NEEDED.filter((f) => !audience || AUDIENCE_OF[f.code] === audience).map((f) => ({ f, s: state(f) }));
  const count = (s: State) => rows.filter((r) => r.s === s).length;
  const groups = [...new Set(rows.map((r) => r.f.code))].map((code) => {
    const all = rows.filter((r) => r.f.code === code);
    // rule-policy: technical workflow-table 2026-12-29 owner (WORKFLOW-TABLE): Document Studio screens for forms, workflows and publishing; display only.
    return { code, dept: all[0].f.dept, all, shown: all.filter((r) => r.s !== "studio" && (!q || `${r.f.name} ${r.f.policy} ${r.f.dept} ${r.f.handled ?? ""}`.toLowerCase().includes(q))) };
  }).filter((g) => g.shown.length);
  const [open, setOpen] = useState<string | null>(null);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");

  if (!rows.length) return null;
  return <div className="mt-5 space-y-3 border-t border-background-200 pt-4" data-testid="forms-needed">
    <div>
      <h3 className="text-sm font-semibold text-foreground-900">Forms the college needs</h3>
      <p className="text-sm text-foreground-700" data-testid="forms-needed-count"><strong>{count("studio")}</strong> in Document Studio · <strong>{count("handled")}</strong> already handled by an existing SLIT screen · <strong>{count("missing")}</strong> not found. <span className="text-foreground-500">Before creating one, check the department&apos;s screens: a form is created only when it is really missing, as a draft.</span></p>
    </div>
    {error ? <p role="alert" className="rounded-md border border-amber-300 bg-amber-50 p-2 text-sm text-amber-900">{error}</p> : null}
    {groups.map((g) => <section key={g.code} className="rounded-md border border-background-200">
      <button type="button" className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm font-semibold text-foreground-900" onClick={() => setOpen(open === g.code ? null : g.code)} aria-expanded={open === g.code || !!q} data-testid="forms-needed-dept">
        <i className={open === g.code || q ? "ri-arrow-down-s-line" : "ri-arrow-right-s-line"} aria-hidden="true" />{g.code}. {g.dept}
        <span className="font-normal text-foreground-500">{g.all.filter((r) => r.s === "studio").length} in Studio · {g.all.filter((r) => r.s === "handled").length} handled · {g.all.filter((r) => r.s === "missing").length} not found</span></button>
      {open === g.code || q ? <ul className="divide-y divide-background-200 border-t border-background-200 text-sm">{g.shown.map(({ f, s }) => <li key={f.name} className="flex items-center gap-3 px-3 py-2" data-testid="form-needed-row">
        <i className={s === "handled" ? "ri-checkbox-circle-line text-green-700" : "ri-question-line text-amber-600"} aria-hidden="true" />
        <span className="min-w-0 flex-1"><span className="font-medium">{f.name}</span>
          {/* // rule-policy: technical workflow-table 2026-12-29 owner (WORKFLOW-TABLE): Document Studio screens for forms, workflows and publishing; display only. */}
          <span className="block text-xs text-foreground-500">{s === "handled" ? `Already in SLIT: ${f.handled}` : `For the ${f.policy}${f.sends ? ` · can send a ${f.sends.toLowerCase()}` : ""}`}</span></span>
        {/* // rule-policy: technical forms-catalogue 2026-12-29 owner (FORMS-CATALOGUE): only a form not found anywhere is offered, one at a time, as a draft; display only. */}
        {s === "missing" ? <Button size="sm" variant="outline" icon="ri-add-line" disabled={!!busy} title="Creates one draft form with this name and department. Check first that no SLIT screen already does it."
          onClick={() => { setBusy(f.name); setError(""); void make(f).then(onDone, (e: unknown) => setError(e instanceof Error ? e.message : "The form could not be created.")).finally(() => setBusy("")); }} data-testid="form-make">{busy === f.name ? "Creating…" : "Create form"}</Button> : null}
      </li>)}</ul> : null}
    </section>)}
  </div>;
}
