// BRING-A-FRIEND (owner 2026-12-24): the staff side for an Admin and the RTO Manager: Friends, Credits, Settings. A friend opens in a drawer (?open=<id>).
import { useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { AdminError, AdminLoading, Badge, Card, EmptyState, PageHeader, Select, TextInput } from "@/pages/admin/components/ui";
import { STAGES, STATE_WORDS, dollars, reasonWords, useFriendState, useFriends, wordsOf, type FriendRow } from "@/lib/friends";
import FriendDrawer from "./FriendDrawer";
import FriendSettingsTab from "./FriendSettingsTab";
import { FRIEND_TABS, type FriendTab } from "./tabs";

export default function FriendsPage() {
  const state = useFriendState(), [params, setParams] = useSearchParams();
  const asked = params.get("tab") as FriendTab | null, open = params.get("open");
  const go = (next: Record<string, string | null>) => setParams((p) => { const n = new URLSearchParams(p); for (const [k, v] of Object.entries(next)) if (v) n.set(k, v); else n.delete(k); return n; });
  if (!state) return <AdminLoading />;
  if (state.role !== "admin" && state.role !== "rto") return <Card className="p-6"><div data-testid="friends-staff-closed"><EmptyState icon="ri-lock-line" title="Bring a friend" description="You do not have access to this." /></div></Card>;
  const tab: FriendTab = !state.on ? "settings" : FRIEND_TABS.find((t) => t.id === asked)?.id ?? "friends";
  return <div data-testid="friends-admin">
    <PageHeader title={`Bring a friend · ${FRIEND_TABS.find((t) => t.id === tab)?.label ?? ""}`} />
    {tab === "settings" ? <FriendSettingsTab /> : <List tab={tab} onOpen={(id) => go({ open: id })} />}
    {open && state.on ? <FriendDrawer id={open} admin={state.role === "admin"} onClose={() => go({ open: null })} /> : null}
  </div>;
}

const Check = ({ ok, text }: { ok: boolean | null | undefined; text: string }) => <span className={`inline-flex items-center gap-1 whitespace-nowrap ${ok ? "text-emerald-700" : ok === false ? "text-red-700" : "text-foreground-500"}`}><i className={ok ? "ri-checkbox-circle-fill" : ok === false ? "ri-close-circle-line" : "ri-time-line"} aria-hidden="true" />{text}<span className="sr-only">{ok ? ": yes" : ": not yet"}</span></span>;

function List({ tab, onOpen }: { tab: "friends" | "credits"; onOpen: (id: string) => void }) {
  const q = useFriends<FriendRow[]>("friend_list"), [find, setFind] = useState(""), [pick, setPick] = useState("");
  const rows = useMemo(() => {
    const f = find.trim().toLowerCase(), digits = f.replace(/\D/g, "").replace(/^0/, "");
    return (q.data ?? []).filter((r) => (!f || `${r.name} ${r.inviter} ${r.inviterNumber ?? ""}`.toLowerCase().includes(f) || (digits.length > 3 && (r.phone ?? "").includes(digits)))
      // rule-policy: technical bring-a-friend 2026-12-24 owner (BRING-A-FRIEND): words, checks and display of Bring a friend; the database decides; no configurable value.
      && (!pick || (tab === "friends" ? r.stage === pick : pick === "look" ? Boolean(r.lookReason) : pick === "no" ? ["no_credit", "cancelled", "ended"].includes(r.state) : r.state === pick)))
      .sort((a, b) => (tab === "credits" ? Number(Boolean(b.lookReason)) - Number(Boolean(a.lookReason)) || Number(b.state === "ready") - Number(a.state === "ready") : 0) || b.joinedAt.localeCompare(a.joinedAt));
  }, [q.data, find, pick, tab]);
  if (q.error && !q.data) return <AdminError message={wordsOf(q.error)} onRetry={q.again} />;
  // rule-policy: technical bring-a-friend 2026-12-24 owner (BRING-A-FRIEND): words, checks and display of Bring a friend; the database decides; no configurable value.
  if (!q.data) return <AdminLoading variant="list" rows={4} />;
  if (!q.data.length) return <Card className="p-6"><div data-testid="friends-none"><EmptyState icon="ri-user-add-line" title="No friends yet" description="Friends show here when they fill in a student's page." /></div></Card>;
  return <Card className="p-4 sm:p-5">
    <div className="grid gap-3 sm:grid-cols-[1fr_220px]"><TextInput type="search" aria-label="Search" placeholder="Search a friend, a student or a phone" value={find} onChange={(e) => setFind(e.target.value)} data-testid="friends-search" />
      {/* // rule-policy: technical bring-a-friend 2026-12-24 owner (BRING-A-FRIEND): words, checks and display of Bring a friend; the database decides; no configurable value. */}
      <Select key={tab} aria-label="Filter" value={pick} onChange={(e) => setPick(e.target.value)} data-testid="friends-filter"><option value="">{tab === "friends" ? "All stages" : "All credits"}</option>{tab === "friends" ? STAGES.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)
        // rule-policy: technical bring-a-friend 2026-12-24 owner (BRING-A-FRIEND): words, checks and display of Bring a friend; the database decides; no configurable value.
        : <><option value="look">Look at this</option><option value="ready">Ready to approve</option><option value="finance">With the CEO</option><option value="approved">Approved</option><option value="used">Used</option><option value="waiting">Not ready</option><option value="no">No credit</option></>}</Select></div>
    <ul className="mt-3 divide-y divide-background-200" data-testid="friends-rows">{rows.map((r) => <li key={r.id}><button type="button" onClick={() => onOpen(r.id)} data-testid="friends-open" className="grid w-full gap-1 px-1 py-3 text-left text-sm hover:bg-background-50 sm:grid-cols-[1.1fr_1.1fr_1.6fr_auto] sm:items-center sm:gap-4">
      <span><span className="block font-semibold text-foreground-950">{tab === "friends" ? r.name : r.inviter}</span><span className="text-foreground-600">{tab === "friends" ? r.phone ?? "" : r.inviterNumber ?? ""}</span></span>
      <span className="text-foreground-700">{tab === "friends" ? `Invited by ${r.inviter}` : `Friend: ${r.name}`}</span>
      {/* // rule-policy: technical bring-a-friend 2026-12-24 owner (BRING-A-FRIEND): words, checks and display of Bring a friend; the database decides; no configurable value. */}
      {tab === "friends" ? <span className="text-foreground-700">{STAGES.find((s) => s.id === r.stage)?.label}{r.course ? ` · ${r.course}` : ""}</span>
        : <span className="flex flex-wrap gap-x-3 gap-y-1"><Check ok={r.checks.started || null} text="Started class" /><Check ok={r.checks.paid || null} text="First fee paid" /><Check ok={r.checks.noAgent} text="No agent" /><Check ok={r.checks.notBefore} text="Not a student before" /></span>}
      <span className="flex flex-wrap items-center gap-2 sm:justify-end"><strong>{dollars(r.amountCents)}</strong>{r.lookReason ? <Badge tone="secondary">Look at this</Badge> : null}<Badge tone={STATE_WORDS[r.state].tone}>{STATE_WORDS[r.state].label}</Badge></span>
      {tab === "credits" && r.reason ? <span className="text-foreground-600 sm:col-span-4">{reasonWords(r.reason, r.reasonWords)}</span> : null}</button></li>)}</ul>
    {rows.length ? null : <p className="py-6 text-center text-sm text-foreground-600">Nothing matches.</p>}
  </Card>;
}
