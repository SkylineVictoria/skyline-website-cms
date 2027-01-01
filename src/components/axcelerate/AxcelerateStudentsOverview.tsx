import { brandText, rtoZone } from "@/lib/brandText";
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Badge, Button, Card, Modal } from '@/pages/admin/components/ui';
import Drawer from '@/components/ui/Drawer';
import LoadingState from '@/components/ui/LoadingState';
import AxcelerateRefreshStudent from '@/components/axcelerate/AxcelerateRefreshStudent';
import { axcelerateStudentRoster, cancelImport, continueAxcelerateImport, ENTITY_LABEL, importOverview, runAxcelerateImport, setBulkImportJob, STUDENT_OUTCOME, undoSkip, useImportLock, type ImportRun, type RosterEntry, type StudentResult } from '@/lib/axcelerateImport';
import { useDataChanged } from '@/lib/liveData';
import { supabase } from '@/pages/admin/lib/supabase';

/**
 * Import centre › Students (AXCELERATE-STUDENTS-TABLE, owner 2026-12-19: "create list which shows student name with all things and it's
 * clickable", "give table view"). One row per student the import has brought from aXcelerate: their Qualifications, units done, invoiced and
 * owing, AVETMISS gaps and open import problems; a row opens the student's whole aXcelerate picture in a drawer. Read only: it shows what
 * aXcelerate sent on the last import (axcelerate_links.raw) and sends nothing anywhere. Holders of the aXcelerate import permission only (RLS).
 * AXCELERATE-STUDENTS-SYNC (owner 2026-12-19: "bring all student in silent one by one and show it's syncing or update and resync all delete all"):
 * the table also lists aXcelerate's student list (students not imported yet), Import all / Re-sync all import them one at a time in the
 * background while this screen is open (no scheduled job), each row showing Waiting, Syncing and its outcome; Delete all (testing) deletes
 * every student imported from aXcelerate with everything linked to them and takes them off the Skipped list, so Import all brings them back.
 */

type Json = Record<string, unknown>;
type Program = { code: string; name: string; status: string; start: string; finish: string; enrolId: string };
type Unit = { code: string; name: string; status: string; outcome: string; start: string; end: string; enrolId: string; course: string };
type Invoice = { contact: string; nr: string; date: string; due: string; gross: number; balance: number; state: 'Paid' | 'Unpaid' | 'Void' | 'Cancelled' };
type Problem = { id: string; entity: string; label: string; message: string; at: string; contact: string | null; axId: string | null };
type Row = {
  contactId: string; studentId: string | null; lastImported: string; imported: boolean; rosterStatus: string; rosterCourse: string; name: string; email: string; mobile: string; dob: string; gender: string;
  usi: string; usiVerified: boolean; citizen: string; countryOfBirth: string; language: string; address: string; agent: string;
  schoolLevel: string; schoolYear: string; disability: string; priorEdStatus: string; priorEd: string; labour: string; indigenous: string;
  programs: Program[]; units: Unit[]; invoices: Invoice[]; problems: Problem[];
  done: number; invoiced: number; owing: number; gaps: string[];
};

const s = (v: unknown) => (v === null || v === undefined ? '' : String(v).trim());
const yes = (v: unknown) => s(v).toLowerCase() === 'true' || v === 1 || s(v) === '1';
const arr = (v: unknown): Json[] => (Array.isArray(v) ? (v as Json[]) : []);
const day = (v: string) => { const [y, m, d] = v.slice(0, 10).split('-'); return d ? `${d}/${m}/${y}` : v; };
const money = (n: number) => n.toLocaleString('en-AU', { style: 'currency', currency: 'AUD', maximumFractionDigits: 2 });
const yesNo = (v: unknown) => (v === null || v === undefined || v === '' ? '' : yes(v) ? 'Yes' : 'No');

// AVETMISS outcome codes (NAT00120) as aXcelerate sends them, and aXcelerate's own unit status letters when no code came.
const OUTCOME: Record<string, string> = { '20': 'Competent', '30': 'Not yet competent', '40': 'Withdrawn', '41': 'Incomplete', '51': 'RPL granted', '52': 'RPL not granted',
  '53': 'Current competency', '54': 'Current competency not granted', '60': 'Credit transfer', '61': 'Superseded', '70': 'In progress', '81': 'Completed (not assessed)', '82': 'Not completed (not assessed)', '85': 'Not yet started' };
const UNIT_STATUS: Record<string, string> = { W: 'Withdrawn', CT: 'Credit transfer', CNA: 'Not yet competent', NYS: 'Not yet started', CA: 'Competent', C: 'In progress' };
const DONE = ['20', '51', '53', '60', '81'];
const SCHOOL: Record<string, string> = { '02': 'Did not go to school', '08': 'Year 8 or below', '09': 'Year 9', '10': 'Year 10', '11': 'Year 11', '12': 'Year 12', '@': 'Not stated' };
const programTone = (st: string) => (st === 'In Progress' ? 'success' : st === 'Cancelled' ? 'muted' : st === 'Completed' ? 'primary' : 'warn') as 'success' | 'muted' | 'primary' | 'warn';

async function readAll<T>(page: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>): Promise<T[]> {
  const out: T[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await page(from, from + 999);
    if (error) throw new Error(error.message);
    out.push(...(data ?? []));
    if (!data || data.length < 1000) return out;
  }
}

