// EMAIL-WIZARD (owner 2026-12-29: "Email can't follow same wizard like forms"): an email has its own steps, not the document / form
// wizard (no letterhead, no "Letter of Offer"): Who gets it -> What it is (a searchable email name and its subject line) -> Write it (the AI
// writes three drafts at once, shown as they arrive in an inbox; pick one, ask for changes in words, or start blank) -> the draft opens
// for review. Nothing is published here: approval stays where it is.
// rule-policy: technical email-wizard 2026-12-29 owner (EMAIL-WIZARD): the steps of the email wizard; display only, the server checks every step.
import { useEffect, useMemo, useRef, useState } from "react";
import Drawer from "@/components/ui/Drawer";
import Wizard, { type WizardStep } from "@/components/ui/Wizard";
import { useWizardDraft } from "@/lib/wizardDraft";
import { aiWrite, type HtmlOption } from "@/lib/studioAi";
import { loadCatalogue } from "@/lib/studioTemplates";
import { compliance } from "@/lib/studioCompliance";
import { newId, type TemplateContent, type Variable } from "@/lib/studioAssembly";
import { studio, studioRel, type StudioItem } from "@/lib/studioApi";
import { sanitizeRichHtml } from "../../../../supabase/functions/_shared/rich-html";

const FIELD = "mt-1 block w-full rounded-md border border-background-300 px-3 py-2 text-sm";
type Who = "student" | "agent" | "staff";
const WHO: Array<[Who, string, string]> = [["student", "A student", "ri-graduation-cap-line"], ["agent", "An agent", "ri-briefcase-4-line"], ["staff", "A staff member", "ri-user-star-line"]];
// common emails offered as you type; any other name can be typed
// rule-policy: technical email-wizard 2026-12-29 owner (EMAIL-WIZARD): the email names offered per audience; display only.
const COMMON: Record<Who, string[]> = {
  student: ["Application received", "Documents needed", "Offer sent", "Welcome to the college", "Enrolment confirmed", "Payment reminder", "Payment received", "Class timetable", "Attendance warning", "Course progress warning", "Assessment result", "Resubmission reminder", "Certificate ready", "Deferral approved", "Leave approved", "Request received"],
  // rule-policy: technical email-wizard 2026-12-29 owner (EMAIL-WIZARD): email wizard fields and limits; display only.
  agent: ["New application received", "Offer issued to your student", "Student enrolled", "Documents needed from your student", "Commission paid", "Agent agreement renewal", "Student at risk"],
  staff: ["Welcome to the team", "Sign-in invitation", "Timesheet reminder", "Leave approved", "Marking assigned", "Class change", "Document to sign"],
};
// the fields the AI may use for each audience (the catalogue's names, as the email prints them)
const FIELDS: Record<Who, RegExp> = {
  student: /^(student_(first_name|full_name|family_name|email|id)|course_(name|code|code_and_name|start_date|end_date|campus|intake)|application_(reference|submitted_date)|enrolment_(start_date|end_date|campus)|organisation_(name|email|phone|website|rto_code|cricos_code))$/,
  agent: /^(agent_(name|email|agency)|agency_name|student_(full_name|id)|course_(name|code_and_name|start_date)|application_reference|organisation_(name|email|phone|website))$/,
  staff: /^(employee_(first_name|full_name|email|position|department|start_date|staff_number)|organisation_(name|email|phone|website))$/,
};
// a field the AI names in its own words, read as the catalogue's (student_name is student_full_name)
const known = (text: string, cat: Array<{ key: string }>) => {
  const have = new Set(cat.map((c) => local(c.key)));
  return text.replace(/\{\{\s*([a-z0-9_]+)\s*\}\}/g, (m, k: string) => { if (have.has(k)) return m;
    const alt = [k.replace(/_name$/, "_full_name"), k.replace(/^college_/, "organisation_"), k.replace(/^institute_/, "organisation_")].find((x) => have.has(x));
    return alt ? `{{${alt}}}` : m; });
};
const WHO_WORD: Record<Who, string> = { student: "a student", agent: "an education agent", staff: "a staff member" };
const plain = (h: string) => h.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();
const local = (key: string) => key.replace(/[^a-z0-9]+/g, "_");
// sample values for the inbox preview: the variable's own words in brackets
const shown = (html: string) => sanitizeRichHtml(html).replace(/\{\{\s*([a-z0-9_]+)\s*\}\}/g, (_m, k: string) => `<span style="background:#fef3c7;border-radius:3px;padding:0 3px">${k.replace(/_/g, " ")}</span>`);

