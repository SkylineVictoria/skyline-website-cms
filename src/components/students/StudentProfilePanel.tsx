import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { supabase } from "@/pages/admin/lib/supabase";
import SectionCard from "@/components/shared/application-form/SectionCard";

type Details = Record<string, unknown>;
interface Loaded { details: Details; columns: Record<string, unknown>; profile: Record<string, unknown> | null; photo: string; missing: string[] | null }

/** The student's answers grouped as people read them (STUDENT-PROFILE, owner 2026-11-29: "show all student related info"). */
const GROUPS: { title: string; icon: string; fields: [string, string][] }[] = [
  { title: "Personal", icon: "ri-user-3-line", fields: [["title", "Title"], ["first_name", "First name"], ["middle_name", "Middle name"], ["last_name", "Last name"], ["preferred_name", "Preferred name"],
    ["gender", "Gender"], ["dob", "Date of birth"], ["birth_city", "City of birth"], ["birth_country", "Country of birth"], ["nationality", "Nationality"], ["citizenship", "Citizenship"]] },
  { title: "Contact", icon: "ri-contacts-line", fields: [["email", "Email"], ["alternative_email", "Alternative email"], ["mobile", "Mobile"], ["phone", "Phone"]] },
  { title: "Address in Australia", icon: "ri-home-4-line", fields: [["address_type", "Address type"], ["au_building", "Building"], ["au_unit", "Unit"], ["au_street", "Street"], ["au_suburb", "Suburb"], ["au_state", "State"], ["au_zip", "Postcode"]] },
  { title: "Visa and identity", icon: "ri-passport-line", fields: [["holds_visa", "Holds a visa"], ["visa_type", "Visa"], ["visa_subclass", "Visa subclass"], ["visa_expiry", "Visa expiry"], ["passport_number", "Passport number"], ["passport_expiry", "Passport expiry"], ["usi_number", "USI"]] },
  { title: "Emergency contact", icon: "ri-first-aid-kit-line", fields: [["ec_name", "Name"], ["ec_relationship", "Relationship"], ["ec_phone", "Phone"], ["ec_email", "Email"]] },
  { title: "Language and study background", icon: "ri-book-open-line", fields: [["language_home", "Language at home"], ["language_other", "Other language"], ["english_proficiency_code", "English proficiency"],
    ["school_level", "Highest school level"], ["year_completed", "Year completed"], ["secondary_enrolled", "Still at secondary school"], ["prior_ed", "Prior education"], ["prior_education", "Prior qualifications"]] },
  { title: "Work, disability and study reason", icon: "ri-briefcase-line", fields: [["employment", "Employment"], ["disability", "Disability"], ["disability_types", "Disability types"], ["study_reason", "Main study reason"], ["atsi", "Aboriginal or Torres Strait Islander"]] },
];
/** aXcelerate fields that have no Skyline answer of their own (shown when the student came from aXcelerate). */
const AXCELERATE: [string, string][] = [["SADDRESS1", "Overseas address"], ["SCITY", "Overseas city"], ["SSTATE", "Overseas state"], ["SPOSTCODE", "Overseas postcode"], ["SCOUNTRY", "Overseas country"],
  ["FKRESIDENCYSTATUSNAME", "Residency (aXcelerate)"], ["USI_VERIFIED", "USI verified"], ["SOURCE", "Lead source"], ["DIVISION", "Division"], ["POSITION", "Position"], ["ORGANISATION", "Organisation"],
  ["CONTACTENTRYDATE", "Added in aXcelerate"], ["LASTUPDATED", "Last updated in aXcelerate"], ["CONTACTID", "aXcelerate contact ID"]];
const HIDDEN = new Set(["confirm_email"]);
/** AVETMISS proficiency in spoken English. */
const ENGLISH: Record<string, string> = { "1": "Very well", "2": "Well", "3": "Not well", "4": "Not at all", "@": "Not stated (ask the student)" };
const LABELLED = new Set(GROUPS.flatMap((g) => g.fields.map(([k]) => k)));

const words = (k: string) => k.replace(/_/g, " ").replace(/([a-z])([A-Z])/g, "$1 $2").toLowerCase().replace(/^\w/, (c) => c.toUpperCase());
function show(v: unknown): string {
  if (v === null || v === undefined || v === "") return "";
  if (Array.isArray(v)) return v.map((x) => (x && typeof x === "object" ? [((x as Details).code), (x as Details).name, (x as Details).recognition ? `(${String((x as Details).recognition)})` : ""].filter(Boolean).join(" ") : String(x))).join("; ");
  if (typeof v === "object") return JSON.stringify(v);
  if (typeof v === "boolean") return v ? "Yes" : "No";
  const s = String(v);
  if (/^@+$/.test(s.trim())) return "Not stated (ask the student)";
  return /^\d{4}-\d{2}-\d{2}/.test(s) ? new Date(`${s.slice(0, 10)}T00:00:00`).toLocaleDateString("en-AU", { dateStyle: "medium" }) : s;
}

