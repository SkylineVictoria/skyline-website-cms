// digital-id-check core (DIGITAL-ID, owner 2026-12-23): runtime-neutral so scripts/test-digital-id.ts checks it offline.
// The answer is only { status: "valid", name, label, photo, checkedAt } or { status: "invalid", checkedAt } (or "busy" when rate limited).
// An expired, stopped, altered or unknown code gets exactly the same "invalid" answer: no name, photo or reason.

// rule-policy: security digital-id 2026-12-23 owner (DIGITAL-ID): the public check shows only valid / not valid, and when valid only the photo, name and type; no configurable value.
export const CODE = /^(p\.[A-Za-z0-9_-]{32}|[A-Za-z0-9_-]{24}\.[0-9]{1,12}\.[0-9a-f]{32})$/;
export type CheckDeps = {
  rateOk: () => Promise<boolean>;
  check: (code: string) => Promise<{ valid: boolean; name?: string; label?: string; photo?: { type: string; data?: string; bucket?: string; path?: string } | null }>;
  signPhoto: (bucket: string, path: string) => Promise<string | null>;
  now?: () => Date;
};
// rule-policy: security digital-id 2026-12-23 owner (DIGITAL-ID): the public ID check shows only valid / not valid, name, type and photo; no configurable value.
export type CheckAnswer = { status: "valid"; name: string; label: string; photo: string | null; checkedAt: string } | { status: "invalid" | "busy"; checkedAt: string };
const LABELS = new Set(["Current student", "Staff", "Trainer"]);

export async function checkCode(raw: unknown, deps: CheckDeps): Promise<CheckAnswer> {
  const checkedAt = (deps.now?.() ?? new Date()).toISOString();
  // rule-policy: security digital-id 2026-12-23 owner (DIGITAL-ID): the public ID check shows only valid / not valid, name, type and photo; no configurable value.
  if (!(await deps.rateOk())) return { status: "busy", checkedAt };
  const code = typeof raw === "string" ? raw.trim() : "";
  // rule-policy: security digital-id 2026-12-23 owner (DIGITAL-ID): the public ID check shows only valid / not valid, name, type and photo; no configurable value.
  if (!CODE.test(code)) return { status: "invalid", checkedAt };
  const r = await deps.check(code);
  // rule-policy: security digital-id 2026-12-23 owner (DIGITAL-ID): the public ID check shows only valid / not valid, name, type and photo; no configurable value.
  if (!r?.valid || !r.name || !r.label || !LABELS.has(r.label)) return { status: "invalid", checkedAt };
  let photo: string | null = null;
  if (r.photo?.type === "data" && typeof r.photo.data === "string" && /^data:image\/(jpeg|png);base64,/.test(r.photo.data)) photo = r.photo.data;
  // rule-policy: security digital-id 2026-12-23 owner (DIGITAL-ID): a staff photo is sent as a link that works for 60 seconds; no configurable value.
  else if (r.photo?.type === "storage" && r.photo.bucket === "id-photos" && r.photo.path) photo = await deps.signPhoto(r.photo.bucket, r.photo.path);
  return { status: "valid", name: r.name, label: r.label, photo, checkedAt };
}
