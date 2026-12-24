import { useEffect, useRef, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { supabase } from "@/pages/admin/lib/supabase";

/** SOCIAL: a tracked link in a post. Counts the tap (nothing about the person) and opens the page it stands for. */
export default function GoPage() {
  const { code = "" } = useParams(), started = useRef(false), [gone, setGone] = useState(false);
  useEffect(() => { if (started.current) return; started.current = true; void supabase.rpc("social_link_open", { p_code: code }).then(({ data }) => { if (typeof data === "string" && data.startsWith("https://")) window.location.replace(data); else setGone(true); }); }, [code]);
  // rule-policy: technical social 2026-12-23 owner (SOCIAL): fixed module rule; no configurable value.
  return <main className="flex min-h-screen flex-col items-center justify-center gap-3 p-6 text-center">{gone ? <><h1 className="font-heading text-2xl font-bold">This link has ended</h1><Link to="/our-courses" className="font-semibold underline">See our courses</Link></> : <p role="status">Opening…</p>}</main>;
}
