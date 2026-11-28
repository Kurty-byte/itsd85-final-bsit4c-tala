import React, { useState } from 'react';
import { errorMessage } from '@/lib/api';
import { useManualCheckIn, useManualCheckout, useManualSeat, useReassignPc, useRoster } from '@/lib/queries';
import { Modal } from '@/components/app/modal';
import { useDiscardGuard } from '@/components/app/confirm-dialog';
import { useDirty } from '@/lib/useDirty';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Spinner } from '@/components/ui/spinner';
import { toast } from 'sonner';
import type { Role, Schedule, SessionView, Workstation } from '@/types/api';
import { ArrowRightLeft, LogOut, Monitor, UserPlus } from 'lucide-react';

interface ManualCheckInModalProps {
  open: boolean;
  onClose: () => void;
  schedule: Schedule;
  workstations: Workstation[];
  activeSessions: SessionView[];
  defaultWorkstationId?: string | null;
}

export const ManualCheckInModal: React.FC<ManualCheckInModalProps> = ({
  open,
  onClose,
  schedule,
  workstations,
  activeSessions,
  defaultWorkstationId = null,
}) => {
  const roster = useRoster(open ? schedule.id : undefined);
  const checkIn = useManualCheckIn();
  const [studentId, setStudentId] = useState('');
  const [pcId, setPcId] = useState<string>(defaultWorkstationId ?? 'NONE');
  const [error, setError] = useState<string | null>(null);

  const inRoom = new Set(
    activeSessions.filter((s) => s.status === 'PENDING_SEAT' || s.status === 'OCCUPIED').map((s) => s.user_id),
  );
  const eligible = (roster.data ?? []).filter((m) => !inRoom.has(m.id));
  const availablePcs = [...workstations].filter((w) => w.status === 'AVAILABLE').sort((a, b) => a.pc_number - b.pc_number);

  const handleClose = () => {
    setError(null);
    setStudentId('');
    setPcId(defaultWorkstationId ?? 'NONE');
    onClose();
  };
  const guard = useDiscardGuard(useDirty(open, [studentId, pcId]), handleClose);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!studentId) return;
    setError(null);
    checkIn.mutate(
      { schedule_id: schedule.id, user_id: studentId, workstation_id: pcId === 'NONE' ? null : pcId },
      {
        onSuccess: (s) => {
          toast.success(`${s.full_name} checked in${s.pc_number ? ` at PC-${String(s.pc_number).padStart(2, '0')}` : ''}`);
          handleClose();
        },
        onError: (err) => setError(errorMessage(err)),
      },
    );
  };

  return (
    <Modal
      isOpen={open}
      onClose={guard.requestClose}
      title="Manual Check-In"
      subtitle={`${schedule.subject_code}${schedule.section ? ` · ${schedule.section}` : ''} · Audited fallback for forgotten card`}
      maxWidth="sm:max-w-md"
    >
      {guard.dialog}
      <form onSubmit={handleSubmit} className="space-y-4 text-xs">
        <div className="space-y-1.5">
          <Label htmlFor="manual-student" className="text-xs font-medium text-ink-secondary">Roster Student</Label>
          <Select value={studentId} onValueChange={(v) => setStudentId(v ?? '')} disabled={roster.isPending || eligible.length === 0}>
            <SelectTrigger id="manual-student" className="w-full h-9 text-xs bg-surface border-outline text-ink">
              <SelectValue placeholder={roster.isPending ? 'Loading roster...' : eligible.length ? 'Select student' : 'All roster students already checked in'} />
            </SelectTrigger>
            <SelectContent>
              <SelectGroup>
                {eligible.map((m) => (
                  <SelectItem key={m.id} value={m.id}>
                    {m.full_name}{m.student_id ? ` (${m.student_id})` : ''}
                  </SelectItem>
                ))}
              </SelectGroup>
            </SelectContent>
          </Select>
        </div>

        <div className="space-y-1.5">
          <Label htmlFor="manual-pc" className="text-xs font-medium text-ink-secondary">Workstation (optional)</Label>
          <Select value={pcId} onValueChange={(v) => setPcId(v ?? 'NONE')}>
            <SelectTrigger id="manual-pc" className="w-full h-9 text-xs bg-surface border-outline text-ink">
              <SelectValue placeholder="Leave unassigned (student scans QR)" />
            </SelectTrigger>
            <SelectContent>
              <SelectGroup>
                <SelectItem value="NONE">None — let student scan PC QR code</SelectItem>
                {availablePcs.map((w) => (
                  <SelectItem key={w.id} value={w.id}>
                    PC-{String(w.pc_number).padStart(2, '0')} (Available)
                  </SelectItem>
                ))}
              </SelectGroup>
            </SelectContent>
          </Select>
          <p className="text-[11px] text-ink-muted">
            Leaving blank sets status to Pending Seat; selecting a PC seats the student immediately.
          </p>
        </div>

        {error && (
          <Alert variant="destructive" className="py-2 px-3">
            <AlertDescription className="text-xs">{error}</AlertDescription>
          </Alert>
        )}

        <div className="flex justify-end gap-2 pt-2 border-t border-hairline">
          <Button type="button" variant="subtle" size="sm" onClick={guard.requestClose}>Cancel</Button>
          <Button type="submit" variant="primary" size="sm" disabled={!studentId || checkIn.isPending} className="gap-1.5">
            {checkIn.isPending ? <Spinner className="size-3.5" /> : <UserPlus className="size-3.5" />}
            Check In Student
          </Button>
        </div>
      </form>
    </Modal>
  );
};

