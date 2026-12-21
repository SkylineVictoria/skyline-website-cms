import ResponsiveTable from "@/components/ui/ResponsiveTable";
import { useContext, useMemo, useState, useEffect, useRef, type ReactNode } from "react";
import { useDataChanged } from "@/lib/liveData";
import LoadingState from "@/components/ui/LoadingState";
import { useApplicationPaths } from "@/pages/agency/lib/applicationPaths";
import { Link, useNavigate } from "react-router-dom";
import { INVITE_SMS_LABEL, deleteDraftApplication, queryApplications, sendApplicationInvitation, type ApplicationListRow } from "@/pages/agency/lib/portalApplications";
import { supabase } from "@/pages/admin/lib/supabase";
import { formatDate } from "@/pages/agency/lib/portalData";
import { PortalEmpty, PortalError, PortalLoading } from "@/pages/agency/components/PortalUI";
import { PortalAuthContext } from "@/pages/agency/lib/portalAuthContext";
import { actionsFor, currentStatuses, isDraftStatus, statusInfo, STUDENT_STATUS_LABEL, useApplicationStatuses } from "@/lib/applicationStatuses";
import StatusBadge, { StatusPill } from "@/components/shared/application-status/StatusBadge";
import { HANDOFF_STATE_LABEL, signingStates } from "@/pages/agency/lib/handoff";
import TakeActionMenu from "@/components/shared/application-status/TakeActionMenu";
import { initialPaymentGate, initialPaymentLines, type InitialPaymentLine as PaymentLine } from "@/lib/initialFees";
import Toast from "@/components/shared/application-form/Toast";
import { useToast } from "@/components/shared/application-form/useToast";
import SearchableSelect from "@/components/ui/SearchableSelect";
import { StatusSelect } from "@/components/shared/application-status/StatusSelect";

type SortKey = "reference" | "student" | "agency" | "agent" | "status" | "completion" | "created" | "updated";

interface Option {
  id: string;
  name: string;
}

interface ApplicationsTableProps {
  rows: ApplicationListRow[];
  remote?: boolean;
  loading?: boolean;
  error?: string;
  onRetry?: () => void;
  /** Show the search / status / course / intake filter bar. */
  showFilters?: boolean;
  /** Pins the list to one agency (the agency page): sent to the query, never filtered after loading. */
  fixedAgencyId?: string;
  /** Status filter selected when the table first renders (for links such as "2 Draft" on the Agencies list). */
  initialStatus?: string;
  /** Agency and assigned agent selected when the table first renders (for links from the Agents list). */
  initialAgencyId?: string;
  initialAgentId?: string;
  /** SLIT Admin: filter by agency. */
  agencies?: Option[];
  /** Agency Admin / SLIT Admin: filter by assigned agent. */
  agents?: Option[];
  pageSize?: number;
  showPagination?: boolean;
  /** Fewer columns for dashboard embedding. */
  compact?: boolean;
  emptyTitle?: string;
  emptyMessage?: string;
  emptyAction?: ReactNode;
  /** Remote mode: called with the total after each load. */
  onTotal?: (total: number) => void;
}

const SELECT_CLASS =
  "min-w-0 w-full rounded-md border border-background-300 bg-background-50 px-3 py-2 text-sm text-foreground-900 focus:border-primary-500 focus:outline-none focus:ring-2 focus:ring-primary-400/40";

const SORTABLE: SortKey[] = ["reference", "student", "agency", "agent", "status", "completion", "created", "updated"];

function sortValue(row: ApplicationListRow, key: SortKey): string | number {
  switch (key) {
    case "reference":
      return row.reference || "";
    case "student":
      return (row.studentName || row.studentEmail).toLowerCase();
    case "agency":
      return row.agencyName.toLowerCase();
    case "agent":
      return row.agentName.toLowerCase();
    case "status":
      return row.status;
    case "completion":
      return row.completion;
    case "created":
      return row.createdAt;
    case "updated":
    default:
      return row.updatedAt;
  }
}

