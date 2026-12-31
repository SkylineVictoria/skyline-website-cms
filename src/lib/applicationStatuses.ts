import { useEffect, useState } from "react";

/**
 * Application statuses, their labels, order and colours; what can be done from each status, by which roles; the reasons offered for
 * Reject / Withdraw / Action required. All from the database (application_statuses, application_status_transitions, status_reasons,
 * read through application_status_workflow()), cached once per page and refreshed live when an admin changes them (realtime, and at
 * once after a save on Settings › Application statuses). Nothing about statuses is written into the frontend; the database enforces
 * every move (change_application_status).
 */
export type StatusTone = "neutral" | "info" | "warning" | "success" | "danger" | "muted";
export interface StatusDefinition {
  value: string; label: string; sort: number; tone: StatusTone; hint: string; editable: boolean; legacy: boolean;
  /** #rrggbb from the settings page. */ color: string; final: boolean; active: boolean;
  /** A Remix icon shown in the pill (STATUS_DISPLAY), else none. */ icon?: string;
}

// STUDENT-TO-SIGN-PILL (owner 2026-12-21): the one label map for how a status reads on every screen (Students, All applications, the
// application page, the agency portal); the stored value stays the same for filters, counts and history.
// rule-policy: technical student-to-sign-pill 2026-12-21 owner (STUDENT-TO-SIGN-PILL): wording and icon only, no configurable value.
export const STATUS_DISPLAY: Readonly<Record<string, { label: string; hint: string; icon: string }>> = {
  awaiting_student_signature: { label: "Student to sign", hint: "Sent to the student \u2013 waiting for them to review and sign", icon: "ri-quill-pen-line" },
};
/** The student's own wording for their application's status (the student portal). */
export const STUDENT_STATUS_LABEL: Readonly<Record<string, string>> = { awaiting_student_signature: "Waiting for your signature" };
// rule-policy: technical status-dialogs 2026-12-07 owner (STATUS-DIALOGS): the kinds of action the status rules name (Record induction retired 2026-12-15, INDUCTION-ONLY-PATH); no configurable value.
export type ActionKind = "status" | "enrol" | "offer_letter" | "coe" | "reminder" | "resend_offer" | "accept_offer" | "resubmit" | "submit";
export interface StatusAction {
  from: string; action: string; to: string | null; actor: "staff" | "applicant"; label: string; kind: ActionKind;
  note: "none" | "optional" | "required"; tone: "neutral" | "primary" | "danger"; sort: number;
  /** null when the backend does not say (an older one): not filtered here, the backend still checks. */
  primary: boolean; automatic: boolean; requiresReason: boolean; roles: string[] | null; icon: string;
}
export interface StatusReason { id: string; status: string; label: string; other: boolean }
/** roles: the signed-in user's role names; null when the backend does not report them (then only the backend filters by role). */
export interface Workflow { statuses: StatusDefinition[]; actions: StatusAction[]; reasons: StatusReason[]; roles: string[] | null }

export const EMPTY_WORKFLOW: Workflow = { statuses: [], actions: [], reasons: [], roles: [] };

/** How each tone looks where no colour is set (the database picks the tone, the theme the colours). */
export const STATUS_TONE_CLASS: Record<StatusTone, string> = {
  neutral: "bg-background-100 text-foreground-700",
  info: "bg-secondary-100 text-secondary-900",
  warning: "bg-amber-100 text-amber-900",
  success: "bg-emerald-50 text-emerald-800",
  danger: "bg-red-50 text-red-700",
  muted: "bg-background-200 text-foreground-600",
};

