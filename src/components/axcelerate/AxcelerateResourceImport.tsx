// AXCELERATE-RESOURCE-IMPORT (owner, 2026-12-10: "axelerate import for room it must open drawers and allow selection of location and rooms
// with it attach subject and seats so user can only import it with proper data same with trainer too multi select allow"):
// the aXcelerate import no longer creates rooms or trainers on its own. Rooms and trainers it meets wait here; an admin picks which to bring
// in (multi-select), and each one is imported only with complete data: a room with its location, seats and courses (one main),
// a trainer with at least one course. Import stays greyed out, with what is missing shown, until every ticked row is complete.
// rule-policy: technical axcelerate-resource-import 2026-12-10 owner (AXCELERATE-RESOURCE-IMPORT): a room needs location, seats 1-10000 and a course; a trainer needs a course; no configurable value.
import { brandText } from "@/lib/brandText";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Drawer from "@/components/ui/Drawer";
import { supabase } from "@/pages/admin/lib/supabase";
import { useDataChanged } from "@/lib/liveData";
import { field, ghostBtn, label, primaryBtn } from "@/pages/admin/lms/resources/kit";
import AxcelerateRecordImport from "@/components/axcelerate/AxcelerateRecordImport";
import { axcelerateCatalogue } from "@/lib/axcelerateImport";
import SearchableSelect from "@/components/ui/SearchableSelect";
import { EMPLOYMENT_TYPE_LABEL, STAFF_EMPLOYMENT_TYPES } from "@/lib/jobs";

export type ResourceKind = "rooms" | "trainers";
type Course = { id: string; code: string; name: string };
type Loc = { id: string; name: string };
/** One room or trainer aXcelerate named that Skyline does not have yet (or has without its data). */
type Item = { axId: string; name: string; location?: string | null; locationId?: string | null; capacity?: number | null; email?: string | null;
  phone?: string | null; courseIds: string[]; classes: number; sessions: number; existingId?: string | null; existingName?: string | null };
type Pending = { items: Item[]; locations: Loc[]; courses: Course[] };
type RoomRow = { name: string; locationId: string; seats: string; courseIds: string[]; mainIds: string[] };
// HR-CASUAL-LEAVE (owner 2026-12-30): an imported trainer is active at once, so a new one needs a job type; one who is staff already keeps theirs.
type TrainerRow = { courseIds: string[]; jobType: string; isNew: boolean };

// rule-policy: technical axcelerate-resource-import 2026-12-10 owner (AXCELERATE-RESOURCE-IMPORT): seats 1-10000, same as room_save; no configurable value.
const SEATS_MAX = 10000;
const seatsOk = (s: string) => /^\d+$/.test(s.trim()) && Number(s) >= 1 && Number(s) <= SEATS_MAX;
function roomMissing(r: RoomRow): string[] {
  const out: string[] = [];
  if (!r.name.trim()) out.push("name");
  if (!r.locationId) out.push("location");
  if (!seatsOk(r.seats)) out.push("seats");
  if (!r.courseIds.length) out.push("a course");
  else if (!r.mainIds.some((id) => r.courseIds.includes(id))) out.push("main course");
  return out;
}
const trainerMissing = (t: TrainerRow): string[] => [...(t.courseIds.length ? [] : ["a course"]), ...(t.isNew && !t.jobType ? ["job type"] : [])];

const TEXT: Record<ResourceKind, { button: string; title: string; intro: string; none: string }> = {
  rooms: { button: "Import rooms from aXcelerate", title: "Import rooms from aXcelerate",
    intro: brandText("Bring in aXcelerate's locations first, then its rooms. The rooms below are used by aXcelerate classes but are not in Skyline yet: tick the rooms to bring in and give each one its location, seats and courses. Class days in a room get it once it is imported."),
    none: "No aXcelerate rooms are waiting. aXcelerate rooms are found through the classes that use them: import a course's classes (Import centre › Courses) to find the rooms they use." },
  trainers: { button: "Import trainers from aXcelerate", title: "Import trainers from aXcelerate",
    intro: brandText("These trainers teach aXcelerate classes but are not in Skyline yet. Tick the trainers to bring in (as many as you like) and give each one the courses they teach. Their class days get them once they are imported."),
    none: "No aXcelerate trainers are waiting. Run the courses import to find the trainers its classes use." },
};

