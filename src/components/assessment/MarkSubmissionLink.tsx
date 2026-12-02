import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { markAccess, markingPath, type MarkAccess } from "@/lib/assessment/markAccess";

/**
 * MARK-FROM-ADMIN (owner 2026-12-02): "Mark this submission" from an admin screen, opening the attempt in marking as the signed-in staff
 * member; shown only to someone the server lets mark it, everyone else gets the reason instead of a button that errors.
 */
export default function MarkSubmissionLink({ attemptId, state }: { attemptId: string; state: string }) {
  const [access, setAccess] = useState<MarkAccess | null>(null);
  useEffect(() => { let off = false; setAccess(null); void markAccess(attemptId).then((a) => { if (!off) setAccess(a); }); return () => { off = true; }; }, [attemptId]);
  if (state === "draft" || state === "void" || !access) return null;
  const toMark = state === "submitted" || state === "marking";
  if (access.kind === "no") return <p className="rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900" role="status" data-testid="mark-not-allowed">{access.message}</p>;
  return <div className="flex flex-wrap items-center gap-2 rounded-md border border-primary-200 bg-primary-50 p-2 text-sm">
    <Link to={markingPath(attemptId)} data-testid="mark-submission"
      className="inline-flex items-center gap-1.5 rounded-md bg-primary-600 px-3 py-1.5 font-semibold text-white hover:bg-primary-700">
      <i className="ri-edit-box-line" aria-hidden="true" />{toMark ? "Mark this submission" : "Open the marking"}</Link>
    <span className="text-foreground-700">{toMark ? "Marks, assessor sign-off and the unit result are recorded under your own staff profile." : "Sign-off and the unit result, recorded under your own staff profile."}</span>
  </div>;
}
