// STUDIO-FORMS (owner 2026-12-28): the policies of this application's own form version, word for word as its PDF prints them, to read before signing.
// rule-policy: technical studio-forms 2026-12-28 owner (STUDIO-FORMS): a connected form is managed in Document Studio: its questions, PDF, policies and versions together (fixed rules STUDIO-FORMS); no configurable value.
import { useEffect, useState } from "react";
import { supabase } from "@/pages/admin/lib/supabase";
import { sanitizeRichHtml } from "../../../../supabase/functions/_shared/rich-html";

export default function FormPolicies({ applicationId }: { applicationId: string }) {
  const [policies, setPolicies] = useState<Array<{ name: string; number: string; html: string }>>([]);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let live = true;
    void supabase.rpc("application_form_policies", { p_application: applicationId }).then(({ data, error }) => { if (live) setFailed(Boolean(error)); if (live && Array.isArray(data)) setPolicies(data as typeof policies); });
    return () => { live = false; };
  }, [applicationId]);
  if (failed) return <p className="text-sm text-red-700" role="alert" data-testid="form-policies-failed">The policies of this form could not be shown. They are printed in the PDF of the form.</p>;
  return <PolicyList policies={policies} />;
}
// rule-policy: technical studio-forms-rest 2026-12-28 owner (STUDIO-FORMS-REST): forms managed in Document Studio by their questions, shown as people see them (fixed rules STUDIO-FORMS-REST); no configurable value.
export function PolicyList({ policies }: { policies: Array<{ name: string; number: string; html: string }> }) {
  if (!policies.length) return null;
  return <div className="space-y-2" data-testid="form-policies"><p className="text-sm font-medium text-foreground-900">Policies of this form</p>
    {policies.map((p) => <details key={p.name} className="rounded-md border border-background-200 bg-white px-3 py-2 text-sm"><summary className="cursor-pointer font-medium">{p.name} <span className="text-xs text-foreground-500">version {p.number}</span></summary>
      <div className="prose prose-sm mt-2 max-h-80 max-w-none overflow-y-auto" dangerouslySetInnerHTML={{ __html: sanitizeRichHtml(p.html) }} /></details>)}</div>;
}