export default function AxcelerateResourceImport({ kind, onDone, compact }: { kind: ResourceKind; onDone?: () => void; compact?: boolean }) {
  const [open, setOpen] = useState(false);
  const t = TEXT[kind];
  return <>
    <button type="button" className={ghostBtn} onClick={() => setOpen(true)} data-testid={`ax-import-${kind}`}>
      <i className="ri-download-cloud-2-line" aria-hidden="true" />{compact ? "aXcelerate" : t.button}</button>
    {open ? <AxcelerateResourceDrawer kind={kind} onClose={() => setOpen(false)} onDone={onDone} /> : null}
  </>;
}

export function AxcelerateResourceDrawer({ kind, onClose, onDone }: { kind: ResourceKind; onClose: () => void; onDone?: () => void }) {
  const t = TEXT[kind];
  const [data, setData] = useState<Pending | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState("");
  const [picked, setPicked] = useState<string[]>([]);
  const [rooms, setRooms] = useState<Record<string, RoomRow>>({});
  const [trainers, setTrainers] = useState<Record<string, TrainerRow>>({});
  const [allCourses, setAllCourses] = useState<string[]>([]);
  const [q, setQ] = useState("");

  const load = useCallback(async () => {
    const { data: d, error: e } = await supabase.rpc("axcelerate_pending_resources", { p_kind: kind });
    if (e) { setError(e.message); return; }
    const p = d as Pending;
    setError("");
    setData(p);
    // New rows start from what aXcelerate told us (its location by name, the courses whose classes use it); rows already edited keep the edits.
    if (kind === "rooms") setRooms((old) => Object.fromEntries(p.items.map((i) => [i.axId, old[i.axId] ?? {
      name: i.name, locationId: i.locationId ?? "", seats: i.capacity ? String(i.capacity) : "", courseIds: i.courseIds, mainIds: i.courseIds.slice(0, 1) }])));
    else setTrainers((old) => Object.fromEntries(p.items.map((i) => [i.axId, old[i.axId] ?? { courseIds: i.courseIds, jobType: "", isNew: !i.existingId }])));
    setPicked((old) => old.filter((id) => p.items.some((i) => i.axId === id)));
  }, [kind]);
  useEffect(() => { void load(); }, [load]);
  useDataChanged(load);

  const items = useMemo(() => {
    const s = q.trim().toLowerCase();
    return (data?.items ?? []).filter((i) => !s || `${i.name} ${i.email ?? ""} ${i.location ?? ""}`.toLowerCase().includes(s));
  }, [data, q]);
  const missingOf = (axId: string) => kind === "rooms" ? (rooms[axId] ? roomMissing(rooms[axId]) : ["details"]) : (trainers[axId] ? trainerMissing(trainers[axId]) : ["a course"]);
  const incomplete = picked.filter((id) => missingOf(id).length);
  const canImport = picked.length > 0 && incomplete.length === 0 && !busy;
  const toggle = (id: string) => setPicked((p) => p.includes(id) ? p.filter((x) => x !== id) : [...p, id]);
  const allShown = items.length > 0 && items.every((i) => picked.includes(i.axId));
  const nameOf = (id: string) => data?.items.find((i) => i.axId === id)?.name ?? id;

  const applyAll = (ids: string[]) => {
    setAllCourses(ids);
    setTrainers((old) => ({ ...old, ...Object.fromEntries(picked.filter((id) => old[id]).map((id) => [id, { ...old[id], courseIds: ids }])) }));
  };

  const run = async () => {
    if (!canImport) return;
    setBusy(true); setError(""); setDone("");
    const payload = kind === "rooms"
      ? picked.map((id) => { const r = rooms[id]; return { axId: id, name: r.name.trim(), locationId: r.locationId, seats: Number(r.seats), courseIds: r.courseIds, mainIds: r.mainIds.filter((m) => r.courseIds.includes(m)) }; })
      : picked.map((id) => ({ axId: id, courseIds: trainers[id].courseIds, ...(trainers[id].jobType ? { employmentType: trainers[id].jobType } : {}) }));
    const { data: out, error: e } = await supabase.rpc(kind === "rooms" ? "axcelerate_rooms_import" : "axcelerate_trainers_import", { p_items: payload });
    setBusy(false);
    if (e) { setError(e.message); return; }
    const o = (out ?? {}) as { imported?: number; linked?: number; sessions?: number };
    const what = kind === "rooms" ? "room" : "trainer";
    const n = (o.imported ?? 0) + (o.linked ?? 0);
    setDone(`${n} ${what}${n === 1 ? "" : "s"} imported${o.linked ? ` (${o.linked} matched to existing staff)` : ""}${o.sessions ? `; ${o.sessions} class day${o.sessions === 1 ? "" : "s"} now have ${kind === "rooms" ? "their room" : "their trainer"}` : ""}.`);
    setPicked([]);
    await load();
    onDone?.();
  };


  const ready = picked.length - incomplete.length;
  const isRooms = kind === "rooms";
  const noun = (n: number) => isRooms ? (n === 1 ? "room" : "rooms") : (n === 1 ? "trainer" : "trainers");

  return <Drawer title={<span className="flex items-center gap-2"><span className="grid h-8 w-8 place-items-center rounded-lg bg-primary-50 text-primary-700">
      <i className={isRooms ? "ri-door-open-line" : "ri-user-star-line"} aria-hidden="true" /></span>{t.title}</span>}
    onClose={() => { if (!busy) onClose(); }} testId={`ax-import-${kind}-drawer`}>
    <div className="-mx-5 -mt-1 bg-gradient-to-b from-background-50 to-white px-5 pb-4 pt-1">
      <p className="max-w-3xl text-sm leading-relaxed text-foreground-600">{t.intro}</p>
      {data?.items.length ? <div className="mt-4 grid grid-cols-3 gap-2 sm:max-w-xl">
        <Stat icon="ri-inbox-archive-line" value={data.items.length} text="waiting in aXcelerate" />
        <Stat icon="ri-checkbox-multiple-line" value={picked.length} text="ticked" tone="primary" />
        <Stat icon="ri-shield-check-line" value={ready} text="ready to import" tone={ready && ready === picked.length ? "ok" : undefined} />
      </div> : null}
    </div>
    {isRooms ? <AxLocations onChanged={() => { void load(); onDone?.(); }} /> : null}
    {isRooms ? <p className="mt-5 flex items-center gap-2 text-sm font-semibold text-foreground-900"><i className="ri-door-open-line text-foreground-400" aria-hidden="true" />Rooms in aXcelerate classes
      <span className="text-xs font-normal text-foreground-500">{data ? `${data.items.length} waiting` : ""} · aXcelerate rooms are found through the classes that use them</span></p> : null}
    {error ? <div className="mt-3"><Notice tone="error">{error}</Notice></div> : null}
    {done ? <div className="mt-3" data-testid="ax-import-done"><Notice tone="ok">{done}</Notice></div> : null}
    {!data ? <div className="mt-6 space-y-2">{[0, 1, 2].map((n) => <div key={n} className="h-16 animate-pulse rounded-2xl bg-background-100" />)}</div>
      : !data.items.length ? <div className="mt-6 flex flex-col items-center rounded-2xl border border-dashed border-background-300 px-6 py-12 text-center">
        <span className="grid h-12 w-12 place-items-center rounded-full bg-emerald-50 text-xl text-emerald-600"><i className="ri-check-double-line" aria-hidden="true" /></span>
        <p className="mt-3 font-semibold text-foreground-900">Nothing waiting</p><p className="mt-1 max-w-sm text-sm text-foreground-500">{t.none}</p></div>
      : <>
        <div className="sticky top-0 z-10 -mx-5 flex flex-wrap items-center gap-3 border-b border-background-200 bg-white/95 px-5 py-3 backdrop-blur">
          <label className="inline-flex cursor-pointer items-center gap-2 rounded-lg px-2 py-1 text-sm font-semibold text-foreground-800 hover:bg-background-100">
            <input type="checkbox" className="h-4 w-4 accent-primary-600" checked={allShown} data-testid="ax-import-all"
              onChange={() => setPicked(allShown ? picked.filter((id) => !items.some((i) => i.axId === id)) : [...new Set([...picked, ...items.map((i) => i.axId)])])} />
            Select all <span className="rounded-md bg-background-100 px-1.5 text-xs text-foreground-600">{items.length}</span></label>
          <label className="relative min-w-[12rem] flex-1 sm:max-w-xs"><span className="sr-only">Search</span>
            <i className="ri-search-line pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-foreground-400" aria-hidden="true" />
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={isRooms ? "Search room or location" : "Search name or email"}
              className="w-full rounded-xl border border-background-300 bg-white py-2 pl-9 pr-3 text-sm focus:border-primary-500 focus:outline-none focus:ring-2 focus:ring-primary-100" /></label>
        </div>
        {!isRooms && picked.length > 1 ? <div className="mt-4 rounded-2xl bg-primary-50/60 p-4 ring-1 ring-primary-100" data-testid="ax-import-courses-all">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-sm font-semibold text-foreground-900"><i className="ri-stack-line mr-1.5 text-primary-600" aria-hidden="true" />Same courses for all {picked.length} ticked trainers</p>
            <span className="text-xs text-foreground-500">You can still change one trainer below</span></div>
          <div className="mt-2"><CoursePicker courses={data.courses} value={allCourses} onChange={applyAll} placeholder="Add a course for everyone" /></div>
        </div> : null}
        <ul className="mt-4 space-y-3 pb-2">
          {items.map((i) => {
            const on = picked.includes(i.axId); const miss = on ? missingOf(i.axId) : [];
            return <li key={i.axId} data-testid="ax-import-row"
              className={`overflow-hidden rounded-2xl border bg-white transition ${on ? (miss.length ? "border-amber-300 shadow-sm" : "border-emerald-300 shadow-sm") : "border-background-200 hover:border-background-300"}`}>
              <label className="flex cursor-pointer items-center gap-3 px-4 py-3">
                <input type="checkbox" className="h-4 w-4 shrink-0 accent-primary-600" checked={on} onChange={() => toggle(i.axId)} />
                {isRooms ? <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-background-100 text-lg text-foreground-600"><i className="ri-door-open-line" aria-hidden="true" /></span>
                  : <span className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-primary-100 text-sm font-bold text-primary-800">{initials(i.name)}</span>}
                <span className="min-w-0 flex-1">
                  <span className="flex flex-wrap items-baseline gap-x-2"><b className="truncate text-sm text-foreground-950">{i.name}</b>
                    <span className="text-[11px] font-medium uppercase tracking-wide text-foreground-400">#{i.axId}</span></span>
                  <span className="mt-1 flex flex-wrap gap-1.5 text-xs">
                    {isRooms ? <Pill icon="ri-map-pin-line">{i.location || "No location in aXcelerate"}</Pill>
                      : <Pill icon="ri-mail-line">{i.email || "No email in aXcelerate"}</Pill>}
                    <Pill icon="ri-calendar-line">{i.classes} class{i.classes === 1 ? "" : "es"} · {i.sessions} day{i.sessions === 1 ? "" : "s"}</Pill>
                    {i.existingName ? <Pill icon="ri-links-line" tone="primary">Completes {i.existingName}</Pill> : null}
                  </span>
                </span>
                {on ? miss.length ? <span className="hidden shrink-0 items-center gap-1 rounded-full bg-amber-50 px-2.5 py-1 text-xs font-semibold text-amber-800 ring-1 ring-amber-200 sm:inline-flex">
                    <i className="ri-error-warning-line" aria-hidden="true" />Needs {miss.join(", ")}</span>
                  : <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-emerald-50 px-2.5 py-1 text-xs font-semibold text-emerald-800 ring-1 ring-emerald-200">
                    <i className="ri-check-line" aria-hidden="true" />Ready</span> : null}
              </label>
              {on && isRooms && rooms[i.axId] ? <RoomEditor row={rooms[i.axId]} data={data} suggested={i.courseIds} onChange={(r) => setRooms((o) => ({ ...o, [i.axId]: r }))} />
                : on && !isRooms && trainers[i.axId] ? <div className="border-t border-background-100 bg-background-50/60 px-4 py-3 sm:pl-[4.25rem]">
                  <p className={label}>Courses {i.name.split(" ")[0]} teaches <span className="text-red-600">*</span></p>
                  <div className="mt-1.5"><CoursePicker courses={data.courses} value={trainers[i.axId].courseIds} suggested={i.courseIds}
                    onChange={(ids) => setTrainers((o) => ({ ...o, [i.axId]: { ...o[i.axId], courseIds: ids } }))} /></div>
                  {trainers[i.axId].isNew ? <label className={`${label} mt-3 block max-w-xs`}>Job type <span className="text-red-600">*</span>
                    <SearchableSelect className={`${field} ${trainers[i.axId].jobType ? "" : "border-amber-300 text-foreground-500"}`} value={trainers[i.axId].jobType} onChange={(e) => setTrainers((o) => ({ ...o, [i.axId]: { ...o[i.axId], jobType: e.target.value } }))} data-testid="ax-trainer-job-type">
                      <option value="">Choose a job type</option>{STAFF_EMPLOYMENT_TYPES.map((k) => <option key={k} value={k}>{EMPLOYMENT_TYPE_LABEL[k]}</option>)}
                    </SearchableSelect></label> : null}
                </div> : null}
            </li>;
          })}
        </ul>
        <div className="sticky bottom-0 -mx-5 mt-2 border-t border-background-200 bg-white/95 px-5 py-3 backdrop-blur">
          {picked.length ? <div className="mb-2.5 h-1.5 overflow-hidden rounded-full bg-background-100">
            <div className={`h-full rounded-full transition-all ${incomplete.length ? "bg-amber-400" : "bg-emerald-500"}`} style={{ width: `${Math.round((ready / picked.length) * 100)}%` }} /></div> : null}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="min-w-0 flex-1 text-xs text-foreground-600" data-testid="ax-import-status">
              {!picked.length ? `Tick the ${kind} to import.`
                : incomplete.length ? <span className="text-amber-800">{ready} of {picked.length} ready. Still needed: {incomplete.slice(0, 3).map((id) => `${nameOf(id)} (${missingOf(id).join(", ")})`).join("; ")}{incomplete.length > 3 ? "…" : ""}</span>
                : <span className="font-semibold text-emerald-700"><i className="ri-checkbox-circle-fill mr-1" aria-hidden="true" />All {picked.length} ticked {noun(picked.length)} are complete</span>}
            </p>
            <div className="flex gap-2">
              <button type="button" className={ghostBtn} onClick={onClose} disabled={busy}>Cancel</button>
              <button type="button" className={`${primaryBtn} disabled:cursor-not-allowed`} disabled={!canImport} onClick={() => void run()} data-testid="ax-import-run"
                title={canImport ? undefined : picked.length ? "Fill in the missing details first" : `Tick at least one ${noun(1)}`}>
                <i className={busy ? "ri-loader-4-line animate-spin" : "ri-download-cloud-2-line"} aria-hidden="true" />
                {busy ? "Importing…" : picked.length ? `Import ${picked.length} ${noun(picked.length)}` : `Import ${kind}`}</button>
            </div>
          </div>
        </div>
      </>}
  </Drawer>;
}

const initials = (n: string) => n.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]?.toUpperCase()).join("") || "?";

