// POLICY-WRITER (owner 2026-12-28: "make AI write default policy ... complies with ASQA standards and all gov want"; "write with AI
// default and allow to upload"): a new policy is written by the AI as soon as the step opens (three complete drafts to pick from), or
// brought in from a Word or PDF file. Nothing is saved until the wizard finishes; it is used only after approval.
// rule-policy: technical policy-writer 2026-12-28 owner (POLICY-WRITER): the AI writes a new policy's first draft, or a file is brought in; display only, approval stays with a person.
import { useEffect, useRef, useState, type ReactNode } from "react";
import { aiWrite, type HtmlOption } from "@/lib/studioAi";
import { policyAsk } from "@/lib/policiesNeeded";
import { ruleVariables, tokenText } from "@/lib/policyRules";
import { dynamicVersion } from "@/lib/studioAssembly";
import { docxToTemplateHtml } from "@/lib/docxImport";
import { pdfToHtml } from "@/lib/pdfImport";

const plain = (h: string) => h.replace(/<[^>]*>/g, "").trim();

export default function PolicyWriter({ name, uses = [], ruleKeys = [], html, onPick: pick, editor }: { name: string; uses?: string[]; /** POLICY-RULE-VARIABLES: the rules chosen on the second page; the AI writes their variables where the policy states the value */ ruleKeys?: string[]; html: string; onPick: (html: string, source?: { file: string; at: string }) => void; /** shown only once the policy is ready */ editor?: ReactNode }) {
  // whatever the AI or the file says, the version printed is the version record's own (all four digits)
  const onPick = (h: string, source?: { file: string; at: string }) => pick(dynamicVersion(h), source);
  const [options, setOptions] = useState<HtmlOption[]>([]);
  const [writing, setWriting] = useState(false);
  const [error, setError] = useState("");
  const [fileNote, setFileNote] = useState("");
  const [say, setSay] = useState("");
  const started = useRef("");
  const htmlNow = useRef(html);
  htmlNow.current = html;
  const write = (fill: boolean) => {
    setWriting(true); setError("");
    // rule-policy: technical policy-rule-variables 2027-01-02 owner (POLICY-RULE-VARIABLES): words and steps of a policy's rule variables; the database keeps and checks them; no configurable value.
    (ruleKeys.length ? ruleVariables().catch(() => []) : Promise.resolve([])).then((all) => { const chosen = all.filter((v) => ruleKeys.includes(v.key)); return aiWrite("policy", policyAsk(name, uses) + (chosen.length ? ` Where the policy states one of these values, write its variable exactly as given instead of the number: ${chosen.map((v) => `${tokenText(v.token)} for "${v.label}" (now ${v.words})`).join("; ")}.` : ""), ""); })
      .then((o) => { setOptions(o); if (o[0] && (fill || !plain(htmlNow.current))) onPick(o[0].html); if (!o.length) setError("The AI gave no draft this time."); })
      .catch((e) => setError(e instanceof Error ? e.message : "The AI could not write it just now."))
      .finally(() => setWriting(false));
  };
  // written by the AI as soon as the name is known and the page is still empty (once per name)
  useEffect(() => {
    if (!name.trim() || started.current === name || plain(html)) return;
    started.current = name;
    write(false);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- once per name
  }, [name]);
  // POLICY-CHAT (owner 2026-12-28: "textbox for user to chat and modify content"): the admin says what to change; the AI changes the text in the editor
  const change = () => {
    const ask = say.trim();
    if (ask.length < 3 || writing) return;
    setWriting(true); setError("");
    // rule-policy: technical policy-steps 2026-12-28 owner (POLICY-STEPS): the policy writer's AI, chat and upload controls; display only.
    aiWrite("policy", `Change this "${name.trim()}" as asked, keep everything else and every {{variable}}, and keep it compliant with the Standards for RTOs 2025, the ESOS Act and the National Code. Asked: ${ask}`.slice(0, 1000), htmlNow.current)
      .then((o) => { if (o[0]) { onPick(o[0].html); setOptions(o); setSay(""); } else setError("The AI gave no change this time."); })
      .catch((e) => setError(e instanceof Error ? e.message : "The AI could not change it just now."))
      .finally(() => setWriting(false));
  };
  const upload = async (file: File | undefined) => {
    if (!file) return;
    setError(""); setFileNote("");
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      let out = "";
      if (/\.docx$/i.test(file.name)) { const r = await docxToTemplateHtml(bytes); out = r.html.replace(/<img\b[^>]*>/gi, ""); }
      else if (/\.pdf$/i.test(file.name)) { out = await pdfToHtml(bytes); setFileNote("A PDF gives its text only: check the headings and lists below."); }
      else throw new Error("Choose a Word (.docx) or PDF file.");
      if (!plain(out)) throw new Error("No text was found in this file.");
      // STUDIO-POLICY-VERSIONS: an uploaded document is marked with its file and time, so publishing it moves the 1st digit
      onPick(out, { file: file.name, at: new Date().toISOString() });
      setFileNote((n) => n || `“${file.name}” is in. Check it below.`);
    } catch (e) { setError(e instanceof Error ? e.message : "The file could not be read."); }
  };
  const bar = "rounded-full border px-3 py-1 text-sm";
  // owner 2026-12-28 "dont open until policy is ready": while the AI writes, only the progress shows
  // rule-policy: technical policy-steps 2026-12-28 owner (POLICY-STEPS): the policy writer's AI, chat and upload controls; display only.
  if (writing) return <div className="flex items-center gap-2 rounded-md border border-purple-200 bg-purple-50/60 p-3 text-sm text-purple-950" data-testid="policy-writing">
      {/* // rule-policy: technical policy-steps 2026-12-28 owner (POLICY-STEPS): the policy writer's AI, chat and upload controls; display only. */}
      <i className="ri-loader-4-line animate-spin text-lg" aria-hidden="true" />{plain(html) ? "The AI is working on it…" : `The AI is writing “${name}” to the Standards for RTOs 2025, the ESOS Act and the National Code. This takes about a minute.`}</div>;
  // rule-policy: technical policy-steps 2026-12-28 owner (POLICY-STEPS): the policy writer's AI, chat and upload controls; display only.
  return <div className="space-y-2" data-testid="policy-writer">
    <div className="flex flex-wrap items-center gap-2">
      {/* // rule-policy: technical policy-steps 2026-12-28 owner (POLICY-STEPS): the policy writer's AI, chat and upload controls; display only. */}
      {options.map((o, i) => <button key={i} type="button" disabled={writing} className={`${bar} ${dynamicVersion(o.html) === html ? "border-purple-500 bg-purple-50 font-semibold text-purple-900" : "border-background-300 hover:border-purple-300"}`} onClick={() => onPick(o.html)} data-testid="policy-draft">{o.name || `Draft ${i + 1}`}</button>)}
      {/* // rule-policy: technical policy-steps 2026-12-28 owner (POLICY-STEPS): the policy writer's AI, chat and upload controls; display only. */}
      <button type="button" disabled={writing || !name.trim()} className={`${bar} border-purple-300 text-purple-800 hover:bg-purple-50 disabled:opacity-50`} onClick={() => write(true)} data-testid="policy-more"><i className="ri-sparkling-2-line mr-1" aria-hidden="true" />{options.length ? "Write 3 more" : "Write it with AI"}</button>
      {/* // rule-policy: technical policy-steps 2026-12-28 owner (POLICY-STEPS): the policy writer's AI, chat and upload controls; display only. */}
      <label className={`${bar} cursor-pointer border-background-300 text-foreground-800 hover:bg-background-50`} data-testid="policy-upload"><i className="ri-upload-2-line mr-1" aria-hidden="true" />Upload a Word or PDF
        <input type="file" accept=".docx,.pdf" className="sr-only" onChange={(e) => { void upload(e.target.files?.[0]); e.target.value = ""; }} /></label>
    </div>
    {/* // rule-policy: technical policy-steps 2026-12-28 owner (POLICY-STEPS): the policy writer's AI, chat and upload controls; display only. */}
    {plain(html) ? <div className="flex gap-2" data-testid="policy-chat">
      {/* // rule-policy: technical policy-steps 2026-12-28 owner (POLICY-STEPS): the policy writer's AI, chat and upload controls; display only. */}
      <textarea className="min-h-[2.5rem] flex-1 rounded-md border border-purple-300 px-3 py-2 text-sm" rows={1} maxLength={600} value={say} disabled={writing}
        placeholder="Tell the AI what to change, e.g. add a 10-day timeframe for appeals" onChange={(e) => setSay(e.target.value)}
        /* // rule-policy: technical policy-steps 2026-12-28 owner (POLICY-STEPS): the policy writer's AI, chat and upload controls; display only. */
        onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); change(); } }} />
      {/* // rule-policy: technical studio-tabs 2026-12-28 owner (STUDIO-TABS / POLICY-STEPS): Document Studio tabs and the policy writer; display only. */}
      <button type="button" className="rounded-md bg-purple-600 px-3 text-sm font-semibold text-white hover:bg-purple-700 disabled:opacity-50" disabled={writing || say.trim().length < 3} onClick={change} data-testid="policy-chat-send"><i className="ri-send-plane-2-line mr-1" aria-hidden="true" />Change it</button></div> : null}
    {error ? <p className="text-sm text-red-700">{error}</p> : null}
    {fileNote ? <p className="text-xs text-foreground-600">{fileNote}</p> : null}
    {editor}
  </div>;
}

