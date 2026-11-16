import React, { useEffect, useRef, useState } from 'react';
import { useSmartLabStore } from '../../store/useSmartLabStore';
import { Button } from '@/components/ui/button';
import { Modal } from '@/components/app/modal';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { toast } from 'sonner';
import type { User } from '../../types/domain';
import { computeRfidHash, normalizeRfidUid } from '../../lib/crypto';
import { Check, Keyboard, KeyRound, Radio, ShieldCheck, Trash2, UserCheck } from 'lucide-react';

interface CardEnrollModalProps {
  student: User | null;
  onClose: () => void;
}

// Bind, replace or remove a student's RFID card. Remount per student (key) so state starts clean.
const CardEnrollForm: React.FC<{ student: User; onClose: () => void }> = ({ student, onClose }) => {
  const { state, enrollStudentRfid, unenrollRfid } = useSmartLabStore();

  const [mode, setMode] = useState<'keyboard' | 'kiosk'>('keyboard');
  const [manualUid, setManualUid] = useState(student.rfid_uid_hash ?? '');
  const [hashPreview, setHashPreview] = useState('');
  const [isListening, setIsListening] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const updatePreview = (uid: string) => {
    const norm = normalizeRfidUid(uid);
    if (!norm) setHashPreview('');
    else computeRfidHash(norm).then(setHashPreview);
  };

  useEffect(() => {
    if (student.rfid_uid_hash) computeRfidHash(normalizeRfidUid(student.rfid_uid_hash)).then(setHashPreview);
  }, [student.rfid_uid_hash]);

  const handleUidChange = (val: string) => {
    const upper = val.toUpperCase();
    setManualUid(upper);
    setError(null);
    updatePreview(upper);
  };

  // Capture the next kiosk tap while listening
  const lastTapRef = useRef<number | undefined>(state.lastTapRecord?.timestampMs);
  useEffect(() => {
    if (!isListening || !state.lastTapRecord) return;
    if (state.lastTapRecord.timestampMs === lastTapRef.current) return;
    lastTapRef.current = state.lastTapRecord.timestampMs;
    const captured = state.lastTapRecord.rfidUid;
    const timer = setTimeout(() => {
      setManualUid(captured);
      updatePreview(captured);
      setIsListening(false);
      setMode('keyboard'); // switch to review & save
    }, 50);
    return () => clearTimeout(timer);
  }, [isListening, state.lastTapRecord]);

  const handleSave = () => {
    const normalized = normalizeRfidUid(manualUid);
    const result = enrollStudentRfid(student.id, normalized);
    if (!result.ok) {
      setError(result.error);
      return;
    }
    toast.success(`Bound card ${normalized} to ${student.full_name}`);
    onClose();
  };

  const handleRemove = () => {
    const result = unenrollRfid(student.id);
    if (!result.ok) {
      setError(result.error);
      return;
    }
    toast.success(`Removed the card from ${student.full_name}`);
    onClose();
  };

  return (
    <div className="space-y-4 font-sans text-xs">
      <div className="p-3 bg-surface-low rounded-xl border border-hairline space-y-1">
        <div className="flex items-center gap-2">
          <UserCheck className="w-4 h-4 text-action" />
          <span className="font-semibold text-ink text-sm">{student.full_name}</span>
        </div>
        <div className="text-xs text-ink-muted flex items-center gap-2">
          <span>ID: {student.student_id}</span>
          <span>•</span>
          <span>{student.email}</span>
        </div>
      </div>

      <Tabs
        value={mode}
        onValueChange={(val) => {
          const next = val as 'keyboard' | 'kiosk';
          setMode(next);
          setIsListening(next === 'kiosk');
        }}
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
            <label htmlFor="card-uid" className="block text-xs font-medium text-ink-secondary mb-1">
              RFID UID (Hex / Keyboard-Wedge Input)
            </label>
            <input
              id="card-uid"
              type="text"
              autoFocus
              placeholder="e.g. 04A1B2C3"
              value={manualUid}
              onChange={(e) => handleUidChange(e.target.value)}
              className="w-full h-9 px-3 text-sm font-mono bg-surface border border-outline rounded-lg text-ink focus:outline-none focus:border-navy focus:ring-2 focus:ring-action/20 tracking-wider"
            />
            <p className="text-xs text-ink-muted mt-1">Supports auto-enter from physical USB RFID keyboard-wedge readers.</p>
          </div>

          {hashPreview && (
            <div className="p-3 bg-surface-low rounded-lg border border-hairline space-y-1 font-mono text-xs">
              <div className="flex items-center gap-1.5 text-ink-secondary font-semibold">
                <KeyRound className="w-3.5 h-3.5 text-action" />
                <span>Stored card hash:</span>
              </div>
              <div className="text-xs text-ink-muted break-all bg-surface p-2 rounded border border-hairline">{hashPreview}</div>
              <span className="text-xs text-status-teal-text flex items-center gap-1 pt-0.5">
                <ShieldCheck className="w-3 h-3 text-status-teal-dot" />
                UID cannot be reversed from database leak (RA 10173)
              </span>
            </div>
          )}
        </TabsContent>

        <TabsContent value="kiosk" className="pt-3">
          <div className="p-6 text-center space-y-3 bg-surface-low/50 rounded-xl border border-hairline">
            <div className="w-14 h-14 rounded-full bg-status-blue-bg text-action mx-auto flex items-center justify-center animate-pulse">
              <Radio className="w-7 h-7" />
            </div>
            <div className="space-y-1">
              <div className="font-semibold text-sm text-ink">Waiting for RFID Tap on Door Kiosk...</div>
              <p className="text-xs text-ink-muted max-w-xs mx-auto">
                Tap the student&apos;s physical RFID card on the ESP32 reader (or tap in /simulator) to auto-capture the UID.
              </p>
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
          {student.rfid_uid_hash && (
            <Button variant="danger" size="sm" onClick={handleRemove} className="gap-1.5 text-xs">
              <Trash2 className="w-3.5 h-3.5" />
              Remove card
            </Button>
          )}
        </div>
        <div className="flex items-center gap-2">
          <Button variant="subtle" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" onClick={handleSave} disabled={!manualUid} className="gap-1.5 text-xs">
            <Check className="w-3.5 h-3.5" />
            Bind & Save Card
          </Button>
        </div>
      </div>
    </div>
  );
};

export const CardEnrollModal: React.FC<CardEnrollModalProps> = ({ student, onClose }) => (
  <Modal
    isOpen={student !== null}
    onClose={onClose}
    title="Student RFID Card"
    subtitle={student ? `${student.full_name} (${student.student_id})` : ''}
    maxWidth="max-w-md"
  >
    {student && <CardEnrollForm key={student.id} student={student} onClose={onClose} />}
  </Modal>
);