/** A badge's colours from one #rrggbb: a light tint behind, the colour darkened for the text (readable on white and in dark mode). */
export function badgeColors(hex: string): { backgroundColor: string; color: string; borderColor: string } | null {
  const m = /^#([0-9a-f]{6})$/i.exec(hex ?? "");
  if (!m) return null;
  const n = parseInt(m[1], 16), r = (n >> 16) & 255, g = (n >> 8) & 255, b = n & 255;
  const dark = (c: number) => Math.round(c * 0.62);
  return { backgroundColor: `rgba(${r}, ${g}, ${b}, 0.12)`, color: `rgb(${dark(r)}, ${dark(g)}, ${dark(b)})`, borderColor: `rgba(${r}, ${g}, ${b}, 0.28)` };
}

const str = (v: unknown, fallback = "") => (v === null || v === undefined ? fallback : String(v));
/** The workflow as the RPC returns it, checked field by field. */
export function parseWorkflow(raw: unknown): Workflow {
  const r = (raw ?? {}) as { statuses?: unknown; actions?: unknown; reasons?: unknown; roles?: unknown };
  const statuses = (Array.isArray(r.statuses) ? r.statuses : []).map((item) => {
    const s = (item ?? {}) as Record<string, unknown>;
    return { value: str(s.value), label: str(s.label ?? s.value), sort: Number(s.sort ?? 0), tone: str(s.tone, "neutral") as StatusTone,
      hint: str(s.hint), editable: Boolean(s.editable), legacy: Boolean(s.legacy), color: str(s.color, "#64748b"), final: Boolean(s.final), active: s.active !== false };
  }).filter((s) => s.value).map((s) => (STATUS_DISPLAY[s.value] ? { ...s, ...STATUS_DISPLAY[s.value] } : s) as StatusDefinition).sort((a, b) => a.sort - b.sort);
  const actions = (Array.isArray(r.actions) ? r.actions : []).map((item) => {
    const x = (item ?? {}) as Record<string, unknown>;
    return { from: str(x.from), action: str(x.action), to: x.to ? str(x.to) : null, actor: x.actor === "applicant" ? "applicant" : "staff",
      label: str(x.label ?? x.action), kind: str(x.kind, "status") as ActionKind, note: (["optional", "required"].includes(str(x.note)) ? x.note : "none") as StatusAction["note"],
      tone: (["primary", "danger"].includes(str(x.tone)) ? x.tone : "neutral") as StatusAction["tone"], sort: Number(x.sort ?? 0),
      primary: Boolean(x.primary), automatic: Boolean(x.automatic) || x.actor === "applicant", requiresReason: Boolean(x.requiresReason),
      roles: Array.isArray(x.roles) ? x.roles.map((v) => str(v)) : null, icon: str(x.icon) } satisfies StatusAction;
  }).filter((x) => x.from && x.action);
  const reasons = (Array.isArray(r.reasons) ? r.reasons : []).map((item) => {
    const x = (item ?? {}) as Record<string, unknown>;
    return { id: str(x.id), status: str(x.status), label: str(x.label), other: Boolean(x.other) };
  }).filter((x) => x.id && x.status);
  const roles = Array.isArray(r.roles) ? r.roles.map((v) => str(v)) : null;
  return { statuses, actions, reasons, roles };
}

/** One status's definition; an unknown value reads as itself in sentence case (never the raw key). */
export function statusInfo(workflow: Workflow, value: string): StatusDefinition {
  const label = value ? value.replaceAll("_", " ").replace(/^./, (c) => c.toUpperCase()) : "";
  return workflow.statuses.find((s) => s.value === value) ?? { value, label, ...STATUS_DISPLAY[value], sort: 0, tone: "neutral", hint: "", editable: false, legacy: false, color: "#64748b", final: false, active: true };
}
/** Every transition from `status` taken by `actor` (staff, or the applicant's automatic ones), in order. */
export function actionsFor(workflow: Workflow, status: string, actor: StatusAction["actor"]): StatusAction[] {
  return workflow.actions.filter((x) => x.from === status && x.actor === actor).sort((a, b) => a.sort - b.sort || a.action.localeCompare(b.action));
}
/**
 * What a user with `roles` may choose from `status`: the active, non-automatic transitions whose allowed roles include one of theirs
 * (the database checks the same). The primary one first, Reject / Withdraw (danger) last.
 */
