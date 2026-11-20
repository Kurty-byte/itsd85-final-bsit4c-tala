import React, { useState } from 'react';
import { errorMessage } from '@/lib/api';
import { useLab } from '@/lib/lab';
import { useUpdateLab } from '@/lib/queries';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Field, FieldLabel } from '@/components/ui/field';
import { Switch } from '@/components/ui/switch';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Modal } from '@/components/app/modal';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import type { Laboratory } from '../../types/api';
import { Badge } from '@/components/ui/badge';
import { ConfirmDialog } from '@/components/app/confirm-dialog';
import { toast } from 'sonner';
import { Building2, Pencil } from 'lucide-react';

const INPUT_CLS = 'w-full h-8 px-2.5 text-xs bg-surface border-outline rounded-lg text-ink';

export interface LabFormState {
  id: string;
  room_name: string;
  kiosk_id: string;
}

export const LaboratoriesPanel: React.FC<{ labs: Laboratory[] }> = ({ labs }) => {
  const { selectedLabId, setSelectedLabId } = useLab();
  const updateLab = useUpdateLab();
  const [form, setForm] = useState<LabFormState | null>(null);
  const [deactivateTarget, setDeactivateTarget] = useState<Laboratory | null>(null);
  const [formError, setFormError] = useState<string | null>(null);

  const openEdit = (lab: Laboratory) => {
    setFormError(null);
    setForm({ id: lab.id, room_name: lab.room_name, kiosk_id: lab.kiosk_id });
  };

  const closeForm = () => {
    setFormError(null);
    setForm(null);
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!form) return;
    updateLab.mutate(
      { id: form.id, room_name: form.room_name.trim(), kiosk_id: form.kiosk_id.trim() },
      {
        onSuccess: () => { toast.success('Laboratory updated'); closeForm(); },
        onError: (err) => setFormError(errorMessage(err)),
      },
    );
  };

  const handleToggleActive = (lab: Laboratory, active: boolean) =>
    updateLab.mutate(
      { id: lab.id, is_active: active },
      {
        onSuccess: () => { setDeactivateTarget(null); toast.success(`${lab.room_name} ${active ? 'activated' : 'deactivated'}`); },
        onError: (err) => { setDeactivateTarget(null); toast.error(errorMessage(err)); },
      },
    );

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
                    {selected && (
                      <Badge variant="secondary" className="ml-2 bg-status-blue-bg text-status-blue-text">Selected</Badge>
                    )}
                  </TableCell>
                  <TableCell className="py-3 px-4 font-mono text-ink-secondary">{lab.kiosk_id}</TableCell>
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
                      <Button variant="ghost" size="icon-sm" aria-label={`Edit ${lab.room_name}`} onClick={() => openEdit(lab)}>
                        <Pencil className="size-3.5" />
                      </Button>
                    </div>
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </Card>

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

      <Modal
        isOpen={form !== null}
        onClose={closeForm}
        title="Edit Laboratory"
        subtitle="Map pin and geofence are edited above."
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
              <Button type="submit" variant="primary" size="sm" disabled={updateLab.isPending}>
                Save changes
              </Button>
            </div>
          </form>
        )}
      </Modal>
    </div>
  );
};
