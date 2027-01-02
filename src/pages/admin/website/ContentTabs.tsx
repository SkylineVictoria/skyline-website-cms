/**
 * WEBSITE-CMS-2 (owner, 2027-01-02: "social and blogs also coming from cms"). Website > Sections, theme and wording, tabs Articles and
 * Events. An article is a draft until a person publishes it; an event shows on the website until it is over. Editing opens in a
 * drawer over the screen (?open=article:<id> / event:<id>).
 */
// rule-policy: technical website-cms-2 2027-01-02 owner (WEBSITE-CMS-2): display and steps; the database checks every value (fixed rules WEBSITE-CMS-2); no configurable value.
import { useCallback, useEffect, useState, type ReactNode } from "react";
import Drawer from "@/components/ui/Drawer";
import { useDataChanged } from "@/lib/liveData";
import { MediaUrlInput } from "@/pages/admin/components/ui";
import { askArticleDraft, deleteArticle, deleteEvent, publishArticle, saveArticle, saveEvent, websiteContent, type AdminArticle, type AdminEvent, type WebsiteAdmin, type WebsiteContent } from "@/lib/websiteAdminApi";

// rule-policy: technical website-cms-2 2027-01-02 owner (WEBSITE-CMS-2): drawing and steps of the website and its CMS screens; the database checks every value (fixed rules WEBSITE-CMS-2); no configurable value.
const btn = "min-h-[44px] rounded-lg px-4 text-sm font-semibold disabled:cursor-not-allowed";
const primary = `${btn} bg-primary-600 text-white hover:bg-primary-700 disabled:bg-primary-200`;
const secondary = `${btn} border border-background-300 bg-white text-foreground-900 hover:bg-background-50 disabled:text-foreground-400`;
// rule-policy: technical website-cms-2 2027-01-02 owner (WEBSITE-CMS-2): drawing and steps of the website and its CMS screens; the database checks every value (fixed rules WEBSITE-CMS-2); no configurable value.
const small = "min-h-[36px] rounded-lg border border-background-300 bg-white px-3 text-sm font-semibold text-foreground-900 hover:bg-background-50 disabled:cursor-not-allowed disabled:text-foreground-400";
const input = "min-h-[44px] w-full rounded-lg border border-background-300 bg-white px-3 text-sm text-foreground-950";
// rule-policy: technical website-cms-2 2027-01-02 owner (WEBSITE-CMS-2): drawing and steps of the website and its CMS screens; the database checks every value (fixed rules WEBSITE-CMS-2); no configurable value.
const day = (iso: string | null) => (iso ? new Date(iso).toLocaleString(undefined, { day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit" }) : "");
const chip = (tone: "green" | "amber" | "grey", text: string) => <span className={`inline-block whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-semibold ${{ green: "bg-green-100 text-green-800", amber: "bg-amber-100 text-amber-900", grey: "bg-background-200 text-foreground-700" }[tone]}`}>{text}</span>;
/** The value a date-and-time input shows for a stored time, in the Admin's own time zone. */
const localInput = (iso: string | null) => { if (!iso) return ""; const d = new Date(iso); return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16); };

function Label({ text, hint, children }: { text: string; hint?: string; children: ReactNode }) {
  return <label className="block text-sm font-medium text-foreground-900">{text}<span className="mt-1 block">{children}</span>{hint ? <span className="mt-1 block text-xs font-normal text-foreground-600">{hint}</span> : null}</label>;
}

type Run = (work: () => Promise<unknown>, done: string) => Promise<boolean>;
interface TabProps { admin: WebsiteAdmin; open: string | null; setOpen: (v: string | null) => void; run: Run; busy: boolean }

function useContent(): WebsiteContent | null {
  const [content, setContent] = useState<WebsiteContent | null>(null);
  const load = useCallback(async () => { try { setContent(await websiteContent()); } catch { setContent({ articles: [], events: [], courses: [] }); } }, []);
  useEffect(() => { void load(); }, [load]);
  useDataChanged(load);
  return content;
}

function ArticleForm({ article, content, busy, onSave }: { article: Partial<AdminArticle>; content: WebsiteContent; busy: boolean; onSave: (a: Partial<AdminArticle>) => void }) {
  const [a, setA] = useState<Partial<AdminArticle>>(article);
  const set = (key: keyof AdminArticle, value: string) => setA((now) => ({ ...now, [key]: value }));
  // WEBSITE-CMS-4 (owner 2027-01-02: "automate ... blogs too", a person approves): the AI writes a first draft from the facts given here
  // and the chosen course's record. It fills the boxes below; nothing is saved or published until a person does it.
  // rule-policy: technical website-cms-4 2027-01-02 owner (WEBSITE-CMS-4): asks for an AI draft; the server limits, checks and never saves; no configurable value.
  const [about, setAbout] = useState("");
  const [asking, setAsking] = useState(false);
  const [aiNote, setAiNote] = useState("");
  const askAi = async () => {
    setAsking(true); setAiNote("");
    const course = content.courses.find((c) => c.slug === a.course_slug);
    try {
      const draft = await askArticleDraft({ topic: a.topic ?? "", about, course: course ? { name: course.name, code: course.code ?? "", level: course.level ?? "", duration: course.duration ?? "", delivery: course.mode ?? "" } : undefined }, course?.id ?? null);
      setA((now) => ({ ...now, title: now.title?.trim() ? now.title : draft.title, summary: draft.summary, body: draft.body }));
      setAiNote("Draft written. Read it, fill any gap in square brackets, then save. It is not on the website until you publish it.");
    } catch (e) { setAiNote((e as Error).message); } finally { setAsking(false); }
  };
  return (
    <div className="space-y-4" data-testid="article-form">
      <fieldset className="rounded-lg border border-background-200 bg-background-50 p-3">
        <legend className="px-1 text-sm font-semibold text-foreground-950">Ask the AI for a draft</legend>
        <Label text="What should the article say?" hint="Give the facts: the AI uses only these and the chosen course's name, level, duration and delivery. What it is not told it leaves as a gap in square brackets.">
          {/* // rule-policy: technical website-cms-3 2027-01-02 owner (WEBSITE-CMS-3): drawing and steps of the website, its CMS screens and the employer job board; the database checks every value (fixed rules WEBSITE-CMS-3, EMPLOYER-JOBS); no configurable value. */}
          <textarea rows={3} maxLength={1500} value={about} onChange={(e) => setAbout(e.target.value)} className={`${input} py-2`} data-testid="article-about" />
        </Label>
        <button type="button" className={`${secondary} mt-2`} disabled={busy || asking || about.trim().length < 20} title={about.trim().length < 20 ? "Write at least a sentence about what the article should say." : undefined} onClick={() => void askAi()} data-testid="article-ask-ai">{asking ? "Writing…" : "Write a draft"}</button>
        {/* // rule-policy: technical website-cms-3 2027-01-02 owner (WEBSITE-CMS-3): drawing and steps of the website, its CMS screens and the employer job board; the database checks every value (fixed rules WEBSITE-CMS-3, EMPLOYER-JOBS); no configurable value. */}
        {aiNote ? <p role="status" className="mt-2 text-sm text-foreground-800" data-testid="article-ai-note">{aiNote}</p> : null}
        {/* // rule-policy: technical website-cms-3 2027-01-02 owner (WEBSITE-CMS-3): drawing and steps of the website, its CMS screens and the employer job board; the database checks every value (fixed rules WEBSITE-CMS-3, EMPLOYER-JOBS); no configurable value. */}
        <p className="mt-2 text-xs text-foreground-600">Available to the Social team (the same daily limit as Social). The draft replaces the summary and text below.</p>
      </fieldset>
      {/* // rule-policy: technical website-cms-2 2027-01-02 owner (WEBSITE-CMS-2): drawing and steps of the website and its CMS screens; the database checks every value (fixed rules WEBSITE-CMS-2); no configurable value. */}
      <Label text="Title"><input type="text" maxLength={160} value={a.title ?? ""} onChange={(e) => set("title", e.target.value)} className={input} /></Label>
      {/* // rule-policy: technical website-cms-2 2027-01-02 owner (WEBSITE-CMS-2): drawing and steps of the website and its CMS screens; the database checks every value (fixed rules WEBSITE-CMS-2); no configurable value. */}
      <Label text="Topic" hint="Shown as a label and used as a filter on the News page, for example Courses or College news."><input type="text" maxLength={60} value={a.topic ?? ""} onChange={(e) => set("topic", e.target.value)} className={input} /></Label>
      {/* // rule-policy: technical website-cms-2 2027-01-02 owner (WEBSITE-CMS-2): drawing and steps of the website and its CMS screens; the database checks every value (fixed rules WEBSITE-CMS-2); no configurable value. */}
      <Label text="Summary" hint="One or two sentences, shown on the card and at the top of the article."><textarea rows={3} maxLength={400} value={a.summary ?? ""} onChange={(e) => set("summary", e.target.value)} className={`${input} py-2`} /></Label>
      {/* // rule-policy: technical website-cms-2 2027-01-02 owner (WEBSITE-CMS-2): drawing and steps of the website and its CMS screens; the database checks every value (fixed rules WEBSITE-CMS-2); no configurable value. */}
      <Label text="Text" hint="A blank line starts a new paragraph. Start a line with ## to make it a heading."><textarea rows={14} maxLength={40000} data-testid="article-body" value={a.body ?? ""} onChange={(e) => set("body", e.target.value)} className={`${input} py-2`} /></Label>
      <MediaUrlInput label="Picture" value={a.image ?? ""} onChange={(v) => set("image", v)} hint="Use the college's own photo. Leave blank for no picture." />
      {/* // rule-policy: technical website-cms-2 2027-01-02 owner (WEBSITE-CMS-2): drawing and steps of the website and its CMS screens; the database checks every value (fixed rules WEBSITE-CMS-2); no configurable value. */}
      <Label text="What the picture shows (for people who cannot see it)"><input type="text" maxLength={200} value={a.image_alt ?? ""} onChange={(e) => set("image_alt", e.target.value)} className={input} /></Label>
      {/* // rule-policy: technical website-cms-2 2027-01-02 owner (WEBSITE-CMS-2): drawing and steps of the website and its CMS screens; the database checks every value (fixed rules WEBSITE-CMS-2); no configurable value. */}
      <Label text="Author"><input type="text" maxLength={120} value={a.author ?? ""} onChange={(e) => set("author", e.target.value)} className={input} /></Label>
      <Label text="The course this article is about" hint="The article then links to that course.">
        <select value={a.course_slug ?? ""} onChange={(e) => set("course_slug", e.target.value)} className={input}><option value="">No course</option>{content.courses.map((c) => <option key={c.slug} value={c.slug}>{[c.code, c.name].filter(Boolean).join(" ")}</option>)}</select>
      </Label>
      <button type="button" className={primary} disabled={busy || (a.title ?? "").trim().length < 3} title={(a.title ?? "").trim().length < 3 ? "Give the article a title." : undefined} onClick={() => onSave(a)} data-testid="article-save">Save</button>
      <p className="text-xs text-foreground-600">Saving keeps the article as it is on the website. Publish it, or take it off, from the list.</p>
    </div>
  );
}

export function ArticlesTab({ open, setOpen, run, busy }: TabProps) {
  const content = useContent();
  if (!content) return <p className="text-sm text-foreground-600">Loading the articles…</p>;
  // rule-policy: technical website-cms-2 2027-01-02 owner (WEBSITE-CMS-2): drawing and steps of the website and its CMS screens; the database checks every value (fixed rules WEBSITE-CMS-2); no configurable value.
  const editing: Partial<AdminArticle> | undefined = open === "article:new" ? {} : open?.startsWith("article:") ? content.articles.find((a) => a.id === open.slice(8)) : undefined;
  return (
    <div data-testid="website-articles">
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <p className="min-w-0 flex-1 text-sm text-foreground-700">News and blog articles for the website. An article is a draft until a person publishes it. Published articles show on the News page and in any News section, newest first.</p>
        <button type="button" className={primary} onClick={() => setOpen("article:new")} data-testid="article-new">New article</button>
      </div>
      {content.articles.length ? (
        <div className="overflow-x-auto rounded-xl border border-background-200 bg-white">
          <table className="w-full min-w-[640px] text-left text-sm">
            <thead><tr className="text-xs text-foreground-600"><th className="px-4 py-2 font-semibold">Article</th><th className="px-4 py-2 font-semibold">Topic</th><th className="px-4 py-2 font-semibold">State</th><th className="px-4 py-2 font-semibold">Actions</th></tr></thead>
            <tbody>{content.articles.map((a) => {
              const ready = a.summary.trim() && a.body.trim();
              return (
                <tr key={a.id} className="border-t border-background-200 align-top" data-testid={`article-${a.slug}`}>
                  <td className="px-4 py-2.5"><b className="block text-foreground-950">{a.title}</b><span className="text-xs text-foreground-600">/news/{a.slug} · changed {day(a.updated_at)}{a.updated_by ? ` by ${a.updated_by}` : ""}</span></td>
                  <td className="px-4 py-2.5 text-foreground-800">{a.topic}</td>
                  {/* // rule-policy: technical website-cms-2 2027-01-02 owner (WEBSITE-CMS-2): drawing and steps of the website and its CMS screens; the database checks every value (fixed rules WEBSITE-CMS-2); no configurable value. */}
                  <td className="px-4 py-2.5">{a.status === "published" ? chip("green", "Published") : chip("amber", "Draft")}</td>
                  <td className="px-4 py-2.5"><span className="flex flex-wrap gap-1.5">
                    <button type="button" className={small} onClick={() => setOpen(`article:${a.id}`)} data-testid={`article-edit-${a.slug}`}>Edit</button>
                    {/* // rule-policy: technical website-cms-2 2027-01-02 owner (WEBSITE-CMS-2): drawing and steps of the website and its CMS screens; the database checks every value (fixed rules WEBSITE-CMS-2); no configurable value. */}
                    {a.status === "published"
                      ? <button type="button" className={small} disabled={busy} onClick={() => void run(() => publishArticle(a.id, false), "The article is off the website.")}>Take off the website</button>
                      : <button type="button" className={small} disabled={busy || !ready} title={!ready ? "Write the summary and the text first." : undefined} onClick={() => void run(() => publishArticle(a.id, true), "Published. The article is on the website now.")} data-testid={`article-publish-${a.slug}`}>Publish</button>}
                    {/* // rule-policy: technical website-cms-2 2027-01-02 owner (WEBSITE-CMS-2): drawing and steps of the website and its CMS screens; the database checks every value (fixed rules WEBSITE-CMS-2); no configurable value. */}
                    {a.status !== "published" ? <button type="button" className={small} disabled={busy} onClick={() => setOpen(`article-delete:${a.id}`)}>Delete</button> : null}
                  </span></td>
                </tr>
              );
            })}</tbody>
          </table>
        </div>
      ) : <p className="rounded-xl border border-background-200 bg-white p-4 text-sm text-foreground-700">No article yet. The News page and News sections stay hidden until one is published.</p>}
      {editing ? (
        <Drawer title={editing.id ? "Edit article" : "New article"} onClose={() => setOpen(null)} testId="article-drawer">
          <ArticleForm key={editing.id ?? "new"} article={editing} content={content} busy={busy}
            onSave={(a) => void run(() => saveArticle(a), "Article saved.").then((ok) => { if (ok) setOpen(null); })} />
        </Drawer>
      ) : null}
      {open?.startsWith("article-delete:") ? (
        <Drawer title="Delete this article?" onClose={() => setOpen(null)} width="narrow" testId="article-delete-drawer">
          <p className="mb-4 text-sm text-foreground-800">The draft "{content.articles.find((a) => a.id === open.slice(15))?.title}" is removed for good. It is not on the website.</p>
          <span className="flex flex-wrap gap-2">
            <button type="button" className={`${btn} border border-red-300 bg-white text-red-800`} disabled={busy} onClick={() => void run(() => deleteArticle(open.slice(15)), "Article deleted.").then(() => setOpen(null))}>Delete the draft</button>
            <button type="button" className={secondary} onClick={() => setOpen(null)}>Keep it</button>
          </span>
        </Drawer>
      ) : null}
    </div>
  );
}

function EventForm({ event, admin, busy, onSave, onDelete }: { event: Partial<AdminEvent>; admin: WebsiteAdmin; busy: boolean; onSave: (e: Partial<AdminEvent>) => void; onDelete?: () => void }) {
  const [e, setE] = useState<Partial<AdminEvent>>(event);
  const [starts, setStarts] = useState(localInput(event.starts_at ?? null));
  const [ends, setEnds] = useState(localInput(event.ends_at ?? null));
  const set = (key: keyof AdminEvent, value: string) => setE((now) => ({ ...now, [key]: value }));
  const ok = (e.title ?? "").trim().length >= 3 && starts;
  return (
    <div className="space-y-4" data-testid="event-form">
      {/* // rule-policy: technical website-cms-2 2027-01-02 owner (WEBSITE-CMS-2): drawing and steps of the website and its CMS screens; the database checks every value (fixed rules WEBSITE-CMS-2); no configurable value. */}
      <Label text="Title"><input type="text" maxLength={160} value={e.title ?? ""} onChange={(x) => set("title", x.target.value)} className={input} /></Label>
      {/* // rule-policy: technical website-cms-2 2027-01-02 owner (WEBSITE-CMS-2): drawing and steps of the website and its CMS screens; the database checks every value (fixed rules WEBSITE-CMS-2); no configurable value. */}
      <Label text="Kind" hint="For example Open day or Information session."><input type="text" maxLength={60} value={e.kind ?? ""} onChange={(x) => set("kind", x.target.value)} className={input} /></Label>
      <div className="grid gap-3 sm:grid-cols-2">
        <Label text="Starts"><input type="datetime-local" value={starts} onChange={(x) => setStarts(x.target.value)} className={input} /></Label>
        <Label text="Ends (optional)"><input type="datetime-local" value={ends} min={starts} onChange={(x) => setEnds(x.target.value)} className={input} /></Label>
      </div>
      {/* // rule-policy: technical website-cms-2 2027-01-02 owner (WEBSITE-CMS-2): drawing and steps of the website and its CMS screens; the database checks every value (fixed rules WEBSITE-CMS-2); no configurable value. */}
      <Label text="Place" hint="For example On campus, Melbourne, or Online."><input type="text" maxLength={200} value={e.place ?? ""} onChange={(x) => set("place", x.target.value)} className={input} /></Label>
      {/* // rule-policy: technical website-cms-2 2027-01-02 owner (WEBSITE-CMS-2): drawing and steps of the website and its CMS screens; the database checks every value (fixed rules WEBSITE-CMS-2); no configurable value. */}
      <Label text="Short description"><textarea rows={3} maxLength={600} value={e.summary ?? ""} onChange={(x) => set("summary", x.target.value)} className={`${input} py-2`} /></Label>
      {/* // rule-policy: technical website-cms-2 2027-01-02 owner (WEBSITE-CMS-2): drawing and steps of the website and its CMS screens; the database checks every value (fixed rules WEBSITE-CMS-2); no configurable value. */}
      <fieldset className="rounded-lg border border-background-200 p-3">
        <legend className="px-1 text-sm font-semibold text-foreground-950">Bookings</legend>
        <label className="flex min-h-[44px] items-center gap-3 text-sm font-medium text-foreground-900"><input type="checkbox" className="h-5 w-5" checked={e.takes_bookings === true} onChange={(x) => setE((now) => ({ ...now, takes_bookings: x.target.checked }))} data-testid="event-bookings" />People book a place for this event</label>
        <p className="text-xs text-foreground-600">The button then opens the enquiry steps with this event named, so each booking arrives as an enquiry under Social, Enquiries. When the event is full the button offers the waiting list.</p>
        {/* // rule-policy: technical website-cms-3 2027-01-02 owner (WEBSITE-CMS-3): drawing and steps of the website, its CMS screens and the employer job board; the database checks every value (fixed rules WEBSITE-CMS-3, EMPLOYER-JOBS); no configurable value. */}
        {e.takes_bookings ? <div className="mt-3"><Label text="Number of places (blank = no limit)"><input type="number" min={1} max={5000} value={e.places ?? ""} onChange={(x) => setE((now) => ({ ...now, places: x.target.value ? Number(x.target.value) : null }))} className={input} data-testid="event-places" /></Label></div> : null}
        {event.book_code ? <p className="mt-2 text-xs text-foreground-700">Booked so far: <b>{event.booked ?? 0}</b>{event.places ? ` of ${event.places}` : ""}. Booking address: /enquire/{event.book_code}</p> : null}
      </fieldset>
      {/* // rule-policy: technical website-cms-3 2027-01-02 owner (WEBSITE-CMS-3): drawing and steps of the website, its CMS screens and the employer job board; the database checks every value (fixed rules WEBSITE-CMS-3, EMPLOYER-JOBS); no configurable value. */}
      <Label text="Button label" hint="For example Book a place. With bookings on and this blank, the button uses the site wording."><input type="text" maxLength={60} value={e.button_label ?? ""} onChange={(x) => set("button_label", x.target.value)} className={input} /></Label>
      <Label text="The button opens (when the event does not take bookings)" hint="A page or one of the existing flows, such as Book a time or Enquiry. It cannot open a form on the website.">
        <select value={e.button_target ?? ""} onChange={(x) => set("button_target", x.target.value)} className={input}>
          <option value="">Nothing (no button)</option>
          <optgroup label="A flow">{admin.flows.map((f) => <option key={f.key} value={`flow:${f.key}`}>{f.label}</option>)}</optgroup>
          <optgroup label="A page">{admin.pages.filter((p) => !p.slug.includes(":")).map((p) => <option key={p.id} value={`page:${p.slug}`}>{p.name} ({p.slug})</option>)}</optgroup>
        </select>
      </Label>
      {/* // rule-policy: technical website-cms-2 2027-01-02 owner (WEBSITE-CMS-2): drawing and steps of the website and its CMS screens; the database checks every value (fixed rules WEBSITE-CMS-2); no configurable value. */}
      <label className="flex min-h-[44px] items-center gap-3 text-sm font-medium text-foreground-900"><input type="checkbox" className="h-5 w-5" checked={e.status === "published"} onChange={(x) => set("status", x.target.checked ? "published" : "draft")} />Show on the website</label>
      <span className="flex flex-wrap gap-2">
        <button type="button" className={primary} disabled={busy || !ok} title={!ok ? "Give the event a title and its start." : undefined} data-testid="event-save"
          onClick={() => onSave({ ...e, starts_at: new Date(starts).toISOString(), ends_at: ends ? new Date(ends).toISOString() : "" })}>Save</button>
        {onDelete ? <button type="button" className={secondary} disabled={busy} onClick={onDelete}>Delete this event</button> : null}
      </span>
    </div>
  );
}

export function EventsTab({ admin, open, setOpen, run, busy }: TabProps) {
  const content = useContent();
  if (!content) return <p className="text-sm text-foreground-600">Loading the events…</p>;
  // rule-policy: technical website-cms-2 2027-01-02 owner (WEBSITE-CMS-2): drawing and steps of the website and its CMS screens; the database checks every value (fixed rules WEBSITE-CMS-2); no configurable value.
  const editing: Partial<AdminEvent> | undefined = open === "event:new" ? {} : open?.startsWith("event:") ? content.events.find((e) => e.id === open.slice(6)) : undefined;
  // rule-policy: technical website-cms-2 2027-01-02 owner (WEBSITE-CMS-2): drawing and steps of the website and its CMS screens; the database checks every value (fixed rules WEBSITE-CMS-2); no configurable value.
  const over = (e: AdminEvent) => new Date(e.ends_at ?? new Date(new Date(e.starts_at).getTime() + 3 * 3600000).toISOString()).getTime() < Date.now();
  return (
    <div data-testid="website-events">
      <div className="mb-3 flex flex-wrap items-center gap-2">
        {/* // rule-policy: technical website-cms-2 2027-01-02 owner (WEBSITE-CMS-2): drawing and steps of the website and its CMS screens; the database checks every value (fixed rules WEBSITE-CMS-2); no configurable value. */}
        <p className="min-w-0 flex-1 text-sm text-foreground-700">Open days and information sessions. An event shows on the Events page and in any Events section until it is over, then leaves the website by itself.</p>
        <button type="button" className={primary} onClick={() => setOpen("event:new")} data-testid="event-new">New event</button>
      </div>
      {content.events.length ? (
        <div className="overflow-x-auto rounded-xl border border-background-200 bg-white">
          <table className="w-full min-w-[560px] text-left text-sm">
            <thead><tr className="text-xs text-foreground-600"><th className="px-4 py-2 font-semibold">Event</th><th className="px-4 py-2 font-semibold">Starts</th><th className="px-4 py-2 font-semibold">State</th><th className="px-4 py-2" /></tr></thead>
            <tbody>{content.events.map((e) => (
              <tr key={e.id} className="border-t border-background-200 align-top">
                <td className="px-4 py-2.5"><b className="block text-foreground-950">{e.title}</b><span className="text-xs text-foreground-600">{[e.kind, e.place].filter(Boolean).join(" · ")}</span></td>
                <td className="px-4 py-2.5 text-foreground-800">{day(e.starts_at)}</td>
                {/* // rule-policy: technical website-cms-2 2027-01-02 owner (WEBSITE-CMS-2): drawing and steps of the website and its CMS screens; the database checks every value (fixed rules WEBSITE-CMS-2); no configurable value. */}
                <td className="px-4 py-2.5">{over(e) ? chip("grey", "Over") : e.status === "published" ? chip("green", "On the website") : chip("amber", "Draft")}</td>
                <td className="px-4 py-2.5 text-right"><button type="button" className={small} onClick={() => setOpen(`event:${e.id}`)} data-testid="event-edit">Edit</button></td>
              </tr>
            ))}</tbody>
          </table>
        </div>
      // rule-policy: technical website-cms-2 2027-01-02 owner (WEBSITE-CMS-2): drawing and steps of the website and its CMS screens; the database checks every value (fixed rules WEBSITE-CMS-2); no configurable value.
      ) : <p className="rounded-xl border border-background-200 bg-white p-4 text-sm text-foreground-700">No event yet. Events sections stay hidden until one is coming up.</p>}
      {editing ? (
        <Drawer title={editing.id ? "Edit event" : "New event"} onClose={() => setOpen(null)} testId="event-drawer">
          <EventForm key={editing.id ?? "new"} event={editing} admin={admin} busy={busy}
            onSave={(e) => void run(() => saveEvent(e), "Event saved.").then((ok) => { if (ok) setOpen(null); })}
            onDelete={editing.id ? () => void run(() => deleteEvent(editing.id as string), "Event deleted.").then(() => setOpen(null)) : undefined} />
        </Drawer>
      ) : null}
    </div>
  );
}
