import { rtoZone } from "@/lib/brandText";
import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { supabase } from "@/pages/admin/lib/supabase";
import { BrandLoader } from "@/components/ui/LoadingState";
import { invokeTga, saveRegisterSnapshot } from "@/pages/admin/lib/tga";
import { loadCricos, lookupCricosByQualification, saveCricos, siteProviderCode } from "@/pages/admin/lib/cricos";
import UnitTgaList from "./UnitTgaList";
import type { RtoUnit } from "@/pages/admin/lib/rto";

// rule-policy: technical course-wizard-extras 2026-12-08 owner (COURSE-WIZARD-EXTRAS): the course setup is four steps; no configurable value.
const SETUP_STEPS_NOTE = "Step 1 of 4 · Course. Next: 2 Units, 3 Hours, 4 Fees, trainers and locations, then finish. The CoE and VoE master calendars and classes are set afterwards from the course.";

interface Qualification {
  code: string;
  name: string;
  status: string;
}

interface Unit {
  code: string;
  name: string;
  groups: string[];
  nominalHours: number | null;
  hoursSource: string | null;
  hasPrerequisites: boolean | null;
  usageRecommendation: string;
}

interface Government {
  anzscoCode: string; anzscoTitle: string; fieldOfEducationCode: string; fieldOfEducation: string; qualificationLevel: string;
  developer: string; developerUrl: string; usageRecommendation: string;
  supersedesCode: string; supersedesTitle: string; supersedesEquivalent: boolean | null;
  occupations: string[]; industrySectors: string[]; foundationSkills: string;
  documents: { name: string; url: string; type: string }[]; companionUrl: string;
}

interface Cricos {
  registered: boolean; providerCode: string; courseCode?: string; courseName?: string; durationWeeks?: number | null;
  tuitionFee?: number | null; nonTuitionFee?: number | null; totalCost?: number | null; courseLevel?: string;
  fieldOfEducation?: string; workComponent?: string; language?: string; dualQualification?: boolean; expired?: boolean;
  locations?: { name: string; city: string; state: string }[];
}

interface Specialisation { code: string; title: string; core: number; elective: number }

interface Review extends Qualification {
  aqf: string;
  description: string;
  entryRequirements: string;
  packagingRules: string;
  packageCode: string;
  packageName: string;
  releaseNumber: string;
  releaseDate: string;
  core: Unit[];
  electives: Unit[];
  groups: Record<string, string>;
  minimumGroup: { group: string; count: number } | null;
  requiredElectives: number | null;
  canValidate: boolean;
  requiresElectiveAttestation: boolean;
  government: Government;
  specialisations: Specialisation[];
  cricos: Cricos | null;
  sources: { name: string; ok: boolean; detail: string }[];
  revision: string;
}

const prereq = (unit: Unit) => unit.hasPrerequisites ? " · Has prerequisites" : "";

const actionClass = "rounded-lg bg-primary-600 px-4 py-2.5 text-sm font-semibold text-white disabled:opacity-50";
const secondaryClass = "rounded-lg border border-background-300 px-4 py-2.5 text-sm font-semibold disabled:opacity-50";

async function request<T>(body: Record<string, unknown>): Promise<T> {
  const { data, error } = await invokeTga<T>(body);
  if (error) {
    const detail = error.context instanceof Response
      ? await error.context.json().catch(() => null) : null;
    throw new Error(typeof detail?.error === "string" ? detail.error : "Could not contact the Training.gov.au import service.");
  }
  return data as T;
}

/** Fills what an older import service (or an older stored copy) leaves out, so empty fields are shown rather than failing. */
function normalise(data: Review): Review {
  return {
    ...data, core: data.core ?? [], electives: data.electives ?? [], groups: data.groups ?? {},
    specialisations: data.specialisations ?? [], sources: data.sources ?? [], cricos: data.cricos ?? null,
    government: {
      anzscoCode: "", anzscoTitle: "", fieldOfEducationCode: "", fieldOfEducation: "", qualificationLevel: "", developer: "",
      developerUrl: "", usageRecommendation: "", supersedesCode: "", supersedesTitle: "", supersedesEquivalent: null,
      occupations: [], industrySectors: [], foundationSkills: "", documents: [], companionUrl: "", ...data.government,
    },
  };
}
/** A qualification as Training.gov.au has it now (action details: read only). */
async function loadReview(code: string): Promise<Review> {
  return normalise(await request<Review>({ action: "details", code }));
}
const savedOn = (at: string) => new Date(at).toLocaleDateString("en-AU", { day: "numeric", month: "short", year: "numeric", timeZone: rtoZone() });

