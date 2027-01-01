// INDUCTION-COMPLETES (owner 2026-12-16): Student details › Documents starts with the student's forms, read-only: each submitted
// Enrollment Form (the signed application PDF, View / Download, with its signing date) and, once the induction is done, the stored
// induction forms (signed / completed in person, with their dates; they open in the record drawer over this screen).
// rule-policy: technical induction-completes 2026-12-16 owner (INDUCTION-COMPLETES): a read-only list; the database decides what is listed.
import { rtoZone } from "@/lib/brandText";
import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { useDataChanged } from "@/lib/liveData";
import { studentFormDocuments, type StudentFormDocuments } from "@/lib/induction";
import { getApplication } from "@/pages/agency/lib/portalApplications";
import type { ApplicationDetail } from "@/pages/agency/lib/portalApplications";
import SignedApplicationCard from "@/pages/agency/components/SignedApplicationCard";
import { openQualificationDocument } from "@/lib/qualification";

const day = (v: string | null | undefined) => (v ? new Date(v).toLocaleDateString("en-AU", { day: "numeric", month: "short", year: "numeric", timeZone: rtoZone() }) : "—");

export default function StudentFormsSection({ studentId }: { studentId: string }) {
  const [data, setData] = useState<StudentFormDocuments | null>(null);
  const [apps, setApps] = useState<ApplicationDetail[]>([]);
  const [error, setError] = useState("");
  const load = useCallback(async () => {
    try {
      const d = await studentFormDocuments(studentId);
      setData(d);
      const details = await Promise.all(d.applications.map((a) => getApplication(a.id, false).catch(() => null)));
      setApps(details.filter((x): x is ApplicationDetail => !!x));
      setError("");
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
  }, [studentId]);
  useEffect(() => { void load(); }, [load]);
  useDataChanged(load);

  if (error) return <p role="alert" className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>;
  const plans = data?.plans ?? [];
  if (!data || (!data.applications.length && !data.inductions.length && !plans.length)) return null;
  return <section className="rounded-xl border border-background-200 bg-white p-4" data-testid="student-forms">
    <h2 className="font-heading text-base font-semibold text-foreground-900">Forms</h2>
    <p className="text-xs text-foreground-600">The submitted Enrollment Form, the signed induction form and the payment and training plans sent to the student. Read-only.</p>
    <div className="mt-3 space-y-3">
      {data.applications.map((a) => {
        const detail = apps.find((x) => x.id === a.id);
        return <div key={a.id} data-testid="student-form-application">
          <p className="text-sm font-semibold text-foreground-900">Enrollment Form {a.reference ?? ""} <span className="font-normal text-foreground-600">· {a.label}{a.submittedAt ? ` · submitted ${day(a.submittedAt)}` : ""}</span></p>
          {detail ? <SignedApplicationCard application={detail} /> : null}
        </div>;
      })}
      {data.inductions.length ? <div data-testid="student-form-inductions">
        <p className="text-sm font-semibold text-foreground-900">Induction</p>
        <ul className="mt-1 space-y-1">{data.inductions.map((d) => <li key={d.id} className="flex flex-wrap items-center gap-2 text-sm">
          <i className="ri-file-pdf-2-line text-red-700" aria-hidden="true" />
          <span className="flex-1">{d.title} <span className="text-foreground-600">· {day(d.createdAt)}{d.reference ? ` · ${d.reference}` : ""}</span></span>
          <Link className="rounded-md border border-background-300 px-2 py-0.5 text-xs font-semibold hover:bg-background-100" to={`/admin/inductions/document/${d.id}`} data-testid="student-form-induction-view">View / Download</Link>
        </li>)}</ul>
      </div> : null}
      {/* INDUCTION-SETUP-COMPLETE: the payment plan and training plan PDFs, every version */}
      {plans.length ? <div data-testid="student-form-plans">
        <p className="text-sm font-semibold text-foreground-900">Payment and training plans</p>
        <ul className="mt-1 space-y-1">{plans.map((d) => <li key={d.id} className="flex flex-wrap items-center gap-2 text-sm" data-testid="student-form-plan" data-kind={d.kind}>
          <i className="ri-file-pdf-2-line text-red-700" aria-hidden="true" />
          <span className="flex-1">{d.title} <span className="text-foreground-600">· {day(d.createdAt)}</span></span>
          <button type="button" className="rounded-md border border-background-300 px-2 py-0.5 text-xs font-semibold hover:bg-background-100" onClick={() => void openQualificationDocument(d.id)} data-testid="student-form-plan-download">Download</button>
        </li>)}</ul>
      </div> : null}
    </div>
  </section>;
}
