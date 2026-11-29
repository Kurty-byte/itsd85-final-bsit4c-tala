import React, { useMemo, useState } from 'react';
import { AlertCircle } from 'lucide-react';
import { errorMessage, fieldErrorMap } from '@/lib/api';
import { useCreateRoomUseRequest, useRoomUseOptions } from '@/lib/queries';
import type { Role } from '@/types/api';
import { Modal } from './modal';
import { useDiscardGuard } from './confirm-dialog';
import { useDirty } from '@/lib/useDirty';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Field, FieldError, FieldLabel } from '@/components/ui/field';
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { toast } from 'sonner';

interface Props {
  open: boolean;
  onClose: () => void;
  role: Role;
}

export const RoomUseRequestModal: React.FC<Props> = ({ open, onClose, role }) => {
  const options = useRoomUseOptions(open);
  const create = useCreateRoomUseRequest();

  const [labId, setLabId] = useState('');
  const [endorserId, setEndorserId] = useState('');
  const [requestDate, setRequestDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [startTime, setStartTime] = useState('13:00');
  const [endTime, setEndTime] = useState('15:00');
  const [purpose, setPurpose] = useState('');
  const [apiError, setApiError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<{
    lab?: string;
    endorser?: string;
    time?: string;
    purpose?: string;
  }>({});

  // Lab/endorser are auto-filled after open, so only the typed fields count as input.
  const dirty = useDirty(open, [requestDate, startTime, endTime, purpose]);
  const discard = () => {
    setRequestDate(new Date().toISOString().slice(0, 10));
    setStartTime('13:00');
    setEndTime('15:00');
    setPurpose('');
    setApiError(null);
    setFieldErrors({});
    onClose();
  };
  const guard = useDiscardGuard(dirty, discard);

  const labItems = useMemo(
    () => (options.data?.labs ?? []).map((l) => ({ value: l.id, label: l.room_name })),
    [options.data?.labs],
  );
  const instructorItems = useMemo(
    () => (options.data?.instructors ?? []).map((i) => ({ value: i.id, label: i.full_name })),
    [options.data?.instructors],
  );

  const selectedLabId = labId || labItems[0]?.value || '';
  const selectedEndorserId = endorserId || instructorItems[0]?.value || '';

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setApiError(null);

    const nextErrors: typeof fieldErrors = {};
    if (!selectedLabId) nextErrors.lab = 'Please select a laboratory.';
    if (role === 'STUDENT' && !selectedEndorserId) nextErrors.endorser = 'Please select an endorsing instructor.';
    if (endTime <= startTime) nextErrors.time = 'End time must be after start time.';
    if (!purpose.trim()) nextErrors.purpose = 'Please enter a purpose for using the room.';

    if (Object.keys(nextErrors).length > 0) {
      setFieldErrors(nextErrors);
      return;
    }
    setFieldErrors({});

    create.mutate(
      {
        lab_id: selectedLabId,
        request_date: requestDate,
        start_time: startTime,
        end_time: endTime,
        purpose: purpose.trim(),
        endorser_id: role === 'STUDENT' ? selectedEndorserId : null,
      },
      {
        onSuccess: () => {
          toast.success(role === 'STUDENT' ? 'Request sent for instructor endorsement' : 'Request sent for custodian approval');
          setPurpose('');
          setApiError(null);
          setFieldErrors({});
          onClose();
        },
        onError: (err) => {
          const map = fieldErrorMap(err);
          if (Object.keys(map).length > 0) {
            setFieldErrors({
              lab: map.lab_id,
              endorser: map.endorser_id,
              time: map.start_time ?? map.end_time,
              purpose: map.purpose,
            });
          }
          setApiError(errorMessage(err));
        },
      },
    );
  };

  return (
    <Modal
      isOpen={open}
      onClose={guard.requestClose}
      title="New Room Use Request"
      subtitle={
        role === 'STUDENT'
          ? 'Sent to your chosen instructor for endorsement before custodian approval.'
          : 'Sent directly to the room custodian for approval and digital stamp.'
      }
      maxWidth="sm:max-w-md"
    >
      {guard.dialog}
      <form onSubmit={handleSubmit} className="space-y-3.5" noValidate>
        {apiError && (
          <Alert variant="destructive" role="alert" className="py-2.5 px-3">
            <AlertCircle className="size-4 shrink-0" />
            <AlertDescription className="text-xs">{apiError}</AlertDescription>
          </Alert>
        )}

        <Field className="gap-1">
          <FieldLabel htmlFor="rur-lab" className="text-xs font-medium text-ink-secondary">Laboratory</FieldLabel>
          <Select value={selectedLabId} items={labItems} onValueChange={(v) => { if (v) setLabId(v); }}>
            <SelectTrigger id="rur-lab" aria-invalid={Boolean(fieldErrors.lab)} aria-describedby={fieldErrors.lab ? 'rur-lab-error' : undefined} className="w-full h-9 text-xs bg-surface border-outline">
              <SelectValue placeholder="Select laboratory" />
            </SelectTrigger>
            <SelectContent>
              <SelectGroup>
                {labItems.map((l) => (
                  <SelectItem key={l.value} value={l.value}>{l.label}</SelectItem>
                ))}
              </SelectGroup>
            </SelectContent>
          </Select>
          {fieldErrors.lab && <FieldError id="rur-lab-error">{fieldErrors.lab}</FieldError>}
        </Field>

        {role === 'STUDENT' && (
          <Field className="gap-1">
            <FieldLabel htmlFor="rur-endorser" className="text-xs font-medium text-ink-secondary">Endorsing Instructor</FieldLabel>
            <Select value={selectedEndorserId} items={instructorItems} onValueChange={(v) => { if (v) setEndorserId(v); }}>
              <SelectTrigger id="rur-endorser" aria-invalid={Boolean(fieldErrors.endorser)} aria-describedby={fieldErrors.endorser ? 'rur-endorser-error' : undefined} className="w-full h-9 text-xs bg-surface border-outline">
                <SelectValue placeholder="Select instructor" />
              </SelectTrigger>
              <SelectContent>
                <SelectGroup>
                  {instructorItems.map((i) => (
                    <SelectItem key={i.value} value={i.value}>{i.label}</SelectItem>
                  ))}
                </SelectGroup>
              </SelectContent>
            </Select>
            {fieldErrors.endorser && <FieldError id="rur-endorser-error">{fieldErrors.endorser}</FieldError>}
          </Field>
        )}

        <Field className="gap-1">
          <FieldLabel htmlFor="rur-date" className="text-xs font-medium text-ink-secondary">Date</FieldLabel>
          <Input id="rur-date" type="date" value={requestDate} onChange={(e) => setRequestDate(e.target.value)} className="h-9 text-xs" required />
        </Field>

        <div className="space-y-1">
          <div className="grid grid-cols-2 gap-3">
            <Field className="gap-1">
              <FieldLabel htmlFor="rur-start" className="text-xs font-medium text-ink-secondary">Start Time</FieldLabel>
              <Input id="rur-start" type="time" aria-invalid={Boolean(fieldErrors.time)} aria-describedby={fieldErrors.time ? 'rur-time-error' : undefined} value={startTime} onChange={(e) => setStartTime(e.target.value)} className="h-9 text-xs" required />
            </Field>
            <Field className="gap-1">
              <FieldLabel htmlFor="rur-end" className="text-xs font-medium text-ink-secondary">End Time</FieldLabel>
              <Input id="rur-end" type="time" aria-invalid={Boolean(fieldErrors.time)} aria-describedby={fieldErrors.time ? 'rur-time-error' : undefined} value={endTime} onChange={(e) => setEndTime(e.target.value)} className="h-9 text-xs" required />
            </Field>
          </div>
          {fieldErrors.time && <FieldError id="rur-time-error">{fieldErrors.time}</FieldError>}
        </div>

        <Field className="gap-1">
          <FieldLabel htmlFor="rur-purpose" className="text-xs font-medium text-ink-secondary">Purpose</FieldLabel>
          <Textarea
            id="rur-purpose"
            rows={3}
            maxLength={1000}
            aria-invalid={Boolean(fieldErrors.purpose)}
            aria-describedby={fieldErrors.purpose ? 'rur-purpose-error' : undefined}
            value={purpose}
            onChange={(e) => setPurpose(e.target.value)}
            placeholder="Describe the activity (e.g., Capstone dry run, makeup lab work)..."
            className="text-xs"
            required
          />
          {fieldErrors.purpose && <FieldError id="rur-purpose-error">{fieldErrors.purpose}</FieldError>}
        </Field>

        <div className="flex justify-end gap-2 pt-2">
          <Button type="button" variant="outline" size="sm" onClick={guard.requestClose}>Cancel</Button>
          <Button type="submit" variant="primary" size="sm" disabled={create.isPending}>
            {create.isPending ? 'Submitting...' : 'Submit Request'}
          </Button>
        </div>
      </form>
    </Modal>
  );
};
