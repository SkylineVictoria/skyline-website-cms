// USI-NAME-RETRY (owner 2026-12-08): "USI step: check, fix and update automatically". When VerifyUSI says the date of birth matches but the
// first or family name does not, Verify is tried again (at most 3 more times per check) with the student's own name parts only, in this
// order: the first word of the first name (the rest becomes a middle name); first and family name swapped; the hyphen / space variant of
// the family name. A name the USI Registry gave with a USI found by Locate (ContactDetailsMessage) is tried first, when it is made of the
// student's own name parts. It stops at the first full Match. Pure: the Registry call is passed in, so the offline tests mock its answers.
import { usiAllSentMatch, usiNamePart, type Values } from "./person.ts";

export type UsiNamePattern = "registry" | "as_entered" | "first_word" | "swapped" | "family_variant";
/** The student's own name: first / middle / family as stored (spaces tidied), never a value from elsewhere. */
export interface UsiOwnName { firstName: string; middleName: string; familyName: string }
export interface UsiVerifySentName { firstName: string; familyName: string; dateOfBirth: string }
type Match = "Match" | "NoMatch" | null;
export interface UsiVerifyAnswer { usiStatus: string; firstName: Match; familyName: Match; singleName: Match; dateOfBirth: Match }
export interface UsiAttempt { pattern: UsiNamePattern; sent: UsiVerifySentName; matches: { firstName: Match; familyName: Match; singleName: Match; dateOfBirth: Match }; usiStatus: string }
/** A Match found with a changed name: the application's name before and after (the change the screens make and can undo). */
export interface UsiNameMatch { pattern: Exclude<UsiNamePattern, "as_entered">; from: UsiOwnName; to: UsiOwnName }

/** At most 3 retries after the first Verify (USI-NAME-RETRY). */
export const USI_NAME_RETRIES = 3;

const tidy = (v: unknown) => String(v ?? "").replace(/\s+/g, " ").trim();
const key = (w: string) => usiNamePart(w).toLowerCase();
export const usiOwnName = (v: Values): UsiOwnName => ({ firstName: tidy(v.first_name), middleName: tidy(v.middle_name), familyName: tidy(v.last_name) });
const sentFor = (n: UsiOwnName, dateOfBirth: string): UsiVerifySentName => ({ firstName: usiNamePart(n.firstName), familyName: usiNamePart(n.familyName), dateOfBirth });
const sameSent = (a: UsiVerifySentName, b: UsiVerifySentName) => a.firstName.toLowerCase() === b.firstName.toLowerCase() && a.familyName.toLowerCase() === b.familyName.toLowerCase();
const sameName = (a: UsiOwnName, b: UsiOwnName) => a.firstName === b.firstName && a.middleName === b.middleName && a.familyName === b.familyName;

/** The Registry's name (Locate's message) rebuilt from the student's own words: its first and family name in the student's spelling, every
 *  other word of theirs as middle name. Null when a word of it is not one of the student's (it is then never used to change the name). */
export function usiNameFromRegistry(own: UsiOwnName, registry: { firstName?: string; familyName?: string; singleName?: string } | null | undefined): UsiOwnName | null {
  if (!registry?.firstName || !registry.familyName) return null;
  const pool = [own.firstName, own.middleName, own.familyName].join(" ").split(" ").filter(Boolean);
  const used = new Array(pool.length).fill(false);
  const take = (part: string): string | null => {
    const out: string[] = [];
    for (const w of tidy(part).split(" ")) {
      const i = pool.findIndex((p, j) => !used[j] && key(p) === key(w));
      if (i < 0) return null;
      used[i] = true; out.push(pool[i]);
    }
    return out.join(" ");
  };
  const firstName = take(registry.firstName), familyName = take(registry.familyName);
  if (!firstName || !familyName) return null;
  return { firstName, middleName: pool.filter((_, j) => !used[j]).join(" "), familyName };
}

