// STUDENT-BOARD (owner 2026-12-23): one ad for staff: its photo and words, its state, an Admin's decision and its history.
// rule-policy: technical student-board 2026-12-23 owner (STUDENT-BOARD): words, limits and display of the Student board; no configurable value.
import { brandText } from "@/lib/brandText";
import Drawer from "@/components/ui/Drawer";
import { Badge } from "@/pages/admin/components/ui";
import { categoryOf, day, dayTime, priceWords, useBoardData, type Ad } from "@/lib/board";
import { CategoryIcon, Photo } from "@/pages/agency/board/parts";
import { Decide, Loadable, Words } from "./shared";

export function AdBlock({ a }: { a: Ad }) {
  const c = categoryOf(a.category);
  return <div className="flex flex-col gap-3 sm:flex-row">
    {a.photo ? <Photo path={a.photo} alt={`Photo of ${a.title}`} className="h-40 w-full shrink-0 rounded-xl sm:w-48" /> : <CategoryIcon id={a.category} size="h-16 w-16" />}
    <div className="min-w-0 space-y-1">
    <div className="flex flex-wrap items-center gap-2 text-xs"><span className="rounded-full px-2 py-0.5 font-semibold" style={{ backgroundColor: c.soft, color: c.ink }}>{c.label}</span>
      <Badge>{a.kind === "job" ? brandText("SLIT job") : a.kind === "need" ? "Looking for" : "Offering"}</Badge><span className="text-foreground-500">{a.studentName ?? (a.staffName ? brandText(`SLIT · ${a.staffName}`) : brandText("SLIT"))} · ends {day(a.endsOn)}</span></div>
    {/* // rule-policy: technical board-staff-posts 2026-12-24 owner (BOARD-STAFF-POSTS): words and layout of the staff screens; the database decides; no configurable value. */}
    <p className="font-semibold">{a.title} <span className="font-normal text-foreground-600">{priceWords(a)}{a.suburb ? ` · ${a.suburb}` : ""}</span></p>
    {a.details ? <p className="whitespace-pre-wrap break-words text-sm text-foreground-700">{a.details}</p> : null}
    <Words hits={a.warningHits} unsafe={a.unsafe} />
  </div></div>;
}

export default function AdPreview({ id, onClose }: { id: string; onClose: () => void }) {
  const q = useBoardData<Ad>("board_ad", { p_id: id });
  return <Drawer title={q.data?.title ?? "Ad"} onClose={onClose} width="narrow" testId="board-admin-ad">
    <div className="space-y-4 py-4"><Loadable q={q} empty={() => false}>{(a) => <>
      <AdBlock a={a} />
      {/* // rule-policy: technical board-staff-posts 2026-12-24 owner (BOARD-STAFF-POSTS): words and layout of the staff screens; the database decides; no configurable value. */}
      <p className="text-sm">Status: <b>{a.hidden ? "hidden" : a.status}</b>{a.removedReason ? ` (${a.removedReason})` : ""}</p>
      {/* // rule-policy: technical board-staff-posts 2026-12-24 owner (BOARD-STAFF-POSTS): words and layout of the staff screens; the database decides; no configurable value. */}
      {a.history && a.status !== "removed" && a.status !== "deleted" ? <Decide kind="ad" id={a.id} approve={a.status === "waiting"} sendBack={a.kind !== "job" && (a.status === "waiting" || a.status === "live")} onDone={q.again} /> : null}
      {a.history ? <div><h3 className="mb-1 text-sm font-semibold">History</h3>
        {a.history?.length ? <ul className="space-y-1 text-xs">{a.history.map((h, i) => <li key={i}>{dayTime(h.at)} · <b>{h.action.replace(/_/g, " ")}</b>{h.by ? ` by ${h.by}` : ""}{h.note ? `: ${h.note}` : ""}</li>)}</ul> : <p className="text-xs text-foreground-500">No history yet.</p>}</div> : null}
    </>}</Loadable></div></Drawer>;
}
