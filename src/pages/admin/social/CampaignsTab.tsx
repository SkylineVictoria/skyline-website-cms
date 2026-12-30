import { brandText } from "@/lib/brandText";
import { useCallback, useEffect, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import Drawer from "@/components/ui/Drawer";
import { useDataChanged } from "@/lib/liveData";
import { messageOf, social } from "./api";
import { KINDS, type Kind } from "./campaignPlan";
import CampaignWizard from "./CampaignWizard";
import { Btn, Empty, Loading, Note, Problem } from "./kit";
import { clock, dayName, STATUS, type Post } from "./model";

/** SOCIAL: every campaign with what it brought: posts out, leads, enrolled. Pause holds its posts, Stop cancels them. */
// rule-policy: technical social SOCIAL: fixed; no configurable value.
interface Campaign { id: string; kind: Kind; name: string; status: "active" | "paused" | "stopped"; startsOn: string; endsOn: string; course: string | null; owner: string | null; link: string; posts: number; sent: number; toApprove: number; leads: number; enrolled: number; clicks: number; plan?: Post[] }
const STATE = { active: ["Running", "bg-emerald-100 text-emerald-950"], paused: ["Paused", "bg-amber-100 text-amber-950"], stopped: ["Stopped", "bg-[#ECEEF0]"] } as const;
// rule-policy: technical social SOCIAL: fixed; no configurable value.
const Tag = ({ c }: { c: Campaign }) => <span className={`inline-block rounded-full px-2 py-0.5 text-xs font-semibold ${STATE[c.status][1]}`}>{STATE[c.status][0]}</span>;
// rule-policy: technical social SOCIAL: fixed; no configurable value.
const Counts = ({ c }: { c: Campaign }) => <dl className="m-0 grid grid-cols-3 gap-2 text-center">{([["Posts sent", `${c.sent} of ${c.posts}`], ["Leads", c.leads], ["Enrolled", c.enrolled]] as const).map(([l, n]) => <div key={l} className="flex flex-col-reverse rounded-xl bg-[#ECEEF0] p-2"><dt className="text-xs">{l}</dt><dd className="m-0 font-heading text-lg font-bold">{n}</dd></div>)}</dl>;

export default function CampaignsTab() {
  const [params, setParams] = useSearchParams(), openId = params.get("open"), making = params.get("new") === "1", [rows, setRows] = useState<Campaign[] | null>(null), [error, setError] = useState("");
  const load = useCallback(() => social<Campaign[]>("social_campaigns_list").then((r) => { setRows(r); setError(""); }).catch((e) => setError(messageOf(e))), []);
  useEffect(() => { void load(); }, [load]); useDataChanged(load);
  const go = (patch: Record<string, string | null>) => setParams((q) => { const n = new URLSearchParams(q); Object.entries(patch).forEach(([k, v]) => { if (v === null) n.delete(k); else n.set(k, v); }); return n; }, { replace: true });
  if (making) return <CampaignWizard onClose={() => go({ new: null })} onMade={(id) => go({ new: null, open: id })} />;
  if (!rows) return error ? <Problem message={error} retry={() => void load()} /> : <Loading label="Loading the campaigns" />;
  const add = <Btn icon="ri-add-line" data-testid="campaign-new" onClick={() => go({ new: "1", open: null })}>New campaign</Btn>;
  return <div className="space-y-4" data-testid="campaigns">{error ? <Problem message={error} retry={() => void load()} /> : null}
    {rows.length ? <><div>{add}</div><div className="grid gap-3 md:grid-cols-2 lg:grid-cols-3">{rows.map((c) => <button key={c.id} type="button" data-testid={`campaign-${c.id}`} onClick={() => go({ open: c.id })} className="min-w-0 rounded-[20px] bg-white p-4 text-left hover:outline hover:outline-2 hover:outline-[#F58220]">
      <span className="flex items-start gap-2"><i className={`${KINDS.find((k) => k.id === c.kind)?.icon} text-xl`} aria-hidden="true" /><b className="min-w-0 flex-1 break-words">{c.name}</b><Tag c={c} /></span><span className="my-2 block text-sm">{dayName(c.startsOn)} to {dayName(c.endsOn)}{c.owner ? ` · ${c.owner}` : ""}</span><Counts c={c} /></button>)}</div></>
      : <Empty icon="ri-flag-line" title="No campaigns yet" note={brandText("Answer a few questions and Skyline writes the drafts.")} action={add} />}
    {openId ? <Details key={openId} id={openId} onClose={() => go({ open: null })} onPlan={(p) => go({ tab: "planner", open: p.id, week: p.day })} /> : null}</div>;
}

function Details({ id, onClose, onPlan }: { id: string; onClose: () => void; onPlan: (p: Post) => void }) {
  const [c, setC] = useState<Campaign | null>(null), [lost, setLost] = useState(""), [error, setError] = useState(""), [busy, setBusy] = useState(false), [ask, setAsk] = useState(false), [copied, setCopied] = useState(false), working = useRef(false);
  const load = useCallback(() => social<Campaign>("social_campaign_get", { p_id: id }).then((x) => { setC(x); setLost(""); }).catch((e) => setLost(messageOf(e))), [id]);
  useEffect(() => { void load(); }, [load]); useDataChanged(load);
  const step = async (s: string) => { if (working.current) return; working.current = true; setBusy(true); setError(""); try { setC(await social<Campaign>("social_campaign_step", { p_id: id, p_step: s }, true)); setAsk(false); } catch (e) { setError(messageOf(e)); } finally { working.current = false; setBusy(false); } };
  // rule-policy: technical social SOCIAL: fixed; no configurable value.
  const plan = c?.plan?.filter((p) => p.status !== "cancelled") ?? [];
  return <Drawer title={c?.name ?? "Campaign"} width="narrow" testId="campaign-drawer" onClose={onClose}><div className="space-y-4 py-4 text-base text-[#23282D]">{!c ? lost ? <Problem message={lost} retry={() => void load()} /> : <Loading label="Opening the campaign" /> : <>
    <p className="m-0 flex flex-wrap items-center gap-2"><Tag c={c} />{dayName(c.startsOn)} to {dayName(c.endsOn)}{c.owner ? ` · ${c.owner} follows up` : ""}</p><Counts c={c} />
    {/* // rule-policy: technical social SOCIAL: fixed; no configurable value. */}
    {c.status === "active" && c.toApprove ? <Note>{c.toApprove} {c.toApprove === 1 ? "post waits" : "posts wait"} for approval. Open each one.</Note> : null}{c.status === "paused" ? <Note bad>Paused. Its posts do not go out.</Note> : null}
    {/* // rule-policy: technical social SOCIAL: fixed; no configurable value. */}
    <ul className="m-0 list-none space-y-2 p-0" data-testid="campaign-posts">{plan.map((p) => <li key={p.id}><button type="button" onClick={() => onPlan(p)} className="flex min-h-[48px] w-full items-center gap-2 rounded-xl bg-[#ECEEF0] p-3 text-left hover:outline hover:outline-2 hover:outline-[#F58220]"><span className="min-w-0 flex-1"><b className="block break-words text-sm">{p.title}</b><span className="text-sm">{p.day ? `${dayName(p.day)}, ${clock(p.time)}` : ""}</span></span><span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${STATUS[p.status].tone}`}>{STATUS[p.status].label}</span></button></li>)}</ul>
    {error || lost ? <Note bad>{error || lost}</Note> : null}
    {/* // rule-policy: technical social SOCIAL: fixed; no configurable value. */}
    {c.status !== "stopped" ? <div className="flex flex-wrap gap-2"><Btn kind="quiet" icon="ri-link" data-testid="campaign-link" onClick={() => { void navigator.clipboard?.writeText(c.link).then(() => { setCopied(true); window.setTimeout(() => setCopied(false), 2500); }).catch(() => undefined); }}>{copied ? "Copied" : "Copy its enquiry page"}</Btn>
      {/* // rule-policy: technical social SOCIAL: fixed; no configurable value. */}
      <Btn kind="quiet" disabled={busy} data-testid="campaign-pause" onClick={() => void step(c.status === "paused" ? "resume" : "pause")}>{c.status === "paused" ? "Go on" : "Pause"}</Btn><Btn kind="danger" disabled={busy} data-testid="campaign-stop" onClick={() => setAsk(!ask)}>Stop</Btn></div> : null}
    {/* // rule-policy: technical social SOCIAL: fixed; no configurable value. */}
    {ask && c.status !== "stopped" ? <div className="rounded-xl bg-[#ECEEF0] p-3"><p className="m-0">Stop it for good? Its waiting posts are cancelled and its enquiry page closes.</p><div className="mt-2 flex gap-2"><Btn kind="danger" disabled={busy} data-testid="campaign-stop-yes" onClick={() => void step("stop")}>Yes, stop</Btn><Btn kind="quiet" onClick={() => setAsk(false)}>No</Btn></div></div> : null}</>}</div></Drawer>;
}
