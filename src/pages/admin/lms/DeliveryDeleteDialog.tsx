import { useEffect, useState } from "react";
import { Button, Modal } from "@/pages/admin/components/ui";
import { supabase } from "@/pages/admin/lib/supabase";

interface DeletePreview {
  unitBatches: number;
  sessions: number;
  revision: string;
  blockers: string[];
}

export default function DeliveryDeleteDialog({ kind, id, name, onClose, onDeleted }: {
  kind: "cohort" | "unit_batch";
  id: string;
  name: string;
  onClose: () => void;
  onDeleted: () => void;
}) {
  const label = kind === "cohort" ? "cohort" : "unit batch";
  const [preview, setPreview] = useState<DeletePreview | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    void supabase.rpc("lms_delivery_delete", { p_kind: kind, p_id: id }).abortSignal(controller.signal)
      .then(({ data, error: failure }) => {
        if (controller.signal.aborted) return;
        if (failure) setError(failure.message);
        else setPreview(data as DeletePreview);
      });
    return () => controller.abort();
  }, [id, kind]);

  const remove = async () => {
    if (!preview || preview.blockers.length || busy) return;
    setBusy(true);
    setError("");
    const { error: failure } = await supabase.rpc("lms_delivery_delete", {
      p_kind: kind, p_id: id,
      p_confirm: { unitBatches: preview.unitBatches, sessions: preview.sessions, revision: preview.revision },
    });
    setBusy(false);
    if (failure) {
      setError(failure.message);
      setPreview(null);
      return;
    }
    onDeleted();
  };

  return <Modal open title={`Delete ${label}?`} keepOpen={busy} onClose={() => { if (!busy) onClose(); }}
    footer={<>
      <Button variant="outline" disabled={busy} onClick={onClose}>Cancel</Button>
      {preview && !preview.blockers.length ? <Button variant="danger" disabled={busy} onClick={() => void remove()}>{busy ? "Deleting…" : `Delete ${label}`}</Button> : null}
    </>}>
    <p className="font-semibold text-foreground-950">{name}</p>
    {preview?.blockers.length ? <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-red-700">
      {preview.blockers.map((reason) => <li key={reason}>{reason}</li>)}
    </ul> : preview ? <p className="mt-2 text-sm text-foreground-700">
      This permanently deletes {kind === "cohort" ? `the cohort and its ${preview.unitBatches} unit batches` : "this unit batch"}
      {preview.sessions ? ` and ${preview.sessions} upcoming classes` : ""}.
    </p> : error ? null : <p className="mt-2 text-sm text-foreground-600">Checking for linked records…</p>}
    {error ? <p className="mt-2 text-sm text-red-700" role="alert">{error}</p> : null}
  </Modal>;
}
