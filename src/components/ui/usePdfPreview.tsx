// PDF-PREVIEW (owner 2026-12-21): open the shared PDF preview drawer from anywhere on a screen.
import { useCallback, useState } from "react";
import PdfPreviewDrawer from "@/components/ui/PdfPreview";
import type { PdfFile } from "@/components/ui/pdfFile";

/** Opens a preview from anywhere on a screen: `preview.open({ title, load })`, and render `preview.drawer` once. */
export function usePdfPreview() {
  const [item, setItem] = useState<{ title: string; load: () => Promise<PdfFile>; key: number } | null>(null);
  const open = useCallback((next: { title: string; load: () => Promise<PdfFile> }) => setItem({ ...next, key: Date.now() }), []);
  const drawer = item ? <PdfPreviewDrawer key={item.key} title={item.title} load={item.load} onClose={() => setItem(null)} /> : null;
  return { open, drawer };
}
