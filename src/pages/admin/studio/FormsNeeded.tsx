// FORMS-CATALOGUE (owner 2026-12-29: "implement all allforms") and FORMS-MATCH (owner 2026-12-29, spec "Complete and Simplify" section 16):
// under the Forms table, every form the policy catalogue names, by department: in Document Studio, already handled by an existing SLIT
// screen (never offered again), or not found. A form is created one at a time after a person checks it is really missing; no bulk creation.
// rule-policy: technical forms-catalogue 2026-12-29 owner (FORMS-CATALOGUE): the forms the college needs; creating one makes a single draft the server checks; display only.
import { useMemo, useState } from "react";
import { Button } from "@/pages/admin/components/ui";
import type { StudioItem } from "@/lib/studioApi";
import type { Connection } from "@/lib/studioTemplates";
import { FORMS_NEEDED, type FormNeed } from "@/lib/formsNeeded";

const norm = (s: string) => s.trim().toLowerCase();
// FORMS-AUDIENCE (owner 2026-12-29: "staff should display its forms not others"): who fills in a department's forms, for the audience filter
// rule-policy: technical forms-catalogue 2026-12-29 owner (FORMS-CATALOGUE): the audience of each department's forms; display only.
const AUDIENCE_OF: Record<string, string> = { A: "student", B: "student", C: "student", D: "student", E: "agent", F: "staff", G: "management", H: "staff" };
type State = "studio" | "handled" | "missing";

