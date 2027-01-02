import { useCallback, useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { useInstitution } from "@/lib/digitalId";
import { useDataChanged } from "@/lib/liveData";
import { messageOf, social } from "./api";
import { Btn, Empty, Loading, Panel, Problem } from "./kit";
import { dayName, PLACES } from "./model";
import { block, BLOCKS, busiest, nothing, numbersOf, some, tiles, WEEK, type Results } from "./results";

/** SOCIAL: Results of this month or the last three months. The numbers are our own; likes and views come from the platform once a day. */
const PERIODS = [["month", "This month"], ["quarter", "Last 3 months"]] as const, placeOf = (id: string) => PLACES.find((p) => p.id === id) ?? { id, label: id, icon: "ri-more-line" };
export default function ResultsTab() {
  const [params, setParams] = useSearchParams(), period = params.get("period") === "quarter" ? "quarter" : "month", [got, setGot] = useState<{ period: string; r: Results } | null>(null), [error, setError] = useState(""), [saving, setSaving] = useState(false), name = useInstitution()?.name ?? "";
  const load = useCallback(() => social<Results>("social_results", { p_period: period }).then((r) => { setGot({ period, r }); setError(""); }).catch((e) => setError(messageOf(e))), [period]);
  useEffect(() => { void load(); }, [load]); useDataChanged(load);
  const r = got?.r, words = r ? `${dayName(r.from, true)} to ${dayName(r.to, true)} ${r.to.slice(0, 4)}` : "", old = got?.period !== period;
  const save = async () => { if (!r || saving) return; setSaving(true); setError("");
    try { const { resultsPdf } = await import("./resultsPdf"), bytes = await resultsPdf(r, name, words, (id) => placeOf(id).label), url = URL.createObjectURL(new Blob([bytes as unknown as ArrayBuffer], { type: "application/pdf" })), a = document.createElement("a"); a.href = url; a.download = `Social results ${r.from} to ${r.to}.pdf`; a.click(); setTimeout(() => URL.revokeObjectURL(url), 10000); }
    catch { setError("The PDF could not be made. Try again."); } finally { setSaving(false); } };
  return <div className="space-y-4" data-testid="results">
    <div className="flex flex-wrap items-center gap-2"><div role="group" aria-label="Time" className="inline-flex gap-1 rounded-2xl bg-white p-1">{PERIODS.map(([k, l]) => <button key={k} type="button" aria-pressed={period === k} data-testid={`period-${k}`} onClick={() => setParams((q) => { const n = new URLSearchParams(q); n.set("period", k); return n; }, { replace: true })}
      className={`min-h-[44px] rounded-xl px-4 font-semibold ${period === k ? "bg-[#23282D] text-white" : "text-[#23282D] hover:bg-[#ECEEF0]"}`}>{l}</button>)}</div>
      <Btn kind="quiet" icon="ri-file-pdf-2-line" className="ml-auto" data-testid="results-pdf" disabled={!r || old || saving || nothing(r)} onClick={() => void save()}>{saving ? "Making the PDF" : "Save as PDF"}</Btn></div>
    {error ? <Problem message={error} retry={() => void load()} /> : null}
    {!r ? error ? null : <Loading label="Counting" /> : <div aria-busy={old} className={`space-y-4 ${old ? "opacity-60" : ""}`}>
      {/* // rule-policy: technical social SOCIAL: fixed; no configurable value. */}
      <p className="m-0 text-sm text-[#55595E]" data-testid="results-days">{words}</p>
      <dl className="m-0 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">{tiles(r).map(([k, label, value]) => <div key={k} className="rounded-[20px] bg-white p-4" data-testid={`tile-${k}`}><dt className="text-sm text-[#55595E]">{label}</dt><dd className="m-0 mt-1 font-heading text-xl font-bold text-[#23282D]">{value}</dd></div>)}</dl>
      {nothing(r) ? <Empty icon="ri-bar-chart-2-line" title="Nothing to count yet" note="Results show here after the first post or lead." /> : <>
        <div className="grid items-start gap-4 lg:grid-cols-2"><Places r={r} /><Best r={r} /></div><Times r={r} /><Recommendations r={r} /></>}</div>}
  </div>;
}
function Places({ r }: { r: Results }) {
  const most = Math.max(1, ...r.platforms.map((p) => p.leads));
  return <Panel title="Where leads come from" testId="results-places"><ul className="m-0 list-none space-y-4 p-0">{r.platforms.map((p) => { const w = placeOf(p.platform); return <li key={p.platform}>
    <div className="flex items-baseline justify-between gap-3"><span className="font-semibold"><i className={`${w.icon} mr-2`} aria-hidden="true" />{w.label}</span><span className="font-semibold">{some(p.leads, "lead")}</span></div>
    <div className="mt-1 h-2.5 rounded-r bg-[#ECEEF0]">{p.leads ? <div className="h-full rounded-r bg-[#F58220]" style={{ width: `${(100 * p.leads) / most}%` }} /> : null}</div>
    {/* // rule-policy: technical social SOCIAL: fixed; no configurable value. */}
    <p className="m-0 mt-1 text-sm text-[#55595E]">{some(p.posts, "post")} · {some(p.clicks, "link tap")} · {p.enrolled} enrolled</p></li>; })}</ul></Panel>;
}
function Best({ r }: { r: Results }) {
  return <Panel title="Best posts" testId="results-best">{r.best.length ? <ol className="m-0 list-none space-y-4 p-0">{r.best.map((b, i) => <li key={b.id} className="flex gap-3"><span className="w-4 flex-none font-heading text-lg font-bold" aria-hidden="true">{i + 1}</span><div className="min-w-0">
    <p className="m-0 break-words font-semibold">{b.title} {b.places.map((p) => <i key={p} className={`${placeOf(p).icon} ml-1`} role="img" aria-label={placeOf(p).label} />)}</p><p className="m-0 mt-0.5 text-sm text-[#55595E]">{numbersOf(b)}</p></div></li>)}</ol> : <p className="m-0 text-[#55595E]">No posts in this time.</p>}</Panel>;
}
/** One colour, light to strong. The number shows in each box, so colour is never the only sign. */
function Times({ r }: { r: Results }) {
  const top = Math.max(1, ...r.times.map((t) => t.n)), at = new Map(r.times.map((t) => [`${t.weekday}-${t.hour}`, t.n]));
  return <Panel title="When people are active" note={r.times.length ? `${busiest(r)} Link taps, comments, messages and enquiries, Melbourne time.` : "Nothing yet."} testId="results-times">{r.times.length ?
    <table className="w-full table-fixed border-separate border-spacing-0.5 text-center text-sm"><thead><tr><th className="w-14 sm:w-32"><span className="sr-only">Time</span></th>{WEEK.map((d) => <th key={d} scope="col" className="pb-1 text-xs font-semibold sm:text-sm">{d}</th>)}</tr></thead>
      <tbody>{BLOCKS.map((h) => <tr key={h}><th scope="row" className="text-left text-xs font-normal text-[#55595E]"><span className="sm:hidden">{block(h).split(" to ")[0]}</span><span className="hidden sm:inline">{block(h)}</span></th>{WEEK.map((d, i) => { const n = at.get(`${i + 1}-${h}`) ?? 0; return <td key={d} title={`${d}, ${block(h)}: ${n}`}
        className="h-9 rounded font-semibold text-[#23282D]" style={{ backgroundColor: n ? `rgba(245,130,32,${0.25 + (0.75 * n) / top})` : "#ECEEF0" }}>{n || <span className="sr-only">0</span>}</td>; })}</tr>)}</tbody></table> : null}</Panel>;
}

function Recommendations({ r }: { r: Results }) {
  const top = [...r.platforms].filter((p) => p.leads > 0).sort((a, b) => b.leads - a.leads)[0];
  const timing = busiest(r);
  return <Panel title="Planning recommendations" note="Based on observed activity in this period, not a prediction.">
    {top ? <p>Test another campaign on <strong>{placeOf(top.platform).label}</strong>, which generated {some(top.leads, "lead")} in this period.</p> : <p>Try a tracked enquiry link so you can compare lead sources.</p>}
    {timing ? <p>{timing} Test a scheduled post in this window using Melbourne time.</p> : <p>Collect audience activity before choosing a posting window.</p>}
  </Panel>;
}
