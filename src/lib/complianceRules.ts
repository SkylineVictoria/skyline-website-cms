/**
 * COMPLIANCE-RULES (owner 2026-12-23: "staff cannot move a record into a wrong state; rules are kept in one place, Compliance > Rules"):
 * the browser side of the five rules. The database checks every rule on the record itself (the gate); these calls show the same check
 * on the screens, record what is missing, and run Compliance › Rules (versions, the CEO's signature, the log).
 */
import { rtoZone } from "./brandText";
import { useCallback, useEffect, useState } from "react";
import { supabase } from "@/pages/admin/lib/supabase";
import { useRecordDrawerClosed } from "@/router/recordDrawerCore";
import { announceDataChanged, useDataChanged } from "@/lib/liveData";

export type RuleFix = { kind: "link"; to: string } | { kind: "oshc"; applicationId: string } | { kind: "visa_steps"; taskId: string };
export type RuleItem = { id: string; label: string; ok: boolean; detail: string | null; fix: RuleFix | null };
export type RuleCheck = {
  rule: string; record: string; action: string; name: string; mode: "warn" | "block"; version: number;
  items: RuleItem[]; missing: RuleItem[]; allowed: boolean; blocked: boolean; overridden: boolean; canOverride: boolean; switchView: boolean;
  /** Started before the rule began (on the To fix list): the action is not stopped. */
  old?: boolean;
  error?: string;
};
export type Rule = {
  id: string; name: string; stops: string; law: string; needs: string[]; startsFor: string; overrideBy: string; isLaw: boolean;
  valueLabel: string | null; value: number | null; valueLink: string | null; neverBlocks: string; mode: "warn" | "block"; version: number; startedAt: string;
  stoppedThisMonth: number; overriddenThisMonth: number; toFix: number; waiting: { id: string; toMode: string; by: string; at: string } | null;
};
export type RulesList = { access: { ask: boolean; ceo: boolean; admin: boolean; switchView: boolean }; rules: Rule[]; waitingCount: number };
export type RuleVersion = { no: number; mode: string; from: string; by: string | null; note: string | null; signed: boolean };
export type RuleRequest = { id: string; fromMode: string; toMode: string; reason: string; by: string; at: string; state: string; decidedBy: string | null; decidedAt: string | null; note: string | null };
export type ToFix = { id: string; label: string; missing: RuleItem[]; link: string; fix?: RuleFix };
export type RuleDetail = { versions: RuleVersion[]; requests: RuleRequest[]; toFix: ToFix[] };
export type Waiting = { id: string; rule: string; name: string; fromMode: string; toMode: string; reason: string; by: string; at: string; mine: boolean; toFix: number };
export type RuleEvent = { id: number; at: string; rule: string; ruleName: string; mode: string; action: string; kind: string; record: string; label: string | null; by: string | null;
  result: "blocked" | "warned" | "overridden"; missing: RuleItem[]; reason: string | null };

async function call<T>(fn: string, params: Record<string, unknown>, write = false): Promise<T> {
  const { data, error } = await supabase.rpc(fn, params);
  if (error) throw Object.assign(new Error(error.message || "Something went wrong. Try again."), { code: error.code });
  if (write) announceDataChanged();
  return data as T;
}

export const ruleCheck = (rule: string, record: string, action: string) => call<RuleCheck>("compliance_rule_check", { p_rule: rule, p_record: record, p_action: action });
export const ruleOverride = (rule: string, record: string, action: string, reason: string) =>
  call<unknown>("compliance_rule_override", { p_rule: rule, p_record: record, p_action: action, p_reason: reason }, true);
export const rulesList = () => call<RulesList>("compliance_rules_list", {});
export const ruleDetail = (rule: string) => call<RuleDetail>("compliance_rule_detail", { p_rule: rule });
export const ruleAsk = (rule: string, toMode: string, reason: string, key: string) =>
  call<string>("compliance_rule_ask", { p_rule: rule, p_to_mode: toMode, p_reason: reason, p_key: key }, true);
export const rulesWaiting = () => call<Waiting[]>("compliance_rule_requests_waiting", {});
export const ruleDecide = (request: string, approve: boolean, signature: string | null, note: string | null) =>
  call<unknown>("compliance_rule_decide", { p_request: request, p_approve: approve, p_signature: signature, p_note: note }, true);
