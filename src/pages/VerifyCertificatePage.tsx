/**
 * CERT-VERIFY (owner 2026-12-22): the public check of a Certificate / Statement of Attainment (/verify and /verify/:code), without signing in.
 * By the verification code printed on the document (and in its QR code), or by certificate number with the holder's family name.
 * Shows only: valid or revoked, holder, qualification, issue date, number of units and the issuer.
 */
import { useEffect, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { supabase } from "@/pages/admin/lib/supabase";

interface Result {
  status: "valid" | "revoked"; kind: "certificate" | "statement"; certificateNo: string; verifyCode: string; holder: string;
  courseCode: string; courseName: string; issuedAt: string; unitCount: number; revokedAt: string | null; issuer: string; rto: string | null;
}
const day = (iso: string) => new Date(iso).toLocaleDateString("en-AU", { day: "numeric", month: "long", year: "numeric", timeZone: "Australia/Melbourne" });
const INPUT = "w-full rounded-md border border-gray-300 px-3 py-2 text-sm";

export default function VerifyCertificatePage() {
  const { code: routeCode = "" } = useParams();
  const navigate = useNavigate();
  const [code, setCode] = useState(routeCode);
  const [number, setNumber] = useState("");
  const [family, setFamily] = useState("");
  const [result, setResult] = useState<Result | null | undefined>(undefined);
  const [busy, setBusy] = useState(false);

  const check = async (args: { p_code?: string; p_number?: string; p_family_name?: string }) => {
    setBusy(true);
    const { data, error } = await supabase.rpc("certificate_verify", args);
    setResult(error ? null : ((data as Result | null) ?? null)); setBusy(false);
  };
  useEffect(() => { if (routeCode) { setCode(routeCode); void check({ p_code: routeCode }); } }, [routeCode]);

  return <main className="min-h-screen bg-gray-50 px-4 py-10">
    <div className="mx-auto max-w-xl space-y-5">
      <header><h1 className="text-2xl font-bold text-gray-900">Check a certificate</h1>
        <p className="mt-1 text-sm text-gray-600">Check a Certificate or Statement of Attainment issued by Skyline Institute of Technology. Enter the verification code printed on it, or scan its QR code.</p></header>
      <form className="space-y-2 rounded-xl border border-gray-200 bg-white p-4" onSubmit={(e) => { e.preventDefault(); if (code.trim()) navigate(`/verify/${encodeURIComponent(code.trim().toUpperCase())}`); }}>
        <label className="block text-sm font-semibold text-gray-800" htmlFor="vcode">Verification code</label>
        <div className="flex gap-2"><input id="vcode" className={INPUT} placeholder="e.g. ABCD-EFGH-JKLM" value={code} onChange={(e) => setCode(e.target.value)} />
          <button type="submit" disabled={busy || !code.trim()} className="rounded-md bg-gray-900 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">Check</button></div>
      </form>
      <form className="space-y-2 rounded-xl border border-gray-200 bg-white p-4" onSubmit={(e) => { e.preventDefault(); void check({ p_number: number, p_family_name: family }); }}>
        <p className="text-sm font-semibold text-gray-800">Or by certificate number</p>
        <div className="grid gap-2 sm:grid-cols-2">
          <input aria-label="Certificate number" className={INPUT} placeholder="Certificate number" value={number} onChange={(e) => setNumber(e.target.value)} />
          <input aria-label="Holder's family name" className={INPUT} placeholder="Holder's family name" value={family} onChange={(e) => setFamily(e.target.value)} /></div>
        <button type="submit" disabled={busy || !number.trim() || family.trim().length < 2} className="rounded-md border border-gray-900 px-4 py-2 text-sm font-semibold text-gray-900 disabled:opacity-50">Check</button>
      </form>
      {busy ? <p className="text-sm text-gray-500">Checking…</p> : result === null ? (
        <p role="alert" className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-800" data-testid="verify-not-found">No document matches these details. Check the code or number and try again, or contact the issuer.</p>
      ) : result ? (
        <section data-testid="verify-result" className={`rounded-xl border p-5 ${result.status === "valid" ? "border-emerald-300 bg-emerald-50" : "border-red-300 bg-red-50"}`}>
          <p className={`text-lg font-bold ${result.status === "valid" ? "text-emerald-800" : "text-red-800"}`}>
            {result.status === "valid" ? "✓ Valid document" : `✗ Revoked on ${result.revokedAt ? day(result.revokedAt) : ""}: this document is no longer valid`}</p>
          <dl className="mt-3 grid grid-cols-[9rem_1fr] gap-y-1.5 text-sm">
            <dt className="text-gray-600">Document</dt><dd className="font-semibold">{result.kind === "certificate" ? "Certificate (qualification)" : "Statement of Attainment"}</dd>
            <dt className="text-gray-600">Issued to</dt><dd className="font-semibold">{result.holder}</dd>
            <dt className="text-gray-600">Qualification</dt><dd>{result.courseCode} {result.courseName}</dd>
            <dt className="text-gray-600">Units</dt><dd>{result.unitCount}</dd>
            <dt className="text-gray-600">Issued on</dt><dd>{day(result.issuedAt)}</dd>
            <dt className="text-gray-600">Number</dt><dd>{result.certificateNo}</dd>
            <dt className="text-gray-600">Verification code</dt><dd className="font-mono">{result.verifyCode}</dd>
            <dt className="text-gray-600">Issued by</dt><dd>{result.issuer}{result.rto ? ` · RTO ${result.rto}` : ""}</dd>
          </dl>
        </section>
      ) : null}
    </div>
  </main>;
}
