/**
 * ANNUAL-REPORTING-INPUTS (owner 2026-12-22, "how do u enter input which is missing for all item show me what to do properly"):
 * what Skyline cannot work out for a yearly report is typed here, in a drawer per report, and kept in public.annual_report_inputs
 * (one row per report and year): the CEO's ADC confirmations, the Quality Indicator survey results, the ARC / CARC invoice and payment,
 * agents' non-monetary benefits, and for every report when and with what reference it was lodged.
 */
import { brandText } from "@/lib/brandText";
import { useCallback, useEffect, useRef, useState } from "react";
import Drawer from "@/components/ui/Drawer";
import DatePicker from "@/components/ui/DatePicker";
import SearchableSelect from "@/components/ui/SearchableSelect";
import { supabase } from "@/pages/admin/lib/supabase";
import type { ReportKey } from "@/lib/annualReports";
import { FIELDS, CHOICES, CONTROL_ROLES, cleanTyped, inputProblems, suggestions, adcEvidence, fitProperEvidence, startingAnswers, type ReportInput, type SuggestCtx, type PersonInControl } from "@/lib/annualReportInputs";
import { melDay } from "@/lib/annualReports";
import { parseInvoice } from "@/lib/invoiceRead";
import { adminListStaff } from "@/lib/staffApi";
import { summarise, type SurveyInvite } from "@/lib/qiSurvey";

// rule-policy: technical annual-reporting-inputs 2026-12-22 owner (ANNUAL-REPORTING-INPUTS): reference length matches the table check (200); no configurable value.
const REF_MAX = 200;
// rule-policy: technical annual-reporting-inputs 2026-12-22 owner (ANNUAL-REPORTING-INPUTS): a long answer, at most 4000 characters (the row is at most 20 kB); no configurable value.
const LONG_MAX = 4000;

