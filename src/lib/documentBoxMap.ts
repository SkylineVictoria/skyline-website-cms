/**
 * BOX-MAP (owner 2026-12-24: "allow form to be read on the fly ... which fields we will put and what we need, use to select"):
 * every box of a document says what it is for. A box's link (its `key`) is picked from a list, never typed: a detail the office
 * already holds (printed when the request is made) or an answer the signer gives (saved to the record when they sign). The flows
 * read boxes by link, so any form and any version works the same way once its boxes are linked.
 *
 * Pure apart from `readBoxes` (the browser reader): the boxes are found with the assessment workbook reader (pdfTemplate/candidates),
 * the same rules that read every workbook layout.
 */
import type { SignFieldType, TemplateField } from "@/lib/signingApi";
import { AGENT_ONBOARDING_DOCS, AGENT_ONBOARDING_FIELDS, registryKey, type OnboardingDoc } from "../../supabase/functions/_shared/agent-onboarding";

/** One thing a box can be linked to. */
export interface BoxTarget {
  key: string;
  label: string;
  /** The list heading the target is shown under. */
  group: string;
  /** Who fills it: the office (printed) or the signer. */
  side: "office" | "signer";
  type: SignFieldType;
  /** A flow cannot finish without it. */
  required: boolean;
  /** The document the flow expects it on (agent onboarding). */
  doc?: OnboardingDoc;
}

const DOC_NAME: Record<OnboardingDoc, string> = { form: AGENT_ONBOARDING_DOCS.form.name, agreement: AGENT_ONBOARDING_DOCS.agreement.name, referee: AGENT_ONBOARDING_DOCS.referee.name };

/** The agent onboarding document a template is, from its system key; null for any other document. */
export function onboardingDocOf(systemKey: string | null | undefined): OnboardingDoc | null {
  for (const [doc, d] of Object.entries(AGENT_ONBOARDING_DOCS) as [OnboardingDoc, { key: string }][]) if (d.key === systemKey) return doc;
  return null;
}

/** What the boxes of a document can be linked to: the agent onboarding details for agent documents (its own document first). */
export function boxTargets(audience: string, systemKey?: string | null): BoxTarget[] {
  if (audience !== "agent" && audience !== "agency") return [];
  const own = onboardingDocOf(systemKey);
  // rule-policy: technical box-map 2026-12-24 owner (BOX-MAP): the link list is the agent onboarding registry (who fills each detail, which are required); no configurable value.
  const out: BoxTarget[] = Object.entries(AGENT_ONBOARDING_FIELDS).map(([key, f]) => ({
    key, label: f.label, group: DOC_NAME[f.doc], side: f.role === "sender" ? "office" : "signer", type: f.type, required: !!f.required, doc: f.doc,
  }));
  return own ? [...out.filter((t) => t.doc === own), ...out.filter((t) => t.doc !== own)] : out;
}

const words = (s: string) => s.toLowerCase().replace(/[^a-z0-9 ]+/g, " ").split(/\s+/).filter((w) => w.length > 1 && !["the", "of", "and", "your", "please", "enter"].includes(w));

/** The target whose name best matches a box's words (at least half its words), or null. */
export function guessTarget(label: string, targets: BoxTarget[], taken: Set<string> = new Set()): BoxTarget | null {
  return guessScored(label, targets, taken)?.target ?? null;
}
function guessScored(label: string, targets: BoxTarget[], taken: Set<string>): { target: BoxTarget; score: number } | null {
  const have = new Set(words(label));
  if (!have.size) return null;
  let best: BoxTarget | null = null; let score = 0;
  for (const t of targets) {
    if (taken.has(t.key)) continue;
    const need = words(t.label.replace(/\(optional\)/i, ""));
    if (!need.length) continue;
    const hit = need.filter((w) => have.has(w)).length;
    const s = hit / need.length + hit / have.size / 10;
    if (hit > 0 && hit / need.length >= 0.5 && s > score) { best = t; score = s; }
  }
  return best ? { target: best, score } : null;
}

