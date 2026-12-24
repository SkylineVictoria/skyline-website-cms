/**
 * WIZARD-PROGRESS (owner 2026-12-20: "progress should show user how much application is finished ... user is thinking it's going to
 * take lot"): the enrolment wizard shows how much is done (a percentage and the minutes left), not which step of how many. Counted:
 * each required document (one each) and the main answers of every question screen; answers the documents filled count as done.
 */
// rule-policy: technical wizard-progress 2026-12-20 owner (WIZARD-PROGRESS): the progress shown is an estimate from the main answers and required documents; display only, no configurable value.

/** The main answers of each question screen (follow-ups and optional boxes are not counted). A list inside a list = any one of them. */
export const PROGRESS_FIELDS: Record<string, (string | string[])[]> = {
  personal: ["first_name", "last_name", "dob", "gender", "email", "mobile", "nationality", "birth_country", "passport_number", "passport_expiry"],
  address: ["au_street", "au_suburb", "au_state", "au_zip"],
  language: ["language_home"],
  identifier: ["atsi", "employment", "school_level", "prior_ed", "disability"],
  usi: [["usi_number", "has_usi"]],
  emergency: ["ec_name", "ec_phone"],
  course: [["course", "courses_of_interest"], ["intake_id", "preferred_intake"]],
  study: ["study_reason", "hear_about"],
  declare: ["declaration_name", "digital_signature"],
};

/**
 * WIZARD-DEFAULTS-COUNTED (owner 2026-12-21: "count default also so user dont get scared of this 83 default is already filled so just show
 * what is missing other than default"): the answers the wizard chooses for the student unless changed (also written into the form when
 * its screen opens: hydrateFinish, keep the two in step), and those worked out from another answer. Only keys still empty are returned.
 */
// rule-policy: technical wizard-defaults-counted 2026-12-21 owner (WIZARD-DEFAULTS-COUNTED): the usual answers chosen for the agent (owner 2026-11-25), one list for the form and the counts; no configurable value.
export function defaultAnswers(answers: Record<string, unknown>, role: string): Record<string, string> {
  const has = (key: string) => String(answers[key] ?? "").trim() !== "";
  const out: Record<string, string> = {};
  const set = (key: string, value: string) => { if (!has(key) && value) out[key] = value; };
  set("au_country", "Australia");
  set("atsi", "No");
  set("disability", "No");
  set("employment", "Unemployed - Seeking Part-Time Work - 07");
  set("secondary_enrolled", "No");
  set("english_proficiency_code", "2");
  set("study_reason", "For personal interest or self-development - 09");
  set("rpl", "No");
  set("oshc_require", "No");
  if (role !== "student") set("hear_about", "Agent");
  const gender = String(answers.gender ?? "");
  set("title", gender === "Male" ? "Mr" : gender === "Female" ? "Miss" : "");
  set("citizenship", String(answers.nationality ?? "").trim());
  set("confirm_email", String(answers.email ?? "").trim());
  return out;
}

/** The main answers (PROGRESS_FIELDS, not the declaration) still empty: what the user has left to answer. */
export function answersLeft(answers: Record<string, unknown>, without: readonly string[] = []): number {
  return Object.entries(PROGRESS_FIELDS).filter(([screen]) => screen !== "declare").flatMap(([, keys]) => keys).filter((key) => !without.includes(String(key)) && !filled(answers, key)).length;
}

/** Rough time per item, for "about N minutes left": a document upload and its reading, and one answer. */
const SECONDS_PER_DOCUMENT = 60;
const SECONDS_PER_ANSWER = 15;

export interface ProgressStageInput {
  id: string;
  /** Question screen ids of the stage (none for the documents stage). */
  screens: string[];
  /** Its required documents (not skipped) and whether each is uploaded. */
  documents?: boolean[];
}

