// AGENCY-BRANCHES (owner 2026-12-18): Users › Branches. The agency's Global Admin (and a SLIT admin) adds and changes branches: name,
// address (the address search), phone, email, active. The Head Office is made from the agency's business address and cannot be switched
// off; a branch with consultants in it cannot be switched off until they are moved. Everyone else of the agency only sees the list.
import { useState } from "react";
import Drawer from "@/components/ui/Drawer";
import LoadingState from "@/components/ui/LoadingState";
import AddressSearch from "@/components/shared/wizard/AddressSearch";
import { streetOfPick } from "@/lib/addressSearch";
import { branchAddress, saveBranch, useAgencyBranches, useApplicationBranch, type AgencyBranch } from "@/pages/agency/lib/agencyBranches";

const input = "w-full rounded-md border border-background-300 bg-background-50 px-3.5 py-2.5 text-sm text-foreground-950 focus:border-primary-500 focus:outline-none focus:ring-2 focus:ring-primary-400/30";
const label = "mb-1.5 block text-xs font-semibold uppercase tracking-wide text-foreground-700";
type Form = { name: string; street: string; suburb: string; state: string; postcode: string; country: string; phone: string; email: string; isActive: boolean };
const blank: Form = { name: "", street: "", suburb: "", state: "", postcode: "", country: "Australia", phone: "", email: "", isActive: true };

