// PAYMENT-PLAN-ROWS (owner 2026-12-09): the calculator of a student plan's rows (draft editor and Propose change): "Calculate by" amount or
// number of instalments through student_payment_plan_admin 'recalculate' (nothing saved; paid rows stay), live as the inputs change, until
// a row is edited by hand (then "Custom" until Recalculate).
import { useCallback, useEffect, useRef, useState, type Dispatch, type SetStateAction } from "react";
import { recalculatePlan, type RecalcResult, type StaffPlan } from "@/lib/studentPayments";
import type { CalcBasis } from "../PlanCalcBar";
import { byDate, commonAmount, rowsFromRecalc, type Row } from "./rows";
import { centsToInput, errorText, parseMoney } from "./format";

/** saved: the rows as the plan has them; calculated: laid out by the calculator; custom: edited by hand since. */
export type CalcState = "saved" | "calculated" | "custom";

export function usePlanCalc(plan: StaffPlan, initial: Row[], setRows: Dispatch<SetStateAction<Row[]>>, keepExcluded: boolean) {
  const [state, setState] = useState<CalcState>("saved");
  const [basis, setBasis] = useState<CalcBasis>("amount");
  const [amount, setAmount] = useState(() => { const c = commonAmount(initial); return c != null ? centsToInput(c) : ""; });
  const [count, setCount] = useState(() => { const n = initial.filter((r) => !r.excluded).length; return n ? String(n) : ""; });
  const [result, setResult] = useState<RecalcResult | null>(null);
  const [busy, setBusy] = useState(false); const [error, setError] = useState("");
  const latest = useRef(0); const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);

  const calculate = useCallback(async (b: CalcBasis, amountText: string, countText: string) => {
    clearTimeout(timer.current);
    const value = b === "amount" ? parseMoney(amountText) : Number(countText);
    if (b === "amount" ? !value || value <= 0 : !Number.isInteger(value) || value < 1) {
      setError(b === "amount" ? "Enter the amount per instalment (more than $0)." : "Enter the number of instalments (1 or more)."); return;
    }
    const mine = ++latest.current; setBusy(true); setError("");
    try {
      const res = await recalculatePlan(plan.id, b, value as number);
      if (mine !== latest.current) return;
      const next = rowsFromRecalc(res, plan.instalments);
      const ids = new Set(next.map((r) => r.id).filter(Boolean));
      setRows((rs) => byDate([...next, ...(keepExcluded ? rs.filter((r) => r.excluded && r.id && !ids.has(r.id)) : [])]));
      setResult(res); setState("calculated");
    } catch (e) { if (mine === latest.current) setError(errorText(e, "The instalments could not be calculated.")); } finally { if (mine === latest.current) setBusy(false); }
  }, [plan, setRows, keepExcluded]);

  const later = (b: CalcBasis, a: string, c: string) => {
    if (state === "custom") return;
    clearTimeout(timer.current);
    timer.current = setTimeout(() => void calculate(b, a, c), 450);
  };
  return {
    state, result, busy, error,
    /** A row edited by hand: the plan is Custom until it is recalculated. */
    markCustom: () => { clearTimeout(timer.current); latest.current += 1; setBusy(false); setState("custom"); },
    bar: {
      basis, custom: state === "custom", amount, count, busy, error, roundTo: result?.roundTo ?? null,
      onAmount: (v: string) => { setAmount(v); later(basis, v, count); },
      onCount: (v: string) => { setCount(v); later(basis, amount, v); },
      onCalculate: (b: CalcBasis) => { setBasis(b); void calculate(b, amount, count); },
    },
  };
}