/** POLICY-STEPS (owner 2026-12-29: "fix ui clutter … use wizard properly"): in an open policy, one box to ask the AI for a change; it keeps
 *  everything else and every {{variable}}. Replaces the general design boxes on a policy. */
// rule-policy: technical policy-steps 2026-12-29 owner (POLICY-STEPS): the AI changes the policy text as asked; nothing is published until Save and publish; display only.
export function PolicyAsk({ name, html, onHtml }: { name: string; html: string; onHtml: (html: string) => void }) {
  const [say, setSay] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const go = () => { const ask = say.trim(); if (ask.length < 3 || busy) return; setBusy(true); setError("");
  // rule-policy: technical policy-steps 2026-12-28 owner (POLICY-STEPS): the policy writer's AI, chat and upload controls; display only.
    aiWrite("policy", `Change this "${name.trim()}" as asked, keep everything else and every {{variable}}, and keep it compliant with the Standards for RTOs 2025, the ESOS Act and the National Code. Asked: ${ask}`.slice(0, 1000), html)
      .then((o) => { if (o[0]) { onHtml(dynamicVersion(o[0].html)); setSay(""); } else setError("The AI gave no change this time."); }, (e: Error) => setError(e.message || "The AI could not change it just now."))
      .finally(() => setBusy(false)); };
  // rule-policy: technical policy-steps 2026-12-28 owner (POLICY-STEPS): the policy writer's AI, chat and upload controls; display only.
  return <div className="space-y-1" data-testid="policy-ask">
    <div className="flex flex-wrap items-center gap-2"><input className="min-w-64 flex-1 rounded-md border border-background-300 px-3 py-1.5 text-sm" value={say} disabled={busy} onChange={(e) => setSay(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") go(); }}
      // rule-policy: technical policy-steps 2026-12-28 owner (POLICY-STEPS): the policy writer's AI, chat and upload controls; display only.
      placeholder="Ask the AI to change it, e.g. add a section on probation" data-testid="policy-ask-text" />
{/* // rule-policy: technical policy-steps 2026-12-28 owner (POLICY-STEPS): the policy writer's AI, chat and upload controls; display only. */}
      <button type="button" className="inline-flex items-center gap-1 rounded-md bg-primary-600 px-3 py-1.5 text-sm font-medium text-white disabled:opacity-50" disabled={busy || say.trim().length < 3} onClick={go} data-testid="policy-ask-go">
        <i className={busy ? "ri-loader-4-line animate-spin" : "ri-sparkling-line"} aria-hidden="true" />{busy ? "Changing…" : "Change it"}</button></div>
    {error ? <p role="alert" className="text-xs text-amber-800">{error}</p> : null}
  </div>;
}
