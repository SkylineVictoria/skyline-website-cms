// INDUCTION-INTERACTIVE (owner 2026-12-22): the student ID photo taken with the camera of the phone or laptop on the induction form (the
// student on their own login, or staff on their device): live picture, take, retake, and "Use this photo" saves it. When no camera can be
// opened, a photo can be picked instead (on a phone that opens its camera app). The camera is released as soon as it is not shown.
// rule-policy: technical induction-interactive 2026-12-22 owner (INDUCTION-INTERACTIVE): photo capture; the database checks type and size again; no configurable value.
import { useCallback, useEffect, useRef, useState } from "react";
import { cameraProblem, photoCrop } from "@/lib/inductionInteractive";

export type PhotoSource = "camera" | "upload";
// rule-policy: technical induction-interactive 2026-12-22 owner (INDUCTION-INTERACTIVE): layout, wording or size only; no configurable value.
const BTN = "inline-flex min-h-10 items-center justify-center gap-2 rounded-lg border px-4 py-2 text-sm font-semibold disabled:cursor-not-allowed disabled:opacity-50";
const PLAIN = `${BTN} border-background-300 bg-background-50 text-foreground-800 hover:border-foreground-400`;
const MAIN = `${BTN} border-primary-600 bg-primary-600 text-background-50 hover:bg-primary-700`;
const FRAME = "relative mx-auto aspect-[3/4] w-full max-w-[280px] overflow-hidden rounded-xl border border-background-300 bg-background-100";

function toJpeg(source: HTMLVideoElement | HTMLImageElement, width: number, height: number): Promise<File> {
  const c = photoCrop(width, height), canvas = document.createElement("canvas");
  canvas.width = c.outW; canvas.height = c.outH;
  const context = canvas.getContext("2d");
  if (!context || !c.outW) return Promise.reject(new Error("The photo could not be taken. Try again."));
  context.drawImage(source, c.x, c.y, c.w, c.h, 0, 0, c.outW, c.outH);
  return new Promise((resolve, reject) => canvas.toBlob((blob) => (blob ? resolve(new File([blob], "student-id-photo.jpg", { type: "image/jpeg" })) : reject(new Error("The photo could not be taken. Try again."))), "image/jpeg", 0.9));
}

