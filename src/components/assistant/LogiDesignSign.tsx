import { useRef, useState } from "react";
import { getDesignTarget, ideaPicture } from "@/lib/designChat";

// DESIGN-BOX (owner 2026-12-26: "don't move to Logi, just have text box come to same page, Logi is giving clutter"): on every screen where
// a design is made, the admin types what they want in a text box on that screen. The message goes to the same designer Logi talked to;
// the answer shows under the box and the design changes on the screen. Logi no longer opens beside the screen. Shown only where an Admin
// has AI design switched on for the place (Business rules).
// rule-policy: technical design-box 2026-12-26 owner (DESIGN-BOX): the on-page design box (fixed rule DESIGN-BOX); display only, no configurable value.
export default function LogiDesignSign({ on, text, undo, lastPrompt, testId = "logi-design-sign" }: {
  on: boolean; text?: string; undo?: (() => void) | null; lastPrompt?: string; testId?: string;
}) {
  const [value, setValue] = useState("");
  const [picture, setPicture] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [reply, setReply] = useState<{ text: string; bad: boolean } | null>(null);
  const file = useRef<HTMLInputElement>(null);
  if (!on) return null;
  const send = async (said: string) => {
    const q = said.trim();
    const target = getDesignTarget();
    if (!q || busy) return;
    if (!target) { setReply({ text: "The designer is not ready on this screen yet. Please try again in a moment.", bad: true }); return; }
    setBusy(true); setReply(null);
    try { const r = await target.send(q, picture); setReply({ text: r, bad: false }); setValue(""); setPicture(null); }
    catch (e) { setReply({ text: e instanceof Error ? e.message : "That did not work. Please try again.", bad: true }); }
    finally { setBusy(false); }
  };
  const suggestions = getDesignTarget()?.suggestions.slice(0, 3) ?? [];
  return <div className="space-y-1.5 rounded-lg border border-purple-300 bg-purple-50/60 p-2 text-sm" data-testid={testId}>
    {/* // rule-policy: technical design-box 2026-12-26 owner (DESIGN-BOX / NEW-VERSION-FIRST): the on-page design box and next-version saving (fixed rules LOGI-DESIGN, NEW-VERSION-FIRST); display and steps the server enforces, no configurable value. */}
    <form className="flex items-end gap-1.5" onSubmit={(e) => { e.preventDefault(); void send(value); }}>
      {/* // rule-policy: technical design-box 2026-12-26 owner (DESIGN-BOX / NEW-VERSION-FIRST): the on-page design box and next-version saving (fixed rules LOGI-DESIGN, NEW-VERSION-FIRST); display and steps the server enforces, no configurable value. */}
      <textarea className="min-h-[2.5rem] flex-1 resize-y rounded-md border border-purple-300 bg-white px-3 py-2 text-sm" rows={1} maxLength={1500} value={value} disabled={busy}
        placeholder="Tell the designer what you want, e.g. “logo on the left, navy headings”" title={text} aria-label="Tell the designer what you want" onChange={(e) => setValue(e.target.value)}
        /* // rule-policy: technical design-box 2026-12-26 owner (DESIGN-BOX / NEW-VERSION-FIRST): the on-page design box and next-version saving (fixed rules LOGI-DESIGN, NEW-VERSION-FIRST); display and steps the server enforces, no configurable value. */
        onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); void send(value); } }} data-testid={`${testId}-input`} />
      <button type="button" className="rounded-md border border-purple-300 bg-white px-2 py-2 text-purple-800 hover:bg-purple-100 disabled:opacity-50" disabled={busy} title="Add a picture of a design you like (PNG, JPEG or WebP)" aria-label="Add a picture of a design you like" onClick={() => file.current?.click()}><i className="ri-image-add-line" aria-hidden="true" /></button>
      <input ref={file} type="file" accept="image/png,image/jpeg,image/webp" className="sr-only" data-testid={`${testId}-picture-input`}
        onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) void ideaPicture(f).then(setPicture, (err) => setReply({ text: err instanceof Error ? err.message : "That picture could not be used.", bad: true })); }} />
      {/* // rule-policy: technical design-box 2026-12-26 owner (DESIGN-BOX / NEW-VERSION-FIRST): the on-page design box and next-version saving (fixed rules LOGI-DESIGN, NEW-VERSION-FIRST); display and steps the server enforces, no configurable value. */}
      <button type="submit" className="rounded-md bg-purple-700 px-3 py-2 text-sm font-semibold text-white hover:bg-purple-800 disabled:cursor-not-allowed disabled:opacity-50" disabled={busy || !value.trim()} title={value.trim() ? undefined : "Type what you want first"} data-testid={`${testId}-send`}>{busy ? "Designing…" : "Design"}</button>
    </form>
    {picture ? <p className="flex items-center gap-2 text-xs text-purple-900" data-testid={`${testId}-picture`}><img src={picture} alt="Your design idea" className="h-10 rounded border border-background-200" />Goes to the AI with your next message.
      <button type="button" className="underline" onClick={() => setPicture(null)}>Remove</button></p> : null}
    {!busy && !reply && !value && suggestions.length ? <div className="flex flex-wrap gap-1">{suggestions.map((q) => <button key={q} type="button" className="rounded-full border border-purple-200 bg-white px-2 py-0.5 text-xs text-purple-900 hover:bg-purple-100" onClick={() => void send(q)}>{q}</button>)}</div> : null}
    {/* // rule-policy: technical design-box 2026-12-26 owner (DESIGN-BOX / NEW-VERSION-FIRST): the on-page design box and next-version saving (fixed rules LOGI-DESIGN, NEW-VERSION-FIRST); display and steps the server enforces, no configurable value. */}
    {reply ? <p role="status" className={`whitespace-pre-wrap rounded-md border px-2 py-1 text-xs ${reply.bad ? "border-amber-300 bg-amber-50 text-amber-900" : "border-purple-200 bg-white text-purple-950"}`} data-testid={`${testId}-reply`}>{reply.text}</p> : null}
    {undo || lastPrompt ? <div className="flex flex-wrap items-center gap-3 text-xs">
      {undo ? <button type="button" className="font-semibold text-purple-800 underline" onClick={undo} data-testid={`${testId}-undo`}>Undo the last design change</button> : null}
      {lastPrompt ? <details className="min-w-0 flex-1" data-testid={`${testId}-prompt`}><summary className="cursor-pointer text-purple-900">See the exact text the AI was given</summary>
        <pre className="mt-1 max-h-60 overflow-auto whitespace-pre-wrap rounded border border-background-200 bg-white p-2 text-[11px] leading-snug">{lastPrompt}</pre></details> : null}
    </div> : null}
  </div>;
}
