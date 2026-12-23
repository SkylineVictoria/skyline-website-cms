import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import PdfPages from "@/components/signing/PdfPages";
import Drawer from "@/components/ui/Drawer";
import { Badge, Button } from "@/pages/admin/components/ui";
import { CERTIFICATE_LAYOUTS, type CertUnit } from "@/lib/certificatePdf";
import { certificatePdf, draftOfCertificate, listCertificateTemplates, type CertificateTemplate } from "@/lib/certificateTemplates";
import { CertificateTemplateEditor } from "@/pages/admin/components/CertificateTemplatesCard";

/**
 * CERT-CHOOSE (owner 2026-12-22: "Allow me to select certificate like flyer which gives user control to create proper cert"): before a
 * Certificate / Statement of Attainment is issued, the person picks one of the certificate designs (the default is preselected), sees the
 * student's real certificate and record of results (watermarked PREVIEW: the number and verification code are given at issue), can change
 * the design, then issues it. The official PDF is stored with the chosen design. The facts come from the student's results, never typed.
 */
export interface IssueSubject {
  studentName: string; courseCode: string; courseName: string; kind: "certificate" | "statement";
  /** The units the document will list (a statement lists the achieved ones only). */
  units: CertUnit[];
}

export default function IssueCertificateDrawer({ subject: given, title, issueLabel, onClose, onIssue, sample, listedOn }: {
  subject: IssueSubject; title: string; issueLabel: string; onClose: () => void;
  /** Issues with the chosen design; resolves to a message (or throws one). Left out: preview only (Preview designs). */
  onIssue?: (templateId: string, units: string[]) => Promise<void>;
  /** STATEMENT-UNITS: the student's current statements that already list a unit, by unit code. */
  listedOn?: Record<string, string[]>;
  /** CERT-DESIGN-PREVIEW: a made-up student (watermarked SPECIMEN), for looking at the designs before anyone is ready. */
  sample?: boolean;
}) {
  // STATEMENT-UNITS (owner 2026-12-22): a statement lists the achieved units ticked here (all to begin with); a certificate always lists every unit.
  // rule-policy: technical statement-units 2026-12-22 owner (STATEMENT-UNITS): the choice is for statements only, as the database checks; no configurable value.
  const choosing = given.kind === "statement" && !!onIssue;
  const [left, setLeft] = useState<string[]>([]);
  const subject = useMemo(() => (choosing ? { ...given, units: given.units.filter((u) => !left.includes(u.code)) } : given), [given, choosing, left]);
  const step = choosing ? 1 : 0;
  const choose = (next: string[]) => { setLeft(next); setError(""); };
  const [templates, setTemplates] = useState<CertificateTemplate[] | null>(null);
  const [selected, setSelected] = useState("");
  const [url, setUrl] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState<CertificateTemplate | null>(null);
  const urlRef = useRef("");
  const load = useCallback(async (pick?: string) => {
    try {
      const list = await listCertificateTemplates();
      setTemplates(list);
      // rule-policy: technical cert-choose 2026-12-22 owner (CERT-CHOOSE): part of the rule recorded in fixedRules.ts; no configurable value.
      setSelected((old) => pick ?? (list.some((t) => t.id === old) ? old : (list.find((t) => t.is_default) ?? list[0])?.id ?? ""));
    } catch (e) { setError(e instanceof Error ? e.message : "The certificate designs could not be loaded."); setTemplates([]); }
  }, []);
  useEffect(() => { void load(); }, [load]);
  const current = templates?.find((t) => t.id === selected) ?? null;
  // The preview is rebuilt only when the student's details or the design change (callers pass a new object on every render).
  const subjectKey = JSON.stringify(subject);

  useEffect(() => {
    if (!current || !subject.units.length) return;
    let live = true;
    certificatePdf({
      kind: subject.kind, certificateNo: "Given when issued", studentName: subject.studentName, studentId: null,
      courseCode: subject.courseCode, courseName: subject.courseName, units: subject.units, issuedAt: new Date().toISOString(),
      verifyUrl: `${window.location.origin}/verify`, verifyCode: "Given when issued", specimen: true, watermark: sample ? "Specimen" : "Preview",
    }, draftOfCertificate(current)).then((bytes) => {
      if (!live) return;
      const next = URL.createObjectURL(new Blob([bytes as unknown as ArrayBuffer], { type: "application/pdf" }));
      if (urlRef.current) URL.revokeObjectURL(urlRef.current);
      urlRef.current = next; setUrl(next);
    }, (e) => { if (live) setError(e instanceof Error ? e.message : "The preview could not be made."); });
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- subject is compared by its content (subjectKey)
  }, [current, subjectKey, sample]);
  useEffect(() => () => { if (urlRef.current) URL.revokeObjectURL(urlRef.current); }, []);

  // rule-policy: technical cert-choose 2026-12-22 owner (CERT-CHOOSE): a certificate is issued only with a design that names its signatory; no configurable value.
  const blocked = !subject.units.length ? "Tick at least one unit." : !current ? "Choose a design." : !current.signer_name ? "This design has no signatory yet: press Edit design and fill in Signed by." : "";
  const issue = async () => {
    if (!current || blocked || !onIssue) return;
    setBusy(true); setError("");
    try { await onIssue(current.id, subject.units.map((u) => u.code)); } catch (e) { setError(e instanceof Error ? e.message : "It could not be issued."); setBusy(false); }
  };

  return <Drawer title={title} onClose={onClose} width="full" testId="issue-certificate-drawer"
    actions={onIssue ? <Button size="sm" disabled={busy || !!blocked} onClick={() => void issue()}>{busy ? "Issuing…" : issueLabel}</Button> : undefined}>
    <div className="grid gap-5 lg:grid-cols-[20rem_1fr]">
      <div className="space-y-3 text-sm">
        {error ? <p role="alert" className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-red-800">{error}</p> : null}
        <div className="rounded-md border border-background-200 bg-background-50 p-3">
          <p className="font-semibold text-foreground-900">{subject.studentName}</p>
          <p className="text-xs text-foreground-600">{subject.courseCode} {subject.courseName} · {subject.units.length} unit{subject.units.length === 1 ? "" : "s"}</p>
          <p className="mt-1 text-xs text-foreground-500">{sample ? "A made-up student on this course's units, to compare the designs. Real certificates use the student's own results." : "These details come from the student's results and cannot be typed over. The number and verification code are given when you issue."}</p>
        </div>
        {choosing ? <fieldset data-testid="statement-units">
          <legend className="font-semibold text-foreground-800">1. Choose the units</legend>
          {given.units.length > 1 ? <div className="mt-1 flex gap-3 text-xs font-semibold text-primary-700">
            <button type="button" className="hover:underline" onClick={() => choose([])}>All</button>
            <button type="button" className="hover:underline" onClick={() => choose(given.units.map((u) => u.code))}>None</button></div> : null}
          <div className="mt-1 max-h-72 space-y-1 overflow-y-auto rounded-md border border-background-200 p-2">{given.units.map((u) => <label key={u.code} className="flex cursor-pointer gap-2 py-0.5">
            <input type="checkbox" className="mt-0.5" checked={!left.includes(u.code)} disabled={busy} onChange={(e) => choose(e.target.checked ? left.filter((x) => x !== u.code) : [...left, u.code])} />
            <span className="min-w-0 text-xs"><span className="font-semibold text-foreground-900">{u.code}</span> {u.name}
              {listedOn?.[u.code]?.length ? <span className="block text-foreground-500">Already on {listedOn[u.code].join(", ")}</span> : null}</span></label>)}</div>
          <p className="mt-1 text-xs text-foreground-600">Earlier statements stay valid.</p>
        </fieldset> : null}
        <p className="font-semibold text-foreground-800">{1 + step}. Design</p>
        {templates === null ? <p className="text-foreground-500">Loading…</p> : !templates.length ? <p className="text-foreground-500">No certificate designs yet (More › Certificate designs).</p>
          : <DesignPicker templates={templates} selected={selected} onSelect={setSelected} />}
        <Button size="sm" variant="outline" disabled={!current} onClick={() => current && setEditing(current)}>Edit design</Button>
        {onIssue ? <><p className="font-semibold text-foreground-800">{2 + step}. Issue</p>
        {/* // rule-policy: technical cert-design-preview 2026-12-22 owner (CERT-DESIGN-PREVIEW): display only, no configurable value. */}
        <p className="text-xs text-foreground-600">{blocked || `Press “${issueLabel}”. The official PDF is stored with “${current?.name ?? ""}” and can be downloaded or shared from the certificate.`}</p></> : null}
      </div>
      <div className="flex min-h-[75vh] flex-col">
        {/* // rule-policy: technical cert-student-preview 2026-12-22 owner (CERT-STUDENT-PREVIEW): display only, recorded in fixedRules.ts; no configurable value. */}
        {url ? <div><a href={url} download={`${subject.courseCode}-${(current?.name ?? "design").replace(/[^A-Za-z0-9-]+/g, "-")}-preview.pdf`} data-testid="certificate-preview-download" className="mb-2 inline-flex items-center gap-1 rounded-md border border-primary-600 px-3 py-1.5 text-xs font-semibold text-primary-700 hover:bg-primary-50"><i className="ri-download-2-line" aria-hidden="true" />Download this PDF</a><div data-testid="certificate-preview-pages" className="space-y-3 rounded-lg border border-background-200 bg-background-100 p-2"><PdfPages source={url} maxWidth={900} /></div></div> : <p className="text-sm text-foreground-500">Making the preview…</p>}
      </div>
    </div>
    {editing ? <CertificateTemplateEditor template={editing} layer="z-50" onClose={() => setEditing(null)} onSaved={() => { const id = editing.id; setEditing(null); void load(id); }} /> : null}
  </Drawer>;
}

/** CERT-ONE-SCREEN (owner 2026-12-23): the design is chosen only here and for a new official copy: the default is preselected and shown
 * by name, with a small "Change design" link that opens the list. */
export function DesignPicker({ templates, selected, onSelect }: { templates: CertificateTemplate[]; selected: string; onSelect: (id: string) => void }) {
  const [open, setOpen] = useState(false);
  const current = templates.find((t) => t.id === selected);
  // rule-policy: technical cert-one-screen 2026-12-23 owner (CERT-ONE-SCREEN): the default design is preselected; "Change design" shows the others; no configurable value.
  if (!open) return <p className="text-sm text-foreground-800" data-testid="design-picker">{current?.name ?? "No design"}{current?.is_default ? " (default)" : ""}
    {templates.length > 1 ? <button type="button" data-testid="change-design" className="ml-2 text-xs font-semibold text-primary-700 hover:underline" onClick={() => setOpen(true)}>Change design</button> : null}</p>;
  return <div className="grid gap-2" data-testid="design-picker">{templates.map((t) => (
    <label key={t.id} data-testid="issue-design" className={"flex cursor-pointer gap-2 rounded-md border px-3 py-2 " + (t.id === selected ? "border-primary-500 bg-primary-50" : "border-background-200")}>
      <input type="radio" name="issue-design" checked={t.id === selected} onChange={() => onSelect(t.id)} />
      <span className="min-w-0"><span className="font-semibold text-foreground-900">{t.name}</span>
        {/* // rule-policy: technical cert-one-screen 2026-12-23 owner (CERT-ONE-SCREEN): certificate screens, steps and display; no configurable value. */}
        {t.is_default ? <span className="ml-1.5 align-middle"><Badge tone="success">Default</Badge></span> : null}
        <span className="block text-xs text-foreground-600">{CERTIFICATE_LAYOUTS.find((l) => l.id === t.layout)?.label}{t.signer_name ? ` · signed by ${t.signer_name}` : " · no signatory yet"}</span></span>
    </label>))}</div>;
}
