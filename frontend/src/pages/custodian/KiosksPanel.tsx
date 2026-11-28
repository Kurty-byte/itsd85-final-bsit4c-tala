import React, { useState } from 'react';
import { Tip } from '@/components/app/tip';
import { errorMessage } from '@/lib/api';
import { useCreateKiosk, useDeleteKiosk, useKiosks, useRenameKiosk } from '@/lib/queries';
import { useNow } from '@/lib/useNow';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Field, FieldLabel } from '@/components/ui/field';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Modal } from '@/components/app/modal';
import { ConfirmDialog, useDiscardGuard } from '@/components/app/confirm-dialog';
import { useDirty } from '@/lib/useDirty';
import { DataTable, RowActions } from '@/components/app/data-table';
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '@/components/ui/empty';
import { Spinner } from '@/components/ui/spinner';
import type { ColumnDef } from '@tanstack/react-table';
import type { Kiosk } from '@/types/api';
import { toast } from 'sonner';
import { Pencil, Plus, Radio, Trash2 } from 'lucide-react';

const INPUT_CLS = 'w-full h-8 px-2.5 text-xs bg-surface border-outline rounded-lg text-ink';

function ago(iso: string, now: number): string {
  const min = Math.floor((now - new Date(iso).getTime()) / 60_000);
  if (min < 1) return 'just now';
  if (min < 60) return `${min} min ago`;
  const h = Math.floor(min / 60);
  return h < 24 ? `${h} h ago` : new Date(iso).toLocaleDateString();
}