/** The retries for a first check that matched the date of birth but not the name, in the owner's order (USI-NAME-RETRY). */
export function usiNameRetries(own: UsiOwnName, first: UsiVerifyAnswer): { pattern: UsiNameMatch["pattern"]; to: UsiOwnName }[] {
  const out: { pattern: UsiNameMatch["pattern"]; to: UsiOwnName }[] = [];
  if (first.dateOfBirth !== "Match" || first.usiStatus === "Invalid" || first.usiStatus === "Deactivated") return out;
  if (!own.firstName || !own.familyName) return out;
  const firstBad = first.firstName === "NoMatch", familyBad = first.familyName === "NoMatch";
  if (!firstBad && !familyBad) return out;
  const words = own.firstName.split(" ");
  if (firstBad && words.length > 1) {
    out.push({ pattern: "first_word", to: { firstName: words[0], middleName: [words.slice(1).join(" "), own.middleName].filter(Boolean).join(" "), familyName: own.familyName } });
  }
  if (firstBad && familyBad) out.push({ pattern: "swapped", to: { firstName: own.familyName, middleName: own.middleName, familyName: own.firstName } });
  if (familyBad) {
    const variants = [own.familyName.replace(/\s*-\s*/g, " "), own.familyName.replace(/ /g, "-")].filter((x, i, a) => x !== own.familyName && a.indexOf(x) === i);
    for (const familyName of variants) out.push({ pattern: "family_variant", to: { ...own, familyName } });
  }
  return out;
}

/**
 * Verify with retries. `verify` is one VerifyUSI call (first + family name and date of birth). Returns every attempt (values sent and
 * per-field result), the attempt that decides the outcome (the full Match, else the check as entered) and the name change when a changed
 * name matched. Only the first call may throw; a retry that fails ends the retries.
 */
export async function usiVerifyWithRetries(own: UsiOwnName, dateOfBirth: string, registry: { firstName?: string; familyName?: string; singleName?: string } | null | undefined,
  verify: (sent: UsiVerifySentName) => Promise<UsiVerifyAnswer>): Promise<{ attempts: UsiAttempt[]; final: UsiAttempt; match: UsiNameMatch | null }> {
  const attempts: UsiAttempt[] = [];
  const full = (a: UsiAttempt) => usiAllSentMatch(a.matches, { firstName: a.sent.firstName, familyName: a.sent.familyName, dateOfBirth: a.sent.dateOfBirth });
  const run = async (pattern: UsiNamePattern, sent: UsiVerifySentName): Promise<UsiAttempt> => {
    const r = await verify(sent);
    const a: UsiAttempt = { pattern, sent, usiStatus: r.usiStatus, matches: { firstName: r.firstName, familyName: r.familyName, singleName: r.singleName, dateOfBirth: r.dateOfBirth } };
    attempts.push(a);
    return a;
  };
  const asEntered = sentFor(own, dateOfBirth);
  // 1. The Registry's own name for this USI (Locate, Exact), rebuilt from the student's words.
  const fromRegistry = usiNameFromRegistry(own, registry);
  if (fromRegistry && !sameName(fromRegistry, own) && !sameSent(sentFor(fromRegistry, dateOfBirth), asEntered)) {
    const a = await run("registry", sentFor(fromRegistry, dateOfBirth));
    if (full(a)) return { attempts, final: a, match: { pattern: "registry", from: own, to: fromRegistry } };
  }
  // 2. The name as entered.
  let entered: UsiAttempt;
  try { entered = await run("as_entered", asEntered); }
  catch (e) { if (!attempts.length) throw e; return { attempts, final: attempts[0], match: null }; }
  if (full(entered)) return { attempts, final: entered, match: null };
  // 3. The retries, at most USI_NAME_RETRIES calls after the first one.
  const budget = 1 + USI_NAME_RETRIES;
  for (const c of usiNameRetries(own, { usiStatus: entered.usiStatus, ...entered.matches })) {
    if (attempts.length >= budget) break;
    const sent = sentFor(c.to, dateOfBirth);
    if (!sent.firstName || !sent.familyName || attempts.some((a) => sameSent(a.sent, sent))) continue;
    let a: UsiAttempt;
    try { a = await run(c.pattern, sent); } catch { break; }
    if (full(a)) return { attempts, final: a, match: { pattern: c.pattern, from: own, to: c.to } };
  }
  return { attempts, final: entered, match: null };
}