/**
 * Course Overview (owner, 2026-11-30: "display all data, so we don't ask the user to click"; COURSE-REGISTER-ONCE, owner 2026-12-04:
 * "grab the data once; we can't call training.gov all the time"): Training.gov.au's answer for the qualification is stored on the course
 * (cms_courses.tga_snapshot) at onboarding, or the first time a course added before then is opened, and shown from the database after that.
 * Training.gov.au is called again only by "Refresh from Training.gov.au"; if it does not answer, the stored copy stays on screen.
 */
export function TrainingGovOverview({ courseId, courseCode, units }: { courseId: string; courseCode: string; units: RtoUnit[] }) {
  const code = courseCode.trim().toUpperCase();
  const [state, setState] = useState<{ code: string; review?: Review; savedAt?: string | null; error?: string } | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [refresh, setRefresh] = useState<{ busy: boolean; note: string }>({ busy: false, note: "" });
  useEffect(() => {
    let live = true;
    if (!/^[A-Z]{3}\d{5}$/.test(code)) { setState({ code, error: "This course code is not a Training.gov.au qualification code." }); return; }
    setState(null);
    void (async () => {
      const { data } = await supabase.from("cms_courses").select("tga_snapshot, tga_snapshot_at").eq("id", courseId).maybeSingle<{ tga_snapshot: Review | null; tga_snapshot_at: string | null }>();
      if (data?.tga_snapshot && String(data.tga_snapshot.code ?? "").toUpperCase() === code) {
        if (live) setState({ code, review: normalise(data.tga_snapshot), savedAt: data.tga_snapshot_at });
        return;
      }
      try {
        const review = await loadReview(code);
        const savedAt = await saveRegisterSnapshot(courseId, "tga", review);
        if (live) setState({ code, review, savedAt });
      } catch (cause) {
        if (live) setState({ code, error: cause instanceof Error ? cause.message : "Training.gov.au could not be read." });
      }
    })();
    return () => { live = false; };
  }, [code, courseId, attempt]);
  // CRICOS-AFTER-TGA (owner 2026-12-15: "after this we need to call CRICOS also and grab data from it"): after Training.gov.au, the
  // CRICOS register answer (provider code + qualification code) is used: a course with no CRICOS details gets the register's full entry
  // saved (cricos-lookup + rto_course_cricos_save, as Sync CRICOS courses does); one that has them is left for the CRICOS section's review.
  // rule-policy: technical cricos-after-tga 2026-12-15 owner (CRICOS-AFTER-TGA): fills empty CRICOS details only; no configurable value.
  // CRICOS-SITE (owner 2026-12-15: "its wrong"): read from the CRICOS register itself (cricos.education.gov.au) by provider + qualification
  // code, not from the data.gov.au copy (down for maintenance on 15-16 Dec).
  const cricosStep = async (review: Review): Promise<string> => {
    try {
      const record = await loadCricos(courseId);
      if (record.fields.cricos_course_code) return `CRICOS ${record.fields.cricos_course_code}: already on the course (Edit › CRICOS register to compare).`;
      const lookup = await lookupCricosByQualification(await siteProviderCode(), code, review.name);
      const cricosCode = String(lookup.fields.cricos_course_code ?? "");
      if (!cricosCode) return "No CRICOS course code on the register for this qualification.";
      await saveCricos(courseId, { fields: lookup.fields, locations: lookup.locations, snapshot: lookup.snapshot, fetchedAt: lookup.fetched_at, edited: [] });
      return `CRICOS ${cricosCode} details saved from the CRICOS register.`;
    } catch (cause) { return cause instanceof Error ? `CRICOS: ${cause.message}` : "CRICOS details could not be saved."; }
  };
  const refreshNow = async () => {
    setRefresh({ busy: true, note: "" });
    try {
      const review = await loadReview(code);
      const savedAt = await saveRegisterSnapshot(courseId, "tga", review);
      setState({ code, review, savedAt });
      setRefresh({ busy: true, note: "Updated from Training.gov.au. Checking CRICOS…" });
      const cricos = await cricosStep(review);
      setRefresh({ busy: false, note: ["Updated from Training.gov.au.", cricos].filter(Boolean).join(" ") });
    } catch {
      setRefresh({ busy: false, note: "Training.gov.au did not answer; the saved copy is shown." });
    }
  };

  const card = "rounded-xl border border-background-200 bg-background-50";
  const heading = (icon: string, text: string, extra?: ReactNode) => <h3 className="flex items-center gap-2 border-b border-background-200 px-4 py-3 font-heading text-sm font-semibold text-foreground-900">
    <i className={icon + " text-primary-600"} aria-hidden="true" />{text}{extra}</h3>;
  if (!state || state.code !== code) return <div role="status" className="flex flex-col items-center gap-3 rounded-xl border border-background-200 bg-background-50 px-4 py-12 text-center">
    <BrandLoader label={`Loading ${code} from Training.gov.au`} tips={["Reading the qualification…", "Fetching its units…", "Adding up the nominal hours…", "Checking the prerequisites…", "Almost there…"]} /></div>;
  if (!state.review) return <div className="flex flex-col items-center gap-3 rounded-xl border border-background-200 bg-background-50 px-4 py-12 text-center">
    <span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-primary-50 text-2xl text-primary-600"><i className="ri-government-line" aria-hidden="true" /></span>
    <span className="text-sm text-foreground-700">Training.gov.au did not answer in time.</span>
    <button type="button" onClick={() => { setState(null); setAttempt(n => n + 1); }}
      className="inline-flex items-center gap-1.5 rounded-lg bg-primary-600 px-3.5 py-2 text-sm font-semibold text-white hover:bg-primary-700"><i className="ri-refresh-line" aria-hidden="true" />Sync again</button>
  </div>;

  const r = state.review, g = r.government;
  const facts: [string, ReactNode][] = ([
    ["Qualification", `${r.code} ${r.name}`],
    ["AQF level", r.aqf], ["Qualification level", g.qualificationLevel],
    ["National status", r.status], ["Usage recommendation", g.usageRecommendation],
    ["Release", [r.releaseNumber && `Release ${r.releaseNumber}`, r.releaseDate].filter(Boolean).join(" · ")],
    ["Training package", [r.packageCode, r.packageName].filter(Boolean).join(" · ")],
    ["Training package developer", g.developer ? g.developerUrl ? <a className="text-primary-700 underline" href={g.developerUrl} target="_blank" rel="noreferrer">{g.developer}</a> : g.developer : ""],
    ["ANZSCO occupation", [g.anzscoCode, g.anzscoTitle].filter(Boolean).join(" · ")],
    ["Field of education (ASCED)", [g.fieldOfEducationCode, g.fieldOfEducation].filter(Boolean).join(" · ")],
    ["Units required", r.core.length || r.requiredElectives !== null ? `${r.core.length} core + ${r.requiredElectives ?? "?"} electives (from ${r.electives.length} offered)` : ""],
    ["Supersedes", g.supersedesCode ? `${g.supersedesCode} ${g.supersedesTitle}${g.supersedesEquivalent === null ? "" : g.supersedesEquivalent ? " (equivalent)" : " (not equivalent)"}` : ""],
    ["Occupations", g.occupations.join(", ")], ["Industry sectors", g.industrySectors.join(", ")],
    ["Specialisations", r.specialisations.map(item => `${item.title} (${item.core} core + ${item.elective} electives)`).join("; ")],
    ["Documents", g.documents.length || g.companionUrl ? <>{g.documents.map((doc, index) => <span key={doc.url}>{index > 0 && " · "}
      <a className="text-primary-700 underline" href={doc.url} target="_blank" rel="noreferrer">{doc.name}</a></span>)}
      {g.companionUrl && <>{g.documents.length ? " · " : ""}<a className="text-primary-700 underline" href={g.companionUrl} target="_blank" rel="noreferrer">Companion volume</a></>}</> : ""],
  ] as [string, ReactNode][]).filter(([, value]) => value !== "" && value !== null && value !== undefined);
  const text = (title: string, icon: string, value: string) => value.trim() ? <section className={card}>{heading(icon, title)}
    <p className="whitespace-pre-line px-4 py-3 text-sm text-foreground-800">{value}</p></section> : null;
  return <div className="space-y-4">
    <section className={card}>
      {heading("ri-government-line", "Training.gov.au", <span className="ml-auto flex flex-wrap items-center justify-end gap-x-3 gap-y-1 text-xs font-normal">
        {state.savedAt ? <span className="text-foreground-500" data-testid="tga-saved-on">Saved {savedOn(state.savedAt)}</span> : null}
        <button type="button" disabled={refresh.busy} onClick={() => void refreshNow()} data-testid="tga-refresh"
          className="font-medium text-primary-700 underline disabled:opacity-50">{refresh.busy ? "Refreshing…" : "Refresh from Training.gov.au"}</button>
        <a href={`https://training.gov.au/training/details/${encodeURIComponent(r.code)}`} target="_blank" rel="noreferrer"
        className="font-medium text-primary-700 underline">View on Training.gov.au</a></span>)}
      {refresh.note ? <p role="status" className="border-b border-background-200 px-4 py-2 text-xs text-foreground-600">{refresh.note}</p> : null}
      <dl className="grid gap-x-8 gap-y-4 p-4 text-sm sm:grid-cols-2 lg:grid-cols-3">{facts.map(([label, value]) => <div key={label} className="min-w-0">
        <dt className="text-xs font-medium uppercase tracking-wide text-foreground-500">{label}</dt>
        <dd className="break-words font-medium text-foreground-950">{value}</dd></div>)}</dl>
    </section>
    {text("Description", "ri-file-text-line", r.description)}
    {text("Entry requirements", "ri-door-open-line", r.entryRequirements)}
    {text("Foundation skills", "ri-tools-line", g.foundationSkills)}
    {r.packagingRules.trim() ? <section className={card}>{heading("ri-list-check-2", "Packaging rules")}
      <p className="max-h-96 overflow-auto whitespace-pre-line px-4 py-3 text-sm text-foreground-800">{r.packagingRules}</p></section> : null}
    <section className={card + " p-4 text-sm"}><UnitTgaList units={units} /></section>
  </div>;
}

