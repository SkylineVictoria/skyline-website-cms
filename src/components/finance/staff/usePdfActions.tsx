// PAYMENTS-ROWS (owner 2026-12-21): View (the preview drawer) and Download of a row's PDF, with a failed download's message.
import { useState } from "react";
import { usePdfPreview } from "@/components/ui/usePdfPreview";
import { savePdf, type PdfFile } from "@/components/ui/pdfFile";
import { errorText } from "./format";

/** View and Download of one PDF, with the preview drawer and a failed download's message. */
export function usePdfActions() {
  const preview = usePdfPreview(); const [busy, setBusy] = useState(""); const [error, setError] = useState("");
  const download = async (key: string, load: () => Promise<PdfFile>) => {
    setBusy(key); setError("");
    try { savePdf(await load()); } catch (e) { setError(errorText(e, "The PDF could not be made.")); } finally { setBusy(""); }
  };
  return { view: preview.open, drawer: preview.drawer, download, busy, error };
}
