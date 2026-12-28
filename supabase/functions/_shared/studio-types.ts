// STUDIO-REMAINING (owner 2026-12-26): the plain shapes of Document Studio, shared by the screens and the server (no imports).
// rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): the shapes of Document Studio items and versions; no configurable value.
export type StudioKind = "logo" | "image" | "signature" | "brand_colour" | "font" | "header" | "footer" | "letterhead" | "page_layout"
  | "body" | "policy" | "clause" | "declaration" | "signature_block" | "form_component" | "email_component"
  | "document_template" | "form_template" | "email_template" | "brand_kit" | "language_profile";
// rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): Document Studio and folder screens (display and steps the server enforces); no configurable value.
export type VersionState = "draft" | "in_review" | "approved" | "rejected" | "published";
// rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): Document Studio and folder screens (display and steps the server enforces); no configurable value.
export type ReleaseClass = "major" | "minor" | "patch";
// rule-policy: technical studio-relations 2026-12-26 owner (STUDIO-RELATIONS): relationships, defaults and change sets as the server enforces them; no configurable value.
/** How a link follows its component: inherit the default of its kind, follow the selected item, or pin this version. */
export type RefMode = "inherit" | "follow" | "pin";
export interface Ref { item: string; version: string; mode?: RefMode }
export interface PageSettings {
  size: "A4" | "Letter" | "Legal"; orientation: "portrait" | "landscape";
  margins: { top: number; right: number; bottom: number; left: number };
  header_space?: number; footer_space?: number;
  numbering?: { show: boolean; format: string };
  first_page?: { header: boolean; footer: boolean }; later_pages?: { header: boolean; footer: boolean };
}
export interface StudioContent {
  html?: string;
  file?: { path: string; mime: string; size: number; name: string };
  /** brand colours: the list; a letterhead: the linked brand colours. */
  colours?: Array<{ name: string; hex: string }> | Ref;
  family?: string; fallback?: string;
  page?: PageSettings;
  logo?: Ref; header?: Ref; footer?: Ref; font?: Ref;
  /** brand kit: its letterhead and language profile */
  letterhead?: Ref; language?: Ref | string;
  /** language profile */
  tone?: string; date_format?: string; currency?: string; terms?: Array<{ use: string; avoid?: string }>;
}
export interface StudioItem {
  // rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): Document Studio and folder screens (display and steps the server enforces); no configurable value.
  id: string; kind: StudioKind; name: string; description: string; status: "active" | "retired"; copied_from_version: string | null;
  release_class: ReleaseClass | null; checked_out_by: string | null; checked_out_at: string | null; working_from: string | null;
  working_content: StudioContent | null; created_by: string | null; created_at: string;
  /** STUDIO-RELATIONS: the organisation default of its kind (filled in from the Default Registry when Studio loads). */
  is_default?: boolean;
  department?: string; doc_type?: string;
}
export interface StudioVersion {
  /** The kind of its item (studio_versions.kind). */
  kind?: StudioKind;
  id: string; item_id: string; major: number; minor: number; patch: number; revision: number; state: VersionState; content: StudioContent;
  change_note: string; release_class: string | null; based_on: string | null; effective_from: string | null; review_note: string;
  reviewed_by: string | null; reviewed_at: string | null; created_by: string | null; created_at: string;
}
