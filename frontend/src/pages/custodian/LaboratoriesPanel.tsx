import React, { useState } from 'react';
import { errorMessage } from '@/lib/api';
import { useLab } from '@/lib/lab';
import { useCreateLab, useDeleteLab, useUpdateLab } from '@/lib/queries';
import { useNow } from '@/lib/useNow';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Field, FieldLabel } from '@/components/ui/field';
import { Switch } from '@/components/ui/switch';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '@/components/ui/empty';
import { Modal } from '@/components/app/modal';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import type { Laboratory } from '../../types/api';
import { Badge } from '@/components/ui/badge';
import { ConfirmDialog } from '@/components/app/confirm-dialog';
import { SetupChecklist } from './SetupChecklist';
import { LocationPicker } from './LocationPicker';
import { Spinner } from '@/components/ui/spinner';
import { toast } from 'sonner';
import { Building2, LocateFixed, MapPin, Pencil, Plus, Trash2 } from 'lucide-react';

const INPUT_CLS = 'w-full h-8 px-2.5 text-xs bg-surface border-outline rounded-lg text-ink';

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

/** "Last tap" is not a live heartbeat: it only says when the kiosk last scanned a card. */
const KioskStatus: React.FC<{ lab: Laboratory; now: number }> = ({ lab, now }) => {
  if (!lab.kiosk_id) return <Badge variant="secondary" className="bg-status-amber-bg text-status-amber-text">No kiosk</Badge>;
  return (
    <div className="flex items-center gap-2">
      <span className="font-mono text-ink-secondary">{lab.kiosk_id}</span>
      {lab.kiosk_last_seen_at ? (
        <Badge variant="secondary" className="bg-status-teal-bg text-status-teal-text">Last tap {ago(lab.kiosk_last_seen_at, now)}</Badge>
      ) : (
        <Badge variant="secondary" className="bg-status-slate-bg text-status-slate-text">No taps yet</Badge>
      )}
    </div>
  );
};

export const LaboratoriesPanel: React.FC<{
  labs: Laboratory[];
  onCalibrateGeofence?: (lab: Laboratory) => void;
}> = ({ labs, onCalibrateGeofence }) => {
  const { selectedLabId, setSelectedLabId } = useLab();
  const now = useNow();
  const createLab = useCreateLab();
  const updateLab = useUpdateLab();
  const deleteLab = useDeleteLab();
  const [form, setForm] = useState<FormState | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [locating, setLocating] = useState(false);
  const [moveFrom, setMoveFrom] = useState<Laboratory | null>(null); // lab that currently holds the kiosk being assigned
  const [deactivateTarget, setDeactivateTarget] = useState<Laboratory | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<Laboratory | null>(null);

  const adding = form?.id === null;
  const saving = createLab.isPending || updateLab.isPending;
  const selectedLab = labs.find((l) => l.id === selectedLabId);

  const openAdd = () => { setFormError(null); setForm(EMPTY_FORM); };
  const openEdit = (lab: Laboratory) => {
    setFormError(null);
    setForm({ id: lab.id, room_name: lab.room_name, kiosk_id: lab.kiosk_id ?? '', lat: '', lng: '' });
  };
  const closeForm = () => { setFormError(null); setForm(null); setMoveFrom(null); };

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

  return (
    <div className="space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="font-display font-semibold text-base text-ink">Registered Rooms</h2>
          <p className="text-[13px] text-ink-muted mt-0.5">
            Assign each laboratory its ESP32 door kiosk and toggle active availability.
          </p>
        </div>
        <Button variant="primary" className="text-xs gap-2 shadow-xs cursor-pointer self-start sm:self-auto" onClick={openAdd}>
          <Plus className="w-3.5 h-3.5" />
          Add laboratory
        </Button>
      </div>

      {selectedLab && <SetupChecklist lab={selectedLab} onAssignKiosk={() => openEdit(selectedLab)} />}

      {labs.length === 0 ? (
        <Card className="border border-hairline shadow-sm">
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
        </Card>
      ) : (
        <Card className="border border-hairline shadow-sm overflow-hidden">
          <Table>
            <TableHeader sticky className="bg-surface-low border-b border-hairline text-ink-muted uppercase text-xs tracking-wider select-none">
              <TableRow>
                <TableHead className="py-3 px-4">Room</TableHead>
                <TableHead className="py-3 px-4">Kiosk</TableHead>
                <TableHead className="py-3 px-4">Active</TableHead>
                <TableHead className="py-3 px-4 text-right">Actions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody className="divide-y divide-hairline">
              {labs.map((lab) => {
                const selected = lab.id === selectedLabId;
                return (
                  <TableRow key={lab.id} className={selected ? 'bg-action/5' : 'hover:bg-surface-low/60'}>
                    <TableCell className="py-3 px-4 font-semibold text-ink">
                      {lab.room_name}
                      {selected && <Badge variant="secondary" className="ml-2 bg-status-blue-bg text-status-blue-text">Selected</Badge>}
                    </TableCell>
                    <TableCell className="py-3 px-4"><KioskStatus lab={lab} now={now} /></TableCell>
                    <TableCell className="py-3 px-4">
                      <Switch
                        checked={lab.is_active}
                        disabled={updateLab.isPending}
                        onCheckedChange={(v) => (v ? handleToggleActive(lab, true) : setDeactivateTarget(lab))}
                        aria-label={`${lab.room_name} active`}
                      />
                    </TableCell>
                    <TableCell className="py-3 px-4">
                      <div className="flex justify-end gap-1">
                        {!selected && lab.is_active && (
                          <Button variant="subtle" size="sm" className="text-xs" onClick={() => setSelectedLabId(lab.id)}>
                            Select
                          </Button>
                        )}
                        {onCalibrateGeofence && (
                          <Button
                            variant="subtle"
                            size="sm"
                            className="text-xs gap-1"
                            onClick={() => onCalibrateGeofence(lab)}
                          >
                            <MapPin className="size-3 text-action" />
                            Geofence
                          </Button>
                        )}
                        <Button variant="ghost" size="icon-sm" aria-label={`Edit ${lab.room_name}`} onClick={() => openEdit(lab)}>
                          <Pencil className="size-3.5" />
                        </Button>
                        <Button variant="ghost" size="icon-sm" aria-label={`Delete ${lab.room_name}`} onClick={() => setDeleteTarget(lab)}>
                          <Trash2 className="size-3.5 text-status-red-text" />
                        </Button>
                      </div>
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </Card>
      )}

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
        onClose={closeForm}
        title={adding ? 'Add Laboratory' : 'Edit Laboratory'}
        subtitle={adding ? 'Name the room, then pin where it is.' : 'Map pin and geofence are edited under Geofence Calibration.'}
        maxWidth={adding ? 'sm:max-w-3xl' : 'sm:max-w-md'}
      >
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
                  <FieldLabel htmlFor="lab-kiosk" className="text-xs font-medium text-ink-secondary">Kiosk ID (optional)</FieldLabel>
                  <Input
                    id="lab-kiosk"
                    maxLength={50}
                    value={form.kiosk_id}
                    onChange={(e) => setForm({ ...form, kiosk_id: e.target.value })}
                    placeholder="e.g. kiosk-lab25"
                    className={`${INPUT_CLS} font-mono`}
                  />
                  <p className="text-xs text-ink-muted">The ID the ESP32 reader publishes with. Leave empty for a lab without a kiosk.</p>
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
                <Button type="button" variant="subtle" size="sm" onClick={closeForm}>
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
    </div>
  );
};
