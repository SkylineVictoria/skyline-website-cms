// TRAINER-BILLABLE-SPLIT (owner 2026-12-21): trainer hours delivered, week by week. Billable is per trainer: each week the first hours up to
// the trainer's billable hours are billable, the rest non-billable (a class crossing the line is split); no limits = all billable. An Admin /
// RTO Manager signs off each ended week with every class delivered; a later change shows as an Adjustment (re-sign or dismiss with a reason).
// Punches, days worked and leave are not part of trainer hours (subcontractor trainers do not use HRMS).
// rule-policy: technical trainer-billable-split 2026-12-21 owner (TRAINER-BILLABLE-SPLIT): display and calls; the rules live in the database and fixedRules.ts; no configurable value.
import { useDataChanged } from "@/lib/liveData";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import Drawer from "@/components/ui/Drawer";
import { AdminError, AdminLoading, PageHeader } from "@/pages/admin/components/ui";
import {
  trainerHours, trainerHoursDetail, trainerWeekAdjustmentDismiss, trainerWeekSignoff, trainerWeekSignoffMany, trainerWeekSignoffUndo, trainerWeekSignoffsList,
  type TrainerHoursDetail, type TrainerHoursRow, type TrainerWeek, type TrainerWeekStatus,
} from "@/lib/hrmsApi";
import DatePicker from "@/components/ui/DatePicker";
import SearchableSelect from "@/components/ui/SearchableSelect";

const TAG = "inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-semibold";
const INPUT = "mt-1 block rounded-md border border-background-300 bg-white px-3 py-2 text-sm font-normal";
// rule-policy: technical trainer-billable-split 2026-12-21 owner (TRAINER-BILLABLE-SPLIT): display of the trainer hours and sign-off; no configurable value.
const BTN = "rounded-md border border-background-300 bg-white px-3 py-1.5 text-sm font-semibold text-foreground-800 hover:bg-background-50 disabled:cursor-not-allowed disabled:opacity-50";
const PRIMARY = "rounded-md bg-primary-600 px-3 py-1.5 text-sm font-semibold text-white hover:bg-primary-700 disabled:cursor-not-allowed disabled:opacity-50";

const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const day = (s: string) => new Date(`${s}T00:00:00`).toLocaleDateString("en-AU", { weekday: "short", day: "numeric", month: "short" });
const when = (s: string) => new Date(s).toLocaleDateString("en-AU", { day: "numeric", month: "short", year: "numeric" });
// rule-policy: technical trainer-billable-split 2026-12-21 owner (TRAINER-BILLABLE-SPLIT): display of the trainer hours and sign-off; no configurable value.
const hrs = (n: number | null | undefined) => `${Number(n ?? 0).toLocaleString("en-AU", { maximumFractionDigits: 2 })} h`;
const signed = (n: number) => `${n > 0 ? "+" : n < 0 ? "−" : "±"}${hrs(Math.abs(n))}`;
const weekLabel = (w: { monday: string; sunday: string }) => `${day(w.monday)} – ${day(w.sunday)}`;

const STATUS: Record<TrainerWeekStatus, { label: string; cls: string }> = {
  open: { label: "Open", cls: "bg-background-100 text-foreground-700" },
  ready: { label: "Ready to sign off", cls: "bg-primary-100 text-primary-900" },
  signed: { label: "Signed off", cls: "bg-green-100 text-green-800" },
  adjustment: { label: "Adjustment", cls: "bg-amber-100 text-amber-900" },
};

function presets() {
  const t = new Date(); const y = t.getFullYear(); const m = t.getMonth();
  const mon = new Date(t); mon.setDate(t.getDate() - ((t.getDay() + 6) % 7));
  const back = (d: Date, n: number) => { const x = new Date(d); x.setDate(d.getDate() + n); return x; };
  return [
    { key: "last-week", label: "Last week", from: iso(back(mon, -7)), to: iso(back(mon, -1)) },
    { key: "this-week", label: "This week", from: iso(mon), to: iso(back(mon, 6)) },
    // rule-policy: technical trainer-billable-split 2026-12-21 owner (TRAINER-BILLABLE-SPLIT): display of the trainer hours and sign-off; no configurable value.
    { key: "last-4", label: "Last 4 weeks", from: iso(back(mon, -28)), to: iso(back(mon, -1)) },
    { key: "month", label: "This month", from: iso(new Date(y, m, 1)), to: iso(t) },
    { key: "last-month", label: "Last month", from: iso(new Date(y, m - 1, 1)), to: iso(new Date(y, m, 0)) },
  ];
}

