/**
 * CERT-VERIFY (owner 2026-12-22): the public check of a Certificate / Statement of Attainment (/verify and /verify/:code), without signing in.
 * By the verification code printed on the document (and in its QR code), or by certificate number with the holder's family name.
 * CERT-CHECK-FILE: or by the PDF itself (an original, or changed).
 * Shows only: valid or revoked, holder, qualification, issue date, number of units and the issuer.
 */
import { brandText } from "@/lib/brandText";
import { useEffect, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { supabase } from "@/pages/admin/lib/supabase";
import CheckPdf from "@/components/certificates/CheckPdf";
import VerifyResultCard from "@/components/certificates/VerifyResultCard";
import type { VerifyResult } from "@/lib/certificateShare";

type Way = "code" | "number" | "file";
const WAYS: [Way, string][] = [["code", "Code"], ["number", "Number"], ["file", "PDF or badge"]];
const INPUT = "w-full rounded-md border border-gray-300 px-3 py-2 text-sm";

export default function VerifyCertificatePage() {
  const { code: routeCode = "" } = useParams();
  const navigate = useNavigate();
  const [code, setCode] = useState(routeCode);
  const [number, setNumber] = useState("");
  const [family, setFamily] = useState("");
  const [result, setResult] = useState<VerifyResult | null | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const [way, setWay] = useState<Way>("code");

  const check = async (args: { p_code?: string; p_number?: string; p_family_name?: string }) => {
    setBusy(true);
    const { data, error } = await supabase.rpc("certificate_verify", args);
    setResult(error ? null : ((data as VerifyResult | null) ?? null)); setBusy(false);
  };
  useEffect(() => { if (routeCode) { setCode(routeCode); void check({ p_code: routeCode }); } }, [routeCode]);

  return <main className="min-h-screen bg-gray-50 px-4 py-10">
    <div className="mx-auto max-w-xl space-y-5">
      <header><h1 className="text-2xl font-bold text-gray-900">Check a certificate</h1>
        <p className="mt-1 text-sm text-gray-600">{brandText("Is a Skyline certificate genuine? Choose what you have.")}</p></header>
      {/* CERT-CALM (owner 2026-12-22: "no jumps on screens, no clutter"): one way at a time, in a box that keeps its height; the answer comes below it. */}
      <div role="group" aria-label="What do you have?" className="grid grid-cols-3 gap-1 rounded-lg bg-gray-200 p-1">{WAYS.map(([w, label]) => <button key={w} type="button" aria-pressed={way === w} data-testid={`verify-by-${w}`}
        onClick={() => { setWay(w); setResult(undefined); }} className={`rounded-md px-2 py-2 text-sm font-semibold ${way === w ? "bg-white text-gray-900 shadow-sm" : "text-gray-700 hover:text-gray-900"}`}>{label}</button>)}</div>
      {way === "file" ? <CheckPdf /> : <form className="flex min-h-[11.5rem] flex-col gap-3 rounded-xl border border-gray-200 bg-white p-5" onSubmit={(e) => {
        e.preventDefault();
        if (way === "number") { void check({ p_number: number, p_family_name: family }); return; }
        const wanted = code.trim().toUpperCase();
        if (wanted === routeCode) void check({ p_code: wanted }); else if (wanted) navigate(`/verify/${encodeURIComponent(wanted)}`);
      }}>
        {way === "code" ? <><label className="block text-sm font-semibold text-gray-800" htmlFor="vcode">Verification code</label>
          <input id="vcode" className={INPUT} placeholder="e.g. ABCD-EFGH-JKLM" value={code} onChange={(e) => setCode(e.target.value)} />
          <p className="text-xs text-gray-600">Printed on the document, next to the QR code.</p></>
          : <><p className="text-sm font-semibold text-gray-800">Certificate number and family name</p>
            <div className="grid grid-cols-2 gap-2">
              <input aria-label="Certificate number" className={INPUT} placeholder="Certificate number" value={number} onChange={(e) => setNumber(e.target.value)} />
              <input aria-label="Holder's family name" className={INPUT} placeholder="Family name" value={family} onChange={(e) => setFamily(e.target.value)} /></div>
            <p className="text-xs text-gray-600">Both are printed on the document.</p></>}
        <button type="submit" disabled={busy || (way === "code" ? !code.trim() : !number.trim() || family.trim().length < 2)} className="mt-auto w-full rounded-md bg-gray-900 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">{busy ? "Checking…" : "Check"}</button>
      </form>}
      {way === "file" ? null : result === null ? (
        <p role="alert" className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-800" data-testid="verify-not-found">{brandText("No document matches these details. Check them and try again, or contact Skyline.")}</p>
      ) : result ? <VerifyResultCard result={result} /> : null}
    </div>
  </main>;
}
