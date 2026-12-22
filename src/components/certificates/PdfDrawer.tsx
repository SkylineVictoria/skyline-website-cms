import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import Drawer from "@/components/ui/Drawer";
import LoadingState from "@/components/ui/LoadingState";
import PdfPages from "@/components/signing/PdfPages";
import { saveFile } from "@/lib/certificateIssue";

/** CERT-CALM (owner 2026-12-22: "no jumps on screens, no clutter"): a certificate's PDF. The drawer opens at once and the PDF loads inside it, so
 * the list behind never moves. `more`: further buttons next to Download. */
export default function PdfDrawer({ title, fileName, load, onClose, more, testId }: {
  title: string; fileName: string; load: () => Promise<Blob>; onClose: () => void; more?: ReactNode; testId: string;
}) {
  const [file, setFile] = useState<{ blob: Blob; url: string } | null>(null);
  const [error, setError] = useState("");
  const read = useRef(load); read.current = load;
  const open = useRef(true);
  const start = useCallback(async () => {
    setError("");
    try { const blob = await read.current(); if (open.current) setFile({ blob, url: URL.createObjectURL(blob) }); }
    catch (e) { if (open.current) setError(e instanceof Error ? e.message : "The document could not be opened. Please try again."); }
  }, []);
  useEffect(() => { open.current = true; void start(); return () => { open.current = false; }; }, [start]);
  useEffect(() => () => { if (file) URL.revokeObjectURL(file.url); }, [file]);
  return <Drawer title={title} onClose={onClose} width="full" testId={testId}>
    <div className="flex flex-wrap items-center gap-2 py-4">
      <button type="button" disabled={!file} onClick={() => file && saveFile(file.blob, fileName)} className="rounded-md bg-primary-600 px-4 py-2 text-sm font-semibold text-white hover:bg-primary-700 disabled:opacity-50">Download</button>
      {more}
    </div>
    <div className="min-h-[70vh] space-y-3 rounded-lg border border-background-200 bg-background-100 p-2">
      {/* // rule-policy: technical cert-calm 2026-12-22 owner (CERT-CALM): display of a loaded, failed or loading document; no configurable value. */}
      {file ? <PdfPages source={file.url} maxWidth={900} />
        : error ? <div role="alert" className="p-4 text-sm text-red-700"><p>{error}</p><button type="button" className="mt-2 font-semibold underline" onClick={() => void start()}>Try again</button></div>
        : <LoadingState variant="panel" label="Opening the document" />}
    </div>
  </Drawer>;
}