export function getAllowedActions(workflow: Workflow, status: string, roles: readonly string[] | null = workflow.roles): StatusAction[] {
  return workflow.actions
    .filter((x) => x.from === status && !x.automatic && (roles === null || x.roles === null || x.roles.some((role) => roles.includes(role))))
    .sort((a, b) => Number(b.primary) - Number(a.primary) || Number(a.tone === "danger") - Number(b.tone === "danger") || a.sort - b.sort || a.action.localeCompare(b.action));
}
/**
 * STATUS-DIALOGS (owner 2026-12-07): the statuses only a dialog sets, and the kind of action whose dialog sets them. Picking one of
 * them anywhere (Take action › Change status to, the Students lists) opens that dialog (Issue offer letter, Issue CoE / VoE); the
 * status changes only when the dialog completes. The database refuses a manual move into them (check
 * application_status_transitions_dialog_statuses and change_application_status).
 */
// rule-policy: technical status-dialogs 2026-12-07 owner (STATUS-DIALOGS): which status each dialog sets; no configurable value.
export const STATUS_DIALOG_KIND: Readonly<Record<string, "offer_letter" | "coe">> = { offer_issued: "offer_letter", coe_issued: "coe", awaiting_induction: "coe" };
/**
 * INDUCTION-ONLY-PATH (owner 2026-12-15): Record induction is retired. From Awaiting induction no status move goes on to Active: the student
 * becomes Active when their induction session is finished (the database refuses any other way); staff start one from Students › Induction.
 */
/**
 * Statuses staff never pick: Offer accepted is set when the student or agent accepts the offer (portal_set_application_status refuses a
 * staff move to it). Still shown as a current status, in filters and badges; only left out of the "move to" choices.
 */
// rule-policy: technical status-dialogs 2026-12-07 owner (STATUS-DIALOGS): Offer accepted is set only by the student or agent accepting the offer, never picked by staff; status keys only, no configurable value.
export const STAFF_UNPICKABLE_STATUSES: ReadonlySet<string> = new Set(["offer_accepted", "awaiting_student_signature"]);
/**
 * AWAITING-STUDENT-SIGNATURE-STATUS (owner 2026-12-21): Draft – Awaiting Student Signature is set by itself when the agent sends the
 * form to the student and goes back to Draft on Take back; it is still an unsigned draft wherever a Draft is (editing, documents, submit).
 */
// rule-policy: technical awaiting-student-signature-status 2026-12-21 owner (AWAITING-STUDENT-SIGNATURE-STATUS): status keys only, no configurable value.
export const isDraftStatus = (status: string | null | undefined) => status === "draft" || status === "awaiting_student_signature";
/** Not signed (yet, or again): a Draft, Draft – Awaiting Student Signature or Action required. The student may still sign it. */
// rule-policy: technical sign-button-awaiting 2026-12-22 owner (SIGN-BUTTON-AWAITING): Draft – Awaiting Student Signature is unsigned (rule AWAITING-STUDENT-SIGNATURE-STATUS); no configurable value.
export const isUnsignedStatus = (status: string | null | undefined) => isDraftStatus(status) || status === "action_required";
/** Staff may pick a move to this status (false for the statuses only the applicant's own action sets). */
export const staffMayPick = (to: string | null | undefined) => !to || !STAFF_UNPICKABLE_STATUSES.has(to);
/** The action opens a dialog (Issue offer letter, Issue CoE / VoE). */
// rule-policy: technical status-dialogs 2026-12-07 owner (STATUS-DIALOGS): statuses with a dialog open it; status keys and wording only, no configurable value.
export const isDialogAction = (action: StatusAction | null | undefined) => action?.kind === "offer_letter" || action?.kind === "coe";
/**
 * Every "Change status to" choice from `status`, in status order: each dialog status whose dialog the user may open from here (the
 * dialog's action, `to` = the status picked) and the manual "Set to" moves to
 * the other statuses, never to a status staff may not pick (Offer accepted). One list for every status picker.
 */