// BRANCH-ADMIN (owner 2026-12-21): ownBranchId shows a Branch Admin their own branch only, with Edit for its details (never Add or Active)
// rule-policy: technical branch-admin 2026-12-21 owner (BRANCH-ADMIN): a Branch Admin edits their own branch's details only; no configurable value.
export default function AgencyBranches({ agencyId, canManage, counts, ownBranchId }: { agencyId?: string | null; canManage: boolean; counts?: Record<string, number>; ownBranchId?: string | null }) {
  const { branches: allBranches, error } = useAgencyBranches(agencyId);
  const branches = ownBranchId ? (allBranches?.filter((b) => b.id === ownBranchId) ?? null) : allBranches;
  const canEdit = (b: AgencyBranch) => canManage || b.id === ownBranchId;
  const [open, setOpen] = useState<AgencyBranch | "new" | null>(null);
  const [form, setForm] = useState<Form>(blank);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const edit = (b: AgencyBranch | "new") => {
    setProblem("");
    setForm(b === "new" ? blank : { name: b.name, street: b.street, suburb: b.suburb, state: b.state, postcode: b.postcode, country: b.country || "Australia", phone: b.phone, email: b.email, isActive: b.isActive });
    setOpen(b);
  };
  const set = (k: keyof Form, v: string | boolean) => setForm((f) => ({ ...f, [k]: v }));
  const save = async () => {
    if (!form.name.trim()) { setProblem("Enter the branch name."); return; }
    setBusy(true); setProblem("");
    try {
      const address = [form.street, [form.suburb, form.state, form.postcode].filter(Boolean).join(" ")].filter(Boolean).join(", ");
      await saveBranch(open && open !== "new" ? open.id : null, agencyId ?? null, { ...form, address });
      setOpen(null);
    } catch (e) { setProblem(e instanceof Error ? e.message : "The branch could not be saved."); } finally { setBusy(false); }
  };
  const current = open && open !== "new" ? open : null;

  return (
    <section className="mt-6 overflow-hidden rounded-card border border-background-200 bg-background-50" data-testid="agency-branches">
      <div className="flex flex-col gap-2 border-b border-background-200 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="font-heading text-base font-semibold text-foreground-950">{ownBranchId ? "Branch details" : "Branches"}</h2>
          <p className="text-sm text-foreground-600">{ownBranchId ? "Keep your branch's address, phone and email up to date." : "Every consultant belongs to one branch."}</p>
        </div>
        {canManage ? <button type="button" onClick={() => edit("new")} data-testid="branch-add"
          className="inline-flex min-h-9 items-center gap-1.5 rounded-md bg-primary-500 px-3 py-1.5 text-sm font-semibold text-background-50 hover:bg-primary-600">
          <i className="ri-add-line" aria-hidden="true" /> Add branch</button> : null}
      </div>
      {error ? <p role="alert" className="px-4 py-3 text-sm text-red-700">{error}</p>
        : branches === null ? <LoadingState variant="list" rows={2} label="Loading the branches" className="px-4 py-3" />
        : <ul className="divide-y divide-background-100">
          {branches.map((b) => (
            <li key={b.id} className="flex flex-col gap-1 px-4 py-3 sm:flex-row sm:items-center sm:justify-between" data-testid={`branch-${b.id}`}>
              <div className="min-w-0">
                <p className="font-medium text-foreground-950">{b.name}
                  {b.isHeadOffice ? <span className="ml-2 rounded-full bg-primary-50 px-2 py-0.5 text-xs font-semibold text-primary-800">Head Office</span> : null}
                  {!b.isActive ? <span className="ml-2 rounded-full bg-background-100 px-2 py-0.5 text-xs font-semibold text-foreground-600">Inactive</span> : null}</p>
                <p className="text-sm text-foreground-600">{[branchAddress(b), b.phone, b.email].filter(Boolean).join(" · ") || "No address yet"}</p>
              </div>
              <div className="flex items-center gap-3">
                {counts ? <span className="text-xs text-foreground-500">{counts[b.id] ?? 0} consultant{(counts[b.id] ?? 0) === 1 ? "" : "s"}</span> : null}
                {canEdit(b) ? <button type="button" onClick={() => edit(b)} className="text-sm font-semibold text-primary-700 hover:underline" data-testid={`branch-edit-${b.id}`}>Edit</button> : null}
              </div>
            </li>
          ))}
        </ul>}
      {open ? (
        <Drawer title={current ? `Edit ${current.name}` : "Add branch"} onClose={() => { if (!busy) setOpen(null); }} width="narrow" testId="branch-drawer"
          actions={<div className="flex justify-end gap-2">
            <button type="button" disabled={busy} onClick={() => setOpen(null)} className="rounded-md border border-background-300 px-3 py-2 text-sm font-medium">Cancel</button>
            <button type="button" disabled={busy} onClick={() => void save()} data-testid="branch-save" className="rounded-md bg-primary-500 px-4 py-2 text-sm font-semibold text-background-50 hover:bg-primary-600 disabled:opacity-50">{busy ? "Saving…" : "Save branch"}</button>
          </div>}>
          <div className="space-y-4">
            {problem ? <p role="alert" className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">{problem}</p> : null}
            <label className="block"><span className={label}>Branch name</span>
              <input className={input} value={form.name} maxLength={120} onChange={(e) => set("name", e.target.value)} data-testid="branch-name" /></label>
            <div><span className={label}>Address</span>
              <AddressSearch inputId="branch-address" label="Search address" value={form.street} onType={(t) => set("street", t)}
                onPick={(p) => setForm((f) => ({ ...f, street: streetOfPick(p), suburb: p.suburb, state: p.state.toUpperCase(), postcode: p.postcode, country: "Australia" }))} />
              <div className="mt-2 grid grid-cols-3 gap-2">
                <input className={input} placeholder="Suburb" value={form.suburb} onChange={(e) => set("suburb", e.target.value)} aria-label="Suburb" />
                <input className={input} placeholder="State" value={form.state} onChange={(e) => set("state", e.target.value)} aria-label="State" />
                <input className={input} placeholder="Postcode" value={form.postcode} onChange={(e) => set("postcode", e.target.value)} aria-label="Postcode" />
              </div></div>
            <div className="grid gap-4 sm:grid-cols-2">
              <label className="block"><span className={label}>Phone</span><input className={input} value={form.phone} onChange={(e) => set("phone", e.target.value)} /></label>
              <label className="block"><span className={label}>Email</span><input type="email" className={input} value={form.email} onChange={(e) => set("email", e.target.value)} /></label>
            </div>
            {canManage ? <label className={`flex items-center gap-2 text-sm ${current?.isHeadOffice ? "text-foreground-500" : "text-foreground-800"}`}>
              <input type="checkbox" checked={form.isActive} disabled={current?.isHeadOffice} onChange={(e) => set("isActive", e.target.checked)} />
              Active{current?.isHeadOffice ? " (the Head Office is always active)" : ""}</label> : null}
          </div>
        </Drawer>
      ) : null}
    </section>
  );
}

/** AGENCY-BRANCHES: "Branch: <name>" on an application (SLIT staff and the agency see Agency › Branch › Consultant). */
export function ApplicationBranchName({ applicationId }: { applicationId: string }) {
  const name = useApplicationBranch(applicationId);
  return name ? <span data-testid="application-branch">Branch: <span className="font-medium text-foreground-800">{name}</span></span> : null;
}
