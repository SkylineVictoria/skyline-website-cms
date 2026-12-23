// CAREER-GUIDED step 3: one place that makes a resume or cover letter in any design, as PDF or Word, and draws its first page small.
import type { CareerLetter, CareerProfile, SkylineFacts } from "./careerProfile";
import { careerContent, letterContent } from "./careerContent";
import { buildCareerDocx } from "./careerDocx";
import { designOf } from "./careerDesigns";
import { buildCareerPdf, type FontLoader } from "./careerPdf";
import { buildResumePdf } from "./resumePdf";

// rule-policy: technical career-guided 2026-12-23 owner (CAREER-GUIDED): files are made on the student's device; no configurable value.
type Look = { design: string; colour?: string; letter?: CareerLetter; photo?: Uint8Array; fonts?: FontLoader };
/** What may be printed: example wording the student has not made their own never is. */
export const printable = (p: CareerProfile): CareerProfile => ({ ...p, about: p.about?.example ? undefined : p.about, skills: p.skills?.filter((x) => !x.example), projects: p.projects?.filter((x) => !x.example), work: p.work?.map((w) => (w.example ? { ...w, duties: "" } : w)) });
export async function careerPdf(profile: CareerProfile, sky: SkylineFacts, o: Look): Promise<Uint8Array> {
  const p = printable(profile), d = designOf(o.design), c = careerContent(p, sky), letter = o.letter ? letterContent(o.letter, c) : undefined;
  return d.keepsLook ? buildResumePdf(p, sky, letter) : buildCareerPdf(d, o.colour, c, { letter, photo: o.photo, fonts: o.fonts });
}
export function careerDocx(profile: CareerProfile, sky: SkylineFacts, o: Look): Uint8Array {
  const c = careerContent(printable(profile), sky);
  return buildCareerDocx(designOf(o.design), o.colour, c, o.letter ? letterContent(o.letter, c) : undefined);
}
export const DOCX_TYPE = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

let line: Promise<unknown> = Promise.resolve();
/** The first page as a small picture, one at a time so a phone keeps up. */
export function firstPage(make: () => Promise<Uint8Array>, width: number): Promise<string> {
  const job = line.then(async () => {
    const data = await make();
    const [pdf, worker] = await Promise.all([import("pdfjs-dist/legacy/build/pdf.mjs"), import("pdfjs-dist/legacy/build/pdf.worker.min.mjs?url")]);
    pdf.GlobalWorkerOptions.workerSrc = worker.default;
    const task = pdf.getDocument({ data });
    try {
      const page = await (await task.promise).getPage(1), base = page.getViewport({ scale: 1 }), viewport = page.getViewport({ scale: width / base.width });
      const canvas = document.createElement("canvas"); canvas.width = Math.round(viewport.width); canvas.height = Math.round(viewport.height);
      await page.render({ canvas, canvasContext: canvas.getContext("2d")!, viewport }).promise;
      return canvas.toDataURL("image/png");
    } finally { void task.destroy(); }
  });
  line = job.catch(() => undefined);
  return job;
}
/** A picture from the phone as a square JPEG without its hidden details (place, camera). It stays on this device. */
export async function squarePhoto(file: File): Promise<Uint8Array> {
  const image = await createImageBitmap(file, { imageOrientation: "from-image" }), side = Math.min(image.width, image.height), canvas = document.createElement("canvas");
  canvas.width = canvas.height = Math.min(600, side);
  canvas.getContext("2d")!.drawImage(image, (image.width - side) / 2, Math.max(0, (image.height - side) * 0.35), side, side, 0, 0, canvas.width, canvas.height);
  const blob = await new Promise<Blob | null>((ok) => canvas.toBlob(ok, "image/jpeg", 0.9));
  if (!blob) throw new Error("This photo could not be read.");
  return new Uint8Array(await blob.arrayBuffer());
}