export function statusMoves(workflow: Workflow, status: string, roles: readonly string[] | null = workflow.roles): StatusAction[] {
  const allowed = getAllowedActions(workflow, status, roles);
  const dialogs = Object.entries(STATUS_DIALOG_KIND).flatMap(([to, kind]) => {
    const action = allowed.find((a) => a.kind === kind);
    return action && to !== status ? [{ ...action, to }] : [];
  });
  // rule-policy: technical status-dialogs 2026-12-07 owner (STATUS-DIALOGS): statuses with a dialog open it; status keys and wording only, no configurable value.
  const manual = allowed.filter((a) => a.action.startsWith("set_") && a.to && !(a.to in STATUS_DIALOG_KIND) && staffMayPick(a.to));
  return [...dialogs, ...manual].sort((a, b) => statusInfo(workflow, a.to ?? "").sort - statusInfo(workflow, b.to ?? "").sort);
}
/**
 * STATUS-DROPDOWN-DRAWERS (owner 2026-12-18): what every status dropdown offers (the application list and detail badge, the Students
 * page Enrollment Form column). Only the valid next steps from the database's transitions (application_status_transitions), each one
 * the action whose drawer it opens: Action required, Withdraw and Reject open the reason drawer, Issue offer letter / Issue CoE / VoE
 * theirs. No disabled options, never Active (a student becomes Active only by finishing induction), never a status only the applicant
 * sets (Submitted on resubmit, Offer accepted). `ends` holds Withdraw / Reject; `hint` says what the application waits for when
 * nothing moves it forward from here.
 */
// rule-policy: technical status-dropdown-drawers 2026-12-18 owner (STATUS-DROPDOWN-DRAWERS): which next steps a status dropdown lists; the moves themselves stay in the status rules; no configurable value.
export function statusChoices(workflow: Workflow, status: string, roles: readonly string[] | null = workflow.roles): { next: StatusAction[]; ends: StatusAction[]; hint: string } {
  const allowed = getAllowedActions(workflow, status, roles).filter((a) => !a.automatic && a.to && a.to !== "active" && staffMayPick(a.to)
    && !["submit", "resubmit", "accept_offer", "reminder", "resend_offer"].includes(a.kind));
  const real = allowed.filter((a) => !a.action.startsWith("set_"));
  const next = real.filter((a) => a.tone !== "danger" && a.to !== "withdrawn" && a.to !== "rejected");
  // A draft has no staff step of its own in the flow: Action required comes from the Admin move, still through its reason drawer.
  // rule-policy: technical status-dropdown-drawers 2026-12-18 owner (STATUS-DROPDOWN-DRAWERS): a draft may be sent back with Action required through the reason drawer; no configurable value.
  if (status === "draft" && !next.some((a) => a.to === "action_required")) {
    const manual = allowed.find((a) => a.action.startsWith("set_") && a.to === "action_required");
    if (manual) next.push({ ...manual, kind: "status", requiresReason: true, label: statusInfo(workflow, "action_required").label });
  }
  const ends = (["withdrawn", "rejected"] as const).flatMap((to) => { const a = real.find((x) => x.to === to); return a ? [a] : []; });
  // rule-policy: technical status-dropdown-drawers 2026-12-18 owner (STATUS-DROPDOWN-DRAWERS): the wording while an Action required waits for the student; no configurable value.
  const hint = next.length ? "" : status === "action_required" ? "Waiting on the student to resubmit" : statusInfo(workflow, status).hint;
  next.sort((a, b) => statusInfo(workflow, a.to ?? "").sort - statusInfo(workflow, b.to ?? "").sort);
  return { next, ends, hint };
}
/**
 * STATUS-COLUMN-LAYOUT (owner 2026-12-18): the hint as shown under a status badge: the useful part of the catalogue's hint only, nothing
 * when it just repeats the status (e.g. "Finished: the Qualification is Completed" next to "Completed" becomes "Qualification completed").
 * The catalogue's own text stays as it is (shown in full in the tooltip).
 */
