/**
 * VALIDATION-AND-CURRENCY (owner 2026-12-23): a staff member's professional development in training and assessment and their industry
 * currency activities (Outcome Standards 2025, Standards 3.2(2)(c) and 3.3(2)(a)(ii)). Admins add them on the employee page; records are
 * kept (no delete). The Compliance check flags an active trainer without both kinds within the setting hrms.trainer_currency_months.
 */
import { brandText } from "@/lib/brandText";
import { useCallback, useEffect, useState } from "react";
import { supabase } from "@/pages/admin/lib/supabase";
import FoldCard from "@/components/hr/FoldCard";
import Drawer from "@/components/hr/HrDrawer";
import DatePicker from "@/components/ui/DatePicker";
import { Button } from "@/pages/admin/components/ui";
import { useDataChanged } from "@/lib/liveData";
import { melDay } from "@/lib/annualReports";
import { ruleNumber } from "@/lib/businessRules";

type Row = { id: string; kind: "vet_pd" | "industry_currency"; activity_on: string; hours: number; title: string; details: string | null };
// rule-policy: regulatory validation-and-currency 2026-12-23 owner (VALIDATION-AND-CURRENCY): the two kinds the Standards ask trainers to keep current (Standards 3.2, 3.3); source https://www.legislation.gov.au/F2025L00354/asmade/text; no configurable value.
const KIND: Record<Row["kind"], string> = { vet_pd: "Training and assessment development", industry_currency: "Industry currency" };
const box = "w-full rounded-lg border border-background-300 px-3 py-2 text-sm";
const fmt = (d: string) => new Date(`${d}T00:00:00`).toLocaleDateString("en-AU", { day: "numeric", month: "short", year: "numeric" });

export default function TrainerDevelopmentCard({ profileId }: { profileId: string }) {
  const today = melDay(new Date().toISOString());
  const [rows, setRows] = useState<Row[]>([]), [read, setRead] = useState(false);
  const [error, setError] = useState("");
  const [adding, setAdding] = useState(false);
  const months = ruleNumber("hrms.trainer_currency_months", 12);
  const load = useCallback(async () => {
    const { data, error: e } = await supabase.from("trainer_development").select("id,kind,activity_on,hours,title,details").eq("profile_id", profileId).order("activity_on", { ascending: false }).limit(500);
    if (e) { setError(e.message); return; }
    setRows((data ?? []) as Row[]); setRead(true); setError("");
  }, [profileId]);
  useEffect(() => { void load(); }, [load]);
  useDataChanged(load);
  const since = new Date(`${today}T00:00:00Z`); since.setUTCMonth(since.getUTCMonth() - months);
  const cutoff = since.toISOString().slice(0, 10);
  const recent = (k: Row["kind"]) => rows.some((r) => r.kind === k && r.activity_on >= cutoff);

  const now = (k: Row["kind"]) => (recent(k) ? "up to date" : `none in ${months} months`), summary = error ? "Could not be read" : !read ? "Loading…" : `Training skills: ${now("vet_pd")}. Industry: ${now("industry_currency")}`;
  return <FoldCard title="Development" summary={summary} testId="trainer-development-card"><div data-testid="trainer-development">
    <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
      <h3 className="text-sm font-semibold text-foreground-950">Professional development and industry currency</h3>
      <Button size="sm" variant="outline" onClick={() => setAdding(true)} data-testid="trainer-development-add">Add activity</Button>
    </div>
    <p className="mb-3 text-sm text-foreground-500">{brandText("Trainers keep their training-and-assessment skills and their industry knowledge current (Outcome Standards 2025, Standards 3.2 and 3.3). SLIT asks for both within")} {months} months.</p>
    <div className="mb-3 flex flex-wrap gap-2 text-xs">
      {(Object.keys(KIND) as Row["kind"][]).map((k) => <span key={k} className={`rounded-full px-2.5 py-1 font-semibold ${recent(k) ? "bg-background-100 text-foreground-800" : "bg-background-100 text-foreground-950"}`}>
        {KIND[k]}: {recent(k) ? "current" : `none in ${months} months`}</span>)}
    </div>
    {error ? <p role="alert" className="text-sm text-foreground-950">{error}</p> : null}
    {rows.length ? <ul className="divide-y divide-background-100 rounded-md border border-background-200 text-sm">{rows.map((r) => <li key={r.id} className="px-3 py-2">
      <p className="font-medium text-foreground-950">{r.title} <span className="font-normal text-foreground-500">· {KIND[r.kind]} · {fmt(r.activity_on)} · {r.hours} h</span></p>
      {r.details ? <p className="text-xs text-foreground-600">{r.details}</p> : null}
    </li>)}</ul> : <p className="text-sm text-foreground-500">No activities recorded yet.</p>}
    {adding ? <AddActivity profileId={profileId} today={today} onClose={() => setAdding(false)} onSaved={() => { setAdding(false); void load(); }} /> : null}
  </div></FoldCard>;
}

function AddActivity({ profileId, today, onClose, onSaved }: { profileId: string; today: string; onClose: () => void; onSaved: () => void }) {
  const [f, setF] = useState({ kind: "vet_pd" as Row["kind"], activity_on: today, hours: "1", title: "", details: "" });
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const hours = Number(f.hours);
  const ready = f.title.trim().length >= 3 && hours > 0 && hours <= 200;
  const save = async () => {
    setBusy(true); setError("");
    const { error: e } = await supabase.from("trainer_development").insert({ profile_id: profileId, kind: f.kind, activity_on: f.activity_on, hours, title: f.title.trim(), details: f.details.trim() || null });
    setBusy(false);
    if (e) setError(e.message); else onSaved();
  };
  return <Drawer title="Add a development activity" onClose={onClose} width="narrow" testId="trainer-development-drawer">
    <div className="space-y-3 text-sm">
      <label className="block font-semibold">Kind<select className={`${box} mt-1 font-normal`} value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value as Row["kind"] })}>
        {(Object.keys(KIND) as Row["kind"][]).map((k) => <option key={k} value={k}>{KIND[k]}</option>)}</select></label>
      <p className="text-xs text-foreground-500">{f.kind === "vet_pd" ? "For example: an assessment or student-support workshop, moderation, a TAE update." : "For example: work placement in industry, an industry event, manufacturer training, a licence renewal."}</p>
      <label className="block font-semibold">Date<DatePicker className={`${box} mt-1 font-normal`} max={today} required value={f.activity_on} onChange={(e) => setF({ ...f, activity_on: e.target.value })} /></label>
      <label className="block font-semibold">Hours<input type="number" min={0.5} max={200} step={0.5} className={`${box} mt-1 font-normal`} value={f.hours} onChange={(e) => setF({ ...f, hours: e.target.value })} /></label>
      <label className="block font-semibold">What it was<input className={`${box} mt-1 font-normal`} maxLength={200} value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} /></label>
      <label className="block font-semibold">Details (provider, evidence held)<textarea className={`${box} mt-1 font-normal`} rows={3} maxLength={2000} value={f.details} onChange={(e) => setF({ ...f, details: e.target.value })} /></label>
      {error ? <p role="alert" className="text-foreground-950">{error}</p> : null}
      <button type="button" disabled={!ready || busy} onClick={() => void save()} className="w-full rounded-lg bg-primary-600 px-4 py-2 font-semibold text-white disabled:opacity-50">{busy ? "Saving…" : "Save activity"}</button>
    </div>
  </Drawer>;
}
