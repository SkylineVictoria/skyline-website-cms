import { rtoZone } from "@/lib/brandText";
import { useRef, useState } from "react";
import { ConfirmDialog } from "@/components/hr/HrDrawer";
import { fmtDay } from "@/lib/hrTime";
import { Badge } from "@/components/hr/HrUi";
import { Button, Card, Field, TextInput } from "@/pages/admin/components/ui";
import SubjectSigningPanel from "@/pages/admin/components/signing/SubjectSigningPanel";
import { adminRemoveStaffSigned, adminUploadStaffSigned, staffSignedUrl, type StaffOffer, type StaffSigning } from "@/lib/staffApi";

const ACCEPT = ".pdf,.png,.jpg,.jpeg,.doc,.docx";

/**
 * STAFF-SIGN: documents the person must sign before they are activated. Send them through Skyline Sign (the panel below), or
 * upload copies signed on paper. Activation is offered once something is signed and nothing sent for signature is waiting.
 */
export default function StaffSignedDocuments({ profileId, name, signing, onChanged, esigned = [], onView }: {
  profileId: string;
  name: string;
  signing: StaffSigning | null;
  onChanged: () => Promise<unknown>;
  /** STAFF-SIGNED-OFFER-SHOWN (owner 2026-12-22): the offer / contract the person signed online, listed with the paper copies. */
  esigned?: StaffOffer[];
  onView?: (o: StaffOffer) => void;
}) {
  const [title, setTitle] = useState("Employment contract");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const file = useRef<HTMLInputElement>(null);
  const ready = signing !== null && signing.problem === null;

  const upload = async (f: File | undefined) => {
    if (!f) return;
    setBusy(true); setError("");
    try { await adminUploadStaffSigned(profileId, title.trim(), f); await onChanged(); }
    catch (e) { setError(e instanceof Error ? e.message : "The file could not be uploaded."); }
    finally { setBusy(false); if (file.current) file.current.value = ""; }
  };
  const [removing, setRemoving] = useState<{ id: string; label: string } | null>(null);
  const remove = async (id: string) => {
    setRemoving(null);
    setBusy(true); setError("");
    try { await adminRemoveStaffSigned(id); await onChanged(); }
    catch (e) { setError(e instanceof Error ? e.message : "The document could not be removed."); }
    finally { setBusy(false); }
  };
  const open = async (path: string) => {
    try { window.open(await staffSignedUrl(path), "_blank", "noopener"); } catch (e) { setError(e instanceof Error ? e.message : "The document could not be opened."); }
  };

  return (
    <div className="mt-4 space-y-4" data-testid="staff-signed-documents">
      <ConfirmDialog open={!!removing} title="Remove this document?" message={removing?.label ?? ""} confirmLabel="Remove" onCancel={() => setRemoving(null)} onConfirm={() => { if (removing) void remove(removing.id); }} />
      <Card className="p-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="font-heading text-base font-semibold text-foreground-950">Signed documents</h2>
            <p className="text-sm text-foreground-600">Before activation: send documents for e-signature below, or upload copies signed on paper.</p>
          </div>
          {signing ? <Badge tone={ready ? "success" : "warn"}>{ready ? "Ready to activate" : "Not ready"}</Badge> : null}
        </div>
        {signing?.problem ? <p className="mt-2 text-sm text-foreground-950" data-testid="staff-signing-problem">{signing.problem}</p> : null}
        {error ? <p role="alert" className="mt-2 text-sm text-foreground-950">{error}</p> : null}
        <div className="mt-3 flex flex-wrap items-end gap-2">
          <Field label="Document"><TextInput value={title} onChange={(e) => setTitle(e.target.value)} maxLength={200} placeholder="Employment contract" /></Field>
          <Button variant="outline" icon="ri-upload-2-line" disabled={busy || !title.trim()} onClick={() => file.current?.click()}>{busy ? "Uploading…" : "Upload signed copy"}</Button>
          <input ref={file} type="file" accept={ACCEPT} className="hidden" aria-label="Signed document file" onChange={(e) => void upload(e.target.files?.[0])} />
        </div>
        {esigned.length ? (
          <p className="mt-3 text-sm text-foreground-700" data-testid="staff-esigned-offers">
            <i className="ri-quill-pen-line mr-1 text-foreground-950" aria-hidden="true" />
            {esigned.map((o) => `${o.filename.replace(/\.pdf$/i, "")}: signed online on ${new Date(o.signedAt!).toLocaleDateString("en-AU", { day: "numeric", month: "short", year: "numeric", timeZone: rtoZone() })}`).join("; ")}
            {onView && esigned[0] ? <button type="button" className="ml-2 font-semibold text-foreground-950 hover:underline" onClick={() => onView(esigned[0])}>View</button> : null}
          </p>
        ) : null}
        {signing && signing.uploads.length ? (
          <ul className="mt-3 divide-y divide-background-200 text-sm">
            {signing.uploads.map((u) => (
              <li key={u.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <button type="button" className="text-left font-medium text-foreground-950 hover:underline" onClick={() => void open(u.path)}>
                  <i className="ri-file-text-line mr-1" aria-hidden="true" />{u.title} <span className="font-normal text-foreground-500">({u.fileName})</span>
                </button>
                <span className="flex items-center gap-3 text-xs text-foreground-500">
                  Uploaded {fmtDay(u.createdAt)}
                  <Button size="sm" variant="ghost" disabled={busy} onClick={() => setRemoving({ id: u.id, label: u.title })}>Remove</Button>
                </span>
              </li>
            ))}
          </ul>
        ) : signing && !esigned.length ? <p className="mt-3 text-sm text-foreground-600">No signed copy uploaded.</p> : null}
      </Card>
      <SubjectSigningPanel type="employee" id={profileId} name={name} />
    </div>
  );
}
