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

export function wizardProgress(stages: ProgressStageInput[], answers: Record<string, unknown>, typed: ReadonlySet<string> = new Set()): WizardProgress {
  let done = 0, total = 0, seconds = 0, filledForYou = 0;
  const result = stages.map((stage) => {
    const docs = stage.documents ?? [];
    const keys = stage.screens.flatMap((screen) => PROGRESS_FIELDS[screen] ?? []);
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
  if (firstQuestion && filledForYou > 0) return `Great: ${filledForYou} answer${filledForYou === 1 ? " is" : "s are"} already filled in for you. Just check them${minutesLeft ? ` (${timeLeftLabel(minutesLeft)})` : ""}.`;
  // rule-policy: technical wizard-progress 2026-12-20 owner (WIZARD-PROGRESS): message thresholds; wording only, no configurable value.
  if (percent >= 75) return "Nearly done. Everything is saved as you go.";
  // rule-policy: technical wizard-progress 2026-12-20 owner (WIZARD-PROGRESS): halfway wording; display only, no configurable value.
  if (percent >= 50) return "Halfway there. Everything is saved as you go.";
  if (screen === "documents") return `${minutesLeft ? `It takes ${timeLeftLabel(minutesLeft).replace(" left", "")}. ` : ""}Upload your documents and we fill in most answers for you. You can stop any time and continue later.`;
  return "Everything is saved as you go: you can stop and continue later from here.";
}

/** Answers the passport reads (shown as "Passport" in the Filled for you list). */
const PASSPORT_KEYS = new Set(["first_name", "last_name", "dob", "gender", "nationality", "birth_country", "passport_number", "passport_expiry"]);

const ON_FILE_KEYS = new Set(["email", "mobile"]);

export interface FilledItem { key: string; screen: string; label: string; value: string; source: string }

/**
 * WIZARD-FILLED-FOR-YOU (owner 2026-12-20: "show questions which r getting filled automatically so user enjoy that he is not typing"):
 * the counted answers that are filled but were not typed in this wizard, with where they came from, the current screen's first.
 */
export function filledForYouItems(answers: Record<string, unknown>, typed: ReadonlySet<string>, opts: {
  label: (key: string) => string | undefined; passportRead: boolean; documentsRead: boolean; currentScreen?: string; skipScreens?: ReadonlySet<string>;
}): FilledItem[] {
  const items: FilledItem[] = [];
  for (const [screen, keys] of Object.entries(PROGRESS_FIELDS)) {
    if (opts.skipScreens?.has(screen) || screen === "declare") continue;
    for (const entry of keys) {
      const names = Array.isArray(entry) ? entry : [entry];
      const key = names.find((name) => String(answers[name] ?? "").trim() !== "");
      if (!key || names.some((name) => typed.has(name))) continue;
      const raw = String(answers[key]).trim().replace(/ - [0-9@]{1,4}$/, "");
      const value = /^\d{4}-\d{2}-\d{2}$/.test(raw) ? raw.split("-").reverse().join("/") : raw;
      // the email and phone come from when the student was added, never from a document
      const source = opts.passportRead && PASSPORT_KEYS.has(key) ? "Passport" : opts.documentsRead && !ON_FILE_KEYS.has(key) ? "Your documents" : "Already on file";
      items.push({ key, screen, label: opts.label(key) ?? key.replace(/_/g, " ").replace(/^\w/, (c) => c.toUpperCase()), value, source });
    }
  }
  return opts.currentScreen ? [...items.filter((item) => item.screen === opts.currentScreen), ...items.filter((item) => item.screen !== opts.currentScreen)] : items;
}
