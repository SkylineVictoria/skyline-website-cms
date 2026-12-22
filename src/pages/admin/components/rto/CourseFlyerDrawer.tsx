import { useEffect, useRef, useState } from "react";
import Drawer from "@/components/ui/Drawer";
import { supabase } from "@/pages/admin/lib/supabase";
import { registeredWeeks, rto, type CourseDetail } from "@/pages/admin/lib/rto";
import { rasteriseLogo } from "@/pages/agency/lib/applicationPdf";
import { imageFromBytes, loadLogo } from "../../../../../supabase/functions/_shared/notification/pdf-logo";
import type { CourseFlyerData, FlyerImage } from "@/lib/courseFlyerPdf";
import { useDataVersion } from "@/lib/liveData";

/**
 * COURSE-FLYER-MAKE (owner 2026-12-22): makes a new branded flyer for a course from its record (Training.gov.au, CRICOS, website
 * text, units, open intakes) and Website Settings, shows it, and downloads it. Nothing is stored: each open builds it from the current
 * data, so a change to the course shows in the next flyer.
 */
type Row = Record<string, unknown>;
const str = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : null);
const num = (v: unknown) => (v === null || v === undefined || v === "" || Number.isNaN(Number(v)) ? null : Number(v));
const lines = (v: unknown) => (str(v) ?? "").split(/\n+/).map(l => l.replace(/^[\s•\-*·]+/, "").trim()).filter(l => l.length > 2);
const b64 = (s: string) => Uint8Array.from(atob(s), c => c.charCodeAt(0));