export interface StageProgress { id: string; total: number; left: number }
export interface WizardProgress {
  percent: number;
  /** Whole minutes left (0 when everything counted is done). */
  minutesLeft: number;
  stages: StageProgress[];
  /** Counted answers already filled that the user has not typed (read from the documents or the student record). */
  filledForYou: number;
}

const filled = (answers: Record<string, unknown>, key: string | string[]) =>
  (Array.isArray(key) ? key : [key]).some((name) => String(answers[name] ?? "").trim() !== "");

export function wizardProgress(stages: ProgressStageInput[], answers: Record<string, unknown>, typed: ReadonlySet<string> = new Set(), without: readonly string[] = []): WizardProgress {
  let done = 0, total = 0, seconds = 0, filledForYou = 0;
  const result = stages.map((stage) => {
    const docs = stage.documents ?? [];
    const keys = stage.screens.flatMap((screen) => PROGRESS_FIELDS[screen] ?? []).filter((key) => !without.includes(String(key)));
    const docsLeft = docs.filter((uploaded) => !uploaded).length;
    const answered = keys.filter((key) => filled(answers, key));
    filledForYou += answered.filter((key) => !(Array.isArray(key) ? key : [key]).some((name) => typed.has(name))).length;
    const left = docsLeft + keys.length - answered.length;
    seconds += docsLeft * SECONDS_PER_DOCUMENT + (keys.length - answered.length) * SECONDS_PER_ANSWER;
    total += docs.length + keys.length;
    done += docs.length + keys.length - left;
    return { id: stage.id, total: docs.length + keys.length, left };
  });
  // rule-policy: technical wizard-progress 2026-12-20 owner (WIZARD-PROGRESS): percent of counted items done; display only, no configurable value.
  const percent = total ? Math.min(100, Math.round((done / total) * 100)) : 0;
  return { percent, minutesLeft: Math.ceil(seconds / 60), stages: result, filledForYou };
}

/** "about 4 minutes left" / "under a minute left" / "" when nothing is left. */
export function timeLeftLabel(minutes: number): string {
  // rule-policy: technical wizard-progress 2026-12-20 owner (WIZARD-PROGRESS): time-left wording; display only, no configurable value.
  if (minutes <= 0) return "";
  return minutes === 1 ? "under a minute left" : `about ${minutes} minutes left`;
}

/** One short encouraging line for where the user is (never a popup). */
export function progressMessage({ percent, minutesLeft, screen, firstQuestion, filledForYou, lastStep }: {
  percent: number; minutesLeft: number; screen: string; firstQuestion: boolean; filledForYou: number; lastStep: boolean;
}): string {
  // rule-policy: technical wizard-progress 2026-12-20 owner (WIZARD-PROGRESS): which encouraging line shows (filled for you, halfway, nearly done); wording only, no configurable value.
  if (lastStep) return "Last step: check the summary, sign and submit.";
  if (firstQuestion && filledForYou > 0) return `Great: ${filledForYou} box${filledForYou === 1 ? " is" : "es are"} already filled in for you. Just check them${minutesLeft ? ` (${timeLeftLabel(minutesLeft)})` : ""}.`;
  // rule-policy: technical wizard-progress 2026-12-20 owner (WIZARD-PROGRESS): message thresholds; wording only, no configurable value.
  if (percent >= 75) return "Nearly done. Everything is saved as you go.";
  // rule-policy: technical wizard-progress 2026-12-20 owner (WIZARD-PROGRESS): halfway wording; display only, no configurable value.
  if (percent >= 50) return "Halfway there. Everything is saved as you go.";
  if (screen === "documents") return `${minutesLeft ? `It takes ${timeLeftLabel(minutesLeft).replace(" left", "")}. ` : ""}Upload your documents and we fill in most of the boxes for you. You can stop any time and continue later.`;
  return "Everything is saved as you go: you can stop and continue later from here.";
}

