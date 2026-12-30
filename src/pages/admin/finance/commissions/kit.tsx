/* eslint-disable react-refresh/only-export-components -- shared kit: components plus their small helpers in one file (ACM) */
// ACM (SLIT-ACM-001..009, client 2026-12-10): the small pieces every Commissions screen shares (CMS and agency portal): a loader that loads
// again in place after any write, an inline action form (fields -> one RPC, the database's message shown as it is, the two-step sign-in
// panel when the action needs it), a table, tiles and pills.
// rule-policy: technical acm-ui 2026-12-10 client (ACM): display of database values; the database enforces every rule.
import { rtoZone } from "@/lib/brandText";
import { useCallback, useEffect, useState, type ReactNode } from "react";
import { Badge, Button, Card, Field, Select, StatCard, TextArea, TextInput } from "@/pages/admin/components/ui";
import { useDataChanged } from "@/lib/liveData";
import { acm, isMfaError, statusOf, type Json } from "@/lib/acm";
import MfaStepUp from "@/components/MfaStepUp";

type Tone = "primary" | "accent" | "secondary" | "success" | "muted" | "warn";
export const errText = (e: unknown) => (e instanceof Error && e.message ? e.message : "That did not work.");

/** Loads one read RPC; loads again in place after any write anywhere (useDataChanged), keeping what is shown meanwhile. */
export function useAcm<T = Json>(fn: string | null, args: Json = {}, deps: unknown[] = []) {
  const [data, setData] = useState<T | null>(null); const [error, setError] = useState("");
  const key = JSON.stringify(args);
  const load = useCallback(async () => {
    if (!fn) return;
    try { setData(await acm<T>(fn, JSON.parse(key) as Json)); setError(""); } catch (e) { setError(errText(e)); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fn, key, ...deps]);
  useEffect(() => { void load(); }, [load]);
  useDataChanged(load);
  return { data, error, reload: load };
}

export function Pill({ map, value }: { map: Record<string, { label: string; tone: Tone }>; value: unknown }) {
  const s = statusOf(map, value); return <Badge tone={s.tone}>{s.label}</Badge>;
}
export function ErrorBox({ text }: { text: string }) {
  return text ? <p role="alert" className="rounded border border-red-300 bg-red-50 p-3 text-sm text-red-700">{text}</p> : null;
}
export function Note({ children, tone = "info" }: { children: ReactNode; tone?: "info" | "warn" }) {
  return <div role="status" className={`rounded border p-3 text-sm ${tone === "warn" ? "border-amber-300 bg-amber-50 text-amber-950" : "border-sky-200 bg-sky-50 text-sky-950"}`}>{children}</div>;
}
// ACM-UI-CLEANUP (owner 2026-12-11): sections are the app's Card with the student / application drawers' heading; tiles are its StatCard.
export function Box({ title, children, actions, testId }: { title: string; children: ReactNode; actions?: ReactNode; testId?: string }) {
  return <section data-testid={testId}><Card className="min-w-0 space-y-3 p-5">
    <div className="flex flex-wrap items-center gap-2"><h2 className="flex-1 font-heading text-base font-semibold text-foreground-900">{title}</h2>{actions}</div>{children}</Card></section>;
}
export interface Tile { label: string; value: ReactNode; hint?: string; icon?: string; onOpen?: () => void; testId?: string; title?: string }
/** Small stat tiles (StatCard, as on the other dashboards); a tile with onOpen opens what it counts. */
export function StatTiles({ items }: { items: Tile[] }) {
  return <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">{items.map((t) => {
    const card = <StatCard label={t.label} value={t.value == null || t.value === "" ? "—" : (t.value as string | number)} icon={t.icon ?? "ri-bar-chart-2-line"} hint={t.hint} />;
    return t.onOpen ? <button key={t.label} type="button" onClick={t.onOpen} title={t.title} data-testid={t.testId}
      className="h-full cursor-pointer rounded-card text-left [&>*]:h-full transition-shadow hover:shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-300">{card}</button>
      : <div key={t.label} data-testid={t.testId} className="h-full [&>*]:h-full">{card}</div>;
  })}</div>;
}
export function Tiles({ items }: { items: [string, ReactNode, string?][] }) {
  return <StatTiles items={items.map(([label, value, hint]) => ({ label, value, hint }))} />;
}
/** One short line, and at most one action, when a section has nothing yet. */
export function Empty({ text, action, testId }: { text: string; action?: ReactNode; testId?: string }) {
  return <div className="flex flex-wrap items-center gap-3" data-testid={testId}><p className="text-sm text-foreground-500">{text}</p>{action}</div>;
}
export function Details({ items }: { items: [string, ReactNode][] }) {
  return <dl className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-2">{items.map(([k, v]) => <div key={k}>
    <dt className="text-xs font-semibold uppercase tracking-wide text-foreground-500">{k}</dt><dd className="mt-0.5 whitespace-pre-line break-words text-foreground-900">{v === null || v === undefined || v === "" ? "—" : v}</dd></div>)}</dl>;
}