async function coursePhoto(url: string | null): Promise<FlyerImage | null> {
  if (!url || !/^https:\/\//i.test(url)) return null;
  try {
    const res = await fetch(url);
    if (!res.ok) return null;
    const bytes = new Uint8Array(await res.arrayBuffer());
    if (bytes.length > 8 * 1024 * 1024) return null;
    const img = imageFromBytes(bytes);
    if (img) return { bytes: img.bytes, type: img.type };
    const webp = await rasteriseLogo(bytes, "webp");
    return webp ? { bytes: webp.bytes, type: webp.type } : null;
  } catch { return null; }
}

/** The flyer's content from the course, its units and intakes, and Website Settings. */
async function loadFlyerData(courseId: string): Promise<{ data: CourseFlyerData; logo: FlyerImage | null; photo: FlyerImage | null }> {
  const [{ data: c, error }, detail, { data: s }] = await Promise.all([
    supabase.from("cms_courses").select("code, name, slug, cricos, cricos_course_code, duration, mode, campus, show_fees, full_description, short_description, entry_requirements, career, image, tga_occupations, tga_qualification_level, cricos_duration_weeks, cricos_tuition_fee, cricos_non_tuition_fee, cricos_total_cost").eq("id", courseId).single(),
    rto<CourseDetail>("course_get", { courseId }),
    // rule-policy: technical course-flyer-make 2026-12-22 owner (COURSE-FLYER-MAKE): part of the rule recorded in fixedRules.ts; no configurable value.
    supabase.from("cms_settings").select("name, address, phone, email, website, rto, cricos, logo, primary_color").order("id", { ascending: true }).limit(1),
  ]);
  if (error || !c) throw new Error("The course could not be read.");
  const row = c as Row, set = ((s ?? [])[0] ?? {}) as Row;
  const careers = [...lines(row.career), ...(Array.isArray(row.tga_occupations) ? row.tga_occupations.map(String) : [])]
    .filter((v, i, all) => all.findIndex(x => x.toLowerCase() === v.toLowerCase()) === i);
  const today = new Date().toISOString().slice(0, 10);
  const tuition = num(row.cricos_tuition_fee), nonTuition = num(row.cricos_non_tuition_fee);
  const [logo, photo] = await Promise.all([
    str(set.logo) ? loadLogo(set.logo, window.location.origin, fetch, window.location.protocol === "http:", rasteriseLogo).catch(() => null) : Promise.resolve(null),
    coursePhoto(str(row.image)),
  ]);
  return {
    logo: logo ? { bytes: logo.bytes, type: logo.type } : null, photo,
    data: {
      code: String(row.code ?? ""), name: String(row.name ?? ""), level: str(row.tga_qualification_level),
      cricosCode: str(row.cricos_course_code) ?? str(row.cricos),
      durationWeeks: num(row.cricos_duration_weeks) ?? registeredWeeks(str(row.duration)), durationText: str(row.duration),
      mode: str(row.mode), campus: str(row.campus),
      tuitionFee: tuition, nonTuitionFee: nonTuition,
      totalCost: num(row.cricos_total_cost) ?? (tuition !== null && nonTuition !== null ? tuition + nonTuition : tuition),
      showFees: row.show_fees !== false,
      description: str(row.full_description) ?? str(row.short_description),
      entryRequirements: lines(row.entry_requirements).filter(l => !/^no licensing/i.test(l)),
      careers,
      units: detail.units.filter(u => u.isActive).map(u => ({ code: u.code, name: u.name, core: u.unitType === "core" })),
      // rule-policy: technical course-flyer-make 2026-12-22 owner (COURSE-FLYER-MAKE): part of the rule recorded in fixedRules.ts; no configurable value.
      intakes: [...new Set(detail.intakes.filter(i => i.status === "open" && i.startDate >= today).map(i => i.startDate))].sort(),
      courseUrl: str(row.slug) ? `${window.location.origin}/courses/${encodeURIComponent(String(row.slug))}` : null,
      institution: {
        name: str(set.name) ?? "Skyline Institute of Technology", address: str(set.address), phone: str(set.phone), email: str(set.email),
        website: str(set.website), rto: str(set.rto), cricos: str(set.cricos),
      },
      accent: str(set.primary_color),
    },
  };
}

export default function CourseFlyerDrawer({ courseId, courseCode, onClose }: { courseId: string; courseCode: string; onClose: () => void }) {
  const [url, setUrl] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(true);
  const [showFees, setShowFees] = useState<boolean | null>(null);
  const [showIntakes, setShowIntakes] = useState(true);
  const urlRef = useRef("");
  const version = useDataVersion();

  useEffect(() => {
    let live = true;
    setBusy(true); setError("");
    (async () => {
      const [{ data, logo, photo }, { buildCourseFlyerPdf }, fonts] = await Promise.all([
        loadFlyerData(courseId), import("@/lib/courseFlyerPdf"), import("../../../../../supabase/functions/_shared/pdf-fonts-arimo"),
      ]);
      if (!live) return;
      // rule-policy: technical course-flyer-make 2026-12-22 owner (COURSE-FLYER-MAKE): fees follow the course's "show fees" setting unless switched here; no configurable value.
      const fees = showFees ?? data.showFees;
      if (showFees === null) setShowFees(data.showFees);
      const bytes = await buildCourseFlyerPdf({ ...data, showFees: fees, intakes: showIntakes ? data.intakes : [] },
        { regular: b64(fonts.ARIMO_REGULAR), bold: b64(fonts.ARIMO_BOLD), logo, photo });
      if (!live) return;
      const next = URL.createObjectURL(new Blob([bytes as unknown as ArrayBuffer], { type: "application/pdf" }));
      if (urlRef.current) URL.revokeObjectURL(urlRef.current);
      urlRef.current = next; setUrl(next);
    })().catch(e => { if (live) setError(e instanceof Error ? e.message : "The flyer could not be made."); })
      .finally(() => { if (live) setBusy(false); });
    return () => { live = false; };
  }, [courseId, showFees, showIntakes, version]);
  useEffect(() => () => { if (urlRef.current) URL.revokeObjectURL(urlRef.current); }, []);

  const download = () => {
    if (!url) return;
    const a = document.createElement("a");
    a.href = url; a.download = `${courseCode.replace(/[^A-Za-z0-9-]/g, "") || "course"}-flyer.pdf`;
    document.body.appendChild(a); a.click(); a.remove();
  };

  return <Drawer title={`Course flyer · ${courseCode}`} onClose={onClose} testId="course-flyer"
    actions={<button type="button" onClick={download} disabled={!url || busy}
      className="inline-flex items-center gap-1.5 rounded-lg bg-primary-600 px-3 py-2 text-sm font-semibold text-white hover:bg-primary-700 disabled:opacity-50">
      <i className="ri-download-2-line" aria-hidden="true" />Download PDF</button>}>
    <div className="flex h-full flex-col gap-3">
      <p className="text-sm text-foreground-600">Made from this course's details, units, fees and open intakes, with the logo and contact details from Website Settings. Change the course and the flyer follows.</p>
      <div className="flex flex-wrap gap-4 text-sm text-foreground-800">
        <label className="inline-flex items-center gap-2"><input type="checkbox" checked={showFees ?? true} onChange={e => setShowFees(e.target.checked)} />Show fees</label>
        {/* // rule-policy: technical course-flyer-make 2026-12-22 owner (COURSE-FLYER-MAKE): part of the rule recorded in fixedRules.ts; no configurable value. */}
        <label className="inline-flex items-center gap-2"><input type="checkbox" checked={showIntakes} onChange={e => setShowIntakes(e.target.checked)} />Show upcoming intakes</label>
        {/* // rule-policy: technical course-flyer-make 2026-12-22 owner (COURSE-FLYER-MAKE): part of the rule recorded in fixedRules.ts; no configurable value. */}
        {busy ? <span className="text-foreground-500" role="status">Making the flyer…</span> : null}
      </div>
      {error ? <p className="rounded-lg bg-red-50 p-3 text-sm text-red-800" role="alert">{error}</p> : null}
      {url ? <iframe title={`${courseCode} flyer preview`} src={url} className="min-h-[70vh] w-full flex-1 rounded-lg border border-background-200 bg-background-100" /> : null}
    </div>
  </Drawer>;
}
