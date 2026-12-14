// OFFER-TUITION (owner 2026-12-14): the business's default scholarship (name + amount), pre-filled on offer letters for its students as its
// own line; staff may lower or remove it on an offer (a bigger amount goes to the CEO). Set by the CEO or a user the CEO allowed
// ("Scholarships & promo codes"); others see it read-only. agency_scholarship_admin checks the role and logs every change.
import { useEffect, useState } from "react";
import { Button, Card } from "@/pages/admin/components/ui";
import { useDataChanged } from "@/lib/liveData";
import { centsToDollars } from "@/lib/financeAdmin";
import { agencyScholarship, dollarsToCents, setAgencyScholarship, type AgencyScholarship } from "@/lib/offerTuition";

export default function AgencyScholarshipCard({ agencyId }: { agencyId: string }) {
  const [data, setData] = useState<AgencyScholarship | null>(null);
  const [name, setName] = useState(""); const [amount, setAmount] = useState("");
  const [editing, setEditing] = useState(false); const [busy, setBusy] = useState(false); const [error, setError] = useState("");
  const load = () => void agencyScholarship(agencyId).then(setData, () => setData(null));
  useEffect(load, [agencyId]);
  useDataChanged(load);
  if (!data) return null;
  const cents = amount.trim() ? dollarsToCents(amount) : null;
  const clearing = !name.trim() && !amount.trim();
  const block = clearing ? null : !name.trim() ? "Enter the scholarship name." : !cents ? "Enter the amount in dollars." : null;
  const save = async () => {
    setBusy(true); setError("");
    try { setData(await setAgencyScholarship(agencyId, clearing ? null : name.trim(), clearing ? null : cents)); setEditing(false); }
    catch (e) { setError(e instanceof Error ? e.message : "Not saved."); }
    finally { setBusy(false); }
  };
  const input = "w-full rounded-lg border border-background-300 bg-background-50 px-2 py-1.5 text-sm";
  return <Card className="mt-6 p-4">
    <div className="space-y-2" data-testid="agency-scholarship">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm font-semibold text-foreground-950">Default scholarship on offer letters</p>
        {!editing ? <Button size="sm" variant="outline" disabled={!data.canEdit} title={!data.canEdit ? "Only the CEO, or a user the CEO allowed (Scholarships & promo codes), sets it" : undefined}
          onClick={() => { setName(data.name ?? ""); setAmount(data.amountCents ? String(data.amountCents / 100) : ""); setEditing(true); setError(""); }} data-testid="agency-scholarship-edit">
          {data.amountCents ? "Change" : "Set a default scholarship"}</Button> : null}
      </div>
      {!editing ? (data.amountCents
        ? <p className="text-sm text-foreground-800" data-testid="agency-scholarship-value">{data.name}: {centsToDollars(data.amountCents)} off the tuition, pre-filled on this business's offers.
            {data.setBy ? <span className="block text-xs text-foreground-500">Set by {data.setBy}</span> : null}</p>
        : <p className="text-sm text-foreground-600">None: offers for this business's students start at the standard tuition.</p>) : (
        <div className="grid gap-2 sm:grid-cols-[1fr_10rem_auto] sm:items-end">
          <label className="text-xs text-foreground-700">Scholarship name<input className={input} value={name} onChange={(e) => setName(e.target.value)} data-testid="agency-scholarship-name" /></label>
          <label className="text-xs text-foreground-700">Amount ($)<input className={input} inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} data-testid="agency-scholarship-amount" /></label>
          <div className="flex gap-2">
            <Button size="sm" onClick={() => void save()} disabled={Boolean(block) || busy} title={block ?? undefined} data-testid="agency-scholarship-save">{busy ? "Saving…" : clearing ? "Remove" : "Save"}</Button>
            <Button size="sm" variant="ghost" onClick={() => setEditing(false)}>Cancel</Button>
          </div>
          <p className="text-xs text-foreground-500 sm:col-span-3">Clear both to remove it. Offers already sent keep their tuition.</p>
        </div>)}
      {error ? <p role="alert" className="text-sm text-red-700">{error}</p> : null}
    </div>
  </Card>;
}