async function loadRows(): Promise<Row[]> {
  const [students, agents, invoices, errors] = await Promise.all([
    readAll<Json>((a, b) => supabase.from('axcelerate_links').select(
      'axcelerate_id,target_id,last_imported_at,given:raw->>GIVENNAME,surname:raw->>SURNAME,email:raw->>EMAILADDRESS,mobile:raw->>MOBILEPHONE,phone:raw->>PHONE,'
      + 'dob:raw->>DOB,sex:raw->>SEX,usi:raw->>USI,usiVerified:raw->>USI_VERIFIED,citizen:raw->>CITIZENSTATUSNAME,country:raw->>COUNTRYOFBIRTHNAME,'
      + 'language:raw->>MAINLANGUAGENAME,address1:raw->>ADDRESS1,city:raw->>CITY,state:raw->>STATE,postcode:raw->>POSTCODE,agentId:raw->>AGENTCONTACTID,'
      + 'schoolLevel:raw->>HIGHESTSCHOOLLEVELID,schoolYear:raw->>HIGHESTSCHOOLLEVELYEAR,disability:raw->>DISABILITYFLAG,priorStatus:raw->>PRIOREDUCATIONSTATUS,'
      + 'priorNames:raw->>PRIOREDUCATIONNAMES,labour:raw->>LABOURFORCENAME,indigenous:raw->>INDIGENOUSSTATUSNAME,programs:raw->PROGRAMS,units:raw->ENROLMENTS')
      .eq('entity', 'student').order('axcelerate_id').range(a, b) as unknown as PromiseLike<{ data: Json[] | null; error: { message: string } | null }>),
    readAll<Json>((a, b) => supabase.from('axcelerate_links').select('axcelerate_id,given:raw->>GIVENNAME,surname:raw->>SURNAME,org:raw->>ORGANISATION')
      .eq('entity', 'agent').order('axcelerate_id').range(a, b) as unknown as PromiseLike<{ data: Json[] | null; error: { message: string } | null }>),
    readAll<Json>((a, b) => supabase.from('axcelerate_links').select('axcelerate_id,contact:raw->>CONTACTID,nr:raw->>INVOICENR,date:raw->>INVOICEDATE,due:raw->>DUEDATE,'
      + 'gross:raw->>PRICEGROSS,balance:raw->>BALANCE,paid:raw->>ISPAID,void:raw->>ISVOID,cancelled:raw->>ISCANCELLED')
      .eq('entity', 'invoice').order('axcelerate_id').range(a, b) as unknown as PromiseLike<{ data: Json[] | null; error: { message: string } | null }>),
    readAll<Json>((a, b) => supabase.from('axcelerate_import_errors').select('id,entity,label,message,created_at,axcelerate_id,contact:raw->>CONTACTID')
      .is('resolved_at', null).order('created_at', { ascending: false }).range(a, b) as unknown as PromiseLike<{ data: Json[] | null; error: { message: string } | null }>),
  ]);
  const agentName = new Map(agents.map((g) => { const n = `${s(g.given)} ${s(g.surname)}`.trim(); return [s(g.axcelerate_id), s(g.org) ? `${n} (${s(g.org)})` : n]; }));
  const invByContact = new Map<string, Invoice[]>();
  for (const i of invoices) {
    const inv: Invoice = { contact: s(i.contact), nr: s(i.nr), date: s(i.date), due: s(i.due), gross: Number(i.gross) || 0, balance: Number(i.balance) || 0,
      state: yes(i.void) ? 'Void' : yes(i.cancelled) ? 'Cancelled' : yes(i.paid) ? 'Paid' : 'Unpaid' };
    invByContact.set(inv.contact, [...(invByContact.get(inv.contact) ?? []), inv]);
  }
  // One line per open problem (the same failure logged on every run is shown once, with its latest date).
  const probByContact = new Map<string, Problem[]>();
  for (const e of errors) {
    const p: Problem = { id: s(e.id), entity: s(e.entity), label: s(e.label), message: s(e.message), at: s(e.created_at), contact: s(e.contact) || null, axId: s(e.axcelerate_id) || null };
    const key = p.contact ?? (p.entity === 'student' ? p.axId : null);
    if (!key) continue;
    const list = probByContact.get(key) ?? [];
    if (!list.some((x) => x.entity === p.entity && x.label === p.label && x.message === p.message)) list.push(p);
    probByContact.set(key, list);
  }
  return students.map((r) => {
    const contactId = s(r.axcelerate_id);
    const programs = arr(r.programs).map((p) => ({ code: s(p.CODE), name: s(p.NAME), status: s(p.STATUS), start: s(p.STARTDATE), finish: s(p.FINISHDATE ?? p.ENDDATE), enrolId: s(p.ENROLID) }));
    const units = arr(r.units).filter((u) => s(u.TYPE) === 's').map((u) => ({ code: s(u.CODE), name: s(u.NAME), status: s(u.STATUS), outcome: s(u.OUTCOMECODE),
      start: s(u.STARTDATE), end: s(u.COMPLETIONDATE ?? u.FINISHDATE), enrolId: s(u.ENROLID), course: s(u.ACTIVITYTYPE) })).sort((a, b) => a.start.localeCompare(b.start));
    const inv = (invByContact.get(contactId) ?? []).sort((a, b) => a.date.localeCompare(b.date));
    const counted = inv.filter((i) => i.state === 'Paid' || i.state === 'Unpaid');
    const gaps = [[r.schoolLevel, 'school level'], [r.schoolYear, 'school year'], [r.disability, 'disability'], [r.priorStatus, 'prior education'], [r.usi, 'USI']]
      .filter(([v]) => s(v) === '').map(([, l]) => l as string);
    return {
      // rule-policy: technical axcelerate-students-sync 2026-12-19 owner (AXCELERATE-STUDENTS-SYNC): aXcelerate list status, import progress and delete-all handling; no configurable value.
      contactId, studentId: s(r.target_id) || null, lastImported: s(r.last_imported_at), imported: true, rosterStatus: '', rosterCourse: '', name: `${s(r.given)} ${s(r.surname)}`.trim() || `Contact ${contactId}`,
      email: s(r.email), mobile: s(r.mobile) || s(r.phone), dob: s(r.dob), gender: s(r.sex), usi: s(r.usi), usiVerified: yes(r.usiVerified),
      citizen: s(r.citizen), countryOfBirth: s(r.country), language: s(r.language), address: [r.address1, r.city, r.state, r.postcode].map(s).filter(Boolean).join(', '),
      agent: agentName.get(s(r.agentId)) ?? (s(r.agentId) ? `Contact ${s(r.agentId)}` : ''),
      schoolLevel: SCHOOL[s(r.schoolLevel)] ?? s(r.schoolLevel), schoolYear: s(r.schoolYear), disability: yesNo(r.disability), priorEdStatus: yesNo(r.priorStatus),
      priorEd: s(r.priorNames), labour: s(r.labour), indigenous: s(r.indigenous),
      programs, units, invoices: inv, problems: probByContact.get(contactId) ?? [],
      done: units.filter((u) => DONE.includes(u.outcome)).length,
      invoiced: counted.reduce((t, i) => t + i.gross, 0), owing: counted.reduce((t, i) => t + i.balance, 0), gaps,
    };
  });
}

