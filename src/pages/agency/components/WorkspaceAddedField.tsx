import { useState } from "react";
import { AddedFieldInput } from "@/components/shared/wizard/AddedFieldInput";
import { uploadApplicationDocument } from "@/pages/agency/lib/portalApplications";
import type { AddedField } from "../../../../supabase/functions/_shared/document-form";

/** DYNAMIC-DOCUMENTS: an added question on the application page. The page reads its form by name, so the answer sits in hidden inputs. */
export default function WorkspaceAddedField({ field, applicationId, initial, initialDocument, readOnly, note, error, onPicked }: {
  field: AddedField; applicationId: string; initial: string; initialDocument: string; readOnly: boolean; note?: string; error?: string; onPicked: (name: string, value: string) => void;
}) {
  const [value, setValue] = useState(initial);
  const [documentId, setDocumentId] = useState(initialDocument);
  return (
    <div className={field.type === "long_text" || field.type === "signature" ? "md:col-span-2" : ""}>
      <input type="hidden" name={field.key} value={value} readOnly />
      {field.type === "file" ? <input type="hidden" name={`${field.key}__doc`} value={documentId} readOnly /> : null}
      <AddedFieldInput field={field} value={value} disabled={readOnly} note={note} error={error} idPrefix="workspace-" nameless
        onUpload={(file) => uploadApplicationDocument({ applicationId, category: "Other", file, metadata: { formField: field.key, formLabel: field.label } })}
        onChange={(next, doc) => { setValue(next); if (doc !== undefined) setDocumentId(doc); window.setTimeout(() => onPicked(field.key, next), 0); }} />
    </div>
  );
}
