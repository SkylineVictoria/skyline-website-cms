import { brandText, rtoZone } from "@/lib/brandText";
import LoadingState from "@/components/ui/LoadingState";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { avetmissReport, avetmissReportSubmit, type AvetmissReport, type AvetmissNatRow } from "@/pages/admin/lib/officeUse";
import { natText, natContactProblems, natPhone, PHONE_FIELDS } from "@/lib/avetmissNatText";
import { supabase } from "@/pages/admin/lib/supabase";
import DatePicker from "@/components/ui/DatePicker";
import SearchableSelect from "@/components/ui/SearchableSelect";

/**
 * AVETMISS-REPORTS (owner 2026-12-06: "create AVETMISS reports in our SLIT which are needed now we have all data"): the NAT files of a
 * collection year (AVETMISS release 8.0, Total VET Activity), built by the database from what Skyline and the aXcelerate import hold.
 * Shows whether each file is ready, every problem with the record to open, a preview of each file and CSV downloads. Read-only.
 * AVETMISS-NAT-TEXT (owner 2026-12-07): "Download NAT files" gives the fixed-width NAT00010-00130 text files (release 8.0 layout) for
 * NCVER's AVETMISS Validation Software, zipped; values longer than their field are listed after the download.
 * AVETMISS-81-READINESS (owner 2026-12-09): "Record as submitted to NCVER" locks the period once NCVER accepted it: its completions
 * are not sent again and the reported unit start dates cannot change. Lists the periods submitted and the reported students with no
 * NCVER privacy notice acknowledged.
 */
// rule-policy: technical avetmiss-reports 2026-12-06 owner (AVETMISS-REPORTS): the NAT file names and descriptions of AVETMISS release 8.0; no value of its own.
const FILES: [string, string][] = [
  ["NAT00010", "Training organisation"], ["NAT00020", "Delivery locations"], ["NAT00030", "Programs (qualifications)"],
  ["NAT00060", "Subjects (units)"], ["NAT00080", "Clients (students)"], ["NAT00085", "Client contact details"],
  ["NAT00090", "Disabilities"], ["NAT00100", "Prior education"], ["NAT00120", "Training activity (unit enrolments)"],
  ["NAT00130", "Programs completed"],
];
const field = "rounded-lg border border-background-300 bg-white px-3 py-2 text-sm";
const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const show = (v: unknown) => (v === null || v === undefined ? "" : Array.isArray(v) ? v.join(", ") : typeof v === "object" ? JSON.stringify(v) : String(v));

