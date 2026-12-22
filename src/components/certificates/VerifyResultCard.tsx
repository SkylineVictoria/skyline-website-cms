import { kindName, shareDay, type VerifyResult } from "@/lib/certificateShare";

/** The facts of a checked certificate (CERT-VERIFY / CERT-CHECK-FILE). `heading` replaces "Valid document". */
export default function VerifyResultCard({ result, heading, note }: { result: VerifyResult; heading?: string; note?: string }) {
  // rule-policy: technical cert-verify 2026-12-22 owner (CERT-VERIFY): display of the public check; no configurable value.
  const valid = result.status === "valid";
  return <section data-testid="verify-result" className={`rounded-xl border p-5 ${valid ? "border-emerald-300 bg-emerald-50" : "border-red-300 bg-red-50"}`}>
    <p className={`text-lg font-bold ${valid ? "text-emerald-800" : "text-red-800"}`}>
      {valid ? `✓ ${heading ?? "Valid document"}` : `✗ Revoked on ${result.revokedAt ? shareDay(result.revokedAt) : ""}: this document is no longer valid`}</p>
    {note ? <p className="mt-1 text-sm text-gray-700">{note}</p> : null}
    <dl className="mt-3 grid grid-cols-[9rem_1fr] gap-y-1.5 text-sm">
      <dt className="text-gray-600">Document</dt><dd className="font-semibold">{result.kind === "certificate" ? "Certificate (qualification)" : kindName(result.kind)}</dd>
      <dt className="text-gray-600">Issued to</dt><dd className="font-semibold">{result.holder}</dd>
      <dt className="text-gray-600">Qualification</dt><dd>{result.courseCode} {result.courseName}</dd>
      <dt className="text-gray-600">Units</dt><dd>{result.unitCount}</dd>
      <dt className="text-gray-600">Issued on</dt><dd>{shareDay(result.issuedAt)}</dd>
      <dt className="text-gray-600">Number</dt><dd>{result.certificateNo}</dd>
      <dt className="text-gray-600">Verification code</dt><dd className="font-mono">{result.verifyCode}</dd>
      <dt className="text-gray-600">Issued by</dt><dd>{result.issuer}{result.rto ? ` · RTO ${result.rto}` : ""}</dd>
    </dl>
  </section>;
}