function download(name: string, lines: (string | number | null)[][]) {
  const q = (v: string | number | null) => `"${String(v ?? "").replace(/"/g, '""')}"`;
  const url = URL.createObjectURL(new Blob([lines.map((l) => l.map(q).join(",")).join("\r\n")], { type: "text/csv" }));
  const a = document.createElement("a"); a.href = url; a.download = name; a.click(); URL.revokeObjectURL(url);
}

function Badge({ w }: { w: TrainerWeek }) {
  const s = STATUS[w.status];
  // rule-policy: technical trainer-billable-split 2026-12-21 owner (TRAINER-BILLABLE-SPLIT): display of the trainer hours and sign-off; no configurable value.
  return <span className={`${TAG} ${s.cls}`} data-testid="trainer-week-status">{w.status === "adjustment" ? <i className="ri-error-warning-line" aria-hidden="true" /> : w.status === "signed" ? <i className="ri-checkbox-circle-line" aria-hidden="true" /> : null}{s.label}</span>;
}

type Line = { row: TrainerHoursRow; week: TrainerWeek };

/** Trainer hours delivered with the weekly sign-off. Used on LMS › Hours delivered (Trainer hours tab) and Staff › Trainer hours. */
export function TrainerHoursReport() {
  const [params, setParams] = useSearchParams();
  const ranges = useMemo(presets, []);
  const [preset, setPreset] = useState("last-week");
  const [from, setFrom] = useState(ranges[0].from);
  const [to, setTo] = useState(ranges[0].to);
  const [q, setQ] = useState("");
  // rule-policy: technical trainer-billable-split 2026-12-21 owner (TRAINER-BILLABLE-SPLIT): display of the trainer hours and sign-off; no configurable value.
  const [status, setStatus] = useState<"" | TrainerWeekStatus>("");
  const [data, setData] = useState<{ rows: TrainerHoursRow[]; canSign: boolean; from: string; to: string } | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [bulk, setBulk] = useState(false);
  const open = params.get("open");

  const load = useCallback(async () => {
    try { setError(""); const r = await trainerHours(from, to); setData({ rows: r.rows, canSign: r.canSign, from: r.from, to: r.to }); }
    catch (e) { setError(e instanceof Error ? e.message : "The trainer hours could not be loaded."); }
  }, [from, to]);
  useEffect(() => { setData(null); void load(); }, [load]);
  useDataChanged(load); // LIVE-DATA: reload when data changes

  const lines: Line[] = useMemo(() => (data?.rows ?? [])
    .filter((r) => r.name.toLowerCase().includes(q.trim().toLowerCase()))
    .flatMap((row) => row.weeks.map((week) => ({ row, week })))
    .filter((l) => !status || l.week.status === status), [data, q, status]);
  const key = (l: Line) => `${l.row.profileId}|${l.week.monday}`;
  // rule-policy: technical trainer-billable-split 2026-12-21 owner (TRAINER-BILLABLE-SPLIT): display of the trainer hours and sign-off; no configurable value.
  const ready = lines.filter((l) => l.week.status === "ready" && l.week.canSign);
  const chosen = ready.filter((l) => picked.has(key(l)));
  const sum = (k: "billable" | "nonBillable" | "total") => lines.reduce((s, l) => s + Number(l.week[k]), 0);
  // rule-policy: technical trainer-billable-split 2026-12-21 owner (TRAINER-BILLABLE-SPLIT): display of the trainer hours and sign-off; no configurable value.
  const count = (s: TrainerWeekStatus) => (data?.rows ?? []).reduce((n, r) => n + r.weeks.filter((w) => w.status === s).length, 0);
  const pick = (k: string) => { setPreset(k); const p = ranges.find((x) => x.key === k); if (p) { setFrom(p.from); setTo(p.to); } };
  const setOpen = (id: string | null) => { const n = new URLSearchParams(params); if (id) n.set("open", id); else n.delete("open"); setParams(n, { replace: !id }); };
  const toggle = (k: string) => setPicked((s) => { const n = new Set(s); if (n.has(k)) n.delete(k); else n.add(k); return n; });

  const exportSigned = async () => {
    try {
      const rows = await trainerWeekSignoffsList(data?.from ?? from, data?.to ?? to);
      // rule-policy: technical trainer-billable-split 2026-12-21 owner (TRAINER-BILLABLE-SPLIT): display of the trainer hours and sign-off; no configurable value.
      download(`trainer-hours-signed-off-${data?.from ?? from}-to-${data?.to ?? to}.csv`, [["Trainer", "Week (Monday)", "Billable hours", "Non-billable hours", "Total hours", "Signed off by", "Signed off at", "Note"],
        ...rows.map((r) => [r.trainer, r.week, r.billable, r.nonBillable, r.total, r.signedBy, new Date(r.signedAt).toLocaleString("en-AU"), r.note])]);
    // rule-policy: technical trainer-billable-split 2026-12-21 owner (TRAINER-BILLABLE-SPLIT): display of the trainer hours and sign-off; no configurable value.
    } catch (e) { setError(e instanceof Error ? e.message : "The signed-off weeks could not be exported."); }
  };

  return (
    <div>
      <div className="flex flex-wrap items-end gap-3">
        <label className="text-sm font-semibold">Period
          <SearchableSelect className={INPUT} value={preset} onChange={(e) => pick(e.target.value)}>
            {ranges.map((r) => <option key={r.key} value={r.key}>{r.label}</option>)}<option value="custom">Custom dates</option>
          </SearchableSelect></label>
        {preset === "custom" ? <>
          <label className="text-sm font-semibold">From<DatePicker className={INPUT} value={from} max={to} onChange={(e) => e.target.value && setFrom(e.target.value)} /></label>
          <label className="text-sm font-semibold">To<DatePicker className={INPUT} value={to} min={from} onChange={(e) => e.target.value && setTo(e.target.value)} /></label>
        </> : null}
        {/* // rule-policy: technical trainer-billable-split 2026-12-21 owner (TRAINER-BILLABLE-SPLIT): display of the trainer hours and sign-off; no configurable value. */}
        <label className="text-sm font-semibold">Status
          <SearchableSelect className={INPUT} value={status} onChange={(e) => setStatus(e.target.value as "" | TrainerWeekStatus)} data-testid="trainer-hours-status-filter">
            <option value="">All weeks</option>{(Object.keys(STATUS) as TrainerWeekStatus[]).map((s) => <option key={s} value={s}>{STATUS[s].label}</option>)}
          </SearchableSelect></label>
        <label className="text-sm font-semibold">Search<input className={`${INPUT} w-52`} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Trainer name" /></label>
        <button type="button" className={`${BTN} ml-auto`} disabled={!data} onClick={() => void exportSigned()}><i className="ri-download-2-line mr-1" aria-hidden="true" />Export signed-off (CSV)</button>
      </div>
      {/* // rule-policy: technical trainer-billable-split 2026-12-21 owner (TRAINER-BILLABLE-SPLIT): display of the trainer hours and sign-off; no configurable value. */}
      {data ? <p className="mt-2 text-xs text-foreground-500">Whole weeks, Monday to Sunday: {day(data.from)} – {day(data.to)}. Only delivered classes count.</p> : null}
      {notice ? <p role="status" className="mt-3 rounded-md border border-green-200 bg-green-50 px-3 py-2 text-sm text-green-900">{notice}</p> : null}

      {error ? <AdminError message={error} onRetry={() => void load()} /> : !data ? <AdminLoading label="Loading trainer hours…" variant="table" /> : <>
        <div className="mt-4 grid grid-cols-2 gap-3 md:grid-cols-5">
          {[["Billable", hrs(sum("billable"))], ["Non-billable", hrs(sum("nonBillable"))], ["Total delivered", hrs(sum("total"))],
            ["Ready to sign off", String(count("ready"))], ["Adjustments", String(count("adjustment"))]].map(([a, b]) =>
            <div key={a} className={`rounded-xl border p-3 ${a === "Adjustments" && count("adjustment") ? "border-amber-300 bg-amber-50" : "border-background-200 bg-background-50"}`}>
              <p className="text-xs text-foreground-600">{a}</p><p className="text-xl font-semibold text-foreground-950">{b}</p></div>)}
        </div>
        {data.canSign && ready.length ? <div className="mt-3 flex flex-wrap items-center gap-2 rounded-lg border border-primary-200 bg-primary-50 px-3 py-2 text-sm">
          <span className="text-primary-900">{chosen.length ? `${chosen.length} of ${ready.length} ready week${ready.length === 1 ? "" : "s"} picked` : `${ready.length} week${ready.length === 1 ? " is" : "s are"} ready to sign off`}</span>
          {/* // rule-policy: technical trainer-billable-split 2026-12-21 owner (TRAINER-BILLABLE-SPLIT): display of the trainer hours and sign-off; no configurable value. */}
          <button type="button" className={`${PRIMARY} ml-auto`} onClick={() => { setNotice(""); setBulk(true); }} data-testid="trainer-hours-bulk">
            Sign off {chosen.length ? `${chosen.length} picked` : `all ${ready.length}`}</button>
        </div> : null}
        {/* // rule-policy: technical trainer-billable-split 2026-12-21 owner (TRAINER-BILLABLE-SPLIT): display of the trainer hours and sign-off; no configurable value. */}
        {!lines.length ? <p className="mt-6 rounded-xl border border-dashed border-background-300 p-6 text-center text-sm text-foreground-600">No trainer weeks{status ? ` with the status ${STATUS[status].label}` : ""} in this period.</p> :
          <div className="mt-4 overflow-x-auto rounded-xl border border-background-200">
            <table className="w-full min-w-[820px] text-sm">
              <thead className="bg-background-100 text-left text-xs uppercase text-foreground-600"><tr>
                {data.canSign ? <th scope="col" className="w-8 px-3 py-2"><span className="sr-only">Pick</span></th> : null}
                {/* // rule-policy: technical trainer-billable-split 2026-12-21 owner (TRAINER-BILLABLE-SPLIT): display of the trainer hours and sign-off; no configurable value. */}
                {["Trainer", "Week", "Billable", "Non-billable", "Total", "Classes", "Status"].map((h) => <th key={h} scope="col" className="px-3 py-2">{h}</th>)}</tr></thead>
              <tbody className="divide-y divide-background-200">
                {lines.map((l) => <tr key={key(l)} className="align-top">
                  {/* // rule-policy: technical trainer-billable-split 2026-12-21 owner (TRAINER-BILLABLE-SPLIT): display of the trainer hours and sign-off; no configurable value. */}
                  {data.canSign ? <td className="px-3 py-2">{l.week.status === "ready" && l.week.canSign
                    ? <input type="checkbox" aria-label={`Pick ${l.row.name}, ${weekLabel(l.week)}`} checked={picked.has(key(l))} onChange={() => toggle(key(l))} /> : null}</td> : null}
                  <td className="px-3 py-2"><button type="button" className="font-semibold text-primary-700 underline" onClick={() => setOpen(l.row.profileId)}>{l.row.name}</button></td>
                  <td className="px-3 py-2 whitespace-nowrap">{weekLabel(l.week)}</td>
                  <td className="px-3 py-2">{hrs(l.week.billable)}</td>
                  <td className="px-3 py-2">{hrs(l.week.nonBillable)}</td>
                  <td className="px-3 py-2 font-semibold">{hrs(l.week.total)}</td>
                  <td className="px-3 py-2 text-xs text-foreground-600">{l.week.delivered} delivered{l.week.pending ? <span className="block text-amber-800">{l.week.pending} not delivered yet</span> : null}</td>
                  <td className="px-3 py-2"><Badge w={l.week} />
                    {l.week.signoff ? <p className="mt-1 text-xs text-foreground-500">Signed off by {l.week.signoff.by || "—"} on {when(l.week.signoff.at)}</p> : null}
                    {l.week.adjustment ? <p className="mt-1 text-xs text-amber-900">Billable {signed(l.week.adjustment.billable)} · Non-billable {signed(l.week.adjustment.nonBillable)}</p> : null}</td>
                </tr>)}
              </tbody>
            </table>
          </div>}
      </>}
      {open ? <TrainerDrawer profileId={open} from={from} to={to} onClose={() => setOpen(null)} onChanged={(m) => { setNotice(m); void load(); }} /> : null}
      {bulk ? <BulkDrawer items={(chosen.length ? chosen : ready).map((l) => ({ profileId: l.row.profileId, week: l.week.monday, label: `${l.row.name} · ${weekLabel(l.week)} · ${hrs(l.week.total)}` }))}
        onClose={() => setBulk(false)} onDone={(m) => { setBulk(false); setPicked(new Set()); setNotice(m); void load(); }} /> : null}
    </div>
  );
}

