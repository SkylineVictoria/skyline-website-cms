import { useEffect, useRef, useState, type ReactNode } from "react";
import { useInstitution } from "@/lib/digitalId";
import { posterFile, SHAPES } from "@/lib/socialPoster";
import { openIntakes, type OpenIntake } from "@/pages/agency/lib/intakes";
import { Select, TextInput } from "@/pages/admin/components/ui";
import { invoke, messageOf, social, type Brand } from "./api";
import { AUDIENCES, campaignName, firstDay, KINDS, lastDay, makePlan, missing, NEXT, NONE, REASONS, type Answers, type Facts, type Kind, type Question, type Planned } from "./campaignPlan";
import { Btn, input, Loading, LOOKS, Note, Panel, Problem } from "./kit";
import type { Options } from "./LeadsTab";
import { addDays, addMedia, clock, dayName, melbourneDay, platform, type Account } from "./model";
import Permissions from "./Permissions";

/** SOCIAL: a campaign in a few questions, one on each screen; the plan grows beside them. Nothing is made before the last button. */
const KEY = "social-campaign-draft";
type Kept = { id: string; step: number; a: Answers };
const kept = (): Kept | null => { try { return JSON.parse(window.localStorage.getItem(KEY) ?? "null") as Kept | null; } catch { return null; } };
const keep = (k: Kept | null) => { try { if (k) window.localStorage.setItem(KEY, JSON.stringify(k)); else window.localStorage.removeItem(KEY); } catch { /* private mode */ } };
const TITLE: Record<Question, string> = { course: "Which course?", place: "When and where?", permission: "Whose story?", people: "Who can we call?", news: "What is your news?", audience: "Who is it for?", reason: "Why should people come?", start: "When does it start?", length: "For how long?", often: "How often?", ads: "Paid ads?", next: "What should people do next?", who: "Who follows up?" };
const Pick = ({ on, children, ...rest }: { on: boolean; children: ReactNode; onClick: () => void; "data-testid"?: string; disabled?: boolean }) => <button type="button" aria-pressed={on} className={`min-h-[48px] w-full rounded-xl border-2 px-4 py-2 text-left font-semibold disabled:opacity-50 ${on ? "border-[#F58220] bg-[#FFF4EA]" : "border-[#C9CDD1] bg-white hover:bg-[#ECEEF0]"}`} {...rest}>{children}</button>;

