import React, { useState } from 'react';
import { SlideOverDrawer } from './slide-over-drawer';
import { StudentPicker } from './student-picker';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { errorMessage } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { usePutRoster, useRoster } from '@/lib/queries';
import type { Schedule } from '@/types/api';

const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

// Edits one class roster. Each change saves immediately.
export const RosterDrawer: React.FC<{ schedule: Schedule | null; onClose: () => void }> = ({ schedule, onClose }) => {
  const { user } = useAuth();
  const roster = useRoster(schedule?.id);
  const putRoster = usePutRoster();
  const [error, setError] = useState<string | null>(null);
  const members = roster.data ?? [];

  const close = () => {
    setError(null);
    onClose();
  };

  return (
    <SlideOverDrawer
      isOpen={schedule !== null}
      onClose={close}
      title={schedule ? `Roster: ${schedule.subject_code}${schedule.section ? ` ${schedule.section}` : ''}` : 'Roster'}
      subtitle={schedule ? `${DAYS[schedule.day_of_week]} ${schedule.start_time.slice(0, 5)} – ${schedule.end_time.slice(0, 5)} · ${members.length} enrolled` : ''}
    >
      {schedule && (
        <div className="space-y-5 text-xs">
          <p className="text-ink-muted leading-relaxed">
            Only the students listed here can check in to this class. Anyone else who taps is turned away at the kiosk.
          </p>

          {error && (
            <Alert variant="destructive" className="py-2 px-3">
              <AlertDescription className="text-xs">{error}</AlertDescription>
            </Alert>
          )}

          {roster.isPending ? (
            <p className="text-ink-muted">Loading roster...</p>
          ) : roster.isError ? (
            <p className="text-status-red-text">{errorMessage(roster.error)}</p>
          ) : (
            <StudentPicker
              value={members}
              canSearch={schedule.semester_is_active && (user?.role === 'CUSTODIAN' || user?.role === 'INSTRUCTOR')}
              disabled={putRoster.isPending || !schedule.semester_is_active}
              keepOne
              excludeScheduleId={schedule.id}
              onChange={(next) => {
                setError(null);
                putRoster.mutate({ scheduleId: schedule.id, user_ids: next.map((s) => s.id) }, { onError: (e) => setError(errorMessage(e)) });
              }}
            />
          )}
        </div>
      )}
    </SlideOverDrawer>
  );
};
