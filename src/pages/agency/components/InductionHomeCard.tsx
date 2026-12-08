// INDUCTION-ONLINE (owner 2026-12-08): on the student's portal home, "Complete your induction" for an application Awaiting induction;
// the emailed link (?induction=<application>) opens the dialog over this screen once the student is logged in. After the induction the
// steps of the form's page 1 that are not part of signing (Outlook / Teams login, LLN quiz) show here as information.
import { useCallback, useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import InductionDialog from "@/pages/agency/components/InductionDialog";
import { inductionMine, type InductionMine } from "@/lib/induction";

export default function InductionHomeCard({ onChanged }: { onChanged?: () => void }) {
  const [rows, setRows] = useState<InductionMine[]>([]);
  const [params, setParams] = useSearchParams();
  const open = params.get("induction");
  const load = useCallback(() => inductionMine().then(setRows, () => setRows([])), []);
  useEffect(() => { void load(); }, [load]);
  const setOpen = (id: string | null) => {
    const next = new URLSearchParams(params);
    if (id) next.set("induction", id); else next.delete("induction");
    setParams(next, { replace: true });
  };
  const todo = rows.filter((r) => r.todo);
  const done = rows.filter((r) => r.done && r.afterSteps?.length);
  return <>
    {todo.map((r) => <section key={r.applicationId} data-testid="induction-home-todo" className="mb-4 flex flex-wrap items-center gap-3 rounded-card border border-primary-200 bg-primary-50 p-4">
      <span aria-hidden="true" className="flex h-10 w-10 items-center justify-center rounded-full bg-primary-600 text-white"><i className="ri-user-follow-line text-lg" /></span>
      <div className="min-w-0 flex-1">
        <h2 className="font-heading text-base font-semibold text-foreground-950">Complete your induction</h2>
        <p className="text-sm text-foreground-700">{r.course ? `${r.course}: c` : "C"}heck your details, read the induction checklist and sign once. It takes about 10 minutes; your enrolment becomes active when you finish.</p>
      </div>
      <button type="button" onClick={() => setOpen(r.applicationId)} data-testid="induction-home-start"
        className="rounded-md bg-primary-600 px-4 py-2 text-sm font-semibold text-white hover:bg-primary-700">Start induction</button>
    </section>)}
    {done.map((r) => <section key={r.applicationId} data-testid="induction-home-next" className="mb-4 rounded-card border border-background-200 bg-background-50 p-4">
      <h2 className="font-heading text-base font-semibold text-foreground-950"><i className="ri-checkbox-circle-line text-green-700" aria-hidden="true" /> Induction complete: your next steps</h2>
      <ol className="mt-2 list-decimal space-y-1 pl-5 text-sm text-foreground-800">
        {r.afterSteps?.map((s) => <li key={s.title}><b>{s.title}</b>{s.text ? `: ${s.text}` : ""}{s.link ? <> <a className="text-primary-700 underline" href={s.link} target="_blank" rel="noopener noreferrer">Open</a></> : null}</li>)}
      </ol>
      <button type="button" className="mt-2 text-sm font-semibold text-primary-700 underline" onClick={() => setOpen(r.applicationId)}>View your signed induction</button>
    </section>)}
    {open ? <InductionDialog applicationId={open} onClose={() => setOpen(null)} onDone={() => { void load(); onChanged?.(); }} /> : null}
  </>;
}
