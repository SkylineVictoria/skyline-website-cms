// STUDENT-FOUR-FOLDERS (owner 2026-12-23): the Communications folder: one list, newest first, of emails, SMS, WhatsApp, notes, system
// notices and letters for this student (public.student_communications: matched by the student's record, links and sign-in texts hidden).
// Filter by type and search; an item opens in a drawer; Send message and Add note open the student's Communication Hub conversation.
// rule-policy: technical student-four-folders 2026-12-23 owner (STUDENT-FOUR-FOLDERS): display of the read-only list; recorded in fixedRules.ts; no configurable value.
import { rtoZone } from "@/lib/brandText";
import { useCallback, useEffect, useMemo, useState } from "react";
import Drawer from "@/components/ui/Drawer";
import LoadingState from "@/components/ui/LoadingState";
import { useDataChanged } from "@/lib/liveData";
import { supabase } from "@/pages/admin/lib/supabase";
import { KIND_LABEL, STATUS_LABEL, filterComms, type CommItem, type CommKind } from "./studentCommsCore";
import { studentCommunications } from "./studentCommsApi";
import { openCommPopup } from "@/lib/commPopup";
import { useToast } from "@/pages/admin/components/toastContext";
import { AddToSupport, StudentCases } from "@/components/studentSupport/AddToSupport";
import type { LinkSource } from "@/lib/studentSupport";

