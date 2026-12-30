// STUDENT-BOARD (owner 2026-12-23): one ad in a list, the same for students and on the staff overview.
// rule-policy: technical student-board 2026-12-23 owner (STUDENT-BOARD): words, limits and display of the Student board; no configurable value.
import { brandText } from "@/lib/brandText";
import { day, priceWords, type Ad } from "@/lib/board";
import { CategoryIcon, Photo } from "./parts";

export function AdCard({ ad, onOpen }: { ad: Ad; onOpen: () => void }) {
  return <button type="button" onClick={onOpen} data-testid="board-ad-card" className="flex w-full gap-3 rounded-2xl border border-background-200 bg-white p-3 text-left hover:border-[#F58220]/50">
    {ad.photo ? <Photo path={ad.photo} alt="" className="h-20 w-20 shrink-0 rounded-xl" /> : <CategoryIcon id={ad.category} size="h-20 w-20" />}
    <span className="min-w-0 flex-1">
      <span className="flex items-start justify-between gap-2"><span className="line-clamp-2 font-semibold text-[#23282D]">{ad.title}</span>
        {/* // rule-policy: technical board-staff-posts 2026-12-24 owner (BOARD-STAFF-POSTS): words and layout of the staff screens; the database decides; no configurable value. */}
        <span className="shrink-0 font-heading font-bold text-[#23282D]">{priceWords(ad)}</span></span>
      <span className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-[13px] text-foreground-600">
        {ad.pinned ? <span className="rounded-full bg-[#23282D] px-2 text-[11px] font-semibold text-white">Pinned</span> : null}
        {ad.kind === "job" ? <span className="rounded-full bg-[#FFF5D6] px-2 text-[11px] font-semibold text-[#7A5A00]">{brandText("SLIT job")}</span>
          : <>{ad.slit ? <span className="rounded-full bg-[#FDECDC] px-2 text-[11px] font-semibold text-[#9A4A06]">{brandText("SLIT")}</span> : null}<span className="rounded-full bg-background-100 px-2 text-[11px] font-semibold">{ad.kind === "need" ? "Looking for" : "Offering"}</span></>}
        {ad.suburb ? <span><i className="ri-map-pin-line" aria-hidden /> {ad.suburb}</span> : null}
        <span>Ends {day(ad.endsOn)}</span></span>
    </span>
  </button>;
}
