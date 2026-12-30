import { brandText } from "@/lib/brandText";
import { useCallback, useEffect, useState, type ReactNode } from "react";
import { useNavigate } from "react-router-dom";
import { Button, Modal } from "@/pages/admin/components/ui";
import { useToast } from "@/pages/admin/components/toastContext";
import SearchPick, { type PickOption } from "@/pages/admin/components/SearchPick";
import AgentStatusBadge from "@/pages/admin/components/AgentStatusBadge";
import AddStudentRecordDialog, { type AddStudentRecordValue } from "@/pages/admin/components/AddStudentRecordDialog";
import { getBusiness, listBusinesses, type BusinessStatus } from "@/pages/admin/lib/businessData";
import { agentPickable, listAgentsOfBusiness, type BusinessAgentOption } from "@/pages/agency/lib/portalApplications";

type Business = { id: string; name: string; status: BusinessStatus };

/**
 * SLIT admin: add a student down the chain. Choose the agency, then the consultant who looks after them (a direct student needs none).
 * ADD-STUDENT-ENROLMENT-FORM (owner 2026-12-21, replaces STUDENT-ONLY-ADD's name / email sheet and "Add an application too?"): Continue to
 * enrolment form opens the enrolment form (/admin/applications/new?add=1) with the agency and consultant set; the student's name, email and
 * the rest are entered once there, and the student is created when its personal details step is saved. Closing before that saves nothing.
 * DIRECT-STUDENT-ADD (owner 2026-12-10): SLIT's own direct-students business has no consultant.
 */
