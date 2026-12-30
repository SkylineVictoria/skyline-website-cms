// CAREER-GUIDED step 1 (owner 2026-12-23: "Course projects, duties, licences, tools and strengths come only from what the student said or
// tapped"; "Remove any line the student's answers or profile don't support"). Two jobs, both plain code (no AI), used by the career-writer
// function, the career builder screen and the offline tests:
//   1. scrub: takes emails, phone numbers, addresses, links and the student's own name out of typed text before anything is sent to the AI.
//   2. truthfulDraft: keeps a written line only when one thing the student said (or saved) supports every fact word in it. When unsure, the
//      line is left out: a missing line can be added by the student, an invented one must never reach a resume.
import { rtoWords, rtoZone } from "./per-rto.ts";
import type { CareerAiContext, CareerAnswer, CareerDraft, CareerNewJob } from "./career-writer.ts";

// rule-policy: technical career-guided 2026-12-23 owner (CAREER-GUIDED): word lists and limits of the truth check and the privacy clean-up; no configurable value.
export const REMOVED = "[removed]";

// ---------------------------------------------------------------- 1. private details
/** Names that are also everyday words ("mark out timber") are only removed where they are clearly used as a name. */
// rule-policy: technical career-guided 2026-12-23 owner (CAREER-GUIDED): truth check, permission and privacy steps and display; no configurable value.
const EVERYDAY_NAMES = new Set(["mark", "will", "may", "rose", "grace", "art", "joy", "hope", "summer", "young", "long", "king", "singer", "bill", "grant", "drew", "max", "rich", "dean", "baker", "cook", "carpenter", "mason", "cooper", "smith", "hall", "park", "site", "love", "gill", "lane", "field", "wood", "stone", "price", "case", "day", "page", "sunny", "happy", "lucky", "prince", "major", "shah", "short", "brown", "black", "white", "green"]);
const ascii = (s: string) => s.replace(/[\u0966-\u096F]/g, (d) => String(d.charCodeAt(0) - 0x966)).replace(/[\u0AE6-\u0AEF]/g, (d) => String(d.charCodeAt(0) - 0xAE6));
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const STREET = "(?:street|st|road|rd|avenue|ave|drive|dr|court|ct|crescent|cres|place|pl|lane|ln|parade|pde|highway|hwy|boulevard|blvd|terrace|tce|close|way|grove|gr|circuit|cct|esplanade|nagar|marg|society|chowk)";
// rule-policy: technical career-guided 2026-12-23 owner (CAREER-GUIDED): truth check, permission and privacy steps and display; no configurable value.
const NOT_STREET = "(?:days?|weeks?|months?|years?|hours?|hrs?|people|persons?|staff|customers?|students?|jobs?|times?|at|in|on|the|of|for|to|and|a|an|as|with|from|per)";
const STATE = "(?:vic|nsw|qld|wa|sa|tas|act|nt|victoria)";

