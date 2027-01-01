import { rtoZone } from "@/lib/brandText";
import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useSearchParams } from "react-router-dom";
import { supabase } from "@/pages/admin/lib/supabase";
import { ConversationView, NewPersonDialog } from "@/pages/admin/components/CommunicationInbox";
import { TeamChat, TeamEditor, type Editing, type TeamRow } from "@/pages/admin/components/CommunicationTeams";
import { COMM_POPUP_EVENT, type CommPopupTarget } from "@/lib/commPopup";

type Tab = "conversations" | "people" | "teams";
type Kind = "student" | "agent" | "staff" | "applicant" | "agency" | "other";
type Conv = { id: string; kind: Kind; name: string; lastMessageAt: string | null; createdAt: string; last: { channel: string; direction: string; text: string; at: string } | null };
type Person = { kind: Kind; ref: string; name: string; email: string | null; phone: string | null; detail: string; conversationId: string | null };
const KIND: Record<Kind, string> = { student: "Student", agent: "Consultant", staff: "Staff", applicant: "Applicant", agency: "Agency", other: "Other" };
const ICON: Record<string, string> = { email: "ri-mail-line", sms: "ri-message-2-line", whatsapp: "ri-whatsapp-line", note: "ri-sticky-note-line", teams: "ri-team-line" };
const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString("en-AU", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit", timeZone: rtoZone() }) : "");

/**
 * The one place to communicate: a chat button on every admin page opens a small panel with Conversations (everyone you have
 * messaged), Everyone (any student, agent, staff member, applicant or agency) and Teams (staff group chats). Opening a person or a
 * team shows the whole history and the composer (email / SMS / WhatsApp when connected / note) in the same panel.
 */
// MESSAGE-OVER-DRAWER (owner 2026-12-16): Messages is a drawer stacked on top of whatever is open (a student, application, agent or staff
// drawer stays open under it); it is in the address (?messages=<conversation> or ?messages=list) next to the record drawer's own keys,
// so closing it (Close, Escape, Back) returns to the same record drawer, tab and scroll. Rendered into <body> so the header's blur does
// not clip it.
// rule-policy: technical message-over-drawer 2026-12-16 owner (MESSAGE-OVER-DRAWER): layout and address only; no configurable value.
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export default function CommPopup() {
  const [params, setParams] = useSearchParams();
  const inAddress = params.get("messages");
  const [open, setOpen] = useState(false);
  const closeButton = useRef<HTMLButtonElement>(null);
  const [tab, setTab] = useState<Tab>("conversations");
  const [search, setSearch] = useState("");
  const [convs, setConvs] = useState<Conv[]>([]);
  const [people, setPeople] = useState<Person[]>([]);
  const [teams, setTeams] = useState<TeamRow[]>([]);
  const [error, setError] = useState("");
  const [conversation, setConversation] = useState<string | null>(null);
  const [team, setTeam] = useState<string | null>(null);
  const [editing, setEditing] = useState<Editing | null>(null);
  const [adding, setAdding] = useState(false);
  const [unread, setUnread] = useState(0);

  const loadTeams = useCallback(async () => {
    const { data, error } = await supabase.rpc("comm_teams_list", { p_include_archived: false });
    if (!error) { const rows = (data ?? []) as TeamRow[]; setTeams(rows); setUnread(rows.reduce((s, t) => s + (t.unread || 0), 0)); }
  }, []);
  const loadList = useCallback(async () => {
    setError("");
    if (tab === "teams") { await loadTeams(); return; }
    const res = tab === "conversations"
      ? await supabase.rpc("comm_conversations_list", { p_search: search, p_limit: 100 })
      : await supabase.rpc("comm_people", { p_search: search, p_kind: "", p_limit: 60 });
    if (res.error) { setError(res.error.message); return; }
    if (tab === "conversations") setConvs((res.data ?? []) as Conv[]); else setPeople((res.data ?? []) as Person[]);
  }, [tab, search, loadTeams]);

  // Unread team messages on the button, checked now and then even while closed.
  useEffect(() => { void loadTeams(); const t = setInterval(() => void loadTeams(), 60000); return () => clearInterval(t); }, [loadTeams]);
  useEffect(() => { if (!open || conversation || team) return; const t = setTimeout(() => void loadList(), 200); return () => clearTimeout(t); }, [open, conversation, team, loadList]);
  // the address decides: ?messages=… opens Messages (a conversation id opens it); without it Messages is closed
  useEffect(() => {
    if (!inAddress) { setOpen(false); setConversation(null); setTeam(null); return; }
    setOpen(true);
    if (UUID.test(inAddress)) { setTeam(null); setConversation(inAddress); }
  }, [inAddress]);
  useEffect(() => { if (open) closeButton.current?.focus({ preventScroll: true }); }, [open]);
  const setAddress = useCallback((value: string | null) => {
    const next = new URLSearchParams(window.location.search);
    if (value) next.set("messages", value); else next.delete("messages");
    setParams(next, { replace: !value || !!new URLSearchParams(window.location.search).get("messages") });
  }, [setParams]);
  useEffect(() => {
    const onOpen = (e: Event) => {
      const d = (e as CustomEvent<CommPopupTarget>).detail ?? {};
      setOpen(true);
      setAddress(d.conversationId ?? "list");
      if (d.tab) setTab(d.tab);
      if (d.conversationId) { setTeam(null); setConversation(d.conversationId); }
      if (d.teamId) { setConversation(null); setTeam(d.teamId); setTab("teams"); }
    };
    window.addEventListener(COMM_POPUP_EVENT, onOpen);
    return () => window.removeEventListener(COMM_POPUP_EVENT, onOpen);
  }, [setAddress]);

  useEffect(() => {
    if (!open) return;
    // Escape closes Messages only: handled first (capture) and marked done, so the drawer under it stays open
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape" && !e.defaultPrevented) { e.preventDefault(); e.stopPropagation(); close(); } };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  });

  const close = () => { setOpen(false); setConversation(null); setTeam(null); setError(""); if (new URLSearchParams(window.location.search).get("messages")) setAddress(null); };
  const openPerson = async (p: Person) => {
    if (p.conversationId) { setConversation(p.conversationId); return; }
    const { data, error } = await supabase.rpc("comm_open_conversation", { p_kind: p.kind, p_ref: p.ref });
    if (error) { setError(error.message); return; }
    setConversation(String(data));
  };
  const back = () => { setConversation(null); setTeam(null); void loadList(); };
  const activeTeam = teams.find((t) => t.id === team);

  return (
    <>
      <button type="button" onClick={() => { setOpen(true); setAddress("list"); }} aria-label="Messages" title="Messages" data-testid="comm-popup-button"
        className="relative flex h-9 w-9 items-center justify-center rounded-md border border-background-300 text-lg text-foreground-700 hover:border-primary-300 hover:text-primary-700">
        <i className="ri-chat-3-line" aria-hidden="true" />
        {unread > 0 ? <span className="absolute -right-1.5 -top-1.5 rounded-full bg-primary-500 px-1.5 text-2xs font-semibold text-white">{unread}</span> : null}
      </button>
      {open ? createPortal(
        <div className="popup-drawer fixed inset-0 z-[900] flex items-center justify-center bg-foreground-950/40 p-2 sm:p-6" onMouseDown={(e) => { if (e.target === e.currentTarget) close(); }}>
        <section role="dialog" aria-modal="true" aria-label="Messages" data-testid="comm-popup"
          className="flex h-full w-full min-w-0 max-w-[min(42rem,100vw)] flex-col overflow-hidden border-l border-background-200 bg-background-50 shadow-2xl">
          <div className="flex flex-none items-center justify-between gap-2 border-b border-background-200 bg-background-100 px-3 py-2">
            <span className="flex min-w-0 items-center gap-2 truncate text-sm font-semibold text-foreground-900"><i className="ri-chat-3-line text-primary-600" aria-hidden="true" />Messages</span>
            <button ref={closeButton} type="button" onClick={close} className="inline-flex shrink-0 items-center gap-1 rounded-md px-2 py-1 text-sm font-medium text-foreground-700 hover:bg-background-200" data-testid="comm-popup-close">
              <i className="ri-close-line text-lg" aria-hidden="true" />Close
            </button>
          </div>
          {conversation ? (
            <ConversationView id={conversation} compact onBack={back} onSent={() => undefined} />
          ) : team ? (
            activeTeam && !activeTeam.isMember ? (
              <div className="flex h-full flex-col items-center justify-center gap-3 p-6 text-center text-sm text-foreground-700">
                <p>You're not a member of <b>{activeTeam.name}</b>. Only members can read and post.</p>
                <button type="button" className="font-medium text-primary-700 underline" onClick={back}>Back</button>
              </div>
            ) : (
              <TeamChat id={team} compact onBack={back} onChanged={() => void loadTeams()}
                onManage={(t) => setEditing({ id: t.team.id, name: t.team.name, description: t.team.description, memberIds: t.members.map((m) => m.id), microsoft: !!t.team.microsoft, microsoftHost: t.team.microsoftHost ?? null })} />
            )
          ) : (
            <>
              <header className="space-y-2 border-b border-background-200 p-3">
                <div className="flex items-center justify-between">
                  <h2 className="text-sm font-medium text-foreground-600">Who do you want to message?</h2>
                  {tab === "teams"
                    ? <button type="button" className="text-xs font-semibold text-primary-700 hover:underline" onClick={() => setEditing({ id: null, name: "", description: "", memberIds: [], microsoft: false, microsoftHost: null })}>+ New team</button>
                    : <button type="button" className="text-xs font-semibold text-primary-700 hover:underline" onClick={() => setAdding(true)}>+ Someone new</button>}
                </div>
                <div className="flex gap-1" role="tablist">
                  {(["conversations", "people", "teams"] as Tab[]).map((t) => (
                    <button key={t} type="button" role="tab" aria-selected={tab === t} onClick={() => setTab(t)}
                      className={`flex-1 rounded-md px-2 py-1.5 text-xs font-semibold ${tab === t ? "bg-primary-500 text-white" : "border border-background-200 text-foreground-700"}`}>
                      {t === "conversations" ? "Conversations" : t === "people" ? "Everyone" : `Teams${unread ? ` (${unread})` : ""}`}
                    </button>
                  ))}
                </div>
                {tab !== "teams" ? <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search name, email or phone" aria-label="Search"
                  className="w-full rounded-md border border-background-300 bg-background-50 px-3 py-1.5 text-sm" /> : null}
              </header>
              <div className="min-h-0 flex-1 overflow-y-auto">
                {error ? <p role="alert" className="p-3 text-sm">{error}</p> : null}
                {tab === "conversations" ? (
                  convs.length === 0 ? <p className="p-4 text-sm text-foreground-600">No conversations yet. Use Everyone to message someone.</p>
                  : <ul>{convs.map((c) => (
                    <li key={c.id}><button type="button" onClick={() => setConversation(c.id)} className="w-full border-b border-background-100 px-3 py-2 text-left hover:bg-background-100">
                      <div className="flex justify-between gap-2"><span className="truncate text-sm font-medium">{c.name}</span><span className="shrink-0 text-xs text-foreground-500">{when(c.last?.at ?? c.createdAt)}</span></div>
                      <p className="flex items-center gap-1 truncate text-xs text-foreground-600"><span className="rounded bg-background-200 px-1">{KIND[c.kind]}</span>{c.last ? <><i className={ICON[c.last.channel] ?? "ri-chat-1-line"} aria-hidden="true" /><span className="truncate">{c.last.direction === "in" ? "Reply: " : ""}{c.last.text}</span></> : "No messages yet"}</p>
                    </button></li>))}</ul>
                ) : tab === "people" ? (
                  people.length === 0 ? <p className="p-4 text-sm text-foreground-600">No one matches.</p>
                  : <ul>{people.map((p) => (
                    <li key={`${p.kind}-${p.ref}`}><button type="button" onClick={() => void openPerson(p)} className="w-full border-b border-background-100 px-3 py-2 text-left hover:bg-background-100">
                      <div className="flex justify-between gap-2"><span className="truncate text-sm font-medium">{p.name}</span><span className="shrink-0 rounded bg-background-200 px-1 text-xs">{KIND[p.kind]}</span></div>
                      <p className="truncate text-xs text-foreground-600">{[p.email, p.phone, p.detail].filter(Boolean).join(" · ") || "No contact details"}</p>
                    </button></li>))}</ul>
                ) : (
                  teams.length === 0 ? <p className="p-4 text-sm text-foreground-600">No teams yet. Use + New team.</p>
                  : <ul>{teams.map((t) => (
                    <li key={t.id}><button type="button" onClick={() => setTeam(t.id)} className="w-full border-b border-background-100 px-3 py-2 text-left hover:bg-background-100">
                      <div className="flex justify-between gap-2"><span className="truncate text-sm font-medium"><i className="ri-team-line mr-1 text-primary-600" aria-hidden="true" />{t.name}</span>
                        {t.unread > 0 ? <span className="rounded-full bg-primary-500 px-2 text-xs font-semibold text-white">{t.unread}</span> : <span className="text-xs text-foreground-500">{when(t.lastAt)}</span>}</div>
                      <p className="truncate text-xs text-foreground-600">{t.memberCount} member{t.memberCount === 1 ? "" : "s"}{!t.isMember ? " · not a member" : t.last ? ` · ${t.last.author}: ${t.last.text}` : ""}</p>
                    </button></li>))}</ul>
                )}
              </div>
            </>
          )}
        </section>
        </div>, document.body
      ) : null}
      {editing ? <TeamEditor initial={editing} archived={false} onClose={() => setEditing(null)} onSaved={(id) => { setEditing(null); setTab("teams"); setTeam(id); void loadTeams(); }} /> : null}
      {adding ? <NewPersonDialog onClose={() => setAdding(false)} onOpened={(id) => { setAdding(false); setConversation(id); }} /> : null}
    </>
  );
}
