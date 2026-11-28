import React, { useState } from 'react';
import { errorMessage } from '@/lib/api';
import { useAdvanceSemester } from '@/lib/queries';
import { useDirty } from '@/lib/useDirty';
import { useDiscardGuard } from '@/components/app/confirm-dialog';
import { Modal } from '@/components/app/modal';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Field, FieldLabel } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { Spinner } from '@/components/ui/spinner';
import { toast } from 'sonner';
import type { Semester } from '@/types/api';

interface SemesterAdvanceDialogProps {
  open: boolean;
  onClose: () => void;
  onAdvanced?: (semester: Semester) => void;
}

export const SemesterAdvanceDialog: React.FC<SemesterAdvanceDialogProps> = ({ open, onClose, onAdvanced }) => {
  const advanceSemester = useAdvanceSemester();
  const [newSemName, setNewSemName] = useState('');
  const [confirmPhrase, setConfirmPhrase] = useState('');
  const [advanceError, setAdvanceError] = useState<string | null>(null);

  const resetAndClose = () => {
    setNewSemName('');
    setConfirmPhrase('');
    setAdvanceError(null);
    onClose();
  };

  const guard = useDiscardGuard(useDirty(open, [newSemName, confirmPhrase]), resetAndClose);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setAdvanceError(null);
    advanceSemester.mutate(newSemName.trim(), {
      onSuccess: (r) => {
        toast.success(`Started "${r.semester.name}" (${r.cleared_section_bindings} section binding(s) cleared, ${r.archived_batches} batch(es) archived)`);
        onAdvanced?.(r.semester);
        resetAndClose();
      },
      onError: (err) => setAdvanceError(errorMessage(err)),
    });
  };

  return (
    <Modal
      isOpen={open}
      onClose={guard.requestClose}
      title="Advance to Next Semester"
      subtitle="Starts a clean term. This cannot be undone."
      maxWidth="sm:max-w-md"
    >
      {guard.dialog}
      <form onSubmit={handleSubmit} className="space-y-4 text-xs">
        <Alert className="py-2.5 px-3 bg-status-amber-bg/50 border-status-amber-dot/30">
          <AlertDescription className="text-xs text-status-amber-text space-y-1">
            <div>Moving to a new semester will:</div>
            <ul className="list-disc pl-4 space-y-0.5">
              <li>Archive all current schedules (read-only; attendance history is preserved).</li>
              <li>Unbind all students from their sections (section labels stay intact).</li>
              <li>Archive all active bulk enrollment batches.</li>
            </ul>
          </AlertDescription>
        </Alert>

        <Field className="gap-1">
          <FieldLabel htmlFor="new-sem-name" className="text-xs font-medium text-ink-secondary">New Semester Name</FieldLabel>
          <Input
            id="new-sem-name"
            autoFocus
            required
            maxLength={100}
            placeholder="e.g. AY 2026-2027 · 2nd Semester"
            value={newSemName}
            onChange={(e) => setNewSemName(e.target.value)}
            className="h-8 text-xs"
          />
        </Field>

        <Field className="gap-1">
          <FieldLabel htmlFor="confirm-sem-phrase" className="text-xs font-medium text-ink-secondary">
            Type <span className="font-mono font-bold text-ink">RESET SEMESTER</span> to confirm
          </FieldLabel>
          <Input
            id="confirm-sem-phrase"
            required
            placeholder="RESET SEMESTER"
            value={confirmPhrase}
            onChange={(e) => setConfirmPhrase(e.target.value)}
            className="h-8 text-xs font-mono"
          />
        </Field>

        {advanceError && (
          <Alert variant="destructive" className="py-2 px-3">
            <AlertDescription className="text-xs">{advanceError}</AlertDescription>
          </Alert>
        )}

        <div className="flex justify-end gap-2 pt-1">
          <Button type="button" variant="subtle" size="sm" onClick={guard.requestClose}>Cancel</Button>
          <Button
            type="submit"
            variant="danger"
            size="sm"
            disabled={!newSemName.trim() || confirmPhrase.trim() !== 'RESET SEMESTER' || advanceSemester.isPending}
          >
            {advanceSemester.isPending && <Spinner className="w-3.5 h-3.5 mr-1" />}
            Advance Semester
          </Button>
        </div>
      </form>
    </Modal>
  );
};
