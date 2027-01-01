import { brandText, rtoZone } from "@/lib/brandText";
import { useDataChanged } from "@/lib/liveData";
import { useCallback, useEffect, useMemo, useState } from "react";
import F04Wizard, { type F04PrefillControls } from "@/components/signing/F04Wizard";
import { answersOf, choiceUnnamed, readChoice, POSITIONS, type F04Draft } from "@/components/signing/f04WizardLogic";
import { openPresend, savePresend, sendPresend, warmPresend, type PresendData, type PresendOpen, type SigningView, type SlitSignatureInput } from "@/lib/signingApi";
import { useToast } from "@/pages/admin/components/toastContext";
import { omaraLinked } from "@/lib/omaraApi";
import { ruleText } from "@/lib/businessRules";
import { supabase } from "@/pages/admin/lib/supabase";
import { commissionProblem } from "@/pages/agency/lib/admissionsRules";

/*
 * Prepare application (owner brief 2026-11-20): after Add business nothing is emailed. Staff open the Agent Application Form (F04) here in
 * the same wizard the agency admin uses (admin-prefill mode): every detail can be filled or edited (title, position, website, the rest),
 * every Yes / No question starts at No, the references stay empty. The last step takes the agreement's terms (commencement, territory,
 * commission) and optionally the SLIT witness (typed name + DRAWN signature, printed on the SLIT witness line; the agency admin gives their own witness on the form). Save draft keeps it; Send to point of contact emails ONE
 * request: the F04 followed by the P06, signed once by the agency admin.
 */
const REFERENCE = /^ref[12]_/;
const isDate = (v: string) => /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v));

