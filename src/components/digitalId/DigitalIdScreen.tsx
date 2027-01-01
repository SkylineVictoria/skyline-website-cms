import { brandText } from "@/lib/brandText";
import { ownColour } from "@/lib/ownColour";
import { useCallback, useEffect, useRef, useState } from "react";
import Drawer from "@/components/ui/Drawer";
import LoadingState from "@/components/ui/LoadingState";
import PdfDrawer from "@/components/certificates/PdfDrawer";
import PhotoCapture from "@/components/shared/induction/PhotoCapture";
import { useDataChanged } from "@/lib/liveData";
import {
  buildIdCardsPdf, checkAddress, once, idDate, idMine, idPhotoUrl, idQr, idReportLost, idStaffPhotoSave, melbourneClock, preparePrint, qrSvg, useInstitution,
  type IdKind, type IdState,
} from "@/lib/digitalId";

/** The ID card as drawn on the phone (design "Staff ID" / "Student ID"). `qr` is the live screen QR, or null while it loads. */
export function IdCardView({ state, photo, qr, logo, clock, preview }: { state: IdState; photo: string | null; qr: string | null; logo: string; clock: string; preview?: boolean }) {
  const staff = state.kind === "staff";
  return (
    <div className="overflow-hidden rounded-[20px] bg-white shadow-[0_8px_24px_rgba(35,40,45,.12)]" data-testid="id-card">
      <div className={`flex items-center justify-between px-5 py-3.5 ${staff ? "" : "bg-[#3A3D41] text-white"}`} style={staff ? { backgroundColor: ownColour().bg, color: ownColour().ink } : undefined}>
        <span className="text-xl font-bold tracking-[.04em]">{staff ? (state.label === "Trainer" ? "TRAINER" : "STAFF") : "STUDENT"}</span>
        <span className="text-sm font-semibold tabular-nums" aria-label={brandText("Melbourne time")} data-testid="id-clock">{clock}</span>
      </div>
      <div className="flex flex-col gap-4 p-5">
        {logo ? <img src={logo} alt={brandText("SLIT")} className="h-[50px] w-[200px] object-contain object-left" /> : null}
        <div className="flex items-center gap-4">
          {photo
            ? <img src={photo} alt={`Photo of ${state.name}`} className="h-36 w-[108px] shrink-0 rounded-xl object-cover" />
            : <div className="flex h-36 w-[108px] shrink-0 items-center justify-center rounded-xl bg-[#E3E6E9] text-center text-[13px] text-[#4C4D4F]">No photo</div>}
          <div className="flex min-w-0 flex-col gap-1">
            <h2 className="m-0 break-words text-2xl font-bold leading-tight text-[#23282D]">{state.name}</h2>
            <span className="text-[15px] leading-snug text-[#23282D]">{state.line}</span>
            <span className="mt-2 text-sm text-[#55595E]">{staff ? "Staff no." : "Student ID"} {state.number ?? "—"}</span>
            <span className="text-sm text-[#55595E]">Valid to {idDate(state.validTo)}</span>
          </div>
        </div>
        <div className="flex flex-col items-center gap-2 border-t border-[#DFE2E5] pt-4">
          {preview && state.valid
            ? <div className="flex h-[120px] w-full items-center justify-center rounded-xl bg-[#F1F2F4] px-4 text-center text-sm text-[#55595E]">The live QR shows only on the holder's phone.</div>
            : state.valid
            ? qr ? <div className="h-[200px] w-[200px]" role="img" aria-label="QR code to check this ID" data-testid="id-qr" data-code={qr}
                dangerouslySetInnerHTML={{ __html: qrSvg(checkAddress(qr)) }} />
              : <div className="flex h-[200px] w-[200px] items-center justify-center text-sm text-[#55595E]">Making the code…</div>
            : <div className="flex h-[120px] w-full items-center justify-center rounded-xl bg-[#F1F2F4] text-center text-base font-semibold text-[#3A3D41]">Not valid</div>}
          <span className="max-w-[230px] text-center text-sm leading-snug text-[#55595E]">
            {state.valid ? "Scan to check. The code changes every 30 seconds." : "This ID cannot be used now."}
          </span>
        </div>
      </div>
    </div>
  );
}

