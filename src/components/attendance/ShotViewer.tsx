// STAFF-ATTENDANCE (owner 2026-12-24): a day's screenshots by time. All screens of the same moment are shown together, with a larger view and next /
// previous. Pictures open through one-minute links and every opening is logged on the server.
// rule-policy: technical staff-attendance 2026-12-24 owner (STAFF-ATTENDANCE): picture layout; who may open them is decided in the database.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Button, Modal } from "@/pages/admin/components/ui";
import { openShots, shotViews, type Shot } from "@/lib/attendance";
import { fmtDateTime, fmtTime } from "@/lib/hrTime";

const PER_PAGE = 8;
type Moment = { group: string; at: string; late: boolean; shots: Shot[] };

export default function ShotViewer({ shots, timeZone, profileId, date }: { shots: Shot[]; timeZone: string; profileId: string; date: string }) {
  const moments = useMemo(() => {
    const by = new Map<string, Moment>();
    for (const s of shots) { const m = by.get(s.group); if (m) m.shots.push(s); else by.set(s.group, { group: s.group, at: s.at, late: s.late, shots: [s] }); }
    return [...by.values()].sort((a, b) => a.at.localeCompare(b.at));
  }, [shots]);
  const [page, setPage] = useState(0);
  const [large, setLarge] = useState<number | null>(null);
  const [urls, setUrls] = useState<Map<string, string>>(new Map());
  const [error, setError] = useState("");
  const [views, setViews] = useState<{ by: string; at: string; pictures: number }[] | null>(null);
  const asked = useRef(new Set<string>());
  const need = useCallback(async (list: Shot[]) => {
    const ids = list.map((s) => s.id).filter((id) => !asked.current.has(id));
    ids.forEach((id) => asked.current.add(id));
    for (let i = 0; i < ids.length; i += 16) {
      const part = ids.slice(i, i + 16);
      try {
        const got = await openShots(part);
        // kept as pictures in memory: the one-minute link may end while the drawer is still open
        const ready = await Promise.all([...got].map(async ([id, url]) => { if (!url) return null; const r = await fetch(url); return r.ok ? [id, URL.createObjectURL(await r.blob())] as const : null; }));
        setUrls((old) => { const next = new Map(old); for (const x of ready) if (x) next.set(x[0], x[1]); return next; });
        setError("");
      } catch (e) { part.forEach((id) => asked.current.delete(id)); setError(e instanceof Error ? e.message : "The screenshots could not be opened."); }
    }
  }, []);
  const all = useRef(urls);
  useEffect(() => { all.current = urls; }, [urls]);
  useEffect(() => () => { all.current.forEach((u) => URL.revokeObjectURL(u)); }, []);
  const pages = Math.max(1, Math.ceil(moments.length / PER_PAGE)), shown = moments.slice(page * PER_PAGE, (page + 1) * PER_PAGE), wanted = shown.map((m) => m.group).join();
  // eslint-disable-next-line react-hooks/exhaustive-deps -- the moments on this page
  useEffect(() => { void need(shown.flatMap((m) => m.shots)); }, [wanted, need]);
  const open = large === null ? null : moments[large];
  useEffect(() => { if (open) void need(open.shots); }, [open, need]);
  const step = useCallback((by: number) => setLarge((n) => (n === null ? n : Math.min(moments.length - 1, Math.max(0, n + by)))), [moments.length]);
  const isOpen = large !== null;
  useEffect(() => {
    if (!isOpen) return;
    // Esc closes the picture only: marked as handled first, so the person's drawer behind it stays open
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") e.preventDefault(); if (e.key === "ArrowLeft") step(-1); if (e.key === "ArrowRight") step(1); };
    window.addEventListener("keydown", key, true);
    return () => window.removeEventListener("keydown", key, true);
  }, [isOpen, step]);

  const picture = (s: Shot, big = false) => urls.get(s.id)
    ? <img key={s.id} src={urls.get(s.id)} alt={`Screen ${s.screen} at ${fmtTime(s.at, timeZone)}`} className={big ? "w-full rounded-md border border-background-200" : "h-20 w-auto rounded border border-background-200 object-cover"} />
    : <span key={s.id} className={`skel-shimmer rounded bg-background-200 ${big ? "h-72 w-full" : "h-20 w-32"}`} />;
  if (!moments.length) return <p className="text-sm text-foreground-600">No screenshots on this day.</p>;
  return <div data-testid="shots">
    {error ? <p role="alert" className="mb-2 text-sm text-primary-800">{error}</p> : null}
    <ul className="grid gap-3 sm:grid-cols-2">{shown.map((m, i) => <li key={m.group}>
      <button type="button" onClick={() => setLarge(page * PER_PAGE + i)} className="w-full cursor-pointer rounded-md border border-background-200 p-2 text-left hover:border-primary-300" data-testid="shot-moment">
        <span className="flex flex-wrap gap-2">{m.shots.map((s) => picture(s))}</span>
        <span className="mt-1 block text-xs text-foreground-600">{fmtTime(m.at, timeZone)}{m.shots.length > 1 ? ` · ${m.shots.length} screens` : ""}{m.late ? " · sent late" : ""}</span>
      </button></li>)}</ul>
    <div className="mt-3 flex flex-wrap items-center gap-2 text-sm text-foreground-600">
      {pages > 1 ? <><Button size="sm" variant="outline" disabled={page === 0} onClick={() => setPage(page - 1)}>Earlier</Button><span>{page + 1} of {pages}</span><Button size="sm" variant="outline" disabled={page + 1 >= pages} onClick={() => setPage(page + 1)}>Later</Button></> : null}
      <button type="button" className="cursor-pointer underline" onClick={() => { if (views) setViews(null); else void shotViews(profileId, date).then(setViews, (e: Error) => setError(e.message)); }}>{views ? "Hide who opened them" : "Who opened them"}</button>
    </div>
    {views ? <ul className="mt-2 space-y-1 text-sm text-foreground-700" data-testid="shot-views">{views.length ? views.map((v) => <li key={`${v.by}${v.at}`}>{v.by || "Unknown"} · {fmtDateTime(v.at, timeZone)} · {v.pictures} picture{v.pictures === 1 ? "" : "s"}</li>) : <li>Nobody yet.</li>}</ul> : null}
    <Modal open={!!open} width="max-w-5xl" title={open ? `Screenshot at ${fmtTime(open.at, timeZone)}` : ""} onClose={() => setLarge(null)}
      footer={<><Button variant="outline" icon="ri-arrow-left-line" disabled={!large} onClick={() => step(-1)} data-testid="shot-previous">Previous</Button><Button variant="outline" icon="ri-arrow-right-line" disabled={large === null || large >= moments.length - 1} onClick={() => step(1)} data-testid="shot-next">Next</Button></>}>
      {open ? <div className={`grid gap-4 ${open.shots.length > 1 ? "lg:grid-cols-2" : ""}`}>{open.shots.map((s) => <figure key={s.id}>{picture(s, true)}{open.shots.length > 1 ? <figcaption className="mt-1 text-xs text-foreground-600">Screen {s.screen}</figcaption> : null}</figure>)}</div> : null}
    </Modal>
  </div>;
}
