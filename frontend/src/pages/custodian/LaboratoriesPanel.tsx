import React, { useImperativeHandle, useRef, useState } from 'react';
import { Tip } from '@/components/app/tip';
import { ApiError, errorMessage } from '@/lib/api';
import { downloadCsvTemplate } from '@/lib/csv-templates';
import { useLab } from '@/lib/lab';
import { useCreateLab, useDeleteLab, useImportLabs, useKiosks, useUpdateLab, type ImportRowError } from '@/lib/queries';
import { useNow } from '@/lib/useNow';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Field, FieldLabel } from '@/components/ui/field';
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectSeparator, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '@/components/ui/empty';
import { Modal } from '@/components/app/modal';
import { CsvPreview } from '@/components/app/csv-preview';
import { DataTable, ImportErrorsTable, RowActions } from '@/components/app/data-table';
import type { ColumnDef } from '@tanstack/react-table';
import type { Laboratory } from '../../types/api';
import { Badge } from '@/components/ui/badge';
import { ConfirmDialog, useDiscardGuard } from '@/components/app/confirm-dialog';
import { useDirty } from '@/lib/useDirty';
import { SetupChecklist } from './SetupChecklist';
import { LocationPicker } from './LocationPicker';
import { Spinner } from '@/components/ui/spinner';
import { toast } from 'sonner';
import { Building2, Download, LocateFixed, MapPin, Pencil, Plus, Trash2, Upload } from 'lucide-react';

const INPUT_CLS = 'w-full h-8 px-2.5 text-xs bg-surface border-outline rounded-lg text-ink';
const NO_KIOSK = '__none__';

interface FormState {
  id: string | null; // null = adding a new laboratory
  room_name: string;
  kiosk_id: string;
  lat: string;
  lng: string;
}

const EMPTY_FORM: FormState = { id: null, room_name: '', kiosk_id: '', lat: '', lng: '' };

const validLat = (t: string) => t.trim() !== '' && Number.isFinite(Number(t)) && Math.abs(Number(t)) <= 90;
const validLng = (t: string) => t.trim() !== '' && Number.isFinite(Number(t)) && Math.abs(Number(t)) <= 180;

function ago(iso: string, now: number): string {
  const min = Math.floor((now - new Date(iso).getTime()) / 60_000);
  if (min < 1) return 'just now';
  if (min < 60) return `${min} min ago`;
  const h = Math.floor(min / 60);
  return h < 24 ? `${h} h ago` : new Date(iso).toLocaleDateString();
}

const KioskStatus: React.FC<{ lab: Laboratory; now: number }> = ({ lab, now }) => {
  if (!lab.kiosk_id) return <Badge variant="secondary" className="bg-status-amber-bg text-status-amber-text">No kiosk</Badge>;
  return (
    <div className="flex flex-wrap items-center gap-2">
      <div>
        <span className="font-medium text-ink">{lab.kiosk_name ?? lab.kiosk_id}</span>
        {lab.kiosk_name && lab.kiosk_name !== lab.kiosk_id && (
          <span className="ml-1.5 text-[11px] font-mono text-ink-muted">({lab.kiosk_id})</span>
        )}
      </div>
      {lab.kiosk_online ? (
        <Tip label={'Kiosk is connected and taking taps live.'}>
        <Badge variant="secondary" className="bg-status-teal-bg text-status-teal-text gap-1.5">
          <span className="size-1.5 rounded-full bg-status-teal-dot animate-pulse" />
          Online
        </Badge>
        </Tip>
      ) : (
        <Tip label={'Kiosk is not connected. Taps are saved on the device and uploaded when it reconnects.'}>
        <Badge variant="secondary" className="bg-status-slate-bg text-status-slate-text gap-1.5">
          <span className="size-1.5 rounded-full bg-status-slate-dot" />
          Offline{lab.kiosk_last_seen_at ? ` · ${ago(lab.kiosk_last_seen_at, now)}` : ''}
        </Badge>
        </Tip>
      )}
      {typeof lab.kiosk_offline_queue_count === 'number' && lab.kiosk_offline_queue_count > 0 && (
        <Tip label={'Taps saved on the kiosk while offline, waiting to upload.'}>
        <Badge variant="secondary" className="bg-status-amber-bg text-status-amber-text font-mono">
          {lab.kiosk_offline_queue_count} queued
        </Badge>
        </Tip>
      )}
    </div>
  );
};

