import { rtoZone } from "@/lib/brandText";
import { useCallback, useEffect, useRef, useState } from "react";
import { useParams } from "react-router-dom";
import LoadingState from "@/components/ui/LoadingState";
import PdfPages from "@/components/signing/PdfPages";
import { supabase } from "@/pages/admin/lib/supabase";
import { documentPdfBlob, fileNameOf, saveFile } from "@/lib/certificateIssue";

export type Completion = { id: string; enrolmentId: string; studentId: string; kind: "certificate" | "statement"; certificateNo: string; studentName: string;
  courseCode: string; courseName: string; units: { code: string; name: string; outcome: string | null; date: string | null }[]; issuedAt: string;
  issuedByName: string; revokedAt: string | null; revokeReason: string | null; isTest?: boolean };

const longDate = (d: string) => new Date(d).toLocaleDateString("en-AU", { day: "numeric", month: "long", year: "numeric", timeZone: rtoZone() }); // MELBOURNE-DATES

/** CERT-ONE-SCREEN (owner 2026-12-23): /certificate/:id opens the official PDF only, for staff or the student it belongs to. A revoked
 * document shows "Revoked" with its date and no PDF. The old printable HTML certificate is gone. */
export default function CertificatePage() {
  const { id = "" } = useParams();
  const [c, setC] = useState<Completion | null | undefined>(undefined);
  const [error, setError] = useState("");
  const [file, setFile] = useState<{ blob: Blob; url: string } | null>(null);
  const urlRef = useRef("");
  const load = useCallback(async () => {
    if (!/^[0-9a-f-]{36}$/i.test(id)) { setC(null); return; } // a mistyped address: "could not be found"
    if (!(await supabase.auth.getSession()).data.session) { setError("Sign in to open this document. To check that a certificate is genuine, use the code printed on it."); setC(null); return; }
    const { data, error: e } = await supabase.rpc("course_completion_get", { p_id: id });
    // rule-policy: technical cert-one-screen 2026-12-23 owner (CERT-ONE-SCREEN): certificate screens, steps and display; no configurable value.
    if (e) { setError(/Not allowed|42501/.test(e.message) ? "You cannot open this document." : e.message); setC(null); return; }
    const doc = (data as Completion | null) ?? null;
    setC(doc);
    // rule-policy: technical cert-one-screen 2026-12-23 owner (CERT-ONE-SCREEN): a revoked document shows no PDF; no configurable value.
    if (!doc || doc.revokedAt) return;
    try {
      const blob = await documentPdfBlob(doc);
      const url = URL.createObjectURL(blob);
      if (urlRef.current) URL.revokeObjectURL(urlRef.current);
      urlRef.current = url; setFile({ blob, url });
    } catch (x) { setError(x instanceof Error ? x.message : "The PDF could not be opened."); }
  }, [id]);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => () => { if (urlRef.current) URL.revokeObjectURL(urlRef.current); }, []);

  if (c === undefined) return <LoadingState variant="spinner" label="Loading the document" className="p-8" />;
  if (!c) return <p role="alert" className="p-8 text-sm text-red-700">{error || "This document could not be found. Please sign in and try again."}</p>;
  const name = c.kind === "certificate" ? "Certificate" : "Statement of Attainment";
  return <div className="mx-auto max-w-[960px] space-y-3 p-3 sm:p-6" data-testid="certificate-page">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h1 className="font-heading text-lg font-bold text-foreground-950">{name} {c.certificateNo}{c.isTest ? <span className="ml-2 rounded bg-red-100 px-1.5 py-0.5 text-xs font-semibold text-red-800">TEST</span> : null}</h1>
      {file ? <button type="button" onClick={() => saveFile(file.blob, fileNameOf(c))} className="rounded-md bg-primary-600 px-4 py-2 text-sm font-semibold text-white hover:bg-primary-700">Download</button> : null}
    </div>
    {/* // rule-policy: technical cert-one-screen 2026-12-23 owner (CERT-ONE-SCREEN): certificate screens, steps and display; no configurable value. */}
    {c.revokedAt ? <p role="status" data-testid="certificate-revoked" className="rounded-lg border border-red-200 bg-red-50 px-4 py-6 text-center text-sm font-semibold text-red-800">Revoked on {longDate(c.revokedAt)}</p>
      : error ? <p role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>
      // rule-policy: technical cert-one-screen 2026-12-23 owner (CERT-ONE-SCREEN): certificate screens, steps and display; no configurable value.
      : file ? <div className="space-y-3 rounded-lg border border-background-200 bg-background-100 p-2"><PdfPages source={file.url} maxWidth={900} /></div>
      : <LoadingState variant="panel" label="Opening the document" />}
  </div>;
}
