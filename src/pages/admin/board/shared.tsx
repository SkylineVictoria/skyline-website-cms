// STUDENT-BOARD (owner 2026-12-23): pieces shared by the staff screens of the Student board.
// rule-policy: technical student-board 2026-12-23 owner (STUDENT-BOARD): words, limits and display of the Student board; no configurable value.
import { useState, type ReactNode } from "react";
import { AdminError, AdminLoading, Button, Card, EmptyState, TextArea } from "@/pages/admin/components/ui";
import { board, messageOf, type EmployerInfo } from "@/lib/board";

export function Loadable<T>({ q, empty, none, children }: { q: { data: T | null; error: unknown; loading: boolean; again: () => void }; empty: (d: T) => boolean; none?: ReactNode; children: (d: T) => ReactNode }) {
  if (q.error) return <AdminError message={messageOf(q.error)} onRetry={q.again} />;
  // rule-policy: technical board-staff-posts 2026-12-24 owner (BOARD-STAFF-POSTS): words and layout of the staff screens; the database decides; no configurable value.
  if (!q.data) return <AdminLoading variant="list" rows={3} />;
  if (empty(q.data)) return none ? <>{none}</> : <Card className="p-6"><EmptyState icon="ri-inbox-line" title="Nothing here" description="There is nothing to show right now." /></Card>;
  return <>{children(q.data)}</>;
}

export function Words({ hits, unsafe }: { hits?: string[]; unsafe?: boolean }) {
  // rule-policy: technical board-staff-posts 2026-12-24 owner (BOARD-STAFF-POSTS): words and layout of the staff screens; the database decides; no configurable value.
  if (unsafe) return <p className="rounded-md bg-red-50 p-2 text-xs font-semibold text-red-800" data-testid="board-unsafe-flag"><i className="ri-alarm-warning-line" aria-hidden /> Safety words: a student may not be safe. Board Admins were alerted. This check cannot catch everything.</p>;
  if (hits?.length) return <p className="rounded-md bg-amber-50 p-2 text-xs text-amber-900" data-testid="board-warning-words"><i className="ri-error-warning-line" aria-hidden /> Warning words: {hits.join(", ")}</p>;
  return null;
}

// rule-policy: technical board-staff-posts 2026-12-24 owner (BOARD-STAFF-POSTS): words and layout of the staff screens; the database decides; no configurable value.
const REMOVE_WHY = ["Scam or asks for money first", "Not allowed on the board", "Unsafe", "Rude or unkind", "Doing an assessment for someone", "Outside business or employer", "Personal details shown", "Duplicate"];
// rule-policy: technical board-staff-posts 2026-12-24 owner (BOARD-STAFF-POSTS): words and layout of the staff screens; the database decides; no configurable value.
const FIX_FIELDS: { id: string; label: string }[] = [{ id: "title", label: "Title" }, { id: "details", label: "Details" }, { id: "price", label: "Price" }, { id: "suburb", label: "Suburb" }, { id: "category", label: "Category" }, { id: "photo", label: "Photo" }];