export default function EmailWizard({ items, onClose, onMade }: { items: StudioItem[]; onClose: () => void; onMade: (id: string) => Promise<void> | void }) {
  const [a, set, clear, resumed] = useWizardDraft("studio-email-v3", { who: "" as Who | "", students: "", name: "", subject: "", about: "", html: "" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [listOpen, setListOpen] = useState(false);
  const name = a.name.trim();
  const taken = items.some((i) => i.kind === "email_template" && i.name.trim().toLowerCase() === name.toLowerCase());
  const suggestions = useMemo(() => {
    const have = new Set(items.filter((i) => i.kind === "email_template").map((i) => i.name.trim().toLowerCase()));
    const q = name.toLowerCase();
    return (a.who ? COMMON[a.who] : []).filter((n) => !have.has(n.toLowerCase()) && (!q || n.toLowerCase().includes(q))).slice(0, 8);
  }, [a.who, items, name]);
  const finish = async () => {
    setBusy(true); setError("");
    try {
      const catalogue = await loadCatalogue();
      const html = known(a.html.trim() ? a.html : "<p>Hello,</p><p>Write your email here.</p>", catalogue);
      const subject = known(a.subject.trim() || name, catalogue);
      // the {{fields}} it uses, taken from the catalogue so they fill in from the records
      const used = new Set([...`${subject} ${html}`.matchAll(/\{\{\s*([a-z0-9_]+)\s*\}\}/g)].map((m) => m[1]));
      // rule-policy: technical email-wizard 2026-12-29 owner (EMAIL-WIZARD): email wizard fields and limits; display only.
      // every {{field}} gets a variable: from the records when the catalogue has it, else typed in by hand when it is sent (the save refuses a field without one)
      const variables: Variable[] = [...used].map((k) => { const c = catalogue.find((d) => local(d.key) === k);
        // rule-policy: technical email-wizard 2026-12-29 owner (EMAIL-WIZARD): which fields an email may use and how each gets a variable; display only, the server checks every field.
        return c ? { id: newId(), key: k, label: c.label, type: c.type, source: { kind: "record", field: c.key }, required: true, missing: "block" } as Variable
          : { id: newId(), key: k, label: k.replace(/_/g, " ").replace(/^\w/, (x) => x.toUpperCase()), type: "text", source: { kind: "manual" }, required: true } as Variable; });
      const content = { title: name, variables, blocks: [{ type: "text", html, label: "Email" }], email: { subject, html } } as TemplateContent;
      const item = (await studio<{ item: string }>("create", { kind: "email_template", name, description: a.about.trim().slice(0, 1000), content })).item;
      await studioRel("set_scope", { item, doc_type: name });
      await compliance("context", { item, context: { for: a.who, ...(a.who === "student" && a.students ? { student_type: a.students } : {}) } });
      await studio("checkout", { item });
      clear();
      await onMade(item);
    } catch (e) { setError(e instanceof Error ? e.message : "It could not be made. Please try again."); } finally { setBusy(false); }
  };
  const card = (on: boolean) => `flex cursor-pointer items-center gap-2 rounded-lg border p-3 text-sm ${on ? "border-primary-500 bg-primary-50 font-semibold text-primary-900" : "border-background-300 hover:border-primary-300"}`;
  const steps: WizardStep[] = [
    { id: "who", title: "Who gets it", needs: a.who ? undefined : "Pick who gets this email", body: <>
      <p className="text-sm text-foreground-700">Who gets this email?</p>
      <div className="grid gap-2 sm:grid-cols-3" data-testid="email-wizard-who">{WHO.map(([id, label, icon]) => <button key={id} type="button" className={card(a.who === id)} onClick={() => set({ who: id, ...(id !== "student" ? { students: "" } : {}), ...(id !== a.who ? { html: "" } : {}) })} data-testid={`email-wizard-who-${id}`}><i className={`${icon} text-lg`} aria-hidden="true" />{label}</button>)}</div>
      {a.who === "student" ? <div className="flex flex-wrap gap-2 text-sm">{[["", "Any student"], ["international", "Overseas"], ["domestic", "Domestic"]].map(([v, l]) => <button key={v} type="button" className={`rounded-full border px-3 py-1 ${a.students === v ? "border-primary-500 bg-primary-50 text-primary-900" : "border-background-300"}`} onClick={() => set({ students: v })}>{l}</button>)}</div> : null}
    </> },
    // rule-policy: technical email-wizard 2026-12-29 owner (EMAIL-WIZARD): an email's name is unique among emails; display only, the server refuses a repeated name.
    { id: "what", title: "What it is", needs: name.length < 2 ? "Give the email a name" : taken ? `There is already an email called “${name}”` : undefined, body: <div className="space-y-3">
      <label className="relative block text-sm font-medium">Email name
        {/* // rule-policy: technical email-wizard 2026-12-29 owner (EMAIL-WIZARD): email wizard fields and limits; display only. */}
        <input className={FIELD} value={a.name} maxLength={120} placeholder="Type to search, e.g. Application received" autoFocus autoComplete="off"
          onChange={(e) => { const v = e.target.value; set({ name: v, html: "", ...(!a.subject || a.subject === a.name ? { subject: v } : {}) }); setListOpen(true); }} onFocus={() => setListOpen(true)} onBlur={() => setTimeout(() => setListOpen(false), 150)} data-testid="email-wizard-name" />
        {listOpen && suggestions.length ? <ul className="absolute z-20 mt-1 max-h-60 w-full overflow-y-auto rounded-md border border-background-200 bg-white py-1 font-normal shadow-lg" role="listbox" data-testid="email-wizard-name-list">
          {/* // rule-policy: technical email-wizard 2026-12-29 owner (EMAIL-WIZARD): email wizard fields and limits; display only. */}
          {suggestions.map((n) => <li key={n}><button type="button" className="block w-full px-3 py-1.5 text-left hover:bg-background-50" onMouseDown={(e) => { e.preventDefault(); set({ name: n, html: "", ...(!a.subject || a.subject === a.name ? { subject: n } : {}) }); setListOpen(false); }}>{n}</button></li>)}</ul> : null}
      </label>
      {taken ? <p className="text-xs text-amber-800">That name is taken: open the email you have, or give this one another name.</p> : null}
      {/* // rule-policy: technical email-wizard 2026-12-29 owner (EMAIL-WIZARD): email wizard fields and limits; display only. */}
      <label className="block text-sm font-medium">Subject line<input className={FIELD} value={a.subject} maxLength={200} placeholder="What the person sees in their inbox" onChange={(e) => set({ subject: e.target.value })} data-testid="email-wizard-subject" /></label>
      <label className="block text-sm font-medium">What should it tell them? <span className="font-normal text-foreground-500">(optional, helps the AI)</span>
        {/* // rule-policy: technical email-wizard 2026-12-29 owner (EMAIL-WIZARD): the size of the subject and of what the email tells; display only. */}
        <textarea className={FIELD} rows={3} maxLength={600} value={a.about} placeholder="e.g. We received their application, what happens next and how long it takes" onChange={(e) => set({ about: e.target.value, html: "" })} data-testid="email-wizard-about" /></label>
    </div> },
    { id: "write", title: "Write it", needs: plain(a.html) ? undefined : "Pick a draft or start blank", body: <EmailWriter who={a.who || "student"} name={name} about={a.about.trim()} subject={a.subject.trim() || name} html={a.html} onPick={(html) => set({ html })} /> },
  ];
  return <Drawer title="New email" onClose={onClose} testId="email-wizard">
    <Wizard steps={steps} finishLabel="Make the draft" busy={busy} onFinish={() => void finish()} onCancel={onClose} error={error} testId="wizard"
      notice={resumed ? <p className="rounded-md border border-sky-200 bg-sky-50 p-2 text-xs text-sky-950" data-testid="wizard-resumed">Your answers from earlier are back. <button type="button" className="underline" onClick={() => { clear(); set({ who: "", students: "", name: "", subject: "", about: "", html: "" }); }}>Start again</button></p> : null} />
  </Drawer>;
}

/** The AI writes three drafts as soon as the step opens (once per name); while it writes only the progress shows. */
function EmailWriter({ who, name, about, subject, html, onPick }: { who: Who; name: string; about: string; subject: string; html: string; onPick: (html: string) => void }) {
  const [options, setOptions] = useState<HtmlOption[]>([]);
  const [writing, setWriting] = useState(false);
  const [error, setError] = useState("");
  const [say, setSay] = useState("");
  const started = useRef("");
  const ask = async (change: string) => {
    // the variable names the AI may use: the catalogue's, as the email will print them
    // rule-policy: technical email-wizard 2026-12-29 owner (EMAIL-WIZARD): the email wizard's AI, change box and draft note; display only.
    const keys = (await loadCatalogue().catch(() => [])).map((c) => local(c.key)).filter((k) => FIELDS[who].test(k)).slice(0, 60);
    // rule-policy: technical email-wizard 2026-12-29 owner (EMAIL-WIZARD): what the AI is asked for an email; display only, a person reviews and approves it.
    return `A complete email to ${WHO_WORD[who]}, subject "${subject}": ${name}.${about ? ` It tells them: ${about}.` : ""}${change ? ` Change: ${change}.` : ""} Greeting, short clear paragraphs, what to do next, sign-off from the college. No subject line in the body. Placeholders only from: ${keys.join(", ")}.`.slice(0, 1000);
  };
  const write = (change = "") => {
    setWriting(true); setError("");
    void ask(change).then((q) => aiWrite("email_component", q, change ? html : ""))
      .then((o) => { if (o.length) { setOptions(o); if (!html || change) onPick(o[0].html); if (change) setSay(""); } else setError("The AI gave no draft this time."); })
      .catch((e) => setError(e instanceof Error ? e.message : "The AI could not write it just now."))
      .finally(() => setWriting(false));
  };
  useEffect(() => {
    if (!name || started.current === name || plain(html)) return;
    started.current = name;
    write();
  // eslint-disable-next-line react-hooks/exhaustive-deps -- once per name
  }, [name]);
  if (writing && !options.length) return <div className="flex items-center gap-2 rounded-md border border-background-200 bg-background-50 p-4 text-sm text-foreground-700" data-testid="email-wizard-writing">
    <i className="ri-loader-4-line animate-spin text-lg" aria-hidden="true" />The AI is writing “{name}” for {WHO_WORD[who]}…</div>;
  const bar = "rounded-full border px-3 py-1 text-sm";
  return <div className="space-y-3" data-testid="email-wizard-write">
    <div className="flex flex-wrap items-center gap-2">
      {options.map((o, i) => <button key={i} type="button" disabled={writing} className={`${bar} ${o.html === html ? "border-primary-500 bg-primary-50 font-semibold text-primary-900" : "border-background-300 hover:border-primary-300"}`} onClick={() => onPick(o.html)} data-testid="email-wizard-draft">{o.name || `Draft ${i + 1}`}</button>)}
      <button type="button" disabled={writing} className={`${bar} border-background-300 hover:border-primary-300`} onClick={() => write()} data-testid="email-wizard-more"><i className="ri-sparkling-2-line mr-1" aria-hidden="true" />{options.length ? "Write 3 more" : "Write with AI"}</button>
      <button type="button" disabled={writing} className={`${bar} border-background-300 hover:border-primary-300`} onClick={() => onPick("<p>Hello,</p><p>Write your email here.</p><p>Kind regards,</p>")} data-testid="email-wizard-blank">Start blank</button>
    </div>
    {error ? <p className="text-sm text-red-700">{error}</p> : null}
    {plain(html) ? <div className="overflow-hidden rounded-lg border border-background-200 bg-white shadow-sm" data-testid="email-wizard-preview">
      <div className="border-b border-background-200 bg-background-50 px-4 py-2 text-xs text-foreground-600"><p><span className="font-semibold text-foreground-800">To:</span> {WHO_WORD[who]}</p><p><span className="font-semibold text-foreground-800">Subject:</span> {subject}</p></div>
      <div className="studio-html px-4 py-3 text-sm" dangerouslySetInnerHTML={{ __html: shown(html) }} /></div> : null}
    {plain(html) ? <div className="flex gap-2">
      {/* // rule-policy: technical email-wizard 2026-12-29 owner (EMAIL-WIZARD): the email wizard's AI, change box and draft note; display only. */}
      <input className="block w-full rounded-md border border-background-300 px-3 py-2 text-sm" value={say} maxLength={300} disabled={writing} placeholder="Tell the AI what to change, e.g. make it shorter and friendlier" onChange={(e) => setSay(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && say.trim().length >= 3) write(say.trim()); }} data-testid="email-wizard-say" />
      <button type="button" disabled={writing || say.trim().length < 3} className="shrink-0 rounded-md bg-primary-600 px-3 py-2 text-sm font-medium text-white disabled:opacity-50" onClick={() => write(say.trim())} data-testid="email-wizard-change">{writing ? "Changing…" : "Change it"}</button></div> : null}
    {/* // rule-policy: technical email-wizard 2026-12-29 owner (EMAIL-WIZARD): the email wizard's AI, change box and draft note; display only. */}
    <p className="text-xs text-foreground-500">Highlighted words fill in from the records when the email is sent. It opens as a draft to review; nothing is sent or published until it is approved.</p>
  </div>;
}