/**
 * AXCELERATE-LOCATIONS-AND-ROOMS (owner 2026-12-10: "allow location and room both"): aXcelerate's delivery locations listed in the rooms
 * drawer, each with its Skyline location (or not in Skyline yet); the missing ones are brought in with the campuses import, then rooms are
 * given those locations.
 */
// rule-policy: technical axcelerate-resource-import 2026-12-10 owner (AXCELERATE-RESOURCE-IMPORT): aXcelerate locations shown with their Skyline match; read only, the campuses import does the writing; no configurable value.
function AxLocations({ onChanged }: { onChanged: () => void }) {
  const [ax, setAx] = useState<Loc[] | null>(null);
  const [mine, setMine] = useState<{ id: string; axcelerateId: string; name: string; problems: string[] }[]>([]);
  const [err, setErr] = useState("");
  const load = useCallback(async () => {
    const [c, r] = await Promise.all([axcelerateCatalogue().catch((e: unknown) => { setErr(e instanceof Error ? e.message : "aXcelerate could not be read."); return null; }),
      supabase.rpc("axcelerate_setup_records")]);
    if (c) setAx(c.locations ?? []);
    else setAx([]);
    if (!r.error) setMine(((r.data as { locations?: typeof mine })?.locations ?? []));
  }, []);
  useEffect(() => { void load(); }, [load]);
  useDataChanged(load);
  const byAx = new Map(mine.map((l) => [l.axcelerateId, l]));
  const out = (ax ?? []).filter((l) => !byAx.has(l.id));
  return <div className="mt-4 rounded-2xl bg-white p-4 ring-1 ring-background-200" data-testid="ax-import-locations">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <p className="flex items-center gap-2 text-sm font-semibold text-foreground-900"><i className="ri-map-pin-line text-foreground-400" aria-hidden="true" />Locations in aXcelerate
        <span className="text-xs font-normal text-foreground-500">{ax === null ? "Reading…" : brandText(`${(ax.length - out.length)} of ${ax.length} in Skyline`)}</span></p>
      <AxcelerateRecordImport kind="locations" label={out.length ? `Import ${out.length} location${out.length === 1 ? "" : "s"}` : "Import locations again"} onDone={() => { void load(); onChanged(); }} />
    </div>
    {err ? <p className="mt-2 text-xs text-red-700">{err}</p> : null}
    {ax && ax.length ? <ul className="mt-3 grid gap-2 sm:grid-cols-2">{ax.map((l) => { const m = byAx.get(l.id); const bad = m && m.problems.length;
      return <li key={l.id} className={`flex items-center justify-between gap-2 rounded-xl px-3 py-2 text-sm ring-1 ${!m ? "bg-background-50 ring-background-200" : bad ? "bg-amber-50/60 ring-amber-200" : "bg-emerald-50/50 ring-emerald-200"}`}>
        <span className="min-w-0"><b className="block truncate text-foreground-950">{l.name}</b><span className="text-[11px] text-foreground-400">#{l.id}</span></span>
        {!m ? <span className="whitespace-nowrap rounded-full bg-background-100 px-2 py-0.5 text-[11px] font-semibold text-foreground-600">{brandText("Not in Skyline")}</span>
          : bad ? <span className="text-right text-[11px] font-semibold text-amber-800">{m.problems.join(", ")}</span>
          : <span className="whitespace-nowrap rounded-full bg-emerald-100 px-2 py-0.5 text-[11px] font-semibold text-emerald-800"><i className="ri-check-line" aria-hidden="true" /> {brandText("In Skyline")}</span>}
      </li>; })}</ul> : ax ? <p className="mt-2 text-xs text-foreground-500">aXcelerate lists no delivery locations.</p> : null}
  </div>;
}

