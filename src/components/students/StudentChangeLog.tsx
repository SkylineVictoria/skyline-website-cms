import { brandText } from "@/lib/brandText";
import { useEffect, useState } from "react";
import { supabase } from "@/pages/admin/lib/supabase";
import { useDataVersion } from "@/lib/liveData";

/** One row of public.student_change_log: a change to the student's details, or a scanned document that differed from a locked detail. */
interface LogRow {
  kind: "change" | "flag";
  at: string;
  field: string;
  old: string | null;
  new: string | null;
  role: string;
  who: string;
  application: string | null;
  resolved?: boolean;
}

const LABELS: Record<string, string> = {
  title: "Title", first_name: "First name", middle_name: "Middle name", last_name: "Last name", preferred_name: "Preferred name", gender: "Gender",
  dob: "Date of birth", birth_city: "City of birth", place_of_birth: "City of birth", birth_country: "Country of birth", nationality: "Nationality",
  citizenship: "Citizenship", alternative_email: "Alternative email", mobile: "Mobile", phone: "Phone", address_type: "Address type", au_building: "Building",
  au_unit: "Unit", au_line2: "Unit, level or building", au_street: "Street", au_suburb: "Suburb", au_state: "State", au_zip: "Postcode", ec_name: "Emergency contact", ec_relationship: "Emergency contact relationship",
  ec_phone: "Emergency contact phone", ec_email: "Emergency contact email",
};
const ROLES: Record<string, string> = { staff: brandText("SLIT staff"), student: "Student", agent: "Agent", agency_admin: "Agency admin", system: "System" };
const label = (k: string) => LABELS[k] ?? k.replace(/_/g, " ").replace(/^./, (c) => c.toUpperCase());
const when = (at: string) => new Date(at).toLocaleString("en-AU", { timeZone: "Australia/Melbourne", dateStyle: "medium", timeStyle: "short" });

/**
 * APPLICATION-IDENTITY-LOCK (owner 2026-12-22): the student's change history for SLIT staff: every change to their details from the profile,
 * the induction form, an application or the system (detail, old and new value, who, role, when, the application), each logged once, and the
 * scanned documents that differed from a locked identity detail (flagged; the record kept its value).
 */
export default function StudentChangeLog({ studentId }: { studentId: string }) {
  const version = useDataVersion();
  const [rows, setRows] = useState<LogRow[] | null>(null);
  const [error, setError] = useState("");
  const [open, setOpen] = useState(false);
  useEffect(() => {
    let live = true;
    void supabase.rpc("student_change_log", { p_student: studentId }).then(({ data, error: e }) => {
      if (!live) return;
      if (e) { setError(e.message); return; }
      setError(""); setRows((data ?? []) as LogRow[]);
    });
    return () => { live = false; };
  }, [studentId, version]);
  const flags = rows?.filter((r) => r.kind === "flag" && !r.resolved).length ?? 0;
  return <section className="mb-4 rounded-xl border border-background-200 bg-background-50" data-testid="student-change-log">
    <button type="button" onClick={() => setOpen((o) => !o)} className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left" aria-expanded={open}>
      <span className="flex items-center gap-2 font-heading text-sm font-semibold text-foreground-950"><i className="ri-history-line" aria-hidden="true" />Change history of the student&rsquo;s details</span>
      <span className="flex items-center gap-2 text-xs text-foreground-600">
        {flags ? <span className="rounded-full bg-amber-100 px-2 py-0.5 font-semibold text-amber-900" data-testid="change-log-flags">{flags} document difference{flags === 1 ? "" : "s"}</span> : null}
        {rows ? `${rows.length} entr${rows.length === 1 ? "y" : "ies"}` : ""}<i className={open ? "ri-arrow-up-s-line" : "ri-arrow-down-s-line"} aria-hidden="true" />
      </span>
    </button>
    {open ? <div className="border-t border-background-200 px-4 py-3">
      {error ? <p role="alert" className="text-sm text-red-700">{error}</p>
        : !rows ? <p className="text-sm text-foreground-500">Loading…</p>
        : !rows.length ? <p className="text-sm text-foreground-500">No changes recorded yet.</p>
        : <div className="overflow-x-auto"><table className="w-full min-w-[42rem] text-left text-xs">
          <thead className="text-foreground-500"><tr><th className="py-1 pr-3 font-semibold">When</th><th className="py-1 pr-3 font-semibold">Detail</th><th className="py-1 pr-3 font-semibold">Old</th>
            <th className="py-1 pr-3 font-semibold">New</th><th className="py-1 pr-3 font-semibold">Who</th><th className="py-1 font-semibold">Application</th></tr></thead>
          <tbody>{rows.map((r, i) => <tr key={`${r.at}-${r.field}-${i}`} className="border-t border-background-200 align-top text-foreground-800">
            <td className="whitespace-nowrap py-1.5 pr-3">{when(r.at)}</td>
            <td className="py-1.5 pr-3">{label(r.field)}{r.kind === "flag" ? <span className="ml-1.5 rounded bg-amber-100 px-1.5 py-0.5 text-2xs font-semibold text-amber-900">Scanned document differs{r.resolved ? " (resolved)" : ""}</span> : null}</td>
            <td className="break-words py-1.5 pr-3">{r.old || "—"}</td>
            <td className="break-words py-1.5 pr-3">{r.new || "—"}{r.kind === "flag" ? <span className="block text-2xs text-foreground-500">Not saved: the record kept its value</span> : null}</td>
            <td className="py-1.5 pr-3">{r.who}<span className="block text-2xs text-foreground-500">{ROLES[r.role] ?? r.role}</span></td>
            <td className="py-1.5">{r.application ?? "—"}</td>
          </tr>)}</tbody>
        </table></div>}
    </div> : null}
  </section>;
}
