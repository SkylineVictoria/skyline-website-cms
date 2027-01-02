// STUDENT-BOARD (owner 2026-12-23): one ad, in a drawer over the board. First name only, "Current SLIT student", the category's safety tip;
// Save, Report and Message (something SLIT posted: "I am interested" instead).
// rule-policy: technical student-board 2026-12-23 owner (STUDENT-BOARD): words, limits and display of the Student board; no configurable value.
import { useState } from "react";
import Drawer from "@/components/ui/Drawer";
import { board, categoryOf, day, interestWords, JOB_NOTICE, messageOf, priceWords, SAFETY_TIPS, useBoardData, type Ad } from "@/lib/board";
import { Big, CategoryIcon, Photo, ReportDrawer, States } from "./parts";
import ApplyJob from "./ApplyJob";

export default function AdDrawer({ id, onClose, onChat }: { id: string; onClose: () => void; onChat: (chatId: string) => void }) {
  const { data: ad, error, loading, again } = useBoardData<Ad>("board_ad", { p_id: id });
  const [busy, setBusy] = useState("");
  const [err, setErr] = useState("");
  const [reporting, setReporting] = useState(false);
  const act = async (what: string, fn: () => Promise<void>) => { setBusy(what); setErr(""); try { await fn(); } catch (e) { setErr(messageOf(e)); } finally { setBusy(""); } };
  const c = ad ? categoryOf(ad.category) : null;
  return <Drawer title={ad?.title ?? "Ad"} width="narrow" testId="board-ad" onClose={onClose}>
    <div className="py-3">
      <States loading={loading} error={error} empty={!ad} emptyText="This ad is not on the board any more." onAgain={again}>
        {ad && c ? <div className="space-y-4">
          {ad.photo ? <Photo path={ad.photo} alt={ad.title} className="aspect-[4/3] w-full rounded-2xl" />
            : <div className="flex aspect-[5/2] w-full items-center justify-center rounded-2xl" style={{ backgroundColor: c.soft }}><CategoryIcon id={ad.category} size="h-16 w-16" /></div>}
          <div>
            <div className="flex flex-wrap items-center gap-2 text-xs font-semibold">
              <span className="rounded-full px-2 py-0.5" style={{ backgroundColor: c.soft, color: c.ink }}>{c.label}</span>
              {ad.kind === "job" ? <span className="rounded-full bg-[#FFF5D6] px-2 py-0.5 text-[#7A5A00]">{ad.employer ? "Employer job" : "SLIT job"}</span>
                : <span className="rounded-full bg-background-100 px-2 py-0.5">{ad.kind === "need" ? "Looking for" : "Offering"}</span>}
            </div>
            <p className="mt-2 font-heading text-2xl font-bold text-[#23282D]" data-testid="board-ad-price">{priceWords(ad) || "\u00a0"}</p>
            <h2 className="font-heading text-lg font-semibold text-[#23282D]">{ad.title}</h2>
            <p className="mt-1 text-sm text-foreground-600">{ad.suburb ? <><i className="ri-map-pin-line" aria-hidden /> {ad.suburb} · </> : null}Ends {day(ad.endsOn)}</p>
          </div>
          {ad.kind === "job" ? <dl className="grid grid-cols-1 gap-2 rounded-2xl bg-background-50 p-3 text-[15px]">
            {/* // rule-policy: technical website-cms-3 2027-01-02 owner (WEBSITE-CMS-3): drawing and steps of the website, its CMS screens and the employer job board; the database checks every value (fixed rules WEBSITE-CMS-3, EMPLOYER-JOBS); no configurable value. */}
            {([["Days and hours", ad.extra.daysHours], ["Job type", ad.extra.jobType], ["Pay", ad.extra.pay], ["Place", ad.extra.place]] as const).map(([k, v]) => v ? <div key={k}><dt className="text-xs font-semibold text-foreground-500">{k}</dt><dd>{String(v)}</dd></div> : null)}
          </dl> : null}
          {ad.details ? <p className="whitespace-pre-wrap break-words text-[15px] text-[#23282D]">{ad.details}</p> : null}
          <div className="flex items-center gap-3 rounded-2xl border border-background-200 p-3">
            <span className="flex h-10 w-10 items-center justify-center rounded-full bg-[#23282D] font-semibold text-white">{ad.who.slice(0, 1)}</span>
            {/* // rule-policy: technical board-staff-posts 2026-12-24 owner (BOARD-STAFF-POSTS): words and layout of the staff screens; the database decides; no configurable value. */}
            <span><span className="block font-semibold">{ad.mine ? "You" : ad.who}</span><span className="block text-xs text-foreground-600">{ad.employer ? "Outside employer, checked by SLIT" : ad.slit ? "Skyline (SLIT)" : ad.who === "Past student" ? "Past SLIT student" : "Current SLIT student"}</span></span>
          </div>
          <p className="rounded-2xl bg-[#FFF4EA] p-3 text-sm text-[#7A3D05]" data-testid="board-ad-tip"><i className="ri-shield-check-line" aria-hidden /> {ad.kind === "job" ? JOB_NOTICE : SAFETY_TIPS[ad.category]}</p>
          {ad.category === "jobs" && ad.kind !== "job" ? <p className="rounded-2xl bg-[#FFF5D6] p-3 text-sm text-[#7A5A00]">{JOB_NOTICE}</p> : null}
          {err ? <p role="alert" className="text-sm text-red-700">{err}</p> : null}
          {ad.mine ? <p className="rounded-2xl bg-background-50 p-3 text-sm">This is your ad. Change it in My ads.</p> : <div className="grid grid-cols-2 gap-2">
            <Big kind="soft" disabled={!!busy} onClick={() => void act("save", async () => { await board("board_save_toggle", { p_id: ad.id }, true); again(); })} testId="board-ad-save">
              <i className={ad.saved ? "ri-bookmark-fill" : "ri-bookmark-line"} aria-hidden />{ad.saved ? "Saved" : "Save"}</Big>
            {ad.reported ? <Big kind="line" disabled title="You reported this ad. A SLIT Admin will check it.">Reported</Big>
              : <Big kind="line" onClick={() => setReporting(true)} testId="board-ad-report"><i className="ri-flag-line" aria-hidden />Report</Big>}
            {ad.employer ? <div className="col-span-2"><ApplyJob ad={ad} /></div> : ad.slit
              ? <div className="col-span-2 [&>button]:w-full"><Big disabled={!!busy} onClick={() => void act("interest", async () => { await board("board_interest_toggle", { p_id: ad.id }, true); again(); })} testId="board-ad-interested">
                {ad.interested ? <><i className="ri-check-line" aria-hidden />Sent to SLIT (tap to undo)</> : interestWords(ad)}</Big>
                {ad.interested ? <p className="mt-2 text-sm text-foreground-600">{ad.kind === "job" ? "SLIT will invite you to talk if you are a good fit." : "SLIT will message you here."}</p> : null}</div>
              : <div className="col-span-2 [&>button]:w-full"><Big disabled={!!busy} onClick={() => void act("chat", async () => { const r = await board<{ id: string }>("board_chat_start", { p_ad: ad.id }, true); onChat(r.id); })} testId="board-ad-message">
                <i className="ri-chat-3-line" aria-hidden />{ad.chatId ? "Open chat" : "Message"}</Big></div>}
          </div>}
        </div> : null}
      </States>
    </div>
    {reporting && ad ? <ReportDrawer kind="ad" id={ad.id} onClose={() => { setReporting(false); again(); }} /> : null}
  </Drawer>;
}