export default function TrainingGovCourseImport({ onClose, onSaved }: {
  onClose: () => void;
  /** addUnits: open the new course on its Units tab with the Add units picker. */
  /** next: "intake" when the units were chosen here (create the first intake), "units" to choose them in Add units first. */
  onSaved: (courseId: string, next: "units" | "intake") => void;
}) {
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<Qualification[] | null>(null);
  const [review, setReview] = useState<Review | null>(null);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");

  async function run(label: string, action: () => Promise<void>) {
    setError("");
    setBusy(label);
    try {
      await action();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Course import failed.");
    } finally {
      setBusy("");
    }
  }

  function search(event: FormEvent) {
    event.preventDefault();
    setResults(null);
    void run("Searching Training.gov.au…", async () => {
      setResults(await request<Qualification[]>({ action: "search", query }));
    });
  }

  function open(code: string) {
    void run("Loading qualification details…", async () => {
      setReview(await loadReview(code));
    });
  }

  /** The course with its core units (always required); Add units then opens to choose the electives under the packaging rules. */
  function saveOnly() {
    if (!review || busy) return;
    void run("Adding the course…", async () => {
      const result = await request<{ courseId: string }>({ action: "create_core", code: review.code });
      await saveRegisterSnapshot(result.courseId, "tga", review); // stored once at onboarding (COURSE-REGISTER-ONCE)
      onSaved(result.courseId, "units");
    });
  }

  return <section className="space-y-5 rounded-2xl border border-background-200 bg-background-50 p-4 shadow-sm sm:p-5"
    aria-labelledby="import-qualification-heading">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <h2 id="import-qualification-heading" className="font-heading text-xl font-bold">Import from Training.gov.au</h2>
      <button type="button" className={secondaryClass} onClick={onClose} disabled={Boolean(busy)}>Close</button>
    </div>
    {busy && <p role="status" className="text-sm text-foreground-600">{busy}</p>}
    {error && <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</p>}
    {!review ? <>
      <form onSubmit={search} className="flex flex-wrap items-end gap-2">
        <label className="min-w-0 flex-1 basis-56 text-sm font-medium">
          Qualification code or name
          <input value={query} autoFocus maxLength={120} disabled={Boolean(busy)}
            onChange={event => { setQuery(event.target.value); setResults(null); setError(""); }}
            placeholder="e.g. BSB50120 or Diploma of Business"
            className="mt-1 block w-full rounded-lg border border-background-300 bg-transparent p-2.5" />
        </label>
        <button type="submit" className={actionClass} disabled={Boolean(busy) || query.trim().length < 2}>Search</button>
      </form>
      {results && <div className="max-h-80 space-y-2 overflow-auto" aria-label="Search results">
        {results.length === 0 && <p className="text-sm text-foreground-600">No qualifications matched your search.</p>}
        {results.map(item => <button type="button" key={item.code} disabled={Boolean(busy)}
          onClick={() => open(item.code)} className="block w-full rounded-lg border border-background-200 p-3 text-left hover:border-primary-500 disabled:opacity-50">
          <strong>{item.code}</strong> {item.name}
          {item.status && <span className="ml-2 text-xs text-foreground-600">{item.status}</span>}
        </button>)}
      </div>}
    </> : <>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <h3 className="font-heading text-lg font-bold">{review.code} {review.name}</h3>
        <a href={`https://training.gov.au/training/details/${encodeURIComponent(review.code)}`} target="_blank" rel="noreferrer"
          className="text-sm text-primary-700 underline">View on Training.gov.au</a>
      </div>
      <dl className="grid gap-3 text-sm sm:grid-cols-2">
        {Object.entries({
          "AQF level": review.aqf, "Training package": [review.packageCode, review.packageName].filter(Boolean).join(" · "),
          "National status": review.status, "Release": [review.releaseNumber, review.releaseDate].filter(Boolean).join(" · "),
          "Description": review.description, "Entry requirements": review.entryRequirements,
        }).filter(([, value]) => value).map(([label, value]) =>
          <div key={label}><dt className="font-semibold">{label}</dt><dd className="whitespace-pre-line text-foreground-700">{value}</dd></div>)}
      </dl>
      <GovernmentData review={review} />
      <details className="rounded-lg border border-background-200 p-3">
        <summary className="cursor-pointer text-sm font-semibold">Official packaging rules</summary>
        <p className="mt-2 max-h-72 overflow-auto whitespace-pre-line text-sm">{review.packagingRules}</p>
      </details>
      {review.specialisations.length > 0 && <p className="text-sm text-foreground-600">Specialisations: {review.specialisations.map(item => `${item.title} (${item.core} core + ${item.elective} electives)`).join("; ")}.</p>}
      <div className="grid gap-4 lg:grid-cols-2">
        <div className="rounded-lg border border-background-200 p-3">
          <h4 className="mb-2 text-sm font-semibold">Core units ({review.core.length})</h4>
          <ul className="space-y-2 text-sm">
            {review.core.map(unit => <li key={unit.code}><strong>{unit.code}</strong> {unit.name} <span className="text-foreground-600">· {unit.nominalHours === null ? "Hours unavailable" : `${unit.nominalHours} nominal hrs (NCVER)`}{prereq(unit)}</span></li>)}
          </ul>
        </div>
        <div className="min-w-0 rounded-lg border border-background-200 p-3">
          <h4 className="mb-2 text-sm font-semibold">Electives offered ({review.electives.length}{review.requiredElectives !== null ? `, ${review.requiredElectives} to choose` : ""})</h4>
          <p className="mb-2 text-xs text-foreground-600">You choose them in the next step, where the packaging rules and prerequisites are checked.</p>
          <ul className="max-h-80 space-y-1 overflow-auto text-sm">
            {review.electives.map(unit => <li key={unit.code}><strong>{unit.code}</strong> {unit.name} <span className="text-foreground-600">· {unit.nominalHours === null ? "Hours unavailable" : `${unit.nominalHours} nominal hrs (NCVER)`}{prereq(unit)}</span>
              {unit.groups.length > 0 && <span className="block text-xs text-foreground-600">{unit.groups.map(group => `${group} · ${review.groups[group]}`).join(" / ")}</span>}</li>)}
          </ul>
        </div>
      </div>
      <div className="flex flex-wrap items-center justify-end gap-2">
        <span className="mr-auto text-sm text-foreground-600">{SETUP_STEPS_NOTE}</span>
        <button type="button" className={secondaryClass} disabled={Boolean(busy)} onClick={() => { setReview(null); setError(""); }}>Back to results</button>
        <button type="button" className={actionClass} disabled={Boolean(busy)} onClick={saveOnly}
          title="Adds the course with its core units, then opens Add units to choose the electives">Next: choose units</button>
      </div>
    </>}
  </section>;
}


