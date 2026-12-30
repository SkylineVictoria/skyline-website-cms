import { brandText } from "@/lib/brandText";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import Drawer from "@/components/ui/Drawer";
import LoadingState from "@/components/ui/LoadingState";
import PdfDrawer from "@/components/certificates/PdfDrawer";
import PhotoCapture from "@/components/shared/induction/PhotoCapture";
import { IdCardView } from "@/components/digitalId/DigitalIdScreen";
import { cardAddress, cardAdminGet, cardAdminList, cardAdminSet, type MyCard } from "@/lib/businessCard";
import { EditCard } from "@/components/digitalId/MyCards";
import { useDataChanged } from "@/lib/liveData";
import {
  buildIdCardsPdf, once, idAdminList, idAdminOpen, idDate, idPhotoUrl, idReportLost, idStaffPhotoSave, idStudentPhotoSave, idTurn, melbourneClock, melbourneStamp, preparePrint,
  useInstitution, type IdKind, type IdState,
} from "@/lib/digitalId";

/**
 * DIGITAL-ID (owner 2026-12-23): the admin ID cards page. Search, filter (students, staff, trainers, stopped, photo missing), turn an ID off
 * with a reason (only an admin turns it back on), print one or many, history in a drawer (?open=<kind>:<person>).
 */
const FILTERS: [string, string][] = [["all", "Everyone"], ["students", "Students"], ["staff", "Staff"], ["trainers", "Trainers"], ["stopped", "Stopped"], ["photo_missing", "Photo missing"]];
const ACTIONS: Record<string, string> = { issued: "ID issued", turned_off: "Turned off", turned_on: "Turned back on", printed: "Printed", reprinted: "Printed again (earlier card cancelled)", reported_lost: "Printed ID reported lost", photo_added: "Photo added" };
const keyOf = (r: IdState) => `${r.kind}:${r.holder}`;
// The holder's own sentence ("You have no Qualification in progress. Your ID starts …") read in the third person: "Stopped: no Qualification in progress".
// rule-policy: technical digital-id 2026-12-23 owner (DIGITAL-ID): photo ID screens, codes and display; no configurable value.
const idStatus = (r: IdState) => r.valid ? "On" : r.off ? "Stopped: turned off" : !r.photo && !r.stopped ? "Photo missing"
  : `Stopped: ${(r.stopped ?? "").split(". ")[0].replace(/^You have /, "").replace(/^Your /, "").replace(/\.$/, "")}`;
const typeLine = (r: IdState) => [r.kind === "student" ? "Student" : r.label, r.line && r.line !== r.label ? r.line : ""].filter(Boolean).join(" · ");

