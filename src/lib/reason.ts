// ATTENDANCE-APPROVALS (owner 2026-12-24): the one rule for a reason: at least 5 characters, spaces only do not count (hr.need_reason checks the same).
// rule-policy: technical attendance-approvals 2026-12-24 owner (ATTENDANCE-APPROVALS): fixed; the rule is on All rules, no configurable value.
export const REASON_MIN = 5;
export const reasonLength = (text: string): number => text.trim().length;
export const reasonReady = (text: string): boolean => reasonLength(text) >= REASON_MIN;
/** What is still missing, for the line under the button ("" when the reason is long enough). */
export const reasonMissing = (text: string): string => (reasonReady(text) ? "" : `a reason of at least ${REASON_MIN} characters`);
