import { useState } from "react";
import { Button } from "@/pages/admin/components/ui";
import { downloadAttemptPdf } from "@/lib/assessment/officialPdf";

const STORED_LABEL: Record<string, string> = { office_use: "office-use copy", acknowledged: "acknowledged copy", final: "sign-off copy" };

/**
 * OFFICIAL-PDF-DOWNLOAD (owner 2026-12-02): "Download official PDF" for a Final attempt, "Download attempt PDF" for a returned (Not Yet
 * Satisfactory) one, as evidence. Staff screens only (attempt drawer, the assessment's Students list, the Qualification record).
 */
export default function AttemptPdfButton({ attemptId, state, fileStem, compact = false }: { attemptId: string; state: string; fileStem: string; compact?: boolean }) {
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<string>("");
  const [error, setError] = useState("");
  if (state !== "final" && state !== "returned") return null;
  const official = state === "final";
  const run = async () => {
    setBusy(true); setError(""); setDone("");
    try {
      const r = await downloadAttemptPdf(attemptId, fileStem);
      setDone(r.sha256 ? `${STORED_LABEL[r.storedKind ?? "final"] ?? "stored copy"} · SHA-256 ${r.sha256.slice(0, 16)}…` : "drawn now from the attempt (not a stored copy)");
    } catch (e) { setError(e instanceof Error ? e.message : "The PDF could not be downloaded."); } finally { setBusy(false); }
  };
  return <span className="inline-flex flex-wrap items-center gap-1.5" data-testid={official ? "download-official-pdf" : "download-attempt-pdf"}>
    <Button size="sm" variant="outline" icon="ri-file-download-line" disabled={busy} onClick={() => void run()}
      title={official ? "The official stored PDF: answers, trainer marks, all signatures and office use (when done), with its SHA-256" : "This attempt on its workbook: answers, trainer marks and signatures (evidence)"}>
      {busy ? "Preparing…" : compact ? (official ? "Official PDF" : "Attempt PDF") : official ? "Download official PDF" : "Download attempt PDF"}</Button>
    {done ? <span className="text-[11px] text-foreground-600" data-testid="pdf-downloaded">{done}</span> : null}
    {error ? <span role="alert" className="text-[11px] text-red-700">{error}</span> : null}
  </span>;
}