function BulkDrawer({ items, onClose, onDone }: { items: { profileId: string; week: string; label: string }[]; onClose: () => void; onDone: (m: string) => void }) {
  const [note, setNote] = useState(""); const [busy, setBusy] = useState(false); const [error, setError] = useState("");
  const run = async () => {
    setBusy(true); setError("");
    try {
      const r = await trainerWeekSignoffMany(items.map(({ profileId, week }) => ({ profileId, week })), note.trim() || null);
      if (r.failed.length) { setError(`${r.signed} signed off. Not signed: ${r.failed.map((f) => f.error).join(" · ")}`); setBusy(false); return; }
      onDone(`${r.signed} week${r.signed === 1 ? "" : "s"} signed off.`);
    // rule-policy: technical trainer-billable-split 2026-12-21 owner (TRAINER-BILLABLE-SPLIT): display of the trainer hours and sign-off; no configurable value.
    } catch (e) { setError(e instanceof Error ? e.message : "The weeks were not signed off."); setBusy(false); }
  };
  // rule-policy: technical trainer-billable-split 2026-12-21 owner (TRAINER-BILLABLE-SPLIT): display of the trainer hours and sign-off; no configurable value.
  return <Drawer title={`Sign off ${items.length} week${items.length === 1 ? "" : "s"}`} onClose={onClose} testId="trainer-hours-bulk-drawer"
    actions={<div className="flex gap-2"><button type="button" className={BTN} onClick={onClose}>Cancel</button>
      <button type="button" className={PRIMARY} disabled={busy} onClick={() => void run()}>{busy ? "Signing off…" : "Sign off"}</button></div>}>
    <div className="space-y-3 text-sm">
      {/* // rule-policy: technical trainer-billable-split 2026-12-21 owner (TRAINER-BILLABLE-SPLIT): display of the trainer hours and sign-off; no configurable value. */}
      <p className="text-foreground-600">Each week&rsquo;s billable and non-billable hours are saved as they are now and will not change. A later class change shows as an adjustment.</p>
      <ul className="max-h-72 divide-y divide-background-200 overflow-y-auto rounded-md border border-background-200">{items.map((i) => <li key={`${i.profileId}${i.week}`} className="px-3 py-1.5">{i.label}</li>)}</ul>
      {/* // rule-policy: technical trainer-billable-split 2026-12-21 owner (TRAINER-BILLABLE-SPLIT): display of the trainer hours and sign-off; no configurable value. */}
      <label className="block text-xs font-semibold text-foreground-700">Note (optional)<textarea className={`${INPUT} w-full`} rows={2} maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} /></label>
      {error ? <p role="alert" className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-red-800">{error}</p> : null}
    </div>
  </Drawer>;
}

