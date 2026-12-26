// STUDIO-DESIGN (owner 2026-12-25: "premium, context-aware AI Design Assistant" for Document Studio): the assistant's drawer, opened from
// the AI button beside every Studio editor. Questions first (pre-filled from Website Settings and published components; only what is
// missing is asked), then three to five AI options drawn on realistic A4 pages, refinement by chat (earlier rounds kept to compare), and
// the private design library (use, edit, duplicate, compare, favourite, archive, regenerate) that works without calling the AI.
// "Use" only fills the working copy being edited (or makes new drafts); publishing still goes through check-in, review and approval.
// rule-policy: technical studio-design 2026-12-25 owner (STUDIO-DESIGN): the AI Design Assistant (questions, options, library, use); display and steps the server enforces.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Drawer from "@/components/ui/Drawer";
import HowTo from "@/components/ui/HowTo";
import { useDataChanged } from "@/lib/liveData";
import { registerDesignTarget, useLogiPlace } from "@/lib/designChat";
import LogiDesignSign from "@/components/assistant/LogiDesignSign";
import { loadCatalogue } from "@/lib/studioTemplates";
import { KIND_LABEL, studio, type StudioContent, type StudioItem, type StudioKind, type StudioVersion } from "@/lib/studioApi";
import {
  ROLES, ROLE_LABEL, askDesigns, brandNow, contentFor, designAction, designKindOf, designProblems, fixPalette, forPreview, keepEdited, loadLibrary,
  logoSvgUrl, paletteNow, previewParts, published,
  type ChatTurn, type DesignKind, type DesignOption, type Kept, type Palette, type PublicBrand,
} from "@/lib/studioDesign";
import {
  ACCENTS, FONT_CHOICES, designPrompt, FOOTER_LAYOUTS, HEADER_LAYOUTS, LOGO_FONTS, LOGO_LAYOUTS, LOGO_SHAPES, LOGO_SYMBOLS, SPACINGS, checkSpec,
  renderFooter, renderHeader, type LetterheadSpec, type LogoSpec, type FontSpec, type PageSpec } from "../../../../supabase/functions/_shared/studio-design";

const FIELD = "block w-full rounded-md border border-background-300 px-3 py-2 text-sm";
const CHIP = "rounded-full border border-background-300 bg-white px-3 py-1 text-xs text-foreground-700 hover:border-primary-500 hover:bg-primary-50 disabled:opacity-50";
const CHIP_ON = "rounded-full border border-purple-600 bg-purple-600 px-3 py-1 text-xs text-white";
const NO_BRAND: PublicBrand = { name: "", legalName: "", rto: "", cricos: "", abn: "", address: "", phone: "", email: "", website: "" };
const MAIN = "rounded-md bg-purple-700 px-4 py-2 text-sm font-medium text-white hover:bg-purple-800 disabled:opacity-50";

