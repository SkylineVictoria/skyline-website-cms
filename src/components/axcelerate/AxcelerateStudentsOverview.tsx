import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Badge, Button, Card } from '@/pages/admin/components/ui';
import Drawer from '@/components/ui/Drawer';
import LoadingState from '@/components/ui/LoadingState';
import AxcelerateRefreshStudent from '@/components/axcelerate/AxcelerateRefreshStudent';
import { ENTITY_LABEL } from '@/lib/axcelerateImport';
import { useDataChanged } from '@/lib/liveData';
import { supabase } from '@/pages/admin/lib/supabase';

/**
 * Import centre › Students (AXCELERATE-STUDENTS-TABLE, owner 2026-12-19: "create list which shows student name with all things and it's
 * clickable", "give table view"). One row per student the import has brought from aXcelerate: their Qualifications, units done, invoiced and
 * owing, AVETMISS gaps and open import problems; a row opens the student's whole aXcelerate picture in a drawer. Read only: it shows what
 * aXcelerate sent on the last import (axcelerate_links.raw) and sends nothing anywhere. Holders of the aXcelerate import permission only (RLS).
 */

type Json = Record<string, unknown>;
type Program = { code: string; name: string; status: string; start: string; finish: string; enrolId: string };
type Unit = { code: string; name: string; status: string; outcome: string; start: string; end: string; enrolId: string; course: string };
type Invoice = { contact: string; nr: string; date: string; due: string; gross: number; balance: number; state: 'Paid' | 'Unpaid' | 'Void' | 'Cancelled' };
type Problem = { id: string; entity: string; label: string; message: string; at: string; contact: string | null; axId: string | null };
type Row = {
  contactId: string; studentId: string | null; lastImported: string; name: string; email: string; mobile: string; dob: string; gender: string;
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
      contactId, studentId: s(r.target_id) || null, lastImported: s(r.last_imported_at), name: `${s(r.given)} ${s(r.surname)}`.trim() || `Contact ${contactId}`,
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

const COLUMNS = [
  ['name', 'Student'], ['programs', 'Qualifications'], ['units', 'Units done'], ['invoiced', 'Invoiced'], ['owing', 'Owing'],
  ['gaps', 'AVETMISS gaps'], ['problems', 'Problems'], ['agent', 'Agent'],
] as const;
type SortKey = (typeof COLUMNS)[number][0];
const sortValue = (r: Row, k: SortKey): string | number => ({
  name: r.name.toLowerCase(), programs: r.programs.map((p) => p.code).join(','), units: r.units.length ? r.done / r.units.length : -1,
  invoiced: r.invoiced, owing: r.owing, gaps: r.gaps.length, problems: r.problems.length, agent: r.agent.toLowerCase(),
}[k]);

export default function AxcelerateStudentsOverview() {
  const [rows, setRows] = useState<Row[] | null>(null);
  const [error, setError] = useState('');
  const [q, setQ] = useState('');
  const [filter, setFilter] = useState<'all' | 'problems' | 'active' | 'gaps'>('all');
  const [sort, setSort] = useState<{ key: SortKey; dir: 1 | -1 }>({ key: 'name', dir: 1 });
  const [openId, setOpenId] = useState<string | null>(null);
  const load = useCallback(async () => {
    try { setRows(await loadRows()); setError(''); } catch (e) { setError(e instanceof Error ? e.message : 'Could not load the students.'); }
  }, []);
  useEffect(() => { void load(); }, [load]);
  useDataChanged(load);

  const shown = useMemo(() => {
    const term = q.trim().toLowerCase();
    return (rows ?? []).filter((r) => {
      if (filter === 'problems' && !r.problems.length) return false;
      if (filter === 'active' && !r.programs.some((p) => p.status === 'In Progress')) return false;
      if (filter === 'gaps' && !r.gaps.length) return false;
      if (!term) return true;
      return [r.name, r.email, r.agent, r.contactId, ...r.programs.flatMap((p) => [p.code, p.name]), ...r.units.map((u) => u.code)].join(' ').toLowerCase().includes(term);
    }).sort((a, b) => { const x = sortValue(a, sort.key), y = sortValue(b, sort.key); return (x > y ? 1 : x < y ? -1 : 0) * sort.dir; });
  }, [rows, q, filter, sort]);
  const open = rows?.find((r) => r.contactId === openId) ?? null;

  if (error) return <p role="alert" className="rounded border border-red-300 p-3 text-sm text-red-700">{error}</p>;
  if (!rows) return <LoadingState variant="panel" rows={8} label="Loading students from aXcelerate" />;

  const totals = { students: rows.length, problems: rows.filter((r) => r.problems.length).length, gaps: rows.filter((r) => r.gaps.length).length,
    owing: rows.reduce((t, r) => t + r.owing, 0) };
  const sortBy = (key: SortKey) => setSort((cur) => (cur.key === key ? { key, dir: cur.dir === 1 ? -1 : 1 } : { key, dir: ['name', 'agent', 'programs'].includes(key) ? 1 : -1 }));
  const filters: [typeof filter, string][] = [['all', 'All'], ['problems', 'With problems'], ['gaps', 'AVETMISS gaps'], ['active', 'In Progress']];

  return <div className="space-y-4" data-testid="axcelerate-students-overview">
    <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
      {[[totals.students, 'Students imported'], [totals.problems, 'With open problems'], [totals.gaps, 'With AVETMISS gaps'], [money(totals.owing), 'Owing in aXcelerate']].map(([n, l]) =>
        <Card key={String(l)} className="p-4"><p className="font-heading text-2xl font-semibold text-foreground-900">{n}</p><p className="text-xs text-foreground-600">{l}</p></Card>)}
    </div>
    <div className="flex flex-wrap items-center gap-2">
      <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search name, email, course, unit or agent" aria-label="Search students"
        className="min-h-[44px] flex-1 basis-60 rounded-lg border border-background-300 bg-background-50 px-3 text-base" data-testid="axcelerate-students-search" />
      {filters.map(([id, label]) => <Button key={id} size="sm" variant={filter === id ? 'primary' : 'outline'} onClick={() => setFilter(id)}>{label}</Button>)}
    </div>
    <Card className="overflow-x-auto p-0">
      {!shown.length ? <p className="p-4 text-sm text-foreground-600">{rows.length ? 'No students match.' : 'No students imported from aXcelerate yet. Import them on the Import step by step tab.'}</p>
        : <table className="w-full min-w-[960px] text-left text-sm" data-testid="axcelerate-students-table">
          <thead className="bg-background-100 text-xs text-foreground-600"><tr>{COLUMNS.map(([key, label]) =>
            <th key={key} className="p-0" aria-sort={sort.key === key ? (sort.dir === 1 ? 'ascending' : 'descending') : 'none'}>
              <button type="button" onClick={() => sortBy(key)} className="w-full whitespace-nowrap px-3 py-3 text-left font-semibold hover:text-primary-700">
                {label}{sort.key === key ? (sort.dir === 1 ? ' ▲' : ' ▼') : ''}</button></th>)}</tr></thead>
          <tbody>{shown.map((r) => <tr key={r.contactId} tabIndex={0} onClick={() => setOpenId(r.contactId)}
            onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setOpenId(r.contactId); } }}
            className="cursor-pointer border-t border-background-200 hover:bg-background-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary-500" data-testid="axcelerate-student-row">
            <td className="px-3 py-3"><span className="font-medium text-foreground-900">{r.name}</span><span className="block text-xs text-foreground-500">{r.email}</span></td>
            <td className="px-3 py-3"><div className="flex flex-wrap gap-1">{r.programs.length ? r.programs.map((p) => <Badge key={p.enrolId} tone={programTone(p.status)}>{p.code} · {p.status}</Badge>) : '—'}</div></td>
            <td className="whitespace-nowrap px-3 py-3 tabular-nums">{r.units.length ? `${r.done} / ${r.units.length}` : '—'}</td>
            <td className="whitespace-nowrap px-3 py-3 tabular-nums">{r.invoices.length ? money(r.invoiced) : '—'}</td>
            <td className="whitespace-nowrap px-3 py-3 tabular-nums">{r.owing > 0 ? <span className="font-medium text-red-700">{money(r.owing)}</span> : r.invoices.length ? money(0) : '—'}</td>
            <td className="px-3 py-3">{r.gaps.length ? <span className="text-red-700">{r.gaps.join(', ')}</span> : <span className="text-foreground-500">None</span>}</td>
            <td className="px-3 py-3 tabular-nums">{r.problems.length ? <span className="font-medium text-red-700">{r.problems.length}</span> : <span className="text-foreground-500">0</span>}</td>
            <td className="px-3 py-3">{r.agent || '—'}</td>
          </tr>)}</tbody>
        </table>}
    </Card>
    <p className="text-xs text-foreground-500">Shows what aXcelerate sent on each student's last import. Students not imported yet are not listed. Nothing here changes aXcelerate.</p>
    {open && <StudentDrawer row={open} onClose={() => setOpenId(null)} onRefreshed={load} />}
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