export interface LaboratoriesPanelHandle {
  /** Opens the Add laboratory form (the page header's button calls this). */
  openAdd: () => void;
  openImport: () => void;
}

export const LaboratoriesPanel: React.FC<{
  labs: Laboratory[];
  onCalibrateGeofence?: (lab: Laboratory) => void;
  ref?: React.Ref<LaboratoriesPanelHandle>;
}> = ({ labs, onCalibrateGeofence, ref }) => {
  const { selectedLabId, setSelectedLabId } = useLab();
  const now = useNow();
  const kiosksQ = useKiosks();
  const kiosks = kiosksQ.data ?? [];
  const createLab = useCreateLab();
  const updateLab = useUpdateLab();
  const deleteLab = useDeleteLab();
  const importLabs = useImportLabs();
  const [form, setForm] = useState<FormState | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [locating, setLocating] = useState(false);
  const [moveFrom, setMoveFrom] = useState<Laboratory | null>(null); // lab that currently holds the kiosk being assigned
  const [deactivateTarget, setDeactivateTarget] = useState<Laboratory | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<Laboratory | null>(null);
  const [importOpen, setImportOpen] = useState(false);
  const [importText, setImportText] = useState('');
  const [importFileName, setImportFileName] = useState('');
  const [importErrors, setImportErrors] = useState<ImportRowError[]>([]);
  const fileRef = useRef<HTMLInputElement>(null);

  const columns: ColumnDef<Laboratory>[] = [
    {
      id: 'room',
      header: 'Room',
      accessorFn: (l) => l.room_name,
      meta: { className: 'font-semibold text-ink' },
      cell: ({ row: { original: lab } }) => (
        <>
          {lab.room_name}
          {lab.id === selectedLabId && <Badge variant="secondary" className="ml-2 bg-status-blue-bg text-status-blue-text">Selected</Badge>}
        </>
      ),
    },
    { id: 'kiosk', header: 'Kiosk', accessorFn: (l) => l.kiosk_id ?? '', cell: ({ row }) => <KioskStatus lab={row.original} now={now} /> },
    {
      id: 'is_active',
      header: 'Active',
      accessorFn: (l) => (l.is_active ? 'ACTIVE' : 'INACTIVE'),
      filterFn: 'arrIncludesSome',
      cell: ({ row: { original: lab } }) => (
        <Switch
          checked={lab.is_active}
          disabled={updateLab.isPending}
          onCheckedChange={(v) => (v ? handleToggleActive(lab, true) : setDeactivateTarget(lab))}
          aria-label={`${lab.room_name} active`}
        />
      ),
    },
    {
      id: 'actions',
      header: 'Actions',
      enableSorting: false,
      enableHiding: false,
      meta: { align: 'right' },
      cell: ({ row: { original: lab } }) => (
        <RowActions
          label={lab.room_name}
          items={[
            { label: 'Select this lab', icon: <Building2 />, hidden: lab.id === selectedLabId || !lab.is_active, onSelect: () => setSelectedLabId(lab.id) },
            { label: 'Geofence', icon: <MapPin />, hidden: !onCalibrateGeofence, onSelect: () => onCalibrateGeofence?.(lab) },
            { label: 'Edit', icon: <Pencil />, separator: true, onSelect: () => openEdit(lab) },
            { label: 'Delete', icon: <Trash2 />, destructive: true, onSelect: () => setDeleteTarget(lab) },
          ]}
        />
      ),
    },
  ];

  const adding = form?.id === null;
  const saving = createLab.isPending || updateLab.isPending;
  const selectedLab = labs.find((l) => l.id === selectedLabId);

  const openAdd = () => { setFormError(null); setForm(EMPTY_FORM); };
  const closeImport = () => { setImportOpen(false); setImportText(''); setImportFileName(''); setImportErrors([]); };
  useImperativeHandle(ref, () => ({ openAdd, openImport: () => setImportOpen(true) }));
  const handleImportFile = async (f: File | undefined) => {
    if (!f) return;
    setImportFileName(f.name);
    setImportErrors([]);
    setImportText(await f.text());
  };
  const handleImport = () =>
    importLabs.mutate(importText, {
      onSuccess: (r) => {
        toast.success(`Imported ${r.created.length} laborator${r.created.length === 1 ? 'y' : 'ies'}`);
        closeImport();
      },
      onError: (err) => {
        if (err instanceof ApiError && err.code === 'IMPORT_INVALID') setImportErrors((err.details.errors as ImportRowError[]) ?? []);
        else toast.error(errorMessage(err));
      },
    });
  const openEdit = (lab: Laboratory) => {
    setFormError(null);
    setForm({ id: lab.id, room_name: lab.room_name, kiosk_id: lab.kiosk_id ?? '', lat: '', lng: '' });
  };
  const closeForm = () => { setFormError(null); setForm(null); setMoveFrom(null); };
  const formGuard = useDiscardGuard(useDirty(form !== null, form), closeForm);
  const importGuard = useDiscardGuard(importText !== '', closeImport);

  const useMyLocation = () => {
    if (!('geolocation' in navigator)) { toast.error('This browser cannot provide a location.'); return; }
    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setForm((f) => f && { ...f, lat: pos.coords.latitude.toFixed(6), lng: pos.coords.longitude.toFixed(6) });
        setLocating(false);
      },
      (err) => {
        setLocating(false);
        toast.error(err.code === err.PERMISSION_DENIED ? 'Location permission denied. Allow location access in the browser and try again.' : 'Could not read your location. Try again.');
      },
      { enableHighAccuracy: true, timeout: 8000 },
    );
  };

  const save = () => {
    if (!form) return;
    const kiosk = form.kiosk_id.trim() || null;
    const opts = { onError: (err: unknown) => { setMoveFrom(null); setFormError(errorMessage(err)); } };
    if (form.id === null) {
      createLab.mutate(
        { room_name: form.room_name.trim(), location_lat: Number(form.lat), location_lng: Number(form.lng), kiosk_id: kiosk },
        { ...opts, onSuccess: (lab) => { setSelectedLabId(lab.id); toast.success(`${lab.room_name} created`); closeForm(); } },
      );
    } else {
      updateLab.mutate(
        { id: form.id, room_name: form.room_name.trim(), kiosk_id: kiosk },
        { ...opts, onSuccess: () => { toast.success('Laboratory updated'); closeForm(); } },
      );
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!form) return;
    const kiosk = form.kiosk_id.trim();
    // Another lab holding this kiosk loses it: say so before doing it.
    const holder = kiosk ? labs.find((l) => l.kiosk_id === kiosk && l.id !== form.id) : undefined;
    if (holder) setMoveFrom(holder);
    else save();
  };

  const handleToggleActive = (lab: Laboratory, active: boolean) =>
    updateLab.mutate(
      { id: lab.id, is_active: active },
      {
        onSuccess: () => { setDeactivateTarget(null); toast.success(`${lab.room_name} ${active ? 'activated' : 'deactivated'}`); },
        onError: (err) => { setDeactivateTarget(null); toast.error(errorMessage(err)); },
      },
    );

  const handleDelete = (lab: Laboratory) =>
    deleteLab.mutate(lab.id, {
      onSuccess: () => toast.success(`${lab.room_name} deleted`),
      onError: (err) => toast.error(errorMessage(err)), // names what blocks it: schedules or attendance history
      onSettled: () => setDeleteTarget(null),
    });

  const canSave = form && form.room_name.trim() !== '' && (!adding || (validLat(form.lat) && validLng(form.lng)));

  const availableKiosks = kiosks.filter((k) => !k.lab_id || k.lab_id === form?.id);
  const otherLabKiosks = kiosks.filter((k) => Boolean(k.lab_id) && k.lab_id !== form?.id);
  const kioskLabel = (k: (typeof kiosks)[number]) =>
    k.name && k.name !== k.kiosk_id ? `${k.name} (${k.kiosk_id})` : k.kiosk_id;
  const kioskSelectItems = [
    { value: NO_KIOSK, label: 'None (no kiosk)' },
    ...kiosks.map((k) => ({
      value: k.kiosk_id,
      label:
        k.lab_id && k.lab_id !== form?.id
          ? `${kioskLabel(k)} · in ${k.room_name ?? 'another lab'}`
          : `${kioskLabel(k)} · ${k.online ? 'Online' : 'Offline'}`,
    })),
    ...(form?.kiosk_id && !kiosks.some((k) => k.kiosk_id === form.kiosk_id)
      ? [{ value: form.kiosk_id, label: form.kiosk_id }]
      : []),
  ];

  return (
    <div className="space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="font-display font-semibold text-base text-ink">Registered Rooms</h2>
          <p className="text-[13px] text-ink-muted mt-0.5">
            Assign each laboratory its ESP32 door kiosk and toggle active availability.
          </p>
        </div>
      </div>

      {selectedLab && <SetupChecklist lab={selectedLab} onAssignKiosk={() => openEdit(selectedLab)} />}

      <DataTable
        tableId="laboratories"
        columns={columns}
        data={labs}
        getRowId={(l) => l.id}
        rowClassName={(l) => (l.id === selectedLabId ? 'bg-action/5' : undefined)}
        facets={[{ columnId: 'is_active', title: 'Status', single: true, options: [{ value: 'ACTIVE', label: 'Active' }, { value: 'INACTIVE', label: 'Inactive' }] }]}
        empty={
          <Empty className="py-12">
            <EmptyMedia>
              <Building2 className="w-8 h-8 text-ink-muted/50" />
            </EmptyMedia>
            <EmptyHeader>
              <EmptyTitle className="font-semibold text-ink text-sm">No laboratory yet</EmptyTitle>
              <EmptyDescription className="text-xs text-ink-muted">Start here: add the laboratory, then assign the kiosk to it.</EmptyDescription>
            </EmptyHeader>
            <Button variant="primary" size="sm" onClick={openAdd} className="text-xs gap-2">
              <Plus className="w-3.5 h-3.5" />
              Add laboratory
            </Button>
          </Empty>
        }
      />

      <ConfirmDialog
        open={deactivateTarget !== null}
        onOpenChange={(o) => !o && setDeactivateTarget(null)}
        title={`Deactivate ${deactivateTarget?.room_name ?? 'laboratory'}?`}
        description="Kiosk taps and seat claims for this laboratory stop working until it is activated again."
        confirmLabel="Deactivate"
        destructive
        pending={updateLab.isPending}
        onConfirm={() => deactivateTarget && handleToggleActive(deactivateTarget, false)}
      />

      <ConfirmDialog
        open={deleteTarget !== null}
        onOpenChange={(o) => !o && setDeleteTarget(null)}
        title={`Delete ${deleteTarget?.room_name ?? 'laboratory'}?`}
        description="Its workstations and QR codes are deleted too. A laboratory with class schedules or attendance history cannot be deleted: deactivate it instead."
        confirmLabel="Delete"
        destructive
        pending={deleteLab.isPending}
        onConfirm={() => deleteTarget && handleDelete(deleteTarget)}
      />

      <ConfirmDialog
        open={moveFrom !== null}
        onOpenChange={(o) => !o && setMoveFrom(null)}
        title="Move the kiosk?"
        description={
          <>
            Kiosk <span className="font-mono">{form?.kiosk_id.trim()}</span> is assigned to <strong>{moveFrom?.room_name}</strong>. Moving it here means {moveFrom?.room_name} will stop receiving taps until another kiosk is assigned.
          </>
        }
        confirmLabel="Move kiosk"
        pending={saving}
        onConfirm={save}
      />

      <Modal
        isOpen={form !== null}
        onClose={formGuard.requestClose}
        title={adding ? 'Add Laboratory' : 'Edit Laboratory'}
        subtitle={adding ? 'Name the room, then pin where it is.' : 'Map pin and geofence are edited under Geofence Calibration.'}
        maxWidth={adding ? 'sm:max-w-3xl' : 'sm:max-w-md'}
      >
        {formGuard.dialog}
        {form && (
          <form onSubmit={handleSubmit} className="space-y-4 max-h-[75vh] overflow-y-auto -m-1 p-1">
            <div className={adding ? 'grid gap-5 md:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]' : ''}>
              <section className="space-y-3.5">
                <h3 className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-ink-muted">
                  <Building2 className="size-3.5" /> Room details
                </h3>
                <Field className="gap-1">
                  <FieldLabel htmlFor="lab-room" className="text-xs font-medium text-ink-secondary">Room name</FieldLabel>
                  <Input
                    id="lab-room"
                    autoFocus
                    maxLength={100}
                    value={form.room_name}
                    onChange={(e) => setForm({ ...form, room_name: e.target.value })}
                    placeholder="e.g. CISC - Lab26"
                    className={INPUT_CLS}
                  />
                </Field>
                <Field className="gap-1">
                  <FieldLabel htmlFor="lab-kiosk" className="text-xs font-medium text-ink-secondary">Kiosk (optional)</FieldLabel>
                  <Select
                    value={form.kiosk_id || NO_KIOSK}
                    items={kioskSelectItems}
                    onValueChange={(val) => setForm({ ...form, kiosk_id: !val || val === NO_KIOSK ? '' : val })}
                    disabled={kiosksQ.isPending}
                  >
                    <SelectTrigger id="lab-kiosk" className="w-full h-8 text-xs bg-surface border-outline text-ink">
                      <SelectValue placeholder={kiosksQ.isPending ? 'Loading kiosks…' : 'None (no kiosk)'} />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectGroup>
                        <SelectItem value={NO_KIOSK} className="text-xs">None (no kiosk)</SelectItem>
                      </SelectGroup>
                      {availableKiosks.length > 0 && (
                        <>
                          <SelectSeparator />
                          <SelectGroup>
                            <SelectLabel>Available</SelectLabel>
                            {availableKiosks.map((k) => (
                              <SelectItem key={k.kiosk_id} value={k.kiosk_id} className="text-xs">
                                <span className="truncate">{kioskLabel(k)}</span>
                                <span className={`ml-auto text-[11px] ${k.online ? 'text-status-teal-text' : 'text-ink-muted'}`}>
                                  {k.online ? 'Online' : 'Offline'}
                                </span>
                              </SelectItem>
                            ))}
                          </SelectGroup>
                        </>
                      )}
                      {otherLabKiosks.length > 0 && (
                        <>
                          <SelectSeparator />
                          <SelectGroup>
                            <SelectLabel>Assigned to another lab</SelectLabel>
                            {otherLabKiosks.map((k) => (
                              <SelectItem key={k.kiosk_id} value={k.kiosk_id} className="text-xs">
                                <span className="truncate">{kioskLabel(k)}</span>
                                <span className="ml-auto text-[11px] text-ink-muted">
                                  in {k.room_name ?? 'another lab'}
                                </span>
                              </SelectItem>
                            ))}
                          </SelectGroup>
                        </>
                      )}
                    </SelectContent>
                  </Select>
                  <p className="text-xs text-ink-muted">
                    {!kiosksQ.isPending && kiosks.length === 0
                      ? 'No kiosks registered yet. Power on an ESP32 on the LAN or register one in the Kiosks tab.'
                      : 'Choose a registered ESP32 kiosk, or leave unassigned. Register new kiosks in the Kiosks tab.'}
                  </p>
                </Field>
              </section>

              {adding && (
                <section className="space-y-3 md:border-l md:border-hairline md:pl-5">
                  <h3 className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-ink-muted">
                    <MapPin className="size-3.5" /> Location
                  </h3>
                  <LocationPicker
                    point={validLat(form.lat) && validLng(form.lng) ? [Number(form.lat), Number(form.lng)] : null}
                    onPick={(lat, lng) => setForm((f) => f && { ...f, lat: lat.toFixed(6), lng: lng.toFixed(6) })}
                  />
                  <p className="text-xs text-ink-muted">Search a place or click the map to drop the pin. You can fine-tune it and set the geofence radius later.</p>
                  <div className="grid grid-cols-2 gap-3">
                    <Field className="gap-1">
                      <FieldLabel htmlFor="lab-lat" className="text-xs font-medium text-ink-secondary">Latitude</FieldLabel>
                      <Input id="lab-lat" inputMode="decimal" value={form.lat} onChange={(e) => setForm({ ...form, lat: e.target.value })} placeholder="7.8596" aria-invalid={form.lat !== '' && !validLat(form.lat)} className={`${INPUT_CLS} font-mono tabular-nums`} />
                      {form.lat !== '' && !validLat(form.lat) && <p className="text-xs text-status-red-text">Between -90 and 90.</p>}
                    </Field>
                    <Field className="gap-1">
                      <FieldLabel htmlFor="lab-lng" className="text-xs font-medium text-ink-secondary">Longitude</FieldLabel>
                      <Input id="lab-lng" inputMode="decimal" value={form.lng} onChange={(e) => setForm({ ...form, lng: e.target.value })} placeholder="125.0515" aria-invalid={form.lng !== '' && !validLng(form.lng)} className={`${INPUT_CLS} font-mono tabular-nums`} />
                      {form.lng !== '' && !validLng(form.lng) && <p className="text-xs text-status-red-text">Between -180 and 180.</p>}
                    </Field>
                  </div>
                  <Button type="button" variant="subtle" size="sm" className="text-xs gap-2" onClick={useMyLocation} disabled={locating}>
                    {locating ? <Spinner className="w-3.5 h-3.5" /> : <LocateFixed className="w-3.5 h-3.5" />}
                    {locating ? 'Locating…' : 'Use my current location'}
                  </Button>
                </section>
              )}
            </div>
            {formError && (
              <Alert variant="destructive" className="py-2 px-3">
                <AlertDescription className="text-xs">{formError}</AlertDescription>
              </Alert>
            )}
            <div className="flex items-center justify-between gap-2 pt-3 border-t border-hairline">
              <p className="text-xs text-ink-muted">
                {adding && !canSave ? 'Room name and a valid location are required.' : ''}
              </p>
              <div className="flex gap-2">
                <Button type="button" variant="subtle" size="sm" onClick={formGuard.requestClose}>
                  Cancel
                </Button>
                <Button type="submit" variant="primary" size="sm" disabled={saving || !canSave} className="gap-1.5">
                  {saving && <Spinner className="w-3.5 h-3.5" />}
                  {adding ? 'Add laboratory' : 'Save changes'}
                </Button>
              </div>
            </div>
          </form>
        )}
      </Modal>

      <Modal
        isOpen={importOpen}
        onClose={importGuard.requestClose}
        title="Import laboratories from CSV"
        subtitle="Columns: Room Name, Latitude, Longitude, and optional Geofence Radius (m), Kiosk ID, Kiosk Name, Active. Nothing is imported unless every row is valid."
        maxWidth="sm:max-w-2xl"
      >
        {importGuard.dialog}
        <div className="space-y-4">
          <div className="flex items-center gap-2">
            <input ref={fileRef} type="file" accept=".csv,text/csv" className="hidden" onChange={(e) => handleImportFile(e.target.files?.[0])} />
            <Button type="button" variant="subtle" size="sm" className="gap-1.5 text-xs" onClick={() => fileRef.current?.click()}>
              <Upload className="w-3.5 h-3.5" />
              Choose CSV file
            </Button>
            <span className="text-xs text-ink-muted truncate">{importFileName || 'No file chosen'}</span>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="ml-auto gap-1.5 text-xs"
              onClick={() => downloadCsvTemplate('laboratories')}
            >
              <Download className="w-3.5 h-3.5" />
              Template
            </Button>
          </div>
          {importText && (
            <CsvPreview csv={importText} requiredColumns={['room_name', 'location_lat', 'location_lng']} />
          )}
          {importErrors.length > 0 && (
            <div className="space-y-2">
              <div className="text-xs font-semibold text-status-red-text">
                {importErrors.length} problem{importErrors.length === 1 ? '' : 's'} found. Nothing was imported.
              </div>
              <ImportErrorsTable errors={importErrors} />
            </div>
          )}
          <div className="flex justify-end gap-2 pt-1">
            <Button type="button" variant="subtle" size="sm" onClick={importGuard.requestClose}>Cancel</Button>
            <Button type="button" variant="primary" size="sm" onClick={handleImport} disabled={!importText || importLabs.isPending}>
              {importLabs.isPending && <Spinner />}
              Import laboratories
            </Button>
          </div>
        </div>
      </Modal>
    </div>
  );
};
