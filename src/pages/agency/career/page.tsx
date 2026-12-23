import { useCallback, useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import Drawer from "@/components/ui/Drawer";
import LoadingState from "@/components/ui/LoadingState";
import { useDataChanged } from "@/lib/liveData";
import PdfDrawer from "@/components/certificates/PdfDrawer";
import { RESUME_DESIGNS, buildResumePdf, type ResumeDesign } from "@/lib/resumePdf";
import {
  WORK_KIND_LABEL, applyDraft, careerMine, careerSave, careerWrite, contactLines, examplesFor, examplesLeft, isTradeStudent,
  type CareerDraft, type CareerMine, type DraftPart, type CareerProfile, type CareerReferee, type SkylineFacts,
} from "@/lib/careerProfile";

/**
 * CAREER-BUILDER A (owner 2026-12-23): Career builder in the student portal, step A: "My details", the career profile entered once and
 * used by the resume, the cover letter and LinkedIn. Each part opens in a drawer (?open=<part>). Skyline fills in the name, contact
 * details and SLIT courses; editing here never changes the official student record. Example wording is marked and must be edited
 * before a download. CAREER-WRITER (owner 2026-12-23): Skyline writes the text (?open=write) and the student approves it; three resume designs
 * to download; LinkedIn text to copy; an admin in Switch view may edit (logged).
 */
type Part = "contact" | "about" | "skills" | "education" | "projects" | "work" | "licences" | "volunteering" | "languages" | "referees";
const PARTS: { id: Part; label: string }[] = [
  { id: "contact", label: "Contact details" }, { id: "about", label: "About me" }, { id: "skills", label: "Skills" },
  { id: "education", label: "Education" }, { id: "projects", label: "Course projects" }, { id: "work", label: "Work experience" },
  { id: "licences", label: "Licences and tickets" }, { id: "volunteering", label: "Volunteering" }, { id: "languages", label: "Languages" },
  { id: "referees", label: "Referees" },
];
const words = (t: string | undefined) => (t ?? "").trim().split(/\s+/).filter(Boolean).length;
const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;

function summary(part: Part, p: CareerProfile, s: SkylineFacts): { text: string; done: boolean; warn?: boolean } {
  switch (part) {
    case "contact": { const c = contactLines(p, s); return { text: p.contact && Object.values(p.contact).some(Boolean) ? "Checked by you" : "From Skyline", done: !!c.name && (!!c.email || !!c.mobile) }; }
    case "about": return p.about?.example ? { text: "Example wording: make it yours", done: false, warn: true } : { text: p.about?.text ? plural(words(p.about.text), "word") : "Not added yet", done: !!p.about?.text };
    case "skills": return (p.skills ?? []).some((x) => x.example) ? { text: "Example skills: check each one", done: false, warn: true } : { text: p.skills?.length ? `${p.skills.length} added` : "Not added yet", done: !!p.skills?.length };
    case "education": { const c = s.courses[0]; return { text: c ? c.name : (p.education?.length ? `${p.education.length} added` : "Not added yet"), done: !!c || !!p.education?.length }; }
    case "projects": return (p.projects ?? []).some((x) => x.example) ? { text: "Example project: describe your own", done: false, warn: true } : { text: p.projects?.length ? `${p.projects.length} added` : "Optional", done: !!p.projects?.length };
    case "work": return (p.work ?? []).some((x) => x.example) ? { text: "Example wording: make it yours", done: false, warn: true } : { text: p.work?.length ? plural(p.work.length, "job") : "Part-time, casual and overseas work count", done: !!p.work?.length };
    case "licences": return { text: p.licences?.length ? `${p.licences.length} added` : "Optional", done: !!p.licences?.length };
    case "volunteering": return { text: p.volunteering?.length ? `${p.volunteering.length} added` : "Optional", done: !!p.volunteering?.length };
    case "languages": return { text: p.languages?.length ? `${p.languages.length} added` : "Optional", done: !!p.languages?.length };
    case "referees": return { text: p.referees?.people?.length ? plural(p.referees.people.length, "referee") : "Available on request", done: true };
  }
}

export default function CareerBuilderPage() {
  const [params, setParams] = useSearchParams();
  const [data, setData] = useState<CareerMine | null>(null);
  const [error, setError] = useState("");
  const load = useCallback(async () => {
    try { setData(await careerMine()); setError(""); }
    catch (e) { setError(e instanceof Error ? e.message : "Your career builder could not be loaded."); }
  }, []);
  useEffect(() => { void load(); }, [load]);
  useDataChanged(load);
  const open = params.get("open") as Part | "write" | null;
  const setOpen = (id: Part | "write" | null) => setParams((p) => { const n = new URLSearchParams(p); if (id) n.set("open", id); else n.delete("open"); return n; }, { replace: true });
  const readOnly = !!data?.readOnly;
  const left = data ? examplesLeft(data.profile) : [];

  return (
    <div className="mx-auto max-w-2xl space-y-4 p-3 sm:p-6">
      <div>
        <h1 className="text-2xl font-bold text-foreground-900">Career builder</h1>
        {/* // rule-policy: technical career-writer 2026-12-23 owner (CAREER-WRITER): career builder writing, resume and LinkedIn steps and display; no configurable value. */}
        <p className="mt-1 text-[15px] text-foreground-700">Skyline writes your resume and LinkedIn from your SLIT course. You check it, approve it and download.</p>
      </div>
      {error ? <p role="alert" className="rounded-xl bg-red-50 p-4 text-[15px] text-red-800">{error} <button type="button" className="font-semibold underline" onClick={() => void load()}>Try again</button></p> : null}
      {!data && !error ? <LoadingState variant="panel" label="Loading your details" /> : null}
      {data ? (
        <>
          {!readOnly ? (
            <div className="rounded-2xl bg-primary-600 p-4 text-white shadow-sm" data-testid="career-write-card">
              <p className="text-lg font-semibold">{data.profile.about?.text ? "Want Skyline to rewrite it?" : "Let Skyline write it for you"}</p>
              {/* // rule-policy: technical career-writer 2026-12-23 owner (CAREER-WRITER): career builder writing, resume and LinkedIn steps and display; no configurable value. */}
              <p className="mt-1 text-[15px] text-white/90">About me, skills, course projects, work duties and your LinkedIn profile, in about 20 seconds. You approve each part.</p>
              <button type="button" onClick={() => setOpen("write")} data-testid="career-write-open" className="mt-3 min-h-[48px] w-full rounded-xl bg-white font-semibold text-primary-800">Let Skyline write it</button>
            </div>
          ) : null}
          {/* // rule-policy: technical career-writer 2026-12-23 owner (CAREER-WRITER): career builder writing, resume and LinkedIn steps and display; no configurable value. */}
          <ResumeSection mine={data} readOnly={readOnly} onSaved={load} onWrite={() => setOpen("write")} />
          {/* // rule-policy: technical career-writer 2026-12-23 owner (CAREER-WRITER): career builder writing, resume and LinkedIn steps and display; no configurable value. */}
          <LinkedInSection mine={data} readOnly={readOnly} onWrite={() => setOpen("write")} />
          {/* // rule-policy: technical career-builder 2026-12-23 owner (CAREER-BUILDER): career profile steps, words and display; no configurable value. */}
          <section aria-labelledby="mine-h" className="space-y-2">
            {/* // rule-policy: technical career-builder 2026-12-23 owner (CAREER-BUILDER): career profile steps, words and display; no configurable value. */}
            <h2 id="mine-h" className="text-lg font-semibold text-foreground-900">My details</h2>
            <ul className="divide-y divide-background-200 rounded-2xl bg-white px-4 shadow-sm" data-testid="career-parts">
              {PARTS.map((part) => {
                const s = summary(part.id, data.profile, data.skyline);
                return (
                  <li key={part.id}>
                    <button type="button" onClick={() => setOpen(part.id)} data-testid={`career-part-${part.id}`}
                      className="flex min-h-[64px] w-full items-center justify-between gap-3 py-2 text-left">
                      <span className="min-w-0">
                        <span className="block text-base font-semibold text-foreground-900">{part.label}</span>
                        <span className={`block text-sm ${s.warn ? "font-medium text-amber-800" : "text-foreground-600"}`}>{s.text}</span>
                      </span>
                      {s.warn ? <span className="shrink-0 text-[15px] font-semibold text-amber-800">Edit</span>
                        : s.done ? <i className="ri-check-line shrink-0 text-xl text-primary-700" aria-label="Done" />
                        : <span className="shrink-0 text-[15px] font-semibold text-primary-700">Add</span>}
                    </button>
                  </li>
                );
              })}
            </ul>
            {left.length ? <p className="rounded-xl bg-amber-50 p-3 text-sm text-amber-900" data-testid="career-examples-left">Example wording is still in: {left.join(", ")}. Change it to your own words before you download a resume or letter.</p> : null}
            {data.switchView ? <p className="text-sm text-foreground-600">You are editing for this student in Switch view. Every change is logged with your name.</p> : null}
            <p className="text-sm text-foreground-600">Private to you. Changing these never changes your official SLIT record.</p>
          </section>
        </>
      ) : null}
      {/* // rule-policy: technical career-writer 2026-12-23 owner (CAREER-WRITER): career builder writing, resume and LinkedIn steps and display; no configurable value. */}
      {data && open === "write" ? <WriteDrawer mine={data} onClose={() => setOpen(null)} onSaved={async () => { await load(); setOpen(null); }} /> : null}
      {data && open && PARTS.some((p) => p.id === open) ? (
        <PartDrawer part={open as Part} mine={data} readOnly={readOnly} onClose={() => setOpen(null)}
          onSaved={async () => { await load(); setOpen(null); }} />
      ) : null}
    </div>
  );
}

// ---------------------------------------------------------------- drawers
type Field = { key: string; label: string; kind?: "text" | "textarea" | "select"; options?: [string, string][]; placeholder?: string; hint?: string };
const FIELDS: Partial<Record<Part, Field[]>> = {
  projects: [{ key: "title", label: "Project" }, { key: "detail", label: "What you did", kind: "textarea" }],
  work: [{ key: "role", label: "Job title" }, { key: "employer", label: "Employer" }, { key: "place", label: "Suburb or country" },
    { key: "kind", label: "Type of work", kind: "select", options: Object.entries(WORK_KIND_LABEL) as [string, string][] },
    { key: "from", label: "From", placeholder: "e.g. Mar 2025" }, { key: "to", label: "To", placeholder: "e.g. Now" },
    { key: "duties", label: "What you did", kind: "textarea", hint: "One task per line works best." }],
  education: [{ key: "title", label: "Course or school" }, { key: "place", label: "Where" }, { key: "years", label: "Years", placeholder: "e.g. 2019 to 2021" }, { key: "note", label: "Note (optional)" }],
  licences: [{ key: "name", label: "Licence or ticket", placeholder: "e.g. Driver licence, forklift licence" }, { key: "detail", label: "Detail (optional)", placeholder: "e.g. Class C, current" }],
  volunteering: [{ key: "role", label: "Role" }, { key: "organisation", label: "Organisation" }, { key: "from", label: "From" }, { key: "to", label: "To" }, { key: "detail", label: "What you did", kind: "textarea" }],
  languages: [{ key: "name", label: "Language" }, { key: "level", label: "How well", kind: "select", options: [["", "Choose"], ["Native", "Native"], ["Fluent", "Fluent"], ["Good", "Good"], ["Basic", "Basic"]] }],
};
const BLANK: Partial<Record<Part, Record<string, string>>> = {
  projects: { title: "", detail: "" }, work: { role: "", employer: "", place: "", kind: "part_time", from: "", to: "", duties: "" },
  education: { title: "", place: "", years: "", note: "" }, licences: { name: "", detail: "" },
  volunteering: { role: "", organisation: "", from: "", to: "", detail: "" }, languages: { name: "", level: "" },
};
const input = "mt-1 w-full rounded-lg border border-background-300 bg-white p-2.5 text-[15px] disabled:bg-background-50";

function PartDrawer({ part, mine, readOnly, onClose, onSaved }: { part: Part; mine: CareerMine; readOnly: boolean; onClose: () => void; onSaved: () => Promise<void> }) {
  const label = PARTS.find((p) => p.id === part)!.label;
  const [draft, setDraft] = useState<CareerProfile>(() => structuredClone(mine.profile));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const ex = useMemo(() => examplesFor(mine.skyline), [mine.skyline]);
  const save = async () => {
    setBusy(true); setError("");
    try { await careerSave(draft); await onSaved(); }
    catch (e) { setError(e instanceof Error ? e.message : "Your changes could not be saved."); setBusy(false); }
  };
  const set = (patch: Partial<CareerProfile>) => setDraft((d) => ({ ...d, ...patch }));

  return (
    <Drawer title={label} onClose={onClose} width="narrow" testId={`career-drawer-${part}`}>
      <div className="space-y-4 py-4 text-[15px] text-foreground-800">
        {/* // rule-policy: technical career-builder 2026-12-23 owner (CAREER-BUILDER): career profile steps, words and display; no configurable value. */}
        {part === "contact" ? <ContactEditor draft={draft} sky={mine.skyline} set={set} readOnly={readOnly} /> : null}
        {part === "about" ? (
          <div className="space-y-2">
            <p className="text-sm text-foreground-600">Two or three sentences: who you are, what you are good at and the work you want.</p>
            {draft.about?.example ? <ExampleNote /> : null}
            <label className="block font-medium">About me
              {/* // rule-policy: technical career-builder 2026-12-23 owner (CAREER-BUILDER): career profile steps, words and display; no configurable value. */}
              <textarea value={draft.about?.text ?? ""} disabled={readOnly} rows={6} maxLength={1200} className={input} data-testid="career-about"
                onChange={(e) => set({ about: { text: e.target.value, example: draft.about?.example && e.target.value === ex.about ? true : undefined } })} /></label>
            <p className="text-sm text-foreground-600">{words(draft.about?.text)} words · 30 to 60 is a good length.</p>
            {!readOnly ? <button type="button" className="min-h-[44px] rounded-lg border border-background-300 px-3 font-semibold" data-testid="career-example-about"
              onClick={() => set({ about: { text: ex.about, example: true } })}>Use example wording for {ex.course}</button> : null}
          </div>
        ) : null}
        {part === "skills" ? <SkillsEditor draft={draft} set={set} readOnly={readOnly} examples={ex.skills} /> : null}
        {/* // rule-policy: technical career-builder 2026-12-23 owner (CAREER-BUILDER): career profile steps, words and display; no configurable value. */}
        {part === "education" ? <EducationEditor draft={draft} sky={mine.skyline} set={set} readOnly={readOnly} /> : null}
        {part === "referees" ? <RefereesEditor draft={draft} set={set} readOnly={readOnly} /> : null}
        {FIELDS[part] && part !== "education" ? (
          <>
            {part === "work" ? <p className="rounded-lg bg-background-50 p-3 text-sm">Part-time, casual, volunteer and overseas work all count. So do family businesses and work experience placements.</p> : null}
            <ListEditor part={part} items={(draft[part] as Record<string, unknown>[] | undefined) ?? []} readOnly={readOnly}
              onChange={(items) => set({ [part]: items } as Partial<CareerProfile>)}
              example={part === "projects" ? { title: ex.project.title, detail: ex.project.detail, example: true }
                : part === "work" ? { role: "", employer: "", place: "", kind: "part_time", from: "", to: "", duties: ex.duty, example: true } : undefined} />
          </>
        ) : null}
        {error ? <p role="alert" className="text-red-700">{error}</p> : null}
        {!readOnly ? <button type="button" disabled={busy} onClick={() => void save()} data-testid="career-save"
          className="min-h-[48px] w-full rounded-xl bg-primary-600 font-semibold text-white disabled:opacity-50">{busy ? "Saving…" : "Save"}</button> : null}
      </div>
    </Drawer>
  );
}

function ExampleNote() {
  return <p className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900" data-testid="career-example-note"><span className="font-semibold">Example wording.</span> Change it to describe you before you download anything.</p>;
}

function ContactEditor({ draft, sky, set, readOnly }: { draft: CareerProfile; sky: SkylineFacts; set: (p: Partial<CareerProfile>) => void; readOnly: boolean }) {
  const c = draft.contact ?? {};
  const put = (patch: Partial<NonNullable<CareerProfile["contact"]>>) => set({ contact: { ...c, ...patch } });
  const rows: { key: "name" | "email" | "mobile" | "suburb"; label: string; hide?: "hideEmail" | "hideMobile" | "hideSuburb" }[] = [
    { key: "name", label: "Name" }, { key: "email", label: "Email", hide: "hideEmail" }, { key: "mobile", label: "Mobile", hide: "hideMobile" }, { key: "suburb", label: "Suburb", hide: "hideSuburb" },
  ];
  return (
    <div className="space-y-3">
      <p className="text-sm text-foreground-600">Filled in from Skyline. Change them here for your resume only: your SLIT record stays as it is.</p>
      {rows.map((r) => (
        <div key={r.key}>
          <label className="block font-medium">{r.label}
            {/* // rule-policy: technical career-builder 2026-12-23 owner (CAREER-BUILDER): career profile steps, words and display; no configurable value. */}
            <input value={c[r.key] ?? sky.contact[r.key] ?? ""} placeholder={sky.contact[r.key] ? "" : "Not in Skyline"} disabled={readOnly} maxLength={200} className={input}
              onChange={(e) => put({ [r.key]: e.target.value })} data-testid={`career-contact-${r.key}`} /></label>
          {r.hide ? <label className="mt-1 flex min-h-[36px] items-center gap-2 text-sm"><input type="checkbox" disabled={readOnly} checked={!c[r.hide]} onChange={(e) => put({ [r.hide!]: !e.target.checked })} /> Show on my resume</label> : null}
        </div>
      ))}
      <label className="block font-medium">LinkedIn address (optional)
        {/* // rule-policy: technical career-builder 2026-12-23 owner (CAREER-BUILDER): career profile steps, words and display; no configurable value. */}
        <input value={c.linkedin ?? ""} disabled={readOnly} maxLength={200} placeholder="linkedin.com/in/your-name" className={input} onChange={(e) => put({ linkedin: e.target.value })} /></label>
      <p className="text-sm text-foreground-600">Your date of birth, visa, passport, USI, gender and nationality are never put on a resume.</p>
    </div>
  );
}

function SkillsEditor({ draft, set, readOnly, examples }: { draft: CareerProfile; set: (p: Partial<CareerProfile>) => void; readOnly: boolean; examples: string[] }) {
  const skills = draft.skills ?? [];
  const [name, setName] = useState("");
  const add = () => { if (!name.trim()) return; set({ skills: [...skills, { name: name.trim() }] }); setName(""); };
  return (
    <div className="space-y-3">
      <p className="text-sm text-foreground-600">Add only skills you really have. Six to ten is plenty.</p>
      {skills.some((s) => s.example) ? <ExampleNote /> : null}
      <ul className="space-y-2" data-testid="career-skills">
        {skills.map((s, i) => (
          <li key={i} className="flex items-center gap-2">
            {/* // rule-policy: technical career-builder 2026-12-23 owner (CAREER-BUILDER): career profile steps, words and display; no configurable value. */}
            <input value={s.name} disabled={readOnly} maxLength={120} aria-label={`Skill ${i + 1}`}
              className={`${input} mt-0 ${s.example ? "border-amber-400 bg-amber-50" : ""}`}
              onChange={(e) => set({ skills: skills.map((x, j) => (j === i ? { name: e.target.value } : x)) })} />
            {s.example && !readOnly ? <button type="button" className="min-h-[44px] shrink-0 rounded-lg border border-background-300 px-2 text-sm font-semibold" onClick={() => set({ skills: skills.map((x, j) => (j === i ? { name: x.name } : x)) })}>I have this</button> : null}
            {!readOnly ? <button type="button" aria-label={`Remove ${s.name || "skill"}`} className="min-h-[44px] min-w-[44px] shrink-0 rounded-lg border border-background-300" onClick={() => set({ skills: skills.filter((_, j) => j !== i) })}><i className="ri-delete-bin-line" aria-hidden="true" /></button> : null}
          </li>
        ))}
      </ul>
      {!readOnly ? (
        <>
          <div className="flex gap-2">
            {/* // rule-policy: technical career-builder 2026-12-23 owner (CAREER-BUILDER): career profile steps, words and display; no configurable value. */}
            <input value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") add(); }} maxLength={120} placeholder="Type a skill" aria-label="New skill" className={`${input} mt-0`} />
            <button type="button" onClick={add} className="min-h-[44px] shrink-0 rounded-lg bg-foreground-900 px-4 font-semibold text-white">Add</button>
          </div>
          <button type="button" className="min-h-[44px] rounded-lg border border-background-300 px-3 font-semibold" data-testid="career-example-skills"
            onClick={() => set({ skills: [...skills, ...examples.filter((x) => !skills.some((s) => s.name === x)).map((x) => ({ name: x, example: true }))] })}>Add example skills for my course</button>
        </>
      ) : null}
    </div>
  );
}

function EducationEditor({ draft, sky, set, readOnly }: { draft: CareerProfile; sky: SkylineFacts; set: (p: Partial<CareerProfile>) => void; readOnly: boolean }) {
  const hidden = draft.hiddenCourses ?? [];
  return (
    <div className="space-y-4">
      <div className="space-y-2">
        <h3 className="font-semibold">At SLIT</h3>
        {!sky.courses.length ? <p className="text-sm text-foreground-600">No SLIT course yet.</p> : null}
        {sky.courses.map((c) => (
          // rule-policy: technical career-builder 2026-12-23 owner (CAREER-BUILDER): career profile steps, words and display; no configurable value.
          <div key={c.enrolmentId} className="rounded-xl border border-background-200 p-3" data-testid="career-slit-course">
            <p className="font-semibold">{c.code} {c.name}</p>
            {/* // rule-policy: technical career-builder 2026-12-23 owner (CAREER-BUILDER): career profile steps, words and display; no configurable value. */}
            <p className="text-sm text-foreground-700">{c.status === "completed" ? "Completed" : "In progress"} · {c.finishedUnits.length} of {c.unitsTotal} units finished</p>
            {c.finishedUnits.length ? (
              <details className="mt-1 text-sm"><summary className="cursor-pointer font-medium text-primary-700">Finished units</summary>
                <ul className="mt-1 list-disc pl-5">{c.finishedUnits.map((u) => <li key={u.code}>{u.code} {u.name}</li>)}</ul></details>
            ) : null}
            {/* // rule-policy: technical career-builder 2026-12-23 owner (CAREER-BUILDER): career profile steps, words and display; no configurable value. */}
            <label className="mt-2 flex min-h-[36px] items-center gap-2 text-sm"><input type="checkbox" disabled={readOnly} checked={!hidden.includes(c.enrolmentId)}
              onChange={(e) => set({ hiddenCourses: e.target.checked ? hidden.filter((x) => x !== c.enrolmentId) : [...hidden, c.enrolmentId] })} /> Show on my resume</label>
          </div>
        ))}
        <p className="text-sm text-foreground-600">From your SLIT record. Only units you have finished are listed.</p>
      </div>
      <div className="space-y-2">
        <h3 className="font-semibold">Other education</h3>
        <ListEditor part="education" items={(draft.education as Record<string, unknown>[] | undefined) ?? []} readOnly={readOnly} onChange={(items) => set({ education: items as CareerProfile["education"] })} />
      </div>
    </div>
  );
}

function RefereesEditor({ draft, set, readOnly }: { draft: CareerProfile; set: (p: Partial<CareerProfile>) => void; readOnly: boolean }) {
  const r = draft.referees ?? {};
  const people = r.people ?? [];
  const onRequest = r.onRequest ?? people.length === 0;
  return (
    <div className="space-y-3">
      <label className="flex min-h-[44px] items-center gap-2"><input type="radio" name="ref" disabled={readOnly} checked={onRequest} onChange={() => set({ referees: { ...r, onRequest: true } })} /> Say "Available on request"</label>
      <label className="flex min-h-[44px] items-center gap-2"><input type="radio" name="ref" disabled={readOnly} checked={!onRequest} onChange={() => set({ referees: { ...r, onRequest: false } })} /> List my referees</label>
      {!onRequest ? (
        <>
          <p className="text-sm text-foreground-600">Ask each person first. Their details are never sent to AI.</p>
          <ListEditor part="referees" fields={[{ key: "name", label: "Name" }, { key: "role", label: "Job title" }, { key: "company", label: "Company" }, { key: "phone", label: "Phone" }, { key: "email", label: "Email" }]}
            blank={{ name: "", role: "", company: "", phone: "", email: "" }} items={people as Record<string, unknown>[]} readOnly={readOnly}
            onChange={(items) => set({ referees: { ...r, onRequest: false, people: items as CareerReferee[] } })} />
        </>
      ) : null}
    </div>
  );
}

function ListEditor({ part, items, onChange, readOnly, example, fields, blank }: {
  part: Part; items: Record<string, unknown>[]; onChange: (items: Record<string, unknown>[]) => void; readOnly: boolean;
  example?: Record<string, unknown>; fields?: Field[]; blank?: Record<string, string>;
}) {
  const fs = fields ?? FIELDS[part] ?? [];
  const edit = (i: number, key: string, value: string) => onChange(items.map((x, j) => {
    if (j !== i) return x;
    const next: Record<string, unknown> = { ...x, [key]: value };
    delete next.example; // editing example wording makes it the student's own
    return next;
  }));
  const move = (i: number, d: -1 | 1) => { const n = [...items]; const [x] = n.splice(i, 1); n.splice(i + d, 0, x); onChange(n); };
  return (
    <div className="space-y-3">
      {items.map((item, i) => (
        <fieldset key={i} className={`space-y-2 rounded-xl border p-3 ${item.example ? "border-amber-400 bg-amber-50" : "border-background-200"}`} data-testid={`career-item-${part}`}>
          <legend className="px-1 text-sm font-semibold">{String(item[fs[0]?.key] || "New entry")}{item.example ? " · example" : ""}</legend>
          {item.example ? <ExampleNote /> : null}
          {fs.map((f) => (
            <label key={f.key} className="block text-sm font-medium">{f.label}
              {/* // rule-policy: technical career-builder 2026-12-23 owner (CAREER-BUILDER): career profile steps, words and display; no configurable value. */}
              {f.kind === "textarea" ? <textarea value={String(item[f.key] ?? "")} disabled={readOnly} rows={4} maxLength={2000} className={input} onChange={(e) => edit(i, f.key, e.target.value)} />
                : f.kind === "select" ? <select value={String(item[f.key] ?? "")} disabled={readOnly} className={input} onChange={(e) => edit(i, f.key, e.target.value)}>{(f.options ?? []).map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
                // rule-policy: technical career-builder 2026-12-23 owner (CAREER-BUILDER): career profile steps, words and display; no configurable value.
                : <input value={String(item[f.key] ?? "")} disabled={readOnly} maxLength={200} placeholder={f.placeholder} className={input} onChange={(e) => edit(i, f.key, e.target.value)} />}
              {f.hint ? <span className="mt-0.5 block font-normal text-foreground-600">{f.hint}</span> : null}
            </label>
          ))}
          {!readOnly ? (
            <div className="flex flex-wrap gap-2">
              <button type="button" disabled={i === 0} onClick={() => move(i, -1)} aria-label="Move up" className="min-h-[44px] min-w-[44px] rounded-lg border border-background-300 disabled:opacity-40"><i className="ri-arrow-up-line" aria-hidden="true" /></button>
              <button type="button" disabled={i === items.length - 1} onClick={() => move(i, 1)} aria-label="Move down" className="min-h-[44px] min-w-[44px] rounded-lg border border-background-300 disabled:opacity-40"><i className="ri-arrow-down-line" aria-hidden="true" /></button>
              <button type="button" onClick={() => onChange(items.filter((_, j) => j !== i))} className="min-h-[44px] rounded-lg border border-background-300 px-3 font-semibold">Remove</button>
            </div>
          ) : null}
        </fieldset>
      ))}
      {!items.length ? <p className="text-sm text-foreground-600">Nothing added yet.</p> : null}
      {!readOnly ? (
        <div className="flex flex-wrap gap-2">
          {/* // rule-policy: technical career-builder 2026-12-23 owner (CAREER-BUILDER): at most 30 entries in each list; no configurable value. */}
          <button type="button" disabled={items.length >= 30} onClick={() => onChange([...items, { ...(blank ?? BLANK[part] ?? {}) }])} data-testid={`career-add-${part}`}
            className="min-h-[44px] rounded-lg bg-foreground-900 px-4 font-semibold text-white disabled:opacity-40">Add</button>
          {example ? <button type="button" onClick={() => onChange([...items, { ...example }])} data-testid={`career-example-${part}`}
            className="min-h-[44px] rounded-lg border border-background-300 px-3 font-semibold">Add an example to edit</button> : null}
        </div>
      ) : null}
    </div>
  );
}


// ---------------------------------------------------------------- CAREER-WRITER (owner 2026-12-23: "no manual thinking at all only approval")
const DRAFT_PARTS: { id: DraftPart; label: string }[] = [
  { id: "about", label: "About me" }, { id: "skills", label: "Skills" }, { id: "projects", label: "Course projects" },
  { id: "work", label: "Work duties" }, { id: "linkedin", label: "LinkedIn profile" },
];

/** Step 1: Skyline writes everything; the student ticks what to keep and approves. */
function WriteDrawer({ mine, onClose, onSaved }: { mine: CareerMine; onClose: () => void; onSaved: () => Promise<void> }) {
  const [draft, setDraft] = useState<CareerDraft | null>(null);
  const [keep, setKeep] = useState<DraftPart[]>([]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(true);
  const [left, setLeft] = useState<number | null>(null);
  const run = useCallback(async () => {
    setBusy(true); setError("");
    try {
      const r = await careerWrite(); setDraft(r.draft); setLeft(r.usesLeft);
      setKeep(DRAFT_PARTS.map((p) => p.id).filter((id) => id !== "work" || r.draft.work.length > 0));
    } catch (e) { setError(e instanceof Error ? e.message : "Skyline could not write it this time."); }
    finally { setBusy(false); }
  }, []);
  useEffect(() => { void run(); }, [run]);
  const edit = (patch: Partial<CareerDraft>) => setDraft((d) => (d ? { ...d, ...patch } : d));
  const approve = async () => {
    if (!draft) return;
    setBusy(true); setError("");
    try { await careerSave(applyDraft(mine.profile, draft, keep)); await onSaved(); }
    catch (e) { setError(e instanceof Error ? e.message : "It could not be saved."); setBusy(false); }
  };
  const toggle = (id: DraftPart) => setKeep((k) => (k.includes(id) ? k.filter((x) => x !== id) : [...k, id]));
  const jobs = mine.profile.work ?? [];
  const box = (id: DraftPart, label: string, body: React.ReactNode) => (
    <section key={id} className={`space-y-2 rounded-xl border p-3 ${keep.includes(id) ? "border-primary-300 bg-white" : "border-background-200 bg-background-50 opacity-70"}`} data-testid={`career-draft-${id}`}>
      <label className="flex items-center justify-between gap-2 font-semibold"><span>{label}</span>
        <span className="flex items-center gap-2 text-sm font-medium"><input type="checkbox" className="h-5 w-5" checked={keep.includes(id)} onChange={() => toggle(id)} />Use this</span></label>
      {body}
    </section>
  );
  return (
    <Drawer title="Skyline writes it for you" onClose={onClose} width="narrow" testId="career-write">
      <div className="space-y-4 py-4 text-[15px] text-foreground-800">
        {busy && !draft ? <LoadingState variant="panel" label="Skyline is writing your resume and LinkedIn (about 20 seconds)" /> : null}
        {error ? <p role="alert" className="rounded-lg bg-red-50 p-3 text-red-800">{error} {!draft ? <button type="button" className="font-semibold underline" onClick={() => void run()}>Try again</button> : null}</p> : null}
        {draft ? (
          <>
            {/* // rule-policy: technical career-writer 2026-12-23 owner (CAREER-WRITER): the student approves AI text before it is saved; no configurable value. */}
            <p className="rounded-lg bg-secondary-50 p-3 text-sm text-secondary-900">Written from your SLIT course and what you entered. Read it, change anything that is not true, untick what you do not want, then approve.</p>
            {box("about", "About me", <textarea value={draft.about} rows={5} maxLength={1200} className={input} onChange={(e) => edit({ about: e.target.value })} />)}
            {box("skills", "Skills", <textarea value={draft.skills.join("\n")} rows={Math.min(10, draft.skills.length + 1)} className={input} aria-label="Skills, one per line"
              onChange={(e) => edit({ skills: e.target.value.split("\n").map((x) => x.trimStart()).filter((x, i, a) => x || i === a.length - 1).slice(0, 15) })} />)}
            {draft.projects.length ? box("projects", "Course projects", draft.projects.map((p, i) => (
              <div key={i} className="space-y-1">
                {/* // rule-policy: technical career-writer 2026-12-23 owner (CAREER-WRITER): career builder writing, resume and LinkedIn steps and display; no configurable value. */}
                <input value={p.title} maxLength={120} className={input} aria-label={`Project ${i + 1}`} onChange={(e) => edit({ projects: draft.projects.map((x, j) => (j === i ? { ...x, title: e.target.value } : x)) })} />
                {/* // rule-policy: technical career-writer 2026-12-23 owner (CAREER-WRITER): career builder writing, resume and LinkedIn steps and display; no configurable value. */}
                <textarea value={p.detail} rows={3} maxLength={600} className={input} aria-label={`Project ${i + 1} detail`} onChange={(e) => edit({ projects: draft.projects.map((x, j) => (j === i ? { ...x, detail: e.target.value } : x)) })} />
              </div>
            ))) : null}
            {draft.work.length ? box("work", "Work duties", draft.work.map((w) => (
              <label key={w.index} className="block text-sm font-medium">{[jobs[w.index]?.role, jobs[w.index]?.employer].filter(Boolean).join(", ")}
                {/* // rule-policy: technical career-writer 2026-12-23 owner (CAREER-WRITER): career builder writing, resume and LinkedIn steps and display; no configurable value. */}
                <textarea value={w.duties} rows={4} maxLength={1200} className={input} onChange={(e) => edit({ work: draft.work.map((x) => (x.index === w.index ? { ...x, duties: e.target.value } : x)) })} /></label>
            ))) : null}
            {box("linkedin", "LinkedIn profile", <>
              {/* // rule-policy: technical career-writer 2026-12-23 owner (CAREER-WRITER): career builder writing, resume and LinkedIn steps and display; no configurable value. */}
              <label className="block text-sm font-medium">Headline<input value={draft.linkedin.headline} maxLength={220} className={input} onChange={(e) => edit({ linkedin: { ...draft.linkedin, headline: e.target.value } })} /></label>
              {/* // rule-policy: technical career-writer 2026-12-23 owner (CAREER-WRITER): career builder writing, resume and LinkedIn steps and display; no configurable value. */}
              <label className="block text-sm font-medium">About<textarea value={draft.linkedin.about} rows={6} maxLength={2000} className={input} onChange={(e) => edit({ linkedin: { ...draft.linkedin, about: e.target.value } })} /></label>
            </>)}
            <div className="sticky bottom-0 space-y-2 bg-white pt-2">
              {/* // rule-policy: technical career-writer 2026-12-23 owner (CAREER-WRITER): career builder writing, resume and LinkedIn steps and display; no configurable value. */}
              <button type="button" disabled={busy || !keep.length} onClick={() => void approve()} data-testid="career-approve"
                // rule-policy: technical career-writer 2026-12-23 owner (CAREER-WRITER): career builder writing, resume and LinkedIn steps and display; no configurable value.
                className="min-h-[48px] w-full rounded-xl bg-primary-600 font-semibold text-white disabled:opacity-50">{busy ? "Saving…" : `Approve and save (${keep.length})`}</button>
              <button type="button" disabled={busy} onClick={() => void run()} className="min-h-[44px] w-full rounded-xl border border-background-300 font-semibold disabled:opacity-50">Write it again</button>
              {left !== null ? <p className="text-center text-xs text-foreground-500">{left} more today</p> : null}
            </div>
          </>
        ) : null}
      </div>
    </Drawer>
  );
}

/** Step 2: pick a design and download. */
function ResumeSection({ mine, readOnly, onSaved, onWrite }: { mine: CareerMine; readOnly: boolean; onSaved: () => Promise<void>; onWrite: () => void }) {
  // rule-policy: technical career-writer 2026-12-23 owner (CAREER-WRITER): career builder writing, resume and LinkedIn steps and display; no configurable value.
  const design: ResumeDesign = mine.profile.design ?? (isTradeStudent(mine.skyline) ? "site" : "classic");
  const [preview, setPreview] = useState<ResumeDesign | null>(null);
  const [error, setError] = useState("");
  const left = examplesLeft(mine.profile);
  // rule-policy: technical career-writer 2026-12-23 owner (CAREER-WRITER): a resume downloads once it has About me and skills and no example wording; no configurable value.
  const blocker = left.length ? `Change the example wording first: ${left.join(", ")}.` : !mine.profile.about?.text || !mine.profile.skills?.length ? "Add About me and skills first (Skyline can write them)." : "";
  const pick = async (d: ResumeDesign) => {
    if (readOnly) return;
    // rule-policy: technical career-writer 2026-12-23 owner (CAREER-WRITER): career builder writing, resume and LinkedIn steps and display; no configurable value.
    try { setError(""); await careerSave({ ...mine.profile, design: d }); await onSaved(); } catch (e) { setError(e instanceof Error ? e.message : "It could not be saved."); }
  };
  // rule-policy: technical career-writer 2026-12-23 owner (CAREER-WRITER): career builder writing, resume and LinkedIn steps and display; no configurable value.
  const name = contactLines(mine.profile, mine.skyline).name.replace(/[^A-Za-z0-9 -]/g, "").trim() || "My";
  return (
    <section aria-labelledby="resume-h" className="space-y-2" data-testid="career-resume">
      <h2 id="resume-h" className="text-lg font-semibold text-foreground-900">My resume</h2>
      <div className="grid gap-2 sm:grid-cols-3">
        {RESUME_DESIGNS.map((d) => (
          <button key={d.id} type="button" onClick={() => void pick(d.id)} aria-pressed={design === d.id} data-testid={`career-design-${d.id}`}
            className={`rounded-2xl border-2 bg-white p-3 text-left shadow-sm ${design === d.id ? "border-primary-600" : "border-transparent"}`}>
            <DesignThumb id={d.id} />
            <span className="mt-2 flex items-center justify-between font-semibold text-foreground-900">{d.label}{design === d.id ? <i className="ri-check-line text-primary-700" aria-label="Chosen" /> : null}</span>
            <span className="block text-sm text-foreground-600">{d.text}</span>
          </button>
        ))}
      </div>
      {error ? <p role="alert" className="text-sm text-red-700">{error}</p> : null}
      {blocker ? <p className="rounded-xl bg-amber-50 p-3 text-sm text-amber-900">{blocker} {!readOnly ? <button type="button" className="font-semibold underline" onClick={onWrite}>Let Skyline write it</button> : null}</p> : null}
      <button type="button" disabled={!!blocker} onClick={() => setPreview(design)} data-testid="career-download" title={blocker || undefined}
        // rule-policy: technical career-writer 2026-12-23 owner (CAREER-WRITER): career builder writing, resume and LinkedIn steps and display; no configurable value.
        className="min-h-[48px] w-full rounded-xl bg-foreground-900 font-semibold text-white disabled:cursor-not-allowed disabled:opacity-40">See and download my resume</button>
      {preview ? <PdfDrawer title={`Resume · ${RESUME_DESIGNS.find((d) => d.id === preview)!.label}`} fileName={`${name} resume.pdf`} testId="career-resume-pdf" onClose={() => setPreview(null)}
        // rule-policy: technical career-writer 2026-12-23 owner (CAREER-WRITER): career builder writing, resume and LinkedIn steps and display; no configurable value.
        load={async () => new Blob([(await buildResumePdf(mine.profile, mine.skyline, preview)) as Uint8Array<ArrayBuffer>], { type: "application/pdf" })} /> : null}
    </section>
  );
}

function DesignThumb({ id }: { id: ResumeDesign }) {
  const bar = (w: string, c = "bg-background-300") => <span className={`block h-1.5 rounded ${c}`} style={{ width: w }} />;
  if (id === "modern") return (
    <span className="flex h-24 overflow-hidden rounded-lg border border-background-200" aria-hidden="true">
      <span className="w-1/3 space-y-1 bg-[#1c4554] p-2">{bar("80%", "bg-white")}{bar("60%", "bg-white/60")}{bar("70%", "bg-white/60")}</span>
      <span className="flex-1 space-y-1.5 p-2">{bar("50%", "bg-[#1c6b80]")}{bar("90%")}{bar("80%")}{bar("50%", "bg-[#1c6b80]")}{bar("85%")}</span>
    </span>);
  if (id === "site") return (
    <span className="block h-24 overflow-hidden rounded-lg border border-background-200" aria-hidden="true">
      <span className="block space-y-1 bg-[#29292e] p-2">{bar("60%", "bg-white")}{bar("40%", "bg-orange-500")}</span>
      <span className="block h-1 bg-orange-500" />
      <span className="block space-y-1.5 p-2">{bar("35%", "bg-foreground-700")}{bar("90%")}{bar("75%")}</span>
    </span>);
  return (
    <span className="block h-24 space-y-1.5 rounded-lg border border-background-200 p-2" aria-hidden="true">
      <span className="mx-auto block h-2 w-1/2 rounded bg-foreground-700" /><span className="mx-auto block h-1.5 w-2/3 rounded bg-background-300" />
      <span className="block h-px bg-foreground-700" />{bar("30%", "bg-foreground-700")}{bar("95%")}{bar("85%")}{bar("30%", "bg-foreground-700")}
    </span>);
}

/** Step 3: LinkedIn, ready to copy. */
function LinkedInSection({ mine, onWrite, readOnly }: { mine: CareerMine; onWrite: () => void; readOnly: boolean }) {
  const li = mine.profile.linkedin;
  const [copied, setCopied] = useState("");
  const copy = (key: string, text: string) => { void navigator.clipboard?.writeText(text).then(() => { setCopied(key); setTimeout(() => setCopied(""), 2000); }); };
  const row = (key: string, label: string, text: string) => (
    <div key={key} className="space-y-1 py-3">
      <div className="flex items-center justify-between gap-2"><span className="font-semibold text-foreground-900">{label}</span>
        <button type="button" onClick={() => copy(key, text)} className="min-h-[40px] rounded-lg border border-background-300 px-3 text-sm font-semibold" data-testid={`career-copy-${key}`}>{copied === key ? "Copied" : "Copy"}</button></div>
      <p className="whitespace-pre-line text-[15px] text-foreground-700">{text}</p>
    </div>
  );
  return (
    <section aria-labelledby="li-h" className="space-y-2" data-testid="career-linkedin">
      <h2 id="li-h" className="text-lg font-semibold text-foreground-900">My LinkedIn</h2>
      {li?.headline ? (
        <div className="divide-y divide-background-200 rounded-2xl bg-white px-4 shadow-sm">
          {row("headline", "Headline", li.headline)}
          {li.about ? row("about", "About", li.about) : null}
          {li.skills?.length ? row("skills", "Skills", li.skills.join(", ")) : null}
          <p className="py-3 text-sm text-foreground-600">On LinkedIn: open your profile, choose the pencil next to each part, and paste.</p>
        </div>
      ) : <p className="rounded-2xl bg-white p-4 text-[15px] text-foreground-700 shadow-sm">Not written yet. {!readOnly ? <button type="button" className="font-semibold text-primary-700 underline" onClick={onWrite}>Let Skyline write it</button> : null}</p>}
    </section>
  );
}
