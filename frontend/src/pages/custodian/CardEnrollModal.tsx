import React, { useCallback, useEffect, useState } from 'react';
import { errorMessage } from '@/lib/api';
import { useLab } from '@/lib/lab';
import { useCardTapped, useLiveSocket } from '@/lib/live';
import { useBindRfid, useLabs, useUnbindRfid } from '@/lib/queries';
import { Button } from '@/components/ui/button';
import { Modal } from '@/components/app/modal';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { ConfirmDialog } from '@/components/app/confirm-dialog';
import { toast } from 'sonner';
import type { PublicUser } from '../../types/api';
import { Check, Keyboard, Radio, Trash2, UserCheck, WifiOff } from 'lucide-react';

interface CardEnrollModalProps {
  student: PublicUser | null;
  onClose: () => void;
}

const REARM_MS = 50_000; // server stops listening after 60 s

// Bind, replace or remove a student's RFID card. Remount per student (key) so state starts clean.
const CardEnrollForm: React.FC<{ student: PublicUser; onClose: () => void }> = ({ student, onClose }) => {
  const { selectedLabId } = useLab();
  const labs = useLabs();
  const kioskId = labs.data?.find((l) => l.id === selectedLabId)?.kiosk_id ?? labs.data?.[0]?.kiosk_id;
  const { connected, armEnrollListen } = useLiveSocket();
  const bind = useBindRfid();
  const unbind = useUnbindRfid();

  const [confirmRemove, setConfirmRemove] = useState(false);
  const [mode, setMode] = useState<'keyboard' | 'kiosk'>('keyboard');
  const [manualUid, setManualUid] = useState('');
  const [takenBy, setTakenBy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const listening = mode === 'kiosk' && Boolean(kioskId) && connected;

  // Arm while listening, re-arm before the server timeout, disarm on stop/close/unmount.
  useEffect(() => {
    if (!listening || !kioskId) return;
    armEnrollListen(kioskId, true);
    const timer = setInterval(() => armEnrollListen(kioskId, true), REARM_MS);
    return () => {
      clearInterval(timer);
      armEnrollListen(kioskId, false);
    };
  }, [listening, kioskId, armEnrollListen]);

  useCardTapped(useCallback((p) => {
    if (!listening) return;
    setManualUid(p.rfid_uid);
    setTakenBy(p.bound_to && p.bound_to.id !== student.id ? p.bound_to.full_name : null);
    setError(null);
    setMode('keyboard'); // switch to review & confirm; this stops listening
  }, [listening, student.id]));

  const handleSave = () =>
    bind.mutate(
      { id: student.id, rfid_uid: manualUid.trim() },
      {
        onSuccess: () => { toast.success(`Card bound to ${student.full_name}`); onClose(); },
        onError: (err) => setError(errorMessage(err)),
      },
    );

  const handleRemove = () =>
    unbind.mutate(student.id, {
      onSuccess: () => { toast.success(`Removed the card from ${student.full_name}`); onClose(); },
      onError: (err) => { setConfirmRemove(false); setError(errorMessage(err)); },
    });

  return (
    <div className="space-y-4 font-sans text-xs">
      <div className="p-3 bg-surface-low rounded-xl border border-hairline space-y-1">
        <div className="flex items-center gap-2">
          <UserCheck className="w-4 h-4 text-action" />
          <span className="font-semibold text-ink text-sm">{student.full_name}</span>
        </div>
        <div className="text-xs text-ink-muted flex items-center gap-2">
          <span>ID: {student.student_id ?? 'N/A'}</span>
          <span>•</span>
          <span>{student.email}</span>
        </div>
      </div>

      <Tabs
        value={mode}
        onValueChange={(val) => setMode(val as 'keyboard' | 'kiosk')}
        className="w-full"
      >
        <TabsList className="w-full grid grid-cols-2 bg-surface-low border border-hairline p-1">
          <TabsTrigger value="keyboard" className="gap-1.5 text-xs">
            <Keyboard className="w-3.5 h-3.5" />
            <span>USB Wedge / Manual</span>
          </TabsTrigger>
          <TabsTrigger value="kiosk" className="gap-1.5 text-xs">
            <Radio className="w-3.5 h-3.5 text-action" />
            <span>Listen for Kiosk Tap</span>
          </TabsTrigger>
        </TabsList>

        <TabsContent value="keyboard" className="space-y-3 pt-3">
          <div>
            <Label htmlFor="card-uid" className="block text-xs font-medium text-ink-secondary mb-1">
              RFID UID (Hex / Keyboard-Wedge Input)
            </Label>
            <Input
              id="card-uid"
              type="text"
              autoFocus
              placeholder="e.g. 04A1B2C3"
              value={manualUid}
              onChange={(e) => { setManualUid(e.target.value.toUpperCase()); setTakenBy(null); setError(null); }}
              className="h-9 font-mono tracking-wider"
            />
            <p className="text-xs text-ink-muted mt-1">Supports auto-enter from physical USB RFID keyboard-wedge readers.</p>
          </div>

          {takenBy && (
            <Alert className="py-2 px-3">
              <AlertDescription className="text-xs">This card is already bound to {takenBy}. Saving will be refused.</AlertDescription>
            </Alert>
          )}
        </TabsContent>

        <TabsContent value="kiosk" className="pt-3">
          <div className="p-6 text-center space-y-3 bg-surface-low/50 rounded-xl border border-hairline">
            <div className={`w-14 h-14 rounded-full bg-status-blue-bg text-action mx-auto flex items-center justify-center ${listening ? 'animate-pulse' : 'opacity-50'}`}>
              <Radio className="w-7 h-7" />
            </div>
            <div className="space-y-1">
              <div className="font-semibold text-sm text-ink">
                {listening ? `Waiting for a tap on ${kioskId}...` : 'Not listening'}
              </div>
              <p className="text-xs text-ink-muted max-w-xs mx-auto">
                {listening
                  ? "Tap the student's card on the door kiosk to capture the UID. Listening stops when you leave this tab."
                  : 'Needs the live connection and a kiosk id for this laboratory.'}
              </p>
              {!connected && (
                <p className="text-xs text-status-red-text flex items-center justify-center gap-1">
                  <WifiOff className="w-3 h-3" /> Live connection offline
                </p>
              )}
            </div>
          </div>
        </TabsContent>
      </Tabs>

      {error && (
        <Alert variant="destructive" className="py-2 px-3">
          <AlertDescription className="text-xs">{error}</AlertDescription>
        </Alert>
      )}

      <div className="flex items-center justify-between gap-2 pt-3 border-t border-hairline">
        <div>
          {student.has_rfid && (
            <Button variant="danger" size="sm" onClick={() => setConfirmRemove(true)} disabled={unbind.isPending} className="gap-1.5 text-xs">
              <Trash2 className="w-3.5 h-3.5" />
              Remove card
            </Button>
          )}
        </div>
        <div className="flex items-center gap-2">
          <Button variant="subtle" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" onClick={handleSave} disabled={!manualUid.trim() || bind.isPending} className="gap-1.5 text-xs">
            <Check className="w-3.5 h-3.5" />
            Bind & Save Card
          </Button>
        </div>
      </div>
      <ConfirmDialog
        open={confirmRemove}
        onOpenChange={setConfirmRemove}
        title="Remove this card?"
        description={`${student.full_name} will no longer be able to tap in until a card is bound again.`}
        confirmLabel="Remove card"
        destructive
        pending={unbind.isPending}
        onConfirm={handleRemove}
      />
    </div>
  );
};

export const CardEnrollModal: React.FC<CardEnrollModalProps> = ({ student, onClose }) => (
  <Modal
    isOpen={student !== null}
    onClose={onClose}
    title="Student RFID Card"
    subtitle={student ? `${student.full_name} (${student.student_id ?? 'N/A'})` : ''}
    maxWidth="max-w-md"
  >
    {student && <CardEnrollForm key={student.id} student={student} onClose={onClose} />}
  </Modal>
);