type Q = { key: string; label: string; choices?: string[]; multi?: boolean; placeholder?: string; long?: boolean };
// rule-policy: technical studio-design 2026-12-25 owner (STUDIO-DESIGN): the questions the assistant asks per kind; display only.
const STYLE: Q = { key: "Style", label: "Style", choices: ["Modern", "Classic", "Minimal", "Bold", "Academic", "Friendly", "Corporate"] };
const AUDIENCE: Q = { key: "Audience", label: "Who reads it", choices: ["Students", "International students", "Agents", "Staff", "Employers", "Regulators and auditors"], multi: true };
const COLOURS: Q = { key: "Colours", label: "Colours", choices: ["Our brand colours", "A saved colour set", "Let the AI suggest", "Custom (describe below)"] };
const QUESTIONS: Record<DesignKind, Q[]> = {
  logo: [
    { key: "Name on the logo", label: "Name on the logo", placeholder: "The organisation's name or a short form of it" },
    { key: "Tagline", label: "Tagline (optional)", placeholder: "e.g. Skills for life" },
    { key: "Symbol idea", label: "Symbol idea", choices: ["Initials", "Book", "Graduation cap", "Leaf", "Star", "Arrow", "Globe", "Shield", "Tower", "Wave", "No symbol"] },
    { key: "Shape", label: "Shape", choices: ["Circle", "Square", "Rounded", "Shield", "Hexagon", "None"] },
    { key: "Logo use", label: "Where it is used", choices: ["Documents and letterheads", "Website", "Certificates", "Social media", "Signage"], multi: true },
    STYLE, COLOURS,
  ],
  palette: [{ key: "Mood", label: "Mood", choices: ["Trustworthy", "Energetic", "Calm", "Premium", "Warm", "Fresh"] }, STYLE, AUDIENCE, { key: "Keep", label: "Colours to keep", placeholder: "e.g. keep our navy" }],
  font: [STYLE, { key: "Reading", label: "Mostly read", choices: ["Printed", "On screen", "Both"] }],
  page_layout: [{ key: "Document", label: "Mostly for", choices: ["Letters", "Policies", "Forms", "Certificates", "Reports"] }, { key: "Density", label: "Spacing", choices: ["Compact", "Normal", "Airy"] }, { key: "Letterhead pages", label: "Letterhead on", choices: ["Every page", "First page only"] }],
  header: [
    { key: "Show", label: "Show in the header", choices: ["Name", "Tagline", "RTO and CRICOS codes", "Phone and email", "Address", "Website", "ABN"], multi: true },
    { key: "Logo position", label: "Logo position", choices: ["Left", "Right", "Centre", "No logo"] },
    { key: "Density", label: "Size", choices: ["Compact", "Normal", "Prominent"] }, STYLE, COLOURS,
  ],
  footer: [
    { key: "Show", label: "Show in the footer", choices: ["Legal name", "RTO and CRICOS codes", "ABN", "Address", "Phone and email", "Website", "Page numbers"], multi: true },
    { key: "Columns", label: "Layout", choices: ["One line", "Two columns", "Three columns", "Centred", "Coloured band"] }, STYLE, COLOURS,
  ],
  letterhead: [
    { key: "Purpose", label: "Used for", choices: ["Letters", "Policies", "Contracts", "Certificates", "Forms", "All documents"], multi: true },
    { key: "Show", label: "Show", choices: ["RTO and CRICOS codes", "Phone and email", "Address", "Website", "ABN", "Page numbers"], multi: true },
    { key: "Logo position", label: "Logo position", choices: ["Left", "Right", "Centre"] },
    { key: "Later pages", label: "Pages after the first", choices: ["Same header", "Compact header", "No header"] }, STYLE, COLOURS,
  ],
  wording: [
    { key: "Purpose", label: "What it is for", placeholder: "e.g. Letter of offer for international students", long: true },
    AUDIENCE,
    { key: "Must include", label: "Points it must cover", placeholder: "One per line", long: true },
    { key: "Tone", label: "Tone", choices: ["Formal", "Plain and friendly", "Firm", "Supportive"] },
    { key: "Length", label: "Length", choices: ["Short", "Medium", "Detailed"] },
  ],
  template: [
    { key: "Document", label: "Which document", choices: ["Letter of offer", "Enrolment confirmation", "Welcome letter", "Payment reminder", "Completion letter", "Employment contract", "Agent agreement letter", "Other"] },
    AUDIENCE,
    { key: "Sections", label: "Sections it needs", placeholder: "e.g. course details, fees, conditions, acceptance and signatures", long: true },
    { key: "Tone", label: "Tone", choices: ["Formal", "Plain and friendly", "Firm"] },
  ],
};
// rule-policy: technical studio-design 2026-12-25 owner (STUDIO-DESIGN): the description box examples per kind; display only.
const BRIEF: Record<DesignKind, string> = {
  logo: "e.g. A modern, premium mark for a Melbourne vocational college: an abstract skyline of three rising bars inside a circle, navy and orange, clean sans-serif name beside it. It must work small on documents and big on signs.",
  palette: "e.g. Trustworthy and premium for students and auditors; keep our navy, add a warm accent, all text easy to read on paper.",
  font: "e.g. Professional and easy to read on printed policies and on screen.",
  page_layout: "e.g. Formal letters with generous margins; letterhead on the first page only; page numbers at the bottom.",
  header: "e.g. Logo on the left, name large with RTO and CRICOS codes underneath, a thin orange line below. Formal and uncluttered.",
  footer: "e.g. Legal name, ABN, RTO and CRICOS codes on the left, website and phone on the right, page numbers centred, small grey text.",
  letterhead: "e.g. Corporate letterhead for offers and contracts: logo left, codes right, coloured band at the foot; later pages a compact header.",
  // rule-policy: technical studio-design 2026-12-25 owner (STUDIO-DESIGN-CHAT): prompt or display wording; no configurable value.
  wording: "e.g. A detailed refund policy statement for international students: when refunds apply, how to apply, timeframes, what SLIT keeps, and the student's right to appeal.",
  // rule-policy: technical studio-design 2026-12-25 owner (STUDIO-DESIGN-CHAT): prompt or display wording; no configurable value.
  template: "e.g. A detailed letter of offer for international students with course details, fees, payment plan, conditions of offer, refund terms, acceptance and signatures.",
};
const POLICY_KINDS: StudioKind[] = ["policy", "clause", "declaration"];
// rule-policy: technical studio-design 2026-12-25 owner (STUDIO-DESIGN): refinement suggestions; display only.
const REFINE: Record<DesignKind, string[]> = {
  logo: ["Make the symbol bigger", "Less orange", "More modern", "Use a serif font", "Simpler"],
  palette: ["Warmer", "Cooler", "Less orange", "More contrast", "Softer"],
  font: ["More formal", "More modern"], page_layout: ["Wider margins", "Narrower margins"],
  header: ["Make the logo bigger", "Less orange", "More whitespace", "More compact", "Put the codes on the right"],
  footer: ["Smaller text", "Add page numbers", "One line only", "Less colour"],
  letterhead: ["Make the logo bigger", "Less orange", "More whitespace", "More formal", "Compact header on later pages"],
  wording: ["Shorter", "Plainer English", "More formal", "Add a summary at the top"],
  template: ["Shorter", "More formal", "Add a fees table", "Add acceptance and signatures"],
};

/** A design drawn on an A4 page exactly as it prints (header, body, footer; page 1 of 2). */
function A4({ kind, d, brand, logo, small }: { kind: DesignKind; d: DesignOption; brand: PublicBrand; logo: string | null; small?: boolean }) {
  const p = d.palette;
  if (kind === "logo") return <div className="flex aspect-[4/3] items-center justify-center bg-white p-4"><img src={logoSvgUrl(d.spec as LogoSpec, p)} alt={d.name} className="max-h-full max-w-full" /></div>;
  if (kind === "palette") return <div className="space-y-1 bg-white p-3">{ROLES.map((r) => <div key={r} className="flex items-center gap-2 text-[11px]"><span className="h-5 w-10 rounded border border-background-200" style={{ background: p[r] }} /><span className="w-24 text-foreground-700">{ROLE_LABEL[r]}</span><code className="text-foreground-500">{p[r]}</code></div>)}
    <div className="mt-2 rounded border p-2" style={{ borderColor: p.border, background: p.background }}><p style={{ color: p.heading, fontWeight: 700 }}>Heading</p><p style={{ color: p.body }}>Body text reads clearly on paper.</p><p style={{ color: p.muted, fontSize: 10 }}>Small print</p></div></div>;
  if (kind === "font") { const f = d.spec as FontSpec; return <div className="bg-white p-4" style={{ fontFamily: `${f.family}, ${f.fallback}` }}><p style={{ fontSize: f.headingSize, fontWeight: 700, color: p.heading }}>Letter of offer</p><p style={{ fontSize: f.bodySize + 3, color: p.body }}>Thank you for choosing to study with us. The quick brown fox jumps over the lazy dog.</p></div>; }
  const parts = previewParts(kind, d, brand, logo);
  const page = kind === "page_layout" ? (d.spec as PageSpec) : null;
  const m = page?.margins ?? { top: 18, right: 18, bottom: 18, left: 18 };
  const landscape = page?.orientation === "landscape";
  // the page at its real size (A4 at 96 dpi, real point sizes), scaled down to the card: what you see is what prints
  return <ScaledPage width={landscape ? 1123 : 794} height={landscape ? 794 : 1123} small={small}>
    <div className="flex h-full flex-col bg-white text-[10pt] leading-snug text-black" style={{ padding: `${m.top * 3.78}px ${m.right * 3.78}px ${m.bottom * 3.78}px ${m.left * 3.78}px` }} data-testid="design-a4">
      {parts.header ? <div className="studio-html shrink-0" dangerouslySetInnerHTML={{ __html: forPreview(parts.header) }} /> : null}
      <div className="studio-html min-h-0 flex-1 overflow-hidden py-4" dangerouslySetInnerHTML={{ __html: forPreview(parts.body) }} />
      {parts.footer ? <div className="studio-html shrink-0" dangerouslySetInnerHTML={{ __html: forPreview(parts.footer) }} /> : null}
    </div>
  </ScaledPage>;
}

