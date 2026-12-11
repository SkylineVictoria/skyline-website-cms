import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { useNavigate } from "react-router-dom";
import Drawer from "@/components/ui/Drawer";

// ASSISTANT-EVERYWHERE (owner 2026-12-11: "chatbot should be enough / I don't want no body to fill forms bot should handle with few
// clicks"): the chat drawer shared by the Agency, Student and CMS assistants. A task runs as a chat: the assistant asks one thing at a
// time, offers the answers as chips (tap one) and takes a short typed answer when a chip can't hold it (a name, a day, a sentence).
// Records open in their drawer over the screen (STAY-ON-SCREEN); a page opens behind the assistant, which then closes.
// rule-policy: technical assistant-everywhere 2026-12-11 owner (ASSISTANT-EVERYWHERE): the shared chat drawer; no configurable value.

export type Choice = { label: string; value: string; testid?: string };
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
type Msg = { id: number; from: "you" | "bot"; body: ReactNode };

export const chipClass = "rounded-full border border-primary-200 bg-white px-2.5 py-1 text-xs font-semibold text-primary-800 hover:bg-primary-50 disabled:opacity-50";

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
  useEffect(() => { if (open && !messages.length) push("bot", greeting); }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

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
    void run(() => (s ? s.onAnswer(value, shown) : onText(value, bot)));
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
    <button type="button" onClick={() => setOpen(true)} aria-label={`Open ${label}, the assistant`} data-testid="assistant-open"
      className={`fixed ${raised ? "bottom-40" : "bottom-20"} right-4 z-30 inline-flex min-h-[48px] items-center gap-2 rounded-full bg-primary-600 px-4 text-sm font-semibold text-white shadow-lg hover:bg-primary-700`}>
      <i className="ri-robot-2-line text-lg" aria-hidden="true" />{label}
    </button>
    {open ? <Drawer title={label} width="narrow" testId="assistant-drawer" onClose={() => setOpen(false)}>
      <div ref={listRef} className="space-y-3 text-sm" aria-live="polite">
        {messages.map((m) => (
          <div key={m.id} className={m.from === "you" ? "ml-8 rounded-xl rounded-br-sm bg-primary-600 px-3 py-2 text-white" : "mr-4 rounded-xl rounded-bl-sm bg-background-100 px-3 py-2 text-foreground-900"}
            data-testid={m.from === "you" ? "assistant-you" : "assistant-bot"}>{m.body}</div>))}
        {busy && working ? <div className="mr-4" data-testid="assistant-working">{working}</div> : null}
        {busy && !working ? <p className="text-xs text-foreground-500" data-testid="assistant-busy">…</p> : null}
        {!busy && step ? <div className="flex flex-wrap gap-1.5 pt-1" data-testid="assistant-choices">
          {(step.chips ?? []).map((c) => <button key={`${c.value}-${c.label}`} type="button" className={chipClass} data-testid={c.testid} onClick={() => answer(c.value, c.label)}>{c.label}</button>)}
          {step.skippable ? <button type="button" className={chipClass} data-testid="assistant-skip" onClick={() => answer("", "Skip")}>Skip</button> : null}
          <button type="button" className="rounded-full border border-background-300 bg-white px-2.5 py-1 text-xs font-semibold text-foreground-700 hover:bg-background-100" data-testid="assistant-cancel"
            onClick={() => { push("you", <p>Cancel</p>); setStep(null); push("bot", <p>Stopped. Nothing was sent.</p>); }}>Cancel</button>
        </div> : null}
        {!busy && !step ? <div className="flex flex-wrap gap-1.5 pt-1" data-testid="assistant-suggestions">
          {suggestions.map((s) => <button key={s.label} type="button" className={chipClass} data-testid={s.testid}
            onClick={() => { push("you", <p>{s.label}</p>); void run(() => s.run(bot)); }}>{s.label}</button>)}</div> : null}
        <div ref={endRef} style={{ scrollMarginBottom: 96 }} />
      </div>
      {step?.input === "files" && !busy ? <div className="sticky bottom-0 -mx-4 mt-3 border-t border-background-200 bg-background-50 px-4 pt-3 sm:-mx-6 sm:px-6">
        <label className="flex min-h-[64px] w-full cursor-pointer items-center justify-center gap-2 rounded-lg border-2 border-dashed border-primary-300 bg-white px-3 text-sm font-semibold text-primary-800 hover:bg-primary-50"
          onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); sendFiles(Array.from(e.dataTransfer.files)); }}>
          <i className="ri-upload-cloud-2-line text-xl" aria-hidden="true" />Choose or drop the files (all at once)
          <input type="file" multiple accept={step.accept} className="sr-only" data-testid="assistant-file-input"
            onChange={(e) => { sendFiles(Array.from(e.target.files ?? [])); e.target.value = ""; }} />
        </label>
      </div> : null}
      {step?.input !== "none" && step?.input !== "files" ? <div className="sticky bottom-0 -mx-4 mt-3 border-t border-background-200 bg-background-50 px-4 pt-3 sm:-mx-6 sm:px-6">
        <form className="flex w-full gap-2" onSubmit={(e) => { e.preventDefault(); submitText(); }}>
          <input key={dateInput ? "date" : "text"} type={dateInput ? "date" : "text"} value={text} onChange={(e) => setText(e.target.value)} maxLength={1000}
            placeholder={step?.placeholder ?? placeholder} aria-label={step ? "Your answer" : "Ask the assistant"}
            className="min-h-[44px] min-w-0 flex-1 rounded-lg border border-background-300 px-3 text-sm" data-testid="assistant-input" />
          <button type="submit" disabled={busy || !text.trim()} className="min-h-[44px] rounded-lg bg-primary-600 px-4 text-sm font-semibold text-white disabled:opacity-50" data-testid="assistant-send">
            {busy ? "…" : "Send"}</button></form>
      </div> : null}
    </Drawer> : null}
  </>;
}
