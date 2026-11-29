import React from 'react';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { cn } from '@/lib/utils';
import type { AttendanceCalendar as Calendar, CalendarMark } from '@/types/api';
import { ChevronLeft, ChevronRight } from 'lucide-react';

const MARK_STYLE: Record<CalendarMark, { dot: string; label: string }> = {
  PRESENT: { dot: 'bg-status-teal-dot', label: 'Present' },
  LATE: { dot: 'bg-status-amber-dot', label: 'Late' },
  ABSENT: { dot: 'bg-status-red-dot', label: 'Absent' },
  NO_CLASS: { dot: 'bg-status-slate-dot/40', label: 'No class recorded' },
  PENDING: { dot: 'border-[1.5px] border-status-blue-dot bg-transparent', label: 'Upcoming' },
};

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

/** `YYYY-MM` shifted by `delta` months. */
function shiftMonth(month: string, delta: number): string {
  const [y, m] = month.split('-').map(Number);
  const d = new Date(Date.UTC(y, m - 1 + delta, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}

const monthTitle = (month: string) =>
  new Date(`${month}-01T00:00:00`).toLocaleDateString([], { month: 'long', year: 'numeric' });

/**
 * Month grid: one dot per class meeting, colored by the student's mark. Tapping a day selects it
 * (tap again to clear); the page filters the visit list to that day.
 */
export const AttendanceCalendarGrid: React.FC<{
  month: string;
  data: Calendar | undefined;
  loading: boolean;
  today: string;
  selectedDay: string | null;
  onSelectDay: (day: string | null) => void;
  onMonth: (month: string) => void;
}> = ({ month, data, loading, today, selectedDay, onSelectDay, onMonth }) => {
  const [y, m] = month.split('-').map(Number);
  const daysInMonth = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const lead = new Date(Date.UTC(y, m - 1, 1)).getUTCDay();
  const byDay = new Map<string, CalendarMark[]>();
  for (const mt of data?.meetings ?? []) byDay.set(mt.date, [...(byDay.get(mt.date) ?? []), mt.mark]);

  const counts = { PRESENT: 0, LATE: 0, ABSENT: 0 };
  for (const mt of data?.meetings ?? []) if (mt.mark in counts) counts[mt.mark as keyof typeof counts]++;
  const decided = counts.PRESENT + counts.LATE + counts.ABSENT;

  return (
    <Card className="border border-hairline shadow-xs p-3 space-y-2.5">
      <div className="flex items-center justify-between">
        <Button variant="ghost" size="icon-sm" aria-label="Previous month" onClick={() => onMonth(shiftMonth(month, -1))}>
          <ChevronLeft className="size-4" />
        </Button>
        <div className={cn('font-display font-semibold text-sm text-ink', loading && 'opacity-60')} aria-live="polite">
          {monthTitle(month)}
        </div>
        <Button variant="ghost" size="icon-sm" aria-label="Next month" onClick={() => onMonth(shiftMonth(month, 1))}>
          <ChevronRight className="size-4" />
        </Button>
      </div>

      <div className="grid grid-cols-7 text-center text-[10px] font-semibold uppercase tracking-wider text-ink-muted">
        {WEEKDAYS.map((d) => (
          <div key={d}>{d}</div>
        ))}
      </div>

      <div className="grid grid-cols-7 gap-1" role="grid" aria-label={`Attendance for ${monthTitle(month)}`}>
        {Array.from({ length: lead }, (_, i) => (
          <div key={`lead-${i}`} />
        ))}
        {Array.from({ length: daysInMonth }, (_, i) => {
          const day = `${month}-${String(i + 1).padStart(2, '0')}`;
          const marks = byDay.get(day) ?? [];
          const selected = selectedDay === day;
          return (
            <button
              key={day}
              type="button"
              onClick={() => onSelectDay(selected ? null : day)}
              aria-pressed={selected}
              aria-label={`${new Date(`${day}T00:00:00`).toLocaleDateString([], { weekday: 'long', month: 'long', day: 'numeric' })}${
                marks.length ? `: ${marks.map((mk) => MARK_STYLE[mk].label).join(', ')}` : ''
              }`}
              className={cn(
                'h-11 rounded-lg flex flex-col items-center justify-center gap-1 text-xs tabular-nums cursor-pointer transition-colors',
                marks.length ? 'text-ink font-medium' : 'text-ink-muted',
                selected ? 'bg-navy text-white' : 'hover:bg-surface-low',
                day === today && !selected && 'ring-1 ring-inset ring-action',
              )}
            >
              <span>{i + 1}</span>
              <span className="flex items-center gap-0.5 h-1.5">
                {marks.slice(0, 3).map((mk, j) => (
                  <span key={j} className={cn('size-1.5 rounded-full', MARK_STYLE[mk].dot, selected && mk === 'PENDING' && 'border-white')} />
                ))}
                {marks.length > 3 && <span className="text-[8px] leading-none">+</span>}
              </span>
            </button>
          );
        })}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-hairline pt-2.5 text-xs">
        <div className="flex flex-wrap gap-x-3 gap-y-1 text-ink-secondary">
          <span><b className="text-status-teal-text">{counts.PRESENT}</b> Present</span>
          <span><b className="text-status-amber-text">{counts.LATE}</b> Late</span>
          <span><b className="text-status-red-text">{counts.ABSENT}</b> Absent</span>
        </div>
        <span className="font-mono tabular-nums text-ink">
          {decided ? `${Math.round((counts.PRESENT / decided) * 100)}% on time` : 'No classes yet'}
        </span>
      </div>
    </Card>
  );
};
