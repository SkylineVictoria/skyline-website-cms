import { useCallback, useEffect, useRef, useState } from "react";
import Drawer from "@/components/ui/Drawer";
import LoadingState from "@/components/ui/LoadingState";
import PdfPages from "@/components/signing/PdfPages";
import { saveFile } from "@/lib/certificateIssue";
import { COLOURS, DESIGNS, designOf, type ColourId, type DesignId } from "@/lib/careerDesigns";
import { DOCX_TYPE, careerDocx, careerPdf, squarePhoto } from "@/lib/careerFiles";
import { blockerOf, careerPatch, contactLines, designIdOf, type CareerMine } from "@/lib/careerProfile";

/** CAREER-GUIDED step 3, design page "Preview": the resume or a cover letter, the next design, a colour, Word and PDF. */
// rule-policy: technical career-guided 2026-12-23 owner (CAREER-GUIDED): preview, colours, photo and downloads, their wording and display; no configurable value.
export default function PreviewDrawer({ mine, letterId, readOnly, onClose, onAll, onDoc, onNewLetter }: {
  mine: CareerMine; letterId?: string; readOnly: boolean; onClose: () => void; onAll: () => void; onDoc: (letter?: string) => void; onNewLetter: () => void;
}) {
  // rule-policy: technical career-guided 2026-12-23 owner (CAREER-GUIDED): truth check, permission and privacy steps and display; no configurable value.
  const letters = mine.profile.letters ?? [], letter = letters.find((l) => l.id === letterId), doc = letter ? "letter" : "resume", own = !!letter?.design;
  const [design, setDesign] = useState<DesignId>(() => designOf(letter?.design ?? designIdOf(mine)).id);
  const [colour, setColour] = useState<ColourId | undefined>(mine.profile.colour);
  const [photo, setPhoto] = useState<Uint8Array>();
  const [file, setFile] = useState<Uint8Array | null>(null);
  const [error, setError] = useState("");
  const d = designOf(design), at = DESIGNS.indexOf(d), blocker = blockerOf(mine, doc), { profile, skyline } = mine;
  const letterDesign = letter?.design;
  useEffect(() => { if (letterDesign) setDesign(designOf(letterDesign).id); }, [letterDesign]);

  useEffect(() => {
    let on = true;
    setFile(null);
    if (blocker) return;
    careerPdf(profile, skyline, { design, colour, letter, photo }).then((b) => { if (on) { setFile(b); setError(""); } }).catch(() => { if (on) setError("The document could not be made. Please try again."); });
    return () => { on = false; };
  }, [profile, skyline, design, colour, letter, photo, blocker]);

  // the choice is kept shortly after the last tap, and at once when the drawer closes
  const waiting = useRef<{ design: DesignId; colour?: ColourId } | null>(null), timer = useRef<number | undefined>(undefined), id = letter?.id;
  const keep = useCallback(async () => {
    window.clearTimeout(timer.current);
    const look = waiting.current; waiting.current = null;
    if (!look || readOnly) return;
    try { await careerPatch((p) => { const next = { ...p }; if (look.colour) next.colour = look.colour; else delete next.colour; if (own) next.letters = (p.letters ?? []).map((l) => (l.id === id ? { ...l, design: look.design } : l)); else next.design = look.design; return next; }); }
    catch (e) { setError(e instanceof Error ? e.message : "Your choice could not be saved."); }
  }, [readOnly, own, id]);
  const change = (next: { design?: DesignId; colour?: ColourId | null }) => {
    const look = { design: next.design ?? design, colour: next.colour === null ? undefined : next.colour ?? colour };
    setDesign(look.design); setColour(look.colour); waiting.current = look;
    window.clearTimeout(timer.current); timer.current = window.setTimeout(() => void keep(), 900);
  };
  useEffect(() => () => { void keep(); }, [keep]);
  const step = (n: number) => change({ design: DESIGNS[(at + n + DESIGNS.length) % DESIGNS.length].id });

  const name = `${contactLines(profile, skyline).name.replace(/[^\p{L}\p{N} _.-]/gu, "").trim() || "My"} ${doc === "letter" ? "cover letter" : "resume"}`;
  const pdf = () => file && saveFile(new Blob([file as Uint8Array<ArrayBuffer>], { type: "application/pdf" }), `${name}.pdf`);
  const word = () => { try { saveFile(new Blob([careerDocx(profile, skyline, { design, colour, letter }) as Uint8Array<ArrayBuffer>], { type: DOCX_TYPE }), `${name}.docx`); } catch { setError("The Word file could not be made. Please try again."); } };
  const pick = async (f: File | undefined) => { if (!f) return; try { setPhoto(await squarePhoto(f)); setError(""); } catch { setError("This photo could not be read. Please choose a JPG or PNG."); } };
  const arrow = "flex h-12 w-12 items-center justify-center rounded-xl border border-background-400 bg-white text-2xl";
  return (
    <Drawer title={doc === "letter" ? "Cover letter" : "Resume"} onClose={onClose} width="narrow" testId="career-preview">
      <div className="space-y-3 pt-4 text-foreground-900">
        <div className="grid grid-cols-2 gap-1 rounded-xl bg-background-200 p-1">{(["resume", "letter"] as const).map((x) => (
          <button key={x} type="button" aria-pressed={doc === x} data-testid={`career-doc-${x}`} onClick={() => (x === doc ? undefined : x === "resume" ? onDoc() : letters.length ? onDoc(letters[0].id) : onNewLetter())}
            className={`min-h-[44px] rounded-lg text-[15px] font-semibold ${doc === x ? "bg-white shadow-sm" : ""}`}>{x === "resume" ? "Resume" : "Cover letter"}</button>))}</div>
        {blocker ? <p className="rounded-xl bg-amber-50 p-3 text-sm text-amber-900">{blocker}</p> : null}
        {/* // rule-policy: technical career-guided 2026-12-23 owner (CAREER-GUIDED): truth check, permission and privacy steps and display; no configurable value. */}
        <div className="mx-auto min-h-[420px] max-w-[420px] overflow-hidden rounded-md shadow" data-testid="career-page">{file ? <PdfPages source={file} maxWidth={420} /> : blocker || error ? null : <LoadingState variant="panel" label="Making your page" />}</div>
        {error ? <p role="alert" className="text-sm text-red-700">{error}</p> : null}
        <div className="flex items-center justify-between gap-2">
          <button type="button" aria-label="Previous design" className={arrow} onClick={() => step(-1)}><i className="ri-arrow-left-s-line" aria-hidden="true" /></button>
          <div className="text-center"><p className="text-lg font-bold" data-testid="career-preview-name">{d.label}</p><button type="button" className="min-h-[32px] px-2 text-sm font-semibold text-primary-800" onClick={() => void keep().then(onAll)}>{at + 1} of {DESIGNS.length}, see all</button></div>
          <button type="button" aria-label="Next design" data-testid="career-next-design" className={arrow} onClick={() => step(1)}><i className="ri-arrow-right-s-line" aria-hidden="true" /></button>
        </div>
        {d.keepsLook ? null : <div className="flex items-center justify-between"><span className="text-sm font-semibold">Colour</span><div className="flex">{[{ id: undefined, label: "This design", hex: d.accent }, ...COLOURS].map((c) => (
          <button key={c.label} type="button" aria-label={c.label} aria-pressed={colour === c.id} data-testid={`career-colour-${c.id ?? "own"}`} onClick={() => change({ colour: c.id ?? null })} className="flex h-11 w-[46px] items-center justify-center">
            <span className={`block h-7 w-7 rounded-full ${colour === c.id ? "ring-2 ring-foreground-900 ring-offset-2" : ""}`} style={{ background: c.hex }} /></button>))}</div></div>}
        {d.spec.side?.photo ? <div className="rounded-xl bg-white p-3 text-sm shadow-sm" data-testid="career-photo"><div className="flex items-center justify-between gap-3"><span><strong>Photo (optional).</strong> It stays on this device and is not saved. In the PDF only.</span>
          {photo ? <button type="button" className="min-h-[44px] shrink-0 font-semibold text-primary-800" onClick={() => setPhoto(undefined)}>Remove</button>
            : <label className="flex min-h-[44px] shrink-0 cursor-pointer items-center font-semibold text-primary-800">Add photo<input type="file" accept="image/*" className="sr-only" data-testid="career-photo-input" onChange={(e) => { void pick(e.target.files?.[0]); e.target.value = ""; }} /></label>}</div></div> : null}
        <div className="sticky -bottom-4 z-10 grid grid-cols-2 gap-3 bg-background-50 pb-4 pt-2">
          <button type="button" disabled={!!blocker} onClick={word} data-testid="career-word" className="min-h-[52px] rounded-xl border border-background-400 bg-white font-semibold disabled:opacity-40">Word</button>
          <button type="button" disabled={!file} onClick={pdf} data-testid="career-pdf" className="min-h-[52px] rounded-xl bg-primary-600 font-semibold text-white disabled:opacity-40">Download PDF</button>
        </div>
      </div>
    </Drawer>
  );
}
