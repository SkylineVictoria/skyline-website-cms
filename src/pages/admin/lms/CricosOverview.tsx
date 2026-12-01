// Course Overview › CRICOS (owner, 2026-11-30: "grab data from CRICOS also and display"; no warnings: load until the data is there,
// and if the register does not answer, a Sync again button): the course's entry on the CRICOS register, read live by its CRICOS course
// code through the cricos-lookup function (nothing is saved). A course without a CRICOS code shows no CRICOS section.
import { useEffect, useState } from "react";
import { CODE_PATTERN, CRICOS_SECTIONS, LOCATION_FIELDS, display, lookupCricos, type CricosFields, type CricosLocation } from "@/pages/admin/lib/cricos";

type Entry = { fields: CricosFields; locations: CricosLocation[] };
/** Read once per CRICOS code while the page is open. */
const live = new Map<string, Promise<Entry>>();

export default function CricosOverview({ cricosCode }: { courseId?: string; cricosCode: string }) {
  const code = cricosCode.trim().toUpperCase();
  const valid = CODE_PATTERN.test(code);
  const [state, setState] = useState<{ code: string; entry?: Entry; failed?: boolean } | null>(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!valid) return;
    let on = true;
    setState(null);
    let pending = live.get(code);
    if (!pending) { pending = lookupCricos(code).then(found => ({ fields: found.fields, locations: found.locations })); live.set(code, pending); }
    pending.then(entry => { if (on) setState({ code, entry }); })
      .catch(() => { live.delete(code); if (on) setState({ code, failed: true }); });
    return () => { on = false; };
  }, [code, valid, attempt]);

  if (!valid) return null;
  const card = "rounded-xl border border-background-200 bg-background-50";
  const head = <h3 className="flex items-center gap-2 border-b border-background-200 px-4 py-3 font-heading text-sm font-semibold text-foreground-900">
    <i className="ri-earth-line text-primary-600" aria-hidden="true" />CRICOS<span className="font-normal text-foreground-500">· {code}</span></h3>;
  if (!state || state.code !== code) return <section className={card}>{head}<div role="status" className="flex flex-col items-center gap-3 px-4 py-10 text-center">
    <span className="h-8 w-8 animate-spin rounded-full border-2 border-primary-200 border-t-primary-600" aria-hidden="true" />
    <span className="text-sm text-foreground-600">Loading {code} from the CRICOS register…</span></div></section>;
  if (!state.entry) return <section className={card}>{head}<div className="flex flex-col items-center gap-3 px-4 py-10 text-center">
    <span className="text-sm text-foreground-700">The CRICOS register did not answer in time.</span>
    <button type="button" onClick={() => { live.delete(code); setState(null); setAttempt(n => n + 1); }}
      className="inline-flex items-center gap-1.5 rounded-lg bg-primary-600 px-3.5 py-2 text-sm font-semibold text-white hover:bg-primary-700"><i className="ri-refresh-line" aria-hidden="true" />Sync again</button>
  </div></section>;

  const { fields, locations } = state.entry;
  const sections = CRICOS_SECTIONS.map(section => ({ title: section.title, rows: section.fields.filter(field => fields[field.key] !== null && fields[field.key] !== undefined && fields[field.key] !== "") }))
    .filter(section => section.rows.length);
  return <section className={card}>
    {head}
    <div className="space-y-4 p-4 text-sm">
      {!sections.length && !locations.length ? <p className="text-foreground-500">The CRICOS register has no details for {code}.</p> : null}
      {sections.map(section => <div key={section.title}>
        <h4 className="mb-2 text-xs font-semibold uppercase tracking-wide text-foreground-500">{section.title}</h4>
        <dl className="grid gap-x-8 gap-y-3 sm:grid-cols-2 lg:grid-cols-3">{section.rows.map(field => <div key={field.key} className={"min-w-0 " + (field.wide ? "sm:col-span-2" : "")}>
          <dt className="text-xs text-foreground-500">{field.label}</dt>
          <dd className="break-words font-medium text-foreground-950">{field.key === "institution_website" && fields[field.key]
            ? <a className="text-primary-700 underline" href={/^https?:/i.test(String(fields[field.key])) ? String(fields[field.key]) : `https://${String(fields[field.key])}`} target="_blank" rel="noreferrer">{String(fields[field.key])}</a>
            : display(field.key, fields[field.key])}</dd></div>)}</dl>
      </div>)}
      {locations.length ? <div>
        <h4 className="mb-2 text-xs font-semibold uppercase tracking-wide text-foreground-500">Locations ({locations.length})</h4>
        <ul className="space-y-1.5">{locations.map((row, index) => <li key={index} className="rounded-lg border border-background-200 px-3 py-2">
          <span className="font-semibold text-foreground-950">{row.location_name}</span>{row.location_type ? <span className="ml-2 text-xs text-foreground-500">{row.location_type}</span> : null}
          <span className="block text-foreground-700">{LOCATION_FIELDS.filter(f => f.key !== "location_name" && f.key !== "location_type").map(f => row[f.key]).filter(Boolean).join(", ")}</span>
        </li>)}</ul>
      </div> : null}
    </div>
  </section>;
}
