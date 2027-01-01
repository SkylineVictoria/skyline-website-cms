import { ownColour } from "@/lib/ownColour";
import { useCallback, useEffect, useState } from "react";
import { useParams } from "react-router-dom";
import { supabase } from "@/pages/admin/lib/supabase";
import { Shell } from "./EnquirePage";

/** SOCIAL part 10: one trainer checks one car tip from their own link. No sign-in; nothing else can be seen from here. */
interface Tip { trainer: string; words: string; bigWords: string; answer: string | null }
const button = "min-h-[48px] w-full rounded-xl px-4 text-base font-semibold disabled:opacity-50";
export default function TipPage() {
  const { token = "" } = useParams(), [tip, setTip] = useState<Tip | null | undefined>(undefined), [failed, setFailed] = useState(false), [change, setChange] = useState(false), [note, setNote] = useState(""), [busy, setBusy] = useState(false), [error, setError] = useState("");
  const load = useCallback(() => { setFailed(false); void supabase.rpc("social_tip_open", { p_token: token }).then(({ data, error: e }) => { if (e) setFailed(true); else setTip(data as Tip | null); }); }, [token]);
  useEffect(load, [load]);
  const answer = async (right: boolean) => { setBusy(true); setError(""); const { error: e } = await supabase.rpc("social_tip_answer", { p_token: token, p_right: right, p_note: right ? null : note }); setBusy(false); if (e) setError(!navigator.onLine || !e.code ? "No internet connection. Your words are kept. Try again." : e.message); else setTip((t) => t && { ...t, answer: right ? "right" : "change" }); };
  if (failed) return <Shell><p role="alert">The page could not load. Check your internet connection.</p><button type="button" className={`mt-3 border border-[#8A9097] ${button}`} onClick={load}>Try again</button></Shell>;
  // rule-policy: technical social SOCIAL: fixed; no configurable value.
  if (tip === undefined) return <Shell><p role="status">Opening…</p></Shell>;
  if (!tip) return <Shell><h1 className="m-0 font-heading text-2xl font-bold">This link does not work any more</h1><p className="mt-2">Ask the person who sent it for a new one.</p></Shell>;
  // rule-policy: technical social SOCIAL: fixed; no configurable value.
  if (tip.answer) return <Shell><div role="status" className="text-center" data-testid="tip-done"><i className="ri-checkbox-circle-fill text-5xl text-[#0F766E]" aria-hidden="true" /><h1 className="m-0 mt-2 font-heading text-2xl font-bold">Thank you, {tip.trainer}</h1><p className="mt-2">Your answer is saved.</p></div></Shell>;
  return <Shell><p className="m-0">Hi {tip.trainer}</p><h1 className="m-0 font-heading text-2xl font-bold">Is this car tip right?</h1>
    <div className="mt-4 rounded-xl bg-[#ECEEF0] p-4" data-testid="tip-words">{tip.bigWords ? <b className="mb-2 block font-heading text-lg">{tip.bigWords}</b> : null}<p className="m-0 whitespace-pre-wrap break-words">{tip.words}</p></div>
    {/* // rule-policy: technical social SOCIAL: fixed; no configurable value. */}
    <div className="mt-4 space-y-3">{change ? <><label className="block font-semibold">What needs to change?<textarea rows={4} maxLength={1000} className="mt-1 w-full rounded-xl border border-[#8A9097] p-3 text-base font-normal" value={note} onChange={(e) => setNote(e.target.value)} data-testid="tip-note" /></label><button type="button" className={button} style={{ backgroundColor: ownColour().bg, color: ownColour().ink }} disabled={busy || !note.trim()} data-testid="tip-send" onClick={() => void answer(false)}>{busy ? "Sending…" : "Send"}</button><button type="button" className={`border border-[#8A9097] ${button}`} onClick={() => setChange(false)}>Back</button></>
      : <><button type="button" className={button} style={{ backgroundColor: ownColour().bg, color: ownColour().ink }} disabled={busy} data-testid="tip-right" onClick={() => void answer(true)}>Yes, it is right</button><button type="button" className={`border border-[#8A9097] ${button}`} data-testid="tip-change" onClick={() => setChange(true)}>It needs a change</button></>}</div>
    {error ? <p role="alert" className="mt-3 text-red-800">{error}</p> : null}</Shell>;
}
