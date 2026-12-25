// TRAINER-BILLABLE-SPLIT (owner 2026-12-21): trainer hours delivered, week by week. Billable is per trainer: each week the first hours up to
// the trainer's billable hours are billable, the rest non-billable (a class crossing the line is split); no limits = all billable. An Admin /
// RTO Manager signs off each ended week with every class delivered; a later change shows as an Adjustment (re-sign or dismiss with a reason).
// Punches, days worked and leave are not part of trainer hours (subcontractor trainers do not use HRMS).
// rule-policy: technical trainer-billable-split 2026-12-21 owner (TRAINER-BILLABLE-SPLIT): display and calls; the rules live in the database and fixedRules.ts; no configurable value.
import { useDataChanged } from "@/lib/liveData";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import Drawer from "@/components/hr/HrDrawer";
import HrTable from "@/components/hr/HrTable";
import { Badge, LINK, SummaryRow, Toolbar, Saved } from "@/components/hr/HrUi";
import { SearchBox } from "@/pages/admin/components/ListControls";
import { showName } from "@/lib/personName";
import { AdminError, AdminLoading, Button, PageHeader } from "@/pages/admin/components/ui";
import {
  trainerHours, trainerHoursDetail, trainerWeekAdjustmentDismiss, trainerWeekSignoff, trainerWeekSignoffMany, trainerWeekSignoffUndo, trainerWeekSignoffsList,
  type TrainerHoursDetail, type TrainerHoursRow, type TrainerWeek, type TrainerWeekStatus,
} from "@/lib/hrmsApi";
import DatePicker from "@/components/ui/DatePicker";
import SearchableSelect from "@/components/ui/SearchableSelect";

const INPUT = "mt-1 block rounded-md border border-background-300 bg-background-50 px-3 py-2 text-sm font-normal";
const BAR = "w-full rounded-md border border-background-300 bg-background-50 px-3 py-2 text-sm";
// rule-policy: technical trainer-billable-split 2026-12-21 owner (TRAINER-BILLABLE-SPLIT): display of the trainer hours and sign-off; no configurable value.

const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const day = (s: string) => new Date(`${s}T00:00:00`).toLocaleDateString("en-AU", { weekday: "short", day: "numeric", month: "short" });
const when = (s: string) => new Date(s).toLocaleDateString("en-AU", { day: "numeric", month: "short", year: "numeric" });
// rule-policy: technical trainer-billable-split 2026-12-21 owner (TRAINER-BILLABLE-SPLIT): display of the trainer hours and sign-off; no configurable value.
const hrs = (n: number | null | undefined) => `${Number(n ?? 0).toLocaleString("en-AU", { maximumFractionDigits: 2 })} h`;
const signed = (n: number) => `${n > 0 ? "+" : n < 0 ? "−" : "±"}${hrs(Math.abs(n))}`;
const weekLabel = (w: { monday: string; sunday: string }) => `${day(w.monday)} – ${day(w.sunday)}`;