function columns(rows: AvetmissNatRow[]) {
  const seen: string[] = [];
  for (const r of rows) for (const k of Object.keys(r)) if (k !== "key" && !seen.includes(k)) seen.push(k);
  return seen;
}
function toCsv(rows: AvetmissNatRow[]) {
  const cols = columns(rows);
  const cell = (v: unknown) => { const s = show(v); return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  return [cols.join(","), ...rows.map((r) => cols.map((c) => cell(r[c])).join(","))].join("\r\n") + "\r\n";
}
function save(name: string, data: string | ArrayBuffer, type: string) {
  const url = URL.createObjectURL(new Blob([data], { type }));
  const a = document.createElement("a"); a.href = url; a.download = name; a.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
/** Where a problem is fixed: the student (opens in the record drawer), the courses, or the AVETMISS settings. */
function fixLink(nat: string, studentId: string | null): [string, string] | null {
  if (studentId) return [`/admin/students/${studentId}`, "Open student"];
  if (nat === "NAT00010") return ["/admin/business-rules?area=avetmiss", "AVETMISS settings"];
  if (nat === "NAT00020") return ["/admin/lms/locations", "Locations"];
  if (nat === "NAT00030" || nat === "NAT00060") return ["/admin/lms/courses", "Courses"];
  return null;
}

export default function AvetmissReportsPage() {
  const thisYear = new Date().getFullYear();
  const [year, setYear] = useState(String(thisYear));
  const [from, setFrom] = useState(`${thisYear}-01-01`);
  const [to, setTo] = useState(`${thisYear}-12-31`);
  const [data, setData] = useState<AvetmissReport | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [tab, setTab] = useState("NAT00120");
  const [problemFilter, setProblemFilter] = useState("");
  const [cut, setCut] = useState<string[] | null>(null);
  const [submitted, setSubmitted] = useState("");

  const build = useCallback((f: string, t: string) => {
    setBusy(true); setError("");
    avetmissReport(f, t).then(setData).catch((e) => { setData(null); setError(e instanceof Error ? e.message : "The report could not be built."); }).finally(() => setBusy(false));
  }, []);
  useEffect(() => { build(from, to); }, [build]); // eslint-disable-line react-hooks/exhaustive-deps

  const pickYear = (y: string) => {
    setYear(y);
    if (y) { setFrom(`${y}-01-01`); setTo(`${y}-12-31`); build(`${y}-01-01`, `${y}-12-31`); }
  };
  // AVETMISS-CONTACT-CHECKS (owner 2026-12-22): Skyline's checks plus the email / telephone checks NCVER's AVS applies to the NAT values.
  // rule-policy: technical avetmiss-contact-checks 2026-12-22 owner (AVETMISS-PROBLEM-FIX-LINK): every student problem links to the student record; no configurable value.
  const [found, setFound] = useState<Record<string, { id: string; name: string | null }>>({});
  useEffect(() => {
    const nums = [...new Set((data?.files.NAT00080 ?? []).map((r) => String(r.client_id ?? "")).filter(Boolean))];
    if (!nums.length) { setFound({}); return; }
    let live = true;
    // rule-policy: technical avetmiss-contact-checks 2026-12-22 owner (AVETMISS-PROBLEM-FIX-LINK): first 500 reported students looked up for fix links; no configurable value.
    void supabase.from("enrollment_students").select("id, student_number, full_name").in("student_number", nums.slice(0, 500)).then(({ data: rows }) => {
      if (!live) return;
      const m: Record<string, { id: string; name: string | null }> = {};
      for (const r of (rows ?? []) as { id: string; student_number: string; full_name: string | null }[]) m[r.student_number] = { id: r.id, name: r.full_name };
      setFound(m);
    });
    return () => { live = false; };
  }, [data]);
  const allProblems = useMemo(() => {
    if (!data) return [];
    const ids = new Map((data.privacyMissing ?? []).map((x) => [x.client_id, x.studentId]));
    for (const [k, v] of Object.entries(found)) if (!ids.has(k)) ids.set(k, v.id);
    for (const p of data.problems) if (p.studentId) ids.set(p.key, p.studentId);
    const names = new Map<string, string | null>(Object.entries(found).map(([k, v]) => [k, v.name]));
    for (const p of data.problems) if (p.studentName) names.set(p.key, p.studentName);
    const contact = natContactProblems(data.files, data.extra ?? { clients: {}, completed: {} })
      .map((p) => ({ ...p, studentId: ids.get(p.key) ?? null, studentName: names.get(p.key) ?? null }));
    return [...data.problems.map((p) => (p.studentId || !ids.get(p.key) ? p : { ...p, studentId: ids.get(p.key) ?? null })), ...contact];
  }, [data, found]);
  const byFile = useMemo(() => {
    const m: Record<string, number> = {};
    for (const p of allProblems) m[p.nat] = (m[p.nat] ?? 0) + 1;
    return m;
  }, [allProblems]);
  const problems = allProblems.filter((p) => !problemFilter || p.nat === problemFilter);
  const rows = data?.files[tab] ?? [];
  const cols = columns(rows);
  const stamp = data ? `${data.from}_${data.to}` : "";

  const downloadAll = async () => {
    if (!data) return;
    const { zipSync, strToU8 } = await import("fflate");
    const entries: Record<string, Uint8Array> = {};
    for (const [nat] of FILES) entries[`${nat}.csv`] = strToU8(toCsv(data.files[nat] ?? []));
    entries["problems.csv"] = strToU8(toCsv(allProblems.map((p) => ({ file: p.nat, record: p.key, student: p.studentName, problem: p.problem }))));
    const zipped = zipSync(entries);
    save(`AVETMISS_${stamp}.zip`, zipped.buffer.slice(zipped.byteOffset, zipped.byteOffset + zipped.byteLength) as ArrayBuffer, "application/zip");
  };

  const downloadText = async () => {
    if (!data) return;
    const { zipSync, strToU8 } = await import("fflate");
    const entries: Record<string, Uint8Array> = {};
    const all: string[] = [];
    for (const [nat] of FILES) {
      const file = natText(nat, data.files[nat] ?? [], data.extra ?? { clients: {}, completed: {} });
      entries[file.name] = strToU8(file.text);
      all.push(...file.cut);
    }
    const zipped = zipSync(entries);
    save(`NAT_${stamp}.zip`, zipped.buffer.slice(zipped.byteOffset, zipped.byteOffset + zipped.byteLength) as ArrayBuffer, "application/zip");
    setCut(all);
  };

  const submit = async () => {
    if (!data) return;
    const note = window.prompt(`Record ${data.from} to ${data.to} as submitted to NCVER? Do this only after NCVER accepted the files. Completions reported now are not sent again and the reported unit start dates are locked.\n\nNote (optional, e.g. the AVS submission number):`, "");
    if (note === null) return;
    setBusy(true); setError(""); setSubmitted("");
    try { await avetmissReportSubmit(data.from, data.to, note); setSubmitted(`${data.from} to ${data.to} recorded as submitted to NCVER.`); build(data.from, data.to); }
    catch (e) { setError(e instanceof Error ? e.message : "The period could not be recorded as submitted."); setBusy(false); }
  };
  const alreadySubmitted = !!data?.submissions?.some((x) => x.from === data.from && x.to === data.to);

  // rule-policy: technical avetmiss-reports 2026-12-06 owner (AVETMISS-REPORTS): the years offered (this year and the three before); no configurable value.
  const years = [0, 1, 2, 3].map((n) => String(thisYear - n));
  const ready = data && allProblems.length === 0;

  return <div className="mx-auto max-w-[1500px] space-y-4 pb-12" data-testid="avetmiss-reports">
    <header>
      <h1 className="font-heading text-2xl font-bold text-foreground-950">AVETMISS reports</h1>
      <p className="text-sm text-foreground-500">The NAT files for NCVER (Total VET Activity, AVETMISS release {data?.release ?? "8.0"}{brandText("), built from Skyline and the aXcelerate import. Fix every problem before submitting.")}</p>
    </header>

    <div className="flex flex-wrap items-end gap-2">
      <label className="text-xs font-semibold text-foreground-600">Collection year
        <SearchableSelect aria-label="Collection year" className={field + " mt-1 block"} value={year} onChange={(e) => pickYear(e.target.value)}>
          {years.map((y) => <option key={y} value={y}>{y}</option>)}
          <option value="">Custom period</option>
        </SearchableSelect>
      </label>
      {!year ? <>
        <label className="text-xs font-semibold text-foreground-600">From<DatePicker type="date" className={field + " mt-1 block"} value={from} onChange={(e) => setFrom(e.target.value)} /></label>
        <label className="text-xs font-semibold text-foreground-600">To<DatePicker type="date" className={field + " mt-1 block"} value={to} max={iso(new Date(new Date(from).getTime() + 366 * 864e5))} onChange={(e) => setTo(e.target.value)} /></label>
      </> : null}
      <button type="button" className="rounded-lg bg-primary-600 px-4 py-2 text-sm font-semibold text-white hover:bg-primary-700 disabled:opacity-50" disabled={busy} onClick={() => build(from, to)}>
        <i className="ri-refresh-line mr-1" />{busy ? "Building…" : "Build again"}
      </button>
      <button type="button" className="rounded-lg border border-background-300 bg-white px-4 py-2 text-sm font-semibold text-foreground-800 hover:bg-background-100 disabled:opacity-50" disabled={!data || busy} onClick={downloadAll}>
        <i className="ri-download-2-line mr-1" />Download all (CSV)
      </button>
      <button type="button" data-testid="avetmiss-nat-text" className="rounded-lg border border-primary-300 bg-white px-4 py-2 text-sm font-semibold text-primary-800 hover:bg-primary-50 disabled:opacity-50" disabled={!data || busy}
        title={ready ? "Fixed-width NAT files for NCVER's AVETMISS Validation Software" : "Fix the problems first: the files download, but NCVER's validation will reject them"} onClick={() => void downloadText()}>
        <i className="ri-file-text-line mr-1" />Download NAT files (.txt)
      </button>
      <button type="button" data-testid="avetmiss-submit" className="rounded-lg border border-background-300 bg-white px-4 py-2 text-sm font-semibold text-foreground-800 hover:bg-background-100 disabled:opacity-50" disabled={!ready || busy || alreadySubmitted}
        title={alreadySubmitted ? "This period is already recorded as submitted" : ready ? "After NCVER accepted the files: lock this period" : "Fix the problems first"} onClick={() => void submit()}>
        <i className="ri-lock-line mr-1" />{alreadySubmitted ? "Submitted to NCVER" : "Record as submitted to NCVER"}
      </button>
    </div>
    {/* // rule-policy: technical avetmiss-81-readiness 2026-12-09 owner (AVETMISS-81-READINESS): NCVER AVETMISS layout / standard question; no configurable value. */}
    {submitted ? <p role="status" className="rounded-lg border border-green-200 bg-green-50 px-3 py-2 text-sm text-green-800">{submitted}</p> : null}

    {cut ? <p role="status" className={`rounded-lg border px-3 py-2 text-sm ${cut.length ? "border-amber-200 bg-amber-50 text-amber-900" : "border-green-200 bg-green-50 text-green-800"}`}>
      {cut.length ? <>NAT files downloaded. {cut.length} value{cut.length === 1 ? " was" : "s were"} longer than the field and cut to fit: {cut.slice(0, 8).join("; ")}{cut.length > 8 ? "; …" : ""}</> : "NAT files downloaded (fixed-width, AVETMISS release 8.0). Load them into NCVER's AVETMISS Validation Software to validate and submit."}
    </p> : null}
    {error ? <p role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p> : null}
    {!data ? (error ? null : <LoadingState variant="table" rows={6} columns={4} label="Building the AVETMISS files" />) : <>
      <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
        {/* // rule-policy: technical avetmiss-reports 2026-12-06 owner (AVETMISS-REPORTS): summary tiles of the NAT files; fixed, no configurable value. */}
        <div className={`rounded-xl border px-4 py-3 ${ready ? "border-emerald-200 bg-emerald-50" : "border-amber-200 bg-amber-50"}`}>
          <p className="text-xs font-semibold uppercase text-foreground-500">Status</p>
          <p className={`text-lg font-bold ${ready ? "text-emerald-700" : "text-amber-800"}`}>{ready ? "Ready" : `${allProblems.length} to fix`}</p>
        </div>
        {/* // rule-policy: technical avetmiss-reports 2026-12-06 owner (AVETMISS-REPORTS): summary tiles of the NAT files; fixed, no configurable value. */}
        {[["Students", data.counts.NAT00080 ?? 0], ["Unit enrolments", data.counts.NAT00120 ?? 0], ["Qualifications completed", data.counts.NAT00130 ?? 0], ["Units", data.counts.NAT00060 ?? 0]].map(([label, n]) =>
          <div key={label as string} className="rounded-xl border border-background-200 bg-white px-4 py-3"><p className="text-xs font-semibold uppercase text-foreground-500">{label}</p><p className="text-2xl font-bold text-foreground-950">{n}</p></div>)}
      </div>

      <section className="overflow-x-auto rounded-xl border border-background-200 bg-white">
        <table className="w-full min-w-[720px] text-left text-sm">
          <thead className="bg-background-100 text-xs uppercase text-foreground-600"><tr><th className="p-2">File</th><th className="p-2">Contents</th><th className="p-2 text-right">Rows</th><th className="p-2">Check</th><th className="p-2" /></tr></thead>
          <tbody>{FILES.map(([nat, label]) => {
            const n = byFile[nat] ?? 0;
            return <tr key={nat} className="border-t border-background-100">
              <td className="p-2 font-semibold"><button type="button" className="hover:text-primary-700" onClick={() => setTab(nat)}>{nat}</button></td>
              <td className="p-2">{label}</td>
              <td className="p-2 text-right tabular-nums">{data.counts[nat] ?? 0}</td>
              <td className="p-2">{n ? <button type="button" className="rounded-full bg-amber-100 px-2 py-0.5 text-xs font-semibold text-amber-800" onClick={() => setProblemFilter(nat)}>{n} problem{n === 1 ? "" : "s"}</button>
                : <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-xs font-semibold text-emerald-800">OK</span>}</td>
              {/* AVETMISS-NAT-TEXT-ROW (owner 2026-12-22: "need text here"): each file also downloads as its own fixed-width NAT .txt. */}
              <td className="whitespace-nowrap p-2 text-right">
                <button type="button" data-testid={`avetmiss-txt-${nat}`} className="mr-3 text-xs font-semibold text-primary-700 hover:underline" title="This NAT file, fixed-width text for NCVER"
                  onClick={() => { const f = natText(nat, data.files[nat] ?? [], data.extra ?? { clients: {}, completed: {} }); save(f.name, f.text, "text/plain"); setCut(f.cut); }}>TXT</button>
                <button type="button" className="text-xs font-semibold text-primary-700 hover:underline" onClick={() => save(`${nat}_${stamp}.csv`, toCsv(data.files[nat] ?? []), "text/csv")}>CSV</button>
              </td>
            </tr>;
          })}</tbody>
        </table>
      </section>

      <section className="rounded-xl border border-background-200 bg-white">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-background-100 px-4 py-3">
          <h2 className="font-semibold text-foreground-950">Problems to fix {problemFilter ? `(${problemFilter})` : ""}</h2>
          {problemFilter ? <button type="button" className="text-xs font-semibold text-primary-700 hover:underline" onClick={() => setProblemFilter("")}>Show every file</button> : null}
        </div>
        {!problems.length ? <p className="p-4 text-sm text-emerald-700"><i className="ri-checkbox-circle-line mr-1" />{brandText("No problems: these files pass Skyline’s AVETMISS checks.")}</p> :
          <ul className="divide-y divide-background-100">{problems.map((p, i) => {
            const link = fixLink(p.nat, p.studentId);
            return <li key={`${p.nat}:${p.key}:${i}`} className="flex flex-wrap items-center gap-3 px-4 py-2 text-sm">
              <span className="rounded bg-background-100 px-1.5 py-0.5 text-xs font-semibold text-foreground-700">{p.nat}</span>
              <span className="min-w-0 flex-1"><b>{p.studentName ? `${p.studentName} · ` : ""}{p.key}</b> — {p.problem}</span>
              {link ? <Link to={link[0]} data-testid="avetmiss-fix-link" className="inline-flex items-center gap-1 rounded-md border border-primary-200 bg-primary-50 px-2 py-1 text-xs font-semibold text-primary-700 hover:bg-primary-100"><i className="ri-edit-line" />{link[0].startsWith("/admin/students/") ? "Fix in student record" : `Fix in ${link[1]}`}</Link> : null}
            </li>;
          })}</ul>}
      </section>

      {data.privacyMissing?.length ? <section className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900" data-testid="avetmiss-privacy-missing">
        <p className="font-semibold">{data.privacyMissing.length} reported student{data.privacyMissing.length === 1 ? " has" : "s have"} not acknowledged the NCVER privacy notice</p>
        <p className="text-xs">They see it the next time they sign in to the student portal (imported students did not see it on an application).</p>
        <p className="mt-1 text-xs">{data.privacyMissing.slice(0, 30).map((s, i) => <span key={s.studentId}>{i ? ", " : ""}<Link to={`/admin/students/${s.studentId}`} className="font-semibold hover:underline">{s.name ?? s.client_id}</Link></span>)}{data.privacyMissing.length > 30 ? `, and ${data.privacyMissing.length - 30} more` : ""}</p>
      </section> : null}

      {data.submissions?.length ? <section className="rounded-xl border border-background-200 bg-white px-4 py-3 text-sm">
        <p className="font-semibold text-foreground-950">Periods submitted to NCVER</p>
        <ul className="mt-1 space-y-0.5 text-xs text-foreground-700">{data.submissions.map((x) => <li key={x.id}>{x.from} to {x.to} · recorded {new Date(x.at).toLocaleString("en-AU", { timeZone: rtoZone() })}{x.note ? ` · ${x.note}` : ""}</li>)}</ul>
      </section> : null}

      <section className="rounded-xl border border-background-200 bg-white">
        <div className="flex flex-wrap gap-1 border-b border-background-100 px-3 py-2" role="tablist">
          {FILES.map(([nat]) => <button key={nat} type="button" role="tab" aria-selected={tab === nat} onClick={() => setTab(nat)}
            className={`rounded-full px-3 py-1 text-xs font-semibold ${tab === nat ? "bg-primary-600 text-white" : "text-foreground-700 hover:bg-background-100"}`}>{nat} ({data.counts[nat] ?? 0})</button>)}
        </div>
        {!rows.length ? <p className="p-4 text-sm text-foreground-500">No rows in {tab} for this period.</p> :
          <div className="max-h-[520px] overflow-auto"><table className="w-full text-left text-xs">
            <thead className="sticky top-0 bg-background-100 uppercase text-foreground-600"><tr>{cols.map((c) => <th key={c} className="whitespace-nowrap p-2">{c.replace(/_/g, " ")}</th>)}</tr></thead>
            <tbody>{rows.slice(0, 500).map((r, i) => <tr key={i} className="border-t border-background-100">{cols.map((c) => <td key={c} className="whitespace-nowrap p-2">{PHONE_FIELDS[tab]?.includes(c) || /phone|mobile|fax/.test(c) ? natPhone(r[c]) : show(r[c])}</td>)}</tr>)}</tbody>
          </table>{rows.length > 500 ? <p className="p-2 text-xs text-foreground-500">Showing the first 500 of {rows.length} rows; the CSV has them all.</p> : null}</div>}
      </section>
      <p className="text-xs text-foreground-500">Built {new Date(data.builtAt).toLocaleString("en-AU", { timeZone: rtoZone() })} for {data.from} to {data.to}. &ldquo;Download NAT files (.txt)&rdquo; gives the fixed-width files for NCVER&rsquo;s AVETMISS Validation Software (release 8.0 layout).</p>
    </>}
  </div>;
}
