// BOARD-STAFF-POSTS (owner 2026-12-24): "Post to the board": choose what to post, then its form opens in the same place.
// rule-policy: technical board-staff-posts 2026-12-24 owner (BOARD-STAFF-POSTS): the five things staff post; no configurable value.
import { useState } from "react";
import Drawer from "@/components/ui/Drawer";
import { newKey } from "@/lib/board";
import { AskDrawer } from "@/pages/agency/board/Talk";
import { JobDrawer, NewsDrawer } from "./BoardWriteTabs";
import { newAd, NO_JOB, NO_NEWS, POST_KINDS, type PostKind } from "./forms";
import StaffAdDrawer from "./StaffAdDrawer";


export function PostTiles({ onPick, className = "" }: { onPick: (k: PostKind) => void; className?: string }) {
  return <div className={`grid gap-3 ${className}`}>{POST_KINDS.map((k) => <button key={k.id} type="button" onClick={() => onPick(k.id)} data-testid={`board-pick-${k.id}`}
    // rule-policy: technical board-staff-posts 2026-12-24 owner (BOARD-STAFF-POSTS): words and layout of the staff screens; the database decides; no configurable value.
    className="flex items-center gap-3 rounded-card border border-background-200 bg-background-50 p-3 text-left transition-colors hover:border-primary-400">
    <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl" style={{ backgroundColor: k.soft, color: k.ink }}><i className={`${k.icon} text-xl`} aria-hidden /></span>
    <span><span className="block font-semibold text-foreground-950">{k.label}</span><span className="block text-xs text-foreground-600">{k.hint}</span></span></button>)}</div>;
}

// rule-policy: technical board-staff-posts 2026-12-24 owner (BOARD-STAFF-POSTS): words and layout of the staff screens; the database decides; no configurable value.
export default function BoardPost({ what, admin, onPick, onClose, onDone }: { what: PostKind | "menu"; admin: boolean; onPick: (k: PostKind) => void; onClose: () => void; onDone: () => void }) {
  const [key] = useState(newKey);
  const [ad] = useState(newAd);
  if (what === "menu") return <Drawer title="What do you want to post?" width="narrow" onClose={onClose} testId="board-post-menu">
    {/* // rule-policy: technical board-staff-posts 2026-12-24 owner (BOARD-STAFF-POSTS): words and layout of the staff screens; the database decides; no configurable value. */}
    <div className="py-4"><PostTiles onPick={onPick} /><p className="mt-4 text-sm text-foreground-600">{admin ? "It goes live when you post it." : "An Admin approves it before students see it."}</p></div></Drawer>;
  if (what === "job") return <JobDrawer value={{ ...NO_JOB, key }} admin={admin} onClose={onClose} onSaved={onDone} />;
  if (what === "topic") return <AskDrawer id={null} staff onClose={onClose} onDone={onClose} />;
  if (what === "ad") return <StaffAdDrawer value={ad} admin={admin} onClose={onClose} onSaved={onDone} />;
  return <NewsDrawer value={{ ...NO_NEWS, kind: what, key }} admin={admin} onClose={onClose} onSaved={onDone} />;
}
