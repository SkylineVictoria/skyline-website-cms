import { brandText } from "@/lib/brandText";
import { titleFromGender } from "@/pages/agency/lib/wizardFinish";
import type { ReactNode } from "react";
import type { Bot, Choice } from "@/components/assistant/AssistantShell";
import DocumentReadingState from "@/components/shared/application-form/DocumentReadingState";
import { parseDay } from "@/lib/assistant/words";
import { countries } from "@/data/applicationForms";
import { optionsOf } from "@/pages/agency/lib/wizardFinish";
import { AVETMISS_ASKS, BASIC_ASKS, auAddressProblem, blank, groupOf, isAu, matchCountry, missingAvetmiss, missingBasics, optionLabel, parseAuAddress, parseOverseasAddress, questionsLeft, schoolYearProblem, splitContact, type Ask, type Values } from "@/lib/assistant/newApplication";
import { avetmissMissingField } from "@/pages/agency/lib/wizardFinish";
import { loadAvetmissCodes, type AvetmissCode } from "@/lib/avetmissCodes";
import { formatAddress, searchAddress, type AddressPick } from "@/lib/addressSearch";
import { WIZARD_STEPS, wizardExtractionState } from "@/pages/agency/lib/wizardConfig";
import { formatExtractionCandidates } from "@/pages/agency/lib/documentExtraction";
import { classifyDocument, guessDocumentType } from "@/pages/agency/lib/bulkDocuments";
import { openIntakes, type OpenIntake } from "@/pages/agency/lib/intakes";
import { prereqStartText } from "@/pages/agency/lib/shownStart";
import { supabase } from "@/pages/admin/lib/supabase";
import {
  avetmissCheckAnswers, createStudentDraft, findAgentByProfile, findStudentByEmail, getApplication, queryApplications, listApplicationDocuments, listInstitutionCourses, pickableCourses,
  saveWizardDraft, sendApplicationInvitation, uploadApplicationDocument, INVITE_SMS_LABEL,
} from "@/pages/agency/lib/portalApplications";
import { DOCUMENT_ACCEPT } from "../../../supabase/functions/_shared/validation/person";
import { normalizePhone, phoneProblem } from "../../../supabase/functions/_shared/validation/phone";

// LOGI-NEW-APPLICATION (owner 2026-12-11: "Add student and application should first all user to upload all docs once uploaded ask
// basic missing info only and submit app for agent"): the agent's new student and application as a chat. (1) the student's email
// right after the name (LOGI-EMAIL-FIRST, owner 2026-12-14: "we must first ask email than docs"), which creates the student and the
// draft (portal_start_student_draft); (2) all the documents at once (each file's document found by document-classify, else by its
// name, else one tap); (3) the files go into the application
// through the same checked upload as the wizard and are read by the document reader, which fills empty answers; (4) only the basic
// answers still empty are asked (name, date of birth, gender, mobile, nationality, country of birth, passport, address, emergency
// contact), then the course and the start date; (5) "Send to the student": the agent's submit (student-application-invite). Only the
// student signs and submits (portal_submit_v2). LOGI-AVETMISS (owner 2026-12-11): Logi also asks every AVETMISS and study answer the
// submit needs (AVETMISS_ASKS) and checks them with avetmiss_check_answers before Send, so nothing mandatory is left; the student
// only checks, adds the USI and declarations, signs and submits. LOGI-EMAIL-ON-FILE: an email already on record is said before
// anything is made (find_student_by_email): the agent's own student is shown with their applications (a new application is
// started for that student only when the agent taps it); another agency's student or another role's email is refused.
// Every answer is saved as it is given (portal_wizard_save; the database checks it); the draft is also open in the wizard.
// rule-policy: technical logi-new-application 2026-12-11 owner (LOGI-NEW-APPLICATION): the chat steps and the basic answers asked; required answers stay with the database.

const READ_KEYS = new Set(["first_name", "middle_name", "last_name", "dob", "gender", "title", "nationality", "citizenship", "birth_country", "place_of_birth", "passport_number", "passport_expiry"]);
const countryList = () => (optionsOf("nationality").length ? optionsOf("nationality") : countries);
const DOC_STEPS = WIZARD_STEPS.filter((s) => ["passport", "visa", "english", "academic", "licence"].includes(s.id));
const DOC_CHOICES: Choice[] = DOC_STEPS.map((s) => ({ label: s.title, value: s.id }));
// rule-policy: technical logi-avetmiss 2026-12-11 owner (LOGI-AVETMISS): what is left for the student after Logi (USI, declarations, signature); no configurable value.
const READY_NOTE = "Every required answer is in. Sending it asks the student to check everything, add their USI, sign and submit.";
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const isoDate = (v: string, today: Date) => parseDay(v, today) ?? (/^\d{4}-\d{2}-\d{2}$/.test(v.trim()) ? v.trim() : null);

