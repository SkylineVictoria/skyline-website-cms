// INDUCTION-SESSIONS (owner 2026-12-09): a student's stored induction form (or OSHC certificate / photo), opened in the record drawer
// over the Inductions page (/admin/inductions/document/<id>, src/router/recordDrawerCore.ts).
import { useEffect, useState } from "react";
import { useParams } from "react-router-dom";
import { inductionDocument } from "@/lib/induction";

export default function InductionDocumentView() {
  const { id = "" } = useParams();
  const [doc, setDoc] = useState<{ title: string; fileName: string | null; url: string; mimeType: string } | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    let url = "";
    let live = true;
    inductionDocument(id).then((d) => {
      if (!live) return;
      const bytes = Uint8Array.from(atob(d.content), (c) => c.charCodeAt(0));
      url = URL.createObjectURL(new Blob([bytes], { type: d.mimeType || "application/pdf" }));
      setDoc({ title: d.title, fileName: d.fileName, url, mimeType: d.mimeType });
    }, (e) => { if (live) setError(e instanceof Error ? e.message : String(e)); });
    return () => { live = false; if (url) URL.revokeObjectURL(url); };
  }, [id]);
  if (error) return <p role="alert" className="m-4 rounded-md bg-red-50 p-3 text-sm text-red-700">{error}</p>;
  if (!doc) return <p className="m-4 text-sm text-foreground-600"><i className="ri-loader-4-line animate-spin" aria-hidden="true" /> Loading the form…</p>;
  return <div className="flex h-full min-h-[70vh] flex-col gap-2 p-4" data-testid="induction-document">
    <div className="flex flex-wrap items-center gap-2">
      <h2 className="flex-1 font-heading text-base font-semibold text-foreground-900">{doc.title}</h2>
      <a className="text-sm font-semibold text-primary-700 underline" href={doc.url} download={doc.fileName ?? "induction.pdf"}>Download</a>
    </div>
    {doc.mimeType.startsWith("image/") ? <img src={doc.url} alt={doc.title} className="max-h-[75vh] self-start rounded border border-background-200" />
      : <iframe title={doc.title} src={doc.url} className="min-h-[75vh] w-full flex-1 rounded border border-background-200" />}
  </div>;
}
