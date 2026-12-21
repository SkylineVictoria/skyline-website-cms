// PDF-PREVIEW (owner 2026-12-21): a PDF made in the browser or read from storage, and saving it under its name.
export interface PdfFile { bytes: Uint8Array; fileName: string }

/** Saves PDF bytes under their file name. */
export function savePdf(file: PdfFile) {
  const url = URL.createObjectURL(new Blob([file.bytes.slice().buffer as ArrayBuffer], { type: "application/pdf" }));
  const a = document.createElement("a"); a.href = url; a.download = file.fileName.replace(/[^\w.-]+/g, "-"); document.body.appendChild(a); a.click(); a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 30000);
}
