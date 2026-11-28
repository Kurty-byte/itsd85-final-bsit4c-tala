import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Tip } from '@/components/app/tip';
import { errorMessage } from '@/lib/api';
import { useLab } from '@/lib/lab';
import { useCardTapped, useLiveSocket } from '@/lib/live';
import { useBindRfid, useKiosks, useSchedules, useUnbindRfid } from '@/lib/queries';
import { useNow } from '@/lib/useNow';
import { Button } from '@/components/ui/button';
import { Modal } from '@/components/app/modal';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { ConfirmDialog, useDiscardGuard } from '@/components/app/confirm-dialog';
import { toast } from 'sonner';
import type { PublicUser } from '../../types/api';
import { Check, Keyboard, Radio, Trash2, TriangleAlert, UserCheck, WifiOff } from 'lucide-react';

interface CardEnrollModalProps {
  student: PublicUser | null;
  onClose: () => void;
}

const ENROLL_MS = 60_000; // the server ends ENROLL mode after 60 s; no re-arming, so the kiosk is never stuck out of attendance
const TAP_WINDOW_LEAD_MIN = 15; // a class takes taps from 15 min before it starts (SPEC rule 1)

const minutesOf = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));

// Bind, replace or remove a student's RFID card. Remount per student (key) so state starts clean.
const CardEnrollForm: React.FC<{ student: PublicUser; onClose: () => void; onRequestClose: () => void; onDirtyChange: (dirty: boolean) => void }> = ({ student, onClose, onRequestClose, onDirtyChange }) => {
  const { selectedLabId } = useLab();
  const kiosksQ = useKiosks();
  const kiosks = kiosksQ.data ?? [];
  const { connected, armEnrollListen } = useLiveSocket();
  const bind = useBindRfid();
  const unbind = useUnbindRfid();
  const now = useNow(1000);

  const [confirmRemove, setConfirmRemove] = useState(false);
  const [mode, setMode] = useState<'keyboard' | 'kiosk'>('keyboard');
  const [manualUid, setManualUid] = useState('');
  const [takenBy, setTakenBy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pickedKiosk, setPickedKiosk] = useState<string | null>(null);
  const [armedUntil, setArmedUntil] = useState<number | null>(null);
  const armedKiosk = useRef<string | null>(null);
  useEffect(() => onDirtyChange(manualUid.trim() !== ''), [manualUid, onDirtyChange]);

  const kioskId = pickedKiosk ?? (kiosks.find((k) => k.lab_id === selectedLabId) ?? kiosks[0])?.kiosk_id ?? null;
  const activeKiosk = kiosks.find((k) => k.kiosk_id === kioskId);
  const listening = armedUntil !== null && now < armedUntil;
  const secondsLeft = armedUntil ? Math.max(0, Math.ceil((armedUntil - now) / 1000)) : 0;

  // Ends ENROLL mode on the kiosk (the server also ends it after 60 s or when the socket closes).
  const stopListening = useCallback(() => {
    if (armedKiosk.current) armEnrollListen(armedKiosk.current, false);
    armedKiosk.current = null;
    setArmedUntil(null);
  }, [armEnrollListen]);
  const startListening = () => {
    if (!kioskId) return;
    if (armedKiosk.current && armedKiosk.current !== kioskId) armEnrollListen(armedKiosk.current, false);
    armEnrollListen(kioskId, true, { mode: 'SINGLE' });
    armedKiosk.current = kioskId;
    setArmedUntil(Date.now() + ENROLL_MS);
  };
  useEffect(() => stopListening, [stopListening]); // closing the modal returns the kiosk to attendance

  // Attendance pauses on that kiosk while ENROLL runs: warn if a class is taking taps in its lab right now.
  const schedules = useSchedules({ lab_id: activeKiosk?.lab_id ?? undefined, day_of_week: new Date(now).getDay(), limit: 50 });
  const minuteNow = new Date(now).getHours() * 60 + new Date(now).getMinutes();
  const classRunning = activeKiosk?.lab_id
    ? (schedules.data?.items ?? []).find((c) => minuteNow >= minutesOf(c.start_time) - TAP_WINDOW_LEAD_MIN && minuteNow < minutesOf(c.end_time))
    : undefined;

  useCardTapped(useCallback((p) => {
    if (!armedKiosk.current) return;
    setManualUid(p.rfid_uid);
    setTakenBy(p.bound_to && p.bound_to.id !== student.id ? p.bound_to.full_name : null);
    setError(null);
    setMode('keyboard'); // review & confirm; the kiosk stays in ENROLL until the countdown ends, Stop or a successful bind
  }, [student.id]));

  const handleSave = () =>
    bind.mutate(
      { id: student.id, rfid_uid: manualUid.trim() },
      {
        onSuccess: () => { stopListening(); toast.success(`Card bound to ${student.full_name}`); onClose(); },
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

        <TabsContent value="kiosk" className="space-y-3 pt-3">
          <div>
            <Label htmlFor="enroll-kiosk" className="block text-xs font-medium text-ink-secondary mb-1">Kiosk</Label>
            <Tip label={listening ? 'Stop enrollment mode to change the kiosk' : undefined} wrap className="w-full">
            <Select value={kioskId ?? ''} onValueChange={(v) => { if (!listening) setPickedKiosk(v); }} disabled={listening || kiosks.length === 0}>
              <SelectTrigger id="enroll-kiosk" className="w-full text-xs h-9 bg-surface border-outline text-ink">
                <SelectValue placeholder="No kiosks registered yet" />
              </SelectTrigger>
              <SelectContent>
                <SelectGroup>
                  {kiosks.map((k) => (
                    <SelectItem key={k.kiosk_id} value={k.kiosk_id}>
                      {k.name} · {k.room_name ?? 'Unassigned'} · {k.online ? 'Online' : k.last_seen_at ? `Offline (${Math.max(0, Math.round((now - Date.parse(k.last_seen_at)) / 60_000))}m ago)` : 'Offline'}
                    </SelectItem>
                  ))}
                </SelectGroup>
              </SelectContent>
            </Select>
            </Tip>
          </div>

          {classRunning && (
            <Alert className="py-2 px-3">
              <AlertDescription className="text-xs flex items-start gap-1.5">
                <TriangleAlert className="w-3.5 h-3.5 mt-0.5 shrink-0 text-status-amber-text" />
                <span>{classRunning.subject_code} is taking attendance in {activeKiosk?.room_name} now. Students cannot tap in on this kiosk until enrollment mode ends.</span>
              </AlertDescription>
            </Alert>
          )}

          <div className="p-6 text-center space-y-3 bg-surface-low/50 rounded-xl border border-hairline">
            <div className={`w-14 h-14 rounded-full bg-status-blue-bg text-action mx-auto flex items-center justify-center ${listening ? 'animate-pulse' : 'opacity-50'}`}>
              <Radio className="w-7 h-7" />
            </div>
            <div className="space-y-1">
              <div className="font-semibold text-sm text-ink">
                {listening ? `${activeKiosk?.name ?? kioskId} is in enrollment mode` : 'Enrollment mode is off'}
              </div>
              <p className="text-xs text-ink-muted max-w-xs mx-auto">
                {listening
                  ? `Tap the student's card on the kiosk (LCD: ENROLL MODE). It returns to taking attendance in ${secondsLeft} s, when you stop, or after a successful bind.`
                  : 'Starting it pauses attendance on that kiosk for up to 60 seconds.'}
              </p>
              {!connected && (
                <p className="text-xs text-status-red-text flex items-center justify-center gap-1">
                  <WifiOff className="w-3 h-3" /> Live connection offline
                </p>
              )}
            </div>
            {listening ? (
              <Button variant="subtle" size="sm" onClick={stopListening}>Stop</Button>
            ) : (
              <Tip label={!kioskId ? 'Register a kiosk first' : !connected ? 'Live connection offline. Wait for it to reconnect.' : undefined} wrap>
                <Button variant="primary" size="sm" onClick={startListening} disabled={!kioskId || !connected}>
                  {armedUntil ? 'Listen again' : 'Start enrollment mode'}
                </Button>
              </Tip>
            )}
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
          <Button variant="subtle" onClick={onRequestClose}>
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

export const CardEnrollModal: React.FC<CardEnrollModalProps> = ({ student, onClose }) => {
  const [dirty, setDirty] = useState(false);
  const close = () => { setDirty(false); onClose(); };
  const guard = useDiscardGuard(dirty, close);
  return (
    <Modal
      isOpen={student !== null}
      onClose={guard.requestClose}
      title="Student RFID Card"
      subtitle={student ? `${student.full_name} (${student.student_id ?? 'N/A'})` : ''}
      maxWidth="max-w-md"
    >
      {guard.dialog}
      {student && <CardEnrollForm key={student.id} student={student} onClose={close} onRequestClose={guard.requestClose} onDirtyChange={setDirty} />}
    </Modal>
  );
};
