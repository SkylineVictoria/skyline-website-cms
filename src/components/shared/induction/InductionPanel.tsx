// INDUCTION-ONLINE (owner 2026-12-08): staff see the student's induction on the application and Qualification drawers: its status, Send
// induction link (email; testing mode and the usual rules apply) and Copy link (the student logs in to open it), the student's change
// requests, OSHC, the media consent choices (a withdrawal on written notice), the stored PDF copies, and "Office use only" (Updated in SMS /
// PRISMS by, date), which is stamped into a new stored revision of the PDF. The database checks every action again.
// rule-policy: technical induction-online 2026-12-08 owner (INDUCTION-ONLINE): staff induction panel layout and its checks; the database checks again; no configurable value.
import { useCallback, useEffect, useState } from "react";
import { openQualificationDocument } from "@/lib/qualification";
import {
  auDate, buildInductionPdf, closeInductionTask, inductionForm, saveInductionOfficeUse, sendInductionLink, withdrawMediaConsent,
  type InductionForm, type InductionOffice,
} from "@/lib/induction";
import InductionTemplateDrawer from "@/components/shared/induction/InductionTemplateDrawer";

const INPUT = "w-full rounded-md border border-background-300 bg-white px-2.5 py-1.5 text-sm";
const LABEL = "mb-1 block text-xs font-medium text-foreground-600";
const BTN = "inline-flex items-center gap-1.5 rounded-md border px-3 py-1.5 text-sm font-semibold disabled:cursor-not-allowed disabled:opacity-50";
const CARD = "rounded-lg border border-background-200 bg-background-50 p-4";