/** A student on aXcelerate's list who is not imported yet: name and course from the list only. */
const stubRow = (e: RosterEntry): Row => ({
  // rule-policy: technical axcelerate-students-sync 2026-12-19 owner (AXCELERATE-STUDENTS-SYNC): aXcelerate list status, import progress and delete-all handling; no configurable value.
  contactId: e.id, studentId: null, lastImported: '', imported: false, rosterStatus: e.status, rosterCourse: e.course, name: e.name || `Contact ${e.id}`,
  email: '', mobile: '', dob: '', gender: '', usi: '', usiVerified: false, citizen: '', countryOfBirth: '', language: '', address: '', agent: '',
  // rule-policy: technical axcelerate-students-sync 2026-12-19 owner (AXCELERATE-STUDENTS-SYNC): aXcelerate list status, import progress and delete-all handling; no configurable value.
  schoolLevel: '', schoolYear: '', disability: '', priorEdStatus: '', priorEd: '', labour: '', indigenous: '',
  programs: [], units: [], invoices: [], problems: [], done: 0, invoiced: 0, owing: 0, gaps: [],
});

// Sync state of one row: live while a job runs, else the student's latest import result, else imported / not imported.
type Sync = { state: 'waiting' | 'syncing' | 'imported' | 'updated' | 'same' | 'review' | 'failed' | 'skipped' | 'held' | 'deleting' | 'deleted' | 'new'; note?: string; at?: string };
const SYNC_LABEL: Record<Sync['state'], string> = { waiting: 'Waiting', syncing: 'Syncing…', imported: 'Imported', updated: 'Updated', same: 'Up to date',
  review: 'Needs review', failed: 'Failed', skipped: brandText('Skipped (deleted in Skyline)'), held: 'Held: fix first', deleting: 'Deleting…', deleted: 'Deleted', new: 'Not imported' };
const SYNC_TONE: Record<Sync['state'], 'success' | 'muted' | 'primary' | 'warn'> = { waiting: 'muted', syncing: 'primary', imported: 'success', updated: 'success', same: 'success',
  review: 'warn', failed: 'warn', skipped: 'muted', held: 'warn', deleting: 'primary', deleted: 'muted', new: 'muted' };
function syncOf(r?: StudentResult & { at?: string }): Sync | null {
  if (!r?.action) return null;
  const st: Sync['state'] = ({ created: 'imported', updated: 'updated', unchanged: 'same', duplicate: 'review', conflict: 'review', skipped: 'skipped', held: 'held', blocked: 'held', error: 'failed' } as Record<string, Sync['state']>)[r.action]
    ?? (r.action === 'ready' ? 'new' : 'failed');
  return { state: st, note: r.message || STUDENT_OUTCOME[r.action] || '', at: r.at };
}
const CHUNK = 10;

const COLUMNS = [
  ['name', 'Student'], ['sync', 'Sync'], ['programs', 'Qualifications'], ['units', 'Units done'], ['invoiced', 'Invoiced'], ['owing', 'Owing'],
  ['gaps', 'AVETMISS gaps'], ['problems', 'Problems'], ['agent', 'Agent'],
] as const;
type SortKey = (typeof COLUMNS)[number][0];
const sortValue = (r: Row, k: SortKey, sync: Record<string, Sync>): string | number => ({
  name: r.name.toLowerCase(), sync: sync[r.contactId]?.state ?? '', programs: r.programs.map((p) => p.code).join(','), units: r.units.length ? r.done / r.units.length : -1,
  invoiced: r.invoiced, owing: r.owing, gaps: r.gaps.length, problems: r.problems.length, agent: r.agent.toLowerCase(),
}[k]);