interface SessionFallbackControlsProps {
  session: SessionView;
  workstations: Workstation[];
  role: Role;
  onDone: () => void;
}

export const SessionFallbackControls: React.FC<SessionFallbackControlsProps> = ({
  session,
  workstations,
  role,
  onDone,
}) => {
  const manualSeat = useManualSeat();
  const manualCheckout = useManualCheckout();
  const reassignPc = useReassignPc();

  const [seatPcId, setSeatPcId] = useState('');
  const [movePcId, setMovePcId] = useState('');
  const [markMaint, setMarkMaint] = useState(false);

  const availablePcs = [...workstations]
    .filter((w) => w.status === 'AVAILABLE' && w.id !== session.workstation_id)
    .sort((a, b) => a.pc_number - b.pc_number);

  const handleSeat = () => {
    if (!seatPcId) return;
    manualSeat.mutate(
      { id: session.id, workstation_id: seatPcId },
      {
        onSuccess: (s) => {
          toast.success(`Assigned PC-${String(s.pc_number ?? 0).padStart(2, '0')} to ${s.full_name}`);
          setSeatPcId('');
          onDone();
        },
        onError: (e) => toast.error(errorMessage(e)),
      },
    );
  };

  const handleReassign = () => {
    if (!movePcId) return;
    reassignPc.mutate(
      { id: session.id, workstation_id: movePcId, mark_previous_maintenance: role === 'CUSTODIAN' ? markMaint : undefined },
      {
        onSuccess: (s) => {
          toast.success(`Moved ${s.full_name} to PC-${String(s.pc_number ?? 0).padStart(2, '0')}`);
          setMovePcId('');
          setMarkMaint(false);
          onDone();
        },
        onError: (e) => toast.error(errorMessage(e)),
      },
    );
  };

  const handleCheckout = () => {
    manualCheckout.mutate(session.id, {
      onSuccess: () => {
        toast.success(`Checked out ${session.full_name}`);
        onDone();
      },
      onError: (e) => toast.error(errorMessage(e)),
    });
  };

  const showControls = session.status === 'PENDING_SEAT' || session.status === 'OCCUPIED' || session.status === 'AWAITING_TIMEOUT';
  if (!showControls) return null;

  return (
    <div className="p-4 bg-surface rounded-xl border border-hairline space-y-3">
      <div className="font-semibold text-xs text-ink">Lab Exception Controls</div>

      {session.status === 'PENDING_SEAT' && (
        <div className="space-y-2">
          <div className="flex items-center gap-2">
            <div className="flex-1 min-w-0">
              <Select value={seatPcId} onValueChange={(v) => setSeatPcId(v ?? '')} disabled={availablePcs.length === 0}>
                <SelectTrigger className="w-full h-8 text-xs bg-surface border-outline text-ink">
                  <SelectValue placeholder={availablePcs.length ? 'Assign available PC...' : 'No available PCs'} />
                </SelectTrigger>
                <SelectContent>
                  <SelectGroup>
                    {availablePcs.map((w) => (
                      <SelectItem key={w.id} value={w.id}>PC-{String(w.pc_number).padStart(2, '0')}</SelectItem>
                    ))}
                  </SelectGroup>
                </SelectContent>
              </Select>
            </div>
            <Button type="button" variant="primary" size="sm" disabled={!seatPcId || manualSeat.isPending} onClick={handleSeat} className="gap-1.5 text-xs">
              <Monitor className="size-3.5" />
              Assign
            </Button>
          </div>
        </div>
      )}

      {session.status === 'OCCUPIED' && (
        <div className="space-y-2.5">
          <div className="flex items-center gap-2">
            <div className="flex-1 min-w-0">
              <Select value={movePcId} onValueChange={(v) => setMovePcId(v ?? '')} disabled={availablePcs.length === 0}>
                <SelectTrigger className="w-full h-8 text-xs bg-surface border-outline text-ink">
                  <SelectValue placeholder={availablePcs.length ? 'Move to available PC...' : 'No available PCs'} />
                </SelectTrigger>
                <SelectContent>
                  <SelectGroup>
                    {availablePcs.map((w) => (
                      <SelectItem key={w.id} value={w.id}>PC-{String(w.pc_number).padStart(2, '0')}</SelectItem>
                    ))}
                  </SelectGroup>
                </SelectContent>
              </Select>
            </div>
            <Button type="button" variant="subtle" size="sm" disabled={!movePcId || reassignPc.isPending} onClick={handleReassign} className="gap-1.5 text-xs">
              <ArrowRightLeft className="size-3.5" />
              Reassign
            </Button>
          </div>
          {role === 'CUSTODIAN' && (
            <label className="flex items-center justify-between gap-2 text-[11px] text-ink-secondary cursor-pointer">
              <span>Mark current PC as Maintenance</span>
              <Switch checked={markMaint} onCheckedChange={setMarkMaint} />
            </label>
          )}
        </div>
      )}

      {(session.status === 'OCCUPIED' || session.status === 'AWAITING_TIMEOUT') && (
        <Button
          type="button"
          variant="subtle"
          size="sm"
          disabled={manualCheckout.isPending}
          onClick={handleCheckout}
          className="w-full gap-1.5 text-xs"
        >
          <LogOut className="size-3.5" />
          Manual Check-Out
        </Button>
      )}
    </div>
  );
};