const ON_FILE_KEYS = new Set(["email", "mobile"]);
/** Not shown as filled answers: the signature and declaration (the student gives them at the end) and bookkeeping values. */
const NOT_COUNTED = new Set(["declaration_name", "digital_signature", "declaration_date", "checklist", "declaration_read"]);

export interface FilledItem { key: string; screen: string; label: string; value: string; source: string; kind: "scanned" | "auto" }

export interface FieldTally {
  /** Boxes in the application form. */
  total: number;
  /** WIZARD-DEFAULTS-COUNTED: main answers still to give (defaults and document values count as given). */
  left: number;
  /** Filled without typing: read from the documents, or set automatically (defaults, the student record, worked out from other answers). */
  filled: number;
  scanned: number;
  auto: number;
  /** Typed by hand. */
  typed: number;
  items: FilledItem[];
}

/**
 * WIZARD-FILLED-FOR-YOU / WIZARD-FIELD-TALLY (owner 2026-12-20: "out of 100 plus text boxes we are asking only few with hand ... put those
 * numbers, scanning and default values"): every box of the application form, and how many were read from the documents, set
 * automatically or typed by hand. `scannedFrom` names the document a value was read from (the reader's record); `typed` = typed by hand.
 */
export function fieldTally(answers: Record<string, unknown>, opts: {
  formFields: Iterable<string>; typed: ReadonlySet<string>; scannedFrom: ReadonlyMap<string, string>;
  label: (key: string) => string | undefined; screenOf?: (key: string) => string; currentScreen?: string;
  /** WIZARD-DEFAULTS-COUNTED: keys whose value is the default (shown as "Set by default"). */
  defaulted?: ReadonlySet<string>;
  /** DYNAMIC-DOCUMENTS: questions this version of the form does not ask. */
  without?: readonly string[];
}): FieldTally {
  const without = opts.without ?? [], counted = (key: string) => !NOT_COUNTED.has(key) && !without.includes(key);
  const keys = new Set([...opts.formFields].filter(counted));
  for (const [key, value] of Object.entries(answers)) if (typeof value === "string" && value.trim() && opts.label(key) && counted(key)) keys.add(key);
  let typed = 0;
  const items: FilledItem[] = [];
  for (const key of keys) {
    const rawValue = answers[key];
    const text = typeof rawValue === "string" ? rawValue.trim() : Array.isArray(rawValue) && rawValue.length ? rawValue.map(String).join(", ") : "";
    if (!text) continue;
    if (opts.typed.has(key)) { typed += 1; continue; }
    const from = opts.scannedFrom.get(key);
    const plain = text.replace(/ - [0-9@]{1,4}$/, "");
    const value = /^\d{4}-\d{2}-\d{2}$/.test(plain) ? plain.split("-").reverse().join("/") : plain.startsWith("[") || plain.startsWith("{") ? "Filled" : plain;
    items.push({ key, screen: opts.screenOf?.(key) ?? "", label: opts.label(key) ?? key.replace(/_/g, " ").replace(/^\w/, (c) => c.toUpperCase()), value,
      // the email and phone come from when the student was added, never from a document
      // rule-policy: technical wizard-defaults-counted 2026-12-21 owner (WIZARD-DEFAULTS-COUNTED): where a filled answer came from; display only, no configurable value.
      source: from && !ON_FILE_KEYS.has(key) ? from : ON_FILE_KEYS.has(key) ? "Already on file" : opts.defaulted?.has(key) ? "Set by default" : "Set automatically", kind: from && !ON_FILE_KEYS.has(key) ? "scanned" : "auto" });
  }
  const scanned = items.filter((item) => item.kind === "scanned").length;
  const ordered = opts.currentScreen ? [...items.filter((item) => item.screen === opts.currentScreen), ...items.filter((item) => item.screen !== opts.currentScreen)] : items;
  return { total: keys.size, left: answersLeft(answers, without), filled: items.length, scanned, auto: items.length - scanned, typed, items: ordered };
}
