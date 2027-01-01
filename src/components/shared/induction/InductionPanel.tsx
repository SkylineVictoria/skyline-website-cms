// INDUCTION-ONLINE (owner 2026-12-08): staff see the student's induction on the application and Qualification drawers: its status, Send
// induction link (email; testing mode and the usual rules apply) and Copy link (the student logs in to open it), the student's change
// requests, OSHC, the media consent choices (a withdrawal on written notice), the stored PDF copies, and "Office use only" (Updated in SMS /
// PRISMS by, date), which is stamped into a new stored revision of the PDF. The database checks every action again.
// INDUCTION-SESSIONS (owner 2026-12-09): no induction link any more (students complete it on campus, Students › Inductions); the status
// line reads Awaiting induction / Signed, awaiting staff confirmation / Inducted <date> by <staff> (<campus>); "Start induction on this
// device" opens the student's dialog on this screen (a student without a phone), witnessed in person; a student who signed in a session
// that closed before staff confirmed is confirmed here (the same witness tick).
// rule-policy: technical induction-online 2026-12-08 owner (INDUCTION-ONLINE): staff induction panel layout and its checks; the database checks again; no configurable value.
import { rtoZone } from "@/lib/brandText";
import { useDataChanged, useKept } from "@/lib/liveData";
import { useCallback, useEffect, useState } from "react";
import { openQualificationDocument } from "@/lib/qualification";
import {
  auDate, buildConfirmedInductionPdf, buildInductionPdf, closeInductionTask, confirmInductionPresent, inductionForm, inPersonLine, oshcSummary, saveInductionOfficeUse, withdrawMediaConsent,
  type InductionForm, type InductionOffice,
} from "@/lib/induction";
import { witnessLabel } from "@/lib/inductionPdf";
import InductionDialog, { type InductionDevice } from "@/pages/agency/components/InductionDialog";
import InductionTemplateDrawer from "@/components/shared/induction/InductionTemplateDrawer";
import InductionDatesSection from "@/components/shared/induction/InductionDatesSection";
import DatePicker from "@/components/ui/DatePicker";
import ChangeInductionDate from "@/components/shared/induction/ChangeInductionDate";
import { time12 } from "@/lib/inductionSession";

const INPUT = "w-full rounded-md border border-background-300 bg-white px-2.5 py-1.5 text-sm";
const LABEL = "mb-1 block text-xs font-medium text-foreground-600";
const BTN = "inline-flex items-center gap-1.5 rounded-md border px-3 py-1.5 text-sm font-semibold disabled:cursor-not-allowed disabled:opacity-50";
const CARD = "rounded-lg border border-background-200 bg-background-50 p-4";