// rule-policy: technical status-column-layout 2026-12-18 owner (STATUS-COLUMN-LAYOUT): layout and wording only, no configurable value.
const SHORT_HINTS: Record<string, string> = {
  "finished: the qualification is completed": "Qualification completed",
  "studying: the student uses the workspace": "Uses the student workspace",
  "coe / voe issued: the qualification is created; waiting for induction": "Qualification created",
  // rule-policy: technical status-column-layout 2026-12-18 owner (STATUS-COLUMN-LAYOUT): layout and wording only, no configurable value.
  "enrolled (older records; new coes go to awaiting induction)": "Older record",
  "waiting for the offer to be accepted": "Waiting for acceptance",
  "sent to the student – waiting for them to review and sign": "Waiting for the student",
};
const words = (text: string) => text.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
export function shortStatusHint(label: string, hint: string): string {
  const text = hint.trim();
  if (!text) return "";
  const short = SHORT_HINTS[text.toLowerCase().replace(/\s+/g, " ")] ?? text;
  // "Completed", "Enrolled", "Status: Completed" or "the Qualification is Completed" next to that status say nothing new.
  const said = words(short), name = words(label);
  // rule-policy: technical status-column-layout 2026-12-18 owner (STATUS-COLUMN-LAYOUT): layout and wording only, no configurable value.
  const before = name && said.endsWith(` ${name}`) ? said.slice(0, -name.length - 1).split(" ") : null;
  if (said === name || (before && before.length <= 4 && ["is", "status", "now"].includes(before[before.length - 1]))) return "";
  return short;
}
/**
 * The drawer action for a status picked from Take action › Change status to: the flow's own action to that status when there is one
 * (Action required, Withdraw and Reject then open their reason drawer, as from Take action), else the move as it is.
 */
export function drawerActionFor(workflow: Workflow, status: string, picked: StatusAction, roles: readonly string[] | null = workflow.roles): StatusAction {
  if (!picked.action.startsWith("set_") || !picked.to) return picked;
  const own = getAllowedActions(workflow, status, roles).find((a) => !a.action.startsWith("set_") && a.to === picked.to && !a.automatic);
  if (own) return own;
  // rule-policy: technical status-dropdown-drawers 2026-12-18 owner (STATUS-DROPDOWN-DRAWERS): a move to Action required, Withdrawn or Rejected always asks its reason; no configurable value.
  return ["action_required", "withdrawn", "rejected"].includes(picked.to) ? { ...picked, kind: "status", requiresReason: true } : picked;
}
/** The action opens a drawer of its own (StatusActionDialog in StatusDialogs): never a direct change from a dropdown. */
export const opensDrawer = (action: StatusAction) => action.kind === "offer_letter" || action.kind === "coe" || action.kind === "enrol" || (action.kind === "status" && action.requiresReason);
/** A stable key for one status choice (two choices may share the Issue CoE / VoE action). */
// rule-policy: technical status-dialogs 2026-12-07 owner (STATUS-DIALOGS): statuses with a dialog open it; status keys and wording only, no configurable value.
export const moveKey = (action: StatusAction) => `${action.action}:${action.to ?? ""}`;
/** The reasons for moving to `status` ("Other" last). */
export const reasonsFor = (workflow: Workflow, status: string | null) =>
  workflow.reasons.filter((r) => r.status === status).sort((a, b) => Number(a.other) - Number(b.other));