// rule-policy: technical forms-catalogue 2026-12-29 owner (FORMS-CATALOGUE): the forms the college needs; create, edit and delete one at a time; display only.
export default function FormsNeeded({ items, connections, query, audience = "", onCreate, onEdit, onDelete, making = "", busy = "" }: {
  items: StudioItem[]; query: string; /** FORMS-AUDIENCE: the audience picked above the table ("" = everyone) */ audience?: string; /** creates it with suggested questions and opens its Form Builder */ onCreate: (f: FormNeed) => void; /** the one being created */ making?: string;
  connections: Connection[]; /** opens a form already in Studio in its Form Builder */ onEdit: (id: string) => void; /** deletes a form nothing uses */ onDelete: (i: StudioItem) => void; /** the form being deleted */ busy?: string }) {
  const forms = useMemo(() => items.filter((i) => i.kind === "form_template" && i.status === "active"), [items]);
  // in Document Studio: a form with its name, or one starting with it (e.g. "Application for Enrolment (standard)")
  const itemOf = (f: FormNeed) => forms.find((i) => norm(i.name) === norm(f.name) || (!f.name.includes("(") && norm(i.name).startsWith(norm(f.name))));
  const inStudio = (f: FormNeed) => Boolean(itemOf(f));
  // rule-policy: technical forms-catalogue 2026-12-29 owner (FORMS-CATALOGUE): a form connected to a workflow or being edited is not deleted; the server refuses one still used; display only.
  const keepOf = (i: StudioItem) => { const w = connections.filter((c) => c.active && c.item_id === i.id); return w.length ? "Connected to a workflow: end the connection first" : i.checked_out_by ? "Being edited: finish or cancel the editing first" : ""; };
  // rule-policy: technical forms-catalogue 2026-12-29 owner (FORMS-CATALOGUE): an entry SLIT already handles is never offered as a new form; display only.
  const state = (f: FormNeed): State => (inStudio(f) ? "studio" : f.handled ? "handled" : "missing");
  const q = norm(query);
  const rows = FORMS_NEEDED.filter((f) => !audience || AUDIENCE_OF[f.code] === audience).map((f) => ({ f, s: state(f) }));
  const count = (s: State) => rows.filter((r) => r.s === s).length;
  const groups = [...new Set(rows.map((r) => r.f.code))].map((code) => {
    const all = rows.filter((r) => r.f.code === code);
    // rule-policy: technical workflow-table 2026-12-29 owner (WORKFLOW-TABLE): Document Studio screens for forms, workflows and publishing; display only.
    return { code, dept: all[0].f.dept, all, shown: all.filter((r) => (!q || `${r.f.name} ${r.f.policy} ${r.f.dept} ${r.f.handled ?? ""}`.toLowerCase().includes(q))) };
  }).filter((g) => g.shown.length);
  const [open, setOpen] = useState<string | null>(null);

  if (!rows.length) return null;
  return <div className="mt-5 space-y-3 border-t border-background-200 pt-4" data-testid="forms-needed">
    <div>
      <h3 className="text-sm font-semibold text-foreground-900">Forms the college needs</h3>
      <p className="text-sm text-foreground-700" data-testid="forms-needed-count"><strong>{count("studio")}</strong> in Document Studio · <strong>{count("handled")}</strong> already handled by an existing SLIT screen · <strong>{count("missing")}</strong> not found. <span className="text-foreground-500">Create/Edit opens a form in Studio, or makes it as a draft with suggested questions. Delete works only when nothing uses it.</span></p>
    </div>
    {groups.map((g) => <section key={g.code} className="rounded-md border border-background-200">
      <button type="button" className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm font-semibold text-foreground-900" onClick={() => setOpen(open === g.code ? null : g.code)} aria-expanded={open === g.code || !!q} data-testid="forms-needed-dept">
        <i className={open === g.code || q ? "ri-arrow-down-s-line" : "ri-arrow-right-s-line"} aria-hidden="true" />{g.code}. {g.dept}
        <span className="font-normal text-foreground-500">{g.all.filter((r) => r.s === "studio").length} in Studio · {g.all.filter((r) => r.s === "handled").length} handled · {g.all.filter((r) => r.s === "missing").length} not found</span></button>
      {open === g.code || q ? <ul className="divide-y divide-background-200 border-t border-background-200 text-sm">{g.shown.map(({ f, s }) => <li key={f.name} className="flex items-center gap-3 px-3 py-2" data-testid="form-needed-row">
        <i className={s === "studio" ? "ri-file-list-3-line text-primary-600" : s === "handled" ? "ri-checkbox-circle-line text-green-700" : "ri-question-line text-amber-600"} aria-hidden="true" />
        <span className="min-w-0 flex-1"><span className="font-medium">{f.name}</span>
          {/* // rule-policy: technical workflow-table 2026-12-29 owner (WORKFLOW-TABLE): Document Studio screens for forms, workflows and publishing; display only. */}
          <span className="block text-xs text-foreground-500">{s === "studio" ? `In Document Studio · for the ${f.policy}` : s === "handled" ? `Already in SLIT: ${f.handled}` : `For the ${f.policy}${f.sends ? ` · can send a ${f.sends.toLowerCase()}` : ""}`}</span></span>
        {/* // rule-policy: technical forms-catalogue 2026-12-29 owner (FORMS-CATALOGUE): one form at a time: a form in Studio opens in its Form Builder, any other is made as a single draft; display only. */}
        {(() => { const it = itemOf(f), keep = it ? keepOf(it) : "";
          return <span className="flex shrink-0 gap-1.5">
            <Button size="sm" variant="outline" icon={it ? "ri-edit-line" : "ri-add-line"} disabled={!!making || !!busy} title={it ? "Opens it in its Form Builder." : s === "handled" ? "A SLIT screen already does this: creates a Studio draft of it with suggested questions." : "Creates it as a draft with suggested questions and opens its Form Builder."}
              onClick={() => (it ? onEdit(it.id) : onCreate(f))} data-testid="form-make">{making === f.name ? "Suggesting questions…" : "Create/Edit"}</Button>
            {/* // rule-policy: technical forms-catalogue 2026-12-29 owner (FORMS-CATALOGUE): a form is deleted only when nothing uses it, else greyed with the reason; display only. */}
            {it ? <Button size="sm" variant="outline" icon="ri-delete-bin-line" className="border-red-300 text-red-700 hover:bg-red-50" disabled={!!keep || !!busy || !!making} title={keep || "Nothing uses it: deletes it (its history is kept)."}
              onClick={() => onDelete(it)} data-testid="form-needed-delete">{busy === it.id ? "Deleting…" : "Delete"}</Button> : null}
          </span>; })()}
      </li>)}</ul> : null}
    </section>)}
  </div>;
}
