import { brandText, rtoZone } from "@/lib/brandText";
import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import Drawer from '@/components/ui/Drawer';
import { STUDENT_OUTCOME, type ImportRun, type StudentResult } from '@/lib/axcelerateImport';

/**
 * AXCELERATE-IMPORT-FLOW (owner 2026-12-10: "show me ui so nothing is missed while importing"): what one student import brought in,
 * per kind of record (in aXcelerate / in Skyline / waiting), and every item that waits for an admin with the step that fixes it.
 * Read only: it is built from the run's own results.
 */
// rule-policy: technical axcelerate-import-flow 2026-12-10 owner (AXCELERATE-IMPORT-FLOW): import report built from the run's results; wording and counts only, no configurable value.
const IN = new Set(['created', 'updated', 'unchanged', 'linked', 'matched', 'kept', 'moved']);
type Line = { icon: string; label: string; ax: number; sk: number };
type Wait = { kind: string; text: string; step?: string; button?: string; path?: string };

function reportOf(run: ImportRun) {
  const res = run.cursor?.check ? [] : ((run.cursor?.results ?? []) as StudentResult[]);
  const lines: Line[] = [];
  const waits: Wait[] = [];
  const add = (icon: string, label: string, ax: number, sk: number) => { if (ax > 0) lines.push({ icon, label, ax, sk }); };
  const name = (r: StudentResult) => r.name || `aXcelerate ${r.contactId}`;

  add('ri-user-line', 'Students', res.length, res.filter((r) => IN.has(r.action)).length);
  for (const r of res) if (!IN.has(r.action)) {
    const p = r.check?.problems?.[0] ?? r.check?.qualifications?.flatMap((q) => q.problems)[0];
    waits.push({ kind: 'Student', text: `${name(r)}: ${p?.problem ?? r.message ?? STUDENT_OUTCOME[r.action] ?? 'not imported'}`,
      step: p ? (p.area === 'course' || p.area === 'units' ? 'courses' : p.area === 'batch' ? 'batches' : p.area === 'calendar' ? 'weekly' : undefined) : undefined,
      button: p?.action?.label, path: p?.action?.path ?? undefined });
  }
  const agents = res.filter((r) => r.agent);
  add('ri-user-shared-line', 'Agents and agencies', agents.length, agents.filter((r) => IN.has(r.agent!.action)).length);
  for (const r of agents) if (!IN.has(r.agent!.action) && r.agent!.message) waits.push({ kind: 'Consultant', text: `${name(r)}: ${r.agent!.message}` });

  const quals = res.flatMap((r) => (r.qualifications ?? []).map((q) => ({ r, q })));
  add('ri-file-list-3-line', 'Qualifications', quals.length, quals.filter(({ q }) => IN.has(q.action)).length);
  for (const { r, q } of quals) if (!IN.has(q.action)) waits.push({ kind: 'Qualification', text: `${name(r)} · ${q.name}: ${q.message ?? STUDENT_OUTCOME[q.action] ?? q.action}`, step: 'courses', button: 'Open courses' });

  const units = quals.flatMap(({ r, q }) => (q.units ?? []).map((u) => ({ r, u })));
  add('ri-award-line', 'Unit results', units.length, units.filter(({ u }) => IN.has(u.action)).length);
  const unitWaits = units.filter(({ u }) => !IN.has(u.action));
  const byStudent = new Map<string, number>();
  for (const { r } of unitWaits) byStudent.set(name(r), (byStudent.get(name(r)) ?? 0) + 1);
  for (const [n, c] of byStudent) waits.push({ kind: 'Unit results', text: `${c} result${c === 1 ? '' : 's'} of ${n} wait${c === 1 ? 's' : ''} (${unitWaits.find((x) => name(x.r) === n)?.u.message ?? 'see the Qualification'})`, step: 'courses', button: 'Open courses' });

  const att = quals.map(({ q }) => q.attendance).filter(Boolean) as NonNullable<NonNullable<StudentResult['qualifications']>[number]['attendance']>[];
  add('ri-calendar-check-line', 'Attendance days', att.reduce((a, x) => a + x.sessions, 0), att.reduce((a, x) => a + x.marked + x.kept, 0));

  const fees = res.map((r) => ({ r, f: r.fees })).filter((x) => x.f && x.f.invoices > 0);
  add('ri-money-dollar-circle-line', 'Invoices', fees.reduce((a, x) => a + x.f!.invoices, 0), fees.reduce((a, x) => a + (x.f!.action === 'error' ? 0 : x.f!.invoices), 0));
  for (const { r, f } of fees) if (f!.action === 'error' || f!.message) waits.push({ kind: 'Invoices', text: `${name(r)}: ${f!.message ?? 'invoices not imported'}` });

  return { lines, waits, students: res.filter((r) => IN.has(r.action)).length, errors: res.filter((r) => r.action === 'error').length };
}