export default function CampaignWizard({ onClose, onMade }: { onClose: () => void; onMade: (id: string) => void }) {
  const old = useRef(kept()).current, inst = useInstitution();
  const [id] = useState(() => old?.id ?? crypto.randomUUID()), [a, setA] = useState<Answers | null>(old?.a ?? null), [step, setStep] = useState(old?.step ?? 0);
  const [options, setOptions] = useState<Options | null>(null), [brand, setBrand] = useState<Brand | null>(null), [accounts, setAccounts] = useState<Account[]>([]), [starts, setStarts] = useState<OpenIntake[] | null>(null), [people, setPeople] = useState<number | null>(null);
  const [error, setError] = useState(""), [busy, setBusy] = useState(""), working = useRef(false), kind = a?.kind, courseId = a?.courseId;
  const [aiPlan, setAiPlan] = useState<{ key: string; posts: Planned[] } | null>(null);
  const load = () => Promise.all([social<Options>("social_lead_options"), social<Brand>("social_brand_get"), social<Account[]>("social_accounts_list")]).then(([o, b, x]) => { setOptions(o); setBrand(b); setAccounts(x); setError(""); }).catch((e) => setError(messageOf(e)));
  useEffect(() => { void load(); }, []);
  useEffect(() => { let live = true; setStarts(null); if (kind === "intake" && courseId) void openIntakes(courseId).then((r) => { if (live) setStarts(r.filter((x) => !x.fallback)); }).catch((e) => { if (live) setError(messageOf(e)); }); return () => { live = false; }; }, [kind, courseId]);
  useEffect(() => { let live = true; setPeople(null); if (kind === "bring_back" && courseId) void social<number>("social_campaign_people", { p_course: courseId }).then((n) => { if (live) setPeople(n); }).catch((e) => { if (live) setError(messageOf(e)); }); return () => { live = false; }; }, [kind, courseId]);
  const put = (next: Answers | null, at: number) => { setA(next); setStep(at); setError(""); keep(next ? { id, step: at, a: next } : null); };
  if (!options || !brand) return error ? <Problem message={error} retry={() => void load()} /> : <Loading label="Opening" />;
  if (!a) return <Panel title="What is the campaign for?" actions={<Btn kind="quiet" onClick={onClose}>Close</Btn>} testId="campaign-kinds"><div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">{KINDS.map((k) => <button key={k.id} type="button" data-testid={`kind-${k.id}`} onClick={() => put({ ...NONE, kind: k.id }, 0)}
    className="flex min-h-[88px] items-center gap-3 rounded-2xl bg-[#ECEEF0] p-4 text-left font-heading text-lg font-bold hover:outline hover:outline-2 hover:outline-[#F58220]"><i className={`${k.icon} text-2xl`} aria-hidden="true" />{k.label}</button>)}</div></Panel>;
  const today = melbourneDay(), ready = accounts.filter((x) => x.inUse && x.state === "connected" && !["x", "tiktok", "youtube"].includes(x.platform)).map((x) => x.platform);
  // rule-policy: technical social SOCIAL: fixed; no configurable value.
  const f: Facts = { course: (options.courses.find((c) => c.id === a.courseId)?.name ?? "").replace(/^\S+ /, ""), phone: brand.phone, address: inst?.address ?? "", today, now: new Intl.DateTimeFormat("en-GB", { timeZone: "Australia/Melbourne", hour: "2-digit", minute: "2-digit" }).format(new Date()), platforms: ready.length ? ready : ["facebook", "instagram"] };
  const asks = KINDS.find((k) => k.id === a.kind)!.asks, done = step >= asks.length, q = asks[Math.min(step, asks.length - 1)], set = (p: Partial<Answers>) => put({ ...a, ...p }, step), wrong = done ? asks.map((x) => missing(x, a, f, people)).find(Boolean) ?? "" : missing(q, a, f, people);
  const basePlan = a.start && asks.indexOf("start") <= step && !missing("start", a, f, people) ? makePlan(a, f) : [];
  const planKey = JSON.stringify(basePlan), plan = aiPlan?.key === planKey ? aiPlan.posts : basePlan;
  const improve = async () => {
    if (working.current) return; working.current = true; setError("");
    try {
      const revised: Planned[] = [];
      for (const [i, p] of basePlan.entries()) {
        setBusy(`Writing caption ${i + 1} of ${basePlan.length}`);
        const r = await invoke<{ body: string }>("social-maker", { action: "rewrite", courseId: a.courseId || null, words: { message: p.body } });
        revised.push({ ...p, body: r.body });
      }
      setAiPlan({ key: planKey, posts: revised });
    } catch (e) { setError(messageOf(e)); } finally { working.current = false; setBusy(""); }
  };
  const make = async () => {
    if (working.current) return; working.current = true; setError("");
    try {
      if (!inst) throw new Error("Our details are still loading. Try again."); const posts: Record<string, unknown>[] = [], s = SHAPES["4:5"];
      for (const [i, p] of plan.entries()) { setBusy(`Drawing picture ${i + 1} of ${plan.length}`); posts.push({ ...p, lines: [{ text: "", shape: "4:5" }], mediaId: (await addMedia(await posterFile({ words: p.bigWords, look: p.look, shape: "4:5" }, inst), { width: s.w, height: s.h })).id }); }
      // rule-policy: technical social SOCIAL: fixed; no configurable value.
      setBusy("Making the drafts"); const { kind: k, courseId: c, ownerId, start, agreed: _agreed, permissionIds, weeks, perWeek, date, time, place, news, startDate, audience, reason, next } = a;
      const answers = Object.fromEntries(Object.entries({ audience, reason, startDate, date, time, place, news, next, weeks: String(weeks), perWeek: String(perWeek) }).filter(([, v]) => v));
      await social("social_campaign_make", { p: { id, kind: k, name: campaignName(a, f), courseId: c || null, answers: { ...answers, permissionIds }, startsOn: firstDay({ ...a, start }, f), endsOn: [lastDay(a), plan[plan.length - 1].day].sort()[1], ownerId, posts } }, true);
      keep(null); onMade(id);
    } catch (e) { setError(messageOf(e)); } finally { working.current = false; setBusy(""); }
  };
  const label = "block text-sm font-semibold", choices = <T extends string>(all: Record<T, string>, on: string, f2: (k: T) => void, no?: (k: T) => boolean) => <div className="space-y-2">{(Object.keys(all) as T[]).map((k) => <Pick key={k} on={on === k} disabled={no?.(k)} data-testid={`pick-${k}`} onClick={() => f2(k)}>{all[k]}</Pick>)}</div>;
  const field: Record<Question, () => ReactNode> = {
    // rule-policy: technical social SOCIAL: fixed; no configurable value.
    course: () => <><div className="space-y-2">{options.courses.map((c) => <Pick key={c.id} on={a.courseId === c.id} data-testid={`course-${c.id}`} onClick={() => set({ courseId: c.id, startDate: "" })}>{c.name}</Pick>)}{options.courses.length ? null : <p className="m-0">No course is open for enrolment now.</p>}</div>
      {/* // rule-policy: technical social SOCIAL: fixed; no configurable value. */}
      {a.kind === "intake" && a.courseId ? <label className={`mt-4 ${label}`}>Start date{starts === null ? <span className="block font-normal">One moment…</span> : starts.length ? <Select value={a.startDate} onChange={(e) => set({ startDate: e.target.value })} aria-label="Start date" data-testid="camp-intake"><option value="">Choose</option>{[...new Set(starts.map((x) => x.joinDate ?? x.startDate))].filter((d) => d > today).map((d) => <option key={d} value={d}>{dayName(d, true)} {d.slice(0, 4)}</option>)}</Select> : <span className="block font-normal text-red-800">This course has no coming start. Add an intake first.</span>}</label> : null}</>,
    // rule-policy: technical social SOCIAL: fixed; no configurable value.
    place: () => <div className="space-y-3"><div className="grid grid-cols-2 gap-3"><label className={label}>Day<TextInput type="date" min={addDays(today, 1)} value={a.date} onChange={(e) => set({ date: e.target.value })} data-testid="camp-date" /></label><label className={label}>Time<TextInput type="time" value={a.time} onChange={(e) => set({ time: e.target.value })} /></label></div><label className={label}>Place<input className={input} value={a.place} maxLength={200} onChange={(e) => set({ place: e.target.value })} data-testid="camp-place" /></label>{f.address && a.place !== f.address ? <Btn kind="quiet" data-testid="camp-ours" onClick={() => set({ place: f.address })}>Use our address</Btn> : null}</div>,
    permission: () => <Permissions picked={a.permissionIds} onPick={(permissionIds) => set({ permissionIds })} />,
    // rule-policy: technical social SOCIAL: fixed; no configurable value.
    people: () => people === null ? <Loading label="Counting" /> : people ? <><p className="m-0"><b>{people} {people === 1 ? "person" : "people"}</b> asked us before, said yes to contact, and heard nothing for 30 days. {people > 10 ? "They are spread over ten calls a day." : "They go on the call list for the first day."}</p><label className="mt-3 flex min-h-[48px] items-center gap-3 font-semibold"><input type="checkbox" className="h-5 w-5" checked={a.agreed} onChange={(e) => set({ agreed: e.target.checked })} data-testid="camp-agree" />Put them on the call list</label></> : <p className="m-0">Nobody can be called for this course yet. Only people who said yes to contact and heard nothing for 30 days are used.</p>,
    // rule-policy: technical social SOCIAL: fixed; no configurable value.
    news: () => <label className={label}>Your news<textarea className={input} rows={5} maxLength={1200} value={a.news} onChange={(e) => set({ news: e.target.value })} data-testid="camp-news" /></label>,
    audience: () => choices(AUDIENCES, a.audience, (audience) => set({ audience })),
    // rule-policy: technical social SOCIAL: fixed; no configurable value.
    reason: () => <div className="space-y-2">{REASONS.map((r, i) => <Pick key={r} on={a.reason === r} data-testid={`reason-${i}`} onClick={() => set({ reason: r })}>{r}</Pick>)}<label className={label}>Or your own words<input className={input} maxLength={160} value={REASONS.includes(a.reason) ? "" : a.reason} onChange={(e) => set({ reason: e.target.value })} data-testid="camp-reason" /></label></div>,
    start: () => <label className={label}>First day<TextInput type="date" min={today} value={a.start} onChange={(e) => set({ start: e.target.value })} data-testid="camp-start" /></label>,
    // rule-policy: technical social SOCIAL: fixed; no configurable value.
    length: () => choices({ "2": "2 weeks", "4": "4 weeks", "6": "6 weeks", "8": "8 weeks" }, String(a.weeks), (w) => set({ weeks: Number(w) })),
    often: () => choices({ "1": "Once a week", "2": "Twice a week", "3": "Three times a week" }, String(a.perWeek), (n) => set({ perWeek: Number(n) })),
    // rule-policy: technical social SOCIAL: fixed; no configurable value.
    ads: () => <div className="space-y-2"><Pick on onClick={() => undefined}>No paid ads</Pick><Pick on={false} disabled onClick={() => undefined}>Paid ads <span className="font-normal">Coming later</span></Pick></div>,
    next: () => choices(NEXT, a.next, (next) => set({ next }), (k) => (k === "call" && !f.phone) || (k === "visit" && !f.address)),
    who: () => <div className="space-y-2">{options.staff.map((s) => <Pick key={s.id} on={a.ownerId === s.id} data-testid={`who-${s.id}`} onClick={() => set({ ownerId: s.id })}>{s.name}</Pick>)}</div>,
  };
  const line = (l: string, v: string) => v ? <div key={l}><dt className="text-sm text-[#55595E]">{l}</dt><dd className="m-0 break-words font-semibold">{v}</dd></div> : null;
  // rule-policy: technical social SOCIAL: fixed; no configurable value.
  return <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_380px]" data-testid="campaign-wizard">
    <Panel><div className="flex items-center justify-between gap-3 text-sm text-[#55595E]"><span>{done ? "Last step" : `Question ${step + 1} of ${asks.length}`}</span><button type="button" className="min-h-[44px] font-semibold underline" data-testid="camp-over" disabled={!!busy} onClick={() => put(null, 0)}>Start again</button></div>
      <h2 className="m-0 mb-4 font-heading text-xl font-bold">{done ? "Is this right?" : TITLE[q]}</h2>
      {/* // rule-policy: technical social SOCIAL: fixed; no configurable value. */}
      {done ? <p className="m-0">This makes {plan.length} draft {plan.length === 1 ? "post" : "posts"} in the Planner{a.kind === "bring_back" && people ? ` and puts ${people} ${people === 1 ? "person" : "people"} on the call list` : ""}. Nothing goes out before a person approves it.{a.kind === "stories" ? " Write the student's own words in each draft first." : ""}</p> : field[q]()}
      {done && a.kind !== "stories" && a.kind !== "bring_back" ? <div className="mt-4 space-y-2"><Btn kind="quiet" icon="ri-magic-line" disabled={!!busy || !!wrong || !plan.length} onClick={() => void improve()}>{aiPlan?.key === planKey ? "Rewrite captions again" : "Enhance captions with AI"}</Btn>{aiPlan?.key === planKey ? <><Note>AI captions are ready. Check the words in Your plan before making drafts.</Note><Btn kind="quiet" disabled={!!busy} onClick={() => setAiPlan(null)}>Use original captions</Btn></> : null}</div> : null}
      {error ? <div className="mt-4"><Note bad>{error}</Note></div> : null}
      <div className="mt-5 flex flex-wrap items-center gap-2"><Btn kind="quiet" disabled={!!busy} data-testid="camp-back" onClick={() => (step ? put(a, step - 1) : put(null, 0))}>Back</Btn>
        {done ? <Btn data-testid="camp-make" disabled={!!busy || !!wrong || !plan.length} onClick={() => void make()}>{busy || "Make the drafts"}</Btn> : <Btn data-testid="camp-next" disabled={!!wrong} onClick={() => put(a, step + 1)}>Next</Btn>}{wrong ? <span className="text-sm text-[#55595E]">{wrong}</span> : null}</div></Panel>
    <Panel title="Your plan" testId="campaign-plan"><dl className="m-0 space-y-2">{line("For", KINDS.find((k) => k.id === a.kind)!.label)}{line("Course", f.course)}{line("Course starts", a.startDate && dayName(a.startDate, true))}{line("Open day", a.date && a.place ? `${dayName(a.date, true)}, ${clock(a.time)}, ${a.place}` : "")}{line("People", a.audience && AUDIENCES[a.audience])}{line("Next step", a.next && NEXT[a.next])}{line("Follows up", options.staff.find((s) => s.id === a.ownerId)?.name ?? "")}</dl>
      {plan.length ? <><h3 className="m-0 mt-4 font-heading text-base font-bold">{plan.length} {plan.length === 1 ? "post" : "posts"}</h3><ul className="m-0 mt-2 max-h-[420px] list-none space-y-2 overflow-y-auto p-0">{plan.map((p) => <li key={p.day} className="flex items-center gap-3 rounded-xl bg-[#ECEEF0] p-2"><span className="h-10 w-10 flex-none rounded-lg border border-[#C9CDD1]" style={{ background: LOOKS[p.look].bg }} aria-hidden="true" /><span className="min-w-0 flex-1"><b className="block break-words text-sm">{p.title}</b><span className="text-sm">{dayName(p.day)}, {clock(p.time)}</span>{done ? <details className="mt-1 text-sm"><summary>Caption</summary><p className="m-0 whitespace-pre-wrap break-words">{p.body}</p></details> : null}</span></li>)}</ul>
        <p className="m-0 mt-3 flex items-center gap-2 text-xl">{f.platforms.map((x) => <i key={x} className={platform(x).icon} style={{ color: platform(x).color }} aria-label={platform(x).label} />)}</p></> : null}</Panel></div>;
}
export type { Kind };