function Stat({ icon, value, text, tone }: { icon: string; value: number; text: string; tone?: "primary" | "ok" }) {
  const c = tone === "ok" ? "text-emerald-700 bg-emerald-50 ring-emerald-100" : tone === "primary" ? "text-primary-700 bg-primary-50 ring-primary-100" : "text-foreground-700 bg-white ring-background-200";
  return <div className={`rounded-xl px-3 py-2.5 ring-1 ${c}`}>
    <p className="flex items-center gap-1.5 text-xl font-bold leading-none"><i className={`${icon} text-base opacity-70`} aria-hidden="true" />{value}</p>
    <p className="mt-1 text-[11px] font-medium leading-tight opacity-80">{text}</p></div>;
}

function Pill({ icon, children, tone }: { icon: string; children: React.ReactNode; tone?: "primary" }) {
  return <span className={`inline-flex max-w-full items-center gap-1 truncate rounded-md px-1.5 py-0.5 ${tone === "primary" ? "bg-primary-50 text-primary-800" : "bg-background-100 text-foreground-600"}`}>
    <i className={icon} aria-hidden="true" />{children}</span>;
}

function Notice({ tone, children }: { tone: "ok" | "error"; children: React.ReactNode }) {
  return <p role={tone === "error" ? "alert" : "status"} className={`flex items-start gap-2 rounded-xl px-4 py-3 text-sm ring-1 ${tone === "error" ? "bg-red-50 text-red-800 ring-red-200" : "bg-emerald-50 text-emerald-900 ring-emerald-200"}`}>
    <i className={tone === "error" ? "ri-error-warning-line mt-0.5" : "ri-checkbox-circle-line mt-0.5"} aria-hidden="true" />{children}</p>;
}

