import { brandText } from "@/lib/brandText";
import { useEffect, useState } from "react";
import { useParams } from "react-router-dom";
import { useInstitution } from "@/lib/digitalId";
import { letterCheck, type LetterCheck } from "@/lib/studentLetters";

/**
 * STUDENT-LETTERS (owner 2026-12-23): the page a letter's QR opens (no sign-in): valid / not valid, letter type, date issued, student name.
 * Nothing else. A cancelled, altered or unknown letter shows the same Not valid page. Not indexed.
 */
export default function LetterCheckPage() {
  const { code = "" } = useParams();
  const inst = useInstitution();
  const [result, setResult] = useState<LetterCheck | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    const meta = document.createElement("meta");
    meta.name = "robots"; meta.content = "noindex, nofollow";
    document.head.appendChild(meta);
    const title = document.title;
    document.title = "Letter check";
    return () => { meta.remove(); document.title = title; };
  }, []);
  useEffect(() => {
    let live = true;
    letterCheck(code).then((r) => { if (live) setResult(r); }).catch((e) => { if (live) setError(e instanceof Error ? e.message : "This letter could not be checked now."); });
    return () => { live = false; };
  }, [code]);
  const issued = (d: string) => new Date(`${d}T00:00:00`).toLocaleDateString("en-AU", { day: "numeric", month: "long", year: "numeric" });
  return (
    <main className="mx-auto flex min-h-screen w-full max-w-[480px] flex-col bg-white text-[#23282D]">
      <div className="px-6 py-5">{inst?.logo ? <img src={inst.logo} alt={inst.name || brandText("SLIT")} className="h-[50px] w-[200px] object-contain object-left" /> : <span className="text-lg font-bold">{inst?.name}</span>}</div>
      {error ? <p role="alert" className="px-6 py-8 text-[17px]">{error}</p>
        : !result ? <p className="px-6 py-8 text-[17px] text-[#55595E]">Checking…</p>
        : result.valid ? (<>
          <div className="flex flex-col items-center gap-3 bg-[#0B5FA5] px-6 py-8 text-white" data-testid="letter-valid">
            <svg width="72" height="72" viewBox="0 0 72 72" fill="none" stroke="#FFFFFF" strokeWidth="7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M16 38l14 14 27-31" /></svg>
            <h1 className="m-0 text-[38px] font-bold leading-tight">Valid letter</h1>
          </div>
          <dl className="flex flex-col gap-4 px-6 py-7 text-[17px]">
            <div><dt className="text-sm text-[#55595E]">Letter</dt><dd className="m-0 font-semibold">{result.type}</dd></div>
            <div><dt className="text-sm text-[#55595E]">Issued</dt><dd className="m-0 font-semibold">{issued(result.issued)}</dd></div>
            <div><dt className="text-sm text-[#55595E]">Student</dt><dd className="m-0 font-semibold">{result.name}</dd></div>
          </dl>
          <p className="px-6 text-base text-[#4C4D4F]">Check that these match the letter in front of you.</p>
        </>) : (<>
          <div className="flex flex-col items-center gap-3 bg-[#23282D] px-6 py-8 text-white" data-testid="letter-invalid">
            <svg width="72" height="72" viewBox="0 0 72 72" fill="none" stroke="#FFFFFF" strokeWidth="7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M20 20l32 32M52 20L20 52" /></svg>
            <h1 className="m-0 text-[38px] font-bold leading-tight">Not valid</h1>
          </div>
          <div className="flex flex-col gap-4 px-6 py-8">
            <h2 className="m-0 text-2xl font-bold">Do not rely on this letter</h2>
            <p className="m-0 text-[17px] leading-normal text-[#3A3D41]">{brandText("This letter was not issued by SLIT, or it has been cancelled.")}</p>
            {inst?.phone ? <a href={`tel:${inst.phone.replace(/[^+0-9]/g, "")}`} className="flex min-h-[52px] items-center justify-center rounded-xl border border-[#9BA1A7] text-[17px] font-semibold text-[#23282D] no-underline">Call the college: {inst.phone}</a> : null}
          </div>
        </>)}
    </main>
  );
}