export interface Col<R> { label: string; render: (row: R) => ReactNode; className?: string }
/** A table; a row with onOpen opens its drawer over the screen. */
 
export function Grid<R = Record<string, any>>({ rows, cols, onOpen, empty = "Nothing here yet.", testId, rowKey }: { rows: R[] | null | undefined; cols: Col<R>[]; onOpen?: (row: R) => void;
  empty?: string; testId?: string; rowKey?: (row: R, i: number) => string }) {
  if (!rows) return <p className="text-sm text-foreground-500">Loading…</p>;
  if (!rows.length) return <p className="text-sm text-foreground-500" data-testid={testId}>{empty}</p>;
  return <div className="overflow-x-auto rounded-md border border-background-300"><table className="w-full min-w-[720px] text-left text-sm" data-testid={testId}>
    <thead className="bg-background-100 text-xs text-foreground-600"><tr>{cols.map((c) => <th key={c.label} className="px-3 py-2">{c.label}</th>)}</tr></thead>
    <tbody>{rows.map((r, i) => <tr key={rowKey ? rowKey(r, i) : String((r as { id?: string }).id ?? i)} onClick={onOpen ? () => onOpen(r) : undefined}
      className={`border-t border-background-200 ${onOpen ? "cursor-pointer hover:bg-background-100" : ""}`} data-testid={testId ? `${testId}-row` : undefined}>
      {cols.map((c) => <td key={c.label} className={`px-3 py-2 align-top ${c.className ?? ""}`}>{c.render(r)}</td>)}</tr>)}</tbody></table></div>;
}

/** choice = a segmented toggle (one of `options`), e.g. the F04's GST answer next to the Tuition %. */
export type FieldSpec = { key: string; label: string; type?: "text" | "textarea" | "date" | "number" | "select" | "checkbox" | "file" | "choice"; options?: [string, string][]; required?: boolean;
  hint?: string; placeholder?: string; initial?: string | boolean };
export type Values = Record<string, string | boolean | File | null>;
const initialValues = (fields: FieldSpec[]): Values => Object.fromEntries(fields.map((f) => [f.key, f.initial ?? (f.type === "checkbox" ? false : f.type === "file" ? null
  : f.type === "select" ? f.options?.[0]?.[0] ?? "" : "")]));

