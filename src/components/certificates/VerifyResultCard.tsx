import { kindName, shareDay, type VerifyResult } from "@/lib/certificateShare";

/** The facts of a checked certificate (CERT-VERIFY / CERT-CHECK-FILE). `heading` replaces "Valid document". */
export default function VerifyResultCard({ result, heading, note }: { result: VerifyResult; heading?: string; note?: string }) {
  // rule-policy: technical cert-verify 2026-12-22 owner (CERT-VERIFY): display of the public check; no configurable value.
  const valid = result.status === "valid";
  return <section data-testid="verify-result" className={`rounded-xl border p-5 ${valid ? "border-emerald-300 bg-emerald-50" : "border-red-300 bg-red-50"}`}>
    <p className={`text-lg font-bold ${valid ? "text-emerald-800" : "text-red-800"}`}>
      {valid ? `✓ ${heading ?? "Valid document"}` : `✗ Revoked on ${result.revokedAt ? shareDay(result.revokedAt) : ""}: this document is no longer valid`}</p>
    {note ? <p className="mt-1 text-sm text-gray-700">{note}</p> : null}
    {/* // rule-policy: technical cert-test-data 2026-12-23 owner (CERT-TEST-DATA): a test document says so on the public check; no configurable value. */}
    {result.isTest ? <p className="mt-2 rounded bg-red-100 px-2 py-1 text-sm font-bold text-red-800" data-testid="verify-test">TEST: not a real certificate</p> : null}
    {/* PUBLIC-FUNCTION-HARDENING (owner 2026-12-22): a check by number answers only valid or revoked; the code shows the details. */}
    {result.limited ? <dl className="mt-3 grid grid-cols-[9rem_1fr] gap-y-1.5 text-sm" data-testid="verify-limited">
      <dt className="text-gray-600">Document</dt><dd className="font-semibold">{result.kind === "certificate" ? "Certificate (qualification)" : kindName(result.kind)}</dd>
      <dt className="text-gray-600">Number</dt><dd>{result.certificateNo}</dd>
      <dt className="text-gray-600">Issued by</dt><dd>{result.issuer}{result.rto ? ` · RTO ${result.rto}` : ""}</dd>
      <dd className="col-span-2 mt-1 text-gray-700">For the holder's name and the qualification, check with the 12-character verification code printed on the document.</dd>
    </dl> : <dl className="mt-3 grid grid-cols-[9rem_1fr] gap-y-1.5 text-sm">
      <dt className="text-gray-600">Document</dt><dd className="font-semibold">{result.kind === "certificate" ? "Certificate (qualification)" : kindName(result.kind)}</dd>
      <dt className="text-gray-600">Issued to</dt><dd className="font-semibold">{result.holder}</dd>
      <dt className="text-gray-600">Qualification</dt><dd>{result.courseCode} {result.courseName}</dd>
      {/* // rule-policy: technical cert-tamper-lock 2026-12-23 owner (CERT-TAMPER-LOCK): the unit codes on the document, never results; no configurable value. */}
      <dt className="text-gray-600">Units</dt><dd>{result.unitCount}{result.unitCodes?.length ? <span className="block font-mono text-xs text-gray-700" data-testid="verify-units">{result.unitCodes.join(", ")}</span> : null}</dd>
      <dt className="text-gray-600">Issued on</dt><dd>{result.issuedAt ? shareDay(result.issuedAt) : ""}</dd>
      <dt className="text-gray-600">Number</dt><dd>{result.certificateNo}</dd>
      <dt className="text-gray-600">Verification code</dt><dd className="font-mono">{result.verifyCode}</dd>
      <dt className="text-gray-600">Issued by</dt><dd>{result.issuer}{result.rto ? ` · RTO ${result.rto}` : ""}</dd>
    </dl>}
  </section>;
}