/** Chosen courses as chips (optionally with a main star), suggested ones one click away, the rest through a search list. */
function CoursePicker({ courses, value, onChange, suggested = [], main, onMain, placeholder = "Add a course" }: {
  courses: Course[]; value: string[]; onChange: (ids: string[]) => void; suggested?: string[]; main?: string[]; onMain?: (ids: string[]) => void; placeholder?: string;
}) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const off = (e: MouseEvent) => { if (box.current && !box.current.contains(e.target as Node)) setOpen(false); };
    document.addEventListener("mousedown", off);
    return () => document.removeEventListener("mousedown", off);
  }, [open]);
  const byId = (id: string) => courses.find((c) => c.id === id);
  const rest = courses.filter((c) => !value.includes(c.id) && (!q.trim() || `${c.code} ${c.name}`.toLowerCase().includes(q.trim().toLowerCase())));
  const quick = suggested.filter((id) => !value.includes(id) && byId(id));
  return <div ref={box} className="relative" data-testid="course-picker">
    <div className="flex flex-wrap items-center gap-1.5">
      {value.map((id) => { const c = byId(id); if (!c) return null; const m = main?.includes(id);
        return <span key={id} className={`inline-flex items-center gap-1 rounded-lg py-1 pl-1.5 pr-1 text-xs font-semibold ring-1 ${m ? "bg-amber-50 text-amber-900 ring-amber-200" : "bg-white text-foreground-800 ring-background-300"}`} title={c.name}>
          {onMain ? <button type="button" aria-label={m ? `${c.code} is a main room course` : `Make main room for ${c.code}`} data-testid="course-main"
            onClick={() => onMain(m ? (main ?? []).filter((x) => x !== id) : [...(main ?? []), id])} className={`grid h-5 w-5 place-items-center rounded ${m ? "text-amber-500" : "text-foreground-300 hover:text-amber-500"}`}>
            <i className={m ? "ri-star-fill" : "ri-star-line"} aria-hidden="true" /></button> : null}
          {c.code}<span className="hidden max-w-[12rem] truncate font-normal text-foreground-500 md:inline">{c.name}</span>
          <button type="button" aria-label={`Remove ${c.code}`} onClick={() => onChange(value.filter((x) => x !== id))} className="grid h-5 w-5 place-items-center rounded text-foreground-400 hover:bg-background-100 hover:text-red-600">
            <i className="ri-close-line" aria-hidden="true" /></button></span>; })}
      {quick.map((id) => <button type="button" key={id} onClick={() => onChange([...value, id])} title={`Suggested from aXcelerate: ${byId(id)?.name}`}
        className="inline-flex items-center gap-1 rounded-lg border border-dashed border-primary-300 px-2 py-1 text-xs font-semibold text-primary-700 hover:bg-primary-50">
        <i className="ri-add-line" aria-hidden="true" />{byId(id)?.code}<span className="font-normal text-primary-600/80">suggested</span></button>)}
      <button type="button" onClick={() => setOpen((o) => !o)} data-testid="course-add"
        className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-semibold text-foreground-600 hover:bg-background-100 hover:text-foreground-900">
        <i className="ri-search-line" aria-hidden="true" />{placeholder}</button>
    </div>
    {!value.length ? <p className="mt-1 text-xs text-amber-700">Pick at least one course.</p> : null}
    {open ? <div className="absolute left-0 z-20 mt-1.5 w-full max-w-md overflow-hidden rounded-xl bg-white shadow-lg ring-1 ring-background-200">
      <label className="relative block border-b border-background-100"><span className="sr-only">Search courses</span>
        <i className="ri-search-line absolute left-3 top-1/2 -translate-y-1/2 text-foreground-400" aria-hidden="true" />
        <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search code or name" className="w-full py-2.5 pl-9 pr-3 text-sm focus:outline-none" /></label>
      <ul className="max-h-56 overflow-auto p-1">
        {rest.length ? rest.map((c) => <li key={c.id}><button type="button" onClick={() => { onChange([...value, c.id]); setQ(""); }}
          className="flex w-full items-start gap-2 rounded-lg px-2.5 py-2 text-left text-sm hover:bg-primary-50">
          <b className="shrink-0 text-foreground-950">{c.code}</b><span className="text-foreground-600">{c.name}</span>
          {suggested.includes(c.id) ? <span className="ml-auto shrink-0 text-[11px] font-semibold text-primary-700">suggested</span> : null}</button></li>)
          : <li className="px-3 py-4 text-center text-xs text-foreground-500">{courses.length === value.length ? "Every course is already added" : "No matching courses"}</li>}
      </ul>
    </div> : null}
  </div>;
}

