import { useEffect, useState } from "react";
import { supabase } from "@/pages/admin/lib/supabase";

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
export default function StudentProfilePanel({ studentId }: { studentId: string }) {
  const [data, setData] = useState<Loaded | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    let live = true;
    void (async () => {
      const [s, p, m] = await Promise.all([
        supabase.from("enrollment_students").select("details,student_number,residency_status,passport_number,nationality,full_name").eq("id", studentId).maybeSingle(),
        supabase.from("student_external_profiles").select("profile,photo_path").eq("student_id", studentId).maybeSingle(),
        // AVETMISS: the same check that blocks an application (missing or invalid answers), so the card can warn.
        supabase.rpc("avetmiss_student_missing", { p_student: studentId }),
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
  }, [studentId]);

  if (error) return <p role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">{error}</p>;
  if (!data) return <p className="text-sm text-foreground-500">Loading the student profile…</p>;
  const d = data.details;
  const other = Object.keys(d).filter((k) => !LABELLED.has(k) && !HIDDEN.has(k) && show(d[k]) !== "").sort();
  const ax = data.profile ? AXCELERATE.filter(([k]) => show(data.profile![k]) !== "") : [];
  const name = String(data.columns.full_name ?? "");
  // Answers stored as AVETMISS "not stated" are reportable but should be asked again.
  const labels = Object.fromEntries(GROUPS.flatMap((g) => g.fields));
  const notStated = Object.keys(d).filter((k) => /^@+$/.test(String(d[k] ?? "").trim())).map((k) => labels[k] ?? words(k));
  const problems = data.missing ?? [];
  return <section className="rounded-xl border border-background-200 bg-background-50" data-testid="student-profile">
    <div className="flex flex-wrap items-center gap-4 border-b border-background-200 px-5 py-4">
      {data.photo ? <img src={data.photo} alt={`Photo of ${name}`} className="h-24 w-24 rounded-xl border border-background-300 object-cover shadow-sm" data-testid="student-profile-photo" />
        : <div className="flex h-24 w-24 items-center justify-center rounded-xl border border-dashed border-background-300 text-3xl text-foreground-400" aria-label="No photo"><i className="ri-user-3-line" aria-hidden="true" /></div>}
      <div className="min-w-0">
        <h2 className="font-heading text-lg font-bold text-foreground-950">{name || "Student"}</h2>
        <p className="text-sm text-foreground-600">{[data.columns.student_number, show(d.email), show(d.mobile)].filter(Boolean).join(" · ")}</p>
        {data.missing === null ? null : problems.length
          ? <span className="mt-1 inline-flex items-center gap-1 rounded-full border border-amber-300 bg-amber-50 px-2.5 py-0.5 text-xs font-semibold text-amber-900" data-testid="avetmiss-warning">
            <i className="ri-error-warning-fill text-amber-600" aria-hidden="true" />AVETMISS: {problems.length} to fix</span>
          : <span className="mt-1 inline-flex items-center gap-1 rounded-full border border-green-300 bg-green-50 px-2.5 py-0.5 text-xs font-semibold text-green-800" data-testid="avetmiss-ok">
            <i className="ri-checkbox-circle-fill text-green-600" aria-hidden="true" />AVETMISS complete{notStated.length ? ` · ${notStated.length} not stated` : ""}</span>}
  // rule-policy: technical student-profile 2026-11-29 owner (STUDENT-PROFILE): shows the AVETMISS check's result; fixed, no configurable value.
        <p className="text-xs text-foreground-500">{data.columns.residency_status ? `${String(data.columns.residency_status).replace(/^./, (c) => c.toUpperCase())} student` : ""}{data.photo ? "" : (data.columns.residency_status ? " · " : "") + "No photo yet"}</p>
      </div>
    </div>
  // rule-policy: technical student-profile 2026-11-29 owner (STUDENT-PROFILE): shows the AVETMISS check's result; fixed, no configurable value.
    {problems.length || notStated.length ? <div role={problems.length ? "alert" : "status"} className={"mx-5 mt-4 rounded-lg border px-4 py-3 text-sm " + (problems.length ? "border-amber-300 bg-amber-50 text-amber-950" : "border-background-300 bg-background-100 text-foreground-800")}>
      {problems.length ? <p className="flex items-start gap-2 font-semibold"><i className="ri-error-warning-fill mt-0.5 text-amber-600" aria-hidden="true" />
        AVETMISS is not complete: {problems.join(", ")}. Fix it in the AVETMISS section below; the student cannot be reported to NCVER until it is.</p> : null}
      {notStated.length ? <p className={problems.length ? "mt-1 text-amber-900" : ""}>Not stated (reportable, but ask the student): {notStated.join(", ")}.</p> : null}
    </div> : null}
    <div className="grid gap-x-8 gap-y-6 p-5 md:grid-cols-2 xl:grid-cols-3">
      {GROUPS.map((g) => {
        const rows = g.fields.filter(([k]) => show(d[k]) !== "");
        const value = (k: string) => (k === "english_proficiency_code" ? ENGLISH[String(d[k])] ?? show(d[k]) : show(d[k]));
        return <div key={g.title} className="min-w-0">
          <h3 className="mb-2 flex items-center gap-2 font-heading text-sm font-semibold text-foreground-900"><i className={g.icon + " text-primary-600"} aria-hidden="true" />{g.title}</h3>
          {rows.length ? <dl className="space-y-2 text-sm">{rows.map(([k, label]) => <div key={k}><dt className="text-xs text-foreground-500">{label}</dt><dd className="break-words text-foreground-950">{value(k)}</dd></div>)}</dl>
            : <p className="text-sm text-foreground-500">Not recorded</p>}
        </div>;
      })}
      {ax.length ? <div className="min-w-0">
        <h3 className="mb-2 flex items-center gap-2 font-heading text-sm font-semibold text-foreground-900"><i className="ri-database-2-line text-primary-600" aria-hidden="true" />From aXcelerate</h3>
        <dl className="space-y-2 text-sm">{ax.map(([k, label]) => <div key={k}><dt className="text-xs text-foreground-500">{label}</dt><dd className="break-words text-foreground-950">{show(data.profile![k])}</dd></div>)}</dl>
        <p className="mt-2 text-xs text-foreground-500">Every aXcelerate field is on the aXcelerate record tab.</p>
      </div> : null}
      {other.length ? <div className="min-w-0">
        <h3 className="mb-2 flex items-center gap-2 font-heading text-sm font-semibold text-foreground-900"><i className="ri-more-line text-primary-600" aria-hidden="true" />Other details</h3>
        <dl className="space-y-2 text-sm">{other.map((k) => <div key={k}><dt className="text-xs text-foreground-500">{words(k)}</dt><dd className="break-words text-foreground-950">{show(d[k])}</dd></div>)}</dl>
      </div> : null}
    </div>
  </section>;
}
