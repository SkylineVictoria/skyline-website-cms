import { brandText } from "@/lib/brandText";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { useNavigate } from "react-router-dom";
import Drawer from "@/components/ui/Drawer";
import DatePicker from "@/components/ui/DatePicker";
import LogiLauncher from "@/components/assistant/LogiLauncher";
import { ideaPicture, setLogiBeside, useDesignTarget } from "@/lib/designChat";

// ASSISTANT-EVERYWHERE (owner 2026-12-11: "chatbot should be enough / I don't want no body to fill forms bot should handle with few
// clicks"): the chat drawer shared by the Agency, Student and CMS assistants. A task runs as a chat: the assistant asks one thing at a
// time, offers the answers as chips (tap one) and takes a short typed answer when a chip can't hold it (a name, a day, a sentence).
// Records open in their drawer over the screen (STAY-ON-SCREEN); a page opens behind the assistant, which then closes.
// rule-policy: technical assistant-everywhere 2026-12-11 owner (ASSISTANT-EVERYWHERE): the shared chat drawer; no configurable value.

export type Choice = { label: string; value: string; testid?: string; /** The step's main action: a filled button. */ primary?: boolean };
/** One question of a task: chips to tap and/or a short typed answer, sent to onAnswer. */
export type Step = {
  prompt: ReactNode;
  chips?: Choice[];
  /** "text" (default), "date" or "none" (chips only). */
  input?: "text" | "date" | "none" | "files";
  /** input "files": the file types accepted, and what to do with the files chosen (several at once). */
  accept?: string;
  onFiles?: (files: File[]) => void | Promise<void>;
  placeholder?: string;
  /** Adds a Skip chip that answers "". */
  skippable?: boolean;
  onAnswer: (value: string, label: string) => void | Promise<void>;
};
export type Bot = {
  say: (body: ReactNode) => void;
  ask: (step: Step) => void;
  /** Ends the task being asked (no question waiting). */
  done: () => void;
  go: (to: string) => void;
  link: (to: string, label: string, testid?: string) => ReactNode;
  /** What the assistant is doing while a step runs (e.g. the document scanner); shown in place of "…" until the step ends or null. */
  working: (body: ReactNode | null) => void;
  /** A chip inside a message: tapping it shows its label as the person's answer and runs the action. */
  chip: (label: string, action: () => void | Promise<void>, testid?: string) => ReactNode;
};
type Msg = { id: number; from: "you" | "bot"; body: ReactNode; greet?: boolean };

// LOGI-LOOK (owner 2026-12-11: "Fix colors and ui of logi"): Logi's avatar, bubbles sized to their text (Logi on the left in white,
// the person's answers on the right in the brand colour), chips as clear tap targets, the main action as a filled button, typing dots.
// rule-policy: technical logi-look 2026-12-11 owner (LOGI-LOOK): tap-target sizes of the chat; no configurable value.
export const chipClass = "inline-flex min-h-[34px] items-center rounded-full border border-primary-300 bg-white px-3 py-1 text-xs font-semibold text-primary-700 shadow-sm transition-colors hover:border-primary-500 hover:bg-primary-50 disabled:opacity-50";
// rule-policy: technical logi-look 2026-12-11 owner (LOGI-LOOK): tap-target sizes of the chat; no configurable value.
const primaryClass = "inline-flex min-h-[40px] items-center gap-1.5 rounded-full bg-primary-600 px-4 py-2 text-sm font-semibold text-white shadow-sm transition-colors hover:bg-primary-700 disabled:opacity-50";
// rule-policy: technical logi-look 2026-12-11 owner (LOGI-LOOK): tap-target sizes of the chat; no configurable value.
const quietClass = "inline-flex min-h-[34px] items-center rounded-full px-3 py-1 text-xs font-semibold text-foreground-600 transition-colors hover:bg-background-100 hover:text-foreground-900";
// rule-policy: technical logi-look 2026-12-11 owner (LOGI-LOOK): tap-target sizes of the chat; no configurable value.
const dropClass = "flex min-h-[72px] w-full cursor-pointer flex-col items-center justify-center gap-0.5 rounded-2xl border-2 border-dashed border-primary-300 bg-primary-50/40 px-3 py-2 text-sm font-semibold text-primary-800 transition-colors hover:border-primary-500 hover:bg-primary-50";
// rule-policy: technical logi-look 2026-12-11 owner (LOGI-LOOK): tap-target sizes of the chat; no configurable value.
const inputClass = "min-h-[44px] min-w-0 flex-1 rounded-full border border-background-300 bg-white px-4 text-sm shadow-sm outline-none transition focus:border-primary-500 focus:ring-2 focus:ring-primary-100";
// rule-policy: technical logi-look 2026-12-11 owner (LOGI-LOOK): tap-target sizes of the chat; no configurable value.
const sendClass = "inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-full bg-primary-600 text-lg text-white shadow-sm transition-colors hover:bg-primary-700 disabled:bg-background-200 disabled:text-foreground-400 disabled:shadow-none";
const Avatar = ({ size = "sm" }: { size?: "sm" | "md" }) => (
  <span aria-hidden="true" className={`inline-flex shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-primary-500 to-primary-700 text-white shadow-sm ${size === "md" ? "h-9 w-9 text-lg" : "h-7 w-7 text-sm"}`}>
    <i className="ri-robot-2-line" /></span>);

