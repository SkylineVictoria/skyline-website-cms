import { brandText } from "@/lib/brandText";
import { useEffect, useRef, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { usePortalAuth } from "@/pages/agency/lib/portalAuthContext";
import { useToast } from "@/pages/admin/components/toastContext";
import StudentDetailsStep, { type StudentDraft } from "@/pages/agency/components/StudentDetailsStep";
import {
  createApplicationForStudent,
  getApplication,
  sendApplicationInvitation, saveWizardDraft, INVITE_SMS_LABEL,
  studentAgencyOptions,
  chooseStudentAgency,
  changeStudentAgent,
  type StudentAgencyOptions,
  startBlankApplication,
} from "@/pages/agency/lib/portalApplications";
import { useApplicationPaths } from "@/pages/agency/lib/applicationPaths";
import ApplicationWizard from "@/pages/agency/components/ApplicationWizard";
import EnrolmentFirstStep from "@/pages/agency/components/EnrolmentFirstStep";
import { isEditableStatus, loadApplicationStatuses } from "@/lib/applicationStatuses";
import { PageHeading, PortalError, PortalLoading } from "@/pages/agency/components/PortalUI";

import { portalScopeCacheKey } from "@/lib/portalScope";
import SearchableSelect from "@/components/ui/SearchableSelect";
import { acm } from "@/lib/acm";

function newClientKey(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") return crypto.randomUUID();
  return `key-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

/** A pending wizard session, so reopening the wizard resumes the SAME draft. */
function sessionKey(uid: string): string {
  return `slit-portal-wizard-v1:${portalScopeCacheKey()}:${uid}`;
}

function readSession(uid: string): string | null {
  try {
    const raw = window.localStorage.getItem(sessionKey(uid));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { applicationId?: string };
    return parsed.applicationId ?? null;
  } catch {
    return null;
  }
}

function writeSession(uid: string, applicationId: string): void {
  try {
    window.localStorage.setItem(sessionKey(uid), JSON.stringify({ applicationId }));
  } catch {
    /* storage unavailable — the wizard still works for this session */
  }
}

function clearSession(uid: string): void {
  try {
    window.localStorage.removeItem(sessionKey(uid));
  } catch {
    /* ignore */
  }
}

type Phase = "checking" | "student" | "agency" | "details" | "wizard";

/**
 * New application: the student first, picked from the students the caller may see or added from the picker's last row
 * (STUDENT-PICKER, owner 2026-11-27; a new student is saved under their agent there), then the application is created for them.
 * A student starting their own application chooses their agent, course and start date instead.
 */
export default function NewApplicationPage() {
  const paths = useApplicationPaths();
  const { role, studentId, agency, profile, authUser, authLoading, identityLoading, reloadIdentity } = usePortalAuth();
  const navigate = useNavigate();
  // WIZARD-FIRST (owner 2026-12-18): ?add=1 (New Application) opens the wizard at once on a draft for a new, blank student
  // (no Add student sheet); the wizard's answers fill the student, who shows in the list once the application is there.
  const [params] = useSearchParams();
  const addFirst = params.get("add") === "1";
  // ACM (client 2026-12-10): an expired, suspended or terminated agreement pauses NEW applications from the agency (the database refuses
  // them too, acm_application_agreement_guard); the reason is shown before anything is typed.
  const [agreementBlock, setAgreementBlock] = useState<string | null>(null);
  useEffect(() => {
    if (role !== "agency_admin" && role !== "agent") return;
    let live = true;
    void acm<{ blockedReason?: string | null } | null>("acm_portal_me").then((me) => { if (live) setAgreementBlock(me?.blockedReason ?? null); }).catch(() => undefined);
    return () => { live = false; };
  }, [role]);
  const { push } = useToast();

  const clientKeyRef = useRef(newClientKey());
  const bootRef = useRef(false);

  const [phase, setPhase] = useState<Phase>("checking");
  const [applicationId, setApplicationId] = useState("");
  const [draft, setDraft] = useState<StudentDraft | null>(null);
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState("");
  // A self-enrolled student's first application: are they working with an education agency?
  const [agencyChoices, setAgencyChoices] = useState<Array<{ id: string; name: string }>>([]);
  const [withAgency, setWithAgency] = useState<boolean | null>(null);
  const [chosenBusinessId, setChosenBusinessId] = useState("");
  const [agentChoices, setAgentChoices] = useState<Array<{ id: string; name: string; role: string }>>([]);
  const [chosenAgentId, setChosenAgentId] = useState("");
  const [agentsLoading, setAgentsLoading] = useState(false);
  // STUDENT-NEW-APPLICATION-AGENT: who the student is with now (their agent preselected; same business only).
  const [studentOptions, setStudentOptions] = useState<StudentAgencyOptions | null>(null);
  const withBusiness = Boolean(studentOptions?.current && !studentOptions.current.direct);

  const openWizard = (id: string) => {
    if (authUser?.id) writeSession(authUser.id, id);
    setApplicationId(id);
    setPhase("wizard");
  };
  // A student applying again already has their details on record: the new application opens as the card view to check and edit,
  // then the declarations and signature (owner 2026-11-27). A first application goes through the document wizard.
  const openStudentApplication = (id: string, returning: boolean) => {
    if (!returning) { openWizard(id); return; }
    if (authUser?.id) clearSession(authUser.id);
    navigate(paths.detail(id), { replace: true });
  };

  // STUDENT-PICKER: the student is always one on record (picked, or added from the picker); the application is created for them.
  const start = async (draftValue: StudentDraft) => {
    setDraft(draftValue);
    setCreating(true);
    setError("");
    try {
      const key = clientKeyRef.current;
      const id = (await createApplicationForStudent(key, draftValue.student.id)).id;
      clientKeyRef.current = newClientKey();
      // CONTACT-LINKS: the mobile from the first screen goes on the application (the invitation texts it from there).
      if (draftValue.mobile) await saveWizardDraft(id, { values: { mobile: draftValue.mobile } }).catch(() => push("The mobile could not be saved. Add it in the application.", "error"));
      if (draftValue.invite) {
        try {
          const sms = await sendApplicationInvitation(id, undefined, Boolean(draftValue.sendText));
          push(["Application invitation sent by email.", INVITE_SMS_LABEL[sms]].filter(Boolean).join(" "));
        } catch (e) {
          push(e instanceof Error ? e.message : "Invitation failed. Try again from Finish Application.", "error");
        }
        navigate(paths.detail(id), { replace: true });
      } else {
        openWizard(id);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "We could not start a new application.");
    } finally {
      setCreating(false);
    }
  };

  // Resolve an existing wizard session, or start with the student.
  useEffect(() => {
    if (authLoading || identityLoading) return;
    if (!role || !authUser) return;
    if (bootRef.current) return;
    bootRef.current = true;

    (async () => {
      setError("");
      try {
        // New Application always starts a new draft; a reload (no ?add=1) resumes it.
        const existing = addFirst && role !== "student" ? null : readSession(authUser.id);
        if (existing) {
          const app = await getApplication(existing).catch(() => null);
          const statuses = app ? await loadApplicationStatuses() : null;
          if (app && statuses && isEditableStatus(statuses, app.status)) {
            setApplicationId(app.id);
            setPhase("wizard");
            return;
          }
          clearSession(authUser.id);
        }
        // ADD-STUDENT-ENROLMENT-FORM (owner 2026-12-21, replaces the blank student of WIZARD-FIRST): the enrolment form opens on its personal
        // details; the student and the application are created when that step is saved with a name and an email (nothing before).
        // rule-policy: technical add-student-enrolment-form 2026-12-21 owner (ADD-STUDENT-ENROLMENT-FORM): fixed rule in fixedRules.ts; no configurable value.
        // WIZARD-FIRST-AGAIN (owner 2026-12-25: "we cancelled it in past plz cancel"): in the agency portal, New application opens the
        // enrolment wizard at once (a blank student of the consultant, as WIZARD-FIRST); its Personal details step asks the name, email and
        // mobile. The separate first step stays only where it carries a choice the blank start cannot: the CMS (agency and consultant
        // picked by an Admin) and a social lead (its details prefilled).
        // rule-policy: technical wizard-first-again 2026-12-25 owner (WIZARD-FIRST-AGAIN): fixed rule in fixedRules.ts; no configurable value.
        if (addFirst && role !== "student" && paths.area === "portal" && !params.get("lead")) {
          setCreating(true);
          try {
            const id = await startBlankApplication(clientKeyRef.current);
            clientKeyRef.current = newClientKey();
            openWizard(id);
          } finally { setCreating(false); }
          return;
        }
        if (addFirst && role !== "student") {
          setPhase("details");
          return;
        }
        if (role === "student") {
          // A student starts their own application: no student step, no agent to choose.
          if (!studentId) throw new Error(brandText("Your student record could not be found. Ask your consultant or SLIT Administration."));
          // Every new application starts with: are you working with an agent? (owner 2026-11-26)
          const options = await studentAgencyOptions().catch(() => null);
          // STUDENT-ONE-APPLICATION (owner 2026-12-08: "disable new application"): a student with an application never starts
          // another; they go back to My applications, where it opens.
          // rule-policy: technical student-one-application 2026-12-08 owner (STUDENT-ONE-APPLICATION): a student has one application; no new one from the portal; no configurable value.
          if (options?.current?.hasApplications) { navigate("/agency/applications", { replace: true }); return; }
          setStudentOptions(options);
          // A direct student (signed up through Enroll now, applying to SLIT) is never asked about an agent: straight to the wizard
          // (owner 2026-11-27). Only a student recorded with an agency is asked, to confirm or change their agent.
          if (!options?.current || options.current.direct) {
            const { id } = await createApplicationForStudent(clientKeyRef.current, studentId);
            clientKeyRef.current = newClientKey();
            openStudentApplication(id, options?.current?.hasApplications === true);
            return;
          }
          if (options?.ask) setAgencyChoices(options.businesses);
          if (options?.current && !options.current.direct) {
            setWithAgency(true);
            setAgentChoices(options.agents);
            setChosenAgentId(options.current.agentId ?? "");
          }
          setPhase("agency");
          return;
        }
        setPhase("student");
      } catch (e) {
        setError(e instanceof Error ? e.message : "We could not start a new application.");
        // WIZARD-FIRST: New Application never falls back to the student screen; the error stays with Try again.
        setPhase(role === "student" || addFirst ? "checking" : "student");
        bootRef.current = false;
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- runs once (bootRef); openWizard only sets state
  }, [authLoading, identityLoading, role, studentId, authUser]);

  const handleFinish = () => {
    if (authUser?.id) clearSession(authUser.id);
    // Submitted from the wizard: on to the applications list (the review queue), not the form.
    navigate(paths.list, { replace: true });
  };

  const handleCancel = () => {
    if (authUser?.id) clearSession(authUser.id);
    navigate(paths.list, { replace: true });
  };

  // The student picked a business: its active agents are listed (a student with a business already has theirs).
  useEffect(() => {
    if (withBusiness) return;
    if (phase !== "agency" || !chosenBusinessId) { setAgentChoices([]); return; }
    let active = true;
    setAgentsLoading(true);
    studentAgencyOptions(chosenBusinessId)
      .then((options) => { if (active) setAgentChoices(options.agents); })
      .catch((e: unknown) => { if (active) setError(e instanceof Error ? e.message : "We could not load the consultants."); })
      .finally(() => { if (active) setAgentsLoading(false); });
    return () => { active = false; };
  }, [phase, chosenBusinessId, withBusiness]);

  // "No, by myself" starts the application under SLIT; "Yes" first moves the student under the chosen business and agent.
  const startAsStudent = async (choice: { businessId: string; agentId: string } | null) => {
    if (!studentId) return;
    setCreating(true);
    setError("");
    try {
      if (choice && withBusiness) {
        // Same business only: another agent of the student's own business.
        if (choice.agentId !== studentOptions?.current?.agentId) {
          const changed = await changeStudentAgent(choice.agentId);
          push(`${changed.agentName} now looks after you.`);
        }
      } else if (choice) {
        const moved = await chooseStudentAgency(choice.businessId, choice.agentId);
        await reloadIdentity();
        push(`You are now recorded with ${moved.businessName}${moved.agentName ? `, looked after by ${moved.agentName}` : ""}.`);
      }
      const { id } = await createApplicationForStudent(clientKeyRef.current, studentId);
      clientKeyRef.current = newClientKey();
      // Every application a student starts goes through the document wizard, the same one the agent fills (passport and
      // documents, course and start date, the rest), ending with the student's declarations and drawn signature.
      openStudentApplication(id, studentOptions?.current?.hasApplications === true);
    } catch (e) {
      setError(e instanceof Error ? e.message : "We could not start a new application.");
    } finally {
      setCreating(false);
    }
  };

  const secondary = "inline-flex cursor-pointer items-center justify-center gap-2 whitespace-nowrap rounded-md border border-background-300 px-5 py-3 text-sm font-semibold text-foreground-800 transition-colors hover:bg-background-100 disabled:cursor-not-allowed disabled:opacity-60";
  const primary = "inline-flex cursor-pointer items-center justify-center gap-2 whitespace-nowrap rounded-md bg-primary-500 px-6 py-3 text-sm font-semibold text-background-50 transition-colors hover:bg-primary-600 disabled:cursor-not-allowed disabled:opacity-60";

  if (authLoading || identityLoading || phase === "checking") {
    return (
      <div>
        <PageHeading
          eyebrow="Add New Form"
          title="Starting a new application"
          description="Starting with the student; everything else is filled from the documents you upload."
        />
        <div className="mt-6">
          {error ? (
            <div className="space-y-3">
              <PortalError message={error} />
              <button type="button" onClick={() => window.location.reload()} className={primary}>
                <i className="ri-refresh-line" aria-hidden="true" />
                Try again
              </button>
            </div>
          ) : (
            <PortalLoading label={creating ? "Preparing your blank application…" : "Opening…"} />
          )}
        </div>
      </div>
    );
  }

  if (agreementBlock) {
    return (
      <div data-testid="agreement-blocked">
        <PageHeading eyebrow="Add New Form" title="New applications are paused" description={brandText("Your agency's agreement with SLIT does not allow new applications at the moment.")} />
        <div className="mt-6 max-w-2xl space-y-3"><PortalError message={agreementBlock} />
          <p className="text-sm text-foreground-600">{brandText("Existing applications and students continue as before. Contact SLIT about renewing the agreement.")}</p>
          <Link to={paths.list} className={secondary}>Back to applications</Link></div>
      </div>
    );
  }

  if (phase === "details") {
    return (
      // rule-policy: technical social SOCIAL: fixed; no configurable value.
      <EnrolmentFirstStep area={paths.area} businessId={params.get("business")} agentId={params.get("agent")} leadId={params.get("lead")} profileId={profile?.id ?? null}
        onStarted={(id) => { navigate(paths.create, { replace: true }); openWizard(id); }} onCancel={handleCancel} />
    );
  }

  if (phase === "wizard") {
    return (
      <ApplicationWizard
        applicationId={applicationId}
        agencyName={agency?.name ?? ""}
        onFinish={handleFinish}
        onCancel={() => void handleCancel()}
        onCards={() => { if (authUser?.id) clearSession(authUser.id); navigate(paths.detail(applicationId), { replace: true }); }}
      />
    );
  }

  if (phase === "agency") {
    const selectClass = "w-full rounded-md border border-background-300 bg-background-50 px-3 py-2.5 text-sm text-foreground-900 focus:border-primary-500 focus:outline-none disabled:opacity-60";
    const current = studentOptions?.current ?? null;
    const ask = studentOptions?.ask ?? agencyChoices.length > 0;
    // Yes: a student with a business picks among its agents; a direct student with no application picks a business and agent.
    const yesBlocked = withAgency === true && !withBusiness && !ask;
    const noBlocked = withAgency === false && withBusiness;
    const canContinue = !creating && withAgency !== null && !yesBlocked && !noBlocked
      && (withAgency === false || Boolean((withBusiness || chosenBusinessId) && chosenAgentId));
    const go = () => void startAsStudent(withAgency ? { businessId: withBusiness ? current?.businessId ?? "" : chosenBusinessId, agentId: chosenAgentId } : null);
    return (
      <div>
        <PageHeading
          eyebrow="New application"
          title="Before you start"
          description="Tell us who is helping you with this application."
        />
        <div className="mt-6 max-w-2xl rounded-card border border-background-200 bg-background-50 p-6">
          <h2 className="font-heading text-base font-semibold text-foreground-950">Are you working with a consultant?</h2>
          <div className="mt-4 grid gap-3 sm:grid-cols-2">
            <button type="button" disabled={creating} onClick={() => setWithAgency(true)} data-testid="student-agent-yes"
              className={`cursor-pointer rounded-md border px-4 py-3 text-left text-sm transition-colors disabled:opacity-60 ${withAgency === true ? "border-primary-500 bg-primary-50 text-foreground-950" : "border-background-300 text-foreground-800 hover:bg-background-100"}`}>
              <b className="block font-semibold">Yes</b><span className="text-foreground-600">A consultant is helping me apply.</span>
            </button>
            <button type="button" disabled={creating} onClick={() => setWithAgency(false)} data-testid="student-agent-no"
              className={`cursor-pointer rounded-md border px-4 py-3 text-left text-sm transition-colors disabled:opacity-60 ${withAgency === false ? "border-primary-500 bg-primary-50 text-foreground-950" : "border-background-300 text-foreground-800 hover:bg-background-100"}`}>
              <b className="block font-semibold">No</b><span className="text-foreground-600">I am applying by myself.</span>
            </button>
          </div>

          {withAgency && withBusiness ? (
            <div className="mt-5 space-y-4">
              <div>
                <p className="mb-1.5 text-label font-medium text-foreground-800">Agency</p>
                <p className="rounded-md border border-background-200 bg-background-100 px-3 py-2.5 text-sm text-foreground-900">{current?.businessName}</p>
              </div>
              <div>
                <label htmlFor="student-agent" className="mb-1.5 block text-label font-medium text-foreground-800">Consultant <span className="text-primary-600">*</span></label>
                <SearchableSelect id="student-agent" className={selectClass} value={chosenAgentId} disabled={creating}
                  onChange={(e) => setChosenAgentId(e.target.value)}>
                  <option value="">{agentChoices.length ? "Select your consultant" : "Your agency has no active consultants"}</option>
                  {agentChoices.map((a) => <option key={a.id} value={a.id}>{a.name}{a.role === "agency_admin" ? " (business admin consultant)" : ""}{a.id === current?.agentId ? " · your consultant" : ""}</option>)}
                </SearchableSelect>
                <p className="mt-1 text-xs text-foreground-500">Your consultant from before is chosen. You can pick any consultant of {current?.businessName}.
                  {" "}Not happy with any of them? <Link to="/agency/messages" className="font-semibold text-primary-700 underline-offset-2 hover:underline">{brandText("Message SLIT")}</Link>.</p>
              </div>
            </div>
          ) : withAgency && ask ? (
            <div className="mt-5 space-y-4">
              <div>
                <label htmlFor="student-business" className="mb-1.5 block text-label font-medium text-foreground-800">Agency <span className="text-primary-600">*</span></label>
                <SearchableSelect id="student-business" className={selectClass} value={chosenBusinessId} disabled={creating}
                  onChange={(e) => { setChosenBusinessId(e.target.value); setChosenAgentId(""); }}>
                  <option value="">Select your agency</option>
                  {agencyChoices.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
                </SearchableSelect>
                {agencyChoices.length === 0 ? <p className="mt-1 text-xs text-foreground-500">No agencies are registered yet. Choose No to apply by yourself.</p> : null}
              </div>
              <div>
                <label htmlFor="student-agent" className="mb-1.5 block text-label font-medium text-foreground-800">Consultant <span className="text-primary-600">*</span></label>
                <SearchableSelect id="student-agent" className={selectClass} value={chosenAgentId} disabled={creating || !chosenBusinessId || agentsLoading}
                  onChange={(e) => setChosenAgentId(e.target.value)}>
                  <option value="">{!chosenBusinessId ? "Choose the agency first" : agentsLoading ? "Loading consultants…" : agentChoices.length ? "Select your consultant" : "This agency has no active consultants"}</option>
                  {agentChoices.map((a) => <option key={a.id} value={a.id}>{a.name}{a.role === "agency_admin" ? " (business admin consultant)" : ""}</option>)}
                </SearchableSelect>
                <p className="mt-1 text-xs text-foreground-500">{brandText("Your consultant is not listed? Ask them to register with SLIT, or choose No for now.")}</p>
              </div>
            </div>
          ) : null}

          {yesBlocked ? <p className="mt-4 rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-900">{brandText("You applied to SLIT directly before. To work with an agency now,")} <Link to="/agency/messages" className="font-semibold underline">{brandText("message SLIT")}</Link> to link you to it.</p> : null}
          {noBlocked ? <p className="mt-4 rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-900">You are recorded with {current?.businessName}{current?.agentName ? ` (${current.agentName})` : ""}. To apply without a consultant, <Link to="/agency/messages" className="font-semibold underline">{brandText("message SLIT")}</Link>, or choose Yes.</p> : null}

          {withAgency !== null && !yesBlocked && !noBlocked ? (
            <p className="mt-6 border-t border-background-200 pt-5 text-sm text-foreground-600">Continue opens the application wizard: upload your passport and documents, choose your course and intake, then tick the declarations and sign.</p>
          ) : null}

          {error ? <div className="mt-4"><PortalError message={error} /></div> : null}

          <div className="mt-6 flex flex-wrap items-center justify-between gap-3">
            <Link to={paths.list} className={secondary}>Cancel</Link>
            <button type="button" disabled={!canContinue} onClick={go} className={primary} data-testid="student-agent-continue">
              {creating ? "Starting…" : "Continue"}
              <i className="ri-arrow-right-line" aria-hidden="true" />
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div>
      <PageHeading
        eyebrow="Add New Form"
        title="New student application"
        description="Start with the student. Search for a student on record, or add a new one from the last row of the list."
      />
      <div className="mt-6 w-full max-w-2xl rounded-card border border-background-200 bg-background-50 p-4 sm:p-6">
        <StudentDetailsStep initial={draft ?? undefined} busy={creating} error={error}
          role={role === "slit_admin" ? "slit_admin" : role === "agency_admin" ? "agency_admin" : "agent"}
          agency={agency ? { id: agency.id, name: agency.name } : null} profileId={profile?.id ?? null}
          onContinue={(value) => void start(value)} startAdding={addFirst && !draft}
          cancel={<Link to={paths.list} className={secondary}>Cancel</Link>} />
      </div>
    </div>
  );
}