function Field({ label, children }: { label: string; children: ReactNode }) {
  return <div className="min-w-0"><dt className="font-semibold">{label}</dt><dd className="break-words text-foreground-700">{children}</dd></div>;
}

/** Everything the public registers returned, shown before saving so it can be checked. */
function GovernmentData({ review }: { review: Review }) {
  const g = review.government;
  const failed = review.sources.filter(source => !source.ok);
  return <section className="space-y-3 rounded-lg border border-background-200 p-3 text-sm" aria-label="Government data">
    <h4 className="font-semibold">Government data to verify</h4>
    {failed.length > 0 && <p role="status" className="rounded bg-amber-50 p-2 text-amber-900">
      Not loaded: {failed.map(source => `${source.name}${source.detail ? ` (${source.detail})` : ""}`).join("; ")}</p>}
    <dl className="grid gap-3 sm:grid-cols-2">
      <Field label="ANZSCO occupation">{[g.anzscoCode, g.anzscoTitle].filter(Boolean).join(" · ") || "—"}</Field>
      <Field label="Field of education (ASCED)">{[g.fieldOfEducationCode, g.fieldOfEducation].filter(Boolean).join(" · ") || "—"}</Field>
      <Field label="Qualification level">{g.qualificationLevel || "—"}</Field>
      <Field label="Usage recommendation">{g.usageRecommendation || "—"}</Field>
      <Field label="Training package developer">{g.developer ? g.developerUrl
        ? <a className="text-primary-700 underline" href={g.developerUrl} target="_blank" rel="noreferrer">{g.developer}</a> : g.developer : "—"}</Field>
      <Field label="Supersedes">{g.supersedesCode ? `${g.supersedesCode} ${g.supersedesTitle}${g.supersedesEquivalent === null ? "" : g.supersedesEquivalent ? " (equivalent)" : " (not equivalent)"}` : "—"}</Field>
      <Field label="Occupations">{g.occupations.join(", ") || "—"}</Field>
      <Field label="Industry sectors">{g.industrySectors.join(", ") || "—"}</Field>
      <Field label="Specialisations">{review.specialisations.length ? review.specialisations.map(item => item.title).join("; ") : "None"}</Field>
      <Field label="Documents">{g.documents.length ? g.documents.map((doc, index) => <span key={doc.url}>{index > 0 && " · "}
        <a className="text-primary-700 underline" href={doc.url} target="_blank" rel="noreferrer">{doc.name}</a></span>) : "—"}
        {g.companionUrl && <> · <a className="text-primary-700 underline" href={g.companionUrl} target="_blank" rel="noreferrer">Companion volume</a></>}</Field>
    </dl>
    <p className="text-xs text-foreground-500">CRICOS details (fees, duration, institution, locations) are fetched by CRICOS course code on the course after it is saved.</p>
  </section>;
}