/**
 * Student › Overview › Student profile (STUDENT-PROFILE): every answer Skyline holds for the student, grouped (personal, contact, address,
 * visa, emergency contact, background, work), the photo from aXcelerate when there is one, the aXcelerate fields that have no Skyline
 * answer of their own, and any other answer under "Other details", so nothing stored is hidden.
 */
  // rule-policy: technical student-profile-portal 2026-11-29 owner (STUDENT-PROFILE-PORTAL): a student reads only their own record; fixed, no configurable value.
export default function StudentProfilePanel({ studentId, mode = "staff" }: { studentId?: string; mode?: "staff" | "student" }) {
  const self = mode === "student";
  const [data, setData] = useState<Loaded | null>(null);
  const [error, setError] = useState("");
  const [open, setOpen] = useState<Set<string>>(() => new Set());
  useEffect(() => {
    let live = true;
    void (async () => {
      // STUDENT-PROFILE-PORTAL: a student reads only their own record (student_my_profile: their id, photo and own aXcelerate details).
      let id = studentId ?? "";
      let mine: { profile?: Record<string, unknown>; photo_path?: string | null } | null = null;
      if (self) {
        const r = await supabase.rpc("student_my_profile");
        if (r.error) { if (live) setError(r.error.message); return; }
        const v = (r.data ?? null) as { student_id?: string; profile?: Record<string, unknown>; photo_path?: string | null } | null;
        if (!v?.student_id) { if (live) setError("Your student record is not linked to this account yet. Please contact SLIT."); return; }
        id = v.student_id; mine = v;
      }
      const [s, p, m] = await Promise.all([
        supabase.from("enrollment_students").select("details,student_number,residency_status,passport_number,nationality,full_name").eq("id", id).maybeSingle(),
  // rule-policy: technical student-profile-portal 2026-11-29 owner (STUDENT-PROFILE-PORTAL): a student reads only their own record; fixed, no configurable value.
        self ? Promise.resolve({ data: mine, error: null }) : supabase.from("student_external_profiles").select("profile,photo_path").eq("student_id", id).maybeSingle(),
        // AVETMISS: the same check that blocks an application (missing or invalid answers), so the card can warn.
        supabase.rpc("avetmiss_student_missing", { p_student: id }),
      ]);
      if (s.error) { if (live) setError(s.error.message); return; }
      const row = (s.data ?? {}) as Record<string, unknown>;
      const prof = (p.data ?? null) as { profile?: Record<string, unknown>; photo_path?: string | null } | null;
      let photo = "";
      if (prof?.photo_path) {
        const { data: signed } = await supabase.storage.from("axcelerate-documents").createSignedUrl(prof.photo_path, 600);
        photo = signed?.signedUrl ?? "";
      }
      const details = { ...((row.details ?? {}) as Details) };
      if (!show(details.passport_number) && row.passport_number) details.passport_number = row.passport_number;
      if (!show(details.nationality) && row.nationality) details.nationality = row.nationality;
      if (live) setData({ details, columns: row, profile: prof?.profile ?? null, photo, missing: m.error ? null : ((m.data ?? []) as string[]) });
    })();
    return () => { live = false; };
  }, [studentId, self]);

  if (error) return <p role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">{error}</p>;
  if (!data) return <p className="text-sm text-foreground-500">{self ? "Loading your profile…" : "Loading the student profile…"}</p>;
  const d = data.details;
  const other = Object.keys(d).filter((k) => !LABELLED.has(k) && !HIDDEN.has(k) && show(d[k]) !== "").sort();
  const ax = data.profile ? AXCELERATE.filter(([k]) => show(data.profile![k]) !== "") : [];
  const name = String(data.columns.full_name ?? "");
  const value = (k: string) => (k === "english_proficiency_code" ? ENGLISH[String(d[k])] ?? show(d[k]) : show(d[k]));
  // The AVETMISS check's problems, each on the section it belongs to (the same pattern as the wizard's Review).
  const problems = data.missing ?? [];
  const sectionOf = (m: string) => {
    const s = m.toLowerCase();
    if (/usi|passport|visa/.test(s)) return "Visa and identity";
    if (/postcode|suburb|state|address|street/.test(s)) return "Address in Australia";
    if (/language|english|school|prior|year/.test(s)) return "Language and study background";
    if (/aboriginal|torres|employment|disability|reason/.test(s)) return "Work, disability and study reason";
    return "Personal";
  };
  // Staff go to the AVETMISS section of the student page; a student is shown the first card that needs an answer.
  const goFix = () => {
    const first = self ? cards.find((c) => c.issues.length) : null;
    if (first) setOpen((prev) => new Set(prev).add(first.key));
    document.getElementById(first ? `profile-${first.key}` : "student-avetmiss")?.scrollIntoView({ behavior: "smooth", block: "start" });
  };
  type Card = { key: string; title: string; issues: string[]; rows: { key: string; label: string; value: string }[] };
  const cards: Card[] = GROUPS.map((g) => ({
    key: g.title.toLowerCase().replace(/[^a-z]+/g, "-"), title: g.title,
    issues: problems.filter((m) => sectionOf(m) === g.title).map((m) => `AVETMISS: ${m}`),
    rows: g.fields.filter(([k]) => show(d[k]) !== "").map(([k, label]) => ({ key: k, label, value: value(k) })),
  }));
  if (ax.length) cards.push({ key: "axcelerate", title: "From aXcelerate", issues: [], rows: ax.map(([k, label]) => ({ key: k, label, value: show(data.profile![k]) })) });
  if (other.length) cards.push({ key: "other", title: "Other details", issues: [], rows: other.map((k) => ({ key: k, label: words(k), value: show(d[k]) })) });
  const notStated = Object.keys(d).filter((k) => /^@+$/.test(String(d[k] ?? "").trim()));
  return <div className="space-y-3" data-testid="student-profile">
    <div className="flex flex-wrap items-center gap-4 rounded-xl border border-background-200 bg-background-50 p-4">
      {data.photo ? <img src={data.photo} alt={`Photo of ${name}`} className="h-20 w-20 rounded-xl border border-background-300 object-cover shadow-sm" data-testid="student-profile-photo" />
        : <div className="flex h-20 w-20 items-center justify-center rounded-xl border border-dashed border-background-300 text-3xl text-foreground-400" aria-label="No photo"><i className="ri-user-3-line" aria-hidden="true" /></div>}
      <div className="min-w-0 flex-1">
        <p className="font-heading text-base font-semibold text-foreground-950">{name || "Student"}</p>
        <p className="text-sm text-foreground-600">{[data.columns.student_number, show(d.email), show(d.mobile)].filter(Boolean).join(" · ")}</p>
  // rule-policy: technical student-profile 2026-11-29 owner (STUDENT-PROFILE): shows the AVETMISS check's result; fixed, no configurable value.
        <p className="text-xs text-foreground-500">{[data.columns.residency_status ? `${String(data.columns.residency_status).replace(/^./, (c) => c.toUpperCase())} student` : "", data.photo ? "" : "No photo yet",
          notStated.length ? `${notStated.length} answer${notStated.length === 1 ? "" : "s"} not stated${self ? "" : " (ask the student)"}` : ""].filter(Boolean).join(" · ")}</p>
      </div>
      {data.missing === null ? null : problems.length
        ? <button type="button" onClick={goFix} className="inline-flex items-center gap-1.5 rounded-md border border-amber-300 bg-amber-50 px-2.5 py-1 text-xs font-semibold text-amber-900 hover:bg-amber-100" data-testid="avetmiss-warning">
          <i className="ri-error-warning-line text-base leading-none text-amber-600" aria-hidden="true" />AVETMISS: {problems.length} to fix</button>
        : <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-700" data-testid="avetmiss-ok"><i className="ri-check-line text-base leading-none" aria-hidden="true" />AVETMISS complete</span>}
    </div>
    {/* The same section cards as the application form (a second application shows them closed: ✓ / ⚠, title, summary, Edit). */}
    {cards.map((c) => <SectionCard key={c.key} id={`profile-${c.key}`} sectionKey={`profile-${c.key}`} title={c.title} shown expanded={open.has(c.key)}
      complete={!c.issues.length} summary={c.issues.length ? c.issues.join(" · ") : c.rows.map((r) => r.value).slice(0, 2).join(" · ")}
      onToggle={(o) => setOpen((prev) => { const next = new Set(prev); if (o) next.add(c.key); else next.delete(c.key); return next; })}>
      {c.issues.length ? <div className="mb-3 rounded-lg border border-amber-200 bg-amber-50/60 p-3 text-sm text-amber-900">
        {c.issues.map((i) => <p key={i} className="flex items-center gap-1.5"><i className="ri-error-warning-line" aria-hidden="true" />{i}</p>)}
        {self ? <p className="mt-1 text-xs">Please send this to SLIT in <Link to="/agency/messages" className="font-semibold text-amber-950 underline">Messages</Link> so your record can be updated.</p>
          : <button type="button" onClick={goFix} className="mt-1 text-xs font-semibold text-amber-950 underline">Fix it in the AVETMISS section</button>}
      </div> : null}
  // rule-policy: technical student-profile 2026-11-29 owner (STUDENT-PROFILE): shows the AVETMISS check's result; fixed, no configurable value.
      {c.rows.length ? <dl className="grid grid-cols-1 gap-x-6 gap-y-1 sm:grid-cols-2">{c.rows.map((r) => <div key={r.key} className="grid min-w-0 grid-cols-[minmax(0,2fr)_minmax(0,3fr)] gap-x-3 text-label leading-5">
        <dt className="truncate text-foreground-500" title={r.label}>{r.label}</dt><dd className="break-words text-foreground-900">{self ? r.value.replace(" (ask the student)", "") : r.value}</dd></div>)}</dl>
        : <p className="text-sm text-foreground-500">Not recorded</p>}
    </SectionCard>)}
  </div>;
}
