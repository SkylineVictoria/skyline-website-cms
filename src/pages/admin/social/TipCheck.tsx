import { useCallback, useEffect, useState } from "react";
import Drawer from "@/components/ui/Drawer";
import { useDataChanged } from "@/lib/liveData";
import { messageOf, social } from "./api";
import { Btn, input, Loading, Note } from "./kit";

/** Asks one trainer to check one car tip. The trainer opens a link, no sign-in, and says right or what to change. A person sends the message. */
interface State { trainer: string; answer: "right" | "change" | null; note: string | null; at: string; late: boolean; changed: boolean }
export default function TipCheck({ postId, onClose }: { postId: string; onClose: () => void }) {
  const [state, setState] = useState<State | null | undefined>(undefined), [name, setName] = useState(""), [message, setMessage] = useState(""), [busy, setBusy] = useState(false), [error, setError] = useState(""), [note, setNote] = useState("");
  const load = useCallback(() => social<State | null>("social_tip_state", { p_post: postId }).then(setState).catch((e) => { setError(messageOf(e)); setState((s) => s ?? null); }), [postId]);
  useEffect(() => { void load(); }, [load]); useDataChanged(load);
  const ask = async () => { setBusy(true); setError(""); try { const t = await social<string>("social_tip_ask", { p_post: postId, p_trainer: name }, true); setMessage(`Hi ${name.trim()}, please check this car tip before we post it: ${window.location.origin}/check-tip/${t}`); await load(); } catch (e) { setError(messageOf(e)); } finally { setBusy(false); } };
  const copy = async () => { try { await navigator.clipboard.writeText(message); setNote("Copied. Paste it in a message to the trainer."); } catch { setNote("Select the message and copy it."); } };
  const send = async () => { try { await navigator.share({ text: message }); } catch { /* closed again */ } };
  return <Drawer title="Ask a trainer to check it" width="narrow" testId="tip-check" onClose={() => { if (!busy) onClose(); }}><div className="space-y-4 py-4 text-base text-[#23282D]">
    {state === undefined ? <Loading label="Opening" /> : <>
      {/* // rule-policy: technical social SOCIAL: fixed; no configurable value. */}
      {state ? <div data-testid="tip-state">{state.answer === "right" ? <Note bad={state.changed}>{state.changed ? `${state.trainer} checked it, but the words changed after that. Ask again.` : `${state.trainer} says it is right.`}</Note> : state.answer === "change" ? <Note bad>{state.trainer} says: {state.note}</Note> : <Note bad={state.late}>{state.late ? `${state.trainer} did not answer in 14 days. Ask again.` : `Waiting for ${state.trainer}.`}</Note>}</div> : null}
      {/* // rule-policy: technical social SOCIAL: fixed; no configurable value. */}
      {message ? <><label className="block text-sm font-semibold">Message for the trainer<textarea readOnly rows={5} className={input} value={message} data-testid="tip-message" /></label><div className="flex flex-wrap gap-2">{typeof navigator.share === "function" ? <Btn icon="ri-share-line" onClick={() => void send()}>Send</Btn> : null}<Btn kind={typeof navigator.share === "function" ? "quiet" : "main"} icon="ri-file-copy-line" data-testid="tip-copy" onClick={() => void copy()}>Copy the message</Btn></div><p role="status" className="m-0 min-h-6 text-sm font-semibold">{note}</p></>
        // rule-policy: technical social SOCIAL: fixed; no configurable value.
        : <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); void ask(); }}><label className="block text-sm font-semibold">Name of the trainer<input className={input} maxLength={80} value={name} onChange={(e) => setName(e.target.value)} data-testid="tip-trainer" /></label><Btn type="submit" disabled={busy || name.trim().length < 2} data-testid="tip-ask">{busy ? "One moment…" : state ? "Ask again" : "Make the message"}</Btn></form>}
    </>}{error ? <Note bad>{error}</Note> : null}
  </div></Drawer>;
}
