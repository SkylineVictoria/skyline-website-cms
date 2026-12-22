// INDUCTION-INTERACTIVE (owner 2026-12-22): the checklist topics as sections the student opens: what the topic means, the policy, form and
// other links, then "I have read and understood this", which opens the next topic. Every topic is acknowledged on its own.
// rule-policy: technical induction-interactive 2026-12-22 owner (INDUCTION-INTERACTIVE): fixed rule in fixedRules.ts; the database checks every topic again; no configurable value.
import { useEffect, useMemo, useState } from "react";
import { nextTopic, topicLinks, topicName, type PublishedDocument } from "@/lib/inductionInteractive";
import { publishedDocuments, type InductionTopic } from "@/lib/induction";

export default function InductionChecklist({ topics, done, onChange }: { topics: InductionTopic[]; done: ReadonlySet<string>; onChange: (done: Set<string>) => void }) {
  const [open, setOpen] = useState<string | null>(() => topics.find((t) => !done.has(t.key))?.key ?? null);
  const [documents, setDocuments] = useState<PublishedDocument[]>([]);
  const ids = useMemo(() => [...new Set(topics.flatMap((t) => t.documents ?? []))].join("\n"), [topics]);
  useEffect(() => {
    let live = true;
    // without the list the topics still open: their information and own links stay
    if (ids) publishedDocuments(ids.split("\n")).then((d) => { if (live) setDocuments(d); }, () => undefined);
    return () => { live = false; };
  }, [ids]);
  const count = topics.filter((t) => done.has(t.key)).length;
  const set = (key: string, on: boolean) => {
    const next = new Set(done);
    if (on) next.add(key); else next.delete(key);
    onChange(next);
    if (!on) return;
    const to = nextTopic(topics, next, key);
    setOpen(to);
    if (to) window.setTimeout(() => document.getElementById(`induction-topic-${to}`)?.scrollIntoView({ behavior: "smooth", block: "nearest" }), 50);
  };
  return <div className="space-y-3">
    <div>
      <p>Open each topic, read it, then confirm it.</p>
      <div className="mt-2 flex items-center gap-3">
        <div className="h-2 flex-1 overflow-hidden rounded-full bg-background-200" role="progressbar" aria-label="Topics confirmed" aria-valuemin={0} aria-valuemax={topics.length} aria-valuenow={count}>
          {/* // rule-policy: technical induction-interactive 2026-12-22 owner (INDUCTION-INTERACTIVE): layout, wording or size only; no configurable value. */}
          <div className="h-full rounded-full bg-green-600 transition-[width]" style={{ width: `${(100 * count) / Math.max(1, topics.length)}%` }} />
        </div>
        <span className="text-xs font-semibold text-foreground-700" data-testid="induction-topics-count">{count} of {topics.length} confirmed</span>
      </div>
    </div>
    <ul className="divide-y divide-background-200 rounded-lg border border-background-200" data-testid="induction-topics">
      {topics.map((t) => {
        const isOpen = open === t.key, isDone = done.has(t.key), { links, notOnline } = topicLinks(t, documents);
        return <li key={t.key} id={`induction-topic-${t.key}`} data-testid={`induction-topic-${t.key}`}>
          <button type="button" className="flex min-h-12 w-full items-center gap-3 px-3 py-2.5 text-left hover:bg-background-100" aria-expanded={isOpen} aria-controls={`induction-topic-${t.key}-body`} onClick={() => setOpen(isOpen ? null : t.key)}>
            <i className={`text-xl leading-none ${isDone ? "ri-checkbox-circle-fill text-green-700" : "ri-checkbox-blank-circle-line text-foreground-400"}`} aria-hidden="true" />
            <span className="min-w-0 flex-1 font-semibold">{topicName(t.label)}<span className="sr-only">{isDone ? " (confirmed)" : " (not confirmed yet)"}</span></span>
            {/* // rule-policy: technical induction-interactive 2026-12-22 owner (INDUCTION-INTERACTIVE): layout, wording or size only; no configurable value. */}
            <i className={`ri-arrow-down-s-line text-xl leading-none text-foreground-500 transition-transform ${isOpen ? "rotate-180" : ""}`} aria-hidden="true" />
          </button>
          {isOpen ? <div id={`induction-topic-${t.key}-body`} className="space-y-3 px-3 pb-4 sm:pl-11">
            {t.info ? <p className="whitespace-pre-line text-sm leading-relaxed text-foreground-800">{t.info}</p> : null}
            {t.details?.length ? <ul className="list-disc space-y-0.5 pl-5 text-sm text-foreground-700">{t.details.map((x) => <li key={x}>{x}</li>)}</ul> : null}
            {links.length ? <ul className="space-y-1.5">{links.map((l) => <li key={l.url}>
              <a href={l.url} target="_blank" rel="noopener noreferrer" className="inline-flex items-start gap-1.5 text-sm font-semibold text-primary-700 underline underline-offset-2">
                <i className={/\.pdf($|\?)/i.test(l.url) ? "ri-file-pdf-2-line" : "ri-external-link-line"} aria-hidden="true" />{l.label}<span className="sr-only"> (opens in a new tab)</span></a></li>)}</ul> : null}
            {notOnline.length ? <p className="rounded-md bg-background-100 px-3 py-2 text-xs text-foreground-700" data-testid="induction-topic-ask"><i className="ri-information-line mr-1" aria-hidden="true" />Not online yet, ask staff to show you: {notOnline.join("; ")}.</p> : null}
            {isDone
              ? <p className="flex flex-wrap items-center gap-3 text-sm font-semibold text-green-800"><span><i className="ri-check-line mr-1" aria-hidden="true" />You confirmed this topic</span>
                <button type="button" className="font-semibold text-foreground-700 underline" onClick={() => set(t.key, false)}>Undo</button></p>
              : <button type="button" className="inline-flex min-h-10 items-center gap-2 rounded-lg border border-primary-600 bg-primary-50 px-4 py-2 text-sm font-semibold text-primary-800 hover:bg-primary-100" onClick={() => set(t.key, true)} data-testid="induction-topic-confirm">
                <i className="ri-check-line" aria-hidden="true" />I have read and understood this</button>}
          </div> : null}
        </li>;
      })}
    </ul>
  </div>;
}