/** Approve, Send back (choose what to change) or Remove (choose why). The first Admin counts; a second sees "Already done". */
// rule-policy: technical board-staff-posts 2026-12-24 owner (BOARD-STAFF-POSTS): words and layout of the staff screens; the database decides; no configurable value.
export function Decide({ kind, id, sendBack = true, approve = true, approveWhy, keep, checked, onDone }: { kind: string; id: string; sendBack?: boolean; approve?: boolean; /** why Approve is not available yet (it is then greyed) */ approveWhy?: string; keep?: string; checked?: boolean; onDone: () => void }) {
  const [mode, setMode] = useState<"" | "send_back" | "remove">("");
  const [note, setNote] = useState("");
  const [fields, setFields] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const go = async (action: string, n = note) => {
    setBusy(true); setErr("");
    try { await board("board_decide", { p: { kind, id, action, note: n, fields } }, true); setMode(""); setNote(""); onDone(); } catch (e) { setErr(messageOf(e)); } finally { setBusy(false); }
  };
  return <div className="space-y-2">
    <div className="flex flex-wrap gap-2">
      {/* // rule-policy: technical board-staff-posts 2026-12-24 owner (BOARD-STAFF-POSTS): words and layout of the staff screens; the database decides; no configurable value. */}
      {approve ? <Button disabled={busy || Boolean(approveWhy)} title={approveWhy} onClick={() => void go("approve")} data-testid="board-approve">Approve</Button> : null}
      {keep ? <Button variant="outline" disabled={busy} onClick={() => void go("keep")} data-testid="board-keep-item">{keep}</Button> : null}
      {checked ? <Button variant="outline" disabled={busy} onClick={() => void go("checked")} data-testid="board-checked">Mark as checked</Button> : null}
      {sendBack ? <Button variant="outline" disabled={busy} onClick={() => setMode(mode === "send_back" ? "" : "send_back")} data-testid="board-send-back">Send back</Button> : null}
      <Button variant="outline" disabled={busy} className="!text-red-700" onClick={() => setMode(mode === "remove" ? "" : "remove")} data-testid="board-remove">Remove</Button>
    </div>
    {mode === "send_back" ? <div className="space-y-2 rounded-md border border-background-200 p-3">
      {kind === "ad" ? <div className="flex flex-wrap gap-2">{FIX_FIELDS.map((f) => <label key={f.id} className="inline-flex items-center gap-1 text-sm"><input type="checkbox" checked={fields.includes(f.id)}
        onChange={(e) => setFields((p) => e.target.checked ? [...p, f.id] : p.filter((x) => x !== f.id))} />{f.label}</label>)}</div> : null}
      <TextArea rows={2} value={note} onChange={(e) => setNote(e.target.value)} placeholder="What should they change?" data-testid="board-send-back-note" />
      <Button disabled={busy || !note.trim()} onClick={() => void go("send_back")} data-testid="board-send-back-go">Send back</Button></div> : null}
    {mode === "remove" ? <div className="space-y-2 rounded-md border border-red-200 p-3">
      <p className="text-sm font-medium">Why is it removed?</p>
      <div className="flex flex-wrap gap-2">{REMOVE_WHY.map((w) => <button key={w} type="button" onClick={() => void go("remove", w)} disabled={busy}
        className="rounded-full border border-red-200 px-3 py-1.5 text-sm text-red-800 hover:bg-red-50" data-testid="board-remove-why">{w}</button>)}</div></div> : null}
    {/* // rule-policy: technical website-cms-3 2027-01-02 owner (WEBSITE-CMS-3): drawing and steps of the website, its CMS screens and the employer job board; the database checks every value (fixed rules WEBSITE-CMS-3, EMPLOYER-JOBS); no configurable value. */}
    {approveWhy ? <p className="text-sm text-foreground-700" data-testid="board-approve-why">Approve is not available yet: {approveWhy}</p> : null}
    {err ? <p role="alert" className="text-sm text-red-700" data-testid="board-decide-error">{err}</p> : null}
  </div>;
}

/** EMPLOYER-JOBS (owner 2027-01-02): who posted an employer's job, and the ABN check an Admin makes before approving it. */
// rule-policy: technical employer-jobs 2027-01-02 owner (EMPLOYER-JOBS): words and steps of the employer job board; the database decides who may do what; no configurable value.
export function EmployerBox({ info, onDone }: { info: EmployerInfo; onDone: () => void }) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [why, setWhy] = useState("");
  const [blocking, setBlocking] = useState(false);
  const act = async (action: string, note = "") => { setBusy(true); setErr(""); try { await board("board_employer_admin", { p: { id: info.id, action, note } }, true); setBlocking(false); onDone(); } catch (e) { setErr(messageOf(e)); } finally { setBusy(false); } };
  return <div className="space-y-2 rounded-md border border-background-200 bg-background-50 p-3 text-sm" data-testid="board-employer">
    <p><b>{info.business}</b> · ABN {info.abn}{info.abnEntity ? ` (${info.abnEntity})` : ""}</p>
    <p>{info.contact} · {info.email}{info.phone ? ` · ${info.phone}` : ""}</p>
    <p data-testid="board-employer-abn">{info.abnOk === true ? "ABN confirmed." : info.abnOk === false ? "The business register does not show this ABN as active." : "The ABN has not been checked against the business register yet."}</p>
    <div className="flex flex-wrap gap-2">
      {info.abnOk !== true ? <><a href={`https://abr.business.gov.au/ABN/View?abn=${info.abn}`} target="_blank" rel="noreferrer" className="inline-flex min-h-[36px] items-center rounded-md border border-background-300 bg-white px-3 font-semibold">Open the business register</a>
        <Button variant="outline" disabled={busy} onClick={() => void act("abn_ok")} data-testid="board-employer-abn-ok">I checked it: the ABN is active</Button></> : null}
      <Button variant="outline" disabled={busy} className="!text-red-700" onClick={() => setBlocking(!blocking)} data-testid="board-employer-block">Block this employer</Button>
    </div>
    {blocking ? <div className="space-y-2 rounded-md border border-red-200 p-3"><TextArea rows={2} value={why} onChange={(e) => setWhy(e.target.value)} placeholder="Why is this employer blocked? Their jobs leave the board." />
      <Button disabled={busy || !why.trim()} onClick={() => void act("block", why)}>Block and remove their jobs</Button></div> : null}
    {err ? <p role="alert" className="text-sm text-red-700">{err}</p> : null}
  </div>;
}