function StudentDrawer({ row: r, onClose, onRefreshed }: { row: Row; onClose: () => void; onRefreshed: () => void }) {
  const byEnrol = new Map<string, Unit[]>();
  for (const u of r.units) byEnrol.set(u.enrolId, [...(byEnrol.get(u.enrolId) ?? []), u]);
  const courseOf = (enrolId: string, us: Unit[]) => { const p = r.programs.find((x) => x.enrolId === enrolId); return p ? `${p.code} · ${p.name}` : us[0]?.course || 'Other units'; };
  return <Drawer title={r.name} onClose={onClose} testId="axcelerate-student-drawer" actions={<div className="flex flex-wrap gap-2">
    {r.studentId ? <Link to={`/admin/students/${r.studentId}`}><Button size="sm" variant="outline" icon="ri-user-line">Open student</Button></Link> : null}
    {r.studentId ? <AxcelerateRefreshStudent studentId={r.studentId} onDone={onRefreshed} /> : null}
  </div>}>
    <div className="space-y-4">
      <p className="text-xs text-foreground-500">aXcelerate contact {r.contactId}{r.lastImported ? ` · last imported ${new Date(r.lastImported).toLocaleString('en-AU', { dateStyle: 'medium', timeStyle: 'short' })}` : ''}</p>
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
    </div>
  </Drawer>;
}
