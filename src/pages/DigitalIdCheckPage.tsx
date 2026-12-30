import { brandText } from "@/lib/brandText";
import { useEffect, useState } from "react";
import { useParams } from "react-router-dom";
import { idCheck, melbourneStamp, useInstitution, type CheckResult } from "@/lib/digitalId";

/**
 * DIGITAL-ID (owner 2026-12-23): the page a scanned ID opens (no sign-in). Valid: photo, name, "Current student" / "Staff" / "Trainer",
 * time checked. Not valid: the same page for an expired, stopped or unknown code, with no name, photo or reason. Not indexed.
 */
export default function DigitalIdCheckPage() {
  const { code = "" } = useParams();
  const inst = useInstitution();
  const [result, setResult] = useState<CheckResult | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    const meta = document.createElement("meta");
    meta.name = "robots"; meta.content = "noindex, nofollow";
    document.head.appendChild(meta);
    const title = document.title;
    document.title = "ID check";
    return () => { meta.remove(); document.title = title; };
  }, []);
  useEffect(() => {
    let live = true;
    idCheck(code).then((r) => { if (live) setResult(r); }).catch((e) => { if (live) setError(e instanceof Error ? e.message : "This ID could not be checked now."); });
    return () => { live = false; };
  }, [code]);

  const logo = inst?.logo ? <img src={inst.logo} alt={inst.name || brandText("SLIT")} className="h-[50px] w-[200px] object-contain object-left" /> : <span className="text-lg font-bold">{inst?.name}</span>;
  const shell = (body: React.ReactNode) => (
    <main className="mx-auto flex min-h-screen w-full max-w-[480px] flex-col bg-white text-[#23282D]">
      <div className="px-6 py-5">{logo}</div>
      {body}
    </main>
  );
  if (error) return shell(<p role="alert" className="px-6 py-8 text-[17px]">{error}</p>);
  if (!result) return shell(<p className="px-6 py-8 text-[17px] text-[#55595E]">Checking…</p>);
  // rule-policy: technical digital-id 2026-12-23 owner (DIGITAL-ID): photo ID screens, codes and display; no configurable value.
  if (result.status === "busy") return shell(<p role="alert" className="px-6 py-8 text-[17px]">Too many checks from this device. Wait a few minutes and scan again.</p>);
  const at = <span className="mt-auto pt-6 text-center text-sm text-[#55595E]" data-testid="check-time">Checked {melbourneStamp(result.checkedAt)} {brandText("Melbourne time")}</span>;
  // rule-policy: technical digital-id 2026-12-23 owner (DIGITAL-ID): photo ID screens, codes and display; no configurable value.
  if (result.status === "valid") {
    return shell(<>
      <div className="flex flex-col items-center gap-3 bg-[#0B5FA5] px-6 py-8 text-white" data-testid="check-valid">
        <svg width="72" height="72" viewBox="0 0 72 72" fill="none" stroke="#FFFFFF" strokeWidth="7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M16 38l14 14 27-31" /></svg>
        <h1 className="m-0 text-[38px] font-bold leading-tight">Valid</h1>
      </div>
      <div className="flex flex-1 flex-col items-center gap-[18px] px-6 py-7">
        {result.photo
          // rule-policy: technical digital-id 2026-12-23 owner (DIGITAL-ID): photo ID screens, codes and display; no configurable value.
          ? <img src={result.photo} alt={`Photo of ${result.name}`} className="h-[200px] w-[150px] rounded-xl object-cover" referrerPolicy="no-referrer" />
          : <div className="flex h-[200px] w-[150px] items-center justify-center rounded-xl bg-[#E3E6E9] text-[13px] text-[#4C4D4F]">Photo not available</div>}
        <div className="flex flex-col items-center gap-1.5 text-center">
          <h2 className="m-0 text-[28px] font-bold leading-tight">{result.name}</h2>
          <span className="text-lg">{result.label}</span>
        </div>
        <p className="m-0 max-w-[260px] text-center text-base leading-normal text-[#4C4D4F]">Compare the photo with the person in front of you.</p>
        {at}
      </div>
    </>);
  }
  return shell(<>
    <div className="flex flex-col items-center gap-3 bg-[#23282D] px-6 py-8 text-white" data-testid="check-invalid">
      <svg width="72" height="72" viewBox="0 0 72 72" fill="none" stroke="#FFFFFF" strokeWidth="7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M20 20l32 32M52 20L20 52" /></svg>
      <h1 className="m-0 text-[38px] font-bold leading-tight">Not valid</h1>
    </div>
    <div className="flex flex-1 flex-col gap-[18px] px-6 py-8">
      <h2 className="m-0 text-2xl font-bold leading-snug">Do not accept this ID</h2>
      <p className="m-0 text-[17px] leading-normal text-[#3A3D41]">{brandText("The code has expired, or this ID is no longer active. Ask the person to open their ID in Skyline and scan it again.")}</p>
      {inst?.phone ? (
        <div className="flex flex-col gap-3 border-t border-[#DFE2E5] pt-[18px]">
          <span className="text-base">Still not working? Call the college.</span>
          <a href={`tel:${inst.phone.replace(/[^+0-9]/g, "")}`} className="flex min-h-[52px] items-center justify-center rounded-xl border border-[#9BA1A7] text-[17px] font-semibold text-[#23282D] no-underline">{inst.phone}</a>
        </div>
      ) : null}
      {at}
    </div>
  </>);
}
