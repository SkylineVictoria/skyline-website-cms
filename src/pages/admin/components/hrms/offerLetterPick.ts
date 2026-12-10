import { useEffect, useState } from "react";

export function offerTemplateFor(templates: ReadonlyArray<{ id: string; type: string; name: string }>, employmentType: string): string {
  const letters = templates.filter((t) => t.type === "offer_letter");
  const label = employmentType === "full_time" ? "full time" : employmentType === "part_time" ? "part time" : employmentType === "contract" ? "contract" : "";
  const found = label ? letters.find((t) => t.name.toLowerCase().replace(/[-_]/g, " ").replace(/\s+/g, " ").trim().endsWith(label)) : undefined;
  // SAVE-AND-SEND (owner 2026-12-09): with one offer letter template only, that one is picked.
  return found?.id ?? (letters.length === 1 ? letters[0].id : "");
}

/** A PDF handed back as base64 becomes a blob URL for the iframe (revoked when it changes). */
export function usePdfUrl(base64: string | null): string {
  const [url, setUrl] = useState("");
  useEffect(() => {
    if (!base64) { setUrl(""); return; }
    const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
    const next = URL.createObjectURL(new Blob([bytes], { type: "application/pdf" }));
    setUrl(next);
    return () => URL.revokeObjectURL(next);
  }, [base64]);
  return url;
}