export const KiosksPanel: React.FC = () => {
  const kiosksQ = useKiosks();
  const createKiosk = useCreateKiosk();
  const renameKiosk = useRenameKiosk();
  const deleteKiosk = useDeleteKiosk();
  const now = useNow();

  const [addOpen, setAddOpen] = useState(false);
  const [newId, setNewId] = useState('');
  const [newName, setNewName] = useState('');
  const [addError, setAddError] = useState<string | null>(null);

  const [renameTarget, setRenameTarget] = useState<{ kiosk_id: string; name: string } | null>(null);
  const [renameError, setRenameError] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<Kiosk | null>(null);

  const kiosks = kiosksQ.data ?? [];
  const closeAdd = () => { setAddOpen(false); setNewId(''); setNewName(''); };
  const addGuard = useDiscardGuard(useDirty(addOpen, [newId, newName]), closeAdd);
  const renameGuard = useDiscardGuard(useDirty(renameTarget !== null, renameTarget), () => setRenameTarget(null));

  const handleCreate = (e: React.FormEvent) => {
    e.preventDefault();
    setAddError(null);
    createKiosk.mutate(
      { kiosk_id: newId.trim(), name: newName.trim() || undefined },
      {
        onSuccess: (k) => {
          toast.success(`Registered kiosk "${k.name}"`);
          setAddOpen(false);
          setNewId('');
          setNewName('');
        },
        onError: (err) => setAddError(errorMessage(err)),
      },
    );
  };

  const handleRename = (e: React.FormEvent) => {
    e.preventDefault();
    if (!renameTarget) return;
    setRenameError(null);
    renameKiosk.mutate(
      { kiosk_id: renameTarget.kiosk_id, name: renameTarget.name.trim() },
      {
        onSuccess: (k) => {
          toast.success(`Renamed kiosk to "${k.name}"`);
          setRenameTarget(null);
        },
        onError: (err) => setRenameError(errorMessage(err)),
      },
    );
  };

  const columns: ColumnDef<Kiosk>[] = [
    {
      id: 'name',
      header: 'Display Name',
      accessorFn: (k) => k.name,
      cell: ({ row: { original: k } }) => (
        <div>
          <div className="font-semibold text-ink">{k.name}</div>
          <div className="text-[11px] font-mono text-ink-muted">{k.kiosk_id}</div>
        </div>
      ),
    },
    {
      id: 'room',
      header: 'Assigned Laboratory',
      accessorFn: (k) => k.room_name ?? '',
      cell: ({ row: { original: k } }) =>
        k.room_name ? (
          <span className="font-medium text-ink">{k.room_name}</span>
        ) : (
          <Badge variant="secondary" className="bg-status-slate-bg text-status-slate-text">
            Unassigned (Enrollment Desk)
          </Badge>
        ),
    },
    {
      id: 'status',
      header: 'Live Status',
      enableSorting: false,
      cell: ({ row: { original: k } }) => (
        <div className="flex flex-wrap items-center gap-2">
          {k.online ? (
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
              Offline{k.last_seen_at ? ` · ${ago(k.last_seen_at, now)}` : ''}
            </Badge>
            </Tip>
          )}
          {typeof k.offline_queue_count === 'number' && k.offline_queue_count > 0 && (
            <Tip label={'Taps saved on the kiosk while offline, waiting to upload.'}>
            <Badge variant="secondary" className="bg-status-amber-bg text-status-amber-text font-mono">
              {k.offline_queue_count} queued
            </Badge>
            </Tip>
          )}
        </div>
      ),
    },
    {
      id: 'actions',
      header: 'Actions',
      enableSorting: false,
      enableHiding: false,
      meta: { align: 'right' },
      cell: ({ row: { original: k } }) => (
        <RowActions
          label={k.name}
          items={[
            { label: 'Rename', icon: <Pencil />, onSelect: () => { setRenameError(null); setRenameTarget({ kiosk_id: k.kiosk_id, name: k.name }); } },
            { label: 'Delete', icon: <Trash2 />, destructive: true, hidden: Boolean(k.lab_id), separator: true, onSelect: () => setDeleteTarget(k) },
          ]}
        />
      ),
    },
  ];

  return (
    <div className="space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="font-display font-semibold text-base text-ink">Registered ESP32 Kiosks</h2>
          <p className="text-[13px] text-ink-muted mt-0.5">
            Devices auto-register on their first MQTT heartbeat. Rename kiosks here without reflashing firmware; unassigned kiosks can still run Card Enrollment mode.
          </p>
        </div>
        <Button variant="primary" size="sm" onClick={() => { setAddError(null); setAddOpen(true); }} className="text-xs gap-1.5 self-start sm:self-auto">
          <Plus className="w-3.5 h-3.5" />
          Register Kiosk
        </Button>
      </div>

      {kiosksQ.isError && (
        <Alert variant="destructive" className="py-2 px-3">
          <AlertDescription className="text-xs">{errorMessage(kiosksQ.error)}</AlertDescription>
        </Alert>
      )}

      <DataTable
        tableId="kiosks"
        columns={columns}
        data={kiosks}
        getRowId={(k) => k.kiosk_id}
        isLoading={kiosksQ.isPending}
        empty={
          <Empty className="py-12">
            <EmptyMedia><Radio className="w-8 h-8 text-ink-muted/50" /></EmptyMedia>
            <EmptyHeader>
              <EmptyTitle className="font-semibold text-ink text-sm">No kiosks registered yet</EmptyTitle>
              <EmptyDescription className="text-xs text-ink-muted">
                Power on an ESP32 kiosk on the LAN or register its hardware ID manually.
              </EmptyDescription>
            </EmptyHeader>
          </Empty>
        }
      />

      <Modal isOpen={addOpen} onClose={addGuard.requestClose} title="Register Kiosk" subtitle="Hardware Kiosk ID must match the ESP32 DEVICE_ID." maxWidth="sm:max-w-sm">
        {addGuard.dialog}
        <form onSubmit={handleCreate} className="space-y-3.5">
          <Field className="gap-1">
            <FieldLabel htmlFor="kiosk-add-id" className="text-xs font-medium text-ink-secondary">Hardware Kiosk ID</FieldLabel>
            <Input id="kiosk-add-id" autoFocus required maxLength={50} placeholder="e.g. kiosk-desk" value={newId} onChange={(e) => setNewId(e.target.value)} className={`${INPUT_CLS} font-mono`} />
          </Field>
          <Field className="gap-1">
            <FieldLabel htmlFor="kiosk-add-name" className="text-xs font-medium text-ink-secondary">Display Name (optional)</FieldLabel>
            <Input id="kiosk-add-name" maxLength={100} placeholder="e.g. CCS Desk – Enrollment" value={newName} onChange={(e) => setNewName(e.target.value)} className={INPUT_CLS} />
          </Field>
          {addError && <Alert variant="destructive" className="py-2 px-3"><AlertDescription className="text-xs">{addError}</AlertDescription></Alert>}
          <div className="flex justify-end gap-2 pt-1">
            <Button type="button" variant="subtle" size="sm" onClick={addGuard.requestClose}>Cancel</Button>
            <Button type="submit" variant="primary" size="sm" disabled={!newId.trim() || createKiosk.isPending}>
              {createKiosk.isPending && <Spinner className="w-3.5 h-3.5 mr-1" />}
              Register
            </Button>
          </div>
        </form>
      </Modal>

      <Modal isOpen={renameTarget !== null} onClose={renameGuard.requestClose} title="Rename Kiosk" subtitle={renameTarget ? `Hardware ID: ${renameTarget.kiosk_id}` : ''} maxWidth="sm:max-w-sm">
        {renameGuard.dialog}
        {renameTarget && (
          <form onSubmit={handleRename} className="space-y-3.5">
            <Field className="gap-1">
              <FieldLabel htmlFor="kiosk-rename" className="text-xs font-medium text-ink-secondary">Friendly Display Name</FieldLabel>
              <Input id="kiosk-rename" autoFocus required maxLength={100} value={renameTarget.name} onChange={(e) => setRenameTarget({ ...renameTarget, name: e.target.value })} placeholder="e.g. Lab 1 – Entrance" className={INPUT_CLS} />
            </Field>
            {renameError && <Alert variant="destructive" className="py-2 px-3"><AlertDescription className="text-xs">{renameError}</AlertDescription></Alert>}
            <div className="flex justify-end gap-2 pt-1">
              <Button type="button" variant="subtle" size="sm" onClick={renameGuard.requestClose}>Cancel</Button>
              <Button type="submit" variant="primary" size="sm" disabled={!renameTarget.name.trim() || renameKiosk.isPending}>
                Save Name
              </Button>
            </div>
          </form>
        )}
      </Modal>

      <ConfirmDialog
        open={deleteTarget !== null}
        onOpenChange={(o) => !o && setDeleteTarget(null)}
        title={`Delete kiosk "${deleteTarget?.name}"?`}
        description="Removes the kiosk from the registry. If it reconnects later, it will re-register automatically."
        confirmLabel="Delete kiosk"
        destructive
        pending={deleteKiosk.isPending}
        onConfirm={() => {
          if (!deleteTarget) return;
          deleteKiosk.mutate(deleteTarget.kiosk_id, {
            onSuccess: () => { toast.success('Kiosk removed'); setDeleteTarget(null); },
            onError: (e) => { toast.error(errorMessage(e)); setDeleteTarget(null); },
          });
        }}
      />
    </div>
  );
};
