// INDUCTION-DRAWER (owner 2026-12-15): Students › "Induction (n)": n = students Awaiting induction; greyed out with "No students waiting"
// at 0 (unless a session is running, which it then opens). It opens the Induction drawer over this screen (/admin/inductions).
// rule-policy: technical induction-drawer 2026-12-15 owner (INDUCTION-DRAWER): a count and a link only; no configurable value.
import { useCallback, useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useDataChanged } from "@/lib/liveData";
import { inductionOverview } from "@/lib/induction";
import { useRecordDrawerClosed } from "@/router/recordDrawerCore";

export default function InductionButton() {
  const navigate = useNavigate();
  const [state, setState] = useState<{ waiting: number; running: boolean } | null>(null);
  const load = useCallback(() => inductionOverview().then((d) => setState({ waiting: d.awaiting.length, running: d.sessions.some((s) => s.open) }), () => setState(null)), []);
  useEffect(() => { void load(); }, [load]);
  useDataChanged(load);
  useRecordDrawerClosed(() => void load());
  const off = !!state && state.waiting === 0 && !state.running;
  return <button type="button" disabled={!state || off} onClick={() => navigate("/admin/inductions")} data-testid="students-induction"
    title={off ? "No students waiting" : state?.running ? "A session is running: open it" : "Students ready for induction"}
    className="inline-flex items-center gap-1.5 rounded-full border border-primary-300 bg-primary-50 px-3 py-1.5 text-sm font-semibold text-primary-800 hover:bg-primary-100 disabled:cursor-not-allowed disabled:border-background-300 disabled:bg-background-100 disabled:text-foreground-500">
    <i className="ri-qr-code-line" aria-hidden="true" />Induction
    <span className="tabular-nums" data-testid="students-induction-count">({state ? state.waiting : "–"})</span>
    {state?.running ? <span className="rounded-full bg-green-600 px-1.5 text-2xs text-white">Live</span> : null}
    {off ? <span className="text-xs font-normal">· No students waiting</span> : null}
  </button>;
}