function RoomEditor({ row, data, suggested, onChange }: { row: RoomRow; data: Pending; suggested: string[]; onChange: (r: RoomRow) => void }) {
  const set = (p: Partial<RoomRow>) => onChange({ ...row, ...p });
  const seatsBad = row.seats !== "" && !seatsOk(row.seats);
  return <div className="space-y-4 border-t border-background-100 bg-background-50/60 px-4 py-4 sm:pl-[4.25rem]" data-testid="ax-room-editor">
    <div className="grid gap-3 sm:grid-cols-[1.4fr_1.4fr_0.8fr]">
      <label className={label}>Room name <span className="text-red-600">*</span>
        <input className={field} value={row.name} onChange={(e) => set({ name: e.target.value })} maxLength={120} /></label>
      <label className={label}>Location <span className="text-red-600">*</span>
        <span className="relative block"><i className="ri-map-pin-line pointer-events-none absolute left-3 top-1/2 mt-0.5 -translate-y-1/2 text-foreground-400" aria-hidden="true" />
          <SearchableSelect className={`${field} pl-9 ${row.locationId ? "" : "border-amber-300 text-foreground-500"}`} value={row.locationId} onChange={(e) => set({ locationId: e.target.value })} data-testid="ax-room-location">
            <option value="">Choose a location</option>
            {data.locations.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
          </SearchableSelect></span></label>
      <label className={label}>Seats <span className="text-red-600">*</span>
        <span className="relative block"><input className={`${field} pr-14 ${!row.seats || seatsBad ? "border-amber-300" : ""}`} inputMode="numeric" value={row.seats}
          onChange={(e) => set({ seats: e.target.value.replace(/[^\d]/g, "") })} placeholder="20" data-testid="ax-room-seats" />
          <span className="pointer-events-none absolute right-3 top-1/2 mt-0.5 -translate-y-1/2 text-xs text-foreground-400">seats</span></span>
        {seatsBad ? <span className="mt-1 block text-[11px] font-normal text-amber-700">1 to {SEATS_MAX}</span> : null}</label>
    </div>
    <div>
      <p className={label}>Courses that use this room <span className="text-red-600">*</span>
        <span className="ml-2 font-normal text-foreground-500"><i className="ri-star-fill text-amber-500" aria-hidden="true" /> = main room for that course (a new batch gets it first)</span></p>
      <div className="mt-1.5"><CoursePicker courses={data.courses} value={row.courseIds} suggested={suggested} main={row.mainIds}
        onMain={(ids) => set({ mainIds: ids })}
        onChange={(ids) => { const keep = row.mainIds.filter((m) => ids.includes(m)); set({ courseIds: ids, mainIds: keep.length ? keep : ids.slice(0, 1) }); }} /></div>
    </div>
  </div>;
}
