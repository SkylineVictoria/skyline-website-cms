import { brandText } from "@/lib/brandText";
import { useAdminData } from "@/pages/admin/lib/storeContext";
import { Button, Card, Field, PageHeader, TextInput } from "@/pages/admin/components/ui";
import { useToast } from "@/pages/admin/components/toastContext";
import type { AdminSettings } from "@/pages/admin/lib/types";
import { HistoryButton } from "@/pages/admin/components/workflow";
import DraftStatus from "@/pages/admin/components/DraftStatus";
import { useDraft } from "@/pages/admin/lib/useDraft";
import CalendlyCard from "@/pages/admin/components/CalendlyCard";
import { calendlyUrlProblem } from "@/lib/calendly";
import { ruleNumber } from "@/lib/businessRules";
import SearchableSelect from "@/components/ui/SearchableSelect";
import { PhoneInput } from "@/components/feature/applicationInputs";
import { formatPhone, normalizePhone, phoneProblem } from "../../../supabase/functions/_shared/validation/phone";

export default function ContactPage() {
  const { data, update, logActivity, recordRevision } = useAdminData();
  const { push } = useToast();
  const draftApi = useDraft<AdminSettings>("contact", "contact", data.settings);
  const draft = draftApi.value;
  const setDraft = draftApi.setValue;

  const set = <K extends keyof AdminSettings>(key: K, value: AdminSettings[K]) =>
    setDraft((d) => ({ ...d, [key]: value }));

  const save = () => {
    const problem = calendlyUrlProblem(draft.calendlyUrl ?? "");
    if (problem) { push(problem, "error"); return; }
    const phoneIssue = phoneProblem(draft.phone ?? "");
    if (phoneIssue) { push(`Main phone: ${phoneIssue}`, "error"); return; }
    update((d) => ({ ...d, settings: draft }));
    draftApi.markSaved();
    recordRevision({ entity: "contact", entityId: "contact", title: "Contact Information", action: "Saved draft", status: "Draft", snapshot: draft });
    logActivity("Updated", "Contact information", "Contact");
    push("Contact information saved");
  };

  return (
    <div>
      <PageHeader
        title="Contact Information"
        description="Phone, email and address shown in the header, footer, contact page and structured data, and the Calendly link for booking a call."
        breadcrumb="Global"
        actions={
          <div className="flex flex-wrap items-center gap-3">
            <DraftStatus draft={draftApi} />
            <HistoryButton entity="contact" entityId="contact" title="Contact Information" onRestore={(snap) => setDraft(snap as AdminSettings)} />
            <Button icon="ri-save-line" onClick={save}>Save changes</Button>
          </div>
        }
      />

      <div className="grid grid-cols-1 gap-5 xl:grid-cols-2">
        <Card className="p-5">
          <h2 className="mb-4 font-heading text-base font-semibold text-foreground-950">Contact details</h2>
          <div className="space-y-4">
            <Field label="Main phone">
              {/* DELIBERATE EXCEPTION to E.164 storage (owner 2026-11-30, docs/SUPABASE.md "Phone numbers"): the shared phone field checks the
                  number, but it is kept as printed ("03 9125 1661"), because emails, letters and the NAT file
                  built in the database print this value as stored. */}
              <PhoneInput id="contact-main-phone" name="phone" value={draft.phone ?? ""}
                onChange={(next) => { const e164 = normalizePhone(next); set("phone", e164 && !phoneProblem(next) ? formatPhone(e164) : next); }} />
            </Field>
            <Field label="General enquiries email">
              <TextInput value={draft.email} onChange={(e) => set("email", e.target.value)} />
            </Field>
            <Field label="Admissions email">
              <TextInput value={draft.admissionsEmail} onChange={(e) => set("admissionsEmail", e.target.value)} />
            </Field>
            <Field label="Street address">
              <TextInput value={draft.address} onChange={(e) => set("address", e.target.value)} />
            </Field>
          </div>
        </Card>

        <Card className="p-5">
          <h2 className="mb-4 font-heading text-base font-semibold text-foreground-950">Map preview</h2>
          <div className="h-56 w-full overflow-hidden rounded-md border border-background-200">
            <iframe
              title="Location map"
              src={`https://maps.google.com/maps?q=${encodeURIComponent(draft.address)}&t=m&z=14&output=embed&iwloc=near`}
              className="h-full w-full"
            />
          </div>
          <p className="mt-3 text-xs text-foreground-500">
            The map updates automatically from the address above.
          </p>
        </Card>
      </div>

      <Card className="mt-5 p-5" data-testid="offer-letter-settings">
        <h2 className="mb-1 font-heading text-base font-semibold text-foreground-950">Offer letters</h2>
        <p className="mb-4 text-sm text-foreground-600">Printed by the offer letter variables of the Institute group, and how dates and the offer's validity are written.</p>
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          <Field label="Legal name" hint={brandText("Printed in letter footers, e.g. INDOPACIFIC GLOBAL PTY LTD T/A Skyline Institute of Technology (SLIT)")}>
            <TextInput value={draft.legalName ?? ""} maxLength={200} onChange={(e) => set("legalName", e.target.value)} data-testid="settings-legal-name" />
          </Field>
          <Field label="ABN" hint="11 digits, spaces allowed">
            <TextInput value={draft.abn ?? ""} maxLength={14} onChange={(e) => set("abn", e.target.value)} data-testid="settings-abn" />
          </Field>
          <Field label="Website">
            <TextInput value={draft.website ?? ""} placeholder="https://" onChange={(e) => set("website", e.target.value)} data-testid="settings-website" />
          </Field>
          {/* Business Rules admissions.offer_validity_days: set on Administration › Business Rules; shown here read-only. */}
          <Field label="Offer valid for (days)" hint="Offer valid until = the day the letter is issued + this many days. Change it on Administration › Business Rules.">
            <TextInput type="number" value={ruleNumber("admissions.offer_validity_days", draft.offerValidityDays ?? 30)} readOnly disabled data-testid="settings-offer-validity" />
          </Field>
          <Field label="Date format in letters">
            <SearchableSelect value={draft.letterDateFormat ?? "DD/MM/YYYY"} onChange={(e) => set("letterDateFormat", e.target.value as AdminSettings["letterDateFormat"])}
              className="h-10 w-full rounded-md border border-background-300 bg-background-50 px-3 text-sm">
              <option value="DD/MM/YYYY">DD/MM/YYYY (31/01/2027)</option>
              <option value="D Month YYYY">D Month YYYY (31 January 2027)</option>
              <option value="DD Mon YYYY">DD Mon YYYY (31 Jan 2027)</option>
            </SearchableSelect>
          </Field>
        </div>
      </Card>

      {/* WEBSITE-CMS-2 (owner 2027-01-02): the campus map the website shows is an address kept here, not in the code. */}
      {/* // rule-policy: technical website-cms-2 2027-01-02 owner (WEBSITE-CMS-2): the map address field of the CMS; the website shows no map while it is blank; no configurable value. */}
      <Card className="mt-5">
        <Field label="Campus map (embed address)" hint="The address of the map shown in Contact details sections, starting with https://. In Google Maps: Share, Embed a map, and copy the address inside src. Leave blank to show no map.">
          <TextInput value={draft.mapEmbedSrc ?? ""} onChange={(e) => set("mapEmbedSrc", e.target.value.trim())} placeholder="https://www.google.com/maps/embed?..." data-testid="contact-map" />
        </Field>
      </Card>

      <div className="mt-5">
        <CalendlyCard url={draft.calendlyUrl ?? ""} onUrlChange={(value) => set("calendlyUrl", value)} />
      </div>

      <div className="mt-5 flex justify-end">
        <Button icon="ri-save-line" onClick={save}>
          Save changes
        </Button>
      </div>
    </div>
  );
}