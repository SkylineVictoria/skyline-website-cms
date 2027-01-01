import { rtoZone } from "@/lib/brandText";
import { useEffect, useMemo, useState } from "react";
import LoadingState from "@/components/ui/LoadingState";
import { supabase } from "@/pages/admin/lib/supabase";

interface Note { id: string; note_type: string | null; body: string; author: string | null; noted_at: string | null }
interface Profile { profile: Record<string, unknown>; imported_at: string; source_id: string | null }

const words = (k: string) => k.replace(/_/g, " ").replace(/([a-z])([A-Z])/g, "$1 $2").toLowerCase().replace(/^\w/, (c) => c.toUpperCase());
const show = (v: unknown) => (v === null || v === undefined ? "" : Array.isArray(v) ? v.map((x) => (typeof x === "object" ? JSON.stringify(x) : String(x))).join(", ")
  : typeof v === "object" ? JSON.stringify(v) : typeof v === "boolean" ? (v ? "Yes" : "No") : String(v));
const when = (v: string | null) => (v ? new Date(v).toLocaleString("en-AU", { dateStyle: "medium", timeStyle: "short", timeZone: rtoZone() }) : "");

/**
 * Student › aXcelerate record (AXCELERATE-STUDENT-EXTRAS, owner 2026-11-29: "we can't miss data"): the contact's comment and notes, then
 * every field aXcelerate sent on the last Refresh, whatever its name, so nothing from aXcelerate is hidden. Staff only.
 */
export default function StudentAxcelerateRecord({ studentId }: { studentId: string }) {
  const [profile, setProfile] = useState<Profile | null | undefined>(undefined);
  const [notes, setNotes] = useState<Note[]>([]);
  const [q, setQ] = useState("");
  useEffect(() => {
    let live = true;
    void Promise.all([
      supabase.from("student_external_profiles").select("profile,imported_at,source_id").eq("student_id", studentId).maybeSingle(),
      supabase.from("student_external_notes").select("id,note_type,body,author,noted_at").eq("student_id", studentId).order("noted_at", { ascending: false, nullsFirst: false }),
    ]).then(([p, n]) => { if (!live) return; setProfile((p.data as Profile | null) ?? null); setNotes((n.data ?? []) as Note[]); });
    return () => { live = false; };
  }, [studentId]);
  const rows = useMemo(() => Object.entries(profile?.profile ?? {})
    .filter(([, v]) => show(v).trim() !== "")
    .filter(([k, v]) => !q || `${k} ${words(k)} ${show(v)}`.toLowerCase().includes(q.toLowerCase()))
    .sort(([a], [b]) => a.localeCompare(b)), [profile, q]);
  if (profile === undefined) return <LoadingState variant="panel" rows={6} label="Loading the aXcelerate record" />;
  if (!profile) return <p className="rounded-xl border border-dashed border-background-300 p-6 text-center text-sm text-foreground-600">This student has no aXcelerate record yet. Use Refresh from aXcelerate.</p>;
  return <div className="space-y-4" data-testid="student-axcelerate-record">
    <section className="rounded-xl border border-background-200 bg-background-50">
      <h3 className="flex items-center gap-2 border-b border-background-200 px-4 py-3 font-heading text-sm font-semibold text-foreground-900">
        <i className="ri-sticky-note-line text-primary-600" aria-hidden="true" />Notes from aXcelerate <span className="font-normal text-foreground-500">{notes.length}</span></h3>
      {!notes.length ? <p className="px-4 py-3 text-sm text-foreground-600">aXcelerate has no comment or notes for this student.</p>
        : <ul className="divide-y divide-background-200">{notes.map((n) => <li key={n.id} className="px-4 py-3">
          <p className="text-xs text-foreground-500">{[n.note_type, n.author, when(n.noted_at)].filter(Boolean).join(" · ") || "Note"}</p>
          <p className="mt-1 whitespace-pre-wrap text-sm text-foreground-900">{n.body}</p>
        </li>)}</ul>}
    </section>
    <section className="rounded-xl border border-background-200 bg-background-50">
      <div className="flex flex-wrap items-center gap-3 border-b border-background-200 px-4 py-3">
        <h3 className="flex items-center gap-2 font-heading text-sm font-semibold text-foreground-900">
          <i className="ri-database-2-line text-primary-600" aria-hidden="true" />All aXcelerate details <span className="font-normal text-foreground-500">{rows.length}</span></h3>
        <span className="text-xs text-foreground-500">Contact {profile.source_id ?? ""} · read {when(profile.imported_at)}</span>
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find a field" aria-label="Find an aXcelerate field"
          className="ml-auto h-8 w-48 rounded-md border border-background-300 bg-background-50 px-2 text-sm" />
      </div>
      <dl className="grid gap-x-6 gap-y-3 p-4 text-sm sm:grid-cols-2 lg:grid-cols-3">{rows.map(([k, v]) => <div key={k} className="min-w-0">
        <dt className="text-xs font-medium text-foreground-500" title={k}>{words(k)}</dt>
        <dd className="break-words text-foreground-950">{show(v)}</dd>
      </div>)}</dl>
    </section>
  </div>;
}