/** One action: the button opens its short form in place; Confirm runs it. A greyed button says why (disabledWhy). */
export function ActionForm({ label, icon, variant = "outline", fields = [], disabledWhy, onRun, testId, intro, confirmLabel, done }: {
  label: string; icon?: string; variant?: "primary" | "outline" | "danger"; fields?: FieldSpec[]; disabledWhy?: string | null; intro?: ReactNode;
  onRun: (v: Values) => Promise<unknown>; testId?: string; confirmLabel?: string; done?: (result: unknown) => ReactNode;
}) {
  const [open, setOpen] = useState(false); const [v, setV] = useState<Values>(() => initialValues(fields));
  const [busy, setBusy] = useState(false); const [error, setError] = useState(""); const [mfa, setMfa] = useState(false); const [result, setResult] = useState<ReactNode>(null);
  const missing = fields.filter((f) => f.required && f.type !== "checkbox" && (f.type === "file" ? !(v[f.key] instanceof File) : !String(v[f.key] ?? "").trim())).map((f) => f.label);
  const run = async () => {
    setBusy(true); setError(""); setMfa(false);
    try { const r = await onRun(v); setResult(done ? done(r) : null); setOpen(false); setV(initialValues(fields)); }
    catch (e) { if (isMfaError(e)) setMfa(true); setError(errText(e)); } finally { setBusy(false); }
  };
  if (!fields.length && !intro && !open) {
    return <span className="inline-flex flex-col gap-1">
      <Button size="sm" variant={variant} icon={icon} disabled={busy || Boolean(disabledWhy)} title={disabledWhy ?? undefined} onClick={() => void run()} data-testid={testId}>{busy ? "Working…" : label}</Button>
      {disabledWhy ? <span className="max-w-xs text-xs text-foreground-500">{disabledWhy}</span> : null}
      {error ? <span role="alert" className="max-w-xs text-xs text-red-700">{error}</span> : null}{mfa ? <MfaStepUp compact /> : null}{result}
    </span>;
  }
  if (!open) return <span className="inline-flex flex-col gap-1">
    <Button size="sm" variant={variant} icon={icon} disabled={Boolean(disabledWhy)} title={disabledWhy ?? undefined} onClick={() => setOpen(true)} data-testid={testId}>{label}</Button>
    {disabledWhy ? <span className="max-w-xs text-xs text-foreground-500">{disabledWhy}</span> : null}{result}
  </span>;
  return <div className="w-full space-y-2 rounded-md border border-background-300 bg-white p-3" data-testid={testId ? `${testId}-form` : undefined}>
    <p className="text-sm font-semibold">{label}</p>
    {intro ? <div className="text-sm text-foreground-700">{intro}</div> : null}
    <div className="grid gap-2 sm:grid-cols-2">{fields.map((f) => {
      const set = (val: string | boolean | File | null) => setV((o) => ({ ...o, [f.key]: val }));
      const tid = testId ? `${testId}-${f.key}` : undefined;
      if (f.type === "checkbox") return <label key={f.key} className="flex items-start gap-2 text-sm sm:col-span-2"><input type="checkbox" checked={Boolean(v[f.key])} onChange={(e) => set(e.target.checked)} data-testid={tid} />
        <span>{f.label}{f.hint ? <span className="block text-xs text-foreground-500">{f.hint}</span> : null}</span></label>;
      const body = f.type === "file" ? <input type="file" accept=".pdf,.jpg,.jpeg,.png,application/pdf,image/png,image/jpeg" className="block w-full text-sm"
        onChange={(e) => set(e.target.files?.[0] ?? null)} data-testid={tid} />
        : f.type === "textarea" ? <TextArea rows={3} value={String(v[f.key] ?? "")} placeholder={f.placeholder} onChange={(e) => set(e.target.value)} data-testid={tid} />
        : f.type === "select" ? <Select value={String(v[f.key] ?? "")} onChange={(e) => set(e.target.value)} data-testid={tid}>{(f.options ?? []).map(([val, text]) => <option key={val} value={val}>{text}</option>)}</Select>
        : f.type === "choice" ? <div role="radiogroup" aria-label={f.label} className="inline-flex flex-wrap overflow-hidden rounded-md border border-background-300" data-testid={tid}>
          {(f.options ?? []).map(([val, text]) => <button key={val} type="button" role="radio" aria-checked={v[f.key] === val} onClick={() => set(val)} data-testid={tid ? `${tid}-${val}` : undefined}
            className={`cursor-pointer px-3 py-1.5 text-sm transition-colors ${v[f.key] === val ? "bg-primary-500 font-medium text-background-50" : "bg-white text-foreground-700 hover:bg-background-100"}`}>{text}</button>)}</div>
        : <TextInput type={f.type === "date" ? "date" : "text"} inputMode={f.type === "number" ? "decimal" : undefined} value={String(v[f.key] ?? "")} placeholder={f.placeholder} onChange={(e) => set(e.target.value)} data-testid={tid} />;
      return <div key={f.key} className={f.type === "textarea" ? "sm:col-span-2" : ""}><Field label={`${f.label}${f.required ? "" : " (optional)"}`} hint={f.hint}>{body}</Field></div>;
    })}</div>
    <ErrorBox text={error} />{mfa ? <MfaStepUp compact /> : null}
    <div className="flex flex-wrap items-center gap-2">
      {/* owner 2026-12-11: clearly disabled (grey, not a faded orange block) until the required fields are filled */}
      <Button size="sm" variant={missing.length ? "outline" : variant === "outline" ? "primary" : variant} disabled={busy || missing.length > 0}
        className={missing.length ? "disabled:border-background-300 disabled:bg-background-100 disabled:text-foreground-400 disabled:opacity-100" : ""}
        title={missing.length ? `Fill in: ${missing.join(", ")}` : undefined} onClick={() => void run()}
        data-testid={testId ? `${testId}-confirm` : undefined}>{busy ? "Working…" : confirmLabel ?? `Confirm: ${label}`}</Button>
      <Button size="sm" variant="ghost" onClick={() => { setOpen(false); setError(""); setMfa(false); }}>Cancel</Button>
    </div>
    {missing.length ? <p className="text-xs text-red-700" data-testid={testId ? `${testId}-missing` : undefined}>Fill in: {missing.join(", ")}</p> : null}
  </div>;
}

/** Numbers typed by staff ("1,250.50", "$300") as a number; null when empty. */
export function num(v: unknown): number | null {
  const t = String(v ?? "").replace(/[$,\s%]/g, ""); if (!t) return null; const n = Number(t); return Number.isFinite(n) ? n : null;
}
export const str = (v: unknown) => { const t = String(v ?? "").trim(); return t || null; };
export const day = (v: unknown) => {
  const s = String(v ?? ""); if (!s) return "—";
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return `${s.slice(8, 10)}/${s.slice(5, 7)}/${s.slice(0, 4)}`;
  const d = new Date(s); return Number.isNaN(d.getTime()) ? s : d.toLocaleString("en-AU", { timeZone: rtoZone(), day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit", hour12: false });
};
export const melbourneToday = () => new Date().toLocaleDateString("en-CA", { timeZone: rtoZone() });