export default function DigitalIdsPage() {
  const inst = useInstitution();
  const [params, setParams] = useSearchParams();
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState(params.get("show") ?? "all");
  const [rows, setRows] = useState<IdState[] | null>(null);
  // BUSINESS-CARD: each staff member's business card on / off (students have none).
  const [cards, setCards] = useState<Record<string, boolean>>({});
  const [more, setMore] = useState(false);
  const [error, setError] = useState("");
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [printing, setPrintingState] = useState<{ list: IdState[]; load: () => Promise<Blob> } | null>(null);
  const setPrinting = (list: IdState[] | null) => setPrintingState(list ? {
    list,
    load: once(async () => { const cards = []; for (const s of list) cards.push(await preparePrint(s.id ?? (await idAdminOpen(s.kind, s.holder)).id!)); return buildIdCardsPdf(cards, inst); }),
  } : null);
  const open = params.get("open");
  const load = useCallback(async () => {
    try { const r = await idAdminList(search.trim(), filter); setRows(r.rows); setMore(r.more); setError(""); setCards(await cardAdminList().catch(() => ({}))); }
    catch (e) { setError(e instanceof Error ? e.message : "The list could not be loaded."); }
  }, [search, filter]);
  useEffect(() => { const t = setTimeout(() => void load(), search ? 300 : 0); return () => clearTimeout(t); }, [load, search]);
  useDataChanged(load);
  const setOpen = (k: string | null) => setParams((p) => { const n = new URLSearchParams(p); if (k) n.set("open", k); else n.delete("open"); return n; }, { replace: true });
  const printable = useMemo(() => (rows ?? []).filter((r) => picked.has(keyOf(r)) && r.valid), [rows, picked]);
  const toggle = (r: IdState) => setPicked((p) => { const n = new Set(p); if (n.has(keyOf(r))) n.delete(keyOf(r)); else n.add(keyOf(r)); return n; });

  // IDS-CALM (owner 2026-12-23: "in few years we will have tons of data so organize it"): tabs, a compact table whose whole row opens the drawer,
  // 25 rows a page, and a print bar that shows only while people are ticked.
  const PAGE = 25;
  const [page, setPage] = useState(0);
  useEffect(() => { setPage(0); }, [search, filter]);
  const list = rows ?? [];
  const pages = Math.max(1, Math.ceil(list.length / PAGE));
  const shown = list.slice(page * PAGE, page * PAGE + PAGE);
  const pageValid = shown.filter((r) => r.valid);
  const allPicked = pageValid.length > 0 && pageValid.every((r) => picked.has(keyOf(r)));
  const pickPage = () => setPicked((p) => { const n = new Set(p); for (const r of pageValid) { if (allPicked) n.delete(keyOf(r)); else n.add(keyOf(r)); } return n; });
  const choose = (v: string) => { setFilter(v); setParams((p) => { const n = new URLSearchParams(p); n.set("show", v); return n; }, { replace: true }); };
  const showCards = filter !== "students";
  // rule-policy: technical ids-calm 2026-12-23 owner (IDS-CALM): ID list layout and colours only; no configurable value.
  const tone = (r: IdState) => r.valid ? "bg-secondary-50 text-secondary-800 ring-secondary-200" : !r.photo && !r.stopped && !r.off ? "bg-amber-50 text-amber-800 ring-amber-200" : "bg-background-100 text-foreground-700 ring-background-300";
  const initials = (n: string) => n.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join("").toUpperCase();

  return (
    <div className="mx-auto max-w-6xl space-y-4 p-4 pb-24 sm:p-6 sm:pb-24">
      <div className="flex flex-wrap items-end justify-between gap-3">
        {/* // rule-policy: technical ids-calm 2026-12-23 owner (IDS-CALM): business card editor fields and display; no configurable value. */}
        <div><h1 className="text-2xl font-bold text-foreground-900">ID cards</h1><p className="text-sm text-foreground-600">{brandText("IDs switch on and off with each person's status in Skyline. Open a row to see or fix it.")}</p></div>
        <input type="search" value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Search" placeholder="Search name, student ID or staff number" className="min-h-[40px] w-full rounded-lg border border-background-300 px-3 text-sm sm:w-80" data-testid="ids-search" />
      </div>
      <div className="flex flex-wrap items-center gap-1 border-b border-background-200" role="tablist" data-testid="ids-tabs">
        {FILTERS.map(([v, l], i) => (
          <span key={v} className="contents">
            {i === 4 ? <span aria-hidden className="mx-2 h-5 w-px bg-background-300" /> : null}
            <button type="button" role="tab" aria-selected={filter === v} onClick={() => choose(v)}
              className={`-mb-px border-b-2 px-3 py-2 text-sm font-semibold ${filter === v ? "border-primary-600 text-primary-800" : "border-transparent text-foreground-600 hover:text-foreground-900"}`}>{l}</button>
          </span>
        ))}
      </div>
      {error ? <p role="alert" className="text-sm text-red-700">{error}</p> : null}
      {!rows ? <LoadingState variant="panel" label="Loading IDs" /> : !rows.length ? <p className="rounded-lg bg-background-100 p-4 text-sm text-foreground-700">Nobody matches.</p> : (
        <>
          {/* phone: cards */}
          <ul className="space-y-2 md:hidden" data-testid="ids-cards">
            {shown.map((r) => (
              <li key={keyOf(r)} className="flex items-start gap-3 rounded-xl border border-background-200 bg-white p-3">
                <input type="checkbox" aria-label={`Select ${r.name}`} checked={picked.has(keyOf(r))} disabled={!r.valid} onChange={() => toggle(r)} className="mt-1 h-5 w-5" />
                <button type="button" onClick={() => setOpen(keyOf(r))} className="min-w-0 flex-1 text-left">
                  <span className="block truncate font-semibold text-foreground-900">{r.name}</span>
                  <span className="block truncate text-sm text-foreground-600">{typeLine(r)}</span>
                  {/* // rule-policy: technical ids-calm 2026-12-23 owner (IDS-CALM): business card editor fields and display; no configurable value. */}
                  <span className={`mt-1 inline-block rounded-full px-2 py-0.5 text-xs font-semibold ring-1 ${tone(r)}`}>{idStatus(r)}{r.valid ? ` · to ${idDate(r.validTo)}` : ""}</span>
                </button>
              </li>
            ))}
          </ul>
          {/* desktop: table */}
          <div className="hidden overflow-hidden rounded-xl border border-background-200 bg-white md:block">
            <table className="w-full table-fixed text-left text-sm" data-testid="ids-table">
              <thead className="bg-background-50 text-xs uppercase tracking-wide text-foreground-500"><tr>
                <th scope="col" className="w-10 px-3 py-2"><input type="checkbox" aria-label="Select every valid ID on this page" checked={allPicked} disabled={!pageValid.length} onChange={pickPage} className="h-4 w-4" /></th>
                <th scope="col" className="px-3 py-2">Person</th><th scope="col" className="w-28 px-3 py-2">Type</th>
                <th scope="col" className="w-56 px-3 py-2">Digital ID</th><th scope="col" className="w-28 px-3 py-2">Valid to</th>
                {showCards ? <th scope="col" className="w-24 px-3 py-2">Card</th> : null}<th scope="col" className="w-8 px-3 py-2"><span className="sr-only">Open</span></th>
              </tr></thead>
              <tbody>{shown.map((r) => (
                <tr key={keyOf(r)} onClick={() => setOpen(keyOf(r))} className="cursor-pointer border-t border-background-100 hover:bg-background-50">
                  <td className="px-3 py-2" onClick={(e) => e.stopPropagation()}><input type="checkbox" aria-label={`Select ${r.name}`} checked={picked.has(keyOf(r))} disabled={!r.valid} onChange={() => toggle(r)} className="h-4 w-4" /></td>
                  <td className="px-3 py-2"><div className="flex min-w-0 items-center gap-3">
                    <span aria-hidden className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-background-100 text-xs font-bold text-foreground-700">{initials(r.name)}</span>
                    <span className="min-w-0"><button type="button" onClick={(e) => { e.stopPropagation(); setOpen(keyOf(r)); }} className="block max-w-full truncate text-left font-semibold text-foreground-900 hover:underline">{r.name}</button>
                      {r.line ? <span className="block truncate text-xs text-foreground-500" title={r.line}>{r.line}</span> : null}</span>
                  </div></td>
                  <td className="truncate px-3 py-2 text-foreground-700">{r.kind === "student" ? "Student" : r.label}</td>
                  {/* // rule-policy: technical ids-calm 2026-12-23 owner (IDS-CALM): business card editor fields and display; no configurable value. */}
                  <td className="px-3 py-2"><span className={`inline-block max-w-full truncate rounded-full px-2 py-0.5 text-xs font-semibold ring-1 ${tone(r)}`} title={idStatus(r)}>{idStatus(r)}</span></td>
                  <td className="px-3 py-2 text-foreground-700">{r.validTo ? idDate(r.validTo) : "—"}</td>
                  {showCards ? <td className="px-3 py-2" data-testid="ids-card-col">{r.kind === "student" ? <span className="text-foreground-400">—</span> : cards[r.holder] ? <span className="font-medium text-secondary-800">On</span> : <span className="text-foreground-500">Off</span>}</td> : null}
                  <td className="px-3 py-2 text-foreground-400" aria-hidden>›</td>
                </tr>
              ))}</tbody>
            </table>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2 text-sm text-foreground-600" data-testid="ids-pager">
            <span>{page * PAGE + 1}–{Math.min(list.length, page * PAGE + PAGE)} of {list.length}{more ? "+" : ""}{more ? " · search to narrow the list" : ""}</span>
            {pages > 1 ? <span className="flex items-center gap-1">
              {/* // rule-policy: technical ids-calm 2026-12-23 owner (IDS-CALM): business card editor fields and display; no configurable value. */}
              <button type="button" disabled={page === 0} onClick={() => setPage(page - 1)} className="min-h-[36px] rounded-lg border border-background-300 px-3 font-semibold disabled:cursor-not-allowed disabled:opacity-40">Previous</button>
              <span className="px-2">Page {page + 1} of {pages}</span>
              {/* // rule-policy: technical ids-calm 2026-12-23 owner (IDS-CALM): business card editor fields and display; no configurable value. */}
              <button type="button" disabled={page >= pages - 1} onClick={() => setPage(page + 1)} className="min-h-[36px] rounded-lg border border-background-300 px-3 font-semibold disabled:cursor-not-allowed disabled:opacity-40">Next</button>
            </span> : null}
          </div>
        </>
      )}
      {printable.length ? (
        <div className="fixed inset-x-0 bottom-4 z-30 mx-auto flex w-fit items-center gap-3 rounded-xl bg-foreground-900 px-4 py-2 text-sm text-white shadow-lg" data-testid="ids-bulk-bar">
          <span>{printable.length} selected</span>
          <button type="button" onClick={() => setPrinting(printable)} data-testid="ids-print-many" className="min-h-[36px] rounded-lg bg-primary-600 px-3 font-semibold">Print IDs ({printable.length})</button>
          <button type="button" onClick={() => setPicked(new Set())} className="min-h-[36px] rounded-lg px-2 font-semibold text-white/80 hover:text-white">Clear</button>
        </div>
      ) : null}
      {open ? <IdDrawer k={open} logo={inst?.logo ?? ""} onClose={() => setOpen(null)} onPrint={(s) => setPrinting([s])} onChanged={() => void load()} /> : null}
      {printing ? (
        <PdfDrawer title={printing.list.length === 1 ? `Printed ID: ${printing.list[0].name}` : `Printed IDs (${printing.list.length})`} fileName={printing.list.length === 1 ? "ID-card.pdf" : "ID-cards.pdf"}
          testId="ids-pdf-drawer" onClose={() => { setPrinting(null); void load(); }} load={printing.load} />
      ) : null}
    </div>
  );
}

