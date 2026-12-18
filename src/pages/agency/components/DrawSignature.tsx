import SignatureInput from "@/components/signing/SignatureInput";

/**
 * APPLICATION-DRAWN-SIGNATURE (owner 2026-11-26): the student draws their signature to sign the application. onChange gets a PNG
 * data URL (data:image/png;base64,…) or null when cleared. The same pad as the signing page and the staff offer letter.
 */
export default function DrawSignature({ onChange, error, initial, name }: { onChange: (png: string | null) => void; error?: string; initial?: string | null; /** Filled in for Type. */ name?: string }) {
  return (
    <div data-testid="application-signature">
      <p className="mb-1.5 text-sm font-semibold text-foreground-900">Your signature <span className="text-primary-600">*</span></p>
      <p className="mb-2 text-xs text-foreground-600">Type your name, or draw your signature in the box with your finger, mouse or pen.</p>
      <SignatureInput initial={initial} name={name} testId="application-signature-input" onChange={(v) => onChange(v ? `data:image/png;base64,${v.png}` : null)} />
      {error ? <p role="alert" className="mt-1 text-xs text-primary-700">{error}</p> : null}
    </div>
  );
}