export const ruleEvents = (filter: { rule?: string; result?: string; q?: string }) => call<RuleEvent[]>("compliance_rule_events_list", { p: filter });

export const oshcGet = (applicationId: string) =>
  call<{ start: string; end: string; fileName: string; mimeType: string | null } | null>("compliance_coe_oshc_get", { p_application: applicationId });
export const oshcSave = (applicationId: string, start: string, end: string, file: { name: string; mime: string; content: string } | null) =>
  call<unknown>("compliance_coe_oshc_save", { p_application: applicationId, p_start: start, p_end: end, p_file_name: file?.name ?? null, p_mime: file?.mime ?? null,
    p_content: file?.content ?? null }, true);
export const visaStepsSave = (taskId: string, prismsOn: string | null, proof: { name: string; mime: string; content: string } | null, letter: { name: string; mime: string; content: string } | null) =>
  call<unknown>("compliance_visa_change_save", { p_task: taskId, p_prisms_on: prismsOn, p_proof_name: proof?.name ?? null, p_proof_mime: proof?.mime ?? null,
    p_proof: proof?.content ?? null, p_letter_name: letter?.name ?? null, p_letter_mime: letter?.mime ?? null, p_letter: letter?.content ?? null }, true);
export type VisaTask = { id: string; title: string; status: string; dueOn: string | null; createdAt: string; finished: boolean; check: RuleCheck };
export const visaTasks = (enrolmentId: string) => call<VisaTask[]>("compliance_visa_change_tasks", { p_enrolment: enrolmentId });

/** A file as base64 for the database (at most 10 MB). */
// rule-policy: technical compliance-rules 2026-12-23 owner (COMPLIANCE-RULES): a proof file is at most 10 MB; no configurable value.
export const FILE_MAX = 10 * 1024 * 1024;
export async function fileForDb(file: File): Promise<{ name: string; mime: string; content: string }> {
  if (file.size > FILE_MAX) throw new Error("The file is larger than 10 MB.");
  const bytes = new Uint8Array(await file.arrayBuffer());
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return { name: file.name.replace(/[^A-Za-z0-9 ._()-]+/g, " ").trim() || "file", mime: file.type || "application/octet-stream", content: btoa(bin) };
}

/** May the action button be pressed: everything there, or overridden, or Warn with "Go on anyway" ticked. */
export const ruleLets = (check: RuleCheck | null | undefined, goOn: boolean) =>
  !check ? false : check.error ? false : check.old || check.items.length === 0 || check.missing.length === 0 || check.overridden || (check.mode === "warn" && goOn);

// rule-policy: technical compliance-rules 2026-12-23 owner (COMPLIANCE-RULES): what a rule never blocks (owner's list); wording only.
export const NEVER_BLOCKED = [
  "A current student's classes, results, fees or support",
  "PRISMS reporting",
  "Complaints, critical incidents and safety reports",
  "Correcting a mistake",
];

export const dayText = (d: string | null | undefined) => d ? new Date(d.length === 10 ? `${d}T00:00:00` : d).toLocaleDateString("en-AU", { day: "numeric", month: "short", year: "numeric", timeZone: rtoZone() }) : "";
export const timeText = (d: string) => new Date(d).toLocaleString("en-AU", { day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit", timeZone: rtoZone() });
export const modeText = (m: string) => (m === "block" ? "Block" : "Warn");

/** Loads one rule's check for a record and action; recheck after a fix. `check` undefined = loading. */
export function useRuleCheck(rule: string, record: string | null | undefined, action: string) {
  const [check, setCheck] = useState<RuleCheck | null | undefined>(undefined);
  const load = useCallback(() => {
    if (!record) { setCheck(null); return; }
    void ruleCheck(rule, record, action).then(setCheck, (e: Error) => setCheck({ rule, record, action, name: "", mode: "warn", version: 0, items: [], missing: [], allowed: false,
      blocked: true, overridden: false, canOverride: false, switchView: false, error: e.message || "The compliance check could not run. Try again or tell an Admin." }));
  }, [rule, record, action]);
  useEffect(() => { load(); }, [load]);
  useRecordDrawerClosed(load);
  useDataChanged(load); // e.g. an agency approved on the same page: its agreement is no longer missing
  return { check, recheck: load };
}

