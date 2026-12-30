import { brandText } from "@/lib/brandText";
import { useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import PdfPages from "@/components/signing/PdfPages";
import LoadingState from "@/components/ui/LoadingState";
import { supabase } from "@/pages/admin/lib/supabase";

/**
 * COMPLIANCE-MODULE section 2 (owner 2026-12-23): the public policy link /policies/<slug>. It always opens the current approved version;
 * a retired policy says it is no longer in use and links its replacement. Nothing else about the policy is shown.
 */
type PublicPolicy = { found: boolean; title?: string; state?: "current" | "retired" | "none"; version?: number; approvedOn?: string; path?: string; fileName?: string; mime?: string;
  replacement?: { title: string; slug: string } | null };
const fmt = (d?: string) => d ? new Date(`${d}T00:00:00`).toLocaleDateString("en-AU", { day: "numeric", month: "short", year: "numeric" }) : "";

export default function PolicyPublicPage() {
  const { slug = "" } = useParams();
  const [p, setP] = useState<PublicPolicy | null>(null);
  const [url, setUrl] = useState<string | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    let live = true; setP(null); setUrl(null); setError("");
    void (async () => {
      const { data, error: e } = await supabase.rpc("compliance_policy_public", { p_slug: slug });
      if (!live) return;
      if (e) { setError("This policy could not be opened. Please try again."); return; }
      const r = data as PublicPolicy; setP(r);
      if (r.state === "current" && r.path) setUrl(supabase.storage.from("compliance-policies-public").getPublicUrl(r.path).data.publicUrl);
    })();
    return () => { live = false; };
  }, [slug]);
  const A = "font-semibold text-primary-700 underline";
  const H = (title?: string) => <h1 className="font-heading text-2xl font-bold text-foreground-950">{title}</h1>;
  // rule-policy: technical compliance-module 2026-12-23 owner (COMPLIANCE-MODULE): what the public policy link shows for each case; no configurable value.
  let body;
  // rule-policy: technical compliance-module 2026-12-23 owner (COMPLIANCE-MODULE): an error with a way to try again; no configurable value.
  if (error) body = <p role="alert" className="rounded-lg bg-red-50 p-4 text-sm text-red-700">{error}</p>;
  else if (!p) body = <LoadingState variant="panel" label="Opening the policy" />;
  // rule-policy: technical compliance-module 2026-12-23 owner (COMPLIANCE-MODULE): an unknown address points to the policies list; no configurable value.
  else if (!p.found) body = <>{H("Policy not found")}<p className="text-foreground-700">See all policies on <Link to="/forms-policies" className={A}>Forms and policies</Link>.</p></>;
  // rule-policy: technical compliance-module 2026-12-23 owner (COMPLIANCE-MODULE): a retired policy says it is no longer in use, with its replacement; no configurable value.
  else if (p.state === "retired") body = <>{H(p.title)}<p className="rounded-lg bg-background-100 p-4 text-foreground-800" data-testid="policy-public-retired">This policy is no longer in use.{p.replacement ? <> It is replaced by <Link to={`/policies/${p.replacement.slug}`} className={A}>{p.replacement.title}</Link>.</> : null}</p></>;
  // rule-policy: technical compliance-module 2026-12-23 owner (COMPLIANCE-MODULE): a policy with no approved version yet; no configurable value.
  else if (p.state === "none") body = <>{H(p.title)}<p className="text-foreground-700">This policy is being updated. See <Link to="/forms-policies" className={A}>Forms and policies</Link> {brandText("or contact SLIT.")}</p></>;
  else {
    const file = !url ? <LoadingState variant="panel" label="Opening the policy" />
      // rule-policy: technical compliance-module 2026-12-23 owner (COMPLIANCE-MODULE): a PDF is shown on the page, a Word file is downloaded; no configurable value.
      : p.mime === "application/pdf" ? <div className="rounded-lg border border-background-200 bg-background-100 p-2"><PdfPages source={url} maxWidth={860} /></div>
      : <p className="text-foreground-700">Use Download to open this policy.</p>;
    body = <><div className="flex flex-wrap items-end justify-between gap-3"><div>{H(p.title)}<p className="text-sm text-foreground-600">Version {p.version}, approved {fmt(p.approvedOn)}</p></div>
      {url ? <a href={url} download={p.fileName} className="rounded-lg bg-primary-600 px-4 py-2 text-sm font-semibold text-white" data-testid="policy-public-download">Download</a> : null}</div>{file}</>;
  }
  return <main className="mx-auto max-w-4xl space-y-4 px-4 py-10" data-testid="policy-public">{body}</main>;
}