/** A page drawn at its real pixel size and scaled to the width of its card. */
function ScaledPage({ width, height, small, children }: { width: number; height: number; small?: boolean; children: React.ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const [w, setW] = useState(small ? 220 : 420);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setW(el.clientWidth || w));
    ro.observe(el);
    return () => ro.disconnect();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const k = w / width;
  // the box keeps the page's proportions from the start (no layout shift while it is measured)
  return <div ref={ref} className="relative w-full overflow-hidden rounded border border-background-200 bg-white shadow-sm" style={{ aspectRatio: `${width} / ${height}` }}>
    <div className="absolute left-0 top-0 origin-top-left" style={{ width, height, transform: `scale(${k})` }}>{children}</div>
  </div>;
}

export default function StudioDesignAssistant({ itemId, kind, value, onChange, items, versions, onClose, onName, onError }: {
  itemId?: string; kind: StudioKind; value: StudioContent; onChange: (c: StudioContent) => void; items: StudioItem[]; versions: StudioVersion[];
  onClose: () => void; onName?: (n: string) => void; onError: (m: string) => void;
}) {
  const dk = designKindOf(kind)!;
  const [tab, setTab] = useState<"design" | "library">("design");
  const [brand, setBrand] = useState<PublicBrand | null>(null);
  const [logo, setLogo] = useState<string | null>(null);
  const [site, setSite] = useState<string[]>([]);
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [count, setCount] = useState(4);
  const [custom, setCustom] = useState("");
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  const [failed, setFailed] = useState("");
  const [rounds, setRounds] = useState<Array<{ round: number; instruction: string; prompt?: string; options: Array<DesignOption & { id: string }> }>>([]);
  const [conversation, setConversation] = useState<string | null>(null);
  const [picked, setPicked] = useState<(DesignOption & { id: string }) | null>(null);
  const [chat, setChat] = useState<ChatTurn[]>([]);
  const [compare, setCompare] = useState<string[]>([]);
  const [library, setLibrary] = useState<Kept[]>([]);
  const [showArchived, setShowArchived] = useState(false);
  const [letterhead, setLetterhead] = useState<string>("");
  const [editing, setEditing] = useState<Kept | null>(null);

  useEffect(() => {
    void brandNow().then((b) => {
      setBrand(b.brand); setLogo(b.logo); setSite(b.colours);
      setAnswers((a) => ({ ...(dk === "logo" ? { "Name on the logo": b.brand.name } : {}), ...a }));
    }).catch(() => setNote("Add the organisation's name, codes and contact details in Website Settings: the assistant uses them."));
  }, [dk]);
  const { palette, from } = useMemo(() => paletteNow(items, versions, site), [items, versions, site]);
  const loadLib = useCallback(() => { void loadLibrary().then(setLibrary).catch((e) => onError(e instanceof Error ? e.message : "The design library could not be loaded.")); }, [onError]);
  useEffect(() => { loadLib(); }, [loadLib]);
  useDataChanged(loadLib);

  const letterheads = useMemo(() => published("letterhead", items, versions), [items, versions]);
  const sameKind = library.filter((d) => d.design_kind === dk && (showArchived || !d.archived));
  const questions = QUESTIONS[dk];
  const set = (q: Q, choice: string) => setAnswers((a) => {
    if (!q.multi) return { ...a, [q.key]: a[q.key] === choice ? "" : choice };
    const now = (a[q.key] ?? "").split(", ").filter(Boolean);
    return { ...a, [q.key]: (now.includes(choice) ? now.filter((x) => x !== choice) : [...now, choice]).join(", ") };
  });
  const isOn = (q: Q, c: string) => (q.multi ? (answers[q.key] ?? "").split(", ").includes(c) : answers[q.key] === c);

  const lastAsk = useRef("");
  // LOGI-DESIGN: Logi is the chat. The first message is the brief; later ones change the selected option (or ask for new ones).
  const fromLogi = async (text: string, pic: string | null): Promise<string> => {
    const t = text.trim();
    const first = !chat.length && Boolean(t);
    if (first) setAnswers((x) => ({ ...x, Brief: t }));
    return ask(t, picked, first ? { Brief: t } : {}, pic);
  };
  const logiRef = useRef(fromLogi);
  logiRef.current = fromLogi;
  const logiOn = useLogiPlace("studio_assistant");
  useEffect(() => logiOn ? registerDesignTarget({
    label: KIND_LABEL[kind].one,
    greeting: `I'm your designer for this ${KIND_LABEL[kind].one.toLowerCase()}. Tell me what you want (who it is for, the feeling, what must be on it, colours, anything to avoid), or upload a picture of a design you like. The options appear on the screen; click one there to change just that one.`,
    suggestions: [...REFINE[dk], "Completely different options"],
    send: (text, pic) => logiRef.current(/completely different/i.test(text) ? `${text}` : text, pic),
  }) : undefined, [kind, dk, logiOn]);
  // what goes to the AI: the same request is shown as a preview and sent
  const request = (instruction: string, previous: (DesignOption & { id: string }) | null, extra: Record<string, string> = {}, picture: string | null = null) => {
    const colourAnswer = answers.Colours === "Custom (describe below)" ? `Custom: ${custom}` : answers.Colours === "A saved colour set" ? "Use the saved colour set given" : answers.Colours ?? "";
    return {
      component: kind, answers: { ...answers, ...extra, ...(colourAnswer ? { Colours: colourAnswer } : {}), ...(dk === "template" && letterhead ? { Letterhead: "a published letterhead is linked" } : {}) },
      instruction, count, brand: brand ?? NO_BRAND, palette: answers.Colours === "Let the AI suggest" ? null : palette, previous,
      existing: dk === "wording" ? (value.html ?? "").replace(/<[^>]+>/g, " ").slice(0, 6000) : "",
      chat, picture,
    };
  };
  const promptPreview = () => {
    const r = request("", picked);
    return designPrompt({ kind: dk, component: r.component, answers: Object.fromEntries(Object.entries(r.answers).filter(([, v]) => typeof v === "string" && v.trim())) as Record<string, string>,
      instruction: r.instruction, count: r.count, brand: r.brand, palette: r.palette, previous: r.previous, existing: r.existing, chat: r.chat, picture: Boolean(r.picture) });
  };
  const ask = async (instruction: string, previous: (DesignOption & { id: string }) | null, extra: Record<string, string> = {}, picture: string | null = null): Promise<string> => {
    if (!brand) throw new Error("Website Settings are still loading.");
    lastAsk.current = instruction;
    setBusy(true); setFailed(""); setNote("");
    const said = instruction.trim() ? [...chat, { role: "admin" as const, text: `${previous ? `(about "${previous.name}") ` : ""}${instruction.trim()}${picture ? " [design idea picture attached]" : ""}` }] : chat;
    if (instruction.trim()) setChat(said);
    try {
      const r = await askDesigns({ ...request(instruction, previous, extra, picture), brand, based_on: previous?.id ?? null, conversation });
      const reply = r.reply || `Here are ${r.options.length} new options (round ${r.round}).`;
      setChat([...said, { role: "designer", text: reply }]);
      setConversation(r.conversation);
      setRounds((all) => [{ round: r.round, instruction: instruction || (previous ? "Refined" : "First ideas"), prompt: r.prompt, options: r.options }, ...all]);
      setPicked(null); loadLib();
      return `${reply} (Round ${r.round}: ${r.options.length} options are on the screen.)`;
    } catch (e) {
      // No silent fallback to ready-made designs: say what happened and offer to try again or use the library.
      const said2 = e instanceof Error ? e.message : "The AI Design Assistant could not make options just now.";
      setFailed(said2);
      throw new Error(said2);
    } finally { setBusy(false); }
  };

  const use = async (d: DesignOption & { id?: string }) => {
    if (!brand) return;
    setBusy(true); setNote("");
    try {
      const made: string[] = [];
      if (dk === "letterhead") {
        // the header, footer and colours become their own drafts (publish them, then link them here)
        const s = d.spec as LetterheadSpec;
        const madeWith = `Made with the AI Design Assistant: ${d.name}`;
        // NEW-VERSION-FIRST: the header, footer and colours this letterhead already uses get the design as their next version (a draft);
        // a separate new one is made only for a part the letterhead does not have yet
        // rule-policy: technical new-version-first 2026-12-26 owner (NEW-VERSION-FIRST): a design goes to the parts already in use as their next version (fixed rule NEW-VERSION-FIRST); no configurable value.
        const part = async (role: "header" | "footer" | "colours", kind: StudioKind, content: StudioContent) => {
          const r = (value as Record<string, unknown>)[role] as { item?: string } | undefined;
          // rule-policy: technical design-box 2026-12-26 owner (DESIGN-BOX / NEW-VERSION-FIRST): the on-page design box and next-version saving (fixed rules LOGI-DESIGN, NEW-VERSION-FIRST); display and steps the server enforces, no configurable value.
          const had = r?.item ? items.find((i) => i.id === r.item && i.status === "active" && !i.checked_out_by) : undefined;
          // rule-policy: technical design-box 2026-12-26 owner (DESIGN-BOX / NEW-VERSION-FIRST): the on-page design box and next-version saving (fixed rules LOGI-DESIGN, NEW-VERSION-FIRST); display and steps the server enforces, no configurable value.
          if (had) { await studio("checkout", { item: had.id, class: "minor" }); await studio("checkin", { item: had.id, note: madeWith, content }); made.push(`a new draft version of “${had.name}”`); }
          else { await studio("create", { kind, name: `${d.name} ${role}`, description: madeWith, content, note: madeWith }); made.push(`“${d.name} ${role}” (new)`); }
        };
        await part("header", "header", { html: renderHeader(s.header, d.palette, brand) });
        await part("footer", "footer", { html: renderFooter(s.footer, d.palette, brand) });
        await part("colours", "brand_colour", { colours: ROLES.map((r) => ({ name: ROLE_LABEL[r], hex: d.palette[r] })) });
      }
      const cat = dk === "template" ? await loadCatalogue().catch(() => []) : [];
      const r = await contentFor(kind, d, value, { brand, items, versions, catalogue: cat, letterhead: letterhead || null });
      onChange(r.content); onName?.(d.name);
      if (d.id) await designAction("used", { id: d.id, ...(itemId ? { item: itemId } : {}) }).catch(() => undefined);
      // rule-policy: technical design-box 2026-12-26 owner (DESIGN-BOX / NEW-VERSION-FIRST): the on-page design box and next-version saving (fixed rules LOGI-DESIGN, NEW-VERSION-FIRST); display and steps the server enforces, no configurable value.
      setNote([dk === "letterhead" ? `Saved as drafts: ${made.join(", ")}. Approve them and this letterhead updates with them; pick any new one in this letterhead.` : "", r.note ?? "",
        "It is in your working copy now: check it in to keep it as a draft version. Nothing is published until it is approved."].filter(Boolean).join(" "));
      loadLib();
    } catch (e) { onError(e instanceof Error ? e.message : "The design could not be used."); } finally { setBusy(false); }
  };

  // a plain render function (not a nested component), so cards are not remounted on every change of state
  const card = (d: DesignOption & { id?: string }, kept?: Kept) => {
    const problems = designProblems(dk, d);
    const k = kept ?? library.find((x) => x.id === d.id);
    return <div key={d.id ?? d.name} className={`flex flex-col overflow-hidden rounded-lg border bg-background-50 ${picked?.id === d.id ? "border-purple-600 ring-2 ring-purple-200" : "border-background-200"}`} data-testid="design-option">
      <button type="button" className="block p-2 text-left" onClick={() => setPicked(d.id && picked?.id !== d.id ? d as DesignOption & { id: string } : null)} aria-label={`Select ${d.name}`}>
        <A4 kind={dk} d={d} brand={brand ?? NO_BRAND} logo={logo} small />
      </button>
      <div className="space-y-1 border-t border-background-200 bg-white p-2">
        <p className="text-sm font-semibold text-foreground-900">{d.name}{k?.favourite ? <i className="ri-star-fill ml-1 text-amber-500" aria-label="Favourite" /> : null}{k?.status === "used" ? <span className="ml-1 rounded bg-green-50 px-1 text-[10px] text-green-800">Used</span> : null}</p>
        {d.why ? <p className="text-xs text-foreground-600">{d.why}</p> : null}
        <div className="flex gap-0.5">{ROLES.slice(0, 4).map((r) => <span key={r} className="h-2 flex-1 rounded-sm" style={{ background: d.palette[r] }} title={`${ROLE_LABEL[r]} ${d.palette[r]}`} />)}</div>
        {problems.length ? <p className="text-xs text-amber-800">{problems.join(" ")}</p> : null}
        <div className="flex flex-wrap gap-1 pt-1">
          {/* // rule-policy: technical screen-hints 2026-12-26 owner (SCREEN-HINTS): help text on Document Studio screens; display only, no configurable value. */}
          <button type="button" className={CHIP} disabled={busy || problems.length > 0} title="Puts this design into your working copy. Nothing is published: check it in, send it for approval and approve it to get a new version." onClick={() => void use(d)} data-testid="design-use">Use this</button>
          {d.id ? <button type="button" className={CHIP} disabled={busy} title="Goes back to Design with this design picked: your next message to Logi changes only this design." onClick={() => { setPicked(d as DesignOption & { id: string }); setTab("design"); }}>Refine</button> : null}
          {k ? <>
            <button type="button" className={CHIP} title="Stars this design so it stays at the top of the library. It does not use or publish it." onClick={() => void designAction("favourite", { id: k.id }).then(loadLib)} data-testid="design-favourite">{k.favourite ? "Unfavourite" : "Favourite"}</button>
            <button type="button" className={CHIP} title="Shows up to three designs side by side." onClick={() => setCompare((c) => (c.includes(k.id) ? c.filter((x) => x !== k.id) : [...c, k.id].slice(-3)))}>{compare.includes(k.id) ? "Remove from compare" : "Compare"}</button>
            <button type="button" className={CHIP} title="Change the colours, fonts and layout yourself. Saved as a new design; this one stays as it is." onClick={() => setEditing(k)} data-testid="design-edit"><i className="ri-palette-line mr-0.5" aria-hidden="true" />Designer tools</button>
            <button type="button" className={CHIP} title="Makes a copy to try changes on; this one stays as it is." onClick={() => void keepEdited(k, k, "copy").then(loadLib)}>Duplicate</button>
            <button type="button" className={CHIP} title="Hides this design from the library. Nothing is deleted: tick Show archived to see it and Bring back." onClick={() => void designAction("archive", { id: k.id }).then(loadLib)}>{k.archived ? "Bring back" : "Archive"}</button>
          </> : null}
        </div>
      </div>
    </div>;
  };

  const compared = library.filter((d) => compare.includes(d.id));
  return <Drawer title={<span className="flex items-center gap-2"><i className="ri-sparkling-2-line text-purple-700" aria-hidden="true" />AI Design Assistant · {KIND_LABEL[kind].one}</span>} onClose={onClose} width="full" layer="z-[90]" testId="design-assistant">
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className={tab === "design" ? CHIP_ON : CHIP} onClick={() => setTab("design")} data-testid="design-tab-new">Design</button>
        <button type="button" className={tab === "library" ? CHIP_ON : CHIP} onClick={() => setTab("library")} data-testid="design-tab-library">Design library ({sameKind.length})</button>
        <span className="ml-auto text-xs text-foreground-500">Only your organisation's public details and your answers go to the AI. Options are kept in your private library; nothing is published.</span>
      </div>
      {note ? <p className="rounded-md bg-purple-50 p-2 text-sm text-purple-900" data-testid="design-note">{note}</p> : null}

      {compared.length > 1 ? <section className="rounded-lg border border-background-200 p-3"><div className="mb-2 flex items-center"><p className="text-sm font-semibold">Compare</p><button type="button" className={`${CHIP} ml-auto`} onClick={() => setCompare([])}>Close</button></div>
        <div className="grid gap-3" style={{ gridTemplateColumns: `repeat(${compared.length}, minmax(0, 1fr))` }}>{compared.map((d) => <div key={d.id}><p className="mb-1 text-xs font-medium">{d.name}</p><A4 kind={dk} d={d} brand={brand ?? NO_BRAND} logo={logo} /></div>)}</div></section> : null}

      {editing ? <EditDesign d={editing} kind={dk} brand={brand ?? NO_BRAND} logo={logo} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); loadLib(); }} onError={onError} /> : null}

      {tab === "design" ? <>
        <section className="grid gap-4 rounded-lg border-2 border-purple-300 bg-purple-50/40 p-4 lg:grid-cols-[1fr_18rem]" data-testid="design-questions">
          <div className="min-w-0 space-y-3" data-testid="design-refine">
            <LogiDesignSign on={logiOn} testId="design-logi-sign" text={`Logi is your designer: type what you want there, the way you would brief a designer, and upload a picture of a design you like. Keep chatting to change it ("make the symbol bigger", "try navy and gold"). ${picked ? `Your next message changes "${picked.name}" (click it again to ask for all-new options).` : "Click an option below to change just that one."}`} />
            {logiOn ? null : <p className="text-sm text-foreground-700">Make your quick choices below, then press "Design from my quick choices".</p>}
            <div className="flex flex-wrap items-center gap-2">
              <label className="text-xs text-foreground-700">Options <select className="rounded border border-background-300 px-2 py-1 text-sm" value={count} onChange={(e) => setCount(Number(e.target.value))}>{[3, 4, 5].map((n) => <option key={n}>{n}</option>)}</select></label>
              <button type="button" className={CHIP} disabled={busy || !brand} onClick={() => { void ask("", null).catch(() => undefined); }} data-testid="design-generate">{busy ? "Designing…" : "Design from my quick choices"}</button>
              {busy ? <span className="flex items-center gap-1 text-xs text-purple-900"><i className="ri-loader-4-line animate-spin" aria-hidden="true" />The designer is working on {count} options…</span> : null}
            </div>
            <details className="rounded-md border border-purple-100 bg-white p-2" data-testid="design-prompt-preview">
              <summary className="cursor-pointer text-xs font-medium text-purple-900"><i className="ri-eye-line mr-1" aria-hidden="true" />See what the AI will get</summary>
              <p className="mt-1 text-[11px] text-foreground-500">This is the text sent with your next message, before your words are added: your choices, the conversation so far and the organisation's public details (never contact details or anyone's personal information). A picture you upload in Logi goes with it.</p>
              <pre className="mt-2 max-h-80 overflow-auto whitespace-pre-wrap text-[11px] leading-snug text-foreground-800">{promptPreview()}</pre>
            </details>
            {rounds.length ? <div className="flex flex-wrap gap-1">{[...REFINE[dk], `${count} completely different options`].map((r) => <button key={r} type="button" className={CHIP} disabled={busy} onClick={() => { void ask(r, /completely different/.test(r) ? null : picked).catch(() => undefined); }}>{r}</button>)}</div> : null}
            {dk === "logo" ? <label className="block text-xs font-medium text-foreground-700">Name on the logo
              <input className={FIELD} maxLength={120} value={answers["Name on the logo"] ?? ""} onChange={(e) => setAnswers({ ...answers, "Name on the logo": e.target.value })} /></label> : null}
            <details className="rounded-md border border-background-200 p-2" data-testid="design-quick">
              <summary className="cursor-pointer text-xs font-medium text-foreground-700">Quick choices (optional)</summary>
              <div className="mt-2 space-y-3">
            {questions.filter((q) => q.key !== "Name on the logo").map((q) => <div key={q.key}>
              <p className="mb-1 text-xs font-medium text-foreground-700">{q.label}{q.multi ? " (pick any)" : ""}</p>
              {q.choices ? <div className="flex flex-wrap gap-1">{q.choices.map((c) => <button key={c} type="button" className={isOn(q, c) ? CHIP_ON : CHIP} onClick={() => set(q, c)}>{c}</button>)}</div>
                : q.long ? <textarea className={FIELD} rows={2} maxLength={400} value={answers[q.key] ?? ""} placeholder={q.placeholder} onChange={(e) => setAnswers({ ...answers, [q.key]: e.target.value })} />
                : <input className={FIELD} maxLength={120} value={answers[q.key] ?? ""} placeholder={q.placeholder} onChange={(e) => setAnswers({ ...answers, [q.key]: e.target.value })} />}
            </div>)}
              </div>
            </details>
            {answers.Colours === "Custom (describe below)" ? <input className={FIELD} maxLength={200} value={custom} onChange={(e) => setCustom(e.target.value)} placeholder="e.g. deep green and gold, no orange" /> : null}
            {dk === "template" ? <label className="block text-xs font-medium text-foreground-700">Letterhead (published)
              <select className={FIELD} value={letterhead} onChange={(e) => setLetterhead(e.target.value)} data-testid="design-letterhead"><option value="">None</option>{letterheads.map((l) => <option key={l.item.id} value={l.item.id}>{l.item.name}</option>)}</select></label> : null}
            {POLICY_KINDS.includes(kind) ? <p className="rounded bg-amber-50 p-2 text-xs text-amber-900">The AI never invents SLIT policy wording or legal obligations: anything SLIT must confirm is marked [to be confirmed by SLIT], and an approved policy is only changed through a new version and approval.</p> : null}
          </div>
          <aside className="space-y-2 rounded-md bg-background-50 p-3 text-xs text-foreground-700">
            <p className="font-semibold text-foreground-900">Already known</p>
            {brand ? <ul className="space-y-0.5" data-testid="design-brand"><li>{brand.name || "No name yet"}</li>{brand.rto ? <li>RTO {brand.rto}{brand.cricos ? ` · CRICOS ${brand.cricos}` : ""}</li> : null}{brand.phone || brand.email ? <li>{[brand.phone, brand.email].filter(Boolean).join(" · ")}</li> : null}{brand.website ? <li>{brand.website}</li> : null}</ul> : <p>Loading Website Settings…</p>}
            {logo ? <img src={logo} alt="Official logo" className="max-h-10" /> : null}
            <p>Colours from {from}:</p>
            <div className="flex gap-0.5">{ROLES.map((r) => <span key={r} className="h-4 flex-1 rounded-sm border border-background-200" style={{ background: palette[r] }} title={`${ROLE_LABEL[r]} ${palette[r]}`} />)}</div>
            {dk === "template" || dk === "wording" ? <p>{["clause", "policy", "declaration", "signature_block"].map((k) => published(k as StudioKind, items, versions).length).reduce((a, b) => a + b, 0)} published clauses, policies and declarations can be linked.</p> : null}
            {sameKind.length ? <button type="button" className={CHIP} onClick={() => setTab("library")}>{sameKind.length} saved {KIND_LABEL[kind].many.toLowerCase()} in your library</button> : null}
          </aside>
        </section>

        {failed ? <div className="rounded-md border border-red-200 bg-red-50 p-3 text-sm text-red-900" data-testid="design-failed">
          <p>{failed}</p>
          <div className="mt-2 flex gap-2"><button type="button" className={CHIP} onClick={() => { void ask(lastAsk.current, picked).catch(() => undefined); }}>Try again</button><button type="button" className={CHIP} onClick={() => setTab("library")}>Open the design library</button></div>
        </div> : null}

        {rounds.map((r) => <section key={r.round} className="space-y-2" data-testid="design-round">
          <p className="text-xs font-semibold uppercase tracking-wide text-foreground-500">Round {r.round} · {r.instruction}</p>
          {r.prompt ? <details className="rounded-md border border-background-200 bg-background-50 p-2" data-testid="design-round-prompt">
            <summary className="cursor-pointer text-xs font-medium text-foreground-700"><i className="ri-file-text-line mr-1" aria-hidden="true" />The exact text the AI was given for this round</summary>
            <pre className="mt-2 max-h-80 overflow-auto whitespace-pre-wrap text-[11px] leading-snug text-foreground-800">{r.prompt}</pre>
          </details> : null}
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5">{r.options.map((o) => card(o))}</div>
        </section>)}
      </> : <section className="space-y-3" data-testid="design-library">
        <div className="flex flex-wrap items-center gap-2 text-xs text-foreground-600">
          <span>Saved {KIND_LABEL[kind].many.toLowerCase()} designs, favourites first, then newest. Using one does not call the AI.</span>
          <label className="ml-auto flex items-center gap-1"><input type="checkbox" checked={showArchived} onChange={(e) => setShowArchived(e.target.checked)} />Show archived</label>
        </div>
        <HowTo testId="design-library-help" intro="Every design the AI makes is kept here, private to your organisation. Favourites are shown first. Using a design never calls the AI."
          /* // rule-policy: technical screen-hints 2026-12-26 owner (SCREEN-HINTS): help text on Document Studio screens; display only, no configurable value. */
          items={[{ name: "Use this", does: "Puts this design into your working copy. Nothing is published: check it in, send it for approval and approve it to get a new version." }, { name: "Refine", does: "Goes back to Design with this design picked: your next message to Logi changes only this design." }, { name: "Favourite / Unfavourite", does: "Stars this design so it stays at the top of the library. It does not use or publish it." },
            { name: "Compare", does: "Shows up to three designs side by side." }, { name: "Designer tools", does: "Change the colours, fonts and layout yourself. Saved as a new design; this one stays as it is." }, { name: "Duplicate", does: "Makes a copy to try changes on; this one stays as it is." },
            { name: "Archive / Bring back", does: "Hides this design from the library. Nothing is deleted: tick Show archived to see it and Bring back." }, { name: "Regenerate with the same answers", does: "Asks the AI for new designs from the same choices; the old ones stay." }]} />
        {!sameKind.length ? <p className="text-sm text-foreground-500">No saved designs yet. Answer the questions under Design and ask the AI for options: every option is kept here.</p> : null}
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5">{[...sameKind].sort((a, b) => Number(b.favourite) - Number(a.favourite)).map((d) => <div key={d.id}>
          {card(d, d)}
          <p className="mt-1 text-[10px] text-foreground-500">{new Date(d.created_at).toLocaleString("en-AU", { dateStyle: "medium", timeStyle: "short" })} · {d.source === "ai" ? `AI (${d.provider}${d.model ? ` ${d.model}` : ""})` : d.source === "edit" ? "Edited" : "Copy"}{d.instruction ? ` · "${d.instruction}"` : ""}</p>
          <button type="button" className="text-[11px] text-purple-800 underline" disabled={busy} onClick={() => { setAnswers(d.answers); setTab("design"); void ask(d.instruction, null); }}>Regenerate with the same answers</button>
        </div>)}</div>
      </section>}
    </div>
  </Drawer>;
}

