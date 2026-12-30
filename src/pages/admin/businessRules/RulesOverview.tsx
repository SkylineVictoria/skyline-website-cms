// RULES-OVERVIEW (owner 2026-12-16: "show something which is editable and read only differently so admin dont get confused"; "make it look like
// slit"): Settings & Policies › All rules. Topic tiles, one search, and per topic two boxes: Fixed (grey, lock, for information) and You can
// change these (brand colour, pencil; a click opens the rule's existing editor). Display only: values are read from the rules list.
// rule-policy: technical rules-overview 2026-12-16 owner (RULES-OVERVIEW): grouping, labels and value wording for display; no rule value is decided here.
import { useMemo, useState } from "react";
import { Card, TextInput } from "@/pages/admin/components/ui";
import type { Definition, Rule, Snapshot } from "./model";
import { brandTexts } from "@/lib/brandText";
import { FIXED_RULES as WRITTEN_RULES, type FixedRule } from "./fixedRules";

const FIXED_RULES = brandTexts(WRITTEN_RULES);

const TOPICS: { id: string; label: string; icon: string; prefixes: string[] }[] = [
  { id: "admissions", label: "Applications & offers", icon: "ri-file-user-line", prefixes: ["admissions", "students"] },
  { id: "classes", label: "Classes & timetable", icon: "ri-calendar-schedule-line", prefixes: ["lms"] },
  { id: "assessments", label: "Assessments", icon: "ri-checkbox-multiple-line", prefixes: ["assessment"] },
  { id: "finance", label: "Fees & payments", icon: "ri-money-dollar-circle-line", prefixes: ["finance"] },
  { id: "agents", label: "Agencies & commission", icon: "ri-shake-hands-line", prefixes: ["agents", "acm", "omara"] },
  { id: "staff", label: "Staff & HR", icon: "ri-team-line", prefixes: ["hrms"] },
  { id: "messages", label: "Messages, bookings & signing", icon: "ri-mail-line", prefixes: ["comms", "booking", "signing", "office365", "support"] },
  { id: "website", label: "Website", icon: "ri-global-line", prefixes: ["cms", "website"] },
  { id: "system", label: "System & security", icon: "ri-shield-check-line", prefixes: ["auth", "security", "ops", "admin", "general", "testing"] },
];
const topicOf = (rule: Rule) => TOPICS.find(t => t.prefixes.includes(rule.identifier.split(".")[0]))?.id ?? "system";

const units: Record<string, string> = { days: " days", hours: " hours", weeks: " weeks", percentage: "%" };
const words = (k: string) => k.replace(/_/g, " ").replace(/^./, c => c.toUpperCase());
const plain = (v: unknown): string => v === true ? "Yes" : v === false ? "No" : String(v);
/** The value in plain words: lists joined, a range as "a to b", small objects as "Key: value". */
function shownValue(d: Definition): string {
  const v = d.value;
  if (v === null || v === undefined || v === "") return "Not set";
  if (typeof v === "boolean") return plain(v);
  if (typeof v === "number") return `${v}${units[d.value_type] ?? ""}`;
  if (typeof v === "string") return v.length > 90 ? `${v.slice(0, 87).replace(/\s+\S*$/, "")}…` : v;
  if (Array.isArray(v)) return v.every(x => typeof x !== "object") ? (v.length ? v.map(plain).join(", ") : "None") : `${v.length} items`;
  const o = v as Record<string, unknown>, keys = Object.keys(o);
  const lo = o.minimum ?? o.min, hi = o.maximum ?? o.max;
  if (keys.length === 2 && lo !== undefined && hi !== undefined) return `${plain(lo)} to ${plain(hi)}`;
  if (keys.length <= 4 && keys.every(k => typeof o[k] !== "object")) return keys.map(k => `${words(k)}: ${plain(o[k])}`).join("; ");
  return `${keys.length} settings`;
}

