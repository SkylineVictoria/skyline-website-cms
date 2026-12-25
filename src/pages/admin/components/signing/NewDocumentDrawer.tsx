// rule-policy: technical one-new-document 2026-12-24 owner (ONE-NEW-DOCUMENT): every section makes a new document the same way; display only, no configurable value.
// ONE-NEW-DOCUMENT (owner 2026-12-24: "I still see tons of forms r using diff way to get created differently can u fix plz"): one New document
// drawer in every section. Pick what it is (when the section has more than one kind), then upload a PDF (its words, tables, details and
// signer boxes are made into the standard form, opened in the editor to check) or start blank. Keeping the PDF as it is stays a small
// option for a document a flow fills box by box.
import { useState } from "react";
import { Button, Modal } from "@/pages/admin/components/ui";
import type { SigningTemplate } from "@/lib/signingApi";
import { uploadToStandard } from "@/lib/standardToPdf";

export interface NewKind { key: string; label: string; /** DOCUMENT-LIBRARY: who it is for (the library asks this first). */ group?: string; kind: "text" | "email"; category: string; audience?: SigningTemplate["audience"] }
export interface NewStart { kind: "text" | "email" | "pdf"; category: string; audience?: SigningTemplate["audience"]; start?: { body_html: string; header_html: string; footer_html: string; name?: string; title?: string; bracket_variables?: boolean } }

export default function NewDocumentDrawer({ kinds, onClose, onStart }: { kinds: NewKind[]; onClose: () => void; onStart: (s: NewStart) => void }) {
  // DOCUMENT-LIBRARY: in the whole library, first who it is for, then what it is (only the kinds for that person)
  const groups = [...new Set(kinds.map((k) => k.group).filter((g): g is string => Boolean(g)))];
  const [group, setGroup] = useState(groups[0] ?? "");
  const shown = groups.length ? kinds.filter((k) => k.group === group) : kinds;
  const [pick, setPick] = useState(kinds[0]?.key ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const chosen = kinds.find((k) => k.key === pick) ?? kinds[0];
  if (!chosen) return null;
  const email = chosen.kind === "email";
  const upload = async (file: File | undefined) => {
    if (!file) return;
    setBusy(true); setError("");
    try {
      const made = await uploadToStandard(new Uint8Array(await file.arrayBuffer()), chosen.audience ?? "any", file.name.replace(/\.pdf$/i, ""));
      onStart({ kind: "text", category: chosen.category, audience: chosen.audience, start: { ...made, name: made.title.slice(0, 120), bracket_variables: true } });
    } catch (e) { setError(e instanceof Error ? e.message : "The PDF could not be read."); }
    finally { setBusy(false); }
  };
  return <Modal open title="New document" onClose={onClose} footer={<Button variant="outline" onClick={onClose}>Cancel</Button>}>
    <div className="space-y-4" data-testid="new-document-drawer">
      {groups.length > 1 ? <div><p className="mb-1.5 text-sm font-medium text-foreground-800">Who is it for?</p>
        <div className="grid grid-cols-2 gap-2">{groups.map((g) => <button key={g} type="button" onClick={() => { setGroup(g); setPick(kinds.find((k) => k.group === g)?.key ?? ""); }} data-testid="new-document-who"
          className={`rounded-md border px-3 py-2 text-left text-sm ${g === group ? "border-primary-600 bg-primary-50 font-semibold" : "border-background-300 hover:bg-background-50"}`}>{g}</button>)}</div></div> : null}
      {shown.length > 1 ? <label className="block text-sm font-medium text-foreground-800">What is it?
        <select className="mt-1 block w-full rounded-md border border-background-300 px-3 py-2 text-sm" value={pick} onChange={(e) => setPick(e.target.value)} data-testid="new-document-kind">
          {shown.map((k) => <option key={k.key} value={k.key}>{k.label}</option>)}
        </select></label> : <p className="text-sm text-foreground-700">{chosen.label}</p>}
      {error && <p role="alert" className="rounded-md border border-amber-300 bg-amber-50 p-2 text-sm text-amber-900">{error}</p>}
      {!email ? <label className={`block cursor-pointer rounded-lg border-2 border-dashed border-primary-300 bg-primary-50 p-4 ${busy ? "opacity-60" : ""}`}>
        <span className="block font-semibold text-foreground-900"><i className="ri-upload-2-line mr-1" aria-hidden="true" />{busy ? "Reading the PDF…" : "Upload the document (PDF)"}</span>
        <span className="mt-1 block text-sm text-foreground-600">Its words, tables, details and signature boxes are put in the standard form with the letterhead. Details from the record show in blue, boxes the signer fills in show in yellow. You check it in the editor before saving.</span>
        <input type="file" accept="application/pdf,.pdf" className="sr-only" disabled={busy} onChange={(e) => void upload(e.target.files?.[0])} data-testid="new-document-upload" />
      </label> : null}
      <button type="button" className="block w-full rounded-lg border border-background-300 p-4 text-left hover:bg-background-50" disabled={busy}
        onClick={() => onStart({ kind: chosen.kind, category: chosen.category, audience: chosen.audience })} data-testid="new-document-blank">
        <span className="block font-semibold text-foreground-900"><i className="ri-file-add-line mr-1" aria-hidden="true" />Start blank</span>
        <span className="mt-1 block text-sm text-foreground-600">{email ? "Write the email in the editor, adding variables from the list." : "Type the document in the editor with the standard letterhead, adding variables from the list."}</span>
      </button>
      {!email ? <button type="button" className="text-sm text-primary-700 underline" disabled={busy} onClick={() => onStart({ kind: "pdf", category: chosen.category, audience: chosen.audience })} data-testid="new-document-keep-pdf">
        Keep a PDF exactly as it is and place the boxes on it</button> : null}
    </div>
  </Modal>;
}
