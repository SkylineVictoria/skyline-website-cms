import { signingAction, type SigningTemplate } from "@/lib/signingApi";
import { supabase } from "@/pages/admin/lib/supabase";
import { answerKey, type PlacedField } from "../../supabase/functions/_shared/agent-onboarding";
import { findPrinted, type PageWord, type PrintedSpot } from "../../supabase/functions/_shared/agent-form";
import { formSpecOf } from "@/lib/documentForms";
import { currentFields, likeness, type FormDelta } from "../../supabase/functions/_shared/document-form";

/**
 * DYNAMIC-DOCUMENTS: where the printed words of the renamed and removed questions are on the document's own pages, read from the PDF in the
 * browser. The server covers them (and writes the new words) when it makes the document. `unfound`: questions whose words could not be
 * found; the printed page keeps them until its PDF is replaced, and the Admin is told so before publishing.
 */
export async function printedSpots(t: SigningTemplate, form: FormDelta, labelOf: (name: string) => string): Promise<{ printed: { source: string; spots: PrintedSpot[] } | null; unfound: string[] }> {
  const names = [...form.removed, ...Object.keys(form.changed).filter((n) => form.changed[n].label)];
  if (!names.length) return { printed: null, unfound: [] };
  const { data, error } = await supabase.rpc("agency_onboarding_templates");
  if (error) throw new Error(error.message);
  const own = (data as { systemKey: string; sourceHash: string; fields: PlacedField[] }[]).find((x) => x.systemKey === t.system_key);
  if (!own) return { printed: null, unfound: names };
  const [{ url }, pdfjs, worker] = await Promise.all([signingAction<{ url: string }>({ action: "template_url", id: t.id }), import("pdfjs-dist/legacy/build/pdf.mjs"), import("pdfjs-dist/legacy/build/pdf.worker.min.mjs?url")]);
  pdfjs.GlobalWorkerOptions.workerSrc = worker.default;
  const task = pdfjs.getDocument({ url });
  const spots: PrintedSpot[] = [], unfound: string[] = [];
  try {
    const doc = await task.promise;
    const read = new Map<number, Promise<{ words: PageWord[]; width: number; height: number; colour: (w: PageWord) => string }>>();
    const pageOf = (n: number) => { if (!read.has(n)) read.set(n, (async () => {
      const page = await doc.getPage(n), view = page.getViewport({ scale: 1 }), big = page.getViewport({ scale: 2 });
      const canvas = document.createElement("canvas"); canvas.width = Math.ceil(big.width); canvas.height = Math.ceil(big.height);
      const context = canvas.getContext("2d", { willReadFrequently: true })!;
      await page.render({ canvas, canvasContext: context, viewport: big }).promise;
      const words = (await page.getTextContent()).items.flatMap((i) => ("str" in i && i.str.trim() ? [{ text: i.str.trim(), x: i.transform[4], y: view.height - i.transform[5] - i.height * 0.8, w: i.width, h: i.height }] : []));
      // the colour most of the space behind the words has
      const colour = (w: PageWord) => {
        const data = context.getImageData(Math.max(0, Math.round(w.x * 2)), Math.max(0, Math.round(w.y * 2)), Math.max(1, Math.round(w.w * 2)), Math.max(1, Math.round(w.h * 2))).data, seen = new Map<string, number>();
        for (let i = 0; i < data.length; i += 4) { const c = `#${[data[i], data[i + 1], data[i + 2]].map((v) => v.toString(16).padStart(2, "0")).join("")}`; seen.set(c, (seen.get(c) ?? 0) + 1); }
        return [...seen].sort((a, b) => b[1] - a[1])[0][0];
      };
      return { words, width: view.width, height: view.height, colour };
    })()); return read.get(n)!; };
    const boxesOn = (n: number, p: { width: number; height: number }) => own.fields.filter((f) => f.page === n).map((f) => ({ field: f, box: { text: "", x: f.x * p.width, y: f.y * p.height, w: f.w * p.width, h: f.h * p.height } }));
    for (const name of names) {
      let found = false;
      const mine = own.fields.filter((f) => f.key && answerKey(f.key) === name);
      for (const n of new Set(mine.map((f) => f.page))) {
        const p = await pageOf(n), all = boxesOn(n, p), box = all.filter((b) => b.field.key && answerKey(b.field.key) === name).sort((a, b) => a.box.x - b.box.x)[0];
        const spot = findPrinted(p.words, box.box, all.map((b) => b.box), (printed) => Math.max(likeness(printed, labelOf(name)), likeness(printed, box.field.label ?? "")));
        if (!spot) continue;
        found = true;
        const r = (v: number) => Math.round(Math.min(1, Math.max(0, v)) * 10000) / 10000;
        spots.push({ name, page: n, x: r(spot.x / p.width), y: r(spot.y / p.height), w: r(spot.w / p.width), h: r(spot.h / p.height), color: p.colour(spot) });
      }
      if (!found) unfound.push(name);
    }
  } finally { void task.destroy(); }
  return { printed: spots.length ? { source: own.sourceHash, spots } : null, unfound };
}

/** STUDIO-FORMS-REST: a Studio form's questions with the places of the renamed and removed words on the live document's own pages. */
export async function withPrinted(t: SigningTemplate, form: FormDelta): Promise<FormDelta> {
  const spec = formSpecOf(t);
  const own = spec ? currentFields(spec.sections, null, spec.steps) : [];
  const { printed } = await printedSpots(t, form, (n) => own.find((f) => f.name === n)?.label ?? n);
  return printed ? { ...form, printed } as FormDelta : form;
}