export interface BoxMapCheck {
  /** Boxes with no link (each still works as a plain box kept on the signed copy). */
  unlinked: number;
  /** Required details of the document's flow that no box is linked to. */
  missing: BoxTarget[];
  /** Links used by more than one box with different jobs. */
  doubled: string[];
}

/** What is not linked yet; `missing` only for a document a flow reads (agent onboarding). */
export function checkBoxMap(fields: TemplateField[], targets: BoxTarget[], systemKey?: string | null): BoxMapCheck {
  const own = onboardingDocOf(systemKey);
  const keys = fields.map((f) => f.key).filter(Boolean) as string[];
  const count = new Map<string, number>(); keys.forEach((k) => count.set(k, (count.get(k) ?? 0) + 1));
  return {
    unlinked: fields.filter((f) => !f.key && f.type !== "signature").length,
    missing: own ? targets.filter((t) => t.doc === own && t.required && !keys.includes(t.key)) : [],
    doubled: [...count].filter(([k, n]) => n > 1 && !k.includes(":")).map(([k]) => k),
  };
}

/** When the targets belong to several documents, keeps the one whose details match the most boxes (its own first when known). */
export function likeliestDoc(found: FoundBox[], targets: BoxTarget[]): BoxTarget[] {
  const docs = [...new Set(targets.map((t) => t.doc).filter(Boolean))] as OnboardingDoc[];
  if (docs.length < 2) return targets;
  if (found.some((b) => b.key)) return targets;
  let best: OnboardingDoc | null = null; let most = 0;
  for (const d of docs) {
    const mine = targets.filter((t) => t.doc === d); const taken = new Set<string>();
    let hits = 0;
    for (const b of found) { const g = guessScored(b.label, mine, taken); if (g) { taken.add(g.target.key); hits += g.score; } }
    if (hits > most) { most = hits; best = d; }
  }
  return best ? targets.filter((t) => t.doc === best) : targets;
}

/** A box the reader found, as a field: kind from its shape and words, owner and link guessed from the targets. */
export interface FoundBox { page: number; x: number; y: number; w: number; h: number; shape: string; label: string; /** A fillable PDF's own field name, when it is a known link. */ key?: string | null }
export function boxesToFields(found: FoundBox[], allTargets: BoxTarget[], signer: string, existing: TemplateField[] = []): TemplateField[] {
  const targets = likeliestDoc(found, allTargets);
  const taken = new Set(existing.map((f) => f.key).filter(Boolean) as string[]);
  const placed: { page: number; x: number; y: number; w: number; h: number }[] = [...existing];
  const overlaps = (b: FoundBox) => placed.some((f) => f.page === b.page && f.x < b.x + b.w && b.x < f.x + f.w && f.y < b.y + b.h && b.y < f.y + f.h);
  const out: TemplateField[] = [];
  for (const b of found) {
    if (overlaps(b)) continue;
    const l = b.label.toLowerCase();
    const type: SignFieldType = b.shape === "signature" ? "signature" : b.shape === "tick" ? "checkbox" : /signature|signed by/.test(l) ? "signature" : /\bdate\b/.test(l) ? "date" : "text";
    if (type === "signature" && !b.key && existing.some((f) => f.type === "signature")) continue;
    const exact = b.key && !taken.has(b.key) ? targets.find((x) => x.key === b.key) ?? null : null;
    const t = exact ?? guessTarget(b.label, targets.filter((x) => x.type === type), taken);
    placed.push(b);
    if (t) taken.add(t.key);
    const office = t?.side === "office";
    // rule-policy: technical box-map 2026-12-24 owner (BOX-MAP): a linked box is required when its flow needs it; office boxes print from the record; no configurable value.
    out.push({ type, role: office ? "sender" : signer, page: b.page, x: b.x, y: b.y, w: b.w, h: b.h, required: !!t?.required && !office, label: (t?.label ?? b.label).slice(0, 120),
      value: office ? "" : undefined, ...(t ? { key: t.key } : {}) });
  }
  return out;
}

