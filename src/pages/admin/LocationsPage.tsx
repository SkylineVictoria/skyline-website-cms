import { useDataChanged } from "@/lib/liveData";
import { Modal } from "@/components/hr/HrDrawer";
import HrTable from "@/components/hr/HrTable";
import { LINK, Badge, ALERT, Saved } from "@/components/hr/HrUi";
import { useCallback, useEffect, useState } from "react";
import { AdminError, AdminLoading, Button, Field, PageHeader, TextInput, Toggle } from "@/pages/admin/components/ui";
import { listLocations, saveLocation, type HrLocation } from "@/lib/hrmsApi";

type LocationForm = { id: string | null; name: string; address: string; isActive: boolean };

/**
 * HR › Locations: the work locations an employment record can name (hr.locations, 2026-11-11). Employment details and the pay
 * details pick from this list; the name fills {{job_location}} / {{work_location}} in letters. An inactive location stays on the
 * records that have it but cannot be chosen for anyone new.
 */
export default function LocationsPage() {
  const [locations, setLocations] = useState<HrLocation[] | null>(null);
  const [error, setError] = useState(""); const [notice, setNotice] = useState("");
  const [editing, setEditing] = useState<LocationForm | null>(null);
  const [dialogError, setDialogError] = useState(""); const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try { setError(""); setLocations(await listLocations()); }
    catch (e) { setError(e instanceof Error ? e.message : "The locations could not be loaded."); }
  }, []);
  useEffect(() => { void load(); }, [load]);
  useDataChanged(load); // LIVE-DATA: reload when data changes

  const save = async () => {
    if (!editing) return;
    if (!editing.name.trim()) { setDialogError("Give the location a name."); return; }
    setBusy(true); setDialogError("");
    try {
      await saveLocation(editing.id, { name: editing.name.trim(), address: editing.address.trim(), isActive: editing.isActive });
      setEditing(null); setNotice(editing.id ? "The location was saved." : "The location was added."); await load();
    } catch (e) { setDialogError(e instanceof Error ? e.message : "The location could not be saved."); }
    finally { setBusy(false); }
  };

  const edit = (l: HrLocation) => { setEditing({ id: l.id, name: l.name, address: l.address, isActive: l.isActive }); setDialogError(""); };
  if (error && !locations) return <AdminError message={error} onRetry={() => void load()} />;
  if (!locations) return <AdminLoading label="Loading locations" variant="table" />;
  return (
    <div>
      <PageHeader breadcrumb="HR" title="Locations" description="Where employees work. The name is used in offer letters."
        actions={<Button onClick={() => { setEditing({ id: null, name: "", address: "", isActive: true }); setDialogError(""); }} icon="ri-add-line" data-testid="location-new">New location</Button>} />
      {error ? <p role="alert" className={`mb-4 ${ALERT}`}>{error}</p> : null}
      <Saved text={notice} onDone={() => setNotice("")} testId="location-notice" />
      <HrTable testId="locations-table" rows={locations} rowKey={(l) => l.id} rowTestId={(l) => `location-${l.id}`} onOpen={edit} muted={(l) => !l.isActive} emptyIcon="ri-map-pin-line" empty="No locations yet" emptyText="Add the first one; employees can then be placed there."
        columns={[
          { key: "name", label: "Name", width: "w-[28%]", sort: (l) => l.name, cell: (l) => <button type="button" className={LINK} onClick={() => edit(l)} data-testid={`location-edit-${l.id}`}>{l.name}</button> },
          { key: "address", label: "Address", sort: (l) => l.address, cell: (l) => l.address || "–" },
          { key: "employees", label: "Employees", num: true, width: "w-28", sort: (l) => l.employeeCount ?? 0, cell: (l) => l.employeeCount ?? 0 },
          { key: "status", label: "Status", width: "w-28", sort: (l) => (l.isActive ? 0 : 1), cell: (l) => <Badge tone={l.isActive ? "success" : "muted"}>{l.isActive ? "Active" : "Inactive"}</Badge> },
        ]} />
      <Modal open={editing !== null} title={editing?.id ? "Edit location" : "New location"} onClose={() => setEditing(null)}
        footer={<><Button variant="outline" onClick={() => setEditing(null)}>Cancel</Button><Button disabled={busy} onClick={() => void save()} data-testid="location-save">Save</Button></>}>
        {editing ? (
          <div className="space-y-3" data-testid="location-dialog">
            <Field label="Name" required><TextInput value={editing.name} maxLength={120} onChange={(e) => setEditing({ ...editing, name: e.target.value })} data-testid="location-name" /></Field>
            <Field label="Address" hint="Optional; shown on the record only."><TextInput value={editing.address} maxLength={300} onChange={(e) => setEditing({ ...editing, address: e.target.value })} data-testid="location-address" /></Field>
            <Toggle label="Active (can be chosen for employees)" checked={editing.isActive} onChange={(v) => setEditing({ ...editing, isActive: v })} />
            {editing.id ? <p className="text-xs text-foreground-600">Renaming a location renames it on every employee record that uses it.</p> : null}
            {dialogError ? <p role="alert" className={ALERT} data-testid="location-error">{dialogError}</p> : null}
          </div>
        ) : null}
      </Modal>
    </div>
  );
}
