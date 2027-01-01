import { rtoZone } from "@/lib/brandText";
import { useEffect, useState } from "react";
import LoadingState from "@/components/ui/LoadingState";
import { Link } from "react-router-dom";
import { supabase } from "@/pages/admin/lib/supabase";
import CommunicationTemplates from "@/pages/admin/components/CommunicationTemplates";
import IntakeGroupsList from "@/pages/admin/components/IntakeGroupsList";
import { openCommPopup } from "@/lib/commPopup";

type Notice = { id: string; title: string | null; message: string | null; event: string | null; created_at: string | null; application_id: string | null };
const sections = ["Templates", "Groups", "Activity"] as const;
type Section = typeof sections[number];

export default function CommunicationHubPage() {
  const [section, setSection] = useState<Section>("Templates");
  const [items, setItems] = useState<Notice[]>([]);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState("");
  const [query, setQuery] = useState("");
  useEffect(() => {
    let active = true;
    setBusy(true);
    void supabase.from("portal_notifications").select("id,title,message,event,created_at,application_id").order("created_at", { ascending: false }).limit(100).then(({ data, error }) => {
      if (!active) return;
      setItems((data ?? []) as Notice[]);
      setError(error?.message ?? "");
      setBusy(false);
    });
    return () => { active = false; };
  }, []);
  const filtered = items.filter(n => [n.title,n.message,n.event].some(s => (s ?? "").toLowerCase().includes(query.toLowerCase())));
  return <main className="mx-auto max-w-6xl space-y-6 pb-12">
    <header><p className="text-xs font-semibold uppercase tracking-wide text-foreground-500">Shared services</p>
      <h1 className="mt-1 font-heading text-3xl font-bold text-foreground-950">Communication Hub</h1>
      <p className="mt-2 text-sm text-foreground-600">Conversations with students, consultants, staff and applicants, and staff team chats, are in the <b>Messages</b> popup: the Messages icon next to your name at the top of every page, or any Message button. Templates and activity are managed here.</p>
      <button type="button" onClick={() => openCommPopup()} className="mt-3 inline-flex items-center gap-2 rounded-md bg-primary-500 px-4 py-2 text-sm font-semibold text-white hover:bg-primary-600"><i className="ri-chat-3-line" aria-hidden="true" />Open messages</button>
    </header>
    <nav className="flex flex-wrap gap-2" aria-label="Communication sections">{sections.map(s =>
      <button key={s} type="button" onClick={() => setSection(s)} aria-current={section === s ? "page" : undefined}
        className={`rounded-lg px-4 py-2 text-sm font-semibold ${section === s ? "bg-primary-500 text-white" : "border border-background-200 bg-background-50 text-foreground-700"}`}>{s}</button>)}</nav>
    {section === "Activity" ? <section className="space-y-4">
      <div className="rounded-xl border border-background-200 bg-background-50 p-4">
        <h2 className="font-semibold">Portal notification activity</h2>
        <p className="mt-1 text-sm text-foreground-600">Read-only events from the existing portal notification system. This is not yet a two-way email or WhatsApp inbox.</p>
        <label htmlFor="communication-search" className="mt-4 block text-sm font-medium">Search notifications</label>
        <input id="communication-search" value={query} onChange={e => setQuery(e.target.value)} placeholder="Search subject or message" className="mt-1 w-full rounded-lg border border-background-300 bg-background-50 px-3 py-2" />
      </div>
      {busy ? <LoadingState variant="list" label="Loading notifications" /> : error ? <p role="alert" className="rounded-lg border border-red-300 p-4">Unable to load notification activity: {error}</p> : filtered.length === 0 ? <p className="rounded-xl border border-background-200 p-6 text-foreground-600">No matching notifications found.</p> :
      <div className="space-y-2">{filtered.map(n => <article key={n.id} className="rounded-xl border border-background-200 bg-background-50 p-4">
        <div className="flex flex-wrap items-center justify-between gap-2"><h3 className="font-semibold">{n.title || n.event || "Notification"}</h3><time className="text-xs text-foreground-500">{n.created_at ? new Date(n.created_at).toLocaleString("en-AU", { timeZone: rtoZone() }) : ""}</time></div>
        <p className="mt-2 whitespace-pre-wrap text-sm text-foreground-700">{n.message || "No message text"}</p>
        {n.application_id ? <Link className="mt-2 inline-block text-sm font-medium text-primary-600 underline" to={`/admin/applications/${n.application_id}`}>View application</Link> : null}
      </article>)}</div>}
    </section> : section === "Templates" ? <CommunicationTemplates /> : section === "Groups" ? <IntakeGroupsList /> : null}
  </main>;
}