function useClock() {
  const [clock, setClock] = useState(() => melbourneClock());
  useEffect(() => { const t = setInterval(() => setClock(melbourneClock()), 1000); return () => clearInterval(t); }, []);
  return clock;
}

/** The screen QR: asked again from the server when it changes (every 30 seconds) and when the page comes back into view. */
function useScreenQr(kind: IdKind, on: boolean) {
  const [code, setCode] = useState<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => {
    if (!on) { setCode(null); return; }
    let live = true;
    const next = async () => {
      clearTimeout(timer.current);
      try {
        const q = await idQr(kind);
        if (!live) return;
        setCode(q.code);
        timer.current = setTimeout(() => void next(), Math.max(1, q.refreshIn) * 1000 + 300);
      } catch { if (live) { setCode(null); timer.current = setTimeout(() => void next(), 10_000); } }
    };
    void next();
    const seen = () => { if (document.visibilityState === "visible") void next(); };
    document.addEventListener("visibilitychange", seen);
    return () => { live = false; clearTimeout(timer.current); document.removeEventListener("visibilitychange", seen); };
  }, [kind, on]);
  return code;
}

/** My ID, for the student portal (kind "student") and the staff portal (kind "staff"). */
export default function DigitalIdScreen({ kind }: { kind: IdKind }) {
  const inst = useInstitution();
  const clock = useClock();
  const [state, setState] = useState<IdState | null>(null);
  const [none, setNone] = useState(false);
  const [error, setError] = useState("");
  const [photo, setPhoto] = useState<string | null>(null);
  const [drawer, setDrawer] = useState<"" | "print" | "pdf" | "lost" | "photo">("");
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  const [printLoad, setPrintLoad] = useState<(() => Promise<Blob>) | null>(null);
  const load = useCallback(async () => {
    try {
      const s = await idMine(kind);
      if (!("name" in s)) { setNone(true); return; }
      setState(s); setError("");
      setPhoto(await idPhotoUrl(s.photoSource));
    } catch (e) { setError(e instanceof Error ? e.message : "Your ID could not be loaded."); }
  }, [kind]);
  useEffect(() => { void load(); }, [load]);
  useDataChanged(load);
  const qr = useScreenQr(kind, !!state?.valid);

  if (none) return <Shell title={kind === "staff" ? "My ID" : "Student ID"}><p className="rounded-xl bg-white p-5 text-[15px] text-[#3A3D41]">There is no {kind === "staff" ? "staff" : "student"} ID for this account.</p></Shell>;
  if (error) return <Shell title="My ID"><p role="alert" className="rounded-xl bg-white p-5 text-[15px] text-red-700">{error} <button type="button" className="font-semibold underline" onClick={() => void load()}>Try again</button></p></Shell>;
  if (!state) return <Shell title="My ID"><LoadingState variant="panel" label="Opening your ID" /></Shell>;

  const reportLost = async () => {
    if (!state.id) return;
    setBusy(true);
    try { await idReportLost(state.id); setNote("Your printed ID no longer works. You can print a new one."); setDrawer(""); await load(); }
    catch (e) { setNote(e instanceof Error ? e.message : "It could not be reported."); }
    finally { setBusy(false); }
  };
  const savePhoto = async (file: File) => {
    await idStaffPhotoSave(state.holder, file);
    setDrawer(""); setNote("Your photo is saved.");
    await load();
  };

  return (
    <Shell title={kind === "staff" ? "My ID" : "Student ID"}>
      {!state.valid ? (
        <div className="rounded-xl border border-amber-300 bg-amber-50 p-4 text-[15px] leading-relaxed text-[#3A3D41]" data-testid="id-missing">
          <p className="m-0 font-semibold">Your ID is not valid yet</p>
          <ul className="m-0 mt-2 list-disc space-y-1 pl-5">
            {state.stopped ? <li>{state.stopped}</li> : null}
            {state.missing.map((m) => <li key={m.key}>{m.text}</li>)}
          </ul>
          {kind === "staff" && !state.photo && !state.off
            ? <button type="button" onClick={() => setDrawer("photo")} className="mt-3 min-h-[44px] rounded-xl bg-[#B84A0C] px-4 text-[15px] font-semibold text-white">Take photo</button> : null}
        </div>
      ) : null}
      <IdCardView state={state} photo={photo} qr={qr} logo={inst?.logo ?? ""} clock={clock} />
      {/* // rule-policy: technical digital-id 2026-12-23 owner (DIGITAL-ID): photo ID screens, codes and display; no configurable value. */}
      {note ? <p role="status" className="rounded-xl bg-white p-3 text-sm text-[#3A3D41]">{note}</p> : null}
      {state.valid
        ? <button type="button" onClick={() => setDrawer("print")} className="min-h-[48px] rounded-xl border border-[#9BA1A7] bg-white text-base font-semibold text-[#23282D]">Get a printed ID</button>
        : null}
      {state.printed
        ? <button type="button" onClick={() => setDrawer("lost")} className="min-h-[44px] text-[15px] font-semibold text-[#A8440A] underline">Lost your printed ID?</button> : null}
      {kind === "staff" && state.photo
        ? <button type="button" onClick={() => setDrawer("photo")} className="min-h-[44px] text-[15px] font-semibold text-[#A8440A] underline">Change my photo</button> : null}

      {drawer === "print" ? (
        <Drawer title="Get a printed ID" onClose={() => setDrawer("")} width="narrow" testId="id-print-drawer">
          <div className="space-y-4 py-4 text-[15px] leading-relaxed text-[#3A3D41]">
            <p>Your printed ID is a card-size PDF (85.6 x 54 mm) with its own QR code. Print it on card at 100% size.</p>
            <p className="font-semibold">{state.printed ? "Printing again cancels your earlier printed ID: it will check as Not valid." : "If you lose it, report it here and it stops working."}</p>
            <button type="button" onClick={() => { const id = state.id!; setPrintLoad(() => once(async () => buildIdCardsPdf([await preparePrint(id)], inst))); setDrawer("pdf"); }} className="min-h-[48px] w-full rounded-xl bg-[#B84A0C] font-semibold text-white">Make my printed ID</button>
          </div>
        </Drawer>
      ) : null}
      {drawer === "pdf" && printLoad ? (
        <PdfDrawer title="Printed ID" fileName={`ID-${(state.number ?? "card").replace(/[^A-Za-z0-9]/g, "")}.pdf`} testId="id-pdf-drawer"
          onClose={() => { setDrawer(""); void load(); }}
          load={printLoad} />
      ) : null}
      {drawer === "lost" ? (
        <Drawer title="Lost your printed ID?" onClose={() => setDrawer("")} width="narrow" testId="id-lost-drawer">
          <div className="space-y-4 py-4 text-[15px] leading-relaxed text-[#3A3D41]">
            <p>Your printed ID will stop working at once. The ID on your phone keeps working.</p>
            <button type="button" disabled={busy} onClick={() => void reportLost()} className="min-h-[48px] w-full rounded-xl bg-[#23282D] font-semibold text-white disabled:opacity-60">Report it lost</button>
          </div>
        </Drawer>
      ) : null}
      {drawer === "photo" ? (
        <Drawer title="Your ID photo" onClose={() => setDrawer("")} width="narrow" testId="id-photo-drawer">
          <div className="space-y-3 py-4 text-[15px] text-[#3A3D41]">
            <p>Face the camera, plain background, no hat or sunglasses. JPEG or PNG, up to 10 MB.</p>
            <PhotoCapture saved={photo} onSave={(file) => savePhoto(file)} />
          </div>
        </Drawer>
      ) : null}
    </Shell>
  );
}

function Shell({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="mx-auto flex w-full max-w-[420px] flex-col gap-4 rounded-2xl bg-[#F1F2F4] px-4 pb-5 pt-6 text-[#23282D] sm:px-5">
      <h1 className="m-0 text-[26px] font-bold">{title}</h1>
      {children}
    </div>
  );
}
