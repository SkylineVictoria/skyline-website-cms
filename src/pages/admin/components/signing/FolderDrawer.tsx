// DOCUMENT-LIBRARY: put one document in folders (ticks), make a new folder, or rename / remove folders. Labels only.
import { useState } from "react";
import { Button, Modal } from "@/pages/admin/components/ui";
import { createFolder, removeFolder, renameFolder, setInFolder, type DocumentFolder, type FolderItemKind } from "@/lib/documentFolders";

export default function FolderDrawer({ folders, item, onClose, onChanged }: {
  folders: DocumentFolder[];
  /** The document to file; absent: manage the folders themselves. */
  item?: { kind: FolderItemKind; id: string; name: string } | null;
  onClose: () => void;
  onChanged: () => Promise<void> | void;
}) {
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const run = async (work: () => Promise<unknown>) => {
    setBusy(true); setError("");
    try { await work(); await onChanged(); } catch (e) { setError(e instanceof Error ? e.message : "That did not work. Please try again."); } finally { setBusy(false); }
  };
  const has = (f: DocumentFolder) => Boolean(item && f.items.some((i) => i.kind === item.kind && i.id === item.id));
  return <Modal open title={item ? `Folders for “${item.name}”` : "Folders"} onClose={onClose} footer={<Button variant="outline" onClick={onClose}>Done</Button>}>
    <div className="space-y-4" data-testid="folder-drawer">
      <p className="text-sm text-foreground-600">A folder is a label to find documents faster. It does not change the document, its versions or the flows that use it; a document can be in several folders.</p>
      {error && <p role="alert" className="rounded-md border border-amber-300 bg-amber-50 p-2 text-sm text-amber-900">{error}</p>}
      {folders.length ? <ul className="divide-y divide-background-200 rounded-md border border-background-200">
        {folders.map((f) => <li key={f.id} className="flex items-center gap-3 px-3 py-2 text-sm">
          {item ? <input type="checkbox" checked={has(f)} disabled={busy} onChange={(e) => void run(() => setInFolder(f.id, item.kind, item.id, e.target.checked))} aria-label={`In ${f.name}`} data-testid="folder-tick" /> : <i className="ri-folder-line text-foreground-500" aria-hidden="true" />}
          <span className="flex-1 font-medium">{f.name}</span><span className="text-xs text-foreground-500">{f.items.length}</span>
          {!item ? <>
            <button type="button" className="text-xs text-primary-700 underline" disabled={busy} onClick={() => { const n = window.prompt("New name for the folder", f.name); if (n && n.trim() !== f.name) void run(() => renameFolder(f.id, n)); }}>Rename</button>
            <button type="button" className="text-xs text-red-700 underline" disabled={busy} onClick={() => { if (window.confirm(`Remove the folder “${f.name}”? The documents in it stay as they are.`)) void run(() => removeFolder(f.id)); }}>Remove</button>
          </> : null}
        </li>)}
      </ul> : <p className="text-sm text-foreground-500">No folders yet.</p>}
      {/* // rule-policy: technical document-library 2026-12-24 owner (DOCUMENT-LIBRARY): a new folder needs a name; made from a document, it holds that document; no configurable value. */}
      <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); if (name.trim()) void run(async () => { const id = await createFolder(name); if (item) await setInFolder(id, item.kind, item.id, true); setName(""); }); }}>
        {/* // rule-policy: technical document-library 2026-12-24 owner (DOCUMENT-LIBRARY): a folder name is 2 to 60 characters (also checked by the database); no configurable value. */}
        <input className="flex-1 rounded-md border border-background-300 px-3 py-2 text-sm" value={name} maxLength={60} placeholder="New folder, e.g. Enrolment pack" onChange={(e) => setName(e.target.value)} data-testid="folder-new-name" />
        <Button type="submit" disabled={busy || name.trim().length < 2} data-testid="folder-new">{item ? "Make and add" : "Make folder"}</Button>
      </form>
    </div>
  </Modal>;
}
