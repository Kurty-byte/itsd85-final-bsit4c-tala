import React from 'react';
import { useNavigate } from 'react-router';
import { Check, Circle } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { useSchedules, useSections, useSubjects, useUsers, useWorkstations } from '@/lib/queries';
import type { Laboratory } from '../../types/api';

interface Step {
  label: string;
  hint: string;
  done: boolean;
  to?: string; // page that completes the step
  onClick?: () => void; // or an action on this page
  cta: string;
}

/** The custodian's setup order for one lab, with a button for the first step still open. Hides itself when everything is done. */
export const SetupChecklist: React.FC<{ lab: Laboratory; onAssignKiosk: () => void }> = ({ lab, onAssignKiosk }) => {
  const navigate = useNavigate();
  const pcs = useWorkstations({ lab_id: lab.id, limit: 1 });
  const instructors = useUsers({ role: 'INSTRUCTOR', limit: 1 });
  const students = useUsers({ role: 'STUDENT', limit: 1 });
  const subjects = useSubjects({ limit: 1 });
  const sections = useSections({ limit: 1 });
  const schedules = useSchedules({ lab_id: lab.id, limit: 1 });

  // Wait for every answer so the list does not flash steps as open and then tick them.
  if (pcs.isPending || instructors.isPending || students.isPending || subjects.isPending || sections.isPending || schedules.isPending) return null;

  const steps: Step[] = [
    { label: 'Laboratory created', hint: lab.room_name, done: true, cta: '' },
    { label: 'Kiosk assigned', hint: 'Tell the system which ESP32 reader is in this lab.', done: Boolean(lab.kiosk_id), onClick: onAssignKiosk, cta: 'Assign kiosk' },
    { label: 'PCs registered', hint: 'Add each PC and print its QR sticker.', done: (pcs.data?.total ?? 0) > 0, to: '/custodian/workstations', cta: 'Add PCs' },
    { label: 'Instructor accounts', hint: 'Create the instructors who will teach in this lab.', done: (instructors.data?.total ?? 0) > 0, to: '/custodian/people', cta: 'Add instructors' },
    { label: 'Student accounts', hint: 'Create students (or import a CSV) and enroll their RFID cards. A class roster needs at least one.', done: (students.data?.total ?? 0) > 0, to: '/custodian/people', cta: 'Add students' },
    { label: 'Subjects added', hint: 'Add the subjects your classes use.', done: (subjects.data?.total ?? 0) > 0, to: '/custodian/schedules', cta: 'Add subjects' },
    { label: 'Sections added', hint: 'Add the class sections (for example BSIT 3A). Every class schedule needs one.', done: (sections.data?.total ?? 0) > 0, to: '/custodian/schedules', cta: 'Add sections' },
    { label: 'Class schedule', hint: 'Pick the subject, section, instructor, time, and the roster (at least one student).', done: (schedules.data?.total ?? 0) > 0, to: '/custodian/schedules', cta: 'Add a class' },
  ];
  if (steps.every((s) => s.done)) return null;
  const next = steps.find((s) => !s.done)!;

  return (
    <Card className="border border-hairline shadow-sm p-4" aria-label="Setup checklist">
      <h2 className="font-display font-semibold text-sm text-ink">Set up {lab.room_name}</h2>
      <ol className="mt-3 space-y-2">
        {steps.map((s) => (
          <li key={s.label} className="flex items-start gap-2.5 text-xs">
            {s.done ? <Check className="size-4 text-status-teal-text shrink-0" aria-label="Done" /> : <Circle className="size-4 text-ink-muted shrink-0" aria-label="To do" />}
            <div className="min-w-0 flex-1">
              <p className={s.done ? 'text-ink-muted' : 'font-medium text-ink'}>{s.label}</p>
              {s === next && <p className="text-ink-muted mt-0.5">{s.hint}</p>}
            </div>
            {s === next && (
              <Button variant="primary" size="sm" className="text-xs" onClick={s.to ? () => navigate(s.to!) : s.onClick}>
                {s.cta}
              </Button>
            )}
          </li>
        ))}
      </ol>
    </Card>
  );
};
