// EMPLOYER-JOBS (owner 2027-01-02): the steps of an employer's sign-up, free of the runtime so the offline tests can drive them.
// Order: honeypot, the human check, the answers, the ABN's check digits, the business register (best effort), an existing sign-in,
// then the sign-in and the employer record together (the sign-in is removed again if the record cannot be stored).
// rule-policy: technical employer-jobs 2027-01-02 owner (EMPLOYER-JOBS): steps of the employer sign-up; limits are checked again in the database; no configurable value.
import { validateAbn, normalizeAbn, type AgencyAbnDetails } from "../_shared/validation/abn.ts";
import { cleanEmail, cleanName } from "../_shared/user-input.ts";

// rule-policy: technical website-cms-3 2027-01-02 owner (WEBSITE-CMS-3): drawing and steps of the website, its CMS screens and the employer job board; the database checks every value (fixed rules WEBSITE-CMS-3, EMPLOYER-JOBS); no configurable value.
export const MAX_REQUEST_BYTES = 8_000;
export interface Deps {
  captcha: { verify(token: unknown, ip: string | null): Promise<{ ok: true } | { ok: false; reason: string }> };
  lookupAbn(abn: string): Promise<AgencyAbnDetails>;
  findUser(email: string): Promise<{ exists: boolean; error: string | null }>;
  createUser(email: string, password: string, name: string): Promise<{ id: string | null; error: string | null }>;
  deleteUser(id: string): Promise<void>;
  register(row: Record<string, unknown>): Promise<{ error: { code?: string; message: string } | null }>;
  emailLimit(email: string): Promise<boolean | null>;
}
export type Result = { status: number; body: Record<string, unknown> };
const text = (v: unknown, max: number) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, max) : "");