export default function AxcelerateStudentsOverview() {
  const [linked, setLinked] = useState<Row[] | null>(null);
  const [roster, setRoster] = useState<RosterEntry[]>([]);
  const [listedAt, setListedAt] = useState<string | null>(null);
  const [lastResult, setLastResult] = useState<Record<string, Sync>>({});
  const [live, setLive] = useState<Record<string, Sync>>({});
  const [job, setJob] = useState<{ label: string; done: number; total: number } | null>(null);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [q, setQ] = useState('');
  const [filter, setFilter] = useState<'all' | 'problems' | 'active' | 'gaps' | 'new' | 'failed'>('all');
  const [sort, setSort] = useState<{ key: SortKey; dir: 1 | -1 }>({ key: 'name', dir: 1 });
  const [openId, setOpenId] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [typed, setTyped] = useState('');
  const stopRef = useRef(false);
  const importLock = useImportLock();
  const runRef = useRef<string | null>(null);
  // AXCELERATE-STUDENTS-LOCK (owner 2026-12-19: "Don't allow to click till whole job is over"): an import still running on the server
  // (another screen, or a page closed mid-run) locks every button here until it ends; it can be carried on here or stopped.
  const [openRun, setOpenRun] = useState<ImportRun | null>(null);

  const load = useCallback(async () => {
    try { setLinked(await loadRows()); setError(''); } catch (e) { setError(e instanceof Error ? e.message : 'Could not load the students.'); }
    try {
      const a = await axcelerateStudentRoster();
      setRoster(a.roster ?? []); setListedAt(a.listedAt);
      setLastResult(Object.fromEntries((a.results ?? []).flatMap((r) => { const x = syncOf(r); return x ? [[r.contactId, x]] : []; })));
    } catch { /* the list is optional: the imported students still show */ }
  }, []);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => { setBulkImportJob(job ? job.label.split(' · ')[0] : null); }, [job]);
  useEffect(() => () => setBulkImportJob(null), []);
  useDataChanged(() => { if (!job) void load(); });
  useEffect(() => {
    if (job) return;
    let gone = false;
    // rule-policy: technical axcelerate-students-lock 2026-12-19 owner (AXCELERATE-STUDENTS-LOCK): a running import locks the buttons, checked every 5 seconds; no configurable value.
    const look = () => importOverview().then((o) => { if (!gone) setOpenRun(o.runs.find((r) => r.status === 'running') ?? null); }).catch(() => undefined);
    void look();
    const t = window.setInterval(look, 5000);
    return () => { gone = true; window.clearInterval(t); };
  }, [job]);
  // Leaving the screen stops an import this screen is running: the browser asks first.
  useEffect(() => {
    if (!job) return;
    const ask = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = ''; };
    window.addEventListener('beforeunload', ask);
    return () => window.removeEventListener('beforeunload', ask);
  }, [job]);
  const carryOn = async () => {
    if (!openRun || job) return;
    const label = 'Finishing the import already running';
    const total = openRun.cursor?.contacts?.length ?? 0;
    setError(''); setNotice(''); runRef.current = openRun.id; stopRef.current = false;
    setJob({ label, done: openRun.cursor?.contactIndex ?? 0, total });
    try { await continueAxcelerateImport(openRun.id, (r) => setJob({ label, done: r.cursor?.contactIndex ?? 0, total: r.cursor?.contacts?.length ?? total })); }
    catch (e) { setError(e instanceof Error ? e.message : 'The import stopped.'); }
    runRef.current = null; setOpenRun(null); setJob(null); await load();
  };
  const stopOpen = async () => {
    if (!openRun) return;
    try { await cancelImport(openRun.id); await continueAxcelerateImport(openRun.id).catch(() => undefined); } catch (e) { setError(e instanceof Error ? e.message : 'It could not be stopped.'); }
    setOpenRun(null); await load();
  };

  // Imported students first-class; aXcelerate's list adds the ones not imported yet.
  const rows = useMemo(() => {
    if (!linked) return null;
    const have = new Set(linked.map((r) => r.contactId));
    const course = new Map(roster.map((e) => [e.id, e]));
    // rule-policy: technical axcelerate-students-sync 2026-12-19 owner (AXCELERATE-STUDENTS-SYNC): aXcelerate list status, import progress and delete-all handling; no configurable value.
    return [...linked.map((r) => ({ ...r, rosterStatus: course.get(r.contactId)?.status ?? '', rosterCourse: course.get(r.contactId)?.course ?? '' })),
      ...roster.filter((e) => !have.has(e.id)).map(stubRow)];
  }, [linked, roster]);
  const sync = useMemo(() => {
    const m: Record<string, Sync> = {};
    for (const r of rows ?? []) m[r.contactId] = live[r.contactId] ?? (r.imported ? (lastResult[r.contactId] ?? { state: 'imported', at: r.lastImported }) : (lastResult[r.contactId]?.state === 'skipped' ? lastResult[r.contactId] : { state: 'new' }));
    return m;
  }, [rows, live, lastResult]);

  const setMany = (ids: string[], v: Sync) => setLive((cur) => ({ ...cur, ...Object.fromEntries(ids.map((id) => [id, v])) }));
  const runIds = async (ids: string[], label: string) => {
    if (!ids.length || job) return;
    stopRef.current = false; setError(''); setNotice('');
    setMany(ids, { state: 'waiting' });
    setJob({ label, done: 0, total: ids.length });
    let done = 0, failed = 0;
    try {
      for (let i = 0; i < ids.length && !stopRef.current; i += CHUNK) {
        const chunk = ids.slice(i, i + CHUNK);
        const seen = new Set<string>();
        const onProgress = (run: ImportRun) => {
          // rule-policy: technical axcelerate-students-sync 2026-12-19 owner (AXCELERATE-STUDENTS-SYNC): aXcelerate list status, import progress and delete-all handling; no configurable value.
          runRef.current = run.status === 'running' ? run.id : null;
          for (const res of run.cursor?.results ?? []) {
            if (!chunk.includes(res.contactId) || seen.has(res.contactId)) continue;
            seen.add(res.contactId); done++;
            const x = syncOf(res) ?? { state: 'failed' as const };
            if (x.state === 'failed' || x.state === 'held') failed++;
            setLive((cur) => ({ ...cur, [res.contactId]: x }));
          }
          const next = chunk.find((id) => !seen.has(id));
          // rule-policy: technical axcelerate-students-sync 2026-12-19 owner (AXCELERATE-STUDENTS-SYNC): aXcelerate list status, import progress and delete-all handling; no configurable value.
          if (next && run.status === 'running') setLive((cur) => ({ ...cur, [next]: { state: 'syncing' } }));
          setJob({ label, done, total: ids.length });
        };
        setLive((cur) => ({ ...cur, [chunk[0]]: { state: 'syncing' } }));
        // AXCELERATE-STUDENTS-SYNC (owner 2026-12-19: "If it's importing don't show failed"): an import already running (another screen,
        // or one left open when a page closed) is finished first and the students keep Waiting; a dropped connection is retried.
        // A student shows Failed only when the import itself says they were not imported, or after the retries.
        for (let attempt = 0; ; attempt++) {
          try { onProgress(await runAxcelerateImport({ entities: ['students'], mode: 'page', students: { scope: 'list', contactIds: chunk } }, onProgress)); break; }
          catch (e) {
            const msg = e instanceof Error ? e.message : 'The import stopped.';
            if (stopRef.current) break;
            // rule-policy: technical axcelerate-students-sync 2026-12-19 owner (AXCELERATE-STUDENTS-SYNC): an import already running is finished first, never shown as Failed; no configurable value.
            const openRun = await importOverview().then((o) => o.runs.find((r) => r.status === 'running') ?? null).catch(() => null);
            if (openRun && attempt < 6) {
              setMany(chunk.filter((id) => !seen.has(id)), { state: 'waiting' });
              setJob({ label: `${label} · finishing the import already running first`, done, total: ids.length });
              await continueAxcelerateImport(openRun.id, onProgress).catch(() => undefined);
              setJob({ label, done, total: ids.length });
              if (chunk.every((id) => seen.has(id))) break;
              continue;
            }
            if (attempt < 2) { await new Promise((ok) => setTimeout(ok, 3000)); continue; }
            for (const id of chunk) if (!seen.has(id)) { done++; failed++; setLive((cur) => ({ ...cur, [id]: { state: 'failed', note: msg } })); }
            setJob({ label, done, total: ids.length });
            break;
          }
        }
        runRef.current = null;
        setLinked(await loadRows().catch(() => linked));
      }
    } finally {
      const stopped = stopRef.current;
      setLive((cur) => Object.fromEntries(Object.entries(cur).filter(([, v]) => v.state !== 'waiting' && v.state !== 'syncing')));
      setJob(null); runRef.current = null;
      setNotice(`${label}: ${done} of ${ids.length} done${failed ? `, ${failed} not imported (see each row)` : ''}${stopped ? '. Stopped.' : '.'}`);
      void load();
    }
  };
  const stop = async () => { stopRef.current = true; if (runRef.current) { try { await cancelImport(runRef.current); } catch { /* it ends at its next step anyway */ } } };
  const readList = async () => {
    if (job) return;
    setError(''); setJob({ label: 'Reading the student list from aXcelerate', done: 0, total: 0 });
    try { await runAxcelerateImport({ entities: ['students'], mode: 'page', listOnly: true }, (r) => setJob({ label: 'Reading the student list from aXcelerate', done: r.cursor?.contacts?.length ?? 0, total: 0 })); }
    catch (e) { setError(e instanceof Error ? e.message : 'The list could not be read.'); }
    setJob(null); await load();
  };
  const deleteAll = async () => {
    const targets = (rows ?? []).filter((r) => r.studentId);
    setConfirmDelete(false); setTyped(''); setError(''); setNotice('');
    if (!targets.length) return;
    stopRef.current = false;
    setMany(targets.map((r) => r.contactId), { state: 'waiting' });
    setJob({ label: 'Deleting imported students', done: 0, total: targets.length });
    let done = 0; const failed: string[] = []; const gone: string[] = [];
    for (const r of targets) {
      if (stopRef.current) break;
      setLive((cur) => ({ ...cur, [r.contactId]: { state: 'deleting' } }));
      // rule-policy: technical axcelerate-students-sync 2026-12-19 owner (AXCELERATE-STUDENTS-SYNC): aXcelerate list status, import progress and delete-all handling; no configurable value.
      const { error: e } = await supabase.rpc('admin_delete_student', { p_student: r.studentId, p_confirm: 'DELETE', p_dry: false });
      done++;
      if (e) { failed.push(`${r.name}: ${e.message}`); setLive((cur) => ({ ...cur, [r.contactId]: { state: 'failed', note: e.message } })); }
      else { gone.push(r.contactId); setLive((cur) => ({ ...cur, [r.contactId]: { state: 'deleted' } })); }
      setJob({ label: 'Deleting imported students', done, total: targets.length });
    }
    // Clean slate (owner 2026-12-19): deleted students come off the Skipped list, so Import all brings them back.
    try {
      const ov = await importOverview();
      for (const sk of ov.skipped.filter((x) => x.entity === 'student' && gone.includes(x.axcelerate_id))) await undoSkip(sk.connection_id, sk.entity, sk.axcelerate_id).catch(() => undefined);
    } catch { /* they stay on the Skipped tab, where Undo restores them */ }
    setLive({}); setJob(null);
    setNotice(`Deleted ${gone.length} of ${targets.length} imported students${failed.length ? `; not deleted: ${failed.join('; ')}` : ''}.`);
    await load();
  };

  const shown = useMemo(() => {
    const term = q.trim().toLowerCase();
    return (rows ?? []).filter((r) => {
      if (filter === 'problems' && !r.problems.length) return false;
      // rule-policy: technical axcelerate-students-sync 2026-12-19 owner (AXCELERATE-STUDENTS-SYNC): aXcelerate list status, import progress and delete-all handling; no configurable value.
      if (filter === 'active' && !r.programs.some((p) => p.status === 'In Progress') && r.rosterStatus !== 'In Progress') return false;
      if (filter === 'gaps' && !r.gaps.length) return false;
      if (filter === 'new' && r.imported) return false;
      if (filter === 'failed' && !['failed', 'held', 'review'].includes(sync[r.contactId]?.state ?? '')) return false;
      if (!term) return true;
      return [r.name, r.email, r.agent, r.contactId, r.rosterCourse, ...r.programs.flatMap((p) => [p.code, p.name]), ...r.units.map((u) => u.code)].join(' ').toLowerCase().includes(term);
    }).sort((a, b) => { const x = sortValue(a, sort.key, sync), y = sortValue(b, sort.key, sync); return (x > y ? 1 : x < y ? -1 : 0) * sort.dir; });
  }, [rows, q, filter, sort, sync]);
  const open = rows?.find((r) => r.contactId === openId) ?? null;

  if (error && !rows) return <p role="alert" className="rounded border border-red-300 p-3 text-sm text-red-700">{error}</p>;
  if (!rows) return <LoadingState variant="panel" rows={8} label="Loading students from aXcelerate" />;

  const imported = rows.filter((r) => r.imported);
  const notImported = rows.filter((r) => !r.imported && sync[r.contactId]?.state !== 'skipped');
  const totals = { students: imported.length, waiting: notImported.length, problems: imported.filter((r) => r.problems.length).length, owing: imported.reduce((t, r) => t + r.owing, 0) };
  const sortBy = (key: SortKey) => setSort((cur) => (cur.key === key ? { key, dir: cur.dir === 1 ? -1 : 1 } : { key, dir: ['name', 'agent', 'programs', 'sync'].includes(key) ? 1 : -1 }));
  const filters: [typeof filter, string][] = [['all', 'All'], ['new', 'Not imported'], ['failed', 'Failed or review'], ['problems', 'With problems'], ['gaps', 'AVETMISS gaps'], ['active', 'In Progress']];
  const lockedOut = !job && (!!importLock || !!openRun); // another admin's import (or one left open) is running
  const busy = !!job || lockedOut;

  return <div className="space-y-4" data-testid="axcelerate-students-overview">
    <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
      {[[totals.students, 'Students imported'], [totals.waiting, 'Not imported yet'], [totals.problems, 'With open problems'], [money(totals.owing), 'Owing in aXcelerate']].map(([n, l]) =>
        <Card key={String(l)} className="p-4"><p className="font-heading text-2xl font-semibold text-foreground-900">{n}</p><p className="text-xs text-foreground-600">{l}</p></Card>)}
    </div>
    <Card className="space-y-3 p-4" data-testid="axcelerate-students-sync">
      <div className="flex flex-wrap items-center gap-2">
        <Button icon="ri-download-2-line" disabled={busy || !notImported.length} onClick={() => void runIds(notImported.map((r) => r.contactId), 'Import all')} data-testid="axcelerate-import-all">
          Import all{notImported.length ? ` (${notImported.length})` : ''}</Button>
        <Button variant="outline" icon="ri-refresh-line" disabled={busy || lockedOut || !imported.length} onClick={() => void runIds(imported.map((r) => r.contactId), 'Re-sync all')} data-testid="axcelerate-resync-all">
          Re-sync all{imported.length ? ` (${imported.length})` : ''}</Button>
        <Button variant="outline" icon="ri-list-check" disabled={busy || lockedOut} onClick={() => void readList()}>Get latest list from aXcelerate</Button>
        {job ? <Button variant="outline" icon="ri-stop-line" onClick={() => void stop()} data-testid="axcelerate-sync-stop">Stop</Button> : null}
        <span className="flex-1" />
        <Button variant="danger" icon="ri-delete-bin-line" disabled={busy || lockedOut || !imported.some((r) => r.studentId)} onClick={() => { setTyped(''); setConfirmDelete(true); }} data-testid="axcelerate-delete-all">Delete all (testing)</Button>
      </div>
      {/* // rule-policy: technical axcelerate-students-sync 2026-12-19 owner (AXCELERATE-STUDENTS-SYNC): progress of Import all / Re-sync all / Delete all; no configurable value. */}
      {/* // rule-policy: technical axcelerate-students-lock 2026-12-19 owner (AXCELERATE-STUDENTS-LOCK): every button waits until the running import has finished; no configurable value. */}
      {!job && openRun ? <div role="status" aria-live="polite" className="rounded border border-amber-300 bg-amber-50 p-3" data-testid="axcelerate-open-run">
        <p className="text-sm font-medium text-amber-900">An import is still running{openRun.cursor?.contacts?.length ? ` · ${openRun.cursor?.contactIndex ?? 0} of ${openRun.cursor.contacts.length} students done` : ''}. The buttons above come back when it has finished.</p>
        <p className="mt-1 text-xs text-amber-900">It moves on only while a screen is running it. If nobody is running it, carry it on here and keep this screen open, or stop it.</p>
        <div className="mt-2 flex flex-wrap gap-2">
          <Button size="sm" icon="ri-play-line" onClick={() => void carryOn()} data-testid="axcelerate-open-run-continue">Carry it on here</Button>
          <Button size="sm" variant="outline" icon="ri-stop-line" onClick={() => void stopOpen()} data-testid="axcelerate-open-run-stop">Stop it</Button>
        </div>
      </div> : null}
      {job ? <div role="status" aria-live="polite">
        <p className="text-sm font-medium">{job.label}{job.total ? ` · ${job.done} of ${job.total}` : job.done ? ` · ${job.done} students so far` : '…'}</p>
        {/* // rule-policy: technical axcelerate-students-sync 2026-12-19 owner (AXCELERATE-STUDENTS-SYNC): aXcelerate list status, import progress and delete-all handling; no configurable value. */}
        {job.total ? <div className="mt-2 h-2 overflow-hidden rounded-full bg-background-200"><div className="h-full bg-primary-600 transition-all" style={{ width: `${Math.round((job.done / job.total) * 100)}%` }} /></div> : null}
        <p className="mt-1 text-xs text-foreground-500">Not finished yet: the buttons come back when it is done. Keep this screen open and the phone unlocked while it runs; you can use other tabs of the Import centre. Nothing is sent to aXcelerate and no emails go out.</p>
      </div> : <p className="text-xs text-foreground-500">{listedAt ? `aXcelerate list read ${new Date(listedAt).toLocaleString('en-AU', { dateStyle: 'medium', timeStyle: 'short', timeZone: rtoZone() })}.` : 'aXcelerate\'s student list has not been read yet: Get latest list from aXcelerate shows the students not imported.'} Students are imported one at a time.</p>}
      {/* // rule-policy: technical axcelerate-students-sync 2026-12-19 owner (AXCELERATE-STUDENTS-SYNC): display of aXcelerate's course, status and sync messages; no configurable value. */}
      {notice ? <p role="status" className="rounded border border-green-300 p-2 text-sm">{notice}</p> : null}
      {error ? <p role="alert" className="rounded border border-red-300 p-2 text-sm text-red-700">{error}</p> : null}
    </Card>
    <div className="flex flex-wrap items-center gap-2">
      <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search name, email, course, unit or agent" aria-label="Search students"
        className="min-h-[44px] flex-1 basis-60 rounded-lg border border-background-300 bg-background-50 px-3 text-base" data-testid="axcelerate-students-search" />
      {filters.map(([id, label]) => <Button key={id} size="sm" variant={filter === id ? 'primary' : 'outline'} onClick={() => setFilter(id)}>{label}</Button>)}
    </div>
    <Card className="overflow-x-auto p-0">
      {!shown.length ? <p className="p-4 text-sm text-foreground-600">{rows.length ? 'No students match.' : 'No students yet. Get latest list from aXcelerate, then Import all.'}</p>
        : <table className="w-full min-w-[960px] text-left text-sm" data-testid="axcelerate-students-table">
          <thead className="bg-background-100 text-xs text-foreground-600"><tr>{COLUMNS.map(([key, label]) =>
            <th key={key} className="p-0" aria-sort={sort.key === key ? (sort.dir === 1 ? 'ascending' : 'descending') : 'none'}>
              <button type="button" onClick={() => sortBy(key)} className="w-full whitespace-nowrap px-3 py-3 text-left font-semibold hover:text-primary-700">
                {label}{sort.key === key ? (sort.dir === 1 ? ' ▲' : ' ▼') : ''}</button></th>)}</tr></thead>
          <tbody>{shown.map((r) => <tr key={r.contactId} tabIndex={0} onClick={() => setOpenId(r.contactId)}
            onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setOpenId(r.contactId); } }}
            className="cursor-pointer border-t border-background-200 hover:bg-background-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary-500" data-testid="axcelerate-student-row">
            <td className="px-3 py-3"><span className="font-medium text-foreground-900">{r.name}</span><span className="block text-xs text-foreground-500">{r.email || `aXcelerate contact ${r.contactId}`}</span></td>
            <td className="px-3 py-3" data-testid="axcelerate-sync-state">{(() => { const x = sync[r.contactId]; return x ? <><Badge tone={SYNC_TONE[x.state]}>{SYNC_LABEL[x.state]}</Badge>
              {x.note && ['failed', 'held', 'review'].includes(x.state) ? <span className="mt-1 block max-w-[220px] text-xs text-red-700">{x.note}</span> : null}</> : null; })()}</td>
            {/* // rule-policy: technical axcelerate-students-sync 2026-12-19 owner (AXCELERATE-STUDENTS-SYNC): display of aXcelerate's course, status and sync messages; no configurable value. */}
            <td className="px-3 py-3"><div className="flex flex-wrap gap-1">{r.programs.length ? r.programs.map((p) => <Badge key={p.enrolId} tone={programTone(p.status)}>{p.code} · {p.status}</Badge>)
              : r.rosterCourse ? <span className="text-foreground-600">{r.rosterCourse}{r.rosterStatus ? ` · ${r.rosterStatus}` : ''}</span> : '—'}</div></td>
            <td className="whitespace-nowrap px-3 py-3 tabular-nums">{r.units.length ? `${r.done} / ${r.units.length}` : '—'}</td>
            <td className="whitespace-nowrap px-3 py-3 tabular-nums">{r.invoices.length ? money(r.invoiced) : '—'}</td>
            <td className="whitespace-nowrap px-3 py-3 tabular-nums">{r.owing > 0 ? <span className="font-medium text-red-700">{money(r.owing)}</span> : r.invoices.length ? money(0) : '—'}</td>
            <td className="px-3 py-3">{r.gaps.length ? <span className="text-red-700">{r.gaps.join(', ')}</span> : <span className="text-foreground-500">None</span>}</td>
            <td className="px-3 py-3 tabular-nums">{r.problems.length ? <span className="font-medium text-red-700">{r.problems.length}</span> : <span className="text-foreground-500">0</span>}</td>
            <td className="px-3 py-3">{r.agent || '—'}</td>
          </tr>)}</tbody>
        </table>}
    </Card>
    <p className="text-xs text-foreground-500">Imported students show what aXcelerate sent on their last import; students not imported yet show their name and course from aXcelerate's list. Nothing here changes aXcelerate.</p>
    {open && <StudentDrawer row={open} sync={sync[open.contactId]} busy={busy} onImport={() => void runIds([open.contactId], `Import ${open.name}`)} onClose={() => setOpenId(null)} onRefreshed={load} />}
    <Modal open={confirmDelete} title="Delete all imported students" onClose={() => setConfirmDelete(false)} footer={<>
      <Button variant="outline" onClick={() => setConfirmDelete(false)}>Cancel</Button>
      <Button variant="danger" icon="ri-delete-bin-line" disabled={typed !== 'DELETE'} onClick={() => void deleteAll()} data-testid="axcelerate-delete-all-confirm">Delete {imported.filter((r) => r.studentId).length} students</Button>
    </>}>
      <div className="space-y-3 text-sm">
        <p>For testing. This deletes all {imported.filter((r) => r.studentId).length} {brandText("students imported from aXcelerate from Skyline, each with everything linked to them: applications, Qualifications, unit results, documents, invoices and payments, batch places and history. It cannot be undone.")}</p>
        <p>They come off the Skipped list, so Import all brings them back fresh from aXcelerate. Nothing is deleted in aXcelerate.</p>
        <label className="block">Type DELETE to confirm
          <input value={typed} onChange={(e) => setTyped(e.target.value)} className="mt-1 block min-h-[44px] w-full rounded-lg border border-background-300 bg-background-50 px-3 text-base" data-testid="axcelerate-delete-all-typed" /></label>
      </div>
    </Modal>
  </div>;
}