function IdDrawer({ k, logo, onClose, onPrint, onChanged }: { k: string; logo: string; onClose: () => void; onPrint: (s: IdState) => void; onChanged: () => void }) {
  const [kind, holder] = k.split(":") as [IdKind, string];
  const [s, setS] = useState<IdState | null>(null);
  const [photo, setPhoto] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [mode, setMode] = useState<"" | "off" | "on" | "photo" | "lost">("");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const load = useCallback(async () => {
    try { const x = await idAdminOpen(kind, holder); setS(x); setPhoto(await idPhotoUrl(x.photoSource)); setError(""); }
    catch (e) { setError(e instanceof Error ? e.message : "The ID could not be opened."); }
  }, [kind, holder]);
  useEffect(() => { void load(); }, [load]);
  const act = async (fn: () => Promise<unknown>) => {
    setBusy(true); setError("");
    try { await fn(); setMode(""); setReason(""); await load(); onChanged(); }
    catch (e) { setError(e instanceof Error ? e.message : "That did not work."); }
    finally { setBusy(false); }
  };
  return (
    <Drawer title={s ? s.name : "ID"} onClose={onClose} width="narrow" testId="id-admin-drawer">
      {!s ? (error ? <p role="alert" className="py-4 text-sm text-red-700">{error}</p> : <LoadingState variant="panel" label="Opening the ID" />) : (
        <div className="space-y-4 py-4">
          {/* // rule-policy: technical digital-id 2026-12-23 owner (DIGITAL-ID): photo ID screens, codes and display; no configurable value. */}
          <p className={`rounded-lg p-3 text-sm font-semibold ${s.valid ? "bg-secondary-50 text-secondary-900" : "bg-primary-50 text-primary-900"}`} data-testid="id-admin-status">
            {/* // rule-policy: technical digital-id 2026-12-23 owner (DIGITAL-ID): photo ID screens, codes and display; no configurable value. */}
            {s.valid ? "On: ready to print" : idStatus(s)}{s.off && s.offReason ? `: ${s.offReason}` : ""}
          </p>
          {/* DIGITAL-ID-FIX (owner 2026-12-23: "drawer open and fix problem"): every problem stopping this ID, each with the button that fixes it here. */}
          <FixList s={s} onPhoto={() => setMode("photo")} onTurnOn={() => setMode("on")} />
          <div className="max-w-[390px]"><IdCardView state={s} photo={photo} qr={null} logo={logo} clock={melbourneClock()} preview /></div>
          {error ? <p role="alert" className="text-sm text-red-700">{error}</p> : null}
          <div className="flex flex-wrap gap-2">
            {s.off
              ? <button type="button" onClick={() => setMode("on")} className="min-h-[44px] rounded-lg bg-secondary-700 px-4 text-sm font-semibold text-white">Turn back on</button>
              : <button type="button" onClick={() => setMode("off")} className="min-h-[44px] rounded-lg bg-primary-600 px-4 text-sm font-semibold text-white">Turn off</button>}
            <button type="button" disabled={!s.valid} onClick={() => onPrint(s)} title={s.valid ? undefined : "Only a valid ID can be printed"}
              // rule-policy: technical digital-id 2026-12-23 owner (DIGITAL-ID): photo ID screens, codes and display; no configurable value.
              className="min-h-[44px] rounded-lg border border-background-300 px-4 text-sm font-semibold disabled:cursor-not-allowed disabled:opacity-50">Print ID</button>
            {s.printed ? <button type="button" onClick={() => setMode("lost")} className="min-h-[44px] rounded-lg border border-background-300 px-4 text-sm font-semibold">Printed ID lost</button> : null}
            <button type="button" onClick={() => setMode("photo")} className="min-h-[44px] rounded-lg border border-background-300 px-4 text-sm font-semibold" data-testid="id-photo-open">{s.photo ? "Change photo" : "Add photo"}</button>
          </div>
          {mode === "off" || mode === "on" ? (
            <div className="space-y-2 rounded-lg border border-background-200 p-3">
              <label className="block text-sm font-medium text-foreground-700">{mode === "off" ? "Why is this ID being turned off?" : "Note (optional)"}
                <textarea value={reason} onChange={(e) => setReason(e.target.value)} rows={3} className="mt-1 w-full rounded-lg border border-background-300 p-2" />
              </label>
              <button type="button" disabled={busy || (mode === "off" && reason.trim().length < 3)} onClick={() => void act(() => idTurn(s.id!, mode === "on", reason))}
                className="min-h-[44px] rounded-lg bg-foreground-900 px-4 text-sm font-semibold text-white disabled:opacity-50">{mode === "off" ? "Turn the ID off" : "Turn the ID back on"}</button>
            </div>
          ) : null}
          {mode === "lost" ? (
            <div className="space-y-2 rounded-lg border border-background-200 p-3 text-sm">
              <p>The printed card stops working at once. The phone ID keeps working.</p>
              <button type="button" disabled={busy} onClick={() => void act(() => idReportLost(s.id!))} className="min-h-[44px] rounded-lg bg-foreground-900 px-4 font-semibold text-white disabled:opacity-50">Cancel the printed ID</button>
            </div>
          ) : null}
          {mode === "photo" ? <div ref={(el) => el?.scrollIntoView({ behavior: "smooth", block: "center" })} className="rounded-lg border border-primary-300 p-3" data-testid="id-photo-box">
            <p className="mb-2 text-sm text-foreground-700">Take the photo with the camera, or choose a JPEG or PNG file (up to 10 MB). A plain background, face to the camera.</p>
            <PhotoCapture allowFile saved={photo} onSave={(file, source) => act(() => s.kind === "staff" ? idStaffPhotoSave(s.holder, file) : idStudentPhotoSave(s.holder, file, source === "camera" ? "camera" : "upload"))} />
          </div> : null}
          {s.kind === "staff" ? <CardAdmin profile={s.holder} onChanged={onChanged} /> : null}
          <div>
            <h3 className="mb-2 text-sm font-semibold text-foreground-900">History</h3>
            <ol className="space-y-2 text-sm" data-testid="id-history">
              {(s.history ?? []).map((h, i) => (
                <li key={i} className="rounded-lg bg-background-50 p-2"><span className="font-medium">{ACTIONS[h.action] ?? h.action}</span> · {melbourneStamp(h.at)} · {h.by}{h.reason ? <span className="block text-foreground-600">{h.reason}</span> : null}</li>
              ))}
            </ol>
          </div>
        </div>
      )}
    </Drawer>
  );
}