function Big({ value, text, tone }: { value: number; text: string; tone: 'ok' | 'warn' | 'plain' }) {
  const c = tone === 'ok' ? 'bg-emerald-50 ring-emerald-100 text-emerald-700' : tone === 'warn' ? 'bg-amber-50 ring-amber-100 text-amber-700' : 'bg-white ring-background-200 text-foreground-800';
  return <div className={`rounded-2xl p-4 ring-1 ${c}`}><p className="text-2xl font-bold">{value.toLocaleString()}</p><p className="text-xs font-medium">{text}</p></div>;
}

export default function AxcelerateImportReport({ run, onClose, onStep }: { run: ImportRun; onClose: () => void; onStep?: (step: string) => void }) {
  const r = reportOf(run);
  const at = new Date(run.finished_at ?? run.started_at).toLocaleString('en-AU', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: rtoZone() });
  const title: ReactNode = <span className="flex items-center gap-2"><span className="grid h-8 w-8 place-items-center rounded-lg bg-primary-50 text-primary-700"><i className="ri-file-chart-line" aria-hidden="true" /></span>Import finished · {at}</span>;
  return <Drawer title={title} onClose={onClose} testId="axcelerate-report">
    <div className="grid gap-3 sm:grid-cols-3">
      <Big value={r.students} text={`student${r.students === 1 ? '' : 's'} imported`} tone="ok" />
      <Big value={r.waits.length} text="items wait for you (nothing lost)" tone={r.waits.length ? 'warn' : 'plain'} />
      <Big value={r.errors} text={`error${r.errors === 1 ? '' : 's'}`} tone="plain" />
    </div>
    {r.lines.length ? <div className="mt-4 overflow-x-auto rounded-2xl ring-1 ring-background-200">
      <table className="w-full bg-white text-sm" data-testid="axcelerate-report-lines">
        <thead className="bg-background-50 text-xs font-semibold text-foreground-600"><tr><th className="px-4 py-2 text-left">Record</th><th className="px-4 py-2 text-right">In aXcelerate</th><th className="px-4 py-2 text-right">{brandText("In Skyline")}</th><th className="px-4 py-2 text-right">Waiting</th><th className="hidden w-48 px-4 py-2 sm:table-cell" /></tr></thead>
        <tbody>{r.lines.map((l) => { const w = Math.max(0, l.ax - l.sk); return <tr key={l.label} className="border-t border-background-100">
          <td className="px-4 py-2.5"><i className={`${l.icon} mr-2 text-foreground-400`} aria-hidden="true" />{l.label}</td>
          <td className="px-4 text-right text-foreground-600">{l.ax.toLocaleString()}</td>
          <td className="px-4 text-right font-semibold text-emerald-700">{l.sk.toLocaleString()}</td>
          <td className={`px-4 text-right font-semibold ${w ? 'text-amber-700' : 'text-foreground-300'}`}>{w ? w.toLocaleString() : '–'}</td>
          <td className="hidden px-4 sm:table-cell"><div className="h-1.5 overflow-hidden rounded-full bg-background-100"><div className={`h-full ${w ? 'bg-amber-400' : 'bg-emerald-500'}`} style={{ width: `${Math.min(100, (l.sk / l.ax) * 100)}%` }} /></div></td>
        </tr>; })}</tbody>
      </table>
    </div> : <p className="mt-4 text-sm text-foreground-600">This run brought no records.</p>}
    {r.waits.length ? <div className="mt-4 rounded-2xl bg-amber-50/60 p-4 ring-1 ring-amber-200" data-testid="axcelerate-report-waiting">
      <p className="text-sm font-semibold text-amber-900">Waiting for you</p>
      <ul className="mt-2 space-y-2 text-sm">{r.waits.map((w) => <li key={`${w.kind}${w.text}`} className="flex flex-wrap items-center gap-3">
        <span className="w-28 text-xs font-bold uppercase text-amber-800">{w.kind}</span><span className="min-w-[14rem] flex-1 text-amber-900">{w.text}</span>
        {w.step && onStep ? <button type="button" onClick={() => onStep(w.step!)} className="rounded-lg bg-white px-3 py-1.5 text-xs font-semibold text-amber-900 ring-1 ring-amber-300 hover:bg-amber-100">{w.button ?? 'Fix'} <i className="ri-arrow-right-line" aria-hidden="true" /></button>
          : w.path ? <Link to={w.path} className="rounded-lg bg-white px-3 py-1.5 text-xs font-semibold text-amber-900 ring-1 ring-amber-300 hover:bg-amber-100">{w.button ?? 'Fix'} <i className="ri-arrow-right-line" aria-hidden="true" /></Link> : null}
      </li>)}</ul>
    </div> : <p className="mt-4 rounded-2xl bg-emerald-50 p-4 text-sm font-medium text-emerald-800 ring-1 ring-emerald-100"><i className="ri-check-double-line mr-1" aria-hidden="true" />{brandText("Nothing waits: everything this run read is in Skyline.")}</p>}
  </Drawer>;
}
