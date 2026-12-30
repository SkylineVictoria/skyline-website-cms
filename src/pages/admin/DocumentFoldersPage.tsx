// DOCUMENT-FOLDERS (owner 2026-12-25: "lets create first folder functionality"; "lets not touch existing, create under All documents";
// "allow only upload, rename and delete goes with folder"): Menu › Documents › Folders. Make, rename and delete folders; upload files into
// a folder, rename and delete them. Deleting a folder deletes its files (removed from storage at once).
// rules-register: DOCUMENT-FOLDERS (fixedRules.ts)
// rule-policy: technical document-folders 2026-12-25 owner (DOCUMENT-FOLDERS): folders hold uploaded files; no configurable value.
import { rtoZone } from "@/lib/brandText";
import { useCallback, useEffect, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { useDataChanged } from "@/lib/liveData";
import LoadingState from "@/components/ui/LoadingState";
import { Button, Card, Modal, PageHeader } from "@/pages/admin/components/ui";
import {
  createFolder, deleteFolderFile, folderFileLink, folderFileProblem, loadFolderFiles, loadFolders, removeFolder, renameFolder, renameFolderFile,
  uploadFolderFile, FOLDER_FILE_TYPES, type DocumentFolder, type FolderFile,
} from "@/lib/documentFolders";

const FIELD = "block w-full rounded-md border border-background-300 px-3 py-2 text-sm";
const sizeOf = (n: number) => (n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);
const iconOf = (mime: string) => (mime === "application/pdf" ? "ri-file-pdf-2-line text-red-600" : mime.startsWith("image/") ? "ri-image-line text-sky-600"
  : mime.includes("spreadsheet") ? "ri-file-excel-2-line text-green-700" : "ri-file-word-2-line text-blue-700");
const dateOf = (iso: string) => new Date(iso).toLocaleDateString("en-AU", { day: "numeric", month: "short", year: "numeric", timeZone: rtoZone() });

export default function DocumentFoldersPage() {
  const [params, setParams] = useSearchParams();
  const [folders, setFolders] = useState<DocumentFolder[] | null>(null);
  const [files, setFiles] = useState<FolderFile[] | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [uploading, setUploading] = useState<string[]>([]);
  const [newName, setNewName] = useState<string | null>(null);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [removing, setRemoving] = useState(false);
  const [fileEdit, setFileEdit] = useState<{ id: string; name: string } | null>(null);
  const [fileGone, setFileGone] = useState<string | null>(null);
  const picker = useRef<HTMLInputElement>(null);
  const versionPicker = useRef<HTMLInputElement>(null);
  const [nextOf, setNextOf] = useState<{ id: string; name: string } | null>(null);
  const [showVersions, setShowVersions] = useState<string | null>(null);
  const openId = params.get("folder");

  const load = useCallback(async () => {
    // Folders and files load apart: when the files cannot be read, the folders still show.
    const [f, x] = await Promise.allSettled([loadFolders(), loadFolderFiles()]);
    // rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): Document Studio and folder screens (display and steps the server enforces); no configurable value.
    if (f.status === "fulfilled") { setFolders(f.value); setError(""); } else setError(f.reason instanceof Error ? f.reason.message : "The folders could not be loaded.");
    // rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): Document Studio and folder screens (display and steps the server enforces); no configurable value.
    setFiles(x.status === "fulfilled" ? x.value : []);
  }, []);
  useEffect(() => { void load(); }, [load]);
  useDataChanged(load);

  const setFolder = (id: string | null) => {
    setParams((p) => { const n = new URLSearchParams(p); if (id) n.set("folder", id); else n.delete("folder"); return n; });
    setRenaming(null); setRemoving(false); setFileEdit(null); setFileGone(null);
  };
  const run = async (work: () => Promise<unknown>) => {
    setBusy(true); setError("");
    try { await work(); await load(); return true; } catch (e) { setError(e instanceof Error ? e.message : "That did not work. Please try again."); return false; } finally { setBusy(false); }
  };
  const open = openId ? folders?.find((f) => f.id === openId) ?? null : null;
  // the latest version of each file in a folder (rows come newest version first)
  const filesIn = (id: string) => (files ?? []).filter((x, i, all) => x.folder_id === id && all.findIndex((y) => y.file_group === x.file_group) === i);
  const versionsOf = (group: string) => (files ?? []).filter((x) => x.file_group === group);

  // rule-policy: technical document-folders 2026-12-25 owner (DOCUMENT-FOLDERS): a folder name is 2 to 60 characters (also checked by the database); no configurable value.
  const make = () => { const name = (newName ?? "").trim(); if (name.length < 2) return; void run(async () => { const id = await createFolder(name); setNewName(null); setFolder(id); }); };
  const rename = () => { if (!open || renaming === null) return; const name = renaming.trim(); if (name === open.name) { setRenaming(null); return; } void run(() => renameFolder(open.id, name)).then((ok) => { if (ok) setRenaming(null); }); };
  const upload = async (list: FileList | null, group?: { id: string; name: string }) => {
    if (!open || !list?.length) return;
    const picked = [...list];
    const problems = picked.map(folderFileProblem).filter((p): p is string => Boolean(p));
    const good = picked.filter((f) => !folderFileProblem(f));
    setError(problems.join(" "));
    setUploading(good.map((f) => f.name));
    const failed: string[] = [];
    for (const f of good) {
      try { await uploadFolderFile(open.id, f, group); } catch (e) { failed.push(e instanceof Error ? e.message : `${f.name} could not be uploaded.`); }
      setUploading((u) => u.filter((n) => n !== f.name));
    }
    if (failed.length) setError([...problems, ...failed].join(" "));
    await load();
  };
  const download = async (f: FolderFile) => {
    try { const link = await folderFileLink(f); const a = document.createElement("a"); a.href = link; a.rel = "noopener"; a.click(); }
    catch (e) { setError(e instanceof Error ? e.message : "The file could not be opened."); }
  };

  return <div>
    <PageHeader title="Documents › Folders" description="Keep files in folders: upload, rename and delete them. Deleting a folder deletes the files in it." />
    {error ? <p role="alert" className="mb-4 rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900" data-testid="folder-error">{error}</p> : null}
    {!folders || !files ? (error ? null : <LoadingState variant="table" columns={3} label="Loading the folders" />) : <div className="grid gap-5 lg:grid-cols-[18rem_1fr]" data-testid="document-folders">
      <Card className="h-fit p-3">
        <ul className="space-y-0.5" data-testid="folder-list">
          {folders.map((f) => <li key={f.id}><button type="button" onClick={() => setFolder(f.id)} data-testid="folder-item"
            className={`flex w-full items-center gap-2 rounded-md px-3 py-2 text-left text-sm ${f.id === openId ? "bg-amber-100 font-semibold text-amber-900" : "text-foreground-800 hover:bg-background-100"}`}>
            <i className={f.id === openId ? "ri-folder-open-line" : "ri-folder-line"} aria-hidden="true" /><span className="min-w-0 flex-1 truncate">{f.name}</span><span className="text-xs text-foreground-500">{filesIn(f.id).length}</span>
          </button></li>)}
        </ul>
        {!folders.length ? <p className="px-3 py-2 text-sm text-foreground-500">No folders yet.</p> : null}
        {newName === null ? <button type="button" className="mt-2 flex w-full items-center gap-2 rounded-md border border-dashed border-background-400 px-3 py-2 text-sm text-foreground-700 hover:bg-background-50" onClick={() => setNewName("")} data-testid="folder-new">
          <i className="ri-add-line" aria-hidden="true" />New folder</button>
          // rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): Document Studio and folder screens (display and steps the server enforces); no configurable value.
          : <form className="mt-2 space-y-2" onSubmit={(e) => { e.preventDefault(); make(); }}>
            {/* // rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): Document Studio and folder screens (display and steps the server enforces); no configurable value. */}
            <input autoFocus className={FIELD} value={newName} maxLength={60} placeholder="Folder name, e.g. Logo" onChange={(e) => setNewName(e.target.value)} aria-label="Folder name" data-testid="folder-new-name" />
            <div className="flex gap-2"><Button size="sm" type="submit" disabled={busy || newName.trim().length < 2} data-testid="folder-new-save">Make folder</Button><Button size="sm" variant="outline" onClick={() => setNewName(null)}>Cancel</Button></div>
          </form>}
      </Card>

      <Card className="p-5">{!open ? <p className="text-sm text-foreground-500" data-testid="folder-none">{folders.length ? "Pick a folder on the left to see its files." : "Make your first folder on the left."}</p> : <section data-testid="folder-open">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          {/* the folder's Rename and Delete sit next to its name */}
          {/* // rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): Document Studio and folder screens (display and steps the server enforces); no configurable value. */}
          {renaming === null ? <span className="flex items-center gap-1">
            <h2 className="font-heading text-lg font-bold text-foreground-950"><i className="ri-folder-open-line mr-1 text-amber-600" aria-hidden="true" />{open.name}</h2>
            {/* // rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): Document Studio and folder screens (display and steps the server enforces); no configurable value. */}
            <button type="button" className="ml-1 rounded p-1 text-foreground-500 hover:bg-background-100 hover:text-primary-700" title="Rename folder" aria-label="Rename folder" onClick={() => { setRemoving(false); setRenaming(open.name); }} data-testid="folder-rename"><i className="ri-edit-line" aria-hidden="true" /></button>
            <button type="button" className="rounded p-1 text-foreground-500 hover:bg-background-100 hover:text-red-700" title="Delete folder" aria-label="Delete folder" onClick={() => setRemoving(true)} data-testid="folder-remove"><i className="ri-delete-bin-line" aria-hidden="true" /></button>
          </span>
            // rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): Document Studio and folder screens (display and steps the server enforces); no configurable value.
            : <form className="flex flex-1 gap-2" onSubmit={(e) => { e.preventDefault(); rename(); }}>
              {/* // rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): Document Studio and folder screens (display and steps the server enforces); no configurable value. */}
              <input autoFocus className={FIELD} value={renaming} maxLength={60} onChange={(e) => setRenaming(e.target.value)} aria-label="Folder name" data-testid="folder-rename-name" />
              {/* // rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): Document Studio and folder screens (display and steps the server enforces); no configurable value. */}
              <Button size="sm" type="submit" disabled={busy || renaming.trim().length < 2} data-testid="folder-rename-save">Save</Button><Button size="sm" variant="outline" onClick={() => setRenaming(null)}>Cancel</Button>
            </form>}
          {/* // rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): Document Studio and folder screens (display and steps the server enforces); no configurable value. */}
          {renaming === null && !removing ? <Button size="sm" icon="ri-upload-2-line" disabled={uploading.length > 0} onClick={() => picker.current?.click()} data-testid="folder-upload">{uploading.length ? "Uploading…" : "Upload files"}</Button> : null}
          <input ref={picker} type="file" multiple className="sr-only" accept={Object.keys(FOLDER_FILE_TYPES).join(",")} onChange={(e) => { void upload(e.target.files); e.target.value = ""; }} data-testid="folder-upload-input" />
          <input ref={versionPicker} type="file" className="sr-only" accept={Object.keys(FOLDER_FILE_TYPES).join(",")} onChange={(e) => { const g = nextOf; void upload(e.target.files, g ?? undefined); setNextOf(null); e.target.value = ""; }} data-testid="folder-version-input" />
        </div>
        {removing ? <div className="mb-4 flex flex-wrap items-center gap-2 rounded-md border border-red-200 bg-red-50 p-3 text-sm" data-testid="folder-remove-confirm">
          <span className="flex-1 text-red-900">{filesIn(open.id).length ? `Delete the folder “${open.name}” and its ${filesIn(open.id).length} ${filesIn(open.id).length === 1 ? "file" : "files"}? This cannot be undone.` : `Delete the empty folder “${open.name}”?`}</span>
          <Button size="sm" variant="danger" disabled={busy} onClick={() => void run(() => removeFolder(open.id)).then((ok) => { if (ok) setFolder(null); })} data-testid="folder-remove-yes">Delete</Button>
          <Button size="sm" variant="outline" onClick={() => setRemoving(false)}>Keep it</Button>
        </div> : null}
        {uploading.length ? <ul className="mb-3 space-y-1" data-testid="folder-uploading">{uploading.map((n) => <li key={n} className="flex items-center gap-2 text-sm text-foreground-700"><i className="ri-loader-4-line animate-spin" aria-hidden="true" />{n}</li>)}</ul> : null}
        {/* a table like All documents: the latest version of each file, its earlier versions in Versions */}
        {filesIn(open.id).length ? <div className="overflow-x-auto rounded-md border border-background-200"><table className="w-full text-left text-sm" data-testid="folder-files">
          <thead className="bg-background-50 text-xs font-semibold uppercase tracking-wide text-foreground-500">
            <tr><th className="px-3 py-2">File</th><th className="px-3 py-2">Version</th><th className="px-3 py-2">Type</th><th className="px-3 py-2">Size</th><th className="px-3 py-2">Updated</th><th className="px-3 py-2"><span className="sr-only">Actions</span></th></tr>
          </thead>
          <tbody className="divide-y divide-background-200">{filesIn(open.id).map((f) => fileEdit?.id === f.file_group ? <tr key={f.id}><td colSpan={6} className="px-3 py-2">
            {/* // rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): Document Studio and folder screens (display and steps the server enforces); no configurable value. */}
            <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); void run(() => renameFolderFile(f.file_group, fileEdit.name)).then((ok) => { if (ok) setFileEdit(null); }); }}>
              {/* // rule-policy: technical document-folders 2026-12-25 owner (DOCUMENT-FOLDERS): a file name is 1 to 200 characters (also checked by the database); no configurable value. */}
              <input autoFocus className={FIELD} value={fileEdit.name} maxLength={200} onChange={(e) => setFileEdit({ id: f.file_group, name: e.target.value })} aria-label="File name" data-testid="folder-file-name" />
              <Button size="sm" type="submit" disabled={busy || !fileEdit.name.trim()} data-testid="folder-file-rename-save">Save</Button><Button size="sm" variant="outline" onClick={() => setFileEdit(null)}>Cancel</Button>
            </form></td></tr> : fileGone === f.file_group ? <tr key={f.id}><td colSpan={6} className="bg-red-50 px-3 py-2"><div className="flex flex-wrap items-center gap-2">
              <span className="flex-1 text-red-900">Delete “{f.name}”{versionsOf(f.file_group).length > 1 ? ` and its ${versionsOf(f.file_group).length} versions` : ""}? This cannot be undone.</span>
              <Button size="sm" variant="danger" disabled={busy} onClick={() => void run(() => deleteFolderFile(f.file_group)).then((ok) => { if (ok) setFileGone(null); })} data-testid="folder-file-delete-yes">Delete</Button>
              <Button size="sm" variant="outline" onClick={() => setFileGone(null)}>Keep it</Button>
            </div></td></tr> : <tr key={f.id} data-testid="folder-file">
            <td className="px-3 py-2"><button type="button" className="flex min-w-0 items-center gap-2 text-left" onClick={() => void download(f)} title="Download">
              <i className={`${iconOf(f.mime_type)} text-lg`} aria-hidden="true" /><span className="truncate font-medium text-foreground-900 hover:underline">{f.name}</span></button></td>
            <td className="px-3 py-2 font-semibold">v{f.version}</td>
            <td className="px-3 py-2 uppercase text-foreground-600">{FOLDER_FILE_TYPES[f.mime_type] ?? "file"}</td>
            <td className="px-3 py-2 text-foreground-600">{sizeOf(f.size_bytes)}</td>
            <td className="px-3 py-2 text-foreground-600">{dateOf(f.uploaded_at)}</td>
            <td className="px-3 py-2"><span className="flex flex-wrap justify-end gap-1.5">
              <Button size="sm" variant="outline" onClick={() => void download(f)} data-testid="folder-file-download">Download</Button>
              <Button size="sm" variant="outline" disabled={busy || uploading.length > 0} onClick={() => { setNextOf({ id: f.file_group, name: f.name }); versionPicker.current?.click(); }} data-testid="folder-file-version">New version</Button>
              {versionsOf(f.file_group).length > 1 ? <Button size="sm" variant="outline" onClick={() => setShowVersions(f.file_group)} data-testid="folder-file-versions">Versions</Button> : null}
              <button type="button" className="rounded p-1 text-foreground-500 hover:bg-background-100 hover:text-primary-700" title="Rename" aria-label={`Rename ${f.name}`} disabled={busy} onClick={() => { setFileGone(null); setFileEdit({ id: f.file_group, name: f.name }); }} data-testid="folder-file-rename"><i className="ri-edit-line" aria-hidden="true" /></button>
              <button type="button" className="rounded p-1 text-foreground-500 hover:bg-background-100 hover:text-red-700" title="Delete" aria-label={`Delete ${f.name}`} disabled={busy} onClick={() => { setFileEdit(null); setFileGone(f.file_group); }} data-testid="folder-file-delete"><i className="ri-delete-bin-line" aria-hidden="true" /></button>
            </span></td>
          </tr>)}</tbody>
        </table></div> : !uploading.length ? <button type="button" className="block w-full rounded-lg border-2 border-dashed border-background-300 p-6 text-center text-sm text-foreground-600 hover:bg-background-50" onClick={() => picker.current?.click()} data-testid="folder-empty-upload">
          <i className="ri-upload-cloud-2-line mb-1 block text-2xl" aria-hidden="true" />This folder is empty. Upload files (PDF, images, Word or Excel, up to 20 MB each).</button> : null}
      </section>}</Card>
    </div>}
    {showVersions ? (() => { const list = versionsOf(showVersions); return list.length ? <Modal open title={`Versions of “${list[0].name}”`} onClose={() => setShowVersions(null)} footer={<Button variant="outline" onClick={() => setShowVersions(null)}>Close</Button>}>
      <ul className="divide-y divide-background-200 rounded-md border border-background-200" data-testid="folder-file-version-list">
        {list.map((v, i) => <li key={v.id} className="flex items-center gap-3 px-3 py-2 text-sm">
          <span className="w-10 font-semibold">v{v.version}</span>
          <span className="flex-1 text-foreground-600">{dateOf(v.uploaded_at)} · {sizeOf(v.size_bytes)}{i === 0 ? " · latest" : ""}</span>
          <Button size="sm" variant="outline" onClick={() => void download(v)}>Download</Button>
        </li>)}
      </ul>
    </Modal> : null; })() : null}
  </div>;
}