const KIND_ICON: Record<CommKind, string> = { email: "ri-mail-line", sms: "ri-message-2-line", whatsapp: "ri-whatsapp-line", note: "ri-sticky-note-line", notice: "ri-notification-3-line", letter: "ri-file-text-line" };
// rule-policy: technical student-four-folders 2026-12-23 owner (STUDENT-FOUR-FOLDERS): student record layout and display only; no configurable value.
const STATUS_TONE: Record<string, string> = { delivered: "text-green-800 bg-green-50 border-green-200", sent: "text-green-800 bg-green-50 border-green-200", failed: "text-red-800 bg-red-50 border-red-200", not_sent: "text-amber-900 bg-amber-50 border-amber-200" };
const when = (iso: string) => new Date(iso).toLocaleString("en-AU", { day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit", timeZone: rtoZone() });

export default function StudentCommunications({ studentId, name }: { studentId: string; name: string }) {
  const { push } = useToast();
  const [items, setItems] = useState<CommItem[] | null>(null);
  const [error, setError] = useState("");
  const [kind, setKind] = useState<CommKind | "all">("all");
  const [q, setQ] = useState("");
  const [reading, setReading] = useState<CommItem | null>(null);
  const [opening, setOpening] = useState(false);
  const load = useCallback(async () => {
    try { setItems((await studentCommunications(studentId)).items); setError(""); }
    catch (e) { setError(e instanceof Error ? e.message : "The communications could not be loaded."); }
  }, [studentId]);
  useEffect(() => { void load(); }, [load]);
  useDataChanged(load);
  const shown = useMemo(() => filterComms(items ?? [], kind, q), [items, kind, q]);
  const kinds = useMemo(() => (Object.keys(KIND_LABEL) as CommKind[]).filter((k) => (items ?? []).some((i) => i.kind === k)), [items]);
  // Send message and Add note: the student's Communication Hub conversation (email / SMS / WhatsApp / note, one log)
  const openHub = async () => {
    setOpening(true);
    const { data, error: e } = await supabase.rpc("comm_open_conversation", { p_kind: "student", p_ref: studentId });
    setOpening(false);
    if (e) { push(`Could not open messages with ${name || "this student"}: ${e.message}`, "error"); return; }
    openCommPopup({ conversationId: String(data) });
  };
  return <div className="space-y-3" data-testid="student-communications">
    <StudentCases studentId={studentId} />
    <div className="flex flex-wrap items-center gap-2">
      <label className="min-w-0 flex-1 basis-48"><span className="sr-only">Search communications</span>
        <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search subject, sender or text"
          className="w-full rounded-md border border-background-300 bg-background-50 px-3 py-2 text-sm" data-testid="comms-search" /></label>
      <button type="button" disabled={opening} onClick={() => void openHub()} data-testid="comms-send"
        className="inline-flex items-center gap-1.5 rounded-md bg-primary-600 px-3 py-2 text-sm font-semibold text-white hover:bg-primary-700 disabled:opacity-50"><i className="ri-send-plane-line" aria-hidden="true" />Send message</button>
      <button type="button" disabled={opening} onClick={() => void openHub()} data-testid="comms-note"
        className="inline-flex items-center gap-1.5 rounded-md border border-background-300 bg-background-50 px-3 py-2 text-sm font-semibold text-foreground-800 hover:bg-background-100 disabled:opacity-50"><i className="ri-sticky-note-add-line" aria-hidden="true" />Add note</button>
    </div>
    <div className="flex flex-wrap gap-1.5" role="group" aria-label="Filter by type">
      {(["all", ...kinds] as (CommKind | "all")[]).map((k) => <button key={k} type="button" aria-pressed={kind === k} onClick={() => setKind(k)} data-testid={`comms-filter-${k}`}
        className={`rounded-full border px-3 py-1 text-xs font-semibold ${kind === k ? "border-primary-500 bg-primary-50 text-primary-800" : "border-background-300 text-foreground-700 hover:bg-background-100"}`}>
        {k === "all" ? "All" : KIND_LABEL[k]}</button>)}
    </div>
    {error ? <p role="alert" className="rounded-md border border-background-300 p-3 text-sm text-foreground-700">{error}</p>
      : items === null ? <LoadingState variant="list" rows={4} label="Loading communications" />
      : !shown.length ? <p className="rounded-md border border-dashed border-background-300 p-4 text-sm text-foreground-600">{items.length ? "Nothing matches this filter." : "Nothing sent to this student yet."}</p>
      : <ul className="divide-y divide-background-200 rounded-md border border-background-200" data-testid="comms-list">
        {shown.map((i) => <li key={i.id}>
          <button type="button" onClick={() => setReading(i)} className="flex w-full min-w-0 items-start gap-3 px-3 py-2.5 text-left hover:bg-background-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-500" data-testid="comms-item">
            <i className={`${KIND_ICON[i.kind]} mt-0.5 text-lg text-foreground-500`} aria-hidden="true" />
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm font-semibold text-foreground-900">{i.subject}</span>
              <span className="block truncate text-xs text-foreground-600">{KIND_LABEL[i.kind]} · {i.direction === "in" ? "from the student" : `by ${i.by}`} · {when(i.at)}</span>
            </span>
            {/* // rule-policy: technical student-four-folders 2026-12-23 owner (STUDENT-FOUR-FOLDERS): student record layout and display only; no configurable value. */}
            <span className={`shrink-0 rounded-full border px-2 py-0.5 text-xs font-semibold ${STATUS_TONE[i.status] ?? "border-background-300 text-foreground-700"}`}>{STATUS_LABEL[i.status] ?? i.status}</span>
          </button></li>)}
      </ul>}
    {reading ? <Drawer title={reading.subject} onClose={() => setReading(null)} width="narrow" testId="comms-drawer">
      <dl className="mb-4 grid grid-cols-[6.5rem_1fr] gap-y-1 text-sm">
        <dt className="text-foreground-600">Type</dt><dd>{KIND_LABEL[reading.kind]}</dd>
        <dt className="text-foreground-600">Date</dt><dd>{when(reading.at)}</dd>
        <dt className="text-foreground-600">{reading.direction === "in" ? "From" : "Sent by"}</dt><dd>{reading.direction === "in" ? name || "The student" : reading.by}</dd>
        {/* // rule-policy: technical student-four-folders 2026-12-23 owner (STUDENT-FOUR-FOLDERS): student record layout and display only; no configurable value. */}
        <dt className="text-foreground-600">Status</dt><dd>{STATUS_LABEL[reading.status] ?? reading.status}</dd>
      </dl>
      {reading.hidden ? <p className="rounded-md border border-background-200 bg-background-100 p-3 text-sm text-foreground-700">This message contains a sign-in link or code, so its text is not shown.</p>
        : reading.body ? <div className="whitespace-pre-wrap break-words rounded-md border border-background-200 bg-background-50 p-3 text-sm text-foreground-800">{reading.body}</div>
        : <p className="text-sm text-foreground-600">No text was kept for this {KIND_LABEL[reading.kind].toLowerCase()}.</p>}
      {/* STUDENT-SUPPORT-REGISTER: the id says where the message is kept (hub-, email-, sms- or notice-<id>) */}
      <div className="mt-4"><AddToSupport studentId={studentId} from={{ source: reading.id.slice(0, reading.id.indexOf("-")) as LinkSource, id: reading.id.slice(reading.id.indexOf("-") + 1), subject: reading.subject, body: reading.body, at: reading.at, how: reading.direction !== "in" ? "staff" : reading.kind === "email" ? "email" : "message" }} /></div>
    </Drawer> : null}
  </div>;
}