function Section({ title, count, children }: { title: string; count?: number; children: React.ReactNode }) {
  return <section className="rounded-xl border border-background-200 bg-background-50">
    <h3 className="border-b border-background-200 px-4 py-3 font-heading text-sm font-semibold text-foreground-900">{title}{count !== undefined ? <span className="ml-2 font-normal text-foreground-500">{count}</span> : null}</h3>
    <div className="p-4">{children}</div>
  </section>;
}

function Fields({ items }: { items: [string, string][] }) {
  return <dl className="grid gap-x-6 gap-y-3 sm:grid-cols-2 lg:grid-cols-3">{items.map(([k, v]) => <div key={k}>
    <dt className="text-xs text-foreground-500">{k}</dt>
    <dd className="break-words text-sm text-foreground-900">{v || <span className="text-red-700">Missing</span>}</dd></div>)}</dl>;
}

function StudentDrawer({ row: r, sync, busy, onImport, onClose, onRefreshed }: { row: Row; sync?: Sync; busy: boolean; onImport: () => void; onClose: () => void; onRefreshed: () => void }) {
  const byEnrol = new Map<string, Unit[]>();
  for (const u of r.units) byEnrol.set(u.enrolId, [...(byEnrol.get(u.enrolId) ?? []), u]);
  const courseOf = (enrolId: string, us: Unit[]) => { const p = r.programs.find((x) => x.enrolId === enrolId); return p ? `${p.code} · ${p.name}` : us[0]?.course || 'Other units'; };
  return <Drawer title={r.name} onClose={onClose} testId="axcelerate-student-drawer" actions={<div className="flex flex-wrap gap-2">
    {r.studentId ? <Link to={`/admin/students/${r.studentId}`}><Button size="sm" variant="outline" icon="ri-user-line">Open student</Button></Link> : null}
    {r.studentId ? <AxcelerateRefreshStudent studentId={r.studentId} onDone={onRefreshed} /> : null}
    {!r.imported ? <Button size="sm" icon="ri-download-2-line" disabled={busy || sync?.state === 'skipped'} onClick={onImport}>Import this student</Button> : null}
  </div>}>
    {!r.imported ? <div className="space-y-3 text-sm">
      {/* // rule-policy: technical axcelerate-students-sync 2026-12-19 owner (AXCELERATE-STUDENTS-SYNC): display of aXcelerate's course and status; no configurable value. */}
      <p>Not imported yet. aXcelerate's list shows {r.rosterCourse ? <strong>{r.rosterCourse}</strong> : 'no course'}{r.rosterStatus ? ` (${r.rosterStatus})` : ''}, aXcelerate contact {r.contactId}.</p>
      {sync && sync.state !== 'new' ? <p><Badge tone={SYNC_TONE[sync.state]}>{SYNC_LABEL[sync.state]}</Badge>{sync.note ? <span className="ml-2 text-red-700">{sync.note}</span> : null}</p> : null}
      {sync?.state === 'skipped' ? <p className="text-foreground-600">{brandText("This student was deleted in Skyline; restore them on the Skipped tab to import them again.")}</p> : null}
    </div> : <div className="space-y-4">
      <p className="text-xs text-foreground-500">aXcelerate contact {r.contactId}{r.lastImported ? ` · last imported ${new Date(r.lastImported).toLocaleString('en-AU', { dateStyle: 'medium', timeStyle: 'short', timeZone: rtoZone() })}` : ''}</p>
      <Section title="Open import problems" count={r.problems.length}>
        {!r.problems.length ? <p className="text-sm text-foreground-600">No open import problems.</p> : <ul className="space-y-2">{r.problems.map((p) =>
          <li key={p.id} className="rounded-lg border-l-4 border-red-500 bg-red-50 px-3 py-2 text-sm">
            <span className="block font-medium">{ENTITY_LABEL[p.entity] ?? p.entity}{p.label ? ` · ${p.label}` : ''}</span>{p.message}
            <span className="block text-xs text-foreground-500">Last seen {day(p.at)}</span></li>)}</ul>}
      </Section>
      <Section title="Details">
        <Fields items={[['Email', r.email], ['Mobile', r.mobile], ['Date of birth', r.dob ? day(r.dob) : ''], ['Gender', r.gender],
          ['USI', r.usi ? `${r.usi}${r.usiVerified ? ' (verified)' : ' (not verified)'}` : ''], ['Citizenship', r.citizen], ['Country of birth', r.countryOfBirth],
          ['Main language', r.language], ['Address', r.address], ['Agent', r.agent]]} />
      </Section>
      <Section title="AVETMISS details">
        <Fields items={[['Highest school level', r.schoolLevel], ['Year completed', r.schoolYear], ['Disability', r.disability], ['Prior education', r.priorEdStatus],
          ['Prior qualifications', r.priorEd || (r.priorEdStatus === 'No' ? 'None' : '')], ['Labour force status', r.labour], ['Indigenous status', r.indigenous]]} />
      </Section>
      <Section title="Qualifications" count={r.programs.length}>
        {!r.programs.length ? <p className="text-sm text-foreground-600">No qualifications in aXcelerate.</p> : <div className="overflow-x-auto"><table className="w-full min-w-[560px] text-left text-sm">
          <thead className="text-xs text-foreground-500"><tr><th className="py-2 pr-3">Course</th><th className="pr-3">Class</th><th className="pr-3">Status</th><th className="pr-3">Start</th><th>Finish</th></tr></thead>
          <tbody>{r.programs.map((p) => <tr key={p.enrolId} className="border-t border-background-200"><td className="py-2 pr-3 font-medium">{p.code}</td><td className="pr-3">{p.name}</td>
            <td className="pr-3"><Badge tone={programTone(p.status)}>{p.status}</Badge></td><td className="whitespace-nowrap pr-3">{p.start ? day(p.start) : ''}</td><td className="whitespace-nowrap">{p.finish ? day(p.finish) : ''}</td></tr>)}</tbody>
        </table></div>}
      </Section>
      <Section title="Units" count={r.units.length}>
        {!r.units.length ? <p className="text-sm text-foreground-600">No units in aXcelerate.</p> : [...byEnrol.entries()].map(([enrolId, us]) => <div key={enrolId} className="mb-4 last:mb-0">
          <p className="mb-1 text-sm font-medium">{courseOf(enrolId, us)} <span className="font-normal text-foreground-500">{us.filter((u) => DONE.includes(u.outcome)).length} of {us.length} done</span></p>
          <div className="overflow-x-auto"><table className="w-full min-w-[560px] text-left text-sm">
            <thead className="text-xs text-foreground-500"><tr><th className="py-2 pr-3">Unit</th><th className="pr-3">Name</th><th className="pr-3">Outcome</th><th className="pr-3">Start</th><th>End</th></tr></thead>
            <tbody>{us.map((u, i) => <tr key={`${u.code}-${i}`} className="border-t border-background-200"><td className="py-2 pr-3 font-medium">{u.code}</td><td className="pr-3">{u.name}</td>
              <td className="pr-3"><Badge tone={DONE.includes(u.outcome) ? 'success' : ['30', '40'].includes(u.outcome) ? 'muted' : 'warn'}>{OUTCOME[u.outcome] ?? UNIT_STATUS[u.status] ?? (u.outcome || u.status)}</Badge></td>
              <td className="whitespace-nowrap pr-3">{u.start ? day(u.start) : ''}</td><td className="whitespace-nowrap">{u.end ? day(u.end) : ''}</td></tr>)}</tbody>
          </table></div></div>)}
      </Section>
      <Section title="Invoices" count={r.invoices.length}>
        {!r.invoices.length ? <p className="text-sm text-foreground-600">No invoices in aXcelerate.</p> : <>
          <p className="mb-2 text-sm">Invoiced <strong>{money(r.invoiced)}</strong> · Owing <strong className={r.owing > 0 ? 'text-red-700' : ''}>{money(r.owing)}</strong></p>
          <div className="overflow-x-auto"><table className="w-full min-w-[560px] text-left text-sm">
            <thead className="text-xs text-foreground-500"><tr><th className="py-2 pr-3">Invoice</th><th className="pr-3">Date</th><th className="pr-3">Due</th><th className="pr-3">Amount</th><th className="pr-3">Balance</th><th>Status</th></tr></thead>
            <tbody>{r.invoices.map((i) => <tr key={i.nr} className="border-t border-background-200"><td className="py-2 pr-3 font-medium">{i.nr}</td>
              <td className="whitespace-nowrap pr-3">{i.date ? day(i.date) : ''}</td><td className="whitespace-nowrap pr-3">{i.due ? day(i.due) : ''}</td>
              <td className="pr-3 tabular-nums">{money(i.gross)}</td><td className="pr-3 tabular-nums">{money(i.balance)}</td>
              <td><Badge tone={i.state === 'Paid' ? 'success' : i.state === 'Unpaid' ? 'warn' : 'muted'}>{i.state}</Badge></td></tr>)}</tbody>
          </table></div></>}
      </Section>
    </div>}
  </Drawer>;
}