const TAGS: Record<string, { label: string; cls: string }> = {
  billable: { label: "Billable", cls: "bg-green-100 text-green-800" },
  non_billable: { label: "Non-billable", cls: "bg-sky-100 text-sky-900" },
  split: { label: "Split", cls: "bg-violet-100 text-violet-900" },
  joined: { label: "Joined (counted once)", cls: "bg-background-100 text-foreground-600" },
};

function WeekCard({ profileId, w, onChanged }: { profileId: string; w: TrainerWeek; onChanged: (m: string) => void }) {
  const [form, setForm] = useState<null | "sign" | "undo" | "dismiss">(null);
  const [text, setText] = useState(""); const [busy, setBusy] = useState(false); const [error, setError] = useState("");
  const go = async () => {
    setBusy(true); setError("");
    try {
      // rule-policy: technical trainer-billable-split 2026-12-21 owner (TRAINER-BILLABLE-SPLIT): display of the trainer hours and sign-off; no configurable value.
      if (form === "sign") { await trainerWeekSignoff(profileId, w.monday, text.trim() || null); onChanged(`Week of ${day(w.monday)} signed off.`); }
      else if (form === "undo") { await trainerWeekSignoffUndo(profileId, w.monday, text.trim()); onChanged(`Sign-off for the week of ${day(w.monday)} undone.`); }
      else if (form === "dismiss") { await trainerWeekAdjustmentDismiss(profileId, w.monday, text.trim()); onChanged(`Adjustment for the week of ${day(w.monday)} dismissed.`); }
      setForm(null); setText("");
    } catch (e) { setError(e instanceof Error ? e.message : "Not saved."); } finally { setBusy(false); }
  };
  const needsReason = form === "undo" || form === "dismiss";
  return <li className="rounded-lg border border-background-200 p-3" data-testid="trainer-week-card">
    <div className="flex flex-wrap items-center justify-between gap-2"><p className="font-semibold">{weekLabel(w)}</p><Badge w={w} /></div>
    <p className="mt-1 text-sm">Billable <b>{hrs(w.billable)}</b> · Non-billable <b>{hrs(w.nonBillable)}</b> · Total <b>{hrs(w.total)}</b>
      <span className="text-xs text-foreground-500"> · {w.delivered} delivered{w.pending ? `, ${w.pending} not delivered yet` : ""}</span></p>
    {w.signoff ? <p className="mt-1 text-xs text-foreground-600"><i className="ri-checkbox-circle-line text-green-700" aria-hidden="true" /> Signed off by {w.signoff.by || "—"} on {when(w.signoff.at)}{w.signoff.note ? ` · “${w.signoff.note}”` : ""}</p> : null}
    {/* // rule-policy: technical trainer-billable-split 2026-12-21 owner (TRAINER-BILLABLE-SPLIT): display of the trainer hours and sign-off; no configurable value. */}
    {w.dismissed && w.status === "signed" ? <p className="mt-1 text-xs text-foreground-500">Adjustment dismissed by {w.dismissed.by || "—"} on {when(w.dismissed.at)}: {w.dismissed.reason}</p> : null}
    {w.status === "open" && w.pending ? <p className="mt-1 text-xs text-foreground-500">Can be signed off once the week has ended and every class is delivered.</p> : null}
    {w.adjustment ? <div className="mt-2 rounded-md bg-amber-50 p-2 text-xs text-amber-950">
      <p className="font-semibold">Changed since the sign-off: billable {signed(w.adjustment.billable)}, non-billable {signed(w.adjustment.nonBillable)} (now {hrs(w.live.billable)} + {hrs(w.live.nonBillable)})</p>
      <ul className="mt-1 space-y-0.5">{w.adjustment.classes.map((c) => { const x = c.after ?? c.before; return <li key={`${c.id}${c.change}`}>
        {c.change === "added" ? "Added" : c.change === "removed" ? "No longer in this week" : "Changed"}: {x ? `${day(x.date)} ${x.start}–${x.end} ${x.unit ?? ""}` : c.id}
        {c.before && c.after ? ` (was ${hrs(c.before.billable)} + ${hrs(c.before.nonBillable)}, now ${hrs(c.after.billable)} + ${hrs(c.after.nonBillable)})` : ""}</li>; })}</ul></div> : null}
    {w.canSign || w.signoff ? <div className="mt-2 flex flex-wrap gap-2">
      {/* // rule-policy: technical trainer-billable-split 2026-12-21 owner (TRAINER-BILLABLE-SPLIT): display of the trainer hours and sign-off; no configurable value. */}
      {w.status === "ready" ? <button type="button" className={PRIMARY} onClick={() => { setForm("sign"); setError(""); }}>Sign off</button> : null}
      {w.status === "adjustment" ? <>
        <button type="button" className={PRIMARY} disabled={!w.canSign || w.pending > 0} title={w.pending ? "Every class must be delivered first" : undefined} onClick={() => { setForm("sign"); setError(""); }}>Re-sign with the new figures</button>
        <button type="button" className={BTN} onClick={() => { setForm("dismiss"); setError(""); }}>Dismiss</button></> : null}
      {w.signoff ? <button type="button" className={BTN} onClick={() => { setForm("undo"); setError(""); }}>Undo sign-off</button> : null}
    </div> : null}
    {form ? <div className="mt-2 space-y-2 rounded-md border border-background-200 bg-background-50 p-2">
      <label className="block text-xs font-semibold text-foreground-700">{needsReason ? "Reason" : "Note (optional)"}
        {/* // rule-policy: technical trainer-billable-split 2026-12-21 owner (TRAINER-BILLABLE-SPLIT): display of the trainer hours; no configurable value. */}
        <input className={`${INPUT} w-full`} maxLength={500} value={text} onChange={(e) => setText(e.target.value)} placeholder={form === "dismiss" ? "e.g. Paid as agreed with the trainer" : form === "undo" ? "e.g. Signed off too early" : ""} /></label>
      {error ? <p role="alert" className="text-xs font-semibold text-red-700">{error}</p> : null}
      <div className="flex justify-end gap-2"><button type="button" className={BTN} onClick={() => setForm(null)}>Cancel</button>
        <button type="button" className={PRIMARY} disabled={busy || (needsReason && text.trim().length < 3)} onClick={() => void go()}>{busy ? "Saving…" : form === "sign" ? "Sign off" : form === "undo" ? "Undo sign-off" : "Dismiss"}</button></div>
    </div> : null}
  </li>;
}