export default function AddStudentDialog({ open, onClose, onAdded, presetBusiness }: { open: boolean; onClose: () => void; onAdded?: () => void;
  /** Opened from a business page (2026-11-24): that business is already chosen. */
  presetBusiness?: Business }) {
  const { push } = useToast();
  const navigate = useNavigate();
  const [business, setBusiness] = useState<Business | null>(null);
  const [agent, setAgent] = useState<BusinessAgentOption | null>(null);
  // rule-policy: technical direct-student-add DIRECT-STUDENT-ADD (owner 2026-12-10): SLIT's direct-students business takes a student without an agent; no configurable value.
  // null while the chosen business is being read.
  const [direct, setDirect] = useState<boolean | null>(null);
  const [recordDialogMode, setRecordDialogMode] = useState<"business" | "agent" | null>(null);
  const [initialAgentName, setInitialAgentName] = useState("");
  const [error] = useState("");
  useEffect(() => {
    if (!open) return;
    setBusiness(presetBusiness ?? null); setAgent(null); setRecordDialogMode(null); setInitialAgentName("");
  }, [open, presetBusiness]);
  const businessKey = business?.id ?? "";
  useEffect(() => {
    if (!businessKey) { setDirect(null); return undefined; }
    let live = true;
    setDirect(null);
    getBusiness(businessKey).then((detail) => { if (live) setDirect(Boolean(detail?.isDirect)); }).catch(() => { if (live) setDirect(false); });
    return () => { live = false; };
  }, [businessKey]);

  const searchBusinesses = useCallback(async (q: string): Promise<PickOption[]> => {
    // Only active businesses and active agents can be chosen.
    const r = await listBusinesses({ search: q, status: "Active", limit: 8, offset: 0 });
    return r.rows.map((b) => ({
      id: b.id, label: b.name, meta: [b.abn ? `ABN ${b.abn}` : "", `${b.agents} agent${b.agents === 1 ? "" : "s"}`, `${b.students} student${b.students === 1 ? "" : "s"}`].filter(Boolean).join(", "),
      raw: b,
    })) as PickOption[];
  }, []);

  const businessId = business?.id ?? "";
  const searchAgents = useCallback(async (q: string): Promise<PickOption[]> => {
    if (!businessId) return [];
    const words = q.toLowerCase().split(/\s+/).filter(Boolean);
    const hit = (text: string) => words.every((w) => text.toLowerCase().includes(w));
    const roleWord = (a: BusinessAgentOption) => a.role === "agency_admin" ? "Global Admin" : "Consultant";
    // Every active agent of this business (also those who have not signed in yet).
    const own = (await listAgentsOfBusiness(businessId)).filter(agentPickable)
      .filter((a) => hit(`${a.name} ${a.email} ${roleWord(a)}`))
      .map((a) => ({ id: a.id, label: a.name, meta: [a.email, roleWord(a)].filter(Boolean).join(", "), tag: <AgentStatusBadge status={a.status} />, raw: a }));
    // AGENT-OWN-BUSINESS-ONLY (owner, 2026-12-08: "once you select the business only its agents should be displayed"): agents of other businesses are not offered.
    return own as PickOption[];
  }, [businessId]);

  const saveNewRecord = (value: AddStudentRecordValue) => {
    setRecordDialogMode(null);
    if (value.kind === "business") {
      setBusiness({ id: value.business.agencyId, name: value.business.name, status: "Active" });
      setAgent(null);
    } else {
      setAgent({ id: value.agent.agentId, profileId: null, name: value.agent.name, email: value.agent.email, role: value.agent.role, status: "Invited" });
    }
  };

  // ADD-STUDENT-ENROLMENT-FORM: nothing is saved here; the enrolment form creates the student from its personal details step.
  // rule-policy: technical add-student-enrolment-form 2026-12-21 owner (ADD-STUDENT-ENROLMENT-FORM): fixed rule in fixedRules.ts; no configurable value.
  const continueToForm = () => {
    if (!business || !(agent || direct)) return;
    const q = new URLSearchParams({ add: "1", business: business.id });
    if (agent && !direct) q.set("agent", agent.id);
    onClose();
    onAdded?.();
    navigate(`/admin/applications/new?${q.toString()}`);
  };
  const busy = false;

  const chip = (title: string, sub: string, onChange: () => void, badge?: ReactNode) => (
    <div className="flex items-center justify-between gap-3 rounded-md border border-background-300 bg-background-50 px-3 py-2.5">
      <span className="min-w-0">
        <span className="flex items-center gap-2"><b className="truncate text-sm text-foreground-900">{title}</b>{badge}</span>
        <span className="block truncate text-xs text-foreground-500">{sub}</span>
      </span>
      <Button size="sm" variant="ghost" disabled={busy} onClick={onChange}>Change</Button>
    </div>
  );

  const ready = Boolean(business && (agent || direct));
  return (<>
    <Modal closable={!busy} open={open} onClose={() => { if (!busy) onClose(); }} width="max-w-2xl" title="Add student"
      footer={ready ? <>
        <Button variant="outline" disabled={busy} onClick={onClose}>Cancel</Button>
        <Button icon="ri-file-user-line" onClick={continueToForm} data-testid="add-student-continue">Continue to enrolment form</Button>
      </> : <Button variant="outline" disabled={busy} onClick={onClose}>Cancel</Button>}>
      <div className="space-y-5">
        <p className="text-sm text-foreground-600">Choose the agency and the consultant who looks after the student (a direct student needs no consultant), then continue to the enrolment form: the student's name, email and details are entered there, once.</p>

        {/* Business */}
        <div>
          <p className="mb-1.5 text-label font-medium text-foreground-800">Agency</p>
          {business ? chip(business.name, business.status === "Active" ? "Active agency" : "Inactive, activated when you add the student", () => { setBusiness(null); setAgent(null); }) : (
            <SearchPick label="Agency" addNoun="business" autoFocus searchWhenEmpty placeholder="Search business name, ABN or consultant"
              search={searchBusinesses}
              onPick={(o) => { const b = (o as PickOption & { raw: { id: string; name: string; status: BusinessStatus } }).raw; setBusiness({ id: b.id, name: b.name, status: b.status }); setAgent(null); }}
              onAddNew={() => { setInitialAgentName(""); setRecordDialogMode("business"); }} />
          )}
        </div>

        {/* Agent */}
        {business && direct ? (
          <div data-testid="add-student-direct">
            <p className="mb-1.5 text-label font-medium text-foreground-800">Consultant</p>
            <p className="rounded-md border border-background-300 bg-background-100 px-3 py-2.5 text-sm text-foreground-700">{brandText("Direct student: no consultant. SLIT looks after the student.")}</p>
          </div>
        ) : business && direct === null ? (
          <p className="text-sm text-foreground-500">Loading the agency…</p>
        ) : business ? (
          <div>
            <p className="mb-1.5 text-label font-medium text-foreground-800">Consultant</p>
            {agent ? (
              <>
                {chip(agent.name, agent.email || "No email on record", () => setAgent(null), <AgentStatusBadge status={agent.status} />)}
                {agent.status === "Inactive" ? <p className="mt-1.5 text-xs text-foreground-500">This consultant is inactive. Adding the student activates them.</p> : null}
              </>
            ) : (
              <SearchPick label="Consultant" addNoun="agent" placeholder={`Search or pick a consultant at ${business.name}`} resetKey={business.id} autoFocus searchWhenEmpty openOnMount
                search={searchAgents}
                onPick={(o) => { const raw = (o as PickOption & { raw: BusinessAgentOption & { otherBusiness?: { id: string; name: string; status: "Active" } } }).raw;
                  // An agent of another business: the student goes to that business.
                  if (raw.otherBusiness) setBusiness({ id: raw.otherBusiness.id, name: raw.otherBusiness.name, status: raw.otherBusiness.status });
                  const { otherBusiness: _other, ...agentOnly } = raw; void _other; setAgent(agentOnly); }}
                onAddNew={(name) => { setInitialAgentName(name); setRecordDialogMode("agent"); }} />
            )}
          </div>
        ) : null}

        {error ? <p role="alert" className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">{error}</p> : null}
      </div>
    </Modal>
    <AddStudentRecordDialog mode={recordDialogMode} initialAgentName={initialAgentName}
      business={business ? { id: business.id, name: business.name, status: business.status } : null}
      onCancel={() => setRecordDialogMode(null)} onSave={saveNewRecord} />
  </>);
}