/** DIGITAL-ID-FIX: what stops this ID, in plain words, and where each is fixed (the photo here; a record in its own drawer over this screen). */
function FixList({ s, onPhoto, onTurnOn }: { s: IdState; onPhoto: () => void; onTurnOn: () => void }) {
  const record = s.kind === "staff" ? `/admin/staff/employees/${s.holder}` : `/admin/students/${s.holder}`;
  const items: { key: string; text: string; action: React.ReactNode }[] = [];
  const btn = "inline-flex min-h-[40px] shrink-0 items-center rounded-lg bg-primary-600 px-3 text-sm font-semibold text-white";
  if (s.off) items.push({ key: "off", text: `Turned off${s.offReason ? `: ${s.offReason}` : ""}.`, action: <button type="button" className={btn} onClick={onTurnOn}>Turn back on</button> });
  if (!s.photo) items.push({ key: "photo", text: "No photo yet.", action: <button type="button" className={btn} onClick={onPhoto} data-testid="id-fix-photo">Add photo</button> });
  // rule-policy: technical digital-id-fix 2026-12-23 owner (DIGITAL-ID-FIX): the record that fixes a stopped ID opens in its drawer; no configurable value.
  if (s.stopped) items.push({ key: "stopped", text: s.kind === "staff" ? "The staff profile is not active. Make it active in HR (Status), then come back here."
      : `${s.stopped.split(". ")[0].replace(/\.$/, "").replace(/^You have /, "The student has ").replace(/^Your /, "The student's ")}. Fix it on the student record (start or extend the Qualification).`,
    action: <Link to={record} className={btn} data-testid="id-fix-record">{s.kind === "staff" ? "Open staff record" : "Open student record"}</Link> });
  if (!items.length) return null;
  return (
    <div className="rounded-lg border border-primary-200 bg-primary-50/40 p-3" data-testid="id-fix-list">
      <h3 className="mb-2 text-sm font-semibold text-foreground-900">To fix ({items.length})</h3>
      <ol className="space-y-2">
        {items.map((it, i) => <li key={it.key} className="flex flex-wrap items-center justify-between gap-2 text-sm text-foreground-800"><span>{i + 1}. {it.text}</span>{it.action}</li>)}
      </ol>
      <p className="mt-2 text-xs text-foreground-600">When everything is fixed, the ID turns on by itself and Print ID unlocks.</p>
    </div>
  );
}