const STATUS: Record<TrainerWeekStatus, { label: string; tone: "muted" | "warn" | "success" | "primary" }> = {
  open: { label: "Open", tone: "muted" },
  ready: { label: "Ready to sign off", tone: "warn" },
  signed: { label: "Signed off", tone: "success" },
  adjustment: { label: "Adjustment", tone: "primary" },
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

function WeekBadge({ w }: { w: TrainerWeek }) {
  // rule-policy: technical trainer-billable-split 2026-12-21 owner (TRAINER-BILLABLE-SPLIT): display of the trainer hours and sign-off; no configurable value.
  return <span data-testid="trainer-week-status"><Badge tone={STATUS[w.status].tone}>{STATUS[w.status].label}</Badge></span>;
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
      <Toolbar>
        <div className="w-full sm:w-44"><SearchableSelect aria-label="Period" className={BAR} value={preset} onChange={(e) => pick(e.target.value)}>
            {ranges.map((r) => <option key={r.key} value={r.key}>{r.label}</option>)}<option value="custom">Custom dates</option>
          </SearchableSelect></div>
        {preset === "custom" ? <>
          <div className="w-full sm:w-40"><DatePicker aria-label="From" className={BAR} value={from} max={to} onChange={(e) => e.target.value && setFrom(e.target.value)} /></div>
          <div className="w-full sm:w-40"><DatePicker aria-label="To" className={BAR} value={to} min={from} onChange={(e) => e.target.value && setTo(e.target.value)} /></div>
        </> : null}
        {/* // rule-policy: technical trainer-billable-split 2026-12-21 owner (TRAINER-BILLABLE-SPLIT): display of the trainer hours and sign-off; no configurable value. */}
        <div className="w-full sm:w-44"><SearchableSelect aria-label="Status" className={BAR} value={status} onChange={(e) => setStatus(e.target.value as "" | TrainerWeekStatus)} data-testid="trainer-hours-status-filter">
            <option value="">All weeks</option>{(Object.keys(STATUS) as TrainerWeekStatus[]).map((s) => <option key={s} value={s}>{STATUS[s].label}</option>)}
          </SearchableSelect></div>
        <div className="w-full sm:w-56"><SearchBox label="Search trainers" placeholder="Search a trainer" value={q} onSearch={setQ} /></div>
        <Button size="sm" variant="outline" icon="ri-download-2-line" className="sm:ml-auto" disabled={!data} onClick={() => void exportSigned()}>Export signed-off (CSV)</Button>
      </Toolbar>
      {/* // rule-policy: technical trainer-billable-split 2026-12-21 owner (TRAINER-BILLABLE-SPLIT): display of the trainer hours and sign-off; no configurable value. */}
      {data ? <p className="mb-3 text-xs text-foreground-600">Whole weeks, Monday to Sunday: {day(data.from)} – {day(data.to)}. Only delivered classes count.</p> : null}
      <Saved text={notice} onDone={() => setNotice("")} />

      {error ? <AdminError message={error} onRetry={() => void load()} /> : !data ? <AdminLoading label="Loading trainer hours…" variant="table" /> : <>
        <dl className="mb-3 flex flex-wrap gap-x-6 gap-y-1 text-sm text-foreground-600">
          {[["Billable", hrs(sum("billable"))], ["Non-billable", hrs(sum("nonBillable"))], ["Total delivered", hrs(sum("total"))]].map(([a, b]) => <div key={a} className="flex gap-1.5"><dt>{a}</dt><dd className="font-semibold text-foreground-950">{b}</dd></div>)}
        </dl>
        <SummaryRow active={status} onPick={(k) => setStatus(k as "" | TrainerWeekStatus)} items={[{ key: "ready", label: "Ready to sign off", count: count("ready"), alert: true }, { key: "adjustment", label: "Adjustments", count: count("adjustment"), alert: true }]} />
        {data.canSign && ready.length ? <div className="mb-3 flex flex-wrap items-center gap-2 rounded-card border border-background-200 bg-background-50 px-3 py-2 text-sm">
          <span className="text-foreground-800">{chosen.length ? `${chosen.length} of ${ready.length} ready week${ready.length === 1 ? "" : "s"} picked` : `${ready.length} week${ready.length === 1 ? " is" : "s are"} ready to sign off`}</span>
          {/* // rule-policy: technical trainer-billable-split 2026-12-21 owner (TRAINER-BILLABLE-SPLIT): display of the trainer hours and sign-off; no configurable value. */}
          <Button className="ml-auto" onClick={() => { setNotice(""); setBulk(true); }} data-testid="trainer-hours-bulk">
            Sign off {chosen.length ? `${chosen.length} picked` : `all ${ready.length}`}</Button>
        </div> : null}
        {/* // rule-policy: technical trainer-billable-split 2026-12-21 owner (TRAINER-BILLABLE-SPLIT): display of the trainer hours and sign-off; no configurable value. */}
        <HrTable rows={lines} rowKey={key} onOpen={(l) => setOpen(l.row.profileId)} selected={(l) => picked.has(key(l))} emptyIcon="ri-time-line" empty="No trainer weeks" emptyText={`Nothing${status ? ` with the status ${STATUS[status].label}` : ""} in this period.`}
          columns={[
            ...(data.canSign ? [{ key: "pick", label: "Pick", quiet: true, width: "w-10", cell: (l: Line) => (l.week.status === "ready" && l.week.canSign ? <input type="checkbox" className="accent-primary-600" aria-label={`Pick ${l.row.name}, ${weekLabel(l.week)}`} checked={picked.has(key(l))} onChange={() => toggle(key(l))} /> : null) }] : []),
            { key: "trainer", label: "Trainer", width: "w-[20%]", sort: (l) => showName(l.row.name), cell: (l) => <button type="button" className={LINK} onClick={() => setOpen(l.row.profileId)}>{showName(l.row.name)}</button> },
            { key: "week", label: "Week", sort: (l) => l.week.monday, cell: (l) => weekLabel(l.week) },
            { key: "billable", label: "Billable", num: true, width: "w-24", sort: (l) => Number(l.week.billable), cell: (l) => hrs(l.week.billable) },
            { key: "nonBillable", label: "Non-billable", num: true, width: "w-28", sort: (l) => Number(l.week.nonBillable), cell: (l) => hrs(l.week.nonBillable) },
            { key: "total", label: "Total", num: true, width: "w-24", sort: (l) => Number(l.week.total), cell: (l) => <b>{hrs(l.week.total)}</b> },
            { key: "classes", label: "Classes", extra: true, cell: (l) => <>{l.week.delivered} delivered{l.week.pending ? <span className="block text-xs text-primary-800">{l.week.pending} not delivered yet</span> : null}</> },
            { key: "status", label: "Status", cell: (l) => <><WeekBadge w={l.week} />
              {l.week.signoff ? <span className="mt-1 block text-xs text-foreground-600">By {l.week.signoff.by || "—"}, {when(l.week.signoff.at)}</span> : null}
              {l.week.adjustment ? <span className="mt-1 block text-xs text-primary-900">Billable {signed(l.week.adjustment.billable)} · Non-billable {signed(l.week.adjustment.nonBillable)}</span> : null}</> },
          ]} />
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
    footer={<><Button variant="outline" onClick={onClose}>Cancel</Button><Button disabled={busy} onClick={() => void run()}>{busy ? "Signing off…" : "Sign off"}</Button></>}>
    <div className="space-y-3 text-sm">
      {/* // rule-policy: technical trainer-billable-split 2026-12-21 owner (TRAINER-BILLABLE-SPLIT): display of the trainer hours and sign-off; no configurable value. */}
      <p className="text-foreground-600">Each week&rsquo;s billable and non-billable hours are saved as they are now and will not change. A later class change shows as an adjustment.</p>
      <ul className="max-h-72 divide-y divide-background-200 overflow-y-auto rounded-md border border-background-200">{items.map((i) => <li key={`${i.profileId}${i.week}`} className="px-3 py-1.5">{i.label}</li>)}</ul>
      {/* // rule-policy: technical trainer-billable-split 2026-12-21 owner (TRAINER-BILLABLE-SPLIT): display of the trainer hours and sign-off; no configurable value. */}
      <label className="block text-xs font-semibold text-foreground-700">Note (optional)<textarea className={`${INPUT} w-full`} rows={2} maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} /></label>
      {error ? <p role="alert" className="rounded-md border border-primary-200 bg-primary-50 px-3 py-2 text-primary-800">{error}</p> : null}
    </div>
  </Drawer>;
}

const TAGS: Record<string, string> = { billable: "Billable", non_billable: "Non-billable", split: "Split", joined: "Joined (counted once)" };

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
    <div className="flex flex-wrap items-center justify-between gap-2"><p className="font-semibold">{weekLabel(w)}</p><WeekBadge w={w} /></div>
    <p className="mt-1 text-sm">Billable <b>{hrs(w.billable)}</b> · Non-billable <b>{hrs(w.nonBillable)}</b> · Total <b>{hrs(w.total)}</b>
      <span className="text-xs text-foreground-500"> · {w.delivered} delivered{w.pending ? `, ${w.pending} not delivered yet` : ""}</span></p>
    {w.signoff ? <p className="mt-1 text-xs text-foreground-600"><i className="ri-checkbox-circle-line text-foreground-800" aria-hidden="true" /> Signed off by {w.signoff.by || "—"} on {when(w.signoff.at)}{w.signoff.note ? ` · “${w.signoff.note}”` : ""}</p> : null}
    {/* // rule-policy: technical trainer-billable-split 2026-12-21 owner (TRAINER-BILLABLE-SPLIT): display of the trainer hours and sign-off; no configurable value. */}
    {w.dismissed && w.status === "signed" ? <p className="mt-1 text-xs text-foreground-500">Adjustment dismissed by {w.dismissed.by || "—"} on {when(w.dismissed.at)}: {w.dismissed.reason}</p> : null}
    {w.status === "open" && w.pending ? <p className="mt-1 text-xs text-foreground-500">Can be signed off once the week has ended and every class is delivered.</p> : null}
    {w.adjustment ? <div className="mt-2 rounded-md bg-primary-50 p-2 text-xs text-primary-950">
      <p className="font-semibold">Changed since the sign-off: billable {signed(w.adjustment.billable)}, non-billable {signed(w.adjustment.nonBillable)} (now {hrs(w.live.billable)} + {hrs(w.live.nonBillable)})</p>
      <ul className="mt-1 space-y-0.5">{w.adjustment.classes.map((c) => { const x = c.after ?? c.before; return <li key={`${c.id}${c.change}`}>
        {c.change === "added" ? "Added" : c.change === "removed" ? "No longer in this week" : "Changed"}: {x ? `${day(x.date)} ${x.start}–${x.end} ${x.unit ?? ""}` : c.id}
        {c.before && c.after ? ` (was ${hrs(c.before.billable)} + ${hrs(c.before.nonBillable)}, now ${hrs(c.after.billable)} + ${hrs(c.after.nonBillable)})` : ""}</li>; })}</ul></div> : null}
    {w.canSign || w.signoff ? <div className="mt-2 flex flex-wrap gap-2">
      {/* // rule-policy: technical trainer-billable-split 2026-12-21 owner (TRAINER-BILLABLE-SPLIT): display of the trainer hours and sign-off; no configurable value. */}
      {w.status === "ready" ? <Button size="sm" onClick={() => { setForm("sign"); setError(""); }}>Sign off</Button> : null}
      {w.status === "adjustment" ? <>
        <Button size="sm" disabled={!w.canSign || w.pending > 0} title={w.pending ? "Every class must be delivered first" : undefined} onClick={() => { setForm("sign"); setError(""); }}>Re-sign with the new figures</Button>
        <Button size="sm" variant="outline" onClick={() => { setForm("dismiss"); setError(""); }}>Dismiss</Button></> : null}
      {w.signoff ? <Button size="sm" variant="outline" onClick={() => { setForm("undo"); setError(""); }}>Undo sign-off</Button> : null}
    </div> : null}
    {form ? <div className="mt-2 space-y-2 rounded-md border border-background-200 bg-background-50 p-2">
      <label className="block text-xs font-semibold text-foreground-700">{needsReason ? "Reason" : "Note (optional)"}
        {/* // rule-policy: technical trainer-billable-split 2026-12-21 owner (TRAINER-BILLABLE-SPLIT): display of the trainer hours; no configurable value. */}
        <input className={`${INPUT} w-full`} maxLength={500} value={text} onChange={(e) => setText(e.target.value)} placeholder={form === "dismiss" ? "e.g. Paid as agreed with the trainer" : form === "undo" ? "e.g. Signed off too early" : ""} /></label>
      {error ? <p role="alert" className="text-xs font-semibold text-primary-700">{error}</p> : null}
      <div className="flex justify-end gap-2"><Button size="sm" variant="outline" onClick={() => setForm(null)}>Cancel</Button>
        <Button size="sm" disabled={busy || (needsReason && text.trim().length < 3)} onClick={() => void go()}>{busy ? "Saving…" : form === "sign" ? "Sign off" : form === "undo" ? "Undo sign-off" : "Dismiss"}</Button></div>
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
    <Drawer title={d ? showName(d.name) : "Trainer hours"} subtitle={d ? `${day(d.from)} – ${day(d.to)}` : undefined} onClose={onClose} testId="trainer-hours-drawer">
      {error ? <AdminError message={error} onRetry={() => void load()} compact /> : !d ? <AdminLoading label="Loading…" variant="inline" /> : <div className="space-y-5">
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
                {c.tag ? <Badge>{TAGS[c.tag]}{c.tag === "split" ? `: ${hrs(c.billable)} + ${hrs(c.nonBillable)}` : ""}</Badge>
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
    <PageHeader breadcrumb="HR" title="Trainer hours" description="Classes each trainer delivered, signed off week by week." />
    <TrainerHoursReport />
  </div>;
}