/** The student or agent can still change the form in this status. */
export const isEditableStatus = (workflow: Workflow, status: string) => statusInfo(workflow, status).editable;
/** The applicant submits from this status (a draft). */
export const canSubmitFrom = (workflow: Workflow, status: string) => actionsFor(workflow, status, "applicant").some((x) => x.kind === "submit");
/** The statuses offered in filters and lists: active ones in order (the legacy ones only label existing rows). */
export const currentStatuses = (workflow: Workflow) => workflow.statuses.filter((s) => !s.legacy && s.active);

let cached: Workflow | null = null;
let lastError: string | null = null;
let pending: Promise<Workflow | null> | null = null;
const listeners = new Set<() => void>();
let channel: { unsubscribe: () => unknown } | null = null;
const notify = () => listeners.forEach((listener) => listener());

/** Reads the configuration; throws with the database's message when it cannot (never a silent empty one). */
async function fetchWorkflow(): Promise<Workflow> {
  const { supabase } = await import("@/pages/admin/lib/supabase");
  const { data, error } = await supabase.rpc("application_status_workflow");
  if (error) throw new Error(error.message || "application_status_workflow failed");
  const workflow = parseWorkflow(data);
  if (!workflow.statuses.length) throw new Error("application_status_workflow returned no statuses");
  return workflow;
}

/** Loads the configuration once per page load and shares it; on failure records the error (shown inline, logged) and returns null. */
export function loadApplicationStatuses(): Promise<Workflow | null> {
  if (cached) return Promise.resolve(cached);
  pending ??= fetchWorkflow()
    .then((next) => { cached = next; lastError = null; return next; })
    .catch((e: unknown) => {
      lastError = e instanceof Error ? e.message : String(e);
      console.error("[application statuses] could not load the status configuration:", lastError);
      return null;
    })
    .finally(() => { pending = null; notify(); });
  return pending;
}

/** Reads the configuration again for every mounted component (after a settings save, a realtime change, or Retry). */
export async function refreshApplicationStatuses(): Promise<Workflow | null> {
  try {
    cached = await fetchWorkflow();
    lastError = null;
  } catch (e) {
    lastError = e instanceof Error ? e.message : String(e);
    console.error("[application statuses] could not load the status configuration:", lastError);
  }
  notify();
  return cached;
}

/** One realtime subscription per page to the three configuration tables (each change re-reads the configuration). */
async function subscribe() {
  if (channel) return;
  try {
    const { supabase } = await import("@/pages/admin/lib/supabase");
    let timer: number | undefined;
    const onChange = () => { window.clearTimeout(timer); timer = window.setTimeout(() => void refreshApplicationStatuses(), 300); };
    const ch = supabase.channel("application-status-config");
    for (const table of ["application_statuses", "application_status_transitions", "status_reasons"]) ch.on("postgres_changes", { event: "*", schema: "public", table }, onChange);
    ch.subscribe();
    channel = ch;
    // Live messages carry no web address, so somebody at two RTOs, or without a staff membership, gets none: read again on coming back to the tab.
    let last = Date.now();
    document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible" && Date.now() - last > 60_000) { last = Date.now(); onChange(); } });
  } catch (e) { console.warn("[application statuses] live refresh is off:", e); }
}

/**
 * The configuration for components: `ready` once loaded; `error` (and `retry`) when it could not be read, so pages show
 * "Couldn't load statuses · Retry" instead of empty filters and no actions. It follows configuration changes live.
 */
export function useApplicationStatuses(): Workflow & { ready: boolean; error: string | null; retry: () => void } {
  const [, setTick] = useState(0);
  useEffect(() => {
    let active = true;
    const listener = () => { if (active) setTick((n) => n + 1); };
    listeners.add(listener);
    if (!cached && !lastError) void loadApplicationStatuses();
    void subscribe();
    return () => { active = false; listeners.delete(listener); };
  }, []);
  const retry = () => { lastError = null; notify(); void refreshApplicationStatuses(); };
  return { ...(cached ?? EMPTY_WORKFLOW), ready: cached !== null, error: cached ? null : lastError, retry };
}
