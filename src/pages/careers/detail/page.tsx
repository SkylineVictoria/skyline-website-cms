// WEBSITE-REMAINING (owner, 2027-01-02: "everything must be controlled by cms"; "types of position too"): one position, in the
// website's look. The position's facts come from the job post (Staff, Job posts); every heading and line is site wording of the CMS.
// rule-policy: technical website-remaining 2027-01-02 owner (WEBSITE-REMAINING): drawing and steps; wording from the database, limits checked by the server; no configurable value.
import { useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import Seo from "@/components/feature/Seo";
import { jobApplyPath } from "@/lib/jobs";
import { getJob, type Job } from "@/lib/jobsApi";
import { BTN_MAIN, formatDay, HEADING, LINK, useSiteText, WRAP } from "@/components/website/siteKit";

/** One job post: its facts, the description, and the Apply button (a closed post says so instead). */
export default function CareerDetailPage() {
  const { id = "" } = useParams();
  const t = useSiteText();
  const [job, setJob] = useState<Job | null | undefined>(undefined);
  useEffect(() => {
    let live = true;
    getJob(id).then((row) => { if (live) setJob(row); }, () => { if (live) setJob(null); });
    return () => { live = false; };
  }, [id]);
  if (job === undefined) return null;
  // rule-policy: technical website-remaining 2027-01-02 owner (WEBSITE-REMAINING): drawing and steps; wording from the database, limits checked by the server (fixed rules WEBSITE-REMAINING); no configurable value.
  if (!job) return t("job.missing") ? <div className={`${WRAP} py-16 text-[var(--w-muted-text)]`} role="status">{t("job.missing")}</div> : null;
  const facts: [string, string][] = ([
    [t("job.role"), job.role ?? ""], [t("job.type"), t(`jobs.type.${job.employmentType}`)], [t("job.department"), job.department ?? ""], [t("job.location"), job.location],
    [t("job.pay"), job.salary], [t("job.vacancies"), job.vacancies && job.vacancies > 1 ? String(job.vacancies) : ""], [t("jobs.closes"), job.closesOn ? formatDay(job.closesOn) : ""],
  ] as [string, string][]).filter(([label, value]) => label && value);
  return (
    <>
      <Seo title={job.title} description={job.description.slice(0, 160)} path={`/careers/${id}`} />
      <section className="bg-[var(--w-soft-bg)]">
        <div className={`${WRAP} flex flex-col gap-4 py-10 sm:py-12`}>
          {t("job.back") ? <Link to="/careers" className={`${LINK} self-start text-sm`}>{t("job.back")}</Link> : null}
          <h1 className={`${HEADING} text-4xl font-bold leading-[1.08] sm:text-5xl`}>{job.title}</h1>
          {facts.length ? (
            // rule-policy: technical website-remaining 2027-01-02 owner (WEBSITE-REMAINING): drawing and steps; wording from the database, limits checked by the server (fixed rules WEBSITE-REMAINING); no configurable value.
            <dl className="grid gap-3 pt-2 [grid-template-columns:repeat(auto-fit,minmax(160px,1fr))]" data-testid="job-facts">
              {facts.map(([label, value]) => <div key={label} className="rounded-[var(--w-radius)] border border-[var(--w-border)] bg-[var(--w-page-bg)] p-4"><dt className="text-sm text-[var(--w-muted-text)]">{label}</dt><dd className="font-semibold text-[var(--w-text)]">{value}</dd></div>)}
            </dl>
          ) : null}
        </div>
      </section>
      <section className="bg-[var(--w-page-bg)]">
        <div className={`${WRAP} flex flex-wrap items-start gap-10 py-12`}>
          <article className="flex min-w-0 flex-[999_1_520px] flex-col gap-3">
            {t("job.about") ? <h2 className={`${HEADING} text-2xl font-semibold`}>{t("job.about")}</h2> : null}
            <div className="whitespace-pre-line text-lg leading-relaxed text-[var(--w-muted-text)]">{job.description}</div>
          </article>
          <aside className="flex min-w-0 flex-[1_1_300px] flex-col gap-4 rounded-[var(--w-radius)] border border-[var(--w-border)] p-6">
            {/* // rule-policy: technical website-remaining 2027-01-02 owner (WEBSITE-REMAINING): drawing and steps; wording from the database, limits checked by the server (fixed rules WEBSITE-REMAINING); no configurable value. */}
            {job.status === "open"
              ? (t("job.apply") ? <Link to={jobApplyPath(job.id)} className={BTN_MAIN} data-testid="job-apply">{t("job.apply")}</Link> : null)
              : (t("job.closed") ? <p className="rounded-[var(--w-radius)] bg-[var(--w-soft-bg)] px-4 py-3 text-center font-semibold text-[var(--w-text)]" data-testid="job-closed">{t("job.closed")}</p> : null)}
            {/* // rule-policy: technical website-remaining 2027-01-02 owner (WEBSITE-REMAINING): drawing and steps; wording from the database, limits checked by the server (fixed rules WEBSITE-REMAINING); no configurable value. */}
            {job.status === "open" && t("job.apply_note") ? <p className="text-sm text-[var(--w-muted-text)]">{t("job.apply_note")}</p> : null}
          </aside>
        </div>
      </section>
    </>
  );
}
