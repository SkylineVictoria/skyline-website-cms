import { Link } from "react-router-dom";

/** The courses still being set up, each only as a link into its setup wizard. */
export default function UnfinishedSetup({ courses }: { courses: { id: string; code: string }[] }) {
  if (!courses.length) return null;
  return (
    <section className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">
      <p className="font-semibold">Setup not finished: these courses open only in their setup wizard.</p>
      <ul className="mt-2 flex flex-wrap gap-2">{courses.map((c) => <li key={c.id}>
        <Link to={`/admin/lms/courses?course=${encodeURIComponent(c.id)}&setup=1`}
          className="inline-flex items-center gap-1 rounded-md bg-primary-600 px-2.5 py-1 text-xs font-semibold text-white hover:bg-primary-700">
          Continue {c.code} setup <i className="ri-arrow-right-line" aria-hidden="true" /></Link></li>)}</ul>
    </section>
  );
}