export default function F04PresendDialog({ agencyId, agencyName, onClose, onSent }: {
  agencyId: string; agencyName: string; onClose: () => void;
  /** Sent: the business page reloads with the toast. */
  onSent: (message: string) => Promise<void> | void;
}) {
  const { push } = useToast();
  const [opened, setOpened] = useState<PresendOpen | null>(null);
  const [error, setError] = useState("");
  const [terms, setTerms] = useState<PresendOpen["terms"]>({ commencementDate: "", territory: "", commissionPercent: "", commissionGst: "", commissionOn: "tuition" });
  const [witness, setWitness] = useState<{ name: string; png: string | null }>({ name: "", png: null });
  const [problem, setProblem] = useState<string | null>(null);
  // SLIT's signatory (2026-11-21): the sending admin by default, their saved signature when they have one (else typed), dated when sent.
  const [signatory, setSignatory] = useState<F04PrefillControls["signatory"]>({ organisation: "", name: "", position: "", savedSignature: null, signedOn: "", method: "typed", png: null, save: true });
  const [message, setMessage] = useState("");
  // The registered agents linked to the business, highest match first: the MARN starts with the first (owner 2026-11-24).
  const [linkedAgents, setLinkedAgents] = useState<{ fullName: string; marn: string; confidence: number }[]>([]);
  // What the business already tells us (2026-11-24, "we have all info, fill the form"): offices (head office + branches) and people.
  const [known, setKnown] = useState<{ offices: number; people: number } | null>(null);
  const [extrasReady, setExtrasReady] = useState(false);
  useEffect(() => {
    let live = true;
    setExtrasReady(false);
    const linked = omaraLinked(agencyId).then((rows) => {
      if (live) setLinkedAgents(rows.map((a) => ({ fullName: a.fullName, marn: a.marn, confidence: a.confidence })).sort((x, y) => y.confidence - x.confidence));
    }).catch(() => undefined);
    const offices = supabase.rpc("agency_offices_get", { p_agency: agencyId }).then(({ data }) => {
      const r = data as { head?: { street?: string; suburb?: string }; branches?: unknown[] } | null;
      if (!live || !r) return;
      setKnown((k) => ({ people: k?.people ?? 0, offices: (r.head?.street || r.head?.suburb ? 1 : 0) + (r.branches?.length ?? 0) }));
    });
    const people = supabase.from("agencies").select("profile").eq("id", agencyId).maybeSingle().then(({ data }) => {
      const people = Array.isArray((data?.profile as { key_people?: unknown[] } | null)?.key_people) ? ((data!.profile as { key_people: unknown[] }).key_people.length) : 0;
      if (live) setKnown((k) => ({ offices: k?.offices ?? 0, people }));
    });
    // The wizard reads its starting values once: it opens after these are in (or failed).
    void Promise.allSettled([linked, offices, people]).then(() => { if (live) setExtrasReady(true); });
    return () => { live = false; };
  }, [agencyId]);
  const [busy, setBusy] = useState<"" | "save" | "send">("");
  const [savedNote, setSavedNote] = useState<string | null>(null);
  const load = useCallback(async () => {
    try {
      const o = await openPresend(agencyId);
      // The merged application form + agreement blank is made ready in its own call, so Send only stamps it (CPU budget, 2026-11-20).
      void warmPresend().catch(() => undefined);
      setOpened(o); setTerms({ ...o.terms, commissionGst: o.terms.commissionGst ?? "", commissionOn: o.terms.commissionOn ?? "tuition" }); setWitness(o.witness); setMessage(o.message);
      // Position chips (2026-11-21): the admin's saved position selects its chip when it is one (CEO / Director / Manager / Owner), else Other with that text.
      const saved = readChoice(o.signatory.position, POSITIONS);
      // SLIT signatory and witness from Business Rules (owner 2026-11-24: Hardik Amin, CEO; witness Chanpreet Kaur) unless a draft chose someone else.
      const ruleName = ruleText("agents.slit_signatory_name", "").trim(), rulePosition = ruleText("agents.slit_signatory_position", "").trim();
      // SLIT's signing authority is set in Business Rules: it always starts there (staff can still change it for one send).
      const useRule = !!ruleName;
      const position = useRule && rulePosition ? readChoice(rulePosition, POSITIONS) : saved;
      setSignatory({ ...o.signatory, name: useRule ? ruleName : o.signatory.name, position: position.picked ?? position.other ?? "",
        // Someone else's signature is never the sender's saved picture: it starts as their typed name.
        method: useRule || !o.signatory.savedSignature ? "typed" : "saved", png: null, save: true });
      const ruleWitness = ruleText("agents.slit_witness_name", "").trim();
      if (ruleWitness && !o.witness.name && !o.witness.png) setWitness({ name: ruleWitness, png: null });
      setSavedNote(o.savedAt ? `Draft saved ${new Date(o.savedAt).toLocaleString("en-AU", { dateStyle: "medium", timeStyle: "short", timeZone: rtoZone() })}${o.savedBy ? ` by ${o.savedBy}` : ""}` : null);
      setError("");
    } catch (e) { setError(e instanceof Error ? e.message : "The application could not be prepared."); }
  }, [agencyId]);
  useEffect(() => { void load(); }, [load]);
  useDataChanged(load); // LIVE-DATA: reload when data changes

  const view = useMemo(() => {
    if (!opened) return null;
    // Blank numbers we can work out: offices (head office + branches), staff (linked registered agents + people added by hand),
    // years as an agent (from the year founded). Students a year and the SLIT target stay for the agency to answer.
    const founded = Number(String(opened.fields.find((f) => f.key === "agent_year_founded")?.value ?? "").trim());
    const fill: Record<string, string> = {};
    if (known?.offices) fill.number_of_offices = String(known.offices);
    if (linkedAgents.length + (known?.people ?? 0) > 0) fill.staff_count = String(linkedAgents.length + (known?.people ?? 0));
    if (founded > 1900 && founded <= new Date().getFullYear()) fill.agent_years_as_education_agent = String(new Date().getFullYear() - founded);
    return {
      id: opened.onboardingId ?? "", reference: "", title: `Agency application: ${agencyName}`, state: "draft", message: null, expiresAt: null, signedAt: null, consent: "", documentHash: "", url: "",
      recipient: { id: opened.contact?.id ?? "", name: opened.contact?.name ?? "", email: opened.contact?.email ?? "", role: "Business contact", state: "draft", signed_at: null },
      form: opened.form, fields: opened.fields.map((f) => ({ ...f, x: 0, y: 0, w: 0, h: 0, value: String(f.value ?? "").trim() ? f.value : (fill[f.key ?? ""] ?? f.value) })), signers: [], onboarding: { id: opened.onboardingId ?? "", kind: "application", agencyName, agencyId, formPages: 2 },
      application: { draft: null, facts: opened.facts, savedAt: null, prefill: { agent_acn: opened.acn, agent_marn: opened.marn }, filled: [], attachments: {}, correction: null },
    } as unknown as SigningView;
  }, [opened, agencyName, agencyId, known, linkedAgents.length]);

  const dataOf = (state: F04Draft): PresendData => {
    const answers = Object.fromEntries(Object.entries(answersOf(view!.fields, state)).filter(([key, value]) => !REFERENCE.test(key) && key !== "agent_acn" && key !== "agent_marn" && String(value ?? "").trim()));
    return { answers, acn: state.acn, marn: state.marn.replace(/\s/g, ""), message: message.trim(), commencementDate: terms.commencementDate, endDate: terms.endDate ?? "", territory: terms.territory.trim(),
      commissionPercent: terms.commissionPercent.trim(), witnessName: witness.name.trim(), witnessPng: witness.png,
      commissionGst: terms.commissionGst, commissionOn: terms.commissionOn ?? "tuition", adminName: signatory.name.trim(), adminPosition: signatory.position.trim() };
  };
  // The SLIT signature as sent: the saved picture, the drawing (saved for next time when ticked), or the signatory's name typed.
  const signatureOf = (): SlitSignatureInput => signatory.method === "saved" ? { kind: "saved" } : signatory.method === "drawn" ? { kind: "drawn", png: signatory.png ?? "", save: signatory.save }
    : { kind: "typed", name: signatory.name.trim() };
  const signatoryProblem = () => signatory.name.trim().length < 2 ? brandText("Enter the name of the SLIT signatory.") : !signatory.position.trim() ? brandText("Choose the position of the SLIT signatory.") : choiceUnnamed(signatory.position) ? brandText("Type the SLIT signatory's position (Other).")
    : signatory.method === "drawn" && !signatory.png ? brandText("Draw the SLIT signature, or choose another way to sign.") : signatory.method === "saved" && !signatory.savedSignature ? "You have no saved signature: draw one, or type your name." : null;
  // The SLIT witness is both a typed name and a drawn signature, or nothing (the approver can then add it).
  const witnessProblem = () => (witness.name.trim() && !witness.png) ? brandText("The SLIT witness must draw their signature (it cannot be typed), or clear the SLIT witness.")
    : (!witness.name.trim() && witness.png) ? brandText("Type the SLIT witness's full name, or clear the SLIT witness.") : null;
  const saveDraft = async (state: F04Draft) => {
    if (busy) return;
    const problem = witnessProblem();
    setProblem(problem);
    if (problem) { push(problem, "error"); return; }
    setBusy("save");
    try {
      const r = await savePresend(agencyId, dataOf(state));
      setSavedNote(`Draft saved ${new Date(r.savedAt).toLocaleTimeString("en-AU", { timeStyle: "short", timeZone: rtoZone() })}`);
      push("Draft saved. Nothing has been emailed yet.");
    } catch (e) { const m = e instanceof Error ? e.message : "The draft could not be saved."; setProblem(m); push(m, "error"); }
    finally { setBusy(""); }
  };
  const send = async (state: F04Draft) => {
    if (busy) return;
    const problem = !isDate(terms.commencementDate) ? "Enter the agreement's commencement date (Item 5)." : !terms.territory.trim() ? "Enter the territory (Item 3)."
      : commissionProblem(terms.commissionPercent) || (!terms.commissionGst ? "Choose whether the commission is GST inclusive or GST exclusive (Item 4)." : null) || signatoryProblem() || witnessProblem();
    setProblem(problem);
    if (problem) { push(problem, "error"); return; }
    setBusy("send");
    try {
      const r = await sendPresend(agencyId, { ...dataOf(state), adminSignature: signatureOf() });
      await onSent(r.sent ? `Application form and agreement sent to ${r.agent?.email ?? opened?.contact?.email ?? "the point of contact"} (${r.reference}) to sign once.${r.slitWitness ? brandText(" The SLIT witness is printed on the agreement.") : ""}`
        : r.warning ?? "The request was created but not emailed.");
    } catch (e) { const m = e instanceof Error ? e.message : "The application could not be sent."; setProblem(m); push(m, "error"); }
    finally { setBusy(""); }
  };

  if (error) return <div className="popup-drawer fixed inset-0 z-[80] flex items-center justify-center bg-foreground-950/55 p-4" role="dialog" aria-modal="true">
    <div className="max-w-md rounded-xl bg-background-50 p-5 text-sm"><p role="alert" className="text-red-700" data-testid="presend-error">{error}</p>
      <button type="button" className="mt-3 rounded-md border border-background-300 px-3 py-1.5" onClick={onClose}>Close</button></div></div>;
  if (!opened || !view || !extrasReady) return <div className="fixed inset-0 z-[80] flex items-center justify-center bg-foreground-950/55" role="status"><span className="rounded-md bg-background-50 px-4 py-2 text-sm">Preparing the application…</span></div>;
  return <F04Wizard token="" view={view} mode="admin-prefill" codeCheck={{ needed: false, session: null, render: () => null }} onSigned={() => undefined}
    prefill={{ terms, onTerms: setTerms, witness, onWitness: setWitness, signatory, onSignatory: setSignatory, message, onMessage: setMessage, busy, contact: opened.contact, savedNote, problem,
      onSaveDraft: (s) => void saveDraft(s), onSend: (s) => void send(s), onClose, linkedAgents }} />;
}
