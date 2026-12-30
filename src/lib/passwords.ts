// hrRules: the lazily loaded rule getters (this file reaches the offline tests through enrolForm).
import { brandText } from "./brandText";
import { hrNumber, onHrRules } from "./hrRules";

// PASSWORD-SIX (owner 2026-12-09: "password should be minimum 6 characters; enforce this rule on admin, student and staff, not different everywhere"): one rule for every account (admin, staff,
// students, agents): at least auth.password_min_students_agents characters (6), at most 72, not the organisation's name, typed twice alike.
// rule-policy: technical password-six 2026-12-09 owner (PASSWORD-SIX): the shortest password is the Business Rule; 72 is the sign-in service's limit.
export let MIN_PASSWORD_LENGTH = 6;
export const MAX_PASSWORD_LENGTH = 72;
onHrRules(() => { MIN_PASSWORD_LENGTH = Math.max(6, hrNumber("auth.password_min_students_agents", 6)); });

export function passwordProblem(password: string, confirmation?: string): string | null {
  if (password.length < MIN_PASSWORD_LENGTH) return `Please choose a password of at least ${MIN_PASSWORD_LENGTH} characters.`;
  if (password.length > MAX_PASSWORD_LENGTH) return `Please choose a password of at most ${MAX_PASSWORD_LENGTH} characters.`;
  if (/skyline|slit/i.test(password)) return "Please avoid using the organisation name in your password.";
  if (confirmation !== undefined && password !== confirmation) return "The two passwords do not match.";
  return null;
}

/** The same rules one by one, shown before typing and ticked as they are met (CHANGE-PASSWORD). `current` is the password being replaced. */
export function passwordRules(current?: string): { id: string; label: string; ok: (password: string) => boolean }[] {
  return [
    { id: "length", label: `At least ${MIN_PASSWORD_LENGTH} characters`, ok: (p) => p.length >= MIN_PASSWORD_LENGTH && p.length <= MAX_PASSWORD_LENGTH },
    { id: "org", label: brandText("Does not contain “Skyline” or “SLIT”"), ok: (p) => p !== "" && !/skyline|slit/i.test(p) },
    ...(current === undefined ? [] : [{ id: "different", label: "Different from your current password", ok: (p: string) => p !== "" && p !== current }]),
  ];
}
