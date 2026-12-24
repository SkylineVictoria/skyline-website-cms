import { useEffect, useState } from "react";
import type { Institution } from "@/lib/digitalId";
import { posterFile, SHAPES, type Poster } from "@/lib/socialPoster";
import { social, type Look } from "./api";
import { addMedia, type Line, type Media, type Account, type PlatformId, type Post } from "./model";

export interface Topic { id: string; name: string; paused: boolean; posts: number }
export type Words = Pick<Post, "title" | "body" | "bigWords" | "alt" | "courseId" | "linkUrl" | "people" | "permissionIds" | "platforms" | "lines"> & { look: Look };
export interface Kept { id: string; topicId: string; post: Words; reuse: "again" | "once"; stop: "never" | "date" | "times"; stopOn: string | null; stopTimes: number | null; by: string | null; why: string | null; used: number; media: Media | null }
export interface Library { topics: Topic[]; slots: { weekday: number; at: string; topicId: string }[]; posts: Kept[] }
export type Saving = Omit<Kept, "by" | "why" | "used" | "media">;
/** The places a new post goes to: the connected ones that take a picture; none connected yet = Facebook and Instagram. */
export const usualPlaces = (a: { platform: PlatformId; inUse: boolean; state: string }[]): PlatformId[] => { const r = a.filter((x) => x.inUse && x.state === "connected" && !["x", "tiktok", "youtube"].includes(x.platform)).map((x) => x.platform); return r.length ? r : ["facebook", "instagram"]; };
/** Draws the finished picture, then keeps the post in the Library. */
export async function keepPost(k: Saving, inst: Institution | null, photo: HTMLImageElement | null) {
  let mediaId: string | null = null; const s = SHAPES["4:5"], path = k.post.lines[0]?.path;
  if (k.post.bigWords.trim() || photo) { if (!inst) throw new Error("Our details are still loading. Try again."); const p: Poster = { words: k.post.bigWords, look: k.post.look, shape: "4:5", photo }; mediaId = (await addMedia(await posterFile(p, inst), { width: s.w, height: s.h })).id; }
  const lines: Line[] = [{ text: "", shape: "4:5", ...(path ? { path } : {}) }];
  await social("social_library_save", { p: { ...k, post: { ...k.post, lines, mediaId } } }, true);
}
export const usePlaces = () => { const [p, setP] = useState<PlatformId[]>(["facebook", "instagram"]); useEffect(() => { void social<Account[]>("social_accounts_list").then((a) => setP(usualPlaces(a))).catch(() => undefined); }, []); return p; };
