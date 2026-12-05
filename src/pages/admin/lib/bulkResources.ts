import { supabase } from "./supabase";

export const bulkBucket = "lms-bulk-resources";
export const categories = ["learning", "assessment", "self_assessment", "assessor"] as const;
export type Category = typeof categories[number];
export const categoryLabels: Record<Category, string> = {
  learning: "Learning Materials", assessment: "Assessments", self_assessment: "Self-Assessment", assessor: "Assessor Resources",
};
export const accessLabels = { student_staff: "Student & Staff", staff: "Staff", assessor: "Assessor only" };
export type Audience = keyof typeof accessLabels;
export type BulkPolicy = {
  max_mib: number; max_files: number; confidence: number; formats: string[];
  default_audience: Audience; duplicates: "review" | "skip_identical"; allow_publication: boolean; confirm_each: boolean;
} & Record<`${Category}_label`, string>;
export type ImportJob = { id: string; unit_hint: string | null; created_at: string; created_by: string };
export type UnitOption = { id: string; course_id: string; code: string; name: string };
export type CourseOption = { id: string; code: string; name: string };
export type ImportFile = {
  id: string; name: string; source_path: string; object_path: string; bytes: number; extension: string;
  state: "uploading" | "queued" | "processing" | "extracted" | "review" | "failed" | "excluded" | "imported" | "rejected";
  result: null | {
    title: string; category: Category; confidence: number; courseCode: string | null; unitCode: string | null;
    confidentiality: "student_safe" | "assessor_only" | "mixed" | "unknown"; explanation: string; documentType: string;
    qualification: string | null; intendedAudience: string; assessmentPurpose: string | null; evidence: string;
    /** False: not a unit resource (invoice, form, photo, unreadable…); the file is rejected and never filed. */
    isUnitResource?: boolean; rejectionReason?: string | null;
  };
  matches?: UnitOption[];
  related?: { id: string; unit_id: string; title: string; identical: boolean }[];
  /** UPLOAD-REVIEW: the folder the owner's rules suggest, the default units (ticked in the review table) and where identical copies are. */
  suggestion?: Suggestion | null;
  targets?: string[];
  identical?: { unit_id: string; where: string }[];
  usage?: { estimated_usd: number | null; input: number; output: number } | null;
  failure: string | null;
};
export type Resource = { id: string; unit_id: string; title: string; category: Category; audience: Audience; published_at: string | null;
  path: string; name: string; bytes: number; previous_id: string | null; assessment_id: string | null; security_hold: boolean; check?: boolean;
  /** CONFIRM-CATEGORY: the file was read as assessor-only content (no Confirm category). */
  assessor_only?: boolean };

/** UPLOAD-REVIEW (owner, 2026-12-04): the folder rules' answer for one file (lms_bulk_suggest). check: not sure, look at it;
 *  studentSafe: it may be shown to students (Learning Materials or Self-Assessment without assessor-only content). */
export type Suggestion = { category: Category; check: boolean; reason: string; studentSafe: boolean;
  /** UPLOAD-AUTO-PUBLISH: assessor-only content (never students); mixed: may hold assessor content (hidden until a person shows it). */
  assessorOnly?: boolean; mixed?: boolean };
/** Only Learning Materials and Self-Assessment are ever shown to students (never Assessments or Assessor Resources). */
export const studentFolder = (category: Category) => category === "learning" || category === "self_assessment";
/** The rules' suggestions for the plain uploader (file names or ZIP paths, in order). */
export async function suggestNames(paths: string[]): Promise<Suggestion[]> {
  if (!paths.length) return [];
  const result = await supabase.rpc("lms_bulk_suggest_names", { p_names: paths });
  if (result.error) throw new Error(result.error.message);
  return result.data as Suggestion[];
}
/** What a student sees of a filed resource, as a label for the unit's list. */
/** UPLOAD-AUTO-PUBLISH (owner, 2026-12-04): every saved file is live; Learning Materials / Self-Assessment for students and staff unless
 *  hidden, Assessments and Assessor Resources for trainers and assessors only. An earlier version is no longer shown to anyone but admins. */
export function visibilityOf(resource: Pick<Resource, "audience" | "published_at" | "category">): { text: string; tone: string; visible: boolean } {
  const grey = "bg-background-200 text-foreground-800";
  if (!resource.published_at) return { text: "Earlier version", tone: grey, visible: false };
  if (!studentFolder(resource.category) || resource.audience === "assessor") return { text: "Trainers and assessors only", tone: grey, visible: false };
  if (resource.audience === "student_staff") return { text: "Visible to students", tone: "bg-green-100 text-green-900", visible: true };
  return { text: "Hidden from students", tone: grey, visible: false };
}