export default function InductionPanel({ applicationId, onChanged }: { applicationId: string; onChanged?: () => void }) {
  const [form, setForm] = useState<InductionForm | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState("");
  const [office, setOffice] = useState<InductionOffice>({ smsBy: "", smsOn: "", prismsBy: "", prismsOn: "" });
  const [withdraw, setWithdraw] = useState<{ choice: "publications" | "events"; noticeOn: string; note: string } | null>(null);
  const [closing, setClosing] = useState<{ id: string; note: string } | null>(null);
  const [editing, setEditing] = useState(false);

  const load = useCallback(async () => {
    try {
      const f = await inductionForm(applicationId);
      setForm(f);
      const o = f.submission?.office;
      setOffice({ smsBy: o?.smsBy ?? "", smsOn: o?.smsOn ?? "", prismsBy: o?.prismsBy ?? "", prismsOn: o?.prismsOn ?? "" });
      setError("");
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
  }, [applicationId]);
  useEffect(() => { void load(); }, [load]);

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
    const pdf = await buildInductionPdf({ form, signedOn: sub.signedOn, signature: sub.signature, oshc: form.oshc, media: signedMedia!, office });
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
              {sub ? <>Signed online by <b>{sub.signerName}</b> on <b>{auDate(sub.signedOn)}</b> ({new Date(sub.signedAt).toLocaleTimeString("en-AU", { hour: "2-digit", minute: "2-digit" })}), form version {sub.templateVersion}.</>
                : form.inducted ? <>Recorded by <b>{form.inducted.by || "staff"}</b> on <b>{auDate(form.inducted.on)}</b> (not signed online).</>
                : awaiting ? <>Awaiting induction: the student completes it from their portal.{form.linkSent?.count ? ` Link sent ${form.linkSent.count} time${form.linkSent.count === 1 ? "" : "s"}, last ${new Date(form.linkSent.at!).toLocaleString("en-AU")}.` : ""}</>
                : <>No induction yet (the application is {form.statusLabel}).</>}
            </p>
            {awaiting && !form.qualificationReady ? <p className="mt-1 text-xs text-amber-800">The student has no Qualification yet, so they cannot sign: place them first.</p> : null}
          </div>
          <div className="flex flex-wrap gap-2">
            {awaiting ? <>
              <button type="button" className={`${BTN} border-primary-600 bg-primary-600 text-white`} disabled={!!busy} data-testid="induction-send-link"
                onClick={() => void run("send", async () => { const r = await sendInductionLink(form.applicationId); return r.state === "suppressed" ? `Not sent: email to ${r.email} is held back (testing mode or email not switched on).` : `Induction link sent to ${r.email}.`; })}>
                <i className="ri-mail-send-line" aria-hidden="true" />Send induction link</button>
              <button type="button" className={`${BTN} border-background-300`} disabled={!form.link} data-testid="induction-copy-link"
                onClick={() => { void navigator.clipboard.writeText(form.link ?? "").then(() => setNotice("Link copied. The student must log in to their portal to open it.")); }}>
                <i className="ri-link" aria-hidden="true" />Copy link</button>
            </> : null}
            {/* the template is edited by an Admin; the database refuses anyone else */}
            <button type="button" className={`${BTN} border-background-300`} onClick={() => setEditing(true)}><i className="ri-file-settings-line" aria-hidden="true" />Induction form</button>
          </div>
        </div>
        {notice ? <p role="status" className="mt-2 rounded-md bg-green-50 px-3 py-2 text-sm text-green-800">{notice}</p> : null}
        {error ? <p role="alert" className="mt-2 rounded-md bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p> : null}
      </section>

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
            <div><dt className="text-xs text-foreground-500">Health insurance (OSHC)</dt><dd>{form.domestic ? "Not applicable (domestic student)" : [form.oshc.provider, form.oshc.policyNumber, form.oshc.expiry ? `expires ${auDate(form.oshc.expiry)}` : ""].filter(Boolean).join(", ")}</dd></div>
            <div><dt className="text-xs text-foreground-500">Checklist</dt><dd>All {sub.topics.length} topics confirmed (initials {form.initials}); CCTV acknowledged</dd></div>
            {(["publications", "events"] as const).map((k) => <div key={k}><dt className="text-xs text-foreground-500">Media consent: {choiceLabel(k)}</dt>
              <dd data-testid={`induction-media-${k}`}>{sub.media[k] ? "Yes" : "No"}{signedMedia![k] && !sub.media[k] ? " (withdrawn)" : ""}
                {sub.media[k] ? <button type="button" className="ml-2 text-xs font-semibold text-primary-700 underline" onClick={() => setWithdraw({ choice: k, noticeOn: form.today, note: "" })}>Record withdrawal</button> : null}</dd></div>)}
          </dl>
          {sub.mediaLog.length ? <ul className="mt-2 text-xs text-foreground-600">{sub.mediaLog.map((l, i) => <li key={i}>{choiceLabel(l.choice as "publications" | "events")}: withdrawn on written notice of {auDate(l.noticeOn)}, recorded by {l.by || "staff"}{l.note ? ` (${l.note})` : ""}</li>)}</ul> : null}
          {withdraw ? <div className="mt-3 grid gap-2 rounded-md border border-background-300 p-3 sm:grid-cols-3">
            <p className="text-sm font-semibold sm:col-span-3">Withdraw consent: {choiceLabel(withdraw.choice)}</p>
            <div><label className={LABEL} htmlFor="withdraw-on">Date of the written notice</label><input id="withdraw-on" type="date" max={form.today} min={sub.signedOn} className={INPUT} value={withdraw.noticeOn} onChange={(e) => setWithdraw({ ...withdraw, noticeOn: e.target.value })} /></div>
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
            <span className="min-w-0 flex-1 truncate">{d.title} <span className="text-xs text-foreground-500">{new Date(d.createdAt).toLocaleString("en-AU")}</span></span>
            <button type="button" className="text-xs font-semibold text-primary-700 underline" onClick={() => void openQualificationDocument(d.id).catch((e) => setError(e instanceof Error ? e.message : String(e)))}>Open</button>
          </li>)}</ul>
        </section>

        <section className={CARD} data-testid="induction-office-use">
          <h4 className="text-sm font-semibold text-foreground-900">Office use only</h4>
          <p className="text-xs text-foreground-600">Saving stamps these into a new stored copy of the form (revision {sub.revision + 1}); earlier copies are kept.{sub.office.updatedBy ? ` Last saved by ${sub.office.updatedBy}.` : ""}</p>
          <div className="mt-2 grid gap-2 sm:grid-cols-4">
            <div className="sm:col-span-2"><label className={LABEL} htmlFor="office-sms-by">Updated in SMS by</label><input id="office-sms-by" maxLength={120} className={INPUT} value={office.smsBy ?? ""} onChange={(e) => setOffice({ ...office, smsBy: e.target.value })} /></div>
            <div className="sm:col-span-2"><label className={LABEL} htmlFor="office-sms-on">Date</label><input id="office-sms-on" type="date" min={sub.signedOn} max={form.today} className={INPUT} value={office.smsOn ?? ""} onChange={(e) => setOffice({ ...office, smsOn: e.target.value })} /></div>
            <div className="sm:col-span-2"><label className={LABEL} htmlFor="office-prisms-by">Updated in PRISMS by</label><input id="office-prisms-by" maxLength={120} className={INPUT} value={office.prismsBy ?? ""} onChange={(e) => setOffice({ ...office, prismsBy: e.target.value })} /></div>
            <div className="sm:col-span-2"><label className={LABEL} htmlFor="office-prisms-on">Date</label><input id="office-prisms-on" type="date" min={sub.signedOn} max={form.today} className={INPUT} value={office.prismsOn ?? ""} onChange={(e) => setOffice({ ...office, prismsOn: e.target.value })} /></div>
          </div>
          <button type="button" className={`${BTN} mt-3 border-primary-600 bg-primary-600 text-white`} disabled={!!busy} onClick={() => void saveOffice()} data-testid="induction-office-save">
            {busy === "office" ? <i className="ri-loader-4-line animate-spin" aria-hidden="true" /> : <i className="ri-save-line" aria-hidden="true" />}Save office use</button>
        </section>
      </> : null}
      {editing ? <InductionTemplateDrawer onClose={() => setEditing(false)} /> : null}
    </div>
  );
}