export default function ApplicationsTable({
  rows: providedRows,
  remote = false,
  loading,
  error,
  onRetry,
  showFilters = true,
  fixedAgencyId = "",
  initialStatus = "",
  initialAgencyId = "",
  initialAgentId = "",
  agencies,
  agents,
  pageSize = 10,
  showPagination = true,
  compact = false,
  emptyTitle = "No applications yet",
  emptyMessage = "When a student application is created it will appear here.",
  emptyAction,
  onTotal,
}: ApplicationsTableProps) {
  const paths = useApplicationPaths();
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState(initialStatus);
  const [chosenAgencyId, setAgencyId] = useState(initialAgencyId);
  const agencyId = fixedAgencyId || chosenAgencyId;
  // No agent, course or intake filter controls; a link from the Agents list still opens with its agent selected.
  const agentId = initialAgentId;
  const courseCode: string = "";
  const intake: string = "";
  const [sort, setSort] = useState<SortKey>("updated");
  const [dir, setDir] = useState<"asc" | "desc">("desc");
  const [page, setPage] = useState(1);

  const [previousAgency, setPreviousAgency] = useState(fixedAgencyId);
  if (previousAgency !== fixedAgencyId) { setPreviousAgency(fixedAgencyId); setPage(1); }
  const [remoteRows, setRemoteRows] = useState<ApplicationListRow[]>([]);
  const [remoteTotal, setRemoteTotal] = useState(0);
  const [remoteError, setRemoteError] = useState("");
  const [remoteLoading, setRemoteLoading] = useState(false);
  const [retry, setRetry] = useState(0);
  useDataChanged(() => { if (remote) setRetry((n) => n + 1); });
  const rows = remote ? remoteRows : providedRows;
  const onTotalRef = useRef(onTotal);
  useEffect(() => { onTotalRef.current = onTotal; }, [onTotal]);
  // Rows of the previous agency are dropped at once, never shown under the next one while it loads.
  useEffect(() => { setRemoteRows([]); }, [fixedAgencyId]);
  useEffect(() => {
    if (!remote) return;
    let active = true;
    setRemoteLoading(true); setRemoteError("");
    const timer = window.setTimeout(() => { void queryApplications({search,status,agencyId,agentId,courseCode,intake,sort,direction:dir,limit:pageSize,offset:(page-1)*pageSize}).then(result => {
      if (active) { setRemoteRows(result.rows); setRemoteTotal(result.total); onTotalRef.current?.(result.total); }
    }).catch(e => { if (active) setRemoteError(e.message); }).finally(() => { if (active) setRemoteLoading(false); }); }, 180);
    return () => { active = false; window.clearTimeout(timer); };
  }, [remote, search, status, agencyId, agentId, courseCode, intake, sort, dir, page, pageSize, retry]);

  // The status filter, the badges and the Take action menus all come from the database's workflow.
  const workflow = useApplicationStatuses();
  const statusChoices = currentStatuses(workflow);
  // Staff take actions; inside the portal the signed-in role decides (CMS pages are SLIT administrators only; the database checks every action).
  const portal = useContext(PortalAuthContext);
  const isStaff = portal ? portal.role === "slit_admin" : true;
  const navigate = useNavigate();
  const toast = useToast();
  // Statuses changed here, shown at once and undone if the database refuses the change.
  const [statusOverride, setStatusOverride] = useState<Record<string, string>>({});
  // INITIAL-PAYMENT-CHOICE (owner 2026-12-15): the initial payment beside the status (APPLICATION-STATUS-DECLUTTER: an icon), one call for the rows shown.
  const [payLines, setPayLines] = useState<Record<string, PaymentLine>>({});
  const rowIds = rows.map((r) => r.id).join(",");
  useEffect(() => {
    let live = true;
    void initialPaymentLines(rowIds ? rowIds.split(",") : []).then((lines) => { if (live) setPayLines(lines); }, () => undefined);
    return () => { live = false; };
  }, [rowIds, retry]);
  // AWAITING-STUDENT-SIGNATURE (owner 2026-12-19): rows with the student (or guardian) to sign show it under the status, one call.
  // rule-policy: technical awaiting-student-signature 2026-12-19 owner (AWAITING-STUDENT-SIGNATURE): a label from the handoff state; no configurable value.
  const [signing, setSigning] = useState<Record<string, "with_student" | "waiting_guardian">>({});
  useEffect(() => {
    let live = true;
    void signingStates(rowIds ? rowIds.split(",") : []).then((states) => { if (live) setSigning(states); }, () => undefined);
    return () => { live = false; };
  }, [rowIds, retry]);
  // LIST-START-DATE (owner 2026-12-18: "it showing 15th feb and going back to jan 23"): the start shown is the student's first day
  // (PreReq units included), the same as the wizard and the offer letter, not only the intake's name; one call for the rows shown.
  // rule-policy: technical list-start-date 2026-12-18 owner (LIST-START-DATE): the list reads the shared start; no configurable value.
  const [starts, setStarts] = useState<Record<string, string>>({});
  useEffect(() => {
    let live = true;
    const ids = rowIds ? rowIds.split(",") : [];
    if (!ids.length) { setStarts({}); return; }
    void supabase.rpc("portal_application_starts", { p_ids: ids }).then(({ data }) => {
      if (live) setStarts(Object.fromEntries(((data ?? []) as { application_id: string; start_date: string | null }[]).filter((r) => r.start_date).map((r) => [r.application_id, r.start_date as string])));
    });
    return () => { live = false; };
  }, [rowIds, retry]);
  const startText = (row: ApplicationListRow) => (starts[row.id] ? formatDate(starts[row.id]) : row.intake);
  // LIST-RESEND-LINK (owner 2026-12-18: "allow to resend application link"): a draft with the student (AWAITING-STUDENT-SIGNATURE's
  // state) gets Resend link on its row for agents, the same as the Student tab's (a new link by email and text; the old one stops working).
  // rule-policy: technical list-resend-link 2026-12-18 owner (LIST-RESEND-LINK): the Student tab's Resend link also on the list; no configurable value.
  const canResend = (row: ApplicationListRow) => !isStaff && portal?.role !== "student" && signing[row.id] === "with_student" && isDraftStatus(statusOverride[row.id] ?? row.status);
  const [resendingId, setResendingId] = useState<string | null>(null);
  // AWAITING-SIGNATURE-STATUS (owner 2026-12-21: "awaiting student signature when status is waiting for student signature and allow to
  // resend from status when its in awaiting signature status only no one can change status untill student sign"): while the student (or
  // guardian) has the application to sign, the status shows that state; its only choice is Resend link; no status change is offered.
  // rule-policy: technical awaiting-signature-status 2026-12-21 owner (AWAITING-SIGNATURE-STATUS): the handoff state shown as the status; no configurable value.
  // AWAITING-STUDENT-SIGNATURE-STATUS (owner 2026-12-21): a draft sent to the student has its own status, Draft – Awaiting Student Signature.
  const awaiting = (row: ApplicationListRow) => (signing[row.id] && ["draft", "awaiting_student_signature", "action_required"].includes(statusOverride[row.id] ?? row.status) ? signing[row.id] : undefined);
  const awaitingLabel = (row: ApplicationListRow) => (statusOverride[row.id] ?? row.status) === "awaiting_student_signature" && awaiting(row) === "with_student"
    ? (portal?.role === "student" ? STUDENT_STATUS_LABEL.awaiting_student_signature : statusInfo(workflow, "awaiting_student_signature").label) : HANDOFF_STATE_LABEL[awaiting(row)!];
  const [awaitMenu, setAwaitMenu] = useState<string | null>(null);
  useEffect(() => {
    if (!awaitMenu) return;
    const close = (event: MouseEvent) => { if (!(event.target as HTMLElement | null)?.closest?.("[data-await-menu]")) setAwaitMenu(null); };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, [awaitMenu]);
  const resendLink = async (row: ApplicationListRow) => {
    setResendingId(row.id);
    try {
      const sms = await sendApplicationInvitation(row.id);
      toast.show(["Link sent again by email.", INVITE_SMS_LABEL[sms]].filter(Boolean).join(" "));
    } catch (failure) {
      toast.show(failure instanceof Error ? failure.message : "The link could not be sent.");
    } finally {
      setResendingId(null);
    }
  };
  // DRAFT-DELETE (owner 2026-11-27): students, agents, business admin agents and SLIT admins delete a draft from the list (drafts
  // only; portal-application-delete checks the caller may edit it). A submitted application is withdrawn instead.
  const canDeleteDrafts = true; // students delete their own drafts too (owner 2026-11-27)
  const [deleted, setDeleted] = useState<Set<string>>(() => new Set());
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const removeDraft = async (row: ApplicationListRow) => {
    setDeletingId(row.id);
    try {
      await deleteDraftApplication(row.id);
      setDeleted((prev) => new Set(prev).add(row.id));
      toast.show(`Application ${row.reference || ""} deleted.`.replace("  ", " "));
      if (remote) setRetry((value) => value + 1);
    } catch (failure) {
      toast.show(failure instanceof Error ? failure.message : "The application could not be deleted.");
    } finally {
      setDeletingId(null);
      setConfirmDeleteId(null);
    }
  };

  const filtered = useMemo(() => {
    if (remote) return rows;
    const term = search.trim().toLowerCase();
    return rows
      .filter((row) => {
        if (term) {
          const haystack = `${row.studentName} ${row.studentEmail} ${row.reference}`.toLowerCase();
          if (!haystack.includes(term)) return false;
        }
        if (status && row.status !== status) return false;
        if (agencyId && row.agencyId !== agencyId) return false;
        if (agentId && row.agentId !== agentId) return false;
        if (courseCode && !row.courses.some((c) => c.code === courseCode)) return false;
        if (intake && !row.intake.toLowerCase().includes(intake.toLowerCase())) return false;
        return true;
      })
      .sort((a, b) => {
        const av = sortValue(a, sort);
        const bv = sortValue(b, sort);
        const cmp = typeof av === "number" && typeof bv === "number" ? av - bv : String(av).localeCompare(String(bv));
        return dir === "asc" ? cmp : -cmp;
      });
  }, [rows, search, status, agencyId, agentId, courseCode, intake, sort, dir, remote]);

  const totalPages = Math.max(1, Math.ceil((remote ? remoteTotal : filtered.length) / pageSize));
  const currentPage = Math.min(page, totalPages);
  const paged = remote ? rows : showPagination
    ? filtered.slice((currentPage - 1) * pageSize, currentPage * pageSize)
    : filtered.slice(0, pageSize);

  const toggleSort = (key: SortKey) => {
    if (!SORTABLE.includes(key)) return;
    if (sort === key) setDir((d) => (d === "asc" ? "desc" : "asc"));
    else {
      setSort(key);
      setDir(key === "updated" || key === "created" ? "desc" : "asc");
    }
  };

  const resetPage = () => setPage(1);

  const sortButton = (label: string, key: SortKey) => (
      <button
        type="button"
        onClick={() => toggleSort(key)}
        className="inline-flex max-w-full cursor-pointer items-center gap-1 text-foreground-700 transition-colors hover:text-primary-600"
      >
        {label}
        <i
          className={
            sort === key
              ? dir === "asc"
                ? "ri-arrow-up-s-line"
                : "ri-arrow-down-s-line"
              : "ri-arrow-up-down-line text-foreground-300"
          }
          aria-hidden="true"
        />
      </button>
  );

  const headerCell = (label: string, key: SortKey, extra = "") => (
    <th className={`px-2 py-2.5 font-semibold ${extra}`}>{sortButton(label, key)}</th>
  );

  if (loading && !remote) return <PortalLoading label="Loading applications" variant="table" />;
  if (error) return <PortalError message={error} onRetry={onRetry} />;

  return (
    <div>
      {remoteLoading ? <LoadingState variant="inline" label="Loading applications" /> : null}
      {remoteError ? <PortalError message={remoteError} onRetry={() => setRetry(value => value + 1)} /> : null}
      {showFilters ? (
        <div className="mb-4 rounded-card border border-background-200 bg-background-50 p-4">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <label className="flex items-center gap-2 rounded-md border border-background-300 bg-background-50 px-3 py-2 lg:col-span-2">
              <i className="ri-search-line text-base text-foreground-400" aria-hidden="true" />
              <input
                type="search"
                value={search}
                onChange={(e) => {
                  setSearch(e.target.value);
                  resetPage();
                }}
                placeholder="Search name, email or reference"
                className="w-full bg-transparent text-sm text-foreground-900 placeholder:text-foreground-400 focus:outline-none"
              />
            </label>
            <SearchableSelect
              value={status}
              onChange={(e) => {
                setStatus(e.target.value);
                resetPage();
              }}
              className={SELECT_CLASS}
              aria-label="Filter by status"
            >
              <option value="">{workflow.error ? "Statuses unavailable" : "All statuses"}</option>
              {statusChoices.map((choice) => (
                <option key={choice.value} value={choice.value}>
                  {choice.label}
                </option>
              ))}
            </SearchableSelect>
            {agencies && !fixedAgencyId ? (
              <SearchableSelect
                value={agencyId}
                onChange={(e) => {
                  setAgencyId(e.target.value);
                  resetPage();
                }}
                className={SELECT_CLASS}
                aria-label="Filter by agency"
              >
                <option value="">All agencies</option>
                {agencies.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name}
                  </option>
                ))}
              </SearchableSelect>
            ) : null}
          </div>
        </div>
      ) : null}

      {filtered.length === 0 ? (
        <PortalEmpty icon="ri-file-list-3-line" title={emptyTitle} message={emptyMessage} action={emptyAction} />
      ) : (
        <>
          <div className="rounded-card border border-background-200 bg-background-50">
            <ResponsiveTable>
              {/* PORTAL-DECLUTTER (owner 2026-12-21: "cluttered"): calmer header, one line per cell, fewer columns when embedded. */}
              <thead className="bg-background-100/70 text-xs font-medium text-foreground-600">
                <tr>
                  <th className="w-[26%] px-3 py-2.5">{sortButton("Student", "student")}</th>
                  {!compact ? <th className="px-3 py-2.5 font-medium">Course</th> : null}
                  {!compact ? <th className="px-3 py-2.5"><div className="flex flex-wrap gap-x-2 gap-y-1">{agencies ? sortButton("Agency", "agency") : null}{sortButton("Consultant", "agent")}</div></th> : null}
                  {/* // rule-policy: technical status-column-layout 2026-12-18 owner (STATUS-COLUMN-LAYOUT): layout and wording only, no configurable value. */}
                  {/* STATUS-COLUMN-LAYOUT (owner 2026-12-18): a fixed Status column wide enough for the one-line badge and its icon. */}
                  {headerCell("Status", "status", "w-[13rem]")}
                  <th className="w-[9rem] px-3 py-2.5">{sortButton("Updated", "updated")}</th>
                  <th className="whitespace-nowrap px-3 py-2.5 text-right font-medium"><span className="sr-only">Actions</span></th>
                </tr>
              </thead>
              <tbody>
                {paged.filter((source) => !deleted.has(source.id)).map((source) => {
                  const row = statusOverride[source.id] ? { ...source, status: statusOverride[source.id] } : source;
                  const applicantAction = actionsFor(workflow, row.status, "applicant")[0];
                  return (
                    <tr key={row.id} className="border-t border-background-200 transition-colors hover:bg-background-100/60">
                      <td data-label="" className="px-3 py-3">
                        <p className="flex flex-wrap items-center gap-x-2">
                          <Link to={paths.detail(row.id)} className="font-medium text-foreground-950 underline-offset-2 hover:text-primary-700 hover:underline" data-testid="application-open">{row.studentName || "Unnamed student"}</Link>
                          {row.isTest ? <span className="rounded-full bg-accent-100 px-1.5 py-0.5 text-2xs font-semibold uppercase text-accent-900">Test</span> : null}
                        </p>
                        <p className="truncate text-xs text-foreground-500">
                          {row.studentEmail || null}
                          {row.reference ? <>{row.studentEmail ? " \u00b7 " : null}<Link to={paths.detail(row.id)} className="font-mono hover:text-primary-700" data-testid="application-reference">{row.reference}</Link></> : null}
                        </p>
                        {/* APPLICATION-STATUS-DECLUTTER (owner 2026-12-15): completion only while the application is a Draft (no Progress column). */}
                      </td>
                      {!compact ? <td data-label="Course" className="px-3 py-3 text-xs">
                        {row.courses.length === 0 ? (
                          <span className="text-foreground-400">No course yet</span>
                        ) : (
                          <span className="font-medium text-foreground-800">
                            {row.courses.map((c) => (c.discountPercent ? `${c.code} (${c.discountPercent}% discount)` : c.code)).join(", ")}
                          </span>
                        )}
                        {row.intake ? <p className="mt-0.5 text-foreground-500">Starts {startText(row)}</p> : null}
                      </td> : null}
                      {!compact ? <td data-label="Consultant" className="px-3 py-3 text-xs text-foreground-700">
                        {agencies ? <p className="font-medium">{row.agencyName || "\u2014"}</p> : null}
                        {row.agentName || <span className="text-foreground-400">Unassigned</span>}
                      </td> : null}
                      <td data-label="Status" className="px-3 py-3">
                        {/* APPLICATION-STATUS-SELECT / -DECLUTTER (owner 2026-12-15): one small badge; staff open its options from it (the next step,
                            Start induction, Withdrawn, Inactive); the initial payment as an icon beside it. */}
                        {/* // rule-policy: technical status-column-layout 2026-12-18 owner (STATUS-COLUMN-LAYOUT): layout and wording only, no configurable value. */}
                        {/* ONE-STATUS-CONTROL (owner 2026-12-18): the shared status dropdown for every role (each sees only what it may do).
                            STATUS-COLUMN-LAYOUT: the initial payment icon sits inside the status cell, on the badge's line. */}
                        {/* // rule-policy: technical awaiting-signature-status 2026-12-21 owner (AWAITING-SIGNATURE-STATUS): the handoff state shown as the status; no configurable value. */}
                        {awaiting(row) ? (
                          <div className="relative inline-block" data-await-menu="">
                            {/* STUDENT-TO-SIGN-PILL (owner 2026-12-21): the shared pill (Student to sign; the student reads Waiting for your signature) with a small chevron */}
                            <button type="button" onClick={() => setAwaitMenu((open) => (open === row.id ? null : row.id))} aria-expanded={awaitMenu === row.id} aria-haspopup="menu"
                              className="inline-flex shrink-0 cursor-pointer rounded-full transition-shadow hover:shadow-sm" data-testid="row-awaiting-signature">
                              <StatusPill info={statusInfo(workflow, "awaiting_student_signature")} status={statusOverride[row.id] ?? row.status} label={awaitingLabel(row)}
                                trailing={<i className="ri-arrow-down-s-line -mr-0.5 text-sm leading-none" aria-hidden="true" />} />
                            </button>
                            {awaitMenu === row.id ? (
                              <div role="menu" className="absolute left-0 z-20 mt-1 w-64 rounded-lg border border-background-200 bg-white p-1 text-left shadow-lg">
                                {canResend(row) ? (
                                  <button type="button" role="menuitem" disabled={resendingId === row.id} onClick={() => { setAwaitMenu(null); void resendLink(row); }} data-testid="row-resend-link"
                                    className="flex w-full items-center gap-2 rounded-md px-2.5 py-2 text-sm text-foreground-900 hover:bg-background-100 disabled:opacity-60">
                                    <i className="ri-mail-send-line text-primary-600" aria-hidden="true" />{resendingId === row.id ? "Sending…" : "Resend link to the student"}
                                  </button>
                                ) : null}
                                {/* // rule-policy: technical awaiting-signature-status 2026-12-21 owner (AWAITING-SIGNATURE-STATUS): wording only; no configurable value. */}
                                <p className="px-2.5 py-2 text-xs text-foreground-600">The status changes once the {awaiting(row) === "waiting_guardian" ? "guardian" : "student"} signs.</p>
                              </div>
                            ) : null}
                          </div>
                        ) : (
                        <StatusSelect initialPayment={initialPaymentGate(payLines[row.id])} paymentLine={payLines[row.id] ?? null}
                          application={{ id: row.id, status: row.status, reference: row.reference, studentName: row.studentName, studentId: null,
                            course: row.courses[0] ? { title: row.courses[0].title, code: row.courses[0].code } : null, intake: row.intake }}
                          onStatus={(next) => setStatusOverride((prev) => ({ ...prev, [row.id]: next }))}
                          onResult={(message, _ok, action) => toast.show(message, action, action ? 5000 : undefined)} />
                        )}
                      </td>
                      <td data-label="Updated" className="whitespace-nowrap px-3 py-3 text-xs text-foreground-600"
                        title={`Created ${formatDate(row.createdAt)}${row.submittedAt ? ` \u00b7 Submitted ${formatDate(row.submittedAt)}` : ""} \u00b7 Updated ${formatDate(row.updatedAt)}`}>
                        {formatDate(row.updatedAt)}
                      </td>
                      <td data-label="" data-actions="" className="whitespace-nowrap px-3 py-3 text-right">
                        <div className="flex items-center justify-end gap-1">
                        {isStaff && awaiting(row) ? null : isStaff ? (
                          <TakeActionMenu
                            application={{ id: row.id, status: row.status, reference: row.reference, studentName: row.studentName, studentId: null,
                              course: row.courses[0] ? { title: row.courses[0].title, code: row.courses[0].code } : null, intake: row.intake }}
                            onStatus={(next) => setStatusOverride((prev) => ({ ...prev, [row.id]: next }))}
                            onResult={(message, _ok, action) => toast.show(message, action, action ? 5000 : undefined)}
                            variant="row"
                          />
                        ) : applicantAction ? (
                          // AGENCY-RESUBMIT (owner 2026-12-18): only the student signs and resubmits; a consultant opens Review to send it to the student.
                          // rule-policy: technical agency-resubmit 2026-12-18 owner (AGENCY-RESUBMIT): button wording per role; the database lets only the student resubmit; no configurable value.
                          <Link to={applicantAction.kind === "resubmit" ? `${paths.detail(row.id)}?stage=review` : paths.detail(row.id)} data-testid="applicant-action" data-kind={applicantAction.kind}
                            className="inline-flex h-8 items-center gap-1 whitespace-nowrap rounded-lg border border-background-300 px-2.5 text-xs font-medium text-foreground-800 transition-colors hover:bg-background-100">
                            {/* STUDENT-SIGN-BUTTON (owner 2026-12-21): the student's button reads "Review and sign enrolment form" (same action). */}
                            {portal?.role === "student" && (applicantAction.kind === "submit" || applicantAction.kind === "resubmit") ? "Review and sign enrolment form" : applicantAction.kind === "submit" ? "Resume draft" : applicantAction.kind === "resubmit" ? "Send to student to review and sign" : applicantAction.label}
                          </Link>
                        ) : (
                          <span className="sr-only" data-testid="no-action">No action available for your role</span>
                        )}
                        {canDeleteDrafts && row.status !== "active" ? (confirmDeleteId === row.id ? (
                          <span className="inline-flex items-center gap-1.5 text-xs" data-testid="row-delete-confirm">
                            <span className="text-red-800">Delete?</span>
                            <button type="button" disabled={deletingId === row.id} onClick={() => void removeDraft(row)}
                              className="h-8 rounded-lg bg-red-600 px-2.5 font-semibold text-white disabled:opacity-60">{deletingId === row.id ? "Deleting…" : "Yes, delete"}</button>
                            <button type="button" disabled={deletingId === row.id} onClick={() => setConfirmDeleteId(null)}
                              className="h-8 rounded-lg border border-background-300 px-2.5 font-medium text-foreground-800 hover:bg-background-100">Keep</button>
                          </span>
                        ) : (
                          <button type="button" onClick={() => setConfirmDeleteId(row.id)} title="Delete this application and its documents (and the student, when it is their only application)" aria-label="Delete" data-testid="row-delete"
                            /* // rule-policy: technical portal-declutter 2026-12-21 owner (PORTAL-DECLUTTER): layout and wording only; no configurable value. */
                            className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-foreground-400 transition-colors hover:bg-red-50 hover:text-red-700">
                            <i className="ri-delete-bin-line text-base" aria-hidden="true" />
                          </button>
                        )) : null}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </ResponsiveTable>
          </div>

          <div className="mt-3 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
            <p className="text-xs text-foreground-500">
              Showing {paged.length} of {remote ? remoteTotal : filtered.length} application{filtered.length === 1 ? "" : "s"}
              {showFilters && !remote ? ` (of ${rows.length} total)` : ""}
            </p>
            {showPagination && totalPages > 1 ? (
              <div className="flex flex-wrap items-center gap-1">
                <button
                  type="button"
                  onClick={() => setPage(Math.max(1, currentPage - 1))}
                  disabled={currentPage === 1}
                  className="cursor-pointer rounded-md border border-background-300 px-3 py-1.5 text-xs font-semibold text-foreground-700 transition-colors hover:bg-background-100 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  Previous
                </button>
                <span className="text-xs text-foreground-600">
                  Page {currentPage} of {totalPages}
                </span>
                <button
                  type="button"
                  onClick={() => setPage(Math.min(totalPages, currentPage + 1))}
                  disabled={currentPage === totalPages}
                  className="cursor-pointer rounded-md border border-background-300 px-3 py-1.5 text-xs font-semibold text-foreground-700 transition-colors hover:bg-background-100 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  Next
                </button>
              </div>
            ) : null}
          </div>
        </>
      )}
      <Toast message={toast.message} onDismiss={toast.dismiss} />
    </div>
  );
}