export default function AnnualReportInputs({ year, report, name, input, ctx, onClose, onSaved }: {
  ctx: SuggestCtx | null;
  year: number; report: ReportKey; name: string; input?: ReportInput; onClose: () => void; onSaved: (v: ReportInput) => void;
}) {
  const [data, setData] = useState<ReportInput["data"]>(input?.data ?? {});
  const [lodged, setLodged] = useState(input?.lodged_on ?? "");
  const [reference, setReference] = useState(input?.reference ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => { setData(input?.data ?? {}); setLodged(input?.lodged_on ?? ""); setReference(input?.reference ?? ""); }, [input]);
  const spec = FIELDS[report];
  const touched = useRef(false);
  const set = (k: string, v: string | boolean) => { touched.current = true; setData((d) => ({ ...d, [k]: v })); };
  // PERSONS-IN-CONTROL: the Fit and Proper register backs the ADC declaration.
  const [people, setPeople] = useState<PersonInControl[] | null>(null);
  const [person, setPerson] = useState({ full_name: "", role: CONTROL_ROLES[0], declared_on: melDay(new Date().toISOString()) });
  // INVOICE-READ / PERSONS-IN-CONTROL (owner 2026-12-22, "i really dont want text boxes"): people are picked from the staff list and
  // invoices are read from their PDF; typing is only the fallback.
  const [staff, setStaff] = useState<{ name: string; jobTitle: string }[]>([]);
  const [other, setOther] = useState(false);
  // rule-policy: technical invoice-read 2026-12-22 owner (INVOICE-READ): display / reading format; no configurable value.
  useEffect(() => { if (report === "adc") void adminListStaff(["active"], "", 500).then((r) => setStaff(r.rows.map((x) => ({ name: x.name, jobTitle: x.jobTitle ?? "" })))).catch(() => setStaff([])); }, [report]);
  // QI-SURVEYS: survey links for the year's learners and employers; the QI answers come from the replies.
  type Invite = SurveyInvite & { student_id: string | null; employer_name: string | null };
  const [invites, setInvites] = useState<Invite[]>([]);
  const [employer, setEmployer] = useState("");
  const [copied, setCopied] = useState("");
  const loadInvites = useCallback(() => { void supabase.from("qi_survey_invites").select("kind,answered_at,answers,student_id,employer_name").eq("report_year", year).then(({ data: rows }) => setInvites((rows ?? []) as Invite[])); }, [year]);
  useEffect(() => { if (report === "qi") loadInvites(); }, [report, loadInvites]);
  const learnerLinks = async () => {
    const have = new Set(invites.filter((i) => i.kind === "learner").map((i) => i.student_id));
    const rows = (ctx?.learnerIds ?? []).filter((id) => !have.has(id)).map((id) => ({ report_year: year, kind: "learner", student_id: id }));
    if (!rows.length) return;
    const { error: e } = await supabase.from("qi_survey_invites").insert(rows);
    if (e) setError(e.message); else loadInvites();
  };
  const addEmployer = async () => {
    const { error: e } = await supabase.from("qi_survey_invites").insert({ report_year: year, kind: "employer", employer_name: employer.trim() });
    if (e) setError(e.message); else { setEmployer(""); loadInvites(); }
  };
  // PUBLIC-FUNCTION-HARDENING (owner 2026-12-22): links are not stored; the database makes the same link again for an Admin.
  const copyLinks = async (kind: "learner" | "employer") => {
    const { data: rows, error: e } = await supabase.rpc("qi_survey_links", { p_year: year, p_kind: kind });
    if (e) { setError(e.message); return; }
    const text = ((rows ?? []) as { employerName: string | null; token: string }[]).map((i) => `${i.employerName ?? ""}${i.employerName ? ": " : ""}${window.location.origin}/survey/${i.token}`).join("\n");
    await navigator.clipboard.writeText(text); setCopied(kind);
  };
  const [reading, setReading] = useState("");
  const [manual, setManual] = useState(false);
  const readInvoice = async (file: File) => {
    setReading("Reading the invoice…"); setError("");
    try {
      const [pdf, worker] = await Promise.all([import("pdfjs-dist/legacy/build/pdf.mjs"), import("pdfjs-dist/legacy/build/pdf.worker.min.mjs?url")]);
      pdf.GlobalWorkerOptions.workerSrc = worker.default;
      const doc = await pdf.getDocument({ data: new Uint8Array(await file.arrayBuffer()) }).promise;
      let text = "";
      for (let n = 1; n <= Math.min(doc.numPages, 4); n++) text += " " + ((await (await doc.getPage(n)).getTextContent()).items as { str?: string }[]).map((x) => x.str ?? "").join(" ");
      void (doc as unknown as { destroy?: () => Promise<void> }).destroy?.();
      const got = parseInvoice(text);
      touched.current = true;
      setData((d) => ({ ...d, invoice_file: file.name, ...(got.invoice_no ? { invoice_no: got.invoice_no } : {}), ...(got.amount ? { amount: got.amount } : {}), ...(got.due_on ? { due_on: got.due_on } : {}) }));
      // rule-policy: technical invoice-read 2026-12-22 owner (INVOICE-READ): display / reading format; no configurable value.
      const missed = [!got.invoice_no && "invoice number", !got.amount && "amount", !got.due_on && "due date"].filter(Boolean);
      setReading(missed.length ? `Read from ${file.name}. Not found: ${missed.join(", ")}; check the invoice and type ${missed.length === 1 ? "it" : "them"} below.` : `Read from ${file.name}${got.issuer ? ` (${got.issuer})` : ""}.`);
      if (missed.length) setManual(true);
    } catch { setReading(""); setError("This file could not be read. Upload the invoice PDF you received (not a scan or photo), or type the details."); setManual(true); }
  };
  const loadPeople = () => { void supabase.from("persons_in_control").select("id,full_name,role,declared_on,active").order("full_name").then(({ data: rows, error: e }) => { if (e) setError(e.message); else setPeople((rows ?? []) as PersonInControl[]); }); };
  useEffect(() => { if (report === "adc") loadPeople(); }, [report]);
  const savePerson = async (p: Partial<PersonInControl> & { id?: string }) => {
    setError("");
    const res = p.id ? await supabase.from("persons_in_control").update(p).eq("id", p.id) : await supabase.from("persons_in_control").insert(p);
    if (res.error) { setError(res.error.message); return false; }
    loadPeople(); return true;
  };
  const today = melDay(new Date().toISOString());
  const problems = inputProblems(year, report, { data, lodged_on: lodged || null, reference: reference || null }, today);
  const blocked = Object.keys(problems).length > 0;
  // ANNUAL-REPORTING-INPUTS (owner 2026-12-22, "put default answer for user ... so user can pick"): suggested answers from Skyline's records.
  const sug = ctx ? suggestions(report, ctx) : {};
  const evidence: Record<string, { ok: boolean; text: string }> = ctx && report === "adc" ? { ...adcEvidence(ctx), fit_proper: fitProperEvidence(people ?? [], year) } : {};
  // Nothing saved yet: start from Skyline's answers (suggestions, and each declaration whose evidence is met) so nothing has to be typed.
  const start = ctx && (report !== "adc" || people) && !input?.id ? JSON.stringify(startingAnswers(report, ctx, evidence)) : "";
  useEffect(() => { if (start && !touched.current) setData(JSON.parse(start) as ReportInput["data"]); }, [start]);
  // Every suggestion for an empty answer, and every declaration Skyline's records back that is not ticked yet.
  const empty: [string, { value: string | boolean }][] = [...Object.entries(sug).filter(([k]) => !String(data[k] ?? "").trim() && (k !== "notes" || Object.values(evidence).every((e) => e.ok))),
    ...Object.entries(evidence).filter(([k, e]) => e.ok && data[k] !== true).map(([k]): [string, { value: boolean }] => [k, { value: true }])];
  const hint = (k: string) => {
    const g = sug[k];
    if (!g || String(data[k] ?? "") === g.value || (k === "notes" && Object.values(evidence).some((e) => !e.ok))) return null;
    return <span className="mt-1 flex items-start gap-2 rounded-md bg-sky-50 px-2 py-1.5 font-normal text-sky-900" data-testid={`annual-suggest-${k}`}>
      <i className="ri-lightbulb-line mt-0.5" /><span className="min-w-0 flex-1"><b className="line-clamp-2">{g.value}</b><span className="block text-[11px] text-sky-800">{g.why}</span></span>
      <button type="button" className="shrink-0 rounded border border-sky-300 bg-white px-2 py-0.5 text-xs font-semibold text-sky-800 hover:bg-sky-100" onClick={() => set(k, g.value)}>Use</button>
    </span>;
  };
  const picks = (k: string) => CHOICES[k] && report === "qi" ? <span className="mt-1 block space-y-1 font-normal">
    <span className="block text-[11px] text-foreground-500">Or pick a wording, then edit it to match your survey results:</span>
    {CHOICES[k].map((c, i) => <button key={i} type="button" data-testid={`annual-choice-${k}-${i}`} className="block w-full rounded-md border border-background-200 bg-white px-2 py-1 text-left text-xs text-foreground-800 hover:border-primary-300 hover:bg-primary-50" onClick={() => set(k, c)}>{c}</button>)}
  </span> : null;
  const say = (k: string) => problems[k] ? <span className="mt-1 block font-normal text-red-600" data-testid={`annual-input-problem-${k}`}>{problems[k]}</span> : null;

  const save = async () => {
    if (blocked) return;
    setBusy(true); setError("");
    const paid = report === "arc" || report === "carc" ? String(data.paid_on ?? "") : "";
    const row = { report_year: year, report, data, lodged_on: paid || lodged || null, reference: (paid ? String(data.receipt ?? "") : reference).trim() || null };
    const res = input?.id
      ? await supabase.from("annual_report_inputs").update(row).eq("id", input.id).select("id").single()
      : await supabase.from("annual_report_inputs").insert(row).select("id").single();
    setBusy(false);
    if (res.error) { setError(res.error.message); return; }
    onSaved({ id: (res.data as { id: string }).id, data, lodged_on: row.lodged_on, reference: row.reference });
  };

  const box = "mt-1 block w-full rounded-lg border border-background-300 bg-white px-3 py-2 text-sm";
  return <Drawer title={`${name} · ${year}`} onClose={onClose} width="narrow" testId="annual-inputs"
    actions={<button type="button" data-testid="annual-inputs-save" disabled={busy || blocked} title={blocked ? "Fix the answers in red first" : undefined} onClick={() => void save()} className="rounded-lg bg-primary-600 px-4 py-2 text-sm font-semibold text-white hover:bg-primary-700 disabled:opacity-50">{busy ? "Saving…" : "Save"}</button>}>
    <div className="space-y-5 text-sm">
      <section>
        <h3 className="font-semibold text-foreground-950">What to do</h3>
        <ol className="mt-1 list-decimal space-y-1 pl-5 text-foreground-700">{spec.steps.map((s) => <li key={s}>{s}</li>)}</ol>
      </section>
      {report === "qi" ? <section className="space-y-2 rounded-lg border border-background-200 p-3" data-testid="qi-surveys">
        <h3 className="font-semibold text-foreground-950">{brandText("Surveys in Skyline")}</h3>
        <p className="text-xs text-foreground-500">Each learner and employer gets their own link; the counts and findings below fill themselves from the replies.</p>
        {(["learner", "employer"] as const).map((k) => { const sm = summarise(k, invites); return <div key={k} className="flex flex-wrap items-center gap-2 border-b border-background-100 py-1 text-xs">
          <span className="min-w-0 flex-1"><b>{k === "learner" ? "Learners" : "Employers"}</b>: {sm.sent} sent, {sm.returned} returned</span>
          {sm.sent > sm.returned ? <button type="button" data-testid={`qi-copy-${k}`} className="rounded border border-background-300 px-2 py-1 font-semibold hover:bg-background-100" onClick={() => void copyLinks(k)}>{copied === k ? "Copied" : "Copy unanswered links"}</button> : null}
        </div>; })}
        {(ctx?.learnerIds?.length ?? 0) > invites.filter((i) => i.kind === "learner").length
          ? <button type="button" data-testid="qi-learner-links" className="rounded-lg bg-primary-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-primary-700" onClick={() => void learnerLinks()}>Create links for {(ctx?.learnerIds?.length ?? 0) - invites.filter((i) => i.kind === "learner").length} learners reported in {year}</button> : null}
        <div className="flex gap-2">
          {/* // rule-policy: technical compliance-registers 2026-12-22 owner (COMPLIANCE-REGISTERS): display / design data; no configurable value. */}
          <input className="min-w-0 flex-1 rounded-lg border border-background-300 px-2 py-1.5 text-xs" placeholder="Employer name" maxLength={160} value={employer} onChange={(e) => setEmployer(e.target.value)} />
          <button type="button" data-testid="qi-employer-add" disabled={employer.trim().length < 2} className="rounded-lg border border-primary-300 px-3 py-1.5 text-xs font-semibold text-primary-700 disabled:opacity-50" onClick={() => void addEmployer()}>Add employer link</button>
        </div>
      </section> : null}
      {spec.fields.length ? <section className="space-y-3">
        <div className="flex items-center justify-between gap-2"><h3 className="font-semibold text-foreground-950">Your answers</h3>
          {empty.length ? <button type="button" data-testid="annual-use-all" className="rounded-lg border border-sky-300 bg-sky-50 px-3 py-1 text-xs font-semibold text-sky-800 hover:bg-sky-100" onClick={() => setData((d) => ({ ...d, ...Object.fromEntries(empty.map(([k, g]) => [k, g.value])) }))}><i className="ri-magic-line mr-1" />Use {empty.length} suggestion{empty.length === 1 ? "" : "s"}</button> : null}</div>
        {report === "adc" ? <p className="text-xs text-foreground-500">{brandText("The CEO ticks each declaration only when it is true; Skyline shows what backs it.")}</p> : null}
        {(report === "arc" || report === "carc") && !manual ? <div className="space-y-2" data-testid="annual-invoice">
          <label className="flex cursor-pointer items-center justify-center gap-2 rounded-lg border-2 border-dashed border-primary-300 bg-primary-50 px-3 py-4 text-sm font-semibold text-primary-800 hover:bg-primary-100">
            <i className="ri-file-upload-line text-lg" />{data.invoice_no ? "Upload a different invoice" : `Upload the ${report === "arc" ? "ASQA" : "Department's"} invoice (PDF)`}
            <input type="file" accept="application/pdf" className="hidden" data-testid="annual-invoice-file" onChange={(e) => { const file = e.target.files?.[0]; if (file) void readInvoice(file); e.target.value = ""; }} />
          </label>
          {reading ? <p className="text-xs text-foreground-600">{reading}</p> : null}
          {data.invoice_no || data.amount ? <dl className="grid grid-cols-3 gap-2 rounded-lg border border-background-200 p-2 text-xs">
            <div><dt className="text-foreground-500">Invoice</dt><dd className="font-semibold">{String(data.invoice_no ?? "—")}</dd></div>
            <div><dt className="text-foreground-500">Amount</dt><dd className="font-semibold">{data.amount ? `$${String(data.amount)}` : "—"}</dd></div>
            {/* // rule-policy: technical invoice-read 2026-12-22 owner (INVOICE-READ): display / reading format; no configurable value. */}
            <div><dt className="text-foreground-500">Due</dt><dd className="font-semibold">{String(data.due_on ?? "—")}</dd></div>
          </dl> : null}
          {data.invoice_no ? <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="font-semibold text-foreground-700">Paid on</span>
            <DatePicker className="rounded border border-background-300 px-2 py-1 text-xs" min={`${year}-01-01`} max={today} value={String(data.paid_on ?? "")} aria-label="Paid on" onChange={(e) => set("paid_on", e.target.value)} />
            {data.paid_on !== today ? <button type="button" data-testid="annual-paid-today" className="rounded border border-emerald-300 bg-emerald-50 px-2 py-1 font-semibold text-emerald-800 hover:bg-emerald-100" onClick={() => set("paid_on", today)}>Paid today</button> : null}
            {say("paid_on")}
          </div> : null}
          <button type="button" className="text-xs font-semibold text-primary-700 hover:underline" onClick={() => setManual(true)}>Type the details instead</button>
        </div> : spec.fields.filter((f) => !(report === "adc" && f.key === "notes" && spec.fields.every((t) => t.kind !== "tick" || data[t.key] === true))).map((f) => f.kind === "tick"
          // rule-policy: technical annual-reporting-inputs 2026-12-22 owner (ANNUAL-REPORTING-INPUTS): display / answer format; no configurable value.
          ? <label key={f.key} className="flex items-start gap-2 rounded-lg border border-background-200 p-3"><input type="checkbox" className="mt-0.5" checked={data[f.key] === true} onChange={(e) => set(f.key, e.target.checked)} /><span>{f.label}{f.required ? <span className="text-red-600"> *</span> : null}{evidence[f.key] ? <span className={`mt-1 block text-xs ${evidence[f.key].ok ? "text-emerald-700" : "text-amber-700"}`}><i className={`${evidence[f.key].ok ? "ri-checkbox-circle-line" : "ri-error-warning-line"} mr-1`} />{evidence[f.key].text}</span> : null}</span></label>
          : <label key={f.key} className="block text-xs font-semibold text-foreground-600">{f.label}{f.required ? <span className="text-red-600"> *</span> : null}
            {/* // rule-policy: technical annual-reporting-inputs 2026-12-22 owner (ANNUAL-REPORTING-INPUTS): display / answer format; no configurable value. */}
            {f.kind === "long" ? <textarea rows={3} maxLength={LONG_MAX} className={box} value={String(data[f.key] ?? "")} onChange={(e) => set(f.key, e.target.value)} />
              : f.kind === "date" ? <DatePicker className={box} min={`${year}-01-01`} max={f.key === "paid_on" ? today : undefined} value={String(data[f.key] ?? "")} onChange={(e) => set(f.key, e.target.value)} />
              // rule-policy: technical annual-reporting-inputs 2026-12-22 owner (ANNUAL-REPORTING-INPUTS): display / answer format; no configurable value.
              : <input className={box} inputMode={f.kind === "text" ? undefined : "decimal"} maxLength={REF_MAX} value={String(data[f.key] ?? "")}
                  onChange={(e) => set(f.key, cleanTyped(f.kind, e.target.value))} />}
            {say(f.key)}
            {hint(f.key)}
            {picks(f.key)}
          </label>)}
      </section> : null}
      {report === "adc" ? <section className="space-y-2 rounded-lg border border-background-200 p-3" data-testid="persons-in-control">
        <h3 className="font-semibold text-foreground-950">People in control (Fit and Proper)</h3>
        <p className="text-xs text-foreground-500">{brandText("Everyone who controls or manages SLIT. Each signs a Fit and Proper Person declaration every year; record the date here.")}</p>
        {(people ?? []).map((p) => <div key={p.id} className={`flex flex-wrap items-center gap-2 border-b border-background-100 py-1 text-xs ${p.active ? "" : "opacity-50"}`}>
          <span className="min-w-0 flex-1"><b>{p.full_name}</b> · {p.role}</span>
          <DatePicker className="rounded border border-background-300 px-2 py-1 text-xs" max={today} value={p.declared_on ?? ""} aria-label={`Declaration date for ${p.full_name}`} onChange={(e) => void savePerson({ id: p.id, declared_on: e.target.value || null })} />
          <button type="button" className="rounded border border-background-300 px-2 py-1 font-semibold hover:bg-background-100" onClick={() => void savePerson({ id: p.id, active: !p.active })}>{p.active ? "No longer in control" : "In control again"}</button>
        </div>)}
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-[1fr_auto_auto_auto]">
          {/* // rule-policy: technical persons-in-control 2026-12-22 owner (PERSONS-IN-CONTROL): display / record format; no configurable value. */}
          {other || !staff.length ? <input className="rounded-lg border border-background-300 px-2 py-1.5 text-xs" placeholder="Full name (not on staff)" maxLength={120} value={person.full_name} onChange={(e) => setPerson({ ...person, full_name: e.target.value.replace(/[^A-Za-z .'-]/g, "") })} />
            : <SearchableSelect aria-label="Person" data-testid="persons-in-control-pick" className="rounded-lg border border-background-300 px-2 py-1.5 text-xs" value={person.full_name}
                onChange={(e) => { if (e.target.value === "__other") { setOther(true); setPerson({ ...person, full_name: "" }); return; } const st = staff.find((x) => x.name === e.target.value); setPerson({ ...person, full_name: e.target.value, role: CONTROL_ROLES.find((r) => st?.jobTitle && r.toLowerCase().includes(st.jobTitle.toLowerCase())) ?? person.role }); }}>
                <option value="">Pick a person</option>
                {staff.filter((x) => !(people ?? []).some((p) => p.full_name === x.name)).map((x) => <option key={x.name} value={x.name}>{x.name}{x.jobTitle ? ` · ${x.jobTitle}` : ""}</option>)}
                <option value="__other">Someone not on staff…</option>
              </SearchableSelect>}
          <SearchableSelect aria-label="Role" className="rounded-lg border border-background-300 px-2 py-1.5 text-xs" value={person.role} onChange={(e) => setPerson({ ...person, role: e.target.value })}>{CONTROL_ROLES.map((r) => <option key={r} value={r}>{r}</option>)}</SearchableSelect>
          <DatePicker className="rounded-lg border border-background-300 px-2 py-1.5 text-xs" max={today} value={person.declared_on} aria-label="Declaration signed on" onChange={(e) => setPerson({ ...person, declared_on: e.target.value })} />
          <button type="button" data-testid="persons-in-control-add" disabled={person.full_name.trim().length < 2} className="rounded-lg bg-primary-600 px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-50"
            onClick={() => void savePerson({ full_name: person.full_name.trim(), role: person.role, declared_on: person.declared_on || null }).then((ok) => { if (ok) { setPerson({ full_name: "", role: CONTROL_ROLES[0], declared_on: today }); setOther(false); } })}>Add</button>
        </div>
      </section> : null}
      {report === "arc" || report === "carc" ? null : <section className="space-y-3 rounded-lg bg-background-50 p-3">
        <h3 className="font-semibold text-foreground-950">Mark as lodged</h3>
        <label className="block text-xs font-semibold text-foreground-600">Lodged on
          <DatePicker className={box} min={`${year}-01-01`} max={today} value={lodged} onChange={(e) => setLodged(e.target.value)} data-testid="annual-inputs-lodged" />
          {say("lodged")}
        </label>
        <label className="block text-xs font-semibold text-foreground-600">Reference (submission or receipt number)
          <input className={box} maxLength={REF_MAX} value={reference} onChange={(e) => setReference(e.target.value)} />
          {say("reference")}
        </label>
      </section>}
      {error ? <p role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-red-700">{error}</p> : null}
    </div>
  </Drawer>;
}
