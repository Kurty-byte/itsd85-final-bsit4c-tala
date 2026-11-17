import React, { useState } from 'react';
import { useSmartLabStore } from '../../store/useSmartLabStore';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Field, FieldLabel } from '@/components/ui/field';
import { Switch } from '@/components/ui/switch';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Modal } from '@/components/app/modal';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { TablePagination } from '@/components/app/table-pagination';
import { usePagination } from '../../lib/usePagination';
import { isActive, type LabInput } from '../../lib/admin';
import type { Laboratory } from '../../types/domain';
import { toast } from 'sonner';
import { Building2, Pencil, Trash2 } from 'lucide-react';

const INPUT_CLS = 'w-full h-8 px-2.5 text-xs bg-surface border-outline rounded-lg text-ink';

export interface LabFormState {
  id: string | null; // null while adding
  room_name: string;
  kiosk_id: string;
}

// The form state lives in the page so the header's Add Laboratory button can open it directly.
export const LaboratoriesPanel: React.FC<{
  form: LabFormState | null;
  setForm: (f: LabFormState | null) => void;
}> = ({ form, setForm }) => {
  const { state, currentLab, setSelectedLabId, addLab, updateLab, setLabActive, deleteLab } = useSmartLabStore();

  const { page, setPage, pageItems, totalPages, total, from, to, pageSize, setPageSize } = usePagination(state.labs, 5);
  const [formError, setFormError] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<Laboratory | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const openEdit = (lab: Laboratory) => {
    setFormError(null);
    setForm({ id: lab.id, room_name: lab.room_name, kiosk_id: lab.kiosk_id });
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!form) return;
    const existing = form.id ? state.labs.find((l) => l.id === form.id) : null;
    // A new lab starts at the current lab's pin; the map below fine-tunes it.
    const base = existing ?? currentLab;
    const input: LabInput = {
      room_name: form.room_name,
      kiosk_id: form.kiosk_id,
      location_lat: base.location_lat,
      location_lng: base.location_lng,
      geofence_radius_m: existing ? existing.geofence_radius_m : 50,
    };
    const result = form.id ? updateLab(form.id, input) : addLab(input);
    if (!result.ok) {
      setFormError(result.error);
      return;
    }
    const newId = (result as { id?: string }).id;
    if (!form.id && newId) setSelectedLabId(newId);
    toast.success(form.id ? 'Laboratory updated' : 'Laboratory added. Set its map pin below.');
    setFormError(null);
    setForm(null);
  };

  const closeForm = () => {
    setFormError(null);
    setForm(null);
  };

  const handleToggleActive = (lab: Laboratory, active: boolean) => {
    const result = setLabActive(lab.id, active);
    if (!result.ok) toast.error(result.error);
    else toast.success(`${lab.room_name} ${active ? 'activated' : 'deactivated'}`);
  };

  const handleConfirmDelete = () => {
    if (!deleteTarget) return;
    const result = deleteLab(deleteTarget.id);
    if (!result.ok) {
      setDeleteError(result.error);
      return;
    }
    toast.success(`Deleted ${deleteTarget.room_name}`);
    setDeleteTarget(null);
  };

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <Building2 className="w-4 h-4 text-action" />
          <h2 className="font-display font-semibold text-sm text-ink">Laboratories</h2>
        </div>
      </div>

      <Card className="border border-hairline shadow-sm overflow-hidden">
        <Table>
          <TableHeader className="bg-surface-low border-b border-hairline text-ink-muted uppercase text-xs tracking-wider select-none">
            <TableRow>
              <TableHead className="py-3 px-4">Room</TableHead>
              <TableHead className="py-3 px-4">Kiosk ID</TableHead>
              <TableHead className="py-3 px-4">PCs</TableHead>
              <TableHead className="py-3 px-4">Schedules</TableHead>
              <TableHead className="py-3 px-4">Active</TableHead>
              <TableHead className="py-3 px-4 text-right">Actions</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody className="divide-y divide-hairline">
            {pageItems.map((lab) => {
              const selected = lab.id === currentLab.id;
              return (
                <TableRow key={lab.id} className={selected ? 'bg-action/5' : 'hover:bg-surface-low/60'}>
                  <TableCell className="py-3 px-4 font-semibold text-ink">
                    {lab.room_name}
                    {selected && (
                      <span className="ml-2 px-1.5 py-0.5 rounded-full text-xs font-medium bg-status-blue-bg text-status-blue-text">
                        Selected
                      </span>
                    )}
                  </TableCell>
                  <TableCell className="py-3 px-4 font-mono text-ink-secondary">{lab.kiosk_id}</TableCell>
                  <TableCell className="py-3 px-4 font-mono">
                    {state.workstations.filter((w) => w.lab_id === lab.id).length}
                  </TableCell>
                  <TableCell className="py-3 px-4 font-mono">
                    {state.schedules.filter((s) => s.lab_id === lab.id).length}
                  </TableCell>
                  <TableCell className="py-3 px-4">
                    <Switch
                      checked={isActive(lab)}
                      onCheckedChange={(v) => handleToggleActive(lab, v)}
                      aria-label={`${lab.room_name} active`}
                    />
                  </TableCell>
                  <TableCell className="py-3 px-4">
                    <div className="flex justify-end gap-1">
                      {!selected && isActive(lab) && (
                        <Button variant="subtle" size="sm" className="text-xs" onClick={() => setSelectedLabId(lab.id)}>
                          Select
                        </Button>
                      )}
                      <Button variant="ghost" size="icon-sm" aria-label={`Edit ${lab.room_name}`} onClick={() => openEdit(lab)}>
                        <Pencil className="size-3.5" />
                      </Button>
                      <Button
                        variant="ghost"
                        size="icon-sm"
                        aria-label={`Delete ${lab.room_name}`}
                        onClick={() => {
                          setDeleteError(null);
                          setDeleteTarget(lab);
                        }}
                      >
                        <Trash2 className="size-3.5" />
                      </Button>
                    </div>
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
        <div className="px-4 pb-3">
          <TablePagination
            page={page}
            totalPages={totalPages}
            total={total}
            from={from}
            to={to}
            onPageChange={setPage}
            pageSize={pageSize}
            onPageSizeChange={setPageSize}
          />
        </div>
      </Card>

      <Modal
        isOpen={form !== null}
        onClose={closeForm}
        title={form?.id ? 'Edit Laboratory' : 'Add Laboratory'}
        subtitle={form?.id ? 'Map pin and geofence are edited below.' : 'It starts at the current lab\'s map pin with a 50 m geofence.'}
        maxWidth="sm:max-w-md"
      >
        {form && (
          <form onSubmit={handleSubmit} className="space-y-3.5">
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
              <FieldLabel htmlFor="lab-kiosk" className="text-xs font-medium text-ink-secondary">Kiosk ID</FieldLabel>
              <Input
                id="lab-kiosk"
                maxLength={50}
                value={form.kiosk_id}
                onChange={(e) => setForm({ ...form, kiosk_id: e.target.value })}
                placeholder="e.g. kiosk-lab26"
                className={INPUT_CLS}
              />
            </Field>
            {formError && (
              <Alert variant="destructive" className="py-2 px-3">
                <AlertDescription className="text-xs">{formError}</AlertDescription>
              </Alert>
            )}
            <div className="flex justify-end gap-2 pt-1">
              <Button type="button" variant="subtle" size="sm" onClick={closeForm}>
                Cancel
              </Button>
              <Button type="submit" variant="primary" size="sm">
                {form.id ? 'Save changes' : 'Add laboratory'}
              </Button>
            </div>
          </form>
        )}
      </Modal>

      <Modal
        isOpen={deleteTarget !== null}
        onClose={() => setDeleteTarget(null)}
        title={`Delete ${deleteTarget?.room_name ?? 'laboratory'}?`}
        subtitle="Its PCs, class schedules and rosters are deleted too. It cannot be undone."
        maxWidth="sm:max-w-sm"
      >
        <div className="space-y-4">
          {deleteError && (
            <Alert variant="destructive" className="py-2 px-3">
              <AlertDescription className="text-xs">{deleteError}</AlertDescription>
            </Alert>
          )}
          <div className="flex justify-end gap-2">
            <Button type="button" variant="subtle" size="sm" onClick={() => setDeleteTarget(null)}>
              Cancel
            </Button>
            <Button type="button" variant="danger" size="sm" onClick={handleConfirmDelete}>
              Delete laboratory
            </Button>
          </div>
        </div>
      </Modal>
    </div>
  );
};
