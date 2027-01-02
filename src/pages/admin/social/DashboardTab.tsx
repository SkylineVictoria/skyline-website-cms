import { useCallback, useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { useDataChanged } from "@/lib/liveData";
import { messageOf, social, type SocialRole } from "./api";
import { monthEnd, monthStart } from "./days";
import { Btn, Loading, Panel, Problem } from "./kit";
import { melbourneDay, type Account, type Post } from "./model";

/** Overview of the existing planner and accounts; no separate records or actions. */
export default function DashboardTab({ role }: { role: SocialRole }) {
  const [, setParams] = useSearchParams();
  const [data, setData] = useState<{ posts: Post[]; accounts: Account[] } | null>(null), [error, setError] = useState("");
  const load = useCallback(async () => {
    try { const today = melbourneDay(), [posts, accounts] = await Promise.all([social<Post[]>("social_posts_list", { p_from: monthStart(today), p_to: monthEnd(today) }), social<Account[]>("social_accounts_list")]); setData({ posts, accounts }); setError(""); }
    catch (e) { setError(messageOf(e)); }
  }, []);
  useEffect(() => { void load(); }, [load]); useDataChanged(load);
  const go = (tab: string, open?: string) => setParams({ tab, ...(open ? { open } : {}) });
  if (!data) return error ? <Problem message={error} retry={() => void load()} /> : <Loading label="Loading Social overview" />;
  // rule-policy: technical social 2027-01-02 owner (SOCIAL-WORKSPACE): display or reuse of existing server-enforced Social policy; no new configurable value.
  const waiting = data.posts.filter(p => p.status === "waiting" || p.status === "draft"), scheduled = data.posts.filter(p => p.status === "scheduled"), failed = data.posts.filter(p => p.status === "failed");
  return <div className="space-y-4" data-testid="social-dashboard">
    {error ? <Problem message={error} retry={() => void load()} /> : null}
    <div className="flex flex-wrap items-center justify-between gap-3"><p className="m-0 text-sm text-[#55595E]">This month and undated drafts · Melbourne time</p><Btn icon="ri-magic-line" onClick={() => go("create")}>Create content</Btn></div>
    {/* // rule-policy: technical social 2027-01-02 owner (SOCIAL-WORKSPACE): display or reuse of existing server-enforced Social policy; no new configurable value. */}
    <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">{[["Drafts to review", waiting.length, "planner"], ["Scheduled", scheduled.length, "planner"], ["Failed posts", failed.length, "planner"], ["Connected accounts", data.accounts.filter(a => a.state === "connected" && a.inUse).length, "accounts"]].map(([label, n, tab]) => <button type="button" key={label} onClick={() => go(String(tab))} className="rounded-[20px] bg-white p-4 text-left"><span className="text-sm text-[#55595E]">{label}</span><b className="block font-heading text-2xl">{n}</b></button>)}</div>
    {/* // rule-policy: technical social 2027-01-02 owner (SOCIAL-WORKSPACE): display or reuse of existing server-enforced Social policy; no new configurable value. */}
    <Panel title="Review queue" actions={<Btn kind="quiet" onClick={() => go("planner")}>Open planner</Btn>}>{waiting.length ? <ul className="m-0 list-none space-y-2 p-0">{waiting.map(p => <li key={p.id}><button type="button" onClick={() => go("planner", p.id)} className="w-full rounded-xl bg-[#ECEEF0] p-3 text-left"><b className="block">{p.title || p.bigWords || "Untitled draft"}</b><span className="text-sm">{p.day ?? "No date"} · {p.status === "waiting" ? "Waiting for approval" : "Draft"}</span></button></li>)}</ul> : <p className="m-0">No drafts to review.</p>}</Panel>
    <Panel title="Manage content"><div className="flex flex-wrap gap-2"><Btn kind="quiet" onClick={() => go("library")}>Content library</Btn>{role !== "writer" ? <><Btn kind="quiet" onClick={() => go("campaigns")}>Campaigns</Btn><Btn kind="quiet" onClick={() => go("inbox")}>Inbox</Btn><Btn kind="quiet" onClick={() => go("results")}>Results</Btn></> : null}</div></Panel>
  </div>;
}
