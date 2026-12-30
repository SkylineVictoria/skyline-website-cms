import { brandText } from "@/lib/brandText";
import { useCallback, useEffect, useRef, useState } from "react";
import { Button, Card, Field, TextInput } from "@/pages/admin/components/ui";
import { useToast } from "@/pages/admin/components/toastContext";
import { supabase } from "@/pages/admin/lib/supabase";
import { useDataChanged } from "@/lib/liveData";

/**
 * OVERSEAS-STUDENT-SUPPORT (owner 2026-12-23): Settings › AVETMISS / NCVER area, the student contact officer: the staff member who is
 * the official point of contact for overseas students (National Code 2018 Std 6.5). Saved to cms_settings.student_contact_officer_*;
 * the database refuses a name without an email or phone.
 */
const KEYS = ["student_contact_officer_name", "student_contact_officer_email", "student_contact_officer_phone"] as const;
type Key = (typeof KEYS)[number];
type Values = Record<Key, string>;
const EMPTY: Values = { student_contact_officer_name: "", student_contact_officer_email: "", student_contact_officer_phone: "" };

export default function StudentContactOfficerSettings() {
  const { push } = useToast();
  const [rowId, setRowId] = useState<string | null>(null);
  const [saved, setSaved] = useState<Values>(EMPTY);
  const [values, setValues] = useState<Values>(EMPTY);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const savedRef = useRef<Values>(EMPTY);

  const load = useCallback(async () => {
    const { data, error: e } = await supabase.from("cms_settings").select(`id,${KEYS.join(",")}`).limit(1).maybeSingle();
    if (e || !data) return;
    const row = data as unknown as Record<string, string | null>;
    const next = Object.fromEntries(KEYS.map((k) => [k, row[k] ?? ""])) as Values;
    setRowId(String(row.id));
    // A reload after another screen's write keeps what is being typed here.
    setValues((cur) => (KEYS.some((k) => cur[k] !== savedRef.current[k]) ? cur : next));
    savedRef.current = next; setSaved(next);
  }, []);
  useEffect(() => { void load(); }, [load]);
  useDataChanged(load);

  const dirty = KEYS.some((k) => values[k] !== saved[k]);
  const name = values.student_contact_officer_name.trim();
  // rule-policy: regulatory overseas-student-support 2026-12-23 owner (OVERSEAS-STUDENT-SUPPORT): the contact officer needs an email or phone (National Code Std 6.5, https://www.legislation.gov.au/F2017L01182/latest/text); no configurable value.
  const missingContact = !!name && !values.student_contact_officer_email.trim() && !values.student_contact_officer_phone.trim();

  const save = async () => {
    if (!rowId || missingContact) return;
    setBusy(true); setError("");
    const patch = Object.fromEntries(KEYS.map((k) => [k, values[k].trim() || null]));
    const { error: e } = await supabase.from("cms_settings").update(patch).eq("id", rowId);
    setBusy(false);
    if (e) { setError(e.code === "23514" ? "Check the email and phone: a name needs an email or a phone, written in full." : e.message); return; }
    savedRef.current = values; setSaved(values); push("Student contact officer saved.");
  };

  return <Card className="space-y-3 p-4" data-testid="student-contact-officer">
    <div>
      <h3 className="font-heading text-base font-semibold text-foreground-950">Student contact officer</h3>
      <p className="text-sm text-foreground-500">{brandText("The staff member overseas students contact first (National Code Standard 6.5). They need up-to-date details of SLIT's support services.")}</p>
    </div>
    <div className="grid gap-3 sm:grid-cols-3">
      <Field label="Name"><TextInput value={values.student_contact_officer_name} maxLength={120} onChange={(e) => setValues({ ...values, student_contact_officer_name: e.target.value })} /></Field>
      <Field label="Email"><TextInput type="email" value={values.student_contact_officer_email} maxLength={120} onChange={(e) => setValues({ ...values, student_contact_officer_email: e.target.value })} /></Field>
      <Field label="Phone"><TextInput value={values.student_contact_officer_phone} maxLength={24} placeholder="03 9000 0000" onChange={(e) => setValues({ ...values, student_contact_officer_phone: e.target.value })} /></Field>
    </div>
    {missingContact ? <p className="text-sm text-amber-700">Add an email or a phone for the contact officer.</p> : null}
    {error ? <p role="alert" className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">{error}</p> : null}
    <div className="flex justify-end"><Button disabled={busy || !dirty || missingContact || !rowId} onClick={() => void save()}>{busy ? "Saving…" : "Save contact officer"}</Button></div>
  </Card>;
}