/** A fillable PDF field name as words, and as a link when it names a known one (agent onboarding: names are the links). */
function acroKey(name: string, option: string | null, doc: OnboardingDoc | null): string | null {
  if (doc) return registryKey(doc, name, option);
  return AGENT_ONBOARDING_FIELDS[name] ? name : null;
}

/**
 * "Label:" followed by blank space on its line (a form with no drawn boxes): a box from after the label to the right margin.
 * Rows are the reader's text rows (pdfTemplate/candidates textRows), in points.
 */
export function blankAfterLabels(rows: { x: number; y: number; w: number; h: number; s: string }[], W: number, page: number, H: number): FoundBox[] {
  const out: FoundBox[] = [];
  for (const r of rows) {
    const t = r.s.trim();
    if (!/:$/.test(t) || t.length > 60) continue;
    const x = r.x + r.w + 8, end = W - 48;
    if (end - x < 60) continue;
    out.push({ page, x: x / W, y: (r.y - 2) / H, w: (end - x) / W, h: (r.h + 4) / H, shape: /signature/i.test(t) ? "signature" : "line", label: t.replace(/:$/, "") });
  }
  return out;
}

/** Reads the boxes of a PDF in the browser (no AI): a fillable PDF's own fields, then the workbook reader's boxes, cells, tick squares and lines, then blank space after "Label:". */
export async function readBoxes(bytes: Uint8Array, systemKey?: string | null): Promise<FoundBox[]> {
  const [pdf, worker, { pageModel }, { findCandidates, textRows }] = await Promise.all([import("pdfjs-dist/legacy/build/pdf.mjs"), import("pdfjs-dist/legacy/build/pdf.worker.min.mjs?url"),
    import("@/lib/assessment/pdfTemplate/pageModel"), import("@/lib/assessment/pdfTemplate/candidates")]);
  pdf.GlobalWorkerOptions.workerSrc = worker.default;
  const doc = await pdf.getDocument({ data: bytes.slice() }).promise;
  const own = onboardingDocOf(systemKey);
  try {
    const models = []; const acro: FoundBox[] = [];
    for (let n = 1; n <= doc.numPages; n++) {
      const pg = await doc.getPage(n);
      models.push(await pageModel(pdf as never, pg as never, n));
      const [, , W, H] = (pg as unknown as { view: number[] }).view;
      for (const a of await pg.getAnnotations() as { subtype?: string; fieldName?: string; fieldType?: string; rect?: number[]; checkBox?: boolean; radioButton?: boolean; buttonValue?: string; exportValue?: string; alternativeText?: string }[]) {
        if (a.subtype !== "Widget" || !a.fieldName || !a.rect) continue;
        const [x1, y1, x2, y2] = a.rect;
        const tick = a.fieldType === "Btn" && (a.checkBox || a.radioButton);
        const option = a.radioButton ? String(a.buttonValue ?? a.exportValue ?? "") || null : null;
        acro.push({ page: n, x: Math.min(x1, x2) / W, y: (H - Math.max(y1, y2)) / H, w: Math.abs(x2 - x1) / W, h: Math.abs(y2 - y1) / H,
          shape: a.fieldType === "Sig" ? "signature" : tick ? "tick" : "box", label: a.alternativeText || a.fieldName.replace(/[_.]+/g, " "), key: acroKey(a.fieldName, option, own) });
      }
    }
    const drawn: FoundBox[] = findCandidates(models).map((c) => {
      const m = models[c.page - 1];
      const label = (c.tickLabel ? `${c.left} ${c.tickLabel}` : c.left || c.column || c.above || c.placeholder || "").trim();
      return { page: c.page, x: c.box.x / m.W, y: c.box.y / m.H, w: c.box.w / m.W, h: c.box.h / m.H, shape: c.shape, label };
    });
    const blanks = models.flatMap((m) => blankAfterLabels(textRows(m.texts), m.W, m.page, m.H));
    return [...acro, ...drawn, ...blanks].filter((b) => b.w > 0 && b.h > 0 && b.x >= 0 && b.y >= 0 && b.x + b.w <= 1.0001 && b.y + b.h <= 1.0001);
  } finally {
    void (doc as unknown as { destroy?: () => Promise<void> }).destroy?.();
  }
}