function TrainerDrawer({ profileId, from, to, onClose, onChanged }: { profileId: string; from: string; to: string; onClose: () => void; onChanged: (m: string) => void }) {
  const [d, setD] = useState<TrainerHoursDetail | null>(null);
  const [error, setError] = useState("");
  const load = useCallback(async () => {
    try { setError(""); setD(await trainerHoursDetail(profileId, from, to)); } catch (e) { setError(e instanceof Error ? e.message : "The trainer's hours could not be loaded."); }
  }, [profileId, from, to]);
  useEffect(() => { void load(); }, [load]);
  useDataChanged(load); // LIVE-DATA: reload when data changes

  return (
    <Drawer title={d ? d.name : "Trainer hours"} onClose={onClose} testId="trainer-hours-drawer">
      {error ? <AdminError message={error} onRetry={() => void load()} compact /> : !d ? <AdminLoading label="Loading…" variant="inline" /> : <div className="space-y-5">
        <p className="text-sm text-foreground-600">{day(d.from)} – {day(d.to)}</p>
        <div className="grid grid-cols-3 gap-2 text-center text-sm">
          {/* // rule-policy: technical trainer-billable-split 2026-12-21 owner (TRAINER-BILLABLE-SPLIT): display of the trainer hours; no configurable value. */}
          {[["Billable", hrs(d.billable)], ["Non-billable", hrs(d.nonBillable)], ["Total delivered", hrs(d.classHours)]].map(([a, b]) =>
            <div key={a} className="rounded-lg bg-background-100 p-2"><p className="text-xs text-foreground-600">{a}</p><p className="font-semibold">{b}</p></div>)}
        </div>
        <section>
          {/* // rule-policy: technical trainer-billable-split 2026-12-21 owner (TRAINER-BILLABLE-SPLIT): display of the trainer hours; no configurable value. */}
          <h3 className="text-sm font-semibold text-foreground-950">Weeks</h3>
          {/* // rule-policy: technical trainer-billable-split 2026-12-21 owner (TRAINER-BILLABLE-SPLIT): display of the trainer hours and sign-off; no configurable value. */}
          {!d.weeks.length ? <p className="text-sm text-foreground-600">No classes in this period.</p>
            : <ul className="mt-1 space-y-2">{d.weeks.map((w) => <WeekCard key={w.monday} profileId={profileId} w={w} onChanged={(m) => { onChanged(m); void load(); }} />)}</ul>}
        </section>
        <section>
          <h3 className="text-sm font-semibold text-foreground-950">By batch and unit</h3>
          {!d.units.length ? <p className="text-sm text-foreground-600">No classes in this period.</p> :
            <table className="mt-1 w-full text-sm"><tbody className="divide-y divide-background-200">
              {d.units.map((u) => <tr key={`${u.batch}-${u.unit}`}>
                <td className="py-1.5">{u.batch} · {u.unit ?? "—"}{u.unitName ? <span className="block text-xs text-foreground-500">{u.unitName}</span> : null}</td>
                <td className="py-1.5 text-right">{u.delivered} delivered · <b>{hrs(u.hours)}</b>
                  <span className="block text-xs text-foreground-500">{hrs(u.billable)} billable · {hrs(u.nonBillable)} non-billable{u.pending ? ` · ${u.pending} not delivered yet` : ""}</span></td>
              </tr>)}</tbody></table>}
        </section>
        <section>
          <h3 className="text-sm font-semibold text-foreground-950">Classes</h3>
          <ul className="mt-1 divide-y divide-background-200 text-sm">
            {/* // rule-policy: technical trainer-billable-split 2026-12-21 owner (TRAINER-BILLABLE-SPLIT): display of the trainer hours; no configurable value. */}
            {d.days.map((x) => <li key={x.date} className="grid grid-cols-[6.5rem_1fr] gap-2 py-2">
              <p className="font-semibold">{day(x.date)}</p>
              <div className="space-y-1">{x.classes.map((c) => <p key={c.id} className={c.state === "delivered" ? "text-foreground-800" : "text-foreground-500"}>
                {/* // rule-policy: technical trainer-billable-split 2026-12-21 owner (TRAINER-BILLABLE-SPLIT): display of the trainer hours; no configurable value. */}
                {c.start}–{c.end} · {c.unit ?? "Class"}{c.batch ? ` · ${c.batch}` : ""} · {hrs(c.hours)}{" "}
                {/* // rule-policy: technical trainer-billable-split 2026-12-21 owner (TRAINER-BILLABLE-SPLIT): display of the trainer hours and sign-off; no configurable value. */}
                {c.tag ? <span className={`${TAG} ${TAGS[c.tag].cls}`}>{TAGS[c.tag].label}{c.tag === "split" ? `: ${hrs(c.billable)} + ${hrs(c.nonBillable)}` : ""}</span>
                  : <span className="text-xs">{c.state === "waiting" ? "being rescheduled" : "not delivered yet"}</span>}</p>)}</div>
            </li>)}
            {/* // rule-policy: technical trainer-billable-split 2026-12-21 owner (TRAINER-BILLABLE-SPLIT): display of the trainer hours; no configurable value. */}
            {!d.days.length ? <li className="py-3 text-foreground-600">No classes in this period.</li> : null}
          </ul>
        </section>
      </div>}
    </Drawer>
  );
}

/** Staff › Trainer hours: the same report with its page header. */
export default function TrainerHoursPage() {
  return <div>
    {/* // rule-policy: technical trainer-billable-split 2026-12-21 owner (TRAINER-BILLABLE-SPLIT): display of the trainer hours; no configurable value. */}
    <PageHeader breadcrumb="HRMS" title="Trainer hours" description="Hours from the classes each trainer delivered, split into billable and non-billable by the trainer's hours a week, and signed off week by week." />
    <TrainerHoursReport />
  </div>;
}