/** BUSINESS-CARD (owner 2026-12-23): the admin part of a staff member's business card: on / off (trainers only when turned on), the link. */
function CardAdmin({ profile, onChanged }: { profile: string; onChanged: () => void }) {
  const [c, setC] = useState<MyCard | null>(null);
  const [error, setError] = useState("");
  const [off, setOff] = useState(false);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState(false);
  // rule-policy: technical digital-id 2026-12-23 owner (DIGITAL-ID): photo ID screens, codes and display; no configurable value.
  const load = useCallback(async () => { try { setC(await cardAdminGet(profile)); setError(""); } catch (e) { setError(e instanceof Error ? e.message : "The card could not be opened."); } }, [profile]);
  useEffect(() => { void load(); }, [load]);
  // rule-policy: technical digital-id 2026-12-23 owner (DIGITAL-ID): photo ID screens, codes and display; no configurable value.
  const set = async (state: "on" | "off" | "default") => {
    setBusy(true); setError("");
    // rule-policy: technical digital-id 2026-12-23 owner (DIGITAL-ID): photo ID screens, codes and display; no configurable value.
    try { setC(await cardAdminSet(profile, state, reason)); setOff(false); setReason(""); onChanged(); } catch (e) { setError(e instanceof Error ? e.message : "The card could not be changed."); } finally { setBusy(false); }
  };
  if (!c) return error ? <p role="alert" className="text-sm text-red-700">{error}</p> : null;
  const btn = "min-h-[40px] rounded-lg border border-background-300 px-3 text-sm font-semibold disabled:opacity-50";
  return (
    <div className="space-y-2 rounded-lg border border-background-200 p-3" data-testid="card-admin">
      <h3 className="text-sm font-semibold text-foreground-900">Business card</h3>
      {/* // rule-policy: technical digital-id 2026-12-23 owner (DIGITAL-ID): photo ID screens, codes and display; no configurable value. */}
      <p className={`text-sm font-medium ${c.on ? "text-secondary-800" : "text-primary-800"}`} data-testid="card-admin-status">{c.on ? "On" : `Off: ${c.why ?? ""}`}</p>
      {c.on ? <a href={cardAddress(c.slug)} target="_blank" rel="noreferrer" className="block text-sm font-semibold text-primary-800">Open the card clients see</a> : null}
      <div className="flex flex-wrap gap-2">
        <button type="button" disabled={busy} onClick={() => setEditing(true)} className={btn} data-testid="card-admin-edit">Edit card</button>
        {/* // rule-policy: technical business-card 2026-12-23 owner (BUSINESS-CARD): trainers get a card only when an admin turns it on; no configurable value. */}
        {!c.on && c.adminState !== "off" && c.trainer ? <button type="button" disabled={busy} onClick={() => void set("on")} className={btn} data-testid="card-admin-on">Turn on for this trainer</button> : null}
        {c.adminState === "off" ? <button type="button" disabled={busy} onClick={() => void set("default")} className={btn} data-testid="card-admin-back">Turn back on</button> : null}
        {/* // rule-policy: technical digital-id 2026-12-23 owner (DIGITAL-ID): photo ID screens, codes and display; no configurable value. */}
        {c.adminState !== "off" ? <button type="button" disabled={busy} onClick={() => setOff(true)} className={btn} data-testid="card-admin-off">Turn off</button> : null}
        {/* // rule-policy: technical digital-id 2026-12-23 owner (DIGITAL-ID): photo ID screens, codes and display; no configurable value. */}
        {c.adminState === "on" ? <button type="button" disabled={busy} onClick={() => void set("default")} className={btn}>Back to the standard setting</button> : null}
      </div>
      {off ? <div className="space-y-2">
        <label className="block text-sm font-medium text-foreground-700">Why is this card being turned off?
          <textarea value={reason} onChange={(e) => setReason(e.target.value)} rows={2} className="mt-1 w-full rounded-lg border border-background-300 p-2" /></label>
        <button type="button" disabled={busy || reason.trim().length < 3} onClick={() => void set("off")} className="min-h-[40px] rounded-lg bg-foreground-900 px-3 text-sm font-semibold text-white disabled:opacity-50">Turn the card off</button>
      </div> : null}
      {error ? <p role="alert" className="text-sm text-red-700">{error}</p> : null}
      {editing ? <EditCard c={c} admin={{ profile }} onClose={() => setEditing(false)} onSaved={(n) => { setC(n); setEditing(false); onChanged(); }} /> : null}
    </div>
  );
}