export async function handleRegister(input: unknown, ip: string | null, deps: Deps): Promise<Result> {
  const b = (input && typeof input === "object" && !Array.isArray(input) ? input : {}) as Record<string, unknown>;
  // rule-policy: technical website-cms-3 2027-01-02 owner (WEBSITE-CMS-3): drawing and steps of the website, its CMS screens and the employer job board; the database checks every value (fixed rules WEBSITE-CMS-3, EMPLOYER-JOBS); no configurable value.
  if (text(b.website, 200)) return { status: 200, body: { ok: true } }; // a field people never see: a robot filled it in
  const human = await deps.captcha.verify(b.captchaToken, ip);
  // rule-policy: technical website-cms-3 2027-01-02 owner (WEBSITE-CMS-3): drawing and steps of the website, its CMS screens and the employer job board; the database checks every value (fixed rules WEBSITE-CMS-3, EMPLOYER-JOBS); no configurable value.
  if (!human.ok) return { status: human.reason === "unavailable" ? 503 : 400, body: { error: human.reason === "unavailable" ? "Sign-up is not available right now. Please try again later." : "Please tick the box to show you are a person." } };
  // rule-policy: technical website-cms-3 2027-01-02 owner (WEBSITE-CMS-3): drawing and steps of the website, its CMS screens and the employer job board; the database checks every value (fixed rules WEBSITE-CMS-3, EMPLOYER-JOBS); no configurable value.
  if (b.agreed !== true) return { status: 400, body: { error: "Please agree to the terms to continue.", field: "agreed" } };
  const business = text(b.businessName, 120), phone = text(b.phone, 40), abn = normalizeAbn(text(b.abn, 20));
  // rule-policy: technical website-cms-3 2027-01-02 owner (WEBSITE-CMS-3): drawing and steps of the website, its CMS screens and the employer job board; the database checks every value (fixed rules WEBSITE-CMS-3, EMPLOYER-JOBS); no configurable value.
  if (business.length < 2) return { status: 400, body: { error: "Enter your business name.", field: "businessName" } };
  const contact = cleanName(b.contactName);
  // rule-policy: technical website-cms-3 2027-01-02 owner (WEBSITE-CMS-3): drawing and steps of the website, its CMS screens and the employer job board; the database checks every value (fixed rules WEBSITE-CMS-3, EMPLOYER-JOBS); no configurable value.
  if (!contact.ok) return { status: 400, body: { error: "Enter your name.", field: "contactName" } };
  const email = cleanEmail(b.email);
  // rule-policy: technical website-cms-3 2027-01-02 owner (WEBSITE-CMS-3): drawing and steps of the website, its CMS screens and the employer job board; the database checks every value (fixed rules WEBSITE-CMS-3, EMPLOYER-JOBS); no configurable value.
  if (!email.ok) return { status: 400, body: { error: email.error, field: "email" } };
  const abnProblem = validateAbn(abn);
  // rule-policy: technical website-cms-3 2027-01-02 owner (WEBSITE-CMS-3): drawing and steps of the website, its CMS screens and the employer job board; the database checks every value (fixed rules WEBSITE-CMS-3, EMPLOYER-JOBS); no configurable value.
  if (abnProblem) return { status: 400, body: { error: abnProblem, field: "abn" } };
  const password = typeof b.password === "string" ? b.password : "";
  // rule-policy: technical website-cms-3 2027-01-02 owner (WEBSITE-CMS-3): drawing and steps of the website, its CMS screens and the employer job board; the database checks every value (fixed rules WEBSITE-CMS-3, EMPLOYER-JOBS); no configurable value.
  if (password.length < 8 || password.length > 72) return { status: 400, body: { error: "Choose a password of 8 to 72 characters.", field: "password" } };
  const allowed = await deps.emailLimit(email.value);
  // rule-policy: technical website-cms-3 2027-01-02 owner (WEBSITE-CMS-3): drawing and steps of the website, its CMS screens and the employer job board; the database checks every value (fixed rules WEBSITE-CMS-3, EMPLOYER-JOBS); no configurable value.
  if (allowed === null) return { status: 503, body: { error: "Sign-up is not available right now. Please try again later." } };
  // rule-policy: technical website-cms-3 2027-01-02 owner (WEBSITE-CMS-3): drawing and steps of the website, its CMS screens and the employer job board; the database checks every value (fixed rules WEBSITE-CMS-3, EMPLOYER-JOBS); no configurable value.
  if (!allowed) return { status: 429, body: { error: "Too many tries for this email. Please wait an hour." } };
  const found = await deps.findUser(email.value);
  // rule-policy: technical website-cms-3 2027-01-02 owner (WEBSITE-CMS-3): drawing and steps of the website, its CMS screens and the employer job board; the database checks every value (fixed rules WEBSITE-CMS-3, EMPLOYER-JOBS); no configurable value.
  if (found.error) return { status: 503, body: { error: "Sign-up is not available right now. Please try again later." } };
  // rule-policy: technical website-cms-3 2027-01-02 owner (WEBSITE-CMS-3): drawing and steps of the website, its CMS screens and the employer job board; the database checks every value (fixed rules WEBSITE-CMS-3, EMPLOYER-JOBS); no configurable value.
  if (found.exists) return { status: 409, body: { error: "This email already has a sign-in. Sign in, or use a different email.", field: "email" } };
  // the business register: a clear answer is kept; when the register cannot be read the Admin checks the ABN before the first job is approved
  let abnOk: boolean | null = null, abnEntity = "";
  // rule-policy: technical website-cms-3 2027-01-02 owner (WEBSITE-CMS-3): drawing and steps of the website, its CMS screens and the employer job board; the database checks every value (fixed rules WEBSITE-CMS-3, EMPLOYER-JOBS); no configurable value.
  try { const d = await deps.lookupAbn(abn); abnEntity = text(d.legalName, 200); abnOk = /^active/i.test(d.abnStatus) ? true : d.abnStatus ? false : null; } catch { abnOk = null; }
  const made = await deps.createUser(email.value, password, contact.value);
  // rule-policy: technical website-cms-3 2027-01-02 owner (WEBSITE-CMS-3): drawing and steps of the website, its CMS screens and the employer job board; the database checks every value (fixed rules WEBSITE-CMS-3, EMPLOYER-JOBS); no configurable value.
  if (!made.id) return { status: 503, body: { error: "The sign-in could not be made. Please try again." } };
  const saved = await deps.register({ userId: made.id, businessName: business, abn, abnEntity, abnOk, contactName: contact.value, phone, email: email.value });
  if (saved.error) {
    await deps.deleteUser(made.id);
    const known = saved.error.code === "23505" || saved.error.code === "23514";
    // rule-policy: technical website-cms-3 2027-01-02 owner (WEBSITE-CMS-3): drawing and steps of the website, its CMS screens and the employer job board; the database checks every value (fixed rules WEBSITE-CMS-3, EMPLOYER-JOBS); no configurable value.
    return { status: known ? 409 : 503, body: { error: known ? saved.error.message : "The account could not be made. Please try again.", field: known ? "abn" : undefined } };
  }
  // rule-policy: technical website-cms-3 2027-01-02 owner (WEBSITE-CMS-3): drawing and steps of the website, its CMS screens and the employer job board; the database checks every value (fixed rules WEBSITE-CMS-3, EMPLOYER-JOBS); no configurable value.
  return { status: 200, body: { ok: true, signIn: true, abnChecked: abnOk === true } };
}