export function startNewApplicationFlow(bot: Bot, profileId: string | null, appPath: (id: string) => string) {
  let files: File[] = [];
  let applicationId = "";
  let email = "";
  let firstName = "";
  let lastName = "";
  let announced = false;
  const reuse = new Set<string>();
  const manual = new Set<string>();
  const who = (v: Values) => String(v.first_name ?? "").trim() || firstName || "the student";
  // LOGI-NAME-FIRST (owner 2026-12-11: "We must ask student first name and last name before processing"): the name comes first, so
  // every document is checked against the student it is for and the agent's spelling is kept (the reader fills empty answers only).
  const NAME_OK = /^[\p{L}][\p{L}\p{M} .'’-]{0,59}$/u;
  const askFirst = () => bot.ask({
    prompt: <p>Let&rsquo;s add the student. What is their <b>first (given) name</b>, as on the passport?</p>, placeholder: "e.g. Priya",
    onAnswer: (v) => { const n = v.trim(); if (!NAME_OK.test(n)) { bot.say(<p>Type the first name in letters (up to 60).</p>); askFirst(); return; } firstName = n; askLast(); },
  });
  const askLast = () => bot.ask({
    prompt: <p>And their <b>last (family) name</b>?</p>, placeholder: "e.g. Sharma",
    onAnswer: (v) => { const n = v.trim(); if (!NAME_OK.test(n)) { bot.say(<p>Type the last name in letters (up to 60).</p>); askLast(); return; } lastName = n; askEmail(); },
  });
  const askStart = () => bot.ask({ prompt: <p>Thanks. Now upload <b>all</b> of {firstName}&rsquo;s documents at once: passport, visa (if any), English test, academic documents. I&rsquo;ll scan them and only ask what&rsquo;s missing.</p>,
    input: "files", accept: DOCUMENT_ACCEPT, onFiles: async (chosen) => { files = chosen; await uploadAll(files, () => afterUpload(false)); }, onAnswer: () => undefined });
  // The scanner shown while a file is uploaded and read (the application form's own), with where it is in the batch.
  const scanning = (label: string, file: File | null, phase: "uploading" | "processing", n?: string) => bot.working(
    <div data-testid="assistant-scanning"><DocumentReadingState filename={label} file={file} phase={phase}
      footer={<span>{n ? `${n} · ` : ""}Please wait, this takes a few seconds per document.</span>} /></div>);

  const askFiles = (lead: string, more: boolean) => bot.ask({
    prompt: <p>{lead}</p>, input: "files", accept: DOCUMENT_ACCEPT, skippable: more,
    onFiles: async (chosen) => { await uploadAll(chosen, () => afterUpload(more)); },
    onAnswer: async () => { await afterUpload(true); },
  });

  const askEmail = () => bot.ask({
    prompt: <p>What is {firstName}&rsquo;s email address? {firstName} signs in with it to check and sign the application.</p>,
    placeholder: "student@example.com",
    onAnswer: (v) => takeEmail(v),
  });
  // rule-policy: technical logi-avetmiss 2026-12-11 owner (LOGI-EMAIL-ON-FILE): an email already on record is said before anything is made; no configurable value.
  const appLine = (a: { reference: string; status: string; courses?: Array<{ code?: string }> }) => `${a.reference || "Application"} · ${a.courses?.[0]?.code ?? "no course"} · ${a.status.replace(/_/g, " ")}`;
  const takeEmail = async (v: string) => {
      const address = v.trim().toLowerCase();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address)) { bot.say(<p>That doesn&rsquo;t look like an email.</p>); askEmail(); return; }
      const agent = profileId ? await findAgentByProfile(profileId).catch(() => null) : null;
      if (!agent) { bot.say(<p>I couldn&rsquo;t find your consultant record. {bot.link("/agency/applications/new?add=1", "Use the full form instead")}</p>); return; }
      // rule-policy: technical logi-avetmiss 2026-12-11 owner (LOGI-EMAIL-ON-FILE): an email already on record is said before anything is made; no configurable value.
      const onFile = await findStudentByEmail(address).catch(() => null);
      if (onFile?.status === "taken") { bot.say(<p data-testid="assistant-email-taken">{address} already belongs to a student another agency looks after. Type another email.</p>); askEmail(); return; }
      // rule-policy: technical logi-avetmiss 2026-12-11 owner (LOGI-EMAIL-ON-FILE): an email already on record is said before anything is made; no configurable value.
      if (onFile?.status === "in_use") { bot.say(<p data-testid="assistant-email-taken">{onFile.message}</p>); askEmail(); return; }
      if (onFile?.status === "student" && !reuse.has(address)) {
        // rule-policy: technical logi-avetmiss 2026-12-11 owner (LOGI-EMAIL-ON-FILE): an email already on record is said before anything is made; no configurable value.
        const apps = await queryApplications({ search: address, limit: 5 }).then((r) => r.rows).catch(() => []);
        bot.ask({
          prompt: <div data-testid="assistant-email-on-file"><p><b>{onFile.fullName || address}</b> ({address}) is already on record{apps.length ? <> with {apps.length} application{apps.length === 1 ? "" : "s"}:</> : "."}</p>
            {apps.length ? <ul className="mt-1 list-disc pl-5">{apps.map((a) => <li key={a.id}>{bot.link(appPath(a.id), appLine(a))}</li>)}</ul> : null}
            <p className="mt-1">Start another application for them, or use a different email?</p></div>,
          input: "none", chips: [
            { label: `New application for ${onFile.fullName || "this student"}`, value: "new", testid: "assistant-email-reuse", primary: true },
            { label: "Use another email", value: "other", testid: "assistant-email-other" }],
          onAnswer: async (c) => { if (c === "new") { reuse.add(address); await takeEmail(address); return; } askEmail(); },
        });
        return;
      }
      try {
        applicationId = await createStudentDraft(address, agent.id, crypto.randomUUID());
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        bot.say(<p>{/already exists/i.test(msg) ? <>A student with {address} is already on record. Find them with &ldquo;student {address}&rdquo; and start their application, or type another email.</> : msg}</p>);
        askEmail();
        return;
      }
      email = address;
      // the name typed first, saved before the documents are read (the reader then leaves it as typed)
      await saveWizardDraft(applicationId, { values: { first_name: firstName, last_name: lastName } })
        .catch((e) => bot.say(<p>I couldn&rsquo;t keep that name ({e instanceof Error ? e.message : String(e)}); I&rsquo;ll ask it again after the documents.</p>));
      askStart();
  };

  // Each file goes to the document it is (document-classify, else its name); a file neither can tell is asked with one tap after the
  // others are in. `then` runs once every file is handled.
  const uploadAll = async (chosen: File[], then: () => Promise<void>) => {
    bot.say(<p data-testid="assistant-uploading">Scanning {chosen.length} file{chosen.length === 1 ? "" : "s"}…</p>);
    const unknown: File[] = [];
    for (const [i, file] of chosen.entries()) {
      scanning(file.name, file, "uploading", `File ${i + 1} of ${chosen.length}`);
      const step = await classifyDocument(applicationId, file).then((r) => r.step).catch(() => "") || guessDocumentType(file.name);
      if (!DOC_STEPS.some((s) => s.id === step)) { unknown.push(file); continue; }
      await uploadOne(file, step);
    }
    const askOne = async (rest: File[]): Promise<void> => {
      const [file, ...more] = rest;
      if (!file) { await then(); return; }
      bot.ask({ prompt: <p>Which document is <b>{file.name}</b>?</p>, input: "none", chips: DOC_CHOICES.map((c) => ({ ...c, testid: `assistant-doc-${c.value}` })), skippable: true,
        onAnswer: async (stepId) => { if (stepId) await uploadOne(file, stepId); await askOne(more); } });
    };
    bot.working(null);
    await askOne(unknown);
  };
  const uploadOne = async (file: File, stepId: string) => {
    const step = DOC_STEPS.find((s) => s.id === stepId)!;
    try {
      await uploadApplicationDocument({
        applicationId, category: step.category, file,
        // rule-policy: technical logi-new-application 2026-12-11 owner (LOGI-NEW-APPLICATION): the reader queue's own status shape, as the wizard writes it.
        metadata: { kind: step.id, extraction: { extracted: {}, confirmed: {}, status: "queued", source: { engine: "openai-responses", parser: "document-extraction-v1", queuedAt: new Date().toISOString() } } },
      });
      bot.say(<p data-testid="assistant-uploaded" className="flex items-start gap-1.5"><i className="ri-checkbox-circle-fill mt-0.5 text-green-600" aria-hidden="true" /><span><span className="font-medium">{file.name}</span> <span className="text-foreground-500">→</span> {step.title}</span></p>);
    } catch (e) {
      bot.say(<p className="text-red-800" data-testid="assistant-upload-refused">{file.name} was not added: {e instanceof Error ? e.message : String(e)}</p>);
    }
  };

  // The reader fills empty answers from the documents; wait for it (up to a minute), then ask what is still missing.
  const afterUpload = async (again: boolean) => {
    if (!again) {
      bot.say(<p>Reading the documents…</p>);
      for (let i = 0; i < 20; i++) {
        const docs = await listApplicationDocuments(applicationId).catch(() => []);
        const left = docs.filter((d) => ["queued", "processing"].includes(wizardExtractionState(d.metadata).state));
        if (!left.length) break;
        scanning(left.length === 1 ? "1 document" : `${left.length} documents`, null, "processing", `${docs.length - left.length} of ${docs.length} read`);
        await wait(3000);
      }
      bot.working(null);
    }
    const docs = await listApplicationDocuments(applicationId).catch(() => []);
    const has = (cat: string) => docs.some((d) => d.category === cat && d.isCurrent !== false);
    // rule-policy: technical logi-new-application 2026-12-11 owner (LOGI-NEW-APPLICATION): the wizard's own required documents; a visa is optional before arrival.
    const missingDocs = DOC_STEPS.filter((s) => s.required && s.id !== "visa" && !has(s.category)).map((s) => s.title);
    if (missingDocs.length && !again) { askFiles(`Still missing: ${missingDocs.join(", ")}. Add them now, or skip (the student can add them when they sign).`, true); return; }
    await askNext();
  };

  const save = async (patch: Values) => { await saveWizardDraft(applicationId, { values: patch }); };

  const askNext = async (): Promise<void> => {
    const app = await getApplication(applicationId);
    const values = ((app?.data?.values ?? {}) as Values);
    // Answers that follow from others, set without asking; and what the reader read on each document, for answers still empty
    // (the reader fills them on the server too; it never replaces a given answer, nor does this).
    const auto: Values = {};
    const docs = await listApplicationDocuments(applicationId).catch(() => []);
    for (const d of docs) {
      const read = formatExtractionCandidates((d.metadata?.extraction as { extracted?: Record<string, string> } | undefined)?.extracted);
      for (const [k, val] of Object.entries(read)) if (READ_KEYS.has(k) && blank(values[k]) && blank(auto[k]) && !blank(val)) auto[k] = val;
    }
    const m = { ...values, ...auto };
    if (blank(m.confirm_email) && !blank(m.email)) auto.confirm_email = m.email;
    if (blank(m.citizenship) && !blank(m.nationality)) auto.citizenship = m.nationality;
    if (blank(m.title) && titleFromGender(String(m.gender ?? ""))) auto.title = titleFromGender(String(m.gender ?? ""));
    if (blank(m.au_country) && isAu(m)) auto.au_country = "Australia";
    // One refused value (the database checks each) must not drop the others: save one by one, keep what was accepted.
    const kept: Values = {};
    for (const [k, val] of Object.entries(auto)) { try { await save({ [k]: val }); kept[k] = val; } catch { /* asked below */ } }
    const now = { ...values, ...kept };
    const next = missingBasics(now)[0] ?? missingAvetmiss(now)[0];
    if (!announced) {
      announced = true;
      const left = questionsLeft(now) + (app?.courses?.[0]?.code ? 0 : 1);
      bot.say(<p data-testid="assistant-left">{left ? <>I&rsquo;ve read the documents. Just {left} quick question{left === 1 ? "" : "s"} to finish {who(now)}&rsquo;s application.</> : <>I&rsquo;ve read the documents and have everything I need.</>}</p>);
    }
    if (!next) { await askCourse(app?.courses?.[0]?.code ? now : null); return; }
    const group = groupOf(next.name);
    if (group === "au" && !manual.has("au")) { askAuAddress(now); return; }
    if (group === "ov" && !manual.has("ov")) { askOvAddress(now); return; }
    if (group === "ec" && !manual.has("ec") && blank(now.ec_name) && blank(now.ec_phone)) { askContact(now); return; }
    await askField(next, now);
  };

  // A whole address in one answer: the address search (Geoscape) offers the matches to tap; without it, the typed line is read;
  // anything still missing is then asked part by part.
  const askAuAddress = (values: Values) => bot.ask({
    prompt: <p>What is {who(values)}&rsquo;s home address in Australia?<span className="block text-xs text-foreground-500">Type it in one line, e.g. 12 Smith St, Melbourne VIC 3000</span></p>,
    placeholder: "Street, suburb, state, postcode",
    chips: [{ label: "Answer it part by part", value: "\u0000parts", testid: "assistant-address-parts" }],
    onAnswer: async (v) => {
      if (v === "\u0000parts") { manual.add("au"); await askNext(); return; }
      const typed = v.trim();
      if (typed.length < 4) { bot.say(<p>Please type the address.</p>); askAuAddress(values); return; }
      const ctl = new AbortController();
      const timer = window.setTimeout(() => ctl.abort(), 8000);
      const found = await searchAddress(typed, ctl.signal).catch(() => ({ kind: "unavailable" as const }));
      window.clearTimeout(timer);
      const picks = found.kind === "ok" ? found.suggestions.slice(0, 5) : [];
      const parsed = parseAuAddress(typed);
      const keep = async (parts: Record<string, string>) => {
        try { await save(parts); } catch (e) { bot.say(<p>{e instanceof Error ? e.message : String(e)}</p>); manual.add("au"); }
        await askNext();
      };
      const fromPick = (p: AddressPick) => ({ au_street: p.line, au_line2: p.line2, au_suburb: p.suburb, au_state: p.state, au_zip: p.postcode });
      if (picks.length) {
        bot.ask({ prompt: <p>Which one is it?</p>, input: "none", skippable: false,
          chips: [...picks.map((p, i) => ({ label: formatAddress(p), value: String(i), testid: "assistant-address-pick" })), { label: "None of these", value: "none", testid: "assistant-address-none" }],
          onAnswer: async (i) => {
            if (i !== "none") { await keep(fromPick(picks[Number(i)])); return; }
            const bad = auAddressProblem(typed);
            if (!bad && parsed) { await keep({ ...parsed, au_line2: "" }); return; }
            bot.say(<p data-testid="assistant-address-problem">{bad}</p>); askAuAddress(values);
          } });
        return;
      }
      const bad = auAddressProblem(typed);
      if (!bad && parsed) { await keep({ ...parsed, au_line2: "" }); return; }
      bot.say(<p data-testid="assistant-address-problem">{bad}</p>); askAuAddress(values);
    },
  });
  const askOvAddress = (values: Values) => bot.ask({
    prompt: <p>What is {who(values)}&rsquo;s home address?<span className="block text-xs text-foreground-500">Type it in one line: street, city, state, postcode, e.g. 21 MG Road, Pune, Maharashtra, 411001</span></p>,
    placeholder: "Street, city, state, postcode",
    onAnswer: async (v) => {
      const parsed = parseOverseasAddress(v);
      if (!parsed) { bot.say(<p>Let&rsquo;s do it in parts.</p>); manual.add("ov"); await askNext(); return; }
      try { await save(parsed); } catch (e) { bot.say(<p>{e instanceof Error ? e.message : String(e)}</p>); }
      manual.add("ov"); await askNext();
    },
  });
  const askContact = (values: Values) => bot.ask({
    prompt: <p>{brandText("Who should Skyline call in an emergency for")} {who(values)}?<span className="block text-xs text-foreground-500">Their full name and phone, e.g. Ravi Sharma +91 98765 43210</span></p>,
    placeholder: "Name and phone",
    onAnswer: async (v) => {
      const { name, phone } = splitContact(v);
      const parts: Values = {};
      if (name && /\p{L}/u.test(name)) parts.ec_name = name;
      const p = phone ? normalizePhone(phone) : null;
      if (p) parts.ec_phone = p; else if (phone) bot.say(<p>{phoneProblem(phone, "any")}</p>);
      if (Object.keys(parts).length) { try { await save(parts); } catch (e) { bot.say(<p>{e instanceof Error ? e.message : String(e)}</p>); } }
      manual.add("ec"); await askNext();
    },
  });

  const askField = async (a: Ask, values: Values, after: () => Promise<void> = askNext): Promise<void> => {
    const today = new Date();
    const retry = (msg: string) => { bot.say(<p>{msg}</p>); void askField(a, values, after); };
    const keep = async (patch: Values) => {
      try { await save(patch); } catch (e) { retry(e instanceof Error ? e.message : String(e)); return; }
      await after();
    };
    const store = (value: string) => keep({ [a.name]: value });
    const prompt = <p>{a.q ? a.q(who(values)) : a.question ?? `What is ${a.label}?`}{a.hint ? <span className="block text-xs text-foreground-500">{a.hint}</span> : null}</p>;
    if (a.kind === "choice") {
      const options = a.options ?? optionsOf(a.name);
      bot.ask({ prompt, input: "none", chips: options.map((o) => ({ label: a.labels?.[o] ?? optionLabel(o), value: o, testid: `assistant-opt-${a.name}` })), onAnswer: store });
      return;
    }
    if (a.kind === "year") {
      bot.ask({ prompt, placeholder: a.hint ?? "", onAnswer: async (v) => { const bad = schoolYearProblem(v, values.dob); if (bad) { retry(bad); return; } await store(v.trim()); } });
      return;
    }
    // awaited: the chat stays busy until the question is shown (an answer typed meanwhile is not taken as a new request)
    if (a.kind === "language" || a.kind === "code" || a.kind === "codes" || a.kind === "prior") { await askCoded(a, values, prompt, keep, retry); return; }
    if (a.kind === "country") {
      const same = (a.name === "birth_country" || a.name === "ov_country") && !blank(values.nationality) ? [{ label: `${String(values.nationality)} (same as nationality)`, value: String(values.nationality) }] : [];
      bot.ask({ prompt, chips: same, placeholder: "Type the country",
        onAnswer: async (v) => {
          const hits = matchCountry(v, countryList());
          if (hits.length === 1) { await store(hits[0]); return; }
          if (!hits.length) { retry(`I don't know the country "${v}". Type it again.`); return; }
          bot.ask({ prompt: <p>Which one?</p>, input: "none", chips: hits.map((h) => ({ label: h, value: h })), onAnswer: store });
        } });
      return;
    }
    bot.ask({ prompt, placeholder: a.hint ?? "",
      onAnswer: async (v) => {
        if (!v.trim()) { retry("Please type it."); return; }
        // rule-policy: technical logi-checks 2026-12-14 owner (LOGI-CHECKS): each typed answer is checked before it is saved; no configurable value.
        const bad = a.check?.(v, values);
        if (bad) { retry(bad); return; }
        if (a.kind === "date") { const d = isoDate(v, today); if (!d) { retry("Type the date like 14/03/1998."); return; } await store(d); return; }
        if (a.kind === "phone") {
          // rule-policy: technical logi-checks 2026-12-14 owner (LOGI-CHECKS: "put proper validation for phone number"): the student's mobile must be a mobile (the shared phone check); no configurable value.
          const kind = a.name === "mobile" ? "mobile" : "any";
          const bad = phoneProblem(v.trim(), kind);
          const p = bad ? null : normalizePhone(v.trim());
          if (!p) { retry(bad || "That number doesn't look right. Add the country code if it isn't Australian, e.g. +91 98765 43210."); return; }
          await store(p); return;
        }
        await store(v.trim());
      } });
  };

  // AVETMISS answers picked from avetmiss_codes (the code is saved, its label shown), as the wizard does.
  const askCoded = async (a: Ask, values: Values, prompt: ReactNode, keep: (patch: Values) => Promise<void>, retry: (msg: string) => void) => {
    const codes = await loadAvetmissCodes().catch(() => ({} as Record<string, AvetmissCode[]>));
    const list = (set: string) => (codes[set] ?? []).filter((c) => c.is_active);
    const chip = (c: AvetmissCode, testid: string) => ({ label: c.label, value: c.code, testid });
    if (!list(a.codeSet ?? (a.kind === "language" ? "language" : a.kind === "prior" ? "prior_education" : "")).length) {
      bot.say(<p>I couldn&rsquo;t load the AVETMISS list for {a.label}. {bot.link(appPath(applicationId), "Answer it in the application")}</p>); return;
    }
    if (a.kind === "code") { bot.ask({ prompt, input: "none", chips: list(a.codeSet!).map((c) => chip(c, `assistant-code-${a.name}`)), onAnswer: (code) => keep({ [a.name]: code }) }); return; }
    if (a.kind === "language") {
      // rule-policy: technical logi-avetmiss 2026-12-11 owner (LOGI-AVETMISS): English (1201) is the other answer; the code goes to language_code, its name to language_other, as the wizard saves them.
      const langs = list("language").filter((c) => c.code !== "1201");
      bot.ask({ prompt, placeholder: a.hint ?? "", onAnswer: async (v) => {
        const t = v.trim().toLowerCase();
        const exact = langs.filter((c) => c.label.toLowerCase() === t);
        const hits = exact.length ? exact : langs.filter((c) => c.label.toLowerCase().includes(t)).slice(0, 8);
        const pick = (code: string) => { const c = langs.find((x) => x.code === code)!; return keep({ language_code: c.code, language_other: c.label }); };
        if (!t || !hits.length) { retry(`I don't know the language "${v}". Type it again.`); return; }
        if (hits.length === 1) { await pick(hits[0].code); return; }
        bot.ask({ prompt: <p>Which one?</p>, input: "none", chips: hits.map((c) => chip(c, "assistant-language")), onAnswer: pick });
      } });
      return;
    }
    if (a.kind === "codes") {
      const picked = new Set(String(values[a.name] ?? "").split(",").map((c) => c.trim()).filter(Boolean));
      const round = (lead: ReactNode) => bot.ask({ prompt: lead, input: "none",
        chips: [...list(a.codeSet!).filter((c) => !picked.has(c.code)).map((c) => chip(c, `assistant-code-${a.name}`)),
          ...(picked.size ? [{ label: "Done", value: "", testid: "assistant-codes-done", primary: true }] : [])],
        onAnswer: async (code) => {
          if (code) { picked.add(code); round(<p>Added. Any other type? Tap it, or Done.</p>); return; }
          await keep({ [a.name]: [...picked].join(",") });
        } });
      round(prompt);
      return;
    }
    // prior qualifications: the level, then where it was completed; another one or done
    const rows = (() => { try { const r = JSON.parse(String(values.prior_education || "[]")); return Array.isArray(r) ? r as Array<Record<string, string>> : []; } catch { return []; } })();
    const askLevel = (lead: ReactNode) => bot.ask({ prompt: lead, input: "none", chips: list("prior_education").map((c) => chip(c, "assistant-prior-level")),
      onAnswer: (code) => bot.ask({ prompt: <p>Where was it completed?</p>, input: "none", chips: list("prior_education_recognition").map((c) => chip(c, "assistant-prior-where")),
        onAnswer: async (rec) => {
          if (rows.some((r) => r.code === code && r.recognition === rec)) { retry("That qualification is already listed."); return; }
          rows.push({ code, recognition: rec, name: "" });
          bot.ask({ prompt: <p>Any other qualification?</p>, input: "none",
            chips: [{ label: "No, that's all", value: "no", testid: "assistant-prior-done", primary: true }, { label: "Add another", value: "yes", testid: "assistant-prior-more" }],
            onAnswer: async (more) => { if (more === "yes") { askLevel(<p>Pick its level.</p>); return; } await keep({ prior_education: JSON.stringify(rows) }); } });
        } }) });
    askLevel(prompt);
  };

  const askCourse = async (done: Values | null) => {
    if (done) { await finish(); return; }
    const courses = pickableCourses(await listInstitutionCourses());
    if (!courses.length) { bot.say(<p>No course is open for applications right now. {bot.link(appPath(applicationId), "Open the application")}</p>); return; }
    bot.ask({
      prompt: <p>Which course is {firstName || "the student"} applying for?</p>, input: "none", chips: courses.map((c) => ({ label: `${c.code} - ${c.title}`, value: c.courseId, testid: "assistant-course" })),
      onAnswer: async (courseId) => {
        const course = courses.find((c) => c.courseId === courseId)!;
        // START-SHOWN-FIRST-DAY (owner 2026-12-18): a start that begins with a PreReq run is offered and saved as the wizard does: the run
        // leading into the Regular start (prereq_join_date) with it, shown as its first day; a start with no run on a side that has runs is not offered.
        // rule-policy: technical prereq-start-shown 2026-12-18 owner (START-SHOWN-FIRST-DAY): the runs come from the database; no configurable value.
        const [allIntakes, runs] = await Promise.all([
          openIntakes(courseId).catch(() => [] as OpenIntake[]),
          supabase.rpc("student_start_options", { p_course: courseId }).then(({ data, error }) =>
            (error ? [] : ((data ?? []) as { side: string; date: string; prereq: boolean; classesFrom: string }[])).filter((x) => x.prereq)),
        ]);
        const runFor = (i: OpenIntake) => runs.find((r) => r.side === i.studyLoad && r.classesFrom === (i.joinDate ?? i.startDate));
        const intakes = allIntakes.filter((i) => !i.prereqFirst && (!runs.some((r) => r.side === i.studyLoad) || Boolean(runFor(i))));
        const choose = async (i: OpenIntake | null) => {
          await saveWizardDraft(applicationId, {
            values: { courses_of_interest: [`${course.code} - ${course.title}`], preferred_intake: i?.display ?? "", intake_join_date: i?.joinDate ?? "", prereq_join_date: (i && runFor(i)?.date) ?? "" },
            courses: [{ ...course, intakeId: i?.id ?? undefined }],
            wizard: { courseChoice: `${course.code} - ${course.title}`, intakeChoice: i?.id ?? "", intakeLabel: i?.display ?? "", intakeJoin: i?.joinDate ?? "" },
          });
          await finish();
        };
        if (!intakes.length) { bot.say(<p>{course.code} {brandText("has no start date open yet; the student or Skyline picks it later.")}</p>); await choose(null); return; }
        bot.ask({ prompt: <p>When would {firstName || "the student"} like to start?</p>, input: "none", chips: intakes.slice(0, 8).map((i, n) => { const r = runFor(i); return { label: r ? prereqStartText(r.date, i.joinDate ?? i.startDate) : i.display, value: String(n), testid: "assistant-intake" }; }),
          onAnswer: (n) => choose(intakes[Number(n)]) });
      },
    });
  };

  const finish = async () => {
    const app = await getApplication(applicationId);
    const v = ((app?.data?.values ?? {}) as Values);
    // the database's own AVETMISS check: nothing mandatory may be left (an answer it refuses is asked again)
    const check = await avetmissCheckAnswers(v, null).catch(() => null);
    if (check) {
      const asks = [...BASIC_ASKS, ...AVETMISS_ASKS];
      const flagged = [...Object.keys(check.fieldErrors), ...check.missingInAnswers.map(avetmissMissingField)].map((f) => asks.find((a) => a.name === f)).find(Boolean);
      if (flagged) {
        const why = check.fieldErrors[flagged.name];
        if (why) bot.say(<p>{why}</p>);
        await askField(flagged, v, finish);
        return;
      }
      const other = check.missingInAnswers.filter((m) => !asks.some((a) => a.name === avetmissMissingField(m)));
      if (other.length) { bot.say(<p data-testid="assistant-app-missing">Still needed before sending: {other.join(", ")}. {bot.link(appPath(applicationId), "Answer them in the application")}</p>); return; }
    }
    const docs = await listApplicationDocuments(applicationId).catch(() => []);
    bot.ask({
      prompt: <div data-testid="assistant-app-ready"><p>Ready. <b>{[v.first_name, v.last_name].filter(Boolean).join(" ") || email}</b>
        {app?.courses?.[0] ? ` · ${app.courses[0].code}` : ""}{v.preferred_intake ? ` · starts ${String(v.preferred_intake)}` : ""} · {docs.length} document{docs.length === 1 ? "" : "s"}.</p>
        <p className="mt-1 text-xs text-foreground-600">{READY_NOTE} {bot.link(appPath(applicationId), "Review it first")}</p></div>,
      input: "none", chips: [{ label: "Send to the student to sign", value: "send", testid: "assistant-app-send", primary: true }],
      onAnswer: async () => {
        const sms = await sendApplicationInvitation(applicationId, undefined, true);
        bot.say(<p data-testid="assistant-app-sent">Sent to {email || app?.studentEmail}. {INVITE_SMS_LABEL[sms]} {bot.link(appPath(applicationId), "Open the application")}</p>);
      },
    });
  };

  askFirst();
}