interface SavedDetails {
  tga_training_package_code: string | null;
  tga_national_status: string | null;
  tga_release_number: string;
  tga_release_date: string | null;
  tga_packaging_rules: string | null;
  full_description: string;
  entry_requirements: string;
  [column: string]: unknown;
}

const SAVED_COLUMNS = "tga_training_package_code,tga_national_status,tga_release_number,tga_release_date,tga_packaging_rules,full_description,entry_requirements,"
  + "career,tga_anzsco_code,tga_anzsco_title,tga_field_of_education_code,tga_field_of_education,tga_qualification_level,tga_developer,"
  + "tga_usage_recommendation,tga_supersedes_code,tga_supersedes_title,tga_specialisation_title,tga_core_units,tga_elective_units,tga_industry_sectors,"
  + "tga_imported_at";
const show = (value: unknown): string => value === null || value === undefined ? ""
  : Array.isArray(value) ? value.map(item => typeof item === "object" && item ? Object.values(item).filter(Boolean).join(", ") : String(item)).join("; ")
  : typeof value === "boolean" ? (value ? "Yes" : "No") : String(value);

export function SavedTrainingGovDetails({ courseId, units, onSync, syncing }: { courseId: string; units: RtoUnit[]; onSync?: () => void; syncing?: boolean }) {
  const [details, setDetails] = useState<SavedDetails | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    void supabase.from("cms_courses")
      .select(SAVED_COLUMNS)
      .eq("id", courseId).not("tga_release_number", "is", null)
      .abortSignal(controller.signal).maybeSingle<SavedDetails>()
      .then(({ data, error }) => {
        if (!controller.signal.aborted && !error) setDetails(data);
      });
    return () => controller.abort();
  }, [courseId]);

  if (!details) return <div className="space-y-4 text-sm">
    <div className="flex flex-wrap items-center gap-3">
      <p className="text-foreground-500">No Training.gov.au details saved for this course yet (package, release, ANZSCO, field of education, description, entry requirements, packaging rules).</p>
      {onSync ? <button type="button" onClick={onSync} disabled={syncing}
        className="inline-flex items-center gap-1.5 rounded-lg bg-primary-600 px-3 py-1.5 text-sm font-semibold text-white hover:bg-primary-700 disabled:opacity-50">
        <i className="ri-refresh-line" aria-hidden="true" />{syncing ? "Fetching…" : "Fetch from Training.gov.au"}</button> : null}
    </div>
    <UnitTgaList units={units} />
  </div>;
  return <div className="space-y-5 text-sm">
    <dl className="grid gap-x-6 gap-y-3 sm:grid-cols-2">
      {Object.entries({
        "Package code": details.tga_training_package_code, "National status": details.tga_national_status,
        "Release": details.tga_release_number, "Release date": details.tga_release_date,
        "Specialisation": details.tga_specialisation_title,
        "Units": details.tga_core_units === null || details.tga_core_units === undefined ? "" : `${show(details.tga_core_units)} core + ${show(details.tga_elective_units)} electives`,
        "ANZSCO": [details.tga_anzsco_code, details.tga_anzsco_title].map(show).filter(Boolean).join(" · "),
        "Field of education": [details.tga_field_of_education_code, details.tga_field_of_education].map(show).filter(Boolean).join(" · "),
        "Qualification level": details.tga_qualification_level, "Usage recommendation": details.tga_usage_recommendation,
        "Developer": details.tga_developer, "Supersedes": [details.tga_supersedes_code, details.tga_supersedes_title].map(show).filter(Boolean).join(" "),
        "Industry sectors": details.tga_industry_sectors, "Occupations (career)": details.career,
        "Imported": details.tga_imported_at,
        "Description": details.full_description, "Entry requirements": details.entry_requirements,
      }).map(([label, value]) => [label, show(value)] as const).filter(([, value]) => value).map(([label, value]) =>
        <div key={label} className={label === "Description" || label === "Entry requirements" ? "sm:col-span-2" : ""}>
          <dt className="text-xs text-foreground-500">{label}</dt><dd className="whitespace-pre-line break-words font-medium text-foreground-950">{value}</dd></div>)}
    </dl>
    <UnitTgaList units={units} />
    {details.tga_packaging_rules && <details>
      <summary className="cursor-pointer text-xs font-semibold uppercase tracking-wide text-foreground-500">Official packaging rules</summary>
      <p className="mt-2 max-h-72 overflow-auto whitespace-pre-line">{details.tga_packaging_rules}</p>
    </details>}
  </div>;
}
