import React, { useState } from 'react';
import { useSmartLabStore } from '../../store/useSmartLabStore';
import { SlideOverDrawer } from './slide-over-drawer';
import { Button } from '@/components/ui/button';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { InputGroup, InputGroupAddon, InputGroupInput } from '@/components/ui/input-group';
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { toast } from 'sonner';
import { isActive, rosterOf } from '../../lib/admin';
import type { ClassSchedule } from '../../types/domain';
import { Copy, Plus, Search, X } from 'lucide-react';

const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MAX_SUGGESTIONS = 8;

// Edits one class roster. Each add or remove saves immediately.
export const RosterDrawer: React.FC<{ schedule: ClassSchedule | null; onClose: () => void }> = ({ schedule, onClose }) => {
  const { state, setRoster, copyRoster } = useSmartLabStore();
  const [query, setQuery] = useState('');
  const [copyFrom, setCopyFrom] = useState('');
  const [error, setError] = useState<string | null>(null);

  const memberIds = schedule ? rosterOf(state.enrollments, schedule.id) : [];
  const members = memberIds
    .map((id) => state.users.find((u) => u.id === id))
    .filter((u): u is NonNullable<typeof u> => Boolean(u))
    .sort((a, b) => a.full_name.localeCompare(b.full_name));

  const q = query.trim().toLowerCase();
  const suggestions = q
    ? state.users
        .filter(
          (u) =>
            u.role === 'STUDENT' &&
            isActive(u) &&
            !memberIds.includes(u.id) &&
            (u.full_name.toLowerCase().includes(q) || u.student_id?.toLowerCase().includes(q)),
        )
        .slice(0, MAX_SUGGESTIONS)
    : [];

  const otherSchedules = schedule ? state.schedules.filter((s) => s.id !== schedule.id) : [];
  const labelOf = (s: ClassSchedule) =>
    `${s.subject_code} · ${DAYS[s.day_of_week]} ${s.start_time} (${rosterOf(state.enrollments, s.id).length})`;

  const apply = (result: { ok: true } | { ok: false; error: string }, okMessage?: string) => {
    if (!result.ok) return setError(result.error);
    setError(null);
    if (okMessage) toast.success(okMessage);
  };

  const close = () => {
    setQuery('');
    setCopyFrom('');
    setError(null);
    onClose();
  };

  return (
    <SlideOverDrawer
      isOpen={schedule !== null}
      onClose={close}
      title={schedule ? `Roster: ${schedule.subject_code}` : 'Roster'}
      subtitle={schedule ? `${DAYS[schedule.day_of_week]} ${schedule.start_time} – ${schedule.end_time} · ${members.length} enrolled` : ''}
    >
      {schedule && (
        <div className="space-y-5 text-xs">
          <p className="text-ink-muted leading-relaxed">
            An empty roster is an open class: any student can check in. Once students are listed, anyone else who taps is
            still checked in but flagged for the instructor to review.
          </p>

          {error && (
            <Alert variant="destructive" className="py-2 px-3">
              <AlertDescription className="text-xs">{error}</AlertDescription>
            </Alert>
          )}

          <div className="space-y-2">
            <label htmlFor="roster-search" className="block font-semibold text-ink-secondary">
              Add students
            </label>
            <InputGroup className="bg-surface border-outline h-8">
              <InputGroupAddon align="inline-start">
                <Search className="w-3.5 h-3.5 text-ink-muted" />
              </InputGroupAddon>
              <InputGroupInput
                id="roster-search"
                type="text"
                placeholder="Search name or student ID..."
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                className="text-xs text-ink placeholder:text-ink-muted"
              />
            </InputGroup>
            {q && suggestions.length === 0 && <p className="text-ink-muted">No matching students outside this roster.</p>}
            {suggestions.length > 0 && (
              <ul className="rounded-lg border border-hairline divide-y divide-hairline">
                {suggestions.map((u) => (
                  <li key={u.id} className="flex items-center justify-between gap-2 px-3 py-2">
                    <span className="truncate">
                      <span className="font-medium text-ink">{u.full_name}</span>{' '}
                      <span className="font-mono text-ink-muted">{u.student_id}</span>
                    </span>
                    <Button
                      variant="subtle"
                      size="sm"
                      className="text-xs gap-1"
                      aria-label={`Add ${u.full_name}`}
                      onClick={() => apply(setRoster(schedule.id, [...memberIds, u.id]))}
                    >
                      <Plus className="w-3 h-3" />
                      Add
                    </Button>
                  </li>
                ))}
              </ul>
            )}
          </div>

          {otherSchedules.length > 0 && (
            <div className="space-y-2">
              <label className="block font-semibold text-ink-secondary">Copy students from another class</label>
              <div className="flex items-center gap-2">
                <div className="flex-1 min-w-0">
                  <Select
                    value={copyFrom}
                    items={otherSchedules.map((s) => ({ value: s.id, label: labelOf(s) }))}
                    onValueChange={(v) => setCopyFrom(v ?? '')}
                  >
                    <SelectTrigger className="w-full text-xs h-8 bg-surface border-outline text-ink">
                      <SelectValue placeholder="Choose a class" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectGroup>
                        {otherSchedules.map((s) => (
                          <SelectItem key={s.id} value={s.id}>
                            {labelOf(s)}
                          </SelectItem>
                        ))}
                      </SelectGroup>
                    </SelectContent>
                  </Select>
                </div>
                <Button
                  variant="subtle"
                  size="sm"
                  className="text-xs gap-1.5"
                  disabled={!copyFrom}
                  onClick={() => apply(copyRoster(copyFrom, schedule.id), 'Students copied')}
                >
                  <Copy className="w-3 h-3" />
                  Copy
                </Button>
              </div>
            </div>
          )}

          <div className="space-y-2">
            <div className="font-semibold text-ink-secondary">Enrolled ({members.length})</div>
            {members.length === 0 ? (
              <p className="text-ink-muted italic">No one yet. This class is open to every student.</p>
            ) : (
              <ul className="rounded-lg border border-hairline divide-y divide-hairline max-h-80 overflow-y-auto">
                {members.map((u) => (
                  <li key={u.id} className="flex items-center justify-between gap-2 px-3 py-2">
                    <span className="truncate">
                      <span className="font-medium text-ink">{u.full_name}</span>{' '}
                      <span className="font-mono text-ink-muted">{u.student_id}</span>
                      {!isActive(u) && <span className="ml-1.5 text-status-amber-text">inactive</span>}
                    </span>
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      aria-label={`Remove ${u.full_name}`}
                      onClick={() => apply(setRoster(schedule.id, memberIds.filter((id) => id !== u.id)))}
                    >
                      <X className="size-3.5" />
                    </Button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      )}
    </SlideOverDrawer>
  );
};