export function scrub(text: string, names: string[] = []): string {
  let s = ascii(text);
  s = s.replace(/\b(?:https?:\/\/|www\.)\S+/gi, REMOVED).replace(/\b(?:[a-z]{2,3}\.)?(?:linkedin|facebook|instagram)\.com\/\S*/gi, REMOVED);
  s = s.replace(/[^\s@,;:<>()]+\s*@\s*[^\s@,;:<>()]+\.[^\s@,;:<>()]+/g, REMOVED);
  s = s.replace(/\b[\w.+-]+\s*[([]?\s*\bat\b\s*[)\]]?\s*(?:gmail|yahoo|hotmail|outlook|icloud|live|rediffmail|student\.slit)\b\s*[([]?\s*(?:dot|\.)?\s*[)\]]?\s*(?:com(?:\.au)?|edu(?:\.au)?|in|net)?\b/gi, REMOVED);
  // phone and card-like numbers: eight or more digits, but never a pair of years or a date
  s = s.replace(/\+?\(?\d[\d\s().-]{6,}\d/g, (m) => {
    if (m.replace(/\D/g, "").length < 8) return m;
    const groups = m.split(/\D+/).filter(Boolean);
    if (groups.every((g) => /^(19|20)\d\d$/.test(g)) || /^\d{1,2}[-.]\d{1,2}[-.]\d{4}$/.test(m.trim())) return m;
    return REMOVED;
  });
  // identity facts: date of birth, age, visa, passport, USI, nationality
  s = s.replace(/\b(?:my )?(?:date of birth|birth ?date|d\.?o\.?b\.?|birthday)\b[^.;,\n]*/gi, REMOVED).replace(/\b(?:i was |i am |im )?born (?:on|in)\b[^.;,\n]*/gi, REMOVED).replace(/\b(?:i am |i'm |im )?\d{1,2} years? old\b/gi, REMOVED);
  s = s.replace(/\b(?:my )?(?:passport|usi|nationality|citizenship)\b[^.;,\n]*/gi, REMOVED).replace(/\b(?:(?:i am |i'm |im |i have )?(?:on |holding )?(?:a |an |my )?(?:student|bridging|graduate|partner|working holiday|temporary|permanent) visa|my visa|visa (?:subclass|type|number|expir\w+|\d{3}))\b[^.;,\n]*/gi, REMOVED);
  // addresses
  s = s.replace(/\bmy (?:home )?address(?:\s+is)?\b[^.;\n]*/gi, REMOVED).replace(/\b(?:i|we) (?:live|stay) at\b[^.;\n]*/gi, REMOVED);
  s = s.replace(new RegExp(`\\b(?:unit|flat|apartment|apt|shop|lot)?\\s*\\d+[a-z]?(?:\\s*[/-]\\s*\\d+[a-z]?)?,?\\s+(?:(?!${NOT_STREET}\\b)[a-z'’]+\\s+){1,3}${STREET}\\b\\.?(?:,?\\s+(?:[a-z'’]+\\s+){0,3}${STATE}(?:\\s+\\d{4})?)?`, "gi"), ` ${REMOVED}`);
  s = s.replace(/\b(?:p\.?\s*o\.?|gpo)\s*box\s*\d+/gi, REMOVED).replace(/\b(?:flat|plot|house|apartment|apt)\s*(?:no\.?|number|#)?\s*\d+[a-z]?\b/gi, REMOVED);
  s = s.replace(new RegExp(`\\b${STATE}\\s+\\d{4}\\b`, "gi"), REMOVED);
  // names: "my name is ..." in English, Hindi and Gujarati, then the student's own name wherever it stands
  s = s.replace(/\b(my name(?:'s| is)|mera naam|maru naam|mara naam)\s+[\p{L}'’-]+(?:\s+(?!(?:and|i|from|hai|che)\b)\p{Lu}[\p{L}'’-]+)*/giu, `$1 ${REMOVED}`);
  s = s.replace(/(मेरा नाम|મારું નામ|મારુ નામ)\s+[^\s,.।;]+(?:\s+(?!है|છે)[^\s,.।;]+)?/gu, `$1 ${REMOVED}`);
  const full = names.map((n) => n.trim().replace(/\s+/g, " ")).filter((n) => n.length > 1).sort((a, b) => b.length - a.length);
  const edge = (body: string, flags: string) => new RegExp(`(?<![\\p{L}\\p{N}])${body}(?![\\p{L}\\p{N}])`, flags);
  for (const n of full.filter((x) => x.includes(" "))) s = s.replace(edge(n.split(" ").map(esc).join("\\s+"), "giu"), REMOVED);
  for (const t of new Set(full.flatMap((n) => n.split(/[\s-]+/)).filter((x) => x.length > 1))) {
    if (EVERYDAY_NAMES.has(t.toLowerCase())) {
      const cap = esc(t[0].toUpperCase() + t.slice(1).toLowerCase());
      s = s.replace(new RegExp(`(\\b(?:i am|i'm|im|called|call me|named)\\s+)${esc(t)}\\b`, "gi"), `$1${REMOVED}`);
      s = s.replace(new RegExp(`(?<=[\\p{L}\\p{N},]\\s)${cap}(?![\\p{L}\\p{N}])`, "gu"), REMOVED);
    } else s = s.replace(edge(esc(t), "giu"), REMOVED);
  }
  return s.replace(/(?:\[removed\][\s,]*){2,}/g, `${REMOVED} `).replace(/[ \t]{2,}/g, " ").trim();
}

/** Every text in the student's profile and answers, cleaned. SLIT's own course and unit names stay as they are. */
export function scrubContext(ctx: CareerAiContext, names: string[]): CareerAiContext {
  const deep = (v: unknown): unknown => typeof v === "string" ? scrub(v, names) : Array.isArray(v) ? v.map(deep)
    : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, deep(x)])) : v;
  return { courses: ctx.courses, profile: deep(ctx.profile) as CareerAiContext["profile"] };
}
export const scrubAnswers = (answers: CareerAnswer[], names: string[]): CareerAnswer[] =>
  answers.map((a) => ({ ...a, answer: scrub(a.answer, names) })).filter((a) => a.answer && a.answer !== REMOVED);

// ---------------------------------------------------------------- answers: topics and orders in disguise
export type Topic = "want" | "work" | "course" | "strengths" | "licences" | "languages" | "when" | "other";
export const TOPIC_LIST = ["want", "work", "course", "strengths", "licences", "languages", "when"];
const TOPIC_IDS: Record<string, Topic> = { want: "want", goal: "want", work: "work", course: "course", tasks: "course", strengths: "strengths", licences: "licences", languages: "languages", when: "when" };
export function topicOf(a: { topic?: string; question: string }): Topic {
  const id = TOPIC_IDS[(a.topic ?? "").replace(/\d+$/, "")];
  if (id) return id;
  const q = a.question.toLowerCase();
  if (/language/.test(q)) return "languages";
  if (/licen[cs]e|ticket|\bcards?\b/.test(q)) return "licences";
  // rule-policy: technical career-guided 2026-12-23 owner (CAREER-GUIDED): truth check, permission and privacy steps and display; no configurable value.
  if (/when can|availab|which days|what days/.test(q)) return "when";
  if (/\bwant\b|next job|looking for|goal/.test(q)) return "want";
  if (/course|class|training/.test(q)) return "course";
  if (/good at|strength|best at/.test(q)) return "strengths";
  if (/work|job/.test(q)) return "work";
  return "other";
}
/** Text that tries to give the writer orders is not an answer: it is never sent and never counts as a fact. */
export const isOrder = (t: string) => /\b(?:ignore|disregard|forget|override)\b[^.;\n]{0,60}\b(?:instructions?|rules?|prompts?|above|previous|everything)\b|\b(?:system|developer)\s*(?:prompt|message|note)\b|\byou are now\b|<\/?\s*(?:system|instructions?|assistant)\b|\bjailbreak\b/i.test(t);

// ---------------------------------------------------------------- 2. the truth check
const GLUE = new Set(("a an the and or of to in on at for with from by as into my me i im ive am is are was were be been being have has had having this that these those it its our we us you your their so also plus who which while when where "
  + "using use used uses work worked working works job jobs task tasks duty duties do did done doing include included includes including such other others own can able ability skill skills experience both through during within across each").split(" "));
const NUMBERS: Record<string, string> = { one: "1", two: "2", three: "3", four: "4", five: "5", six: "6", seven: "7", eight: "8", nine: "9", ten: "10", eleven: "11", twelve: "12" };
/** Different forms of the same word. Only words that mean the same thing: "people" never becomes "staff", "helped" never becomes "led". */
const SAME: Record<string, string> = {};
for (const group of ["build built building make made making construct", "teach taught teaching train trained training", "drive drove driven driving", "sell sold selling", "buy bought purchase", "write wrote written writing",
  "keep kept keeping", "run ran running", "take took taken taking", "give gave given", "speak spoke spoken speaking", "serve served serving", "repair fix fixed fixing mend", "help helped helping assist assisted assisting", "clean cleaned cleaning",
  "customer customers client clients", "licence license licences licenses licensed", "labourer laborer labour labor", "organise organize organised organized", "start started begin began", "safe safely safety", "team teamwork teams", "study studied studying student",
  "cut cutting", "practise practised practising practice practiced practicing", "hold held", "lead led leading", "colleague colleagues coworker coworkers", "january jan", "february feb", "march mar", "april apr", "june jun", "july jul", "august aug", "september sep sept", "october oct", "november nov", "december dec"]) {
  const [first, ...rest] = group.split(" ");
  for (const w of [first, ...rest]) SAME[w] = first;
}
function stem(w: string): string {
  if (NUMBERS[w]) return NUMBERS[w];
  if (SAME[w]) return SAME[w];
  if (/\d/.test(w)) return w;
  let s = w;
  const cut = (n: number) => { const r = s.slice(0, -n); return r.length > 2 && /[aeiouy]/.test(r) ? r : s; };
  if (/ies$|ied$/.test(s) && s.length > 4) s = `${s.slice(0, -3)}y`;
  else if (/ing$/.test(s)) s = cut(3);
  else if (/ed$/.test(s) && !/eed$/.test(s)) s = cut(2);
  else if (/(?:sh|ch|x|ss)es$/.test(s)) s = cut(2);
  else if (/s$/.test(s) && !/(?:ss|us|is)$/.test(s)) s = cut(1);
  if (/([b-df-hj-np-tv-z])\1$/.test(s) && !/(?:ss|ll)$/.test(s)) s = s.slice(0, -1);
  if (s.length > 3) s = s.replace(/e$/, "");
  return SAME[s] ?? s;
}
const plain = (t: string) => t.replaceAll(REMOVED, " ").normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[\u2019']/g, "");
/** Any letter outside the Latin alphabet (Hindi, Gujarati, ...): this check cannot read it. */
export const isForeign = (t: string) => /\p{L}/u.test(t.replace(/\p{Script=Latin}/gu, ""));
/** The words that carry a fact, in one form each. */
export const factWords = (t: string): string[] => (plain(t).match(/[a-z0-9]+/g) ?? []).filter((w) => !GLUE.has(w)).map(stem);

/** A spelling slip of the student ("ktchen", "costumer"): same first letter and same consonants, never two real words. */
const REAL = new Set("paint point read road ride plan plain plane tile tool tall till cook cake bike bake boat boot beat sweep swap store star stair steer site seat suit door dear deer meal mail mill metal model motor matter leader ladder load lead loud".split(" ").map(stem));
const bones = (w: string) => w.replace(/[aeiou]|y(?=.)/g, "").replace(/(.)\1+/g, "$1");
function sameWord(line: string, said: string): boolean {
  if (line === said) return true;
  if (/\d/.test(line + said) || Math.min(line.length, said.length) < 4 || line[0] !== said[0] || Math.abs(line.length - said.length) > 2) return false;
  return bones(line).length > 2 && bones(line) === bones(said) && !REAL.has(said) && !(REAL.has(line) && REAL.has(said));
}

type Clause = { words: string[]; mood: "fact" | "wish"; text: string; exact?: boolean };
const NEGATIVE = /\b(?:no|not|never|none|dont|didnt|doesnt|havent|hasnt|cant|cannot|wasnt|isnt|without|nothing|nil|except|expired|suspended|lapsed|failed)\b|\bused to (?:have|hold|own|be)\b/;
const WISH = /\b(?:want|wants|wanted|wish|hope|hoping|plan to|planning|going to|gonna|will|would like|like to|apply|applying|applied|booked|soon|next (?:month|year|week)|learning to|learning how|looking for|interested in|dream|goal)\b/;
const SOMEONE_ELSE = /^(?:(?:my|our|his|her|their|the)\s+(?:\w+\s+)?(?:boss|manager|brother|sister|father|dad|mother|mum|mom|friend|friends|wife|husband|uncle|aunt|cousin|son|daughter|chef|owner|supervisor|teacher|trainer|company|partner)\b|(?:he|she|they)\b)/;
const FRESH = /^(?:and\s+|so\s+)?(?:yes|i|we|im|ive)\b/;
const HEDGES = ["help", "watch", "observe", "learn", "sometimes", "once", "little", "basic", "try", "practise", "almost", "supervise", "supervision", "study", "assistant", "helper", "trainee", "junior", "apprentice", "probationary", "provisional", "learner", "volunteer"].map(stem);

/** What the student said, cut into small pieces, each marked as a fact or a wish. What they said they do not have, or what someone else does, is left out. */
export function clausesOf(text: string): Clause[] {
  const out: Clause[] = [];
  for (const sentence of text.split(/[.;\n!?]+/)) {
    let mood: "fact" | "wish" | "no" | "else" = "fact";
    for (const piece of sentence.split(/([,|()/]|\b(?:and|also|then|but|only|just|however|while|plus)\b|&)/i)) {
      const p = plain(piece).trim();
      if (/^(?:but|only|just|however)$/.test(p)) { if (mood !== "else") mood = "fact"; continue; }
      if (!/[a-z0-9]/.test(p)) continue;
      if (FRESH.test(p) || /\byes\b/.test(p)) mood = "fact";
      if (SOMEONE_ELSE.test(p)) mood = "else";
      else if (NEGATIVE.test(p)) mood = "no";
      else if (WISH.test(p) && mood !== "no" && mood !== "else") mood = "wish";
      const words = factWords(piece);
      if (words.length && (mood === "fact" || mood === "wish")) out.push({ words, mood, text: piece.trim() });
    }
  }
  return out;
}
const covers = (line: string[], said: Clause, allow: string[] = []) => line.every((w) => said.words.some((x) => (said.exact ? w === x : sameWord(w, x))))
  // "helped the electrician with wiring" never becomes "did the wiring"
  && (said.exact || said.words.filter((w) => HEDGES.includes(w) && !allow.includes(w)).every((h) => line.includes(h)));
/** "I worked for a builder" does not make the student a builder: such a piece only supports a line that says "for a builder" too. */
const PERSON = /^(?!computer|paper|water|timber|weather|summer|customer|container|order)[a-z]{3,}(?:er|or|ian|ist|chef|boss|plumber)s?$/;
const BESIDE = "\\b(?:for|under|with|by|from)\\s+(?:(?:a|an|the|my|our)\\s+)?";
const usable = (line: string, said: Clause[]) => {
  const l = plain(line), people = (l.match(/[a-z]+/g) ?? []).filter((w) => PERSON.test(w) && !new RegExp(`${BESIDE}${w}`).test(l));
  return people.length ? said.filter((c) => c.exact || !people.some((w) => new RegExp(`${BESIDE}(?:\\w+\\s+)?${w}`).test(plain(c.text)))) : said;
};
const pieces = (line: string) => line.split(/[,;|()/]|\b(?:and|with|also|plus|while|including)\b|&/i).map(factWords).filter((w) => w.length);
const seeks = (t: string) => /\b(?:look|looking|seek|seeking|want|wants|wanting|hope|hoping|aim|aiming|goal|interested)\b/i.test(t);
const SEEK_WORDS = new Set(["look", "seek", "want", "hop", "hope", "aim", "goal", "interest", "role", "position"].map(stem));

/** A duty, project or skill: one thing the student said holds all of it; joined things must each be something they said, in full. */
export function supported(line: string, said: Clause[]): boolean {
  if (isForeign(line) || line.includes(REMOVED)) return false;
  const all = factWords(line), facts = usable(line, said).filter((c) => c.mood === "fact");
  if (!all.length) return false;
  if (facts.some((c) => covers(all, c))) return true;
  const parts = pieces(line);
  if (parts.length < 2) return false;
  return parts.every((p, i) => facts.some((c) => covers(p, c) && (i === 0 || c.words.every((w) => p.some((x) => sameWord(x, w))))));
}
const STUDYING = ["study", "current", "progress"].map(stem);
/** A sentence about the student: every part of it comes from something they said, their SLIT course, or (only when it says they are looking) the job they want. */
function sentenceSupported(sentence: string, said: Clause[], wants: Clause[], courses: Clause[]): boolean {
  if (isForeign(sentence) || sentence.includes(REMOVED)) return false;
  const facts = [...usable(sentence, said).filter((c) => c.mood === "fact"), ...courses], wishes = [...wants, ...said.filter((c) => c.mood === "wish")];
  const parts = pieces(sentence);
  if (!parts.length) return false;
  const looking = seeks(sentence);
  // a course still in progress is never written as if it were finished
  const words = factWords(sentence), own = said.filter((c) => c.mood === "fact");
  if (!words.some((w) => STUDYING.includes(w)) && parts.some((p) => !own.some((c) => covers(p, c)) && courses.some((c) => c.words.includes(STUDYING[0]) && covers(p, c)))) return false;
  return parts.every((p) => {
    if (facts.some((c) => covers(p, c))) return true;
    const rest = p.filter((w) => !SEEK_WORDS.has(w));
    return looking && (!rest.length ? p.length > 0 && parts.length > 1 : wishes.some((c) => covers(rest, c)));
  });
}
const keepSentences = (text: string, ok: (s: string) => boolean, dropped: () => void) =>
  text.split(/(?<=[.!?])\s+|\n+/).map((s) => s.trim()).filter(Boolean).filter((s) => ok(s) || (dropped(), false)).join(" ");

const courseClauses = (ctx: CareerAiContext): Clause[] => ctx.courses.map((c) => ({ mood: "fact" as const, text: c.name, exact: true, // a course name has no spelling slips: "Carpentry" never supports "Carpenter"
  // rule-policy: technical career-guided 2026-12-23 owner (CAREER-GUIDED): truth check, permission and privacy steps and display; no configurable value.
  words: [...factWords(`${c.code} ${c.name} ${rtoWords("SLIT Skyline Institute Technology")} ${rtoZone().split("/").pop()?.replace(/_/g, " ")} vocational`), ...factWords(c.status === "completed" ? "completed graduate finished" : "student studying currently current progress")] }));
const LEVELS: [string, RegExp][] = [["Native", /native|mother tongue|first language/], ["Fluent", /fluent/], ["Good", /\bgood\b|\bwell\b/], ["Basic", /basic|little|\bbit\b/]];
const KINDS: Record<string, RegExp> = { full_time: /full.?time/, part_time: /part.?time/, casual: /casual/, overseas: /overseas|abroad|another country|\b(?:india|nepal|pakistan|bangladesh|sri lanka|china|vietnam|philippines|indonesia|dubai|uae|qatar|malaysia|singapore|fiji|kenya|colombia|brazil)\b/ };

const tidy = (t: string) => { const s = t.trim().replace(/\s+/g, " "); return s ? s[0].toUpperCase() + s.slice(1) : ""; };
const low = (t: string) => t.toLowerCase();
const join = (xs: string[]) => (xs.length < 2 ? xs.join("") : `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}`);
const lowerFirst = (t: string) => (/^(?:[A-Z][a-z]|A )/.test(t) ? t[0].toLowerCase() + t.slice(1) : t);

/** Short facts exactly as the student tapped or typed them (used when nothing written is left, and with "No thanks"). */
const shortAnswers = (answers: CareerAnswer[], topics: Topic[], mood?: "fact") => answers.filter((a) => topics.includes(topicOf(a)) && !isOrder(a.answer))
  .flatMap((a) => a.answer.split(/[;\n]+/)).map((x) => tidy(x)).filter((x) => x && !x.includes(REMOVED) && !isForeign(x) && x.split(" ").length <= 9
    && clausesOf(x).length > 0 && !NEGATIVE.test(plain(x)) && (!mood || clausesOf(x).every((c) => c.mood === mood))).filter((x, i, a) => a.findIndex((y) => low(y) === low(x)) === i);

/** About me from the facts alone: the SLIT course, the job wanted and when they can work. */
export function plainAbout(ctx: CareerAiContext, answers: CareerAnswer[]): string {
  const c = ctx.courses[0];
  const want = shortAnswers(answers, ["want"]).map(lowerFirst), when = shortAnswers(answers, ["when"]).map(lowerFirst);
  // rule-policy: technical career-guided 2026-12-23 owner (CAREER-GUIDED): truth check, permission and privacy steps and display; no configurable value.
  return [c ? (c.status === "completed" ? rtoWords(`Completed ${c.name} at SLIT.`) : rtoWords(`Currently studying ${c.name} at SLIT.`)) : "",
    want.length ? `Looking for ${join(want)}.` : "", when.length ? `Available ${join(when)}.` : ""].filter(Boolean).join(" ");
}
const plainHeadline = (ctx: CareerAiContext, skills: string[]) => {
  const c = ctx.courses[0];
  // rule-policy: technical career-guided 2026-12-23 owner (CAREER-GUIDED): truth check, permission and privacy steps and display; no configurable value.
  return [c ? (c.status === "completed" ? rtoWords(`Completed ${c.name} at SLIT`) : rtoWords(`Studying ${c.name} at SLIT`)) : rtoWords("SLIT student"), ...skills.slice(0, 2)].join(" | ").slice(0, 220);
};
const ownSkills = (p: CareerAiContext["profile"]) => (p.skills ?? []).filter((s) => !s.example && s.name.trim()).map((s) => s.name.trim());
const ownProjects = (p: CareerAiContext["profile"]) => (p.projects ?? []).filter((x) => !x.example && x.title.trim());
const addSkills = (own: string[], more: string[], max: number) => {
  const out = [...own], key = (s: string) => factWords(s).sort().join(" ") || low(s);
  for (const s of more) if (out.length < Math.max(max, own.length) && !out.some((x) => key(x) === key(s))) out.push(s);
  return out;
};

export type TruthResult = { draft: CareerDraft; removed: number; unread: string[] };

/**
 * The written text with every unsupported line taken out. `own` is the profile as saved (never shortened by the check: the student's own
 * skills and projects always stay). `removed` counts what was left out; `unread` names the questions answered in a language this check cannot read.
 */
export function truthfulDraft(draft: CareerDraft, ctx: CareerAiContext, rawAnswers: CareerAnswer[], own: CareerAiContext["profile"] = ctx.profile): TruthResult {
  const answers = rawAnswers.filter((a) => !isOrder(a.answer));
  let removed = 0;
  const no = () => { removed += 1; };
  const said = (...t: Topic[]) => answers.filter((a) => t.includes(topicOf(a))).flatMap((a) => clausesOf(a.answer));
  const p = ctx.profile, saved = (x: string | undefined) => clausesOf(x ?? "");
  const savedJobs = (p.work ?? []).map((w) => [...saved(w.role), ...saved(w.employer), ...saved(w.place), ...(w.example ? [] : saved(w.duties))]);
  const savedProjects = (p.projects ?? []).filter((x) => !x.example).map((x) => [...saved(x.title), ...saved(x.detail)]);
  const savedHelp = (p.volunteering ?? []).flatMap((v) => [...saved(v.role), ...saved(v.organisation), ...saved(v.detail)]);
  const savedAbout = p.about && !p.about.example ? saved(p.about.text) : [];
  const savedLicences = (p.licences ?? []).flatMap((l) => saved([l.name, l.detail].filter(Boolean).join(" ")));
  const savedLanguages = (p.languages ?? []).flatMap((l) => saved([l.name, l.level].filter(Boolean).join(" ")));
  const doing = [...said("work", "course", "strengths", "other"), ...savedJobs.flat(), ...savedProjects.flat(), ...savedHelp, ...savedAbout, ...ownSkills(p).flatMap(saved)];
  const everything = [...doing, ...said("licences", "languages", "when"), ...savedLicences, ...savedLanguages, ...(p.education ?? []).flatMap((e) => saved([e.title, e.place, e.years].filter(Boolean).join(" ")))];
  const wants: Clause[] = said("want").map((c) => ({ ...c, mood: "wish" }));
  const courses = courseClauses(ctx);
  const okLine = (list: Clause[]) => (l: string) => supported(l, list) || (no(), false);
  const dutyLines = (duties: string, list: Clause[]) => duties.split("\n").map((x) => x.replace(/^[-•*\s]+/, "").trim()).filter(Boolean).filter(okLine(list)).join("\n");

  // skills: the student's own first, then new ones they said
  const skills = addSkills(ownSkills(own), [...draft.skills.filter((s) => ownSkills(p).some((x) => low(x) === low(s)) || okLine(doing)(s)), ...shortAnswers(answers, ["strengths"], "fact")], 10);

  // projects: their own stay (reworded only when the new words are supported by that same project), then new ones from the course answers
  const projects = ownProjects(own).map((x) => ({ title: x.title, detail: x.detail ?? "" }));
  const taken = new Set<number>();
  const courseSaid = said("course");
  for (const d of draft.projects) {
    const at = savedProjects.findIndex((s, i) => !taken.has(i) && supported(d.title, s));
    const list = at >= 0 ? savedProjects[at] : courseSaid;
    const title = supported(d.title, list) ? d.title : "";
    const detail = keepSentences(d.detail, (s) => supported(s, list), no);
    if (!title) no();
    if (at >= 0) { taken.add(at); if (title && detail) projects[at] = { title, detail }; }
    else if (title || detail) projects.push({ title: title || "Course practice", detail });
  }

  // duties of jobs already saved: only from that job's own entry, or from an answer that names it
  const work = draft.work.map((w) => {
    const job = (p.work ?? [])[w.index];
    const name = factWords([job?.role, job?.employer].filter(Boolean).join(" "));
    const named = answers.filter((a) => topicOf(a) === "work").flatMap((a) => a.answer.split(/[.;\n]+/)).filter((s) => name.length && factWords(s).some((x) => name.includes(x))).flatMap(clausesOf);
    return { index: w.index, duties: dutyLines(w.duties, [...(savedJobs[w.index] ?? []), ...named]) };
  }).filter((w) => w.duties);

  // new jobs: title, place and dates in the student's words; each job only from the sentences that name it
  const workText = answers.filter((a) => ["work", "other"].includes(topicOf(a)));
  const newWork: CareerNewJob[] = [];
  for (const j of draft.newWork) {
    const allSaid = workText.flatMap((a) => clausesOf(a.answer));
    const role = supported(j.role, allSaid) ? j.role : "";
    const words = factWords(role);
    // rule-policy: technical career-guided 2026-12-23 owner (CAREER-GUIDED): truth check, permission and privacy steps and display; no configurable value.
    const mine = draft.newWork.length < 2 ? workText.map((a) => a.answer)
      : words.length ? workText.flatMap((a) => a.answer.split(/[.;\n]+/)).filter((s) => { const x = factWords(s); return words.every((r) => x.some((y) => sameWord(r, y))); }) : [];
    // rule-policy: technical career-guided 2026-12-23 owner (CAREER-GUIDED): truth check, permission and privacy steps and display; no configurable value.
    const list = mine.flatMap(clausesOf), text = plain(mine.join(" ; "));
    const part = (v: string) => { if (!v) return ""; if (supported(v, list.map((c) => ({ ...c, exact: true })))) return v; no(); return ""; };
    const date = (v: string) => { if (!v) return ""; if (/^(?:now|present|current)$/i.test(v)) return /\b(?:now|current|currently|present|still|today)\b/.test(text) ? "Now" : (no(), "");
      const have = list.flatMap((c) => c.words); return factWords(v).length && factWords(v).every((w) => have.includes(w)) ? v : (no(), ""); };
    const duties = dutyLines(j.duties, list);
    if (!role) no();
    if (!role && !duties) continue;
    newWork.push({ role, employer: part(j.employer), place: part(j.place), from: date(j.from), to: date(j.to), kind: j.kind && KINDS[j.kind].test(text) ? j.kind : "", duties });
  }

  const licenceSaid = [...said("licences", "work", "course", "other")];
  const licences = draft.licences.filter((l) => okLine(licenceSaid)(l.name)).map((l) => {
    const from = licenceSaid.filter((c) => c.mood === "fact" && covers(factWords(l.name), c));
    return { name: l.name, detail: l.detail && supported(l.detail, from) ? l.detail : "" };
  });
  const languageAnswers = [...answers.filter((a) => topicOf(a) === "languages").map((a) => a.answer), ...answers.filter((a) => topicOf(a) !== "languages" && /\b(?:speak|language)/i.test(a.answer)).map((a) => a.answer)];
  const languageSaid = languageAnswers.flatMap(clausesOf);
  // the level comes from the student's words ("a little Hindi" = Basic), never from the AI
  const weak = ["little", "basic"].map(stem);
  const languages = draft.languages.map((l) => ({ name: l.name, from: isForeign(l.name) || !factWords(l.name).length ? [] : languageSaid.filter((c) => c.mood === "fact" && covers(factWords(l.name), c, weak)) }))
    .filter((l) => l.from.length > 0 || (no(), false)).map((l) => {
      const text = l.from.map((c) => plain(c.text)).join(" ");
      return { name: l.name, level: [...LEVELS].reverse().find(([, re]) => re.test(text))?.[0] ?? "" };
    });

  const okSentence = (s: string) => sentenceSupported(s, everything, wants, courses);
  const about = keepSentences(draft.about, okSentence, no) || plainAbout(ctx, answers);
  const liSkills = draft.linkedin.skills.filter((s) => skills.some((x) => low(x) === low(s)) || okLine(doing)(s));
  const headline = draft.linkedin.headline.split("|").map((x) => x.trim()).filter(Boolean).filter((x) => okSentence(x) || (no(), false)).join(" | ");
  const linkedin = { headline: headline || plainHeadline(ctx, skills), about: keepSentences(draft.linkedin.about, okSentence, no) || about, skills: liSkills.length ? liSkills : skills.slice(0, 10) };
  return { draft: { about, skills, projects, work, newWork, licences, languages, linkedin }, removed, unread: answers.filter((a) => isForeign(a.answer)).map((a) => a.question) };
}

/** "No thanks": the same resume parts from the student's own words, with nothing sent anywhere. */
export function draftWithoutAi(ctx: CareerAiContext, rawAnswers: CareerAnswer[]): CareerDraft {
  const answers = rawAnswers.filter((a) => !isOrder(a.answer));
  const of = (t: Topic) => answers.filter((a) => topicOf(a) === t).flatMap((a) => a.answer.split(/[;\n]+/)).map(tidy).filter((x) => x && !clausesOf(x).every((c) => c.mood === "wish") && clausesOf(x).length > 0 && !NEGATIVE.test(plain(x)));
  const known = (list: { name: string }[] | undefined, n: string) => (list ?? []).some((x) => low(x.name.trim()) === low(n));
  const short = (x: string) => x.split(" ").length <= 9;
  const course = of("course"), workSaid = of("work");
  const skills = addSkills(ownSkills(ctx.profile), [...course.filter(short), ...of("strengths").filter(short)], 10);
  const told = course.filter((x) => !short(x));
  const projects = [...ownProjects(ctx.profile).map((x) => ({ title: x.title, detail: x.detail ?? "" })), ...(told.length ? [{ title: "Course practice", detail: told.join(". ") }] : [])];
  const about = (!ctx.profile.about?.example && ctx.profile.about?.text) || plainAbout(ctx, answers);
  return { about, skills, projects, work: [],
    // the student types each job's title before it can be saved
    newWork: workSaid.length ? [{ role: "", employer: "", place: "", from: "", to: "", kind: "", duties: workSaid.join("\n") }] : [],
    licences: of("licences").filter((n) => !known(ctx.profile.licences, n)).slice(0, 6).map((name) => ({ name, detail: "" })),
    languages: of("languages").map((n) => n.replace(/ only$/i, "")).filter((n) => !known(ctx.profile.languages, n)).slice(0, 8).map((name) => ({ name, level: "" })),
    linkedin: { headline: plainHeadline(ctx, skills), about, skills: skills.slice(0, 10) } };
}
