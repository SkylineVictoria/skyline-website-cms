// UNIVERSAL-FORMS (owner 2026-12-28): a form made in Document Studio for people to fill in. Publish: which workspaces get the version in use
// (the server gives people only a published version, and keeps each answer with the version it was given). Responses: the answers, counted.
// rule-policy: technical universal-forms 2026-12-28 owner (UNIVERSAL-FORMS): a form made in Document Studio for people to fill in (fixed rules UNIVERSAL-FORMS); display and steps the server enforces, no configurable value.
import { rtoZone } from "@/lib/brandText";
import { useCallback, useEffect, useState } from "react";
import { Button } from "@/pages/admin/components/ui";
import { supabase } from "@/pages/admin/lib/supabase";
import { useDataChanged } from "@/lib/liveData";
import { numberOf, versionInUse, type StudioItem, type StudioVersion } from "@/lib/studioApi";
import { answerText, type AddedField } from "../../../../supabase/functions/_shared/document-form";

export const AUDIENCES = [["student", "Students"], ["staff", "Staff"], ["agent", "Agents"]] as const;
const audienceName = (id: string) => AUDIENCES.find(([a]) => a === id)?.[1] ?? id;
/** Students, Staff, Agents: always in that order. */
const named = (list: readonly string[]) => AUDIENCES.filter(([a]) => list.includes(a)).map(([, label]) => label).join(", ");
// rule-policy: technical universal-forms 2026-12-28 owner (UNIVERSAL-FORMS): a form made in Document Studio for people to fill in (fixed rules UNIVERSAL-FORMS); no configurable value.
const when = (iso: string | null | undefined) => (iso ? new Date(iso).toLocaleString("en-AU", { day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit", timeZone: rtoZone() }) : "");
interface Live { version: string; number: string; audiences: string[]; open: boolean; published_at: string; closed_at: string | null; allow_changes: boolean; anonymous: boolean; reminded_at: string | null; repeatable: boolean; opens_at: string | null; closes_at: string | null; sends: string | null }
interface Question { key: string; label: string; type: string; answered: number; counts: Record<string, number> | null }
interface Row { id: string; person: string; audience: string; submitted_at: string; number: string; answers: Record<string, string>; files: Record<string, string>; changes: number; updated_at: string | null; reference: string | null; action: string | null; state: { status: string; label: string; outcome: string | null } }
interface Responses { live: Live | null; total: number; by_audience: Record<string, number>; waiting: Record<string, number>; questions: Question[]; rows: Row[] }
const sum = (o: Record<string, number> | undefined) => Object.values(o ?? {}).reduce((a, b) => a + b, 0);
const call = async <T,>(action: string, args: Record<string, unknown>): Promise<T> => {
  const { data, error } = await supabase.rpc("studio_forms", { p_action: action, p_args: args });
  if (error) throw new Error(error.message);
  return data as T;
};
function useResponses(item: string) {
  const [data, setData] = useState<Responses | null>(null);
  const [error, setError] = useState("");
  const load = useCallback(() => call<Responses>("responses", { item }).then((r) => { setData(r); setError(""); }, (e: Error) => setError(e.message)), [item]);
  useEffect(() => { void load(); }, [load]);
  useDataChanged(load);
  return { data, error, load };
}

/** Which workspaces get the form, at which version; closing it stops new answers and keeps the ones given. */
export function FillInPublish({ item, versions }: { item: StudioItem; versions: StudioVersion[] }) {
  const { data, error: loadError, load } = useResponses(item.id);
  const [picked, setPicked] = useState<string[] | null>(null);
  const [choice, setChoice] = useState<{ allow_changes?: boolean; anonymous?: boolean; repeatable?: boolean; opens_at?: string; closes_at?: string }>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const current = versionInUse(versions, item.id);
  const live = data?.live ?? null;
  // STUDIO-SIMPLE (owner 2026-12-29: "we already know who is it for"): a form of a department is for that department's people, not asked again
  // rule-policy: technical universal-forms 2026-12-29 owner (UNIVERSAL-FORMS): who fills a form in follows its department; the server checks it; display only.
  // FORM-DESTINATIONS (owner 2026-12-29): who fills a form in is picked here, never taken from its department (an Admissions form may be for staff)
  // rule-policy: technical form-destinations 2026-12-29 owner (FORM-DESTINATIONS): the workspaces are picked by an admin; the department does not decide them; display only.
  const audiences = picked ?? (live?.audiences?.length ? live.audiences : []);
  // rule-policy: technical universal-forms 2026-12-29 owner (UNIVERSAL-FORMS): a form made in Document Studio for people to fill in (fixed rules UNIVERSAL-FORMS); no configurable value.
  const allowChanges = choice.allow_changes ?? live?.allow_changes ?? false, anonymous = choice.anonymous ?? live?.anonymous ?? false, repeatable = choice.repeatable ?? live?.repeatable ?? false;
  // the opening and closing times, as the date-and-time boxes hold them (local time)
  const local = (iso: string | null | undefined) => { if (!iso) return ""; const d = new Date(iso); return new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16); };
  const opensAt = choice.opens_at ?? local(live?.opens_at), closesAt = choice.closes_at ?? local(live?.closes_at);
  const iso = (v: string) => (v ? new Date(v).toISOString() : null);
  // a form that sends a request: for students, named, kept as sent (the server refuses anything else)
  const sends = (current?.content as { action?: string } | undefined)?.action ?? "";
  const asksProof = ((current?.content as { form?: { added?: AddedField[] } } | undefined)?.form?.added ?? []).some((q) => q.type === "file" || q.type === "signature");
  const hasAnswers = (data?.total ?? 0) > 0, waitingNow = sum(data?.waiting);
  // rule-policy: technical universal-forms 2026-12-29 owner (UNIVERSAL-FORMS): a form made in Document Studio for people to fill in (fixed rules UNIVERSAL-FORMS); no configurable value.
  const remindWhy = !live?.open ? "The form is not in a workspace" : !waitingNow ? "Everyone has answered" : live.reminded_at && Date.now() - Date.parse(live.reminded_at) < 86_400_000 ? `A reminder was sent ${when(live.reminded_at)}: one a day at most` : "";
  const same = Boolean(live?.open && current && live.version === current.id && [...live.audiences].sort().join() === [...audiences].sort().join() && live.allow_changes === allowChanges && live.anonymous === anonymous && live.repeatable === repeatable && (live.opens_at ?? null) === iso(opensAt) && (live.closes_at ?? null) === iso(closesAt));
  const why = !current ? "Publish the form first: people only get a published version" : !audiences.length ? "Pick who fills it in" : sends && audiences.join() !== "student" ? "This form sends a student request: tick Students only"
    : opensAt && closesAt && new Date(closesAt) <= new Date(opensAt) ? "The form closes after it opens" : same ? "It is already in these workspaces at this version" : "";
  const run = (work: () => Promise<string>) => { setBusy(true); setError(""); setNotice(""); void work().then((m) => { setNotice(m); setPicked(null); setChoice({}); return load(); }, (e: Error) => setError(e.message)).finally(() => setBusy(false)); };
  return <div className="space-y-3 text-sm" data-testid="fill-in-publish">
    {error || loadError ? <p role="alert" className="rounded-md border border-amber-300 bg-amber-50 p-2 text-amber-900">{error || loadError}</p> : null}
    {/* // rule-policy: technical universal-forms 2026-12-28 owner (UNIVERSAL-FORMS): a form made in Document Studio for people to fill in (fixed rules UNIVERSAL-FORMS); no configurable value. */}
    {notice ? <p role="status" className="rounded-md border border-green-200 bg-green-50 p-2 text-green-800">{notice}</p> : null}
    <p data-testid="fill-in-state">{!data ? "Loading…" : !current ? "Not published yet: finish it in the Form Builder and press Save and publish, then publish it here." : !live ? "Not in any workspace yet." : live.open ? <>In the workspace of <strong>{named(live.audiences)}</strong> at version <strong className="font-mono">{live.number}</strong> since {when(live.published_at)}.
      {current && live.version !== current.id ? <span className="ml-1 text-sky-900">Version {numberOf(current)} is published in Studio but not there yet.</span> : null}</> : <>Closed on {when(live.closed_at)}: no more answers are taken. The answers given are kept.</>}</p>
    {<fieldset className="flex flex-wrap gap-4"><legend className="mb-1 font-medium text-foreground-800">Which workspaces it goes to (who fills it in)</legend>
      {AUDIENCES.map(([id, label]) => <label key={id} className="flex items-center gap-2"><input type="checkbox" checked={audiences.includes(id)} disabled={busy}
        onChange={(e) => setPicked(e.target.checked ? [...audiences, id] : audiences.filter((a) => a !== id))} data-testid={`fill-in-audience-${id}`} />{label}</label>)}</fieldset>}
    {/* // rule-policy: technical universal-forms 2026-12-29 owner (UNIVERSAL-FORMS): a form made in Document Studio for people to fill in (fixed rules UNIVERSAL-FORMS); display and steps the server enforces, no configurable value. */}
    <details className="rounded-md border border-background-200 px-3 py-2"><summary className="cursor-pointer font-medium text-foreground-800">More options</summary><fieldset className="mt-2 space-y-1.5">
      <label className="flex items-start gap-2"><input type="checkbox" className="mt-0.5" checked={allowChanges} disabled={busy || anonymous || repeatable || Boolean(sends)} title={anonymous ? "An anonymous answer cannot be found again, so it cannot be changed" : undefined}
        // rule-policy: technical universal-forms 2026-12-29 owner (UNIVERSAL-FORMS): a form made in Document Studio for people to fill in (fixed rules UNIVERSAL-FORMS); no configurable value.
        onChange={(e) => setChoice((c) => ({ ...c, allow_changes: e.target.checked }))} data-testid="fill-in-allow-changes" /><span>People can change their answer while the form is open <span className="text-foreground-500">(the earlier answer is kept on file)</span></span></label>
      {/* // rule-policy: technical universal-forms 2026-12-29 owner (UNIVERSAL-FORMS): a form made in Document Studio for people to fill in (fixed rules UNIVERSAL-FORMS); no configurable value. */}
      <label className="flex items-start gap-2"><input type="checkbox" className="mt-0.5" checked={anonymous} disabled={busy || allowChanges || repeatable || Boolean(sends) || asksProof || (hasAnswers && Boolean(live))}
        // rule-policy: technical universal-forms 2026-12-29 owner (UNIVERSAL-FORMS): a form made in Document Studio for people to fill in (fixed rules UNIVERSAL-FORMS); no configurable value.
        title={asksProof ? "This form asks for a file or a signature, which names the person" : hasAnswers && live ? "Answers are already in: this cannot change now" : allowChanges ? "An answer that can be changed cannot be anonymous" : undefined}
        onChange={(e) => setChoice((c) => ({ ...c, anonymous: e.target.checked }))} data-testid="fill-in-anonymous" /><span>Answers are anonymous <span className="text-foreground-500">(you see the answers, not who gave them; each person still answers once)</span></span></label>
      {/* // rule-policy: technical universal-forms 2026-12-29 owner (UNIVERSAL-FORMS): a form made in Document Studio for people to fill in (fixed rules UNIVERSAL-FORMS); no configurable value. */}
      <label className="flex items-start gap-2"><input type="checkbox" className="mt-0.5" checked={repeatable} disabled={busy || allowChanges || anonymous} title={allowChanges || anonymous ? "A form sent more than once keeps each answer as sent, with who sent it" : undefined}
        onChange={(e) => setChoice((c) => ({ ...c, repeatable: e.target.checked }))} data-testid="fill-in-repeatable" /><span>It can be sent more than once <span className="text-foreground-500">(a request people may need again; each one gets its own reference)</span></span></label>
      <div className="flex flex-wrap gap-4 pt-1"><label className="text-xs text-foreground-700">Opens (leave empty for now)<input type="datetime-local" className="mt-1 block rounded-md border border-background-300 px-2 py-1 text-sm" value={opensAt} disabled={busy} onChange={(e) => setChoice((c) => ({ ...c, opens_at: e.target.value }))} data-testid="fill-in-opens" /></label>
        <label className="text-xs text-foreground-700">Closes by itself (leave empty for never)<input type="datetime-local" className="mt-1 block rounded-md border border-background-300 px-2 py-1 text-sm" value={closesAt} disabled={busy} onChange={(e) => setChoice((c) => ({ ...c, closes_at: e.target.value }))} data-testid="fill-in-closes" /></label></div>
      {sends ? <p className="rounded-md border border-sky-200 bg-sky-50 p-2 text-xs text-sky-950" data-testid="fill-in-sends">This form sends a request into an existing workflow. It goes to students only, names who sent it, and its answer is kept as sent. Where each request stands is read from that workflow.</p> : null}</fieldset></details>
    <div className="flex flex-wrap gap-2">
      <Button size="sm" disabled={busy || Boolean(why)} title={why || "People in these workspaces can fill it in at once"} data-testid="fill-in-publish-button"
        // rule-policy: technical universal-forms 2026-12-29 owner (UNIVERSAL-FORMS): a form made in Document Studio for people to fill in (fixed rules UNIVERSAL-FORMS); no configurable value.
        onClick={() => run(async () => { await call("publish", { item: item.id, audiences, allow_changes: allowChanges, anonymous, repeatable, opens_at: iso(opensAt), closes_at: iso(closesAt) }); return `Version ${current ? numberOf(current) : ""} is now in the workspace of ${named(audiences)}.`; })}>
        {live?.open ? (current && live.version !== current.id ? `Publish ${numberOf(current)} to the workspaces` : "Save these choices") : `Publish ${current ? numberOf(current) : ""} to the workspaces`}</Button>
      {live?.open ? <Button size="sm" variant="outline" disabled={busy} title="Nobody can answer it any more; the answers given are kept" data-testid="fill-in-close"
        onClick={() => run(async () => { await call("close", { item: item.id }); return "The form is closed. Its answers are kept."; })}>Close the form</Button> : null}
      {/* // rule-policy: technical universal-forms 2026-12-29 owner (UNIVERSAL-FORMS): a form made in Document Studio for people to fill in (fixed rules UNIVERSAL-FORMS); no configurable value. */}
      {live?.open ? <Button size="sm" variant="outline" icon="ri-notification-3-line" disabled={busy || Boolean(remindWhy)} title={remindWhy || "A notice in the student and agent portals and a reminder line in every workspace. No email is sent."} data-testid="fill-in-remind"
        // rule-policy: technical universal-forms 2026-12-29 owner (UNIVERSAL-FORMS): a form made in Document Studio for people to fill in (fixed rules UNIVERSAL-FORMS); no configurable value.
        onClick={() => run(async () => { const r = await call<{ reminded: number }>("remind", { item: item.id }); return `${r.reminded} ${r.reminded === 1 ? "person who has" : "people who have"} not answered will see a reminder in their workspace. No email was sent.`; })}>Remind {waitingNow || ""} who have not answered</Button> : null}
    </div>
  </div>;
}

/** The answers: how many, from which workspace, each choice counted, and the answers themselves (the newest 500). */
export function FillInResponses({ item }: { item: StudioItem }) {
  const { data, error, load } = useResponses(item.id);
  const [printing, setPrinting] = useState("");
  const [printError, setPrintError] = useState("");
  const [processing, setProcessing] = useState("");
  // rule-policy: technical universal-forms 2026-12-29 owner (UNIVERSAL-FORMS): a form made in Document Studio for people to fill in (fixed rules UNIVERSAL-FORMS); display and steps the server enforces, no configurable value.
  /* Where an answer that sent no request stands; declining asks for the reason the person will read. A request's status is its workflow's. */
  const [note, setNote] = useState<{ id: string; status: string; outcome: string } | null>(null);
  const save = (id: string, status: string, outcome: string) => { setProcessing(id); setPrintError("");
    // rule-policy: technical universal-forms 2026-12-29 owner (UNIVERSAL-FORMS): a form made in Document Studio for people to fill in (fixed rules UNIVERSAL-FORMS); no configurable value.
    void call("process", { item: item.id, response: id, status, outcome }).then(() => { setNote(null); return load(); }, (e: Error) => setPrintError(e.message)).finally(() => setProcessing("")); };
  // declining or completing asks for a note in the row itself (no pop-up); the other two are saved at once
  // rule-policy: technical universal-forms 2026-12-29 owner (UNIVERSAL-FORMS): a form made in Document Studio for people to fill in (fixed rules UNIVERSAL-FORMS); no configurable value.
  const process = (r: Row, status: string) => { if (status === "declined" || status === "completed") setNote({ id: r.id, status, outcome: r.state.outcome ?? "" }); else save(r.id, status, r.state.outcome ?? ""); };
  if (error) return <p role="alert" className="rounded-md border border-amber-300 bg-amber-50 p-2 text-sm text-amber-900">{error}</p>;
  if (!data) return <p className="text-sm text-foreground-500">Loading…</p>;
  // rule-policy: technical universal-forms 2026-12-29 owner (UNIVERSAL-FORMS): a form made in Document Studio for people to fill in (fixed rules UNIVERSAL-FORMS); no configurable value.
  const cellText = (q: Question, r: Row) => (q.type === "signature" ? (r.answers[q.key] ? "Signed" : "") : answerText({ key: q.key, label: q.label, type: q.type, required: false, step: "", by: "student" } as AddedField, r.answers[q.key] ?? ""));
  // rule-policy: technical universal-forms 2026-12-29 owner (UNIVERSAL-FORMS): a form made in Document Studio for people to fill in (fixed rules UNIVERSAL-FORMS); display and steps the server enforces, no configurable value.
  /* The answers as a spreadsheet file (CSV, opens in Excel): what is on this screen, nothing more. A value that starts like a formula is written as text. */
  const exportCsv = () => {
    const safe = (v: string) => { const s = /^[=+\-@\t\r]/.test(v) ? `'${v}` : v; return `"${s.replace(/"/g, '""')}"`; };
    const lines = [["Reference", "Who", "Workspace", "Sent", "Changed", "Version", "Where it stands", "Outcome", ...data.questions.map((q) => q.label)], ...data.rows.map((r) => [r.reference ?? "", r.person || (data.live?.anonymous ? "Anonymous" : ""), audienceName(r.audience), when(r.submitted_at), r.changes ? when(r.updated_at) : "", r.number, r.state?.label ?? "", r.state?.outcome ?? "", ...data.questions.map((q) => cellText(q, r))])];
    const url = URL.createObjectURL(new Blob(["\ufeff" + lines.map((l) => l.map(safe).join(",")).join("\r\n")], { type: "text/csv;charset=utf-8" }));
    const a = document.createElement("a"); a.href = url; a.download = `${item.name} - answers.csv`; a.click(); setTimeout(() => URL.revokeObjectURL(url), 60_000);
  };
  const openFile = (path: string) => { setPrintError(""); void supabase.storage.from("form-uploads").createSignedUrl(path, 120).then(({ data: d, error: e }) => { if (e || !d?.signedUrl) setPrintError("The file could not be opened."); else window.open(d.signedUrl, "_blank", "noopener"); }); };
  const print = (r: Row) => { setPrinting(r.id); setPrintError("");
    // rule-policy: technical universal-forms 2026-12-28 owner (UNIVERSAL-FORMS): a form made in Document Studio for people to fill in (fixed rules UNIVERSAL-FORMS); no configurable value.
    const asked = data.questions.map((q) => ({ key: q.key, label: q.label, type: q.type, required: false, step: "questions", by: "student" }) as AddedField);
    void import("@/lib/staffFormPdf").then(async (m) => { const bytes = await m.staffFormPdf(m.answersHtml(item.name, asked.filter((q) => q.key in r.answers), r.answers, r.person, r.number), undefined, item.name);
      const url = URL.createObjectURL(new Blob([new Uint8Array(bytes)], { type: "application/pdf" })); const a = document.createElement("a"); a.href = url; a.download = `${item.name} - ${r.person || "answer"}.pdf`; a.click(); setTimeout(() => URL.revokeObjectURL(url), 60_000); })
      .catch((e: unknown) => setPrintError(e instanceof Error ? e.message : "The PDF could not be made.")).finally(() => setPrinting("")); };
  return <div className="space-y-4 text-sm" data-testid="fill-in-responses">
    <div className="grid gap-3 sm:grid-cols-4">
      <div className="rounded-md border border-background-200 p-3"><p className="text-xs text-foreground-600">Answers received</p><p className="font-heading text-2xl font-bold" data-testid="fill-in-total">{data.total}</p></div>
      {AUDIENCES.map(([id, label]) => <div key={id} className="rounded-md border border-background-200 p-3"><p className="text-xs text-foreground-600">{label}</p><p className="font-heading text-2xl font-bold" data-testid={`fill-in-count-${id}`}>{data.by_audience[id] ?? 0}</p></div>)}
    </div>
    {data.live?.open ? <p className="text-foreground-700" data-testid="fill-in-waiting">Not answered yet: <strong>{sum(data.waiting)}</strong>{sum(data.waiting) ? ` (${AUDIENCES.filter(([id]) => data.waiting[id]).map(([id, label]) => `${label} ${data.waiting[id]}`).join(", ")})` : ""}.{data.live.anonymous ? " Answers are anonymous." : ""}</p> : null}
    {!data.total ? <p className="text-foreground-600">No answers yet.</p> : <>
      <section className="space-y-3"><h3 className="font-heading font-semibold">By question</h3>
        {data.questions.map((q) => <div key={q.key} className="rounded-md border border-background-200 p-3" data-testid="fill-in-question">
          <p className="font-medium text-foreground-900">{q.label}</p>
          <p className="text-xs text-foreground-600">{q.answered} of {data.total} answered</p>
          {/* // rule-policy: technical universal-forms 2026-12-28 owner (UNIVERSAL-FORMS): how the answers to a choice are shown: a bar per answer, as a share of the answers given; display only. */}
          {q.counts ? <ul className="mt-2 space-y-1">{Object.entries(q.counts).sort((a, b) => b[1] - a[1]).map(([answer, n]) => <li key={answer} className="flex items-center gap-2" data-testid="fill-in-bar">
            <span className="w-40 truncate" title={answer}>{answer}</span>
            <span className="h-3 flex-1 overflow-hidden rounded-full bg-background-100"><span className="block h-full rounded-full bg-primary-500" style={{ width: `${q.answered ? Math.round((n / q.answered) * 100) : 0}%` }} /></span>
            <span className="w-20 text-right tabular-nums">{n} ({q.answered ? Math.round((n / q.answered) * 100) : 0}%)</span></li>)}</ul> : null}
        </div>)}</section>
      <section className="space-y-2"><div className="flex flex-wrap items-center gap-3"><h3 className="flex-1 font-heading font-semibold">Each answer{data.total > data.rows.length ? ` (the newest ${data.rows.length})` : ""}</h3>
          <Button size="sm" variant="outline" icon="ri-file-excel-2-line" title="A spreadsheet file (CSV) of the answers listed here" onClick={exportCsv} data-testid="fill-in-export">Download as a spreadsheet</Button></div>
        {printError ? <p role="alert" className="rounded-md border border-amber-300 bg-amber-50 p-2 text-amber-900">{printError}</p> : null}
        <div className="overflow-x-auto rounded-md border border-background-200"><table className="w-full text-left text-sm" data-testid="fill-in-rows">
          <thead className="bg-background-50 text-xs font-semibold uppercase tracking-wide text-foreground-500"><tr><th className="px-3 py-2">Reference</th><th className="px-3 py-2">Who</th><th className="px-3 py-2">Workspace</th><th className="px-3 py-2">Sent</th><th className="px-3 py-2">Version</th><th className="px-3 py-2">Where it stands</th>
            {data.questions.map((q) => <th key={q.key} className="px-3 py-2 normal-case">{q.label}</th>)}<th className="px-3 py-2"><span className="sr-only">PDF</span></th></tr></thead>
          <tbody className="divide-y divide-background-200">{data.rows.map((r) => <tr key={r.id} data-testid="fill-in-row">
            <td className="px-3 py-1.5 font-mono" data-testid="fill-in-row-reference">{r.reference ?? "—"}</td>
            <td className="px-3 py-1.5 font-medium text-foreground-900">{r.person || (data.live?.anonymous ? "Anonymous" : "—")}{r.changes ? <span className="block text-xs font-normal text-foreground-500" data-testid="fill-in-row-changed">changed {when(r.updated_at)}</span> : null}</td><td className="px-3 py-1.5">{audienceName(r.audience)}</td><td className="whitespace-nowrap px-3 py-1.5">{when(r.submitted_at)}</td><td className="px-3 py-1.5 font-mono">{r.number}</td>
            {/* // rule-policy: technical universal-forms 2026-12-29 owner (UNIVERSAL-FORMS): a form made in Document Studio for people to fill in (fixed rules UNIVERSAL-FORMS); display and steps the server enforces, no configurable value. */}
            <td className="px-3 py-1.5" data-testid="fill-in-row-state">{r.action ? <><span className="font-medium">{r.state.label}</span><span className="block text-xs text-foreground-500">read from its workflow</span></>
              : data.live?.anonymous ? <span className="text-foreground-400">—</span>
              // rule-policy: technical universal-forms 2026-12-29 owner (UNIVERSAL-FORMS): a form made in Document Studio for people to fill in (fixed rules UNIVERSAL-FORMS); no configurable value.
              : <select className="rounded-md border border-background-300 bg-white px-1.5 py-1 text-xs" value={note?.id === r.id ? note.status : r.state.status} disabled={Boolean(processing)} aria-label={`Where ${r.reference ?? "this answer"} stands`} data-testid="fill-in-row-status"
                  onChange={(e) => process(r, e.target.value)}>{[["received", "Received"], ["in_progress", "In progress"], ["completed", "Completed"], ["declined", "Declined"]].map(([id, label]) => <option key={id} value={id}>{label}</option>)}</select>}
              {/* // rule-policy: technical universal-forms 2026-12-29 owner (UNIVERSAL-FORMS): a form made in Document Studio for people to fill in (fixed rules UNIVERSAL-FORMS); no configurable value. */}
              {note?.id === r.id ? <span className="mt-1 flex flex-wrap items-center gap-1"><input className="w-48 rounded-md border border-background-300 px-2 py-1 text-xs" value={note.outcome} maxLength={2000} autoFocus placeholder={note.status === "declined" ? "Why? The person sees this" : "A note for the person (optional)"}
                onChange={(e) => setNote({ ...note, outcome: e.target.value })} data-testid="fill-in-row-outcome" />
                {/* // rule-policy: technical universal-forms 2026-12-29 owner (UNIVERSAL-FORMS): a form made in Document Studio for people to fill in (fixed rules UNIVERSAL-FORMS); no configurable value. */}
                <button type="button" className="rounded-md border border-primary-500 bg-primary-50 px-2 py-1 text-xs font-semibold text-primary-800 disabled:opacity-40" disabled={Boolean(processing) || (note.status === "declined" && note.outcome.trim().length < 3)}
                  // rule-policy: technical universal-forms 2026-12-29 owner (UNIVERSAL-FORMS): a form made in Document Studio for people to fill in (fixed rules UNIVERSAL-FORMS); no configurable value.
                  title={note.status === "declined" && note.outcome.trim().length < 3 ? "Say why first" : undefined} onClick={() => save(r.id, note.status, note.outcome)} data-testid="fill-in-row-outcome-save">Save</button>
                <button type="button" className="text-xs text-foreground-600 underline" onClick={() => setNote(null)}>Cancel</button></span>
              : r.state.outcome ? <span className="block text-xs text-foreground-600">{r.state.outcome}</span> : null}</td>
            {/* // rule-policy: technical universal-forms 2026-12-28 owner (UNIVERSAL-FORMS): a form made in Document Studio for people to fill in (fixed rules UNIVERSAL-FORMS); no configurable value. */}
            {data.questions.map((q) => <td key={q.key} className="px-3 py-1.5">{q.type === "signature" && r.answers[q.key] ? <img src={r.answers[q.key]} alt={`Signed by ${r.person}`} className="h-10 rounded border border-background-200 bg-white p-0.5" data-testid="fill-in-row-signature" />
              : q.type === "file" && r.files?.[q.key] ? <button type="button" className="text-primary-700 underline" title="Opens the file (the link works for two minutes)" onClick={() => openFile(r.files[q.key])} data-testid="fill-in-row-file">{r.answers[q.key] || "File"}</button>
              : cellText(q, r) || <span className="text-foreground-400">—</span>}</td>)}
            <td className="px-3 py-1.5 text-right"><button type="button" className="text-xs font-semibold text-primary-700 hover:underline disabled:text-foreground-400" disabled={Boolean(printing)} onClick={() => print(r)} data-testid="fill-in-row-pdf">{printing === r.id ? "Making…" : "PDF"}</button></td>
          </tr>)}</tbody></table></div></section></>}
  </div>;
}
