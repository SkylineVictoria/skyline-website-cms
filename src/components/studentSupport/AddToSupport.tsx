// STUDENT-SUPPORT-REGISTER (owner 2026-12-25): "Add to Student Support" beside any communication of a student, and the student's cases in the Communications folder of
// their profile. Both show only for the people of the register.
// rule-policy: technical student-support 2026-12-25 owner (STUDENT-SUPPORT-REGISTER): screen layout; the database decides who may see a case.
import { useCallback, useEffect, useState } from "react";
import { Button } from "@/pages/admin/components/ui";
import { LINK, Saved } from "@/components/hr/HrUi";
import { useDataChanged } from "@/lib/liveData";
import { areasText, caseOf, dayText, listCases, problem, type CaseRow } from "@/lib/studentSupport";
import CaseDrawer from "./CaseDrawer";
import NewCase, { type FromMessage } from "./NewCase";
import { StatusChip } from "./CaseParts";

/** Hidden from staff who cannot use the register; says the case when the message is in one. Beside every message of a conversation (plain) it asks only when it is pressed. */
export function AddToSupport({ studentId, from, plain = false }: { studentId: string; from: FromMessage; plain?: boolean }) {
  const [state, setState] = useState<Awaited<ReturnType<typeof caseOf>> | null>(null), [adding, setAdding] = useState(false), [open, setOpen] = useState(""), [saved, setSaved] = useState("");
  const load = useCallback(() => { if (!plain) void caseOf(from.source, from.id).then(setState).catch(() => setState(null)); }, [from.source, from.id, plain]);
  useEffect(load, [load]);
  useDataChanged(load);
  if (!plain && !state?.can) return null;
  const show = (s: NonNullable<typeof state>) => { if (!s.can) setSaved("Only Student Support and Admins can use the Student Support Register."); else if (s.case) setOpen(s.case.id); else setAdding(true); };
  const go = () => { if (state && !plain) show(state); else void caseOf(from.source, from.id).then((s) => { setState(s); show(s); }).catch((e: unknown) => setSaved(problem(e))); };
  const text = state?.case ? `Student Support ${state.case.caseNo}` : "Add to Student Support";
  return <>{plain ? <button type="button" onClick={go} className={`text-xs ${LINK}`} data-testid="add-to-support">{text}</button> : <Button size="sm" variant="outline" icon="ri-hand-heart-line" onClick={go} data-testid="add-to-support">{text}</Button>}
    {adding ? <NewCase studentId={studentId} from={from} onClose={() => setAdding(false)} onDone={(id, words) => { setAdding(false); setSaved(words); setOpen(id); load(); }} /> : null}
    {open ? <CaseDrawer id={open} onClose={() => setOpen("")} /> : null}<Saved text={saved} onDone={() => setSaved("")} testId="support-saved" /></>;
}

/** The support cases of one student, newest first. */
export function StudentCases({ studentId }: { studentId: string }) {
  const [rows, setRows] = useState<CaseRow[] | null>(null), [allowed, setAllowed] = useState(false), [open, setOpen] = useState(""), [raising, setRaising] = useState(false), [saved, setSaved] = useState("");
  const load = useCallback(() => { void listCases({ student: studentId }).then((r) => { setRows(r.cases); setAllowed(true); }).catch(() => setAllowed(false)); }, [studentId]);
  useEffect(load, [load]);
  useDataChanged(load);
  if (!allowed || !rows) return null; // not one of the people of the register
  return <section className="fade-in border-b border-background-200 pb-3" data-testid="student-cases"><div className="flex min-h-9 items-center justify-between gap-2"><h3 className="text-sm font-semibold text-foreground-950">Student Support</h3><Button size="sm" variant="outline" icon="ri-add-line" onClick={() => setRaising(true)} data-testid="student-case-raise">Raise a support need</Button></div>
    {rows.length ? <ul className="mt-1 divide-y divide-background-200">{rows.map((c) => <li key={c.id}><button type="button" onClick={() => setOpen(c.id)} className="flex w-full cursor-pointer items-start gap-3 rounded-md px-2 py-2 text-left transition-colors hover:bg-background-100" data-testid="student-case">
      <span className="min-w-0 flex-1"><span className="block text-sm font-semibold text-foreground-950">{c.caseNo} <span className="font-normal text-foreground-700">{areasText(c.areas)}</span></span><span className="block truncate text-xs text-foreground-600">{c.need}</span></span>
      <span className="shrink-0 text-right"><StatusChip status={c.status} /><span className="mt-0.5 block text-xs text-foreground-600">{c.status === "closed" ? `Closed ${dayText(c.closedOn)}` : `Raised ${dayText(c.raisedOn)}`}</span></span></button></li>)}</ul> : <p className="mt-1 text-xs text-foreground-600">No support case.</p>}
    {raising ? <NewCase studentId={studentId} onClose={() => setRaising(false)} onDone={(id, words) => { setRaising(false); setSaved(words); setOpen(id); load(); }} /> : null}{open ? <CaseDrawer id={open} onClose={() => setOpen("")} /> : null}<Saved text={saved} onDone={() => setSaved("")} testId="support-saved" /></section>;
}
