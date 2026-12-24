import { useCallback, useEffect, useState } from "react";
import { useDataChanged } from "@/lib/liveData";
import { messageOf, social, type SocialRole } from "./api";
import { Btn, Note, Panel, Problem } from "./kit";

interface Asking { on: boolean; link: string | null; stars: number | null; reviews: number | null; connected: boolean; testing: boolean; asked: number; text: string }
/** Stars in words for a screen reader, and drawn for everyone else. */
export function Stars({ n }: { n: number }) { return <span role="img" aria-label={`${n} out of 5 stars`} className="whitespace-nowrap text-[#B45309]">{[1, 2, 3, 4, 5].map((i) => <i key={i} className={i <= Math.round(n) ? "ri-star-fill" : "ri-star-line"} aria-hidden="true" />)}</span>; }
/** Above the reviews: the average, and "Ask for a review" (off until an Admin turns it on). */
export default function ReviewsBar({ role }: { role: SocialRole }) {
  const [a, setA] = useState<Asking | null>(null), [error, setError] = useState(""), [busy, setBusy] = useState(false), [see, setSee] = useState(false);
  const load = useCallback(() => social<Asking>("social_review_asking").then((x) => { setA(x); setError(""); }).catch((e) => setError(messageOf(e))), []);
  useEffect(() => { void load(); }, [load]); useDataChanged(load);
  if (!a) return error ? <Problem message={error} retry={() => void load()} /> : <div className="h-[92px] rounded-[20px] bg-white" aria-busy="true" />;
  const turn = async () => { if (busy) return; setBusy(true); try { setA(await social<Asking>("social_review_asking_set", { p_on: !a.on }, true)); setError(""); } catch (e) { setError(messageOf(e)); } finally { setBusy(false); } };
  // rule-policy: technical social SOCIAL: fixed; no configurable value.
  const admin = role === "admin";
  return <Panel title="Ask for a review" note="One email, the day after a student finishes a course. The same words for everyone. No gifts." testId="reviews-bar">
    {a.stars !== null ? <p className="m-0 mb-3 text-lg font-semibold" data-testid="stars">{a.stars.toFixed(1)} <Stars n={a.stars} /> {a.reviews !== null ? <span className="text-base font-normal">{a.reviews} {a.reviews === 1 ? "review" : "reviews"} on Google</span> : null}</p> : null}
    <div className="flex flex-wrap items-center gap-2"><span className="mr-2 font-semibold" data-testid="asking">{a.on ? "On" : "Off"}{a.asked ? ` · ${a.asked} asked` : ""}</span>
      {admin ? <Btn kind={a.on ? "quiet" : undefined} disabled={busy || (!a.on && !(a.connected && a.link))} data-testid="asking-turn" onClick={() => void turn()}>{busy ? "One moment…" : a.on ? "Turn off" : "Turn on"}</Btn> : null}
      <Btn kind="quiet" aria-expanded={see} data-testid="asking-see" onClick={() => setSee(!see)}>{see ? "Close the email" : "See the email"}</Btn></div>
    {!a.on && !(a.connected && a.link) ? <p className="m-0 mt-2 text-sm text-[#4A4F55]">Connect Google Business first, in Accounts.</p> : a.on && a.testing ? <p className="m-0 mt-2 text-sm text-[#4A4F55]">Testing mode is on. Nothing is sent.</p> : null}
    {see ? <pre className="m-0 mt-3 whitespace-pre-wrap break-words rounded-xl bg-[#ECEEF0] p-3 font-sans text-sm" data-testid="asking-text">{a.text.replace("{link}", "[the Google review page]").replace("{stop}", "[stop link]")}</pre> : null}
    {error ? <div className="mt-3"><Note bad>{error}</Note></div> : null}</Panel>;
}
