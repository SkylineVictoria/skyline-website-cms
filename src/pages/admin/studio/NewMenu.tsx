// NEW-MENU (owner 2026-12-28: "new should be drop down Create with AI wizard, upload new"): the New button opens a short menu.
// rule-policy: technical upload-new 2026-12-28 owner (UPLOAD-NEW): the New menu; Upload new only for pictures; display only, no configurable value.
import { useState } from "react";
import { useCloseOutside } from "@/hooks/useCloseOutside";
import { UPLOAD_KINDS, type StudioKind } from "@/lib/studioApi";

// rule-policy: technical logo-wizard 2026-12-28 owner (LOGO-WIZARD): logo wizard, asset library and upload screens; display and steps the server enforces, no configurable value.
export default function NewMenu({ kinds, onWizard, onUpload, onBlankForm, onImportForm, label = "New" }: { kinds: StudioKind[]; onWizard: () => void; onUpload: (kinds: StudioKind[]) => void; onBlankForm?: () => void; onImportForm?: () => void; label?: string }) {
  const [open, setOpen] = useState(false);
  const box = useCloseOutside(open, () => setOpen(false));
  const pictures = kinds.filter((k) => UPLOAD_KINDS.includes(k));
  return <div className="relative" ref={box}>
    <button type="button" className="inline-flex items-center gap-1.5 rounded-md bg-primary-600 px-3 py-1.5 text-sm font-semibold text-white hover:bg-primary-700" onClick={() => setOpen(!open)} aria-expanded={open} data-testid="studio-new">
      <i className="ri-add-line" aria-hidden="true" />{label}<i className="ri-arrow-down-s-line" aria-hidden="true" /></button>
    {open ? <div className="absolute right-0 z-30 mt-1 w-64 overflow-hidden rounded-lg border border-background-200 bg-white text-sm shadow-lg" data-testid="studio-new-menu">
      {/* Form Builder entry points reuse the existing fill-in form draft. rules-register: none navigation and labels only */}
      {onBlankForm ? <button type="button" className="flex w-full items-start gap-2 px-3 py-2.5 text-left hover:bg-background-50" onClick={() => { setOpen(false); onBlankForm(); }} data-testid="studio-new-blank-form">
        <i className="ri-survey-line mt-0.5 text-primary-700" aria-hidden="true" /><span><span className="block font-medium">Create blank interactive form</span><span className="block text-xs text-foreground-500">Add questions, conditions and publish</span></span></button> : null}
      {onImportForm ? <button type="button" className="flex w-full items-start gap-2 border-t border-background-100 px-3 py-2.5 text-left hover:bg-background-50" onClick={() => { setOpen(false); onImportForm(); }} data-testid="studio-new-import-form">
        <i className="ri-upload-2-line mt-0.5 text-foreground-600" aria-hidden="true" /><span><span className="block font-medium">Import an existing PDF or Word form</span><span className="block text-xs text-foreground-500">Read questions from a PDF or Word file</span></span></button> : null}
      <button type="button" className={`flex w-full items-start gap-2 px-3 py-2.5 text-left hover:bg-background-50 ${onBlankForm ? "border-t border-background-100" : ""}`} onClick={() => { setOpen(false); onWizard(); }} data-testid="studio-new-wizard">
        <i className="ri-sparkling-2-line mt-0.5 text-purple-700" aria-hidden="true" /><span><span className="block font-medium">{onBlankForm ? "Create document-style form with AI" : "Create with AI wizard"}</span><span className="block text-xs text-foreground-500">{onBlankForm ? "Draft wording and letterhead" : "Step by step, with AI suggestions"}</span></span></button>
      {pictures.length ? <button type="button" className="flex w-full items-start gap-2 border-t border-background-100 px-3 py-2.5 text-left hover:bg-background-50" onClick={() => { setOpen(false); onUpload(pictures); }} data-testid="studio-new-upload">
        <i className="ri-upload-2-line mt-0.5 text-foreground-600" aria-hidden="true" /><span><span className="block font-medium">Upload new</span><span className="block text-xs text-foreground-500">A picture from your computer</span></span></button> : null}
    </div> : null}
  </div>;
}