// LOGI (owner 2026-12-11: "Let's give bot name logi"): the assistant is called Logi (button, drawer title, greetings).
// rule-policy: technical logi 2026-12-11 owner (LOGI): the assistant's name; no configurable value.
export default function AssistantShell({ greeting, suggestions, onText, isRecord, placeholder, label = "Logi", raised = false }: {
  greeting: ReactNode;
  suggestions: ReadonlyArray<{ label: string; run: (bot: Bot) => void | Promise<void>; testid?: string }>;
  onText: (text: string, bot: Bot) => void | Promise<void>;
  /** Addresses that open in the record drawer (the assistant stays open behind them). */
  isRecord: (to: string) => boolean;
  placeholder: string;
  label?: string;
  /** Sits higher (the CMS has more on the bottom of its screens). */
  raised?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [messages, setMessages] = useState<Msg[]>([]);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const [step, setStep] = useState<Step | null>(null);
  const [working, setWorking] = useState<ReactNode | null>(null);
  const nextId = useRef(1);
  const endRef = useRef<HTMLDivElement | null>(null);
  const navigate = useNavigate();
  // LOGI-DESIGN: while a design screen is open, Logi is its chat (messages and a design idea picture go to its designer).
  const design = useDesignTarget();
  const [picture, setPicture] = useState<string | null>(null);
  const [pictureError, setPictureError] = useState("");

  const push = useCallback((from: Msg["from"], body: ReactNode) => setMessages((m) => [...m, { id: nextId.current++, from, body }]), []);
  useEffect(() => { endRef.current?.scrollIntoView({ block: "end" }); }, [messages, step, working]);
  // While a step runs, its card can grow (the scanner draws the page and ticks its stages): keep the newest line in view.
  const listRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    const el = listRef.current;
    if (!el || typeof ResizeObserver === "undefined") return undefined;
    const ro = new ResizeObserver(() => { if (busyRef.current) endRef.current?.scrollIntoView({ block: "end" }); });
    ro.observe(el);
    return () => ro.disconnect();
  }, [open]);
  useEffect(() => { if (open && !messages.length && !design) push("bot", greeting); }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { const o = () => setOpen(true); window.addEventListener("logi:open", o); return () => window.removeEventListener("logi:open", o); }, []);
  // a design screen opened: Logi opens beside it and says what it can do; it closed: back to the usual tasks
  useEffect(() => {
    // on a phone Logi would cover the whole screen: it waits for "Chat in Logi" there
    if (design) { if (design.autoOpen === true && document.documentElement.clientWidth >= 1024) setOpen(true); setStep(null);  // DESIGN-BOX: design screens have their own text box; Logi no longer opens by itself
      // a design greeting nobody answered yet is replaced, not stacked (a design screen opened over another)
      setMessages((m) => [...(m.at(-1)?.greet ? m.slice(0, -1) : m), { id: nextId.current++, from: "bot", body: <p data-testid="logi-design-greeting">{design.greeting}</p>, greet: true }]); }
    else setPicture(null);
  }, [design]);
  // the screen's own drawers move left so Logi beside them covers nothing (wide screens; on a phone Logi takes the screen)
  // rule-policy: technical logi-design 2026-12-25 owner (LOGI-DESIGN): Logi sits beside the design screen on screens 1024 px or wider; no configurable value.
  useEffect(() => {
    if (!(open && design) || document.documentElement.clientWidth < 1024) return undefined;
    setLogiBeside(420);
    return () => setLogiBeside(0);
  }, [open, design]);
  const toDesigner = async (q: string) => {
    if (!design) return;
    const pic = picture;
    const reply = await design.send(q, pic);
    setPicture(null);
    push("bot", <p className="whitespace-pre-wrap" data-testid="logi-design-reply">{reply}</p>);
  };

  const run = async (fn: () => void | Promise<void>) => {
    busyRef.current = true; setBusy(true);
    try { await fn(); }
    catch (e) { push("bot", <p className="text-red-800" data-testid="assistant-error">That did not work: {e instanceof Error ? e.message : String(e)}</p>); }
    finally { busyRef.current = false; setBusy(false); setWorking(null); }
  };
  const go = (to: string) => { if (!isRecord(to)) setOpen(false); navigate(to); };
  const bot: Bot = {
    say: (body) => push("bot", body),
    ask: (s) => { push("bot", s.prompt); setStep(s); },
    done: () => setStep(null),
    working: (body) => setWorking(body),
    go,
    link: (to, text2, testid) => <button type="button" onClick={() => go(to)} className="font-semibold text-primary-700 underline-offset-2 hover:underline" data-testid={testid}>{text2}</button>,
    chip: (text2, action, testid) => <button type="button" className={chipClass} data-testid={testid} onClick={() => { if (busyRef.current) return; push("you", <p>{text2}</p>); setStep(null); void run(action); }}>{text2}</button>,
  };

  // An answer to the question being asked (a chip or the typed text), else a new request.
  const answer = (value: string, shown: string) => {
    if (busyRef.current) return;
    push("you", <p>{shown}</p>);
    setText("");
    const s = step;
    setStep(null);
    void run(() => (s ? s.onAnswer(value, shown) : design ? toDesigner(value) : onText(value, bot)));
  };
  const submitText = () => { const q = text.trim(); if (q) answer(q, q); };
  const dateInput = step?.input === "date";
  // Files chosen for a files step: shown as the person's answer, then handed to the step.
  const sendFiles = (files: File[]) => {
    const s = step;
    if (!s?.onFiles || !files.length || busyRef.current) return;
    push("you", <ul className="list-disc pl-4" data-testid="assistant-files">{files.map((f) => <li key={`${f.name}-${f.size}`}>{f.name}</li>)}</ul>);
    setStep(null);
    void run(() => s.onFiles!(files));
  };

  return <>
    <LogiLauncher label={label} raised={raised} onOpen={() => setOpen(true)}>
      <span className="inline-flex h-9 w-9 items-center justify-center rounded-full bg-white/20" aria-hidden="true"><i className="ri-robot-2-line text-lg" /></span>{label}
    </LogiLauncher>
    {open ? <Drawer width="narrow" testId="assistant-drawer" onClose={() => setOpen(false)} beside={Boolean(design)} layer={design ? "z-[100]" : undefined}
      title={<span className="flex items-center gap-2.5"><Avatar size="md" /><span className="leading-tight"><span className="block">{label}</span>
        <span className="flex items-center gap-1 text-xs font-normal text-foreground-500"><span className={`h-1.5 w-1.5 rounded-full ${design ? "bg-purple-500" : "bg-green-500"}`} />{design ? `Designing: ${design.label}` : brandText("Your Skyline assistant")}</span></span></span>}>
      <div ref={listRef} className="-mx-4 min-h-full space-y-3 bg-background-50 px-4 pb-2 pt-4 text-sm sm:-mx-6 sm:px-6" aria-live="polite">
        {messages.map((m, i) => m.from === "you" ? (
          <div key={m.id} className="flex justify-end">
            <div className="max-w-[85%] rounded-2xl rounded-br-md bg-primary-600 px-3.5 py-2 text-white shadow-sm [&_a]:text-white [&_button]:text-white" data-testid="assistant-you">{m.body}</div>
          </div>) : (
          <div key={m.id} className="flex items-end gap-2">
            {messages[i + 1]?.from === "bot" ? <span className="w-7 shrink-0" /> : <Avatar />}
            <div className="max-w-[88%] rounded-2xl rounded-bl-md border border-background-200 bg-white px-3.5 py-2 text-foreground-900 shadow-sm" data-testid="assistant-bot">{m.body}</div>
          </div>))}
        {busy && working ? <div className="flex items-end gap-2"><Avatar /><div className="min-w-0 flex-1" data-testid="assistant-working">{working}</div></div> : null}
        {busy && !working ? <div className="flex items-end gap-2" data-testid="assistant-busy"><Avatar />
          <span className="inline-flex items-center gap-1 rounded-2xl rounded-bl-md border border-background-200 bg-white px-3.5 py-3 shadow-sm" aria-label="Logi is working">
            {[0, 150, 300].map((d) => <span key={d} className="h-1.5 w-1.5 animate-bounce rounded-full bg-primary-400 motion-reduce:animate-none" style={{ animationDelay: `${d}ms` }} />)}</span></div> : null}
        {!busy && step ? <div className="flex flex-wrap items-center gap-1.5 pl-9 pt-1" data-testid="assistant-choices">
          {(step.chips ?? []).map((c) => <button key={`${c.value}-${c.label}`} type="button" className={c.primary ? primaryClass : chipClass} data-testid={c.testid} onClick={() => answer(c.value, c.label)}>
            {c.primary ? <i className="ri-send-plane-2-line" aria-hidden="true" /> : null}{c.label}</button>)}
          {step.skippable ? <button type="button" className={quietClass} data-testid="assistant-skip" onClick={() => answer("", "Skip")}>Skip</button> : null}
          <button type="button" className={quietClass} data-testid="assistant-cancel"
            onClick={() => { push("you", <p>Cancel</p>); setStep(null); push("bot", <p>Stopped. Nothing was sent.</p>); }}>Cancel</button>
        </div> : null}
        {!busy && !step && design ? <div className="flex flex-wrap gap-1.5 pl-9 pt-1" data-testid="logi-design-suggestions">
          {design.suggestions.map((q) => <button key={q} type="button" className={chipClass} onClick={() => answer(q, q)}>{q}</button>)}</div> : null}
        {!busy && !step && !design ? <div className="flex flex-wrap gap-1.5 pl-9 pt-1" data-testid="assistant-suggestions">
          {suggestions.map((s) => <button key={s.label} type="button" className={chipClass} data-testid={s.testid}
            onClick={() => { push("you", <p>{s.label}</p>); void run(() => s.run(bot)); }}>{s.label}</button>)}</div> : null}
        <div ref={endRef} style={{ scrollMarginBottom: 96 }} />
      </div>
      {step?.input === "files" && !busy ? <div className="sticky bottom-0 -mx-4 mt-3 border-t border-background-200 bg-background-50 px-4 pt-3 sm:-mx-6 sm:px-6">
        <label className={dropClass}
          onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); sendFiles(Array.from(e.dataTransfer.files)); }}>
          <span className="inline-flex items-center gap-2"><i className="ri-upload-cloud-2-line text-xl" aria-hidden="true" />Choose or drop the files (all at once)</span>
          <span className="text-xs font-normal text-foreground-500">PDF or photos · select several together</span>
          <input type="file" multiple accept={step.accept} className="sr-only" data-testid="assistant-file-input"
            onChange={(e) => { sendFiles(Array.from(e.target.files ?? [])); e.target.value = ""; }} />
        </label>
      </div> : null}
      {step?.input !== "none" && step?.input !== "files" ? <div className="sticky bottom-0 -mx-4 mt-3 border-t border-background-200 bg-background-50 px-4 pt-3 sm:-mx-6 sm:px-6">
        {design && !step ? <div className="mb-2 flex flex-wrap items-center gap-2 text-xs text-foreground-700">
          {picture ? <span className="inline-flex items-center gap-2" data-testid="logi-design-picture"><img src={picture} alt="Your design idea" className="h-10 rounded border border-background-200" />Goes to the AI with your next message (not kept)
            <button type="button" className={quietClass} onClick={() => setPicture(null)}>Remove</button></span>
          : <label className={`${chipClass} cursor-pointer gap-1`} title="Upload a picture of a design you like (PNG, JPEG or WebP)"><i className="ri-image-add-line" aria-hidden="true" />Upload a design idea
            <input type="file" accept="image/png,image/jpeg,image/webp" className="sr-only" data-testid="logi-design-picture-input"
              onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) void ideaPicture(f).then((u) => { setPicture(u); setPictureError(""); }, (er: unknown) => setPictureError(er instanceof Error ? er.message : "That picture could not be used.")); }} /></label>}
          {pictureError ? <span className="text-red-800">{pictureError}</span> : null}
        </div> : null}
        <form className="flex w-full gap-2" onSubmit={(e) => { e.preventDefault(); submitText(); }}>
          {dateInput ? <DatePicker key="date" type="date" value={text} onChange={(e) => setText(e.target.value)} aria-label="Your answer" className={`${inputClass} text-left`} data-testid="assistant-input" />
          : <input key="text" type="text" value={text} onChange={(e) => setText(e.target.value)} maxLength={1000}
            placeholder={step?.placeholder ?? (design ? "Tell the designer what you want…" : placeholder)} aria-label={step ? "Your answer" : "Ask the assistant"}
            className={inputClass} data-testid="assistant-input" />}
          <button type="submit" disabled={busy || !text.trim()} aria-label="Send" title="Send"
            className={sendClass} data-testid="assistant-send">
            <i className={busy ? "ri-loader-4-line animate-spin motion-reduce:animate-none" : "ri-send-plane-2-fill"} aria-hidden="true" /></button></form>
      </div> : null}
    </Drawer> : null}
  </>;
}