export default function InductionPanel({ applicationId, onChanged, datesOpen }: { applicationId: string; onChanged?: () => void; datesOpen?: boolean }) {
  const [form, setForm] = useState<InductionForm | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState("");
  const [office, setOffice] = useState<InductionOffice>({ smsBy: "", smsOn: "", prismsBy: "", prismsOn: "" });
  const [withdraw, setWithdraw] = useState<{ choice: "publications" | "events"; noticeOn: string; note: string } | null>(null);
  const [closing, setClosing] = useState<{ id: string; note: string } | null>(null);
  const [editing, setEditing] = useState(false);
  const [devicePick, setDevicePick] = useState(false);
  const [device, setDevice] = useState<InductionDevice | null>(null);
  const [confirming, setConfirming] = useState<{ witnessed: boolean } | null>(null);
  // INDUCTION-MOVE (owner 2026-12-21): Change date moves the student to a session on the new date (the same panel as the session drawer)
  const [moving, setMoving] = useState(false);
  // INDUCTION-WITNESS-ROLES: the witness is the signed-in Admin / RTO Manager / staff member, with their role (from the server)
  const staffName = form?.me?.label || "Staff";

  const fillOffice = useKept(setOffice);
  const load = useCallback(async (live = false) => {
    try {
      const f = await inductionForm(applicationId);
      setForm(f);
      const o = f.submission?.office;
      fillOffice({ smsBy: o?.smsBy ?? "", smsOn: o?.smsOn ?? "", prismsBy: o?.prismsBy ?? "", prismsOn: o?.prismsOn ?? "" }, live);
      setError("");
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
  }, [applicationId, fillOffice]);
  useEffect(() => { void load(); }, [load]);
  useDataChanged(() => load(true)); // LIVE-DATA: reload when data changes; what is typed and not saved stays

  const run = async (key: string, action: () => Promise<string>) => {
    setBusy(key); setError(""); setNotice("");
    try { setNotice(await action()); await load(); onChanged?.(); }
    catch (e) { setError(e instanceof Error ? e.message : String(e)); }
    finally { setBusy(""); }
  };

  if (!form) return error ? <p role="alert" className="rounded-md bg-red-50 p-3 text-sm text-red-700">{error}</p>
    : <p className="p-3 text-sm text-foreground-600"><i className="ri-loader-4-line animate-spin" aria-hidden="true" /> Loading the induction…</p>;

  const sub = form.submission;
  const awaiting = form.status === "awaiting_induction" && !form.inducted;
  const openRequests = form.changeRequests.filter((r) => r.status === "open");
  const signedMedia = sub ? { publications: sub.media.publicationsSigned, events: sub.media.eventsSigned } : null;
  const choiceLabel = (key: "publications" | "events") => (key === "publications" ? "Website, social media and publications" : "Promoting future events");

  const saveOffice = () => run("office", async () => {
    if (!sub) throw new Error("The student has not signed online yet.");
    const inPerson = form.inducted?.witness ? { campus: form.inducted.campus, room: form.inducted.room, witness: witnessLabel(form.inducted.witness, form.inducted.witnessRole), date: form.inducted.on } : null;
    const pdf = await buildInductionPdf({ form, signedOn: sub.signedOn, signature: sub.signature, oshc: form.oshc, media: signedMedia!, office: { ...office, inPerson } });
    const r = await saveInductionOfficeUse(form.applicationId, office, pdf);
    return `Office use saved: revision ${r.revision} of the form is stored.`;
  });

  return (
    <div className="space-y-4" data-testid="induction-panel">
      <section className={CARD}>
        <div className="flex flex-wrap items-start gap-3">
          <div className="min-w-0 flex-1">
            <h3 className="font-heading text-base font-semibold text-foreground-900">Induction</h3>
            <p className="text-sm text-foreground-700" data-testid="induction-status">
              {form.inducted ? <><b>Inducted {auDate(form.inducted.on)} by {witnessLabel(form.inducted.witness, form.inducted.witnessRole) || form.inducted.by || "staff"}{form.inducted.campus ? ` (${form.inducted.campus})` : ""}</b>.
                  {form.inducted.witness ? ` ${inPersonLine({ campus: form.inducted.campus, room: form.inducted.room, witness: witnessLabel(form.inducted.witness, form.inducted.witnessRole), date: form.inducted.on })}.` : ""}
                  {sub ? <> Signed by <b>{sub.signerName}</b> on {auDate(sub.signedOn)}, form version {sub.templateVersion}{sub.method === "device" ? " (on a staff device)" : ""}.</> : " Not signed online."}</>
                : sub ? <><b>Signed, awaiting staff confirmation.</b> Signed by {sub.signerName} on {auDate(sub.signedOn)} ({time12(sub.signedAt)})
                  {form.session ? `, induction session of ${auDate(form.session.day)}${form.session.open ? " (still open: confirm at the end of that session)" : ""}` : ""}.</>
                : awaiting ? <><b>Awaiting induction.</b> The student completes it on campus at an induction session (Students › Inductions).</>
                : <>No induction yet (the application is {form.statusLabel}).</>}
            </p>
            {awaiting && !form.qualificationReady ? <p className="mt-1 text-xs text-amber-800">The student has no Qualification yet, so they cannot sign: place them first.</p> : null}
          </div>
          <div className="flex flex-wrap gap-2">
            {(form.me?.role ?? "").split(", ").includes("Admin") && (form.inducted || sub || form.status === "awaiting_induction") ? <button type="button"
                className={`${BTN} border-background-300 bg-white text-foreground-800 hover:bg-background-100`} disabled={!!busy} aria-expanded={moving}
                onClick={() => setMoving((m) => !m)} data-testid="induction-change-date"><i className="ri-calendar-2-line" aria-hidden="true" />Change date</button> : null}
            {awaiting && form.canDevice ? <button type="button" className={`${BTN} border-primary-600 bg-primary-600 text-white`} disabled={!!busy} data-testid="induction-device-start"
                onClick={() => setDevicePick(true)}><i className="ri-tablet-line" aria-hidden="true" />Start induction on this device</button> : null}
            {form.pending && form.session && !form.session.open && !form.inducted ? <button type="button" className={`${BTN} border-primary-600 bg-primary-600 text-white`} disabled={!!busy}
                data-testid="induction-confirm-start" onClick={() => setConfirming({ witnessed: false })}><i className="ri-user-follow-line" aria-hidden="true" />Confirm attendance</button> : null}
            {/* the template is edited by an Admin; the database refuses anyone else */}
            <button type="button" className={`${BTN} border-background-300`} onClick={() => setEditing(true)}><i className="ri-file-settings-line" aria-hidden="true" />Induction form</button>
          </div>
        </div>
        {notice ? <p role="status" className="mt-2 rounded-md bg-green-50 px-3 py-2 text-sm text-green-800">{notice}</p> : null}
        {error ? <p role="alert" className="mt-2 rounded-md bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p> : null}
        {moving ? <div className="mt-3"><ChangeInductionDate applicationId={form.applicationId} onCancel={() => setMoving(false)}
          onDone={() => { setMoving(false); void load(); onChanged?.(); }} /></div> : null}
        {devicePick ? <div className="mt-3 space-y-3 rounded-md border border-background-300 bg-white p-3" data-testid="induction-device-pick">
          <p className="text-sm">The student completes their part on this screen while you are with them.</p>
          <div className="flex gap-2">
            <button type="button" className={`${BTN} border-primary-600 bg-primary-600 text-white`} data-testid="induction-device-open"
              onClick={() => { setDevice({ witnessName: staffName }); setDevicePick(false); }}>Open the induction</button>
            <button type="button" className={`${BTN} border-background-300`} onClick={() => setDevicePick(false)}>Cancel</button>
          </div>
        </div> : null}
        {confirming && form.session ? <div className="mt-3 space-y-2 rounded-md border border-background-300 bg-white p-3" data-testid="induction-confirm-box">
          <label className="flex items-start gap-2 text-sm"><input type="checkbox" className="mt-0.5 h-4 w-4" checked={confirming.witnessed} data-testid="induction-confirm-witness"
            onChange={(e) => setConfirming({ witnessed: e.target.checked })} />
            <span>I confirm {sub?.signerName || "the student"} attended the induction session in person on {auDate(form.session.day)}.</span></label>
          <div className="flex gap-2">
            <button type="button" className={`${BTN} border-primary-600 bg-primary-600 text-white`} disabled={!confirming.witnessed || !!busy} data-testid="induction-confirm"
              onClick={() => void run("confirm", async () => {
                const s = form.session!;
                const pdf = await buildConfirmedInductionPdf(form.applicationId, { campus: s.campus, room: s.room, witness: staffName, date: s.day });
                const r = await confirmInductionPresent(s.id, form.applicationId, pdf);
                setConfirming(null);
                return r.placementPending ? `Induction recorded. The Qualification could not start yet: ${r.placementProblem ?? "see the task"}` : "Induction recorded: the Qualification has started.";
              })}>Confirm present</button>
            <button type="button" className={`${BTN} border-background-300`} onClick={() => setConfirming(null)}>Cancel</button>
          </div>
        </div> : null}
      </section>
      {form.inducted || sub ? <InductionDatesSection applicationId={form.applicationId} defaultOpen={datesOpen} /> : null}
      {device ? <InductionDialog applicationId={form.applicationId} device={device} onClose={() => { setDevice(null); void load(); onChanged?.(); }} onDone={() => { void load(); onChanged?.(); }} /> : null}

      {form.changeRequests.length ? <section className={CARD} data-testid="induction-change-requests">
        <h4 className="text-sm font-semibold text-foreground-900">Student&apos;s change requests {openRequests.length ? <span className="ml-1 rounded-full bg-amber-100 px-2 text-xs text-amber-900">{openRequests.length} open</span> : null}</h4>
        <ul className="mt-2 space-y-2 text-sm">{form.changeRequests.map((r) => <li key={r.id} className="rounded-md border border-background-200 p-2">
          <p className="whitespace-pre-wrap">{r.detail}</p>
          {r.status === "open" ? (closing?.id === r.id ? <div className="mt-2 flex flex-wrap items-end gap-2">
            <input className={`${INPUT} max-w-sm`} placeholder="What was corrected (optional)" value={closing.note} onChange={(e) => setClosing({ ...closing, note: e.target.value })} maxLength={1000} />
            <button type="button" className={`${BTN} border-foreground-900 bg-foreground-900 text-white`} disabled={!!busy}
              onClick={() => void run("close", async () => { await closeInductionTask(r.id, closing.note); setClosing(null); return "Change request marked done."; })}>Mark done</button>
            <button type="button" className={`${BTN} border-background-300`} onClick={() => setClosing(null)}>Cancel</button>
          </div> : <button type="button" className="mt-1 text-xs font-semibold text-primary-700 underline" onClick={() => setClosing({ id: r.id, note: "" })}>Correct the record, then mark done</button>)
            : <p className="mt-1 text-xs text-foreground-500">Done {r.closedAt ? auDate(r.closedAt) : ""}{r.closedNote ? `: ${r.closedNote}` : ""}</p>}
        </li>)}</ul>
      </section> : null}

      {sub ? <>
        <section className={CARD}>
          <h4 className="text-sm font-semibold text-foreground-900">Answers</h4>
          <dl className="mt-2 grid gap-2 text-sm sm:grid-cols-2">
            <div><dt className="text-xs text-foreground-500">Health insurance (OSHC)</dt><dd>{form.domestic ? "Not applicable (domestic student)" : oshcSummary(form.oshc)}</dd></div>
            <div><dt className="text-xs text-foreground-500">Checklist</dt><dd>All {sub.topics.length} topics confirmed (initials {form.initials}); CCTV acknowledged</dd></div>
            {(["publications", "events"] as const).map((k) => <div key={k}><dt className="text-xs text-foreground-500">Media consent: {choiceLabel(k)}</dt>
              <dd data-testid={`induction-media-${k}`}>{sub.media[k] ? "Yes" : "No"}{signedMedia![k] && !sub.media[k] ? " (withdrawn)" : ""}
                {sub.media[k] ? <button type="button" className="ml-2 text-xs font-semibold text-primary-700 underline" onClick={() => setWithdraw({ choice: k, noticeOn: form.today, note: "" })}>Record withdrawal</button> : null}</dd></div>)}
          </dl>
          {sub.mediaLog.length ? <ul className="mt-2 text-xs text-foreground-600">{sub.mediaLog.map((l, i) => <li key={i}>{choiceLabel(l.choice as "publications" | "events")}: withdrawn on written notice of {auDate(l.noticeOn)}, recorded by {l.by || "staff"}{l.note ? ` (${l.note})` : ""}</li>)}</ul> : null}
          {withdraw ? <div className="mt-3 grid gap-2 rounded-md border border-background-300 p-3 sm:grid-cols-3">
            <p className="text-sm font-semibold sm:col-span-3">Withdraw consent: {choiceLabel(withdraw.choice)}</p>
            <div><label className={LABEL} htmlFor="withdraw-on">Date of the written notice</label><DatePicker id="withdraw-on" type="date" max={form.today} min={sub.signedOn} className={INPUT} value={withdraw.noticeOn} onChange={(e) => setWithdraw({ ...withdraw, noticeOn: e.target.value })} /></div>
            <div className="sm:col-span-2"><label className={LABEL} htmlFor="withdraw-note">Note (optional)</label><input id="withdraw-note" maxLength={500} className={INPUT} value={withdraw.note} onChange={(e) => setWithdraw({ ...withdraw, note: e.target.value })} /></div>
            <div className="flex gap-2 sm:col-span-3">
              <button type="button" className={`${BTN} border-foreground-900 bg-foreground-900 text-white`} disabled={!!busy || !withdraw.noticeOn}
                onClick={() => void run("withdraw", async () => { await withdrawMediaConsent(form.applicationId, withdraw.choice, withdraw.noticeOn, withdraw.note); setWithdraw(null); return "Withdrawal recorded. The signed form stays as it was signed."; })}>Record withdrawal</button>
              <button type="button" className={`${BTN} border-background-300`} onClick={() => setWithdraw(null)}>Cancel</button>
            </div>
          </div> : null}
        </section>

        <section className={CARD}>
          <h4 className="text-sm font-semibold text-foreground-900">Stored copies</h4>
          <ul className="mt-2 divide-y divide-background-100 text-sm" data-testid="induction-documents">{sub.documents.map((d) => <li key={d.id} className="flex items-center gap-2 py-1.5">
            <i className={d.kind === "induction" ? "ri-file-pdf-2-line text-red-700" : d.kind === "photo" ? "ri-image-line" : "ri-heart-pulse-line"} aria-hidden="true" />
            <span className="min-w-0 flex-1 truncate">{d.title} <span className="text-xs text-foreground-500">{new Date(d.createdAt).toLocaleString("en-AU", { timeZone: rtoZone() })}</span></span>
            <button type="button" className="text-xs font-semibold text-primary-700 underline" onClick={() => void openQualificationDocument(d.id).catch((e) => setError(e instanceof Error ? e.message : String(e)))}>Open</button>
          </li>)}</ul>
        </section>

        <section className={CARD} data-testid="induction-office-use">
          <h4 className="text-sm font-semibold text-foreground-900">Office use only</h4>
          <p className="text-xs text-foreground-600">Saving stamps these into a new stored copy of the form (revision {sub.revision + 1}); earlier copies are kept.{sub.office.updatedBy ? ` Last saved by ${sub.office.updatedBy}.` : ""}</p>
          <div className="mt-2 grid gap-2 sm:grid-cols-4">
            <div className="sm:col-span-2"><label className={LABEL} htmlFor="office-sms-by">Updated in SMS by</label><input id="office-sms-by" maxLength={120} className={INPUT} value={office.smsBy ?? ""} onChange={(e) => setOffice({ ...office, smsBy: e.target.value })} /></div>
            <div className="sm:col-span-2"><label className={LABEL} htmlFor="office-sms-on">Date</label><DatePicker id="office-sms-on" type="date" min={sub.signedOn} max={form.today} className={INPUT} value={office.smsOn ?? ""} onChange={(e) => setOffice({ ...office, smsOn: e.target.value })} /></div>
            <div className="sm:col-span-2"><label className={LABEL} htmlFor="office-prisms-by">Updated in PRISMS by</label><input id="office-prisms-by" maxLength={120} className={INPUT} value={office.prismsBy ?? ""} onChange={(e) => setOffice({ ...office, prismsBy: e.target.value })} /></div>
            <div className="sm:col-span-2"><label className={LABEL} htmlFor="office-prisms-on">Date</label><DatePicker id="office-prisms-on" type="date" min={sub.signedOn} max={form.today} className={INPUT} value={office.prismsOn ?? ""} onChange={(e) => setOffice({ ...office, prismsOn: e.target.value })} /></div>
          </div>
          <button type="button" className={`${BTN} mt-3 border-primary-600 bg-primary-600 text-white`} disabled={!!busy} onClick={() => void saveOffice()} data-testid="induction-office-save">
            {busy === "office" ? <i className="ri-loader-4-line animate-spin" aria-hidden="true" /> : <i className="ri-save-line" aria-hidden="true" />}Save office use</button>
        </section>
      </> : null}
      {editing ? <InductionTemplateDrawer onClose={() => setEditing(false)} /> : null}
    </div>
  );
}