export default function RulesOverview({ snapshot, today, onOpen, initialQuery = "" }: { snapshot: Snapshot; today: string; onOpen: (ruleId: string) => void; initialQuery?: string }) {
  const [topic, setTopic] = useState(TOPICS[0].id);
  const [show, setShow] = useState<"all" | "edit" | "fixed">("all");
  const [q, setQ] = useState(initialQuery);
  const [openWhy, setOpenWhy] = useState("");

  const rows = useMemo(() => snapshot.rules.map(rule => {
    const live = rule.versions.filter(v => v.state === "published" && v.definition.starts_on <= today && (!v.definition.ends_on || v.definition.ends_on >= today))
      .sort((a, b) => b.definition.starts_on.localeCompare(a.definition.starts_on) || b.version - a.version)[0];
    const d = (live ?? rule.versions[0]).definition;
    return { rule, topic: topicOf(rule), name: d.name || rule.identifier, value: shownValue(d), why: (d.description ?? "").replace(/\s*\([A-Z]{2,}[-\d A-Z,/]*\)/g, ""), notLive: !live, draft: rule.versions[0].state === "draft" };
  }), [snapshot, today]);

  const term = q.trim().toLowerCase();
  const match = (s: string) => !term || s.toLowerCase().includes(term);
  const inTopic = (id: string) => term ? true : id === topic;
  const editable = rows.filter(r => inTopic(r.topic) && match(`${r.name} ${r.value} ${r.why}`)).sort((a, b) => Number(b.notLive) - Number(a.notLive) || a.name.localeCompare(b.name));
  const fixed = FIXED_RULES.filter(f => inTopic(f.topic) && match(`${f.name} ${f.why}`));
  const count = (id: string) => ({ e: rows.filter(r => r.topic === id).length, f: FIXED_RULES.filter(f => f.topic === id).length });
  const notLive = rows.filter(r => r.notLive).length;
  const title = term ? `${editable.length + fixed.length} rules match “${q.trim()}”` : TOPICS.find(t => t.id === topic)?.label;

  const segBtn = (k: typeof show, label: string) => <button type="button" aria-pressed={show === k} onClick={() => setShow(k)}
    className={`rounded-md px-3 py-1.5 text-sm font-medium ${show === k ? "bg-primary-600 text-white" : "text-foreground-600 hover:bg-background-100"}`}>{label}</button>;

  return <div className="space-y-4" data-testid="rules-overview">
    <Card className="flex flex-wrap items-center gap-x-6 gap-y-3 p-4">
      <div className="flex items-center gap-3"><span className="grid h-9 w-9 place-items-center rounded-full bg-primary-600 text-white"><i className="ri-pencil-line" aria-hidden="true" /></span>
        <p className="leading-tight"><b className="block text-2xl font-bold text-foreground-900">{rows.length}</b><span className="text-xs text-foreground-600">you can change</span></p></div>
      <div className="flex items-center gap-3"><span className="grid h-9 w-9 place-items-center rounded-full bg-foreground-400 text-white"><i className="ri-lock-line" aria-hidden="true" /></span>
        <p className="leading-tight"><b className="block text-2xl font-bold text-foreground-900">{FIXED_RULES.length}</b><span className="text-xs text-foreground-600">fixed by law or the system</span></p></div>
      {notLive ? <p className="leading-tight"><b className="block text-2xl font-bold text-red-700">{notLive}</b><span className="text-xs text-foreground-600">written, not switched on</span></p> : null}
      <TextInput type="search" className="min-w-0 flex-1 sm:ml-auto sm:!w-80 sm:flex-none" aria-label="Search all rules" placeholder="Search all rules, e.g. refund, offer, CoE" value={q} onChange={e => setQ(e.target.value)} data-testid="rules-overview-search" />
    </Card>

    <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3" role="group" aria-label="Topics">
      {TOPICS.map(t => { const c = count(t.id), on = !term && t.id === topic;
        return <button key={t.id} type="button" aria-pressed={on} onClick={() => { setTopic(t.id); setQ(""); }} data-testid={`rules-topic-${t.id}`}
          className={`flex items-center gap-3 rounded-xl border p-3 text-left transition-colors ${on ? "border-primary-500 bg-primary-50 ring-1 ring-primary-500" : "border-background-200 bg-white hover:border-primary-300"}`}>
          <i className={`${t.icon} text-2xl text-primary-600`} aria-hidden="true" />
          <span className="min-w-0"><b className="block text-sm font-semibold text-foreground-900">{t.label}</b>
            <span className="text-xs text-foreground-500">{c.e} you can change{c.f ? ` · ${c.f} fixed` : ""}</span></span>
        </button>; })}
    </div>

    <div className="flex flex-wrap items-center justify-between gap-2">
      <h2 className="font-heading text-xl font-bold text-foreground-900">{title}</h2>
      <div className="flex rounded-lg border border-background-200 bg-white p-0.5" role="group" aria-label="Show">{segBtn("all", "All")}{segBtn("edit", "You can change")}{segBtn("fixed", "Fixed")}</div>
    </div>

    {show !== "edit" && fixed.length ? <Card className="overflow-hidden p-0" data-testid="rules-fixed">
      <h3 className="flex items-center gap-2 border-b border-background-200 bg-background-100 px-4 py-2.5 text-sm font-semibold text-foreground-700">
        <i className="ri-lock-line" aria-hidden="true" />Fixed: required by law or built into the system <span className="font-normal text-foreground-500">{fixed.length}</span></h3>
      <ul className="divide-y divide-background-100">{fixed.map((f: FixedRule) => <li key={f.name} className="flex flex-wrap items-start justify-between gap-x-4 gap-y-1 bg-background-50 px-4 py-3">
        <div className="min-w-0 flex-1"><p className="text-sm font-medium text-foreground-700">{f.name}</p><p className="text-xs text-foreground-500">{f.why}</p></div>
        <span className="shrink-0 rounded-md border border-background-300 px-2 py-0.5 text-xs text-foreground-600"><i className="ri-lock-line mr-1" aria-hidden="true" />{f.source === "law" ? "Required by law" : "Built into the system"}</span>
      </li>)}</ul>
    </Card> : null}

    {show !== "fixed" && editable.length ? <Card className="overflow-hidden p-0" data-testid="rules-editable">
      <h3 className="flex items-center gap-2 border-b border-primary-100 bg-primary-50 px-4 py-2.5 text-sm font-semibold text-primary-800">
        <i className="ri-pencil-line" aria-hidden="true" />You can change these <span className="font-normal text-primary-700/70">{editable.length}</span>
        <span className="ml-auto hidden text-xs font-normal text-primary-700 sm:inline">Click a rule to change it</span></h3>
      <ul className="divide-y divide-background-100">{editable.map(r => <li key={r.rule.id} className="flex items-start gap-3 px-4 py-3 hover:bg-primary-50/40">
        <button type="button" className="min-w-0 flex-1 text-left" onClick={() => setOpenWhy(openWhy === r.rule.id ? "" : r.rule.id)} aria-expanded={openWhy === r.rule.id}>
          <p className="text-sm font-medium text-foreground-900">{r.name}{r.notLive ? <span className="ml-2 rounded-full bg-red-50 px-2 py-0.5 text-xs font-semibold text-red-700">Not switched on</span> : r.draft ? <span className="ml-2 rounded-full bg-primary-100 px-2 py-0.5 text-xs font-medium text-primary-800">Unpublished change</span> : null}</p>
          {r.why ? <p className={`text-xs text-foreground-500 ${openWhy === r.rule.id ? "" : "line-clamp-1"}`}>{r.why}</p> : null}
        </button>
        <span className="max-w-[40%] shrink-0 rounded-md bg-primary-50 px-2 py-1 text-right text-xs font-semibold text-primary-800 [overflow-wrap:anywhere]">{r.value}</span>
        <button type="button" onClick={() => onOpen(r.rule.id)} className="shrink-0 rounded-md border border-primary-300 px-2.5 py-1 text-xs font-semibold text-primary-700 hover:bg-primary-600 hover:text-white" data-testid={`rules-change-${r.rule.identifier}`}>
          <i className="ri-pencil-line mr-1" aria-hidden="true" />Change</button>
      </li>)}</ul>
    </Card> : null}

    {!editable.length && !fixed.length ? <Card className="p-6 text-center text-sm text-foreground-500">No rules match. <button type="button" className="font-medium text-primary-700 hover:underline" onClick={() => setQ("")}>Clear search</button></Card> : null}
  </div>;
}
