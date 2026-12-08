import type { ReactNode } from "react";
import type { UsiSent, UsiState } from "@/lib/usi";
import { USI_NAME_HINTS, usiCheckedFields, usiMismatchText } from "@/lib/usiCheck";

/**
 * USI-MISMATCH-DETAIL (owner 2026-12-08): what one USI check compared. The Registry's VerifyUSI returns only Match / NoMatch per field and
 * never its own name or date of birth, so each row shows the value we sent (our own application data, shown to the student and the agent
 * too) with the Registry's answer. A mismatch says which field and how to fix it; a failed name adds the Registry's name rules.
 */
export default function UsiCheckRows({ matches, sent, mismatch = false, isStudent = false, children }: {
  matches: UsiState["matches"];
  sent: UsiSent | null | undefined;
  /** The check's outcome was a mismatch: the sentence naming the field, and the name rules under a failed name. */
  mismatch?: boolean;
  isStudent?: boolean;
  /** Under the rows (the wizard puts the fields to correct and Verify again here). */
  children?: ReactNode;
}) {
  const fields = usiCheckedFields(matches, sent);
  if (!fields.length) return null;
  const nameFailed = fields.some((f) => f.key !== "dateOfBirth" && f.match === "NoMatch");
  return (
    <div className="space-y-2" data-testid="usi-check-rows">
      {mismatch ? <p className="font-medium" data-testid="usi-mismatch-message">{usiMismatchText(fields, isStudent)}</p> : null}
      <ul className="space-y-0.5">
        {fields.map((f) => {
          const ok = f.match === "Match";
          return (
            <li key={f.key} className="flex items-start gap-1.5" data-testid={`usi-check-row-${f.key}`} data-match={f.match ?? ""}>
              <i className={`${f.match == null ? "ri-subtract-line text-foreground-400" : ok ? "ri-checkbox-circle-fill text-emerald-600" : "ri-close-circle-fill text-red-600"} mt-px text-base leading-none`} aria-hidden="true" />
              <span>
                <span className="sr-only">{f.match == null ? "Not checked: " : ok ? "Matches: " : "Does not match: "}</span>
                {f.label}{f.value ? <>: <strong className="font-semibold">{f.value}</strong></> : null}
                {" "}— {f.match == null ? "not checked" : ok ? "matches" : "does not match the USI record"}
              </span>
            </li>
          );
        })}
      </ul>
      {mismatch && nameFailed ? (
        <ul className="list-disc space-y-0.5 pl-5 text-xs" data-testid="usi-name-hints">
          {USI_NAME_HINTS.map((h) => <li key={h}>{h}</li>)}
        </ul>
      ) : null}
      {children}
    </div>
  );
}
