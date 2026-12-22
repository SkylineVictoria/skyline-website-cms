import { useEffect, useState } from "react";

export function offerTemplateFor(templates: ReadonlyArray<{ id: string; type: string; name: string }>, employmentType: string): string {
  const letters = templates.filter((t) => t.type === "offer_letter");
  // OFFER-CONTRACTS-AU (owner 2026-12-22): "... - Full-time contract" / "- Part-time contract" / "- Subcontractor" first, then the
  // earlier names ("- Full time", "- Part time", "... Contract"); a "time contract" letter is never taken for a subcontractor.
  // rule-policy: technical offer-contracts-au 2026-12-22 owner (OFFER-CONTRACTS-AU): which letter a job type starts with; no configurable value.
  const names: Record<string, string[]> = { full_time: ["full time contract", "full time"], part_time: ["part time contract", "part time"], contract: ["subcontractor", "contract"] };
  const norm = (name: string) => name.toLowerCase().replace(/[-_]/g, " ").replace(/\s+/g, " ").trim();
  let found: (typeof letters)[number] | undefined;
  for (const label of names[employmentType] ?? []) {
    found = letters.find((t) => norm(t.name).endsWith(label) && !(employmentType === "contract" && / time contract$/.test(norm(t.name))));
    if (found) break;
  }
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
