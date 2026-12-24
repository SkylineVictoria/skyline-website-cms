import { useCallback, useEffect, useState } from "react";
import { Button, TextInput } from "@/pages/admin/components/ui";
import { useDataVersion } from "@/lib/liveData";
import { supabase } from "@/pages/admin/lib/supabase";

// COURSE-END-DATE (owner 2026-12-24): a course may have its own weeks for VoE and domestic students; empty = the CRICOS weeks.
// rule-policy: technical course-end-date 2026-12-24 owner (COURSE-END-DATE): the weeks are the course's own data (1 to 520, checked in the database); no Settings value.
export default function CourseOwnWeeks({ courseId, readOnly }: { courseId: string; readOnly: boolean }) {
  const version = useDataVersion();
  const [saved, setSaved] = useState({ voe: "", domestic: "" });
  const [draft, setDraft] = useState({ voe: "", domestic: "" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const load = useCallback(async () => {
    const { data, error: failed } = await supabase.from("cms_courses").select("voe_weeks, domestic_weeks").eq("id", courseId).maybeSingle<{ voe_weeks: number | null; domestic_weeks: number | null }>();
    if (failed) { setError(failed.message); return; }
    const next = { voe: data?.voe_weeks ? String(data.voe_weeks) : "", domestic: data?.domestic_weeks ? String(data.domestic_weeks) : "" };
    setSaved((was) => { setDraft((d) => (d.voe === was.voe && d.domestic === was.domestic ? next : d)); return next; });
  }, [courseId]);
  useEffect(() => { void load(); }, [load, version]);
  const dirty = draft.voe !== saved.voe || draft.domestic !== saved.domestic;
  const bad = [draft.voe, draft.domestic].some((text) => text !== "" && !(Number.isInteger(Number(text)) && Number(text) >= 1 && Number(text) <= 520));
  const save = async () => {
    setBusy(true); setError("");
    const { error: failed } = await supabase.rpc("course_own_weeks_save", { p_course: courseId, p_voe: draft.voe ? Number(draft.voe) : null, p_domestic: draft.domestic ? Number(draft.domestic) : null });
    if (failed) setError(failed.message); else setSaved(draft);
    setBusy(false);
  };
  const box = (key: "voe" | "domestic", label: string) => (
    <label className="text-xs font-medium text-foreground-600">{label}
      <TextInput type="number" inputMode="numeric" min={1} max={520} step={1} disabled={readOnly || busy} value={draft[key]} placeholder="CRICOS weeks" data-testid={`course-weeks-${key}`}
        onChange={(e) => setDraft((d) => ({ ...d, [key]: e.target.value }))} />
    </label>
  );
  return (
    <section className="mb-4 rounded-lg border border-background-200 p-3" aria-label="Weeks for VoE and domestic students" data-testid="course-own-weeks">
      <p className="text-sm font-semibold text-foreground-900">Weeks for VoE and domestic students</p>
      <p className="mb-2 text-xs text-foreground-600">The course end date is the student's start plus these weeks. Leave a box empty to use the CRICOS weeks.</p>
      <div className="flex flex-wrap items-end gap-3">
        {box("voe", "VoE (weeks)")}{box("domestic", "Domestic (weeks)")}
        {readOnly ? null : <Button size="sm" variant="outline" disabled={!dirty || bad || busy} onClick={() => void save()} data-testid="course-weeks-save">{busy ? "Saving…" : "Save weeks"}</Button>}
      </div>
      {bad ? <p role="alert" className="mt-1 text-xs text-red-700">Whole weeks from 1 to 520.</p> : null}
      {error ? <p role="alert" className="mt-1 text-xs text-red-700">{error}</p> : null}
    </section>
  );
}
