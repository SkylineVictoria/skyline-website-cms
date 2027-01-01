// Course Overview › CRICOS (owner, 2026-11-30: "grab data from CRICOS also and display"; COURSE-REGISTER-ONCE, owner 2026-12-04: "grab
// the data once; we can't call training.gov all the time"): the course's entry on the CRICOS register is stored on the course
// (cms_courses.cricos_snapshot) the first time it is read and shown from the database after that. The register is called again only by
// "Refresh from CRICOS"; if it does not answer, the stored copy stays. A course without a CRICOS code shows no CRICOS section.
// rule-policy: technical course-register-once 2026-12-04 owner (COURSE-REGISTER-ONCE): register data read once and stored on the course; no configurable value.
import { rtoZone } from "@/lib/brandText";
import { useEffect, useState } from "react";
import { CODE_PATTERN, CRICOS_SECTIONS, LOCATION_FIELDS, display, lookupCricos, type CricosFields, type CricosLocation, type CricosSnapshot } from "@/pages/admin/lib/cricos";
import { supabase } from "@/pages/admin/lib/supabase";
import { saveRegisterSnapshot } from "@/pages/admin/lib/tga";

type Entry = { fields: CricosFields; locations: CricosLocation[] };
const savedOn = (at: string) => new Date(at).toLocaleDateString("en-AU", { day: "numeric", month: "short", year: "numeric", timeZone: rtoZone() });

export default function CricosOverview({ courseId, cricosCode }: { courseId: string; cricosCode: string }) {
  const code = cricosCode.trim().toUpperCase();
  const valid = CODE_PATTERN.test(code);
  const [state, setState] = useState<{ code: string; entry?: Entry; savedAt?: string | null; failed?: boolean } | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [refresh, setRefresh] = useState<{ busy: boolean; note: string }>({ busy: false, note: "" });
  const fetchLive = async () => {
    const found = await lookupCricos(code);
    const savedAt = await saveRegisterSnapshot(courseId, "cricos", found.snapshot);
    return { entry: { fields: found.fields, locations: found.locations }, savedAt };
  };
  useEffect(() => {
    if (!valid) return;
    let on = true;
    setState(null);
    void (async () => {
      const { data } = await supabase.from("cms_courses").select("cricos_snapshot, cricos_fetched_at").eq("id", courseId).maybeSingle<{ cricos_snapshot: CricosSnapshot | null; cricos_fetched_at: string | null }>();
      const snap = data?.cricos_snapshot;
      if (snap?.fields && String(snap.fields.cricos_course_code ?? "").toUpperCase() === code) {
        if (on) setState({ code, entry: { fields: snap.fields, locations: snap.locations ?? [] }, savedAt: data?.cricos_fetched_at ?? snap.fetched_at });
        return;
      }
      try { const got = await fetchLive(); if (on) setState({ code, ...got }); }
      catch { if (on) setState({ code, failed: true }); }
    })();
    return () => { on = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- fetchLive reads code / courseId, already listed
  }, [code, courseId, valid, attempt]);
  const refreshNow = async () => {
    setRefresh({ busy: true, note: "" });
    try { const got = await fetchLive(); setState({ code, ...got }); setRefresh({ busy: false, note: "Updated from the CRICOS register." }); }
    catch { setRefresh({ busy: false, note: "The CRICOS register did not answer; the saved copy is shown." }); }
  };

  if (!valid) return null;
  const card = "rounded-xl border border-background-200 bg-background-50";
  const head = <h3 className="flex items-center gap-2 border-b border-background-200 px-4 py-3 font-heading text-sm font-semibold text-foreground-900">
    <i className="ri-earth-line text-primary-600" aria-hidden="true" />CRICOS<span className="font-normal text-foreground-500">· {code}</span>
    {state?.entry ? <span className="ml-auto flex flex-wrap items-center justify-end gap-x-3 text-xs font-normal">
      {state.savedAt ? <span className="text-foreground-500" data-testid="cricos-saved-on">Saved {savedOn(state.savedAt)}</span> : null}
      <button type="button" disabled={refresh.busy} onClick={() => void refreshNow()} data-testid="cricos-refresh"
        className="font-medium text-primary-700 underline disabled:opacity-50">{refresh.busy ? "Refreshing…" : "Refresh from CRICOS"}</button></span> : null}</h3>;
  if (!state || state.code !== code) return <section className={card}>{head}<div role="status" className="flex flex-col items-center gap-3 px-4 py-10 text-center">
    <span className="h-8 w-8 animate-spin rounded-full border-2 border-primary-200 border-t-primary-600" aria-hidden="true" />
    <span className="text-sm text-foreground-600">Loading {code} from the CRICOS register…</span></div></section>;
  if (!state.entry) return <section className={card}>{head}<div className="flex flex-col items-center gap-3 px-4 py-10 text-center">
    <span className="text-sm text-foreground-700">The CRICOS register did not answer in time.</span>
    <button type="button" onClick={() => { setState(null); setAttempt(n => n + 1); }}
      className="inline-flex items-center gap-1.5 rounded-lg bg-primary-600 px-3.5 py-2 text-sm font-semibold text-white hover:bg-primary-700"><i className="ri-refresh-line" aria-hidden="true" />Sync again</button>
  </div></section>;

  const { fields, locations } = state.entry;
  const sections = CRICOS_SECTIONS.map(section => ({ title: section.title, rows: section.fields.filter(field => fields[field.key] !== null && fields[field.key] !== undefined && fields[field.key] !== "") }))
    .filter(section => section.rows.length);
  return <section className={card}>
    {head}
    {refresh.note ? <p role="status" className="border-b border-background-200 px-4 py-2 text-xs text-foreground-600">{refresh.note}</p> : null}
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