/** Edit a kept design's colour roles and name: kept as a new design (the original stays as it was). */
// rule-policy: technical studio-design 2026-12-25 owner (STUDIO-DESIGN): the designer tools offer only the engine's fixed choices; display only.
const NICE = (v: string) => v.replace(/_/g, " ").replace(/^\w/, (c) => c.toUpperCase());
function Pick({ label, value, list, onChange }: { label: string; value: string | number; list: readonly (string | number)[]; onChange: (v: string) => void }) {
  return <label className="block text-xs text-foreground-700">{label}<select className={FIELD} value={String(value)} onChange={(e) => onChange(e.target.value)}>{list.map((v) => <option key={String(v)} value={String(v)}>{NICE(String(v))}</option>)}</select></label>;
}
/** Designer tools: change the layout, symbol, shape, font, sizes and colours by hand, with a live A4 preview. Saved as a new design. */
function DesignerTools({ kind, spec, onSpec }: { kind: DesignKind; spec: Record<string, unknown>; onSpec: (s: Record<string, unknown>) => void }) {
  const set = (k: string, v: unknown) => onSpec({ ...spec, [k]: v });
  const part = (key: "header" | "footer", sp: Record<string, unknown>, put: (x: Record<string, unknown>) => void) => {
    const logoBox = (sp.logo ?? { show: key === "header", height: 16 }) as { show: boolean; height: number };
    return <div className="grid gap-2 sm:grid-cols-3">
      <Pick label={`${NICE(key)} layout`} value={String(sp.layout ?? "")} list={key === "header" ? HEADER_LAYOUTS : FOOTER_LAYOUTS} onChange={(v) => put({ ...sp, layout: v })} />
      <Pick label="Align" value={String(sp.align ?? "left")} list={["left", "centre", "right"]} onChange={(v) => put({ ...sp, align: v })} />
      <Pick label="Accent line" value={String(sp.accent ?? "rule")} list={ACCENTS} onChange={(v) => put({ ...sp, accent: v })} />
      <Pick label="Accent colour" value={String(sp.accentColour ?? "accent")} list={ROLES} onChange={(v) => put({ ...sp, accentColour: v })} />
      <Pick label="Spacing" value={String(sp.spacing ?? "normal")} list={SPACINGS} onChange={(v) => put({ ...sp, spacing: v })} />
      {key === "header" ? <label className="block text-xs text-foreground-700">Logo height ({logoBox.height} mm)<input type="range" min={8} max={30} value={logoBox.height} className="w-full" onChange={(e) => put({ ...sp, logo: { ...logoBox, show: true, height: Number(e.target.value) } })} /></label> : null}
    </div>;
  };
  if (kind === "logo") return <div className="grid gap-2 sm:grid-cols-3">
    <Pick label="Layout" value={String(spec.layout)} list={LOGO_LAYOUTS} onChange={(v) => set("layout", v)} />
    <Pick label="Symbol" value={String(spec.symbol)} list={spec.svg ? LOGO_SYMBOLS : LOGO_SYMBOLS.filter((x) => x !== "custom")} onChange={(v) => set("symbol", v)} />
    <Pick label="Shape" value={String(spec.shape)} list={LOGO_SHAPES} onChange={(v) => set("shape", v)} />
    <Pick label="Font" value={String(spec.font)} list={LOGO_FONTS} onChange={(v) => set("font", v)} />
    <Pick label="Weight" value={Number(spec.weight)} list={[400, 600, 700]} onChange={(v) => set("weight", Number(v))} />
    <Pick label="Capitals" value={spec.upper ? "yes" : "no"} list={["no", "yes"]} onChange={(v) => set("upper", v === "yes")} />
    <Pick label="Symbol colour" value={String(spec.mark)} list={ROLES} onChange={(v) => set("mark", v)} />
    <Pick label="Name colour" value={String(spec.word)} list={ROLES} onChange={(v) => set("word", v)} />
    <label className="block text-xs text-foreground-700">Letter spacing<input type="range" min={0} max={0.3} step={0.01} value={Number(spec.spacing ?? 0)} className="w-full" onChange={(e) => set("spacing", Number(e.target.value))} /></label>
    {/* // rule-policy: technical studio-design 2026-12-25 owner (STUDIO-DESIGN-CHAT): prompt or display wording; no configurable value. */}
    <label className="block text-xs text-foreground-700 sm:col-span-2">Name<input className={FIELD} maxLength={60} value={String(spec.text ?? "")} onChange={(e) => set("text", e.target.value)} /></label>
    {/* // rule-policy: technical studio-design 2026-12-25 owner (STUDIO-DESIGN-CHAT): prompt or display wording; no configurable value. */}
    <label className="block text-xs text-foreground-700">Tagline<input className={FIELD} maxLength={60} value={String(spec.tagline ?? "")} onChange={(e) => set("tagline", e.target.value)} /></label>
  </div>;
  if (kind === "header" || kind === "footer") return part(kind, spec, onSpec);
  if (kind === "letterhead") return <div className="space-y-2">
    {part("header", (spec.header ?? {}) as Record<string, unknown>, (x) => set("header", x))}
    {part("footer", (spec.footer ?? {}) as Record<string, unknown>, (x) => set("footer", x))}
    <Pick label="Pages after the first" value={String(spec.laterHeader ?? "compact")} list={["same", "compact", "none"]} onChange={(v) => set("laterHeader", v)} />
  </div>;
  if (kind === "font") return <div className="grid gap-2 sm:grid-cols-3">
    <Pick label="Font" value={String(spec.family)} list={FONT_CHOICES} onChange={(v) => set("family", v)} />
    <label className="block text-xs text-foreground-700">Heading size ({Number(spec.headingSize ?? 16)} pt)<input type="range" min={12} max={24} value={Number(spec.headingSize ?? 16)} className="w-full" onChange={(e) => set("headingSize", Number(e.target.value))} /></label>
    <label className="block text-xs text-foreground-700">Body size ({Number(spec.bodySize ?? 10)} pt)<input type="range" min={9} max={12} value={Number(spec.bodySize ?? 10)} className="w-full" onChange={(e) => set("bodySize", Number(e.target.value))} /></label>
  </div>;
  return null;
}
function EditDesign({ d, kind, brand, logo, onClose, onSaved, onError }: { d: Kept; kind: DesignKind; brand: PublicBrand; logo: string | null; onClose: () => void; onSaved: () => void; onError: (m: string) => void }) {
  const [name, setName] = useState(d.name);
  const [p, setP] = useState<Palette>(d.palette);
  const [spec, setSpec] = useState<Record<string, unknown>>(d.spec as unknown as Record<string, unknown>);
  const fixed = fixPalette(p);
  const changed = ROLES.filter((r) => fixed[r] !== p[r].toUpperCase());
  return <section className="rounded-lg border border-background-200 p-3" data-testid="design-editor">
    <p className="mb-2 text-sm font-semibold">Designer tools · "{d.name}" (saved as a new design)</p>
    <div className="grid gap-3 lg:grid-cols-[1fr_20rem]"><div className="space-y-3">
    <input className={`${FIELD} mb-2`} maxLength={80} value={name} onChange={(e) => setName(e.target.value)} aria-label="Design name" />
    <div className="grid gap-2 sm:grid-cols-4">{ROLES.map((r) => <label key={r} className="flex items-center gap-2 text-xs"><input type="color" value={p[r]} onChange={(e) => setP({ ...p, [r]: e.target.value.toUpperCase() })} aria-label={ROLE_LABEL[r]} />{ROLE_LABEL[r]}</label>)}</div>
    {changed.length ? <p className="mt-2 text-xs text-amber-800">To stay readable on paper these will be darkened: {changed.map((r) => ROLE_LABEL[r]).join(", ")}.</p> : null}
    <DesignerTools kind={kind} spec={spec} onSpec={setSpec} />
    </div><div><p className="mb-1 text-xs text-foreground-500">Live preview</p><A4 kind={kind} d={{ name, why: d.why, palette: fixed, spec: checkSpec(kind, spec, brand) }} brand={brand} logo={logo} /></div></div>
    <div className="mt-2 flex gap-2">
      <button type="button" className={MAIN} disabled={!name.trim()} onClick={() => void keepEdited(d, { name: name.trim(), why: d.why, palette: fixed, spec: checkSpec(kind, spec, brand) }, "edit").then(onSaved).catch((e) => onError(e instanceof Error ? e.message : "The design could not be kept."))} data-testid="design-editor-save">Keep as a new design</button>
      <button type="button" className={CHIP} onClick={onClose}>Cancel</button>
    </div>
  </section>;
}