export default function PhotoCapture({ saved, disabled, onSave, onPending, allowFile }: {
  /** The photo already on the student's profile (an image address), if any. */
  saved: string | null; disabled?: boolean;
  /** DIGITAL-ID-FIX: offer "Choose a photo" from the start (a desk computer may have no camera). */
  allowFile?: boolean;
  onSave: (file: File, source: PhotoSource) => Promise<void>;
  /** A photo was taken and is not saved yet. */
  onPending?: (pending: boolean) => void;
}) {
  const [mode, setMode] = useState<"idle" | "starting" | "live" | "preview">("idle");
  const [facing, setFacing] = useState<"user" | "environment">("user");
  const [cameras, setCameras] = useState(1);
  const [taken, setTaken] = useState<{ file: File; url: string; source: PhotoSource } | null>(null);
  const [error, setError] = useState("");
  const [noCamera, setNoCamera] = useState(false);
  const [saving, setSaving] = useState(false);
  const [ready, setReady] = useState(false);
  const video = useRef<HTMLVideoElement>(null);
  const stream = useRef<MediaStream | null>(null);
  const request = useRef(0);

  const stop = useCallback(() => { request.current++; stream.current?.getTracks().forEach((t) => t.stop()); stream.current = null; setReady(false); }, []);
  useEffect(() => stop, [stop]);
  useEffect(() => () => { if (taken) URL.revokeObjectURL(taken.url); }, [taken]);
  const pending = mode === "preview";
  useEffect(() => { onPending?.(pending); }, [pending, onPending]);
  // the picture starts once the <video> is on the page
  useEffect(() => {
    if (mode !== "live" || !video.current || !stream.current) return;
    video.current.srcObject = stream.current;
    void video.current.play().catch(() => undefined);
  }, [mode]);

  const open = async (side: "user" | "environment" = facing) => {
    stop(); setError(""); setNoCamera(false); setTaken(null); setMode("starting"); setFacing(side);
    const mine = request.current;
    try {
      if (!navigator.mediaDevices?.getUserMedia) throw Object.assign(new Error(), { name: "NotSupported" });
      const got = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: side, width: { ideal: 1920 }, height: { ideal: 1440 } } });
      if (mine !== request.current) { got.getTracks().forEach((t) => t.stop()); return; } // closed while the browser was asking
      stream.current = got;
      setMode("live");
      const list = await navigator.mediaDevices.enumerateDevices().catch(() => []);
      setCameras(list.filter((d) => d.kind === "videoinput").length);
    } catch (e) {
      if (mine !== request.current) return;
      setMode("idle"); setNoCamera(true); setError(cameraProblem(String((e as { name?: string })?.name ?? "")));
    }
  };
  const show = (file: File, source: PhotoSource) => { stop(); setError(""); setTaken({ file, url: URL.createObjectURL(file), source }); setMode("preview"); };
  const take = async () => {
    const v = video.current;
    if (!v?.videoWidth) return;
    try { show(await toJpeg(v, v.videoWidth, v.videoHeight), "camera"); }
    catch (e) { setError(e instanceof Error ? e.message : String(e)); }
  };
  const pick = async (file: File | undefined) => {
    if (!file) return;
    const url = URL.createObjectURL(file);
    try {
      const image = new Image();
      image.src = url;
      await image.decode();
      show(await toJpeg(image, image.naturalWidth, image.naturalHeight), "upload");
    } catch { setError("That file is not a photo we can open. Use a JPG or PNG."); }
    finally { URL.revokeObjectURL(url); }
  };
  const save = async () => {
    if (!taken) return;
    setSaving(true); setError("");
    try { await onSave(taken.file, taken.source); setTaken(null); setMode("idle"); setNoCamera(false); }
    catch (e) { setError(e instanceof Error ? e.message : String(e)); }
    finally { setSaving(false); }
  };

  return <div className="space-y-3" data-testid="induction-photo-capture">
    {error ? <p role="alert" className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-800" data-testid="induction-photo-error">{error}</p> : null}
    <div className={FRAME}>
      {mode === "live" ? <>
        <video ref={video} playsInline muted autoPlay onLoadedMetadata={() => setReady(true)} aria-label="Live camera"
          className={`h-full w-full object-cover ${facing === "user" ? "-scale-x-100" : ""}`} data-testid="induction-photo-live" />
        <span aria-hidden="true" className="pointer-events-none absolute inset-x-[18%] bottom-[22%] top-[12%] rounded-[50%] border-2 border-dashed border-white/80" />
      </> : mode === "preview" && taken ? <img src={taken.url} alt="The photo you just took" className="h-full w-full object-cover" data-testid="induction-photo-preview" />
        // rule-policy: technical induction-interactive 2026-12-22 owner (INDUCTION-INTERACTIVE): layout, wording or size only; no configurable value.
        : mode === "starting" ? <p role="status" className="flex h-full flex-col items-center justify-center gap-2 px-4 text-center text-xs text-foreground-600"><i className="ri-loader-4-line animate-spin text-2xl" aria-hidden="true" />Opening the camera. Choose Allow if your browser asks.</p>
          : saved ? <img src={saved} alt="Your saved student ID photo" className="h-full w-full object-cover" data-testid="induction-photo-saved" />
            : <p className="flex h-full flex-col items-center justify-center gap-2 px-4 text-center text-xs text-foreground-500"><i className="ri-user-3-line text-5xl" aria-hidden="true" />No photo yet</p>}
    </div>
    {/* // rule-policy: technical induction-interactive 2026-12-22 owner (INDUCTION-INTERACTIVE): layout, wording or size only; no configurable value. */}
    {mode === "idle" && saved ? <p role="status" className="text-center text-sm font-semibold text-green-800"><i className="ri-checkbox-circle-fill mr-1" aria-hidden="true" />Saved to the student profile</p> : null}
    {mode === "preview" ? <p className="text-center text-sm text-foreground-700">Is the face clear, centred and not covered?</p> : null}
    <div className="flex flex-wrap justify-center gap-2">
      {mode === "live" ? <>
        <button type="button" className={MAIN} disabled={!ready} onClick={() => void take()} data-testid="induction-photo-take"><i className="ri-camera-fill" aria-hidden="true" />Take photo</button>
        {cameras > 1 ? <button type="button" className={PLAIN} onClick={() => void open(facing === "user" ? "environment" : "user")}><i className="ri-camera-switch-line" aria-hidden="true" />Switch camera</button> : null}
        <button type="button" className={PLAIN} onClick={() => { stop(); setMode("idle"); }}>Cancel</button>
      </> : mode === "preview" ? <>
        <button type="button" className={MAIN} disabled={saving} onClick={() => void save()} data-testid="induction-photo-use">
          <i className={saving ? "ri-loader-4-line animate-spin" : "ri-check-line"} aria-hidden="true" />{saving ? "Saving…" : "Use this photo"}</button>
        <button type="button" className={PLAIN} disabled={saving} onClick={() => { if (taken?.source === "camera") void open(); else { setTaken(null); setMode("idle"); } }} data-testid="induction-photo-retake"><i className="ri-restart-line" aria-hidden="true" />Retake</button>
      </> : mode === "idle" ? <button type="button" className={saved ? PLAIN : MAIN} disabled={disabled} onClick={() => void open()} data-testid="induction-photo-open">
        <i className="ri-camera-line" aria-hidden="true" />{noCamera ? "Try again" : saved ? "Take a new photo" : "Open camera"}</button> : null}
      {/* // rule-policy: technical induction-interactive 2026-12-22 owner (INDUCTION-INTERACTIVE): layout, wording or size only; no configurable value. */}
      {mode === "idle" && (noCamera || allowFile) ? <label className={`${PLAIN} ${disabled ? "cursor-not-allowed opacity-50" : "cursor-pointer"}`}>
        <i className="ri-image-add-line" aria-hidden="true" />{allowFile && !noCamera ? "Choose a photo file" : "Choose a photo instead"}
        <input type="file" accept="image/jpeg,image/png" capture="user" disabled={disabled} className="sr-only" data-testid="induction-photo-file"
          onChange={(e) => { const file = e.target.files?.[0]; e.target.value = ""; void pick(file); }} />
      </label> : null}
    </div>
  </div>;
}