/** Still with the AI reader (uploading, waiting, being read or a ZIP being unpacked). */
export const inProgress = (file: ImportFile) => ["uploading", "queued", "processing"].includes(file.state);
export const relativePath = (file: File) => file.webkitRelativePath || file.name;
/** Within the published upload policy (lms.bulk_formats, lms.bulk_max_mib). */
export const fitsPolicy = (file: File, policy: BulkPolicy) => {
  const extension = file.name.split(".").at(-1)?.toLowerCase() ?? "";
  // rule-policy: business lms.bulk_max_mib Allowed formats and the per-file size come from the published upload settings.
  return policy.formats.includes(extension) && file.size > 0 && file.size <= policy.max_mib * 1048576;
};

/** Sends an import's files to storage, three at a time, and marks each uploaded so the AI reader takes it. */
export async function sendImportFiles(job: string, assignments: { row: ImportFile; file: File }[], resume: boolean,
  onSent: () => void, onError: (message: string) => void) {
  const queue = [...assignments];
  const send = async () => {
    while (queue.length) {
      const next = queue.shift();
      if (!next) break;
      const { row, file } = next;
      try {
        if (resume) {
          const existing = await bulkAdmin("uploaded", { job, id: row.id }).catch(() => null);
          if (existing) continue;
        }
        const result = await supabase.storage.from(bulkBucket).upload(row.object_path, file, {
          upsert: false, contentType: "application/octet-stream",
        });
        if (result.error) throw result.error;
        await bulkAdmin("uploaded", { job, id: row.id });
      } catch (e) {
        onError(`${row.name} · ${e instanceof Error ? e.message : "The file could not be uploaded."}`);
      } finally {
        onSent();
      }
    }
  };
  await Promise.all(Array.from({ length: 3 }, send));
}

/** Where the AI (or a reviewer) filed each imported file: its units (a unit shared by several courses gets it in each) and folder. */
export async function filedPlaces(fileIds: string[]): Promise<Record<string, { unit_id: string; category: Category }[]>> {
  if (!fileIds.length) return {};
  const result = await supabase.from("lms_unit_resources").select("file_id,unit_id,category").in("file_id", fileIds);
  if (result.error) throw new Error(result.error.message);
  const places: Record<string, { unit_id: string; category: Category }[]> = {};
  for (const row of result.data ?? []) (places[row.file_id as string] ??= []).push({ unit_id: row.unit_id as string, category: row.category as Category });
  return places;
}

export function categoryLabel(key: Category, policy?: BulkPolicy | null) {
  return policy?.[`${key}_label`] || categoryLabels[key];
}

export async function bulkAdmin<T>(action: string, data: Record<string, unknown> = {}): Promise<T> {
  const result = await supabase.rpc("lms_bulk_admin", { p_action: action, p_data: data });
  if (result.error) throw new Error(result.error.message);
  return result.data as T;
}
export async function listResources(unit: string | null): Promise<Resource[]> {
  const result = await supabase.rpc("lms_bulk_resources", { p_unit: unit });
  if (result.error) throw new Error(result.error.message, { cause: result.error });
  return result.data as Resource[];
}
/** ASM-FILE-WORKBOOK: the stored unit document as a File (no new upload), to hand to an assessment's PDF template tab. */
export async function resourceFile(path: string, name: string): Promise<File> {
  const result = await supabase.storage.from(bulkBucket).download(path);
  if (result.error || !result.data) throw new Error("This file could not be opened with your current permissions.");
  return new File([result.data], name, { type: "application/pdf" });
}

export async function downloadResource(path: string, name: string) {
  const result = await supabase.storage.from(bulkBucket).download(path);
  if (result.error || !result.data) throw new Error("This file could not be opened with your current permissions.");
  const url = URL.createObjectURL(result.data);
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

/** A unit document saved by Add from documents carries its category in its title ("Assessor Resources: Benchmarks", owner
 *  2026-11-23: documents go straight to the unit without the AI reader). The category and the plain title; a title without a
 *  known category name is Learning Materials. */
export function splitCategoryTitle(title: string, policy?: BulkPolicy | null): { category: Category; title: string } {
  for (const category of categories) {
    for (const label of new Set([categoryLabel(category, policy), categoryLabels[category]])) {
      if (title.toLowerCase().startsWith(label.toLowerCase() + ":")) return { category, title: title.slice(label.length + 1).trim() };
    }
  }
  return { category: "learning", title };
}
export function categoryTitle(category: Category, title: string, policy?: BulkPolicy | null) {
  return `${categoryLabel(category, policy)}: ${title.trim()}`.slice(0, 200);
}
