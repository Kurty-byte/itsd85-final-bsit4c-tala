import React, { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { SlideOverDrawer } from './slide-over-drawer';
import { Button } from '@/components/ui/button';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { InputGroup, InputGroupAddon, InputGroupInput } from '@/components/ui/input-group';
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { toast } from 'sonner';
import { api, errorMessage } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { useCopyRoster, usePutRoster, useRoster, useSchedules } from '@/lib/queries';
import type { Page, PublicUser, Schedule } from '@/types/api';
import { Copy, Plus, Search, X } from 'lucide-react';

const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

// Edits one class roster. Each add or remove saves immediately.
export const RosterDrawer: React.FC<{ schedule: Schedule | null; onClose: () => void }> = ({ schedule, onClose }) => {
  const { user } = useAuth();
  const isCustodian = user?.role === 'CUSTODIAN';
  const roster = useRoster(schedule?.id);
  const schedules = useSchedules({});
  const putRoster = usePutRoster();
  const copyRoster = useCopyRoster();
  const [query, setQuery] = useState('');
  const [debounced, setDebounced] = useState('');
  const [copyFrom, setCopyFrom] = useState('');
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const t = setTimeout(() => setDebounced(query.trim()), 300);
    return () => clearTimeout(t);
  }, [query]);

  // GET /users is custodian-only, so instructors get no search.
  const search = useQuery({
    queryKey: ['roster-user-search', debounced],
    queryFn: () => api<Page<PublicUser>>('GET', `/api/v1/users?role=STUDENT&q=${encodeURIComponent(debounced)}&limit=8`),
    enabled: isCustodian && debounced !== '',
  });

  const members = [...(roster.data ?? [])].sort((a, b) => a.full_name.localeCompare(b.full_name));
  const memberIds = members.map((m) => m.id);
  const suggestions = (search.data?.items ?? []).filter((u) => u.is_active && !memberIds.includes(u.id));
  const otherSchedules = (schedules.data?.items ?? []).filter((s) => s.id !== schedule?.id);
  const labelOf = (s: Schedule) => `${s.subject_code} · ${DAYS[s.day_of_week]} ${s.start_time.slice(0, 5)} (${s.roster_size})`;

  const save = (ids: string[]) => {
    if (!schedule) return;
    setError(null);
    putRoster.mutate({ scheduleId: schedule.id, user_ids: ids }, { onError: (e) => setError(errorMessage(e)) });
  };

  const copy = () => {
    if (!schedule) return;
    setError(null);
    copyRoster.mutate(
      { fromScheduleId: copyFrom, toScheduleId: schedule.id },
      { onSuccess: () => toast.success('Students copied'), onError: (e) => setError(errorMessage(e)) },
    );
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
      subtitle={schedule ? `${DAYS[schedule.day_of_week]} ${schedule.start_time.slice(0, 5)} – ${schedule.end_time.slice(0, 5)} · ${members.length} enrolled` : ''}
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
            {isCustodian ? (
              <>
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
                {search.isError && <p className="text-status-red-text">{errorMessage(search.error)}</p>}
                {debounced && search.isSuccess && suggestions.length === 0 && (
                  <p className="text-ink-muted">No matching students outside this roster.</p>
                )}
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
                          disabled={putRoster.isPending}
                          onClick={() => save([...memberIds, u.id])}
                        >
                          <Plus className="w-3 h-3" />
                          Add
                        </Button>
                      </li>
                    ))}
                  </ul>
                )}
              </>
            ) : (
              <p className="text-ink-muted">Ask the lab custodian to add students to this class. You can remove students or copy a roster here.</p>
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
                <Button variant="subtle" size="sm" className="text-xs gap-1.5" disabled={!copyFrom || copyRoster.isPending} onClick={copy}>
                  <Copy className="w-3 h-3" />
                  Copy
                </Button>
              </div>
            </div>
          )}

          <div className="space-y-2">
            <div className="font-semibold text-ink-secondary">Enrolled ({members.length})</div>
            {roster.isPending ? (
              <p className="text-ink-muted">Loading roster...</p>
            ) : roster.isError ? (
              <p className="text-status-red-text">{errorMessage(roster.error)}</p>
            ) : members.length === 0 ? (
              <p className="text-ink-muted italic">No one yet. This class is open to every student.</p>
            ) : (
              <ul className="rounded-lg border border-hairline divide-y divide-hairline max-h-80 overflow-y-auto">
                {members.map((u) => (
                  <li key={u.id} className="flex items-center justify-between gap-2 px-3 py-2">
                    <span className="truncate">
                      <span className="font-medium text-ink">{u.full_name}</span>{' '}
                      <span className="font-mono text-ink-muted">{u.student_id}</span>
                    </span>
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      aria-label={`Remove ${u.full_name}`}
                      disabled={putRoster.isPending}
                      onClick={() => save(memberIds.filter((id) => id !== u.id))}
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
