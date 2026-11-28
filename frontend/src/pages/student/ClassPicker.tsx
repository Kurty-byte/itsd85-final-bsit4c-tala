import React, { useState } from 'react';
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { cn } from '@/lib/utils';
import type { AttendanceCalendar } from '@/types/api';
import { BookOpen, Check, ChevronDown, X } from 'lucide-react';

type Counts = { PRESENT: number; LATE: number; ABSENT: number };

/** Month counts per class, from the unfiltered ("All classes") calendar. */
function countsByClass(all: AttendanceCalendar | undefined) {
  const out = new Map<string, Counts>();
  for (const m of all?.meetings ?? []) {
    if (m.mark !== 'PRESENT' && m.mark !== 'LATE' && m.mark !== 'ABSENT') continue;
    const c = out.get(m.schedule_id) ?? { PRESENT: 0, LATE: 0, ABSENT: 0 };
    c[m.mark]++;
    out.set(m.schedule_id, c);
  }
  return out;
}

/**
 * One compact "Class" button; tapping it opens a bottom sheet listing every class with its month
 * counts, so the picker doubles as a per-class overview. Scales to any number of classes.
 */
export const ClassPicker: React.FC<{
  all: AttendanceCalendar | undefined;
  monthLabel: string;
  value: string | undefined;
  onChange: (scheduleId: string | undefined) => void;
}> = ({ all, monthLabel, value, onChange }) => {
  const [open, setOpen] = useState(false);
  const classes = all?.classes ?? [];
  if (classes.length < 2) return null;

  const dupes = new Set(classes.map((c) => c.subject_code).filter((code, i, list) => list.indexOf(code) !== i));
  const short = (c: (typeof classes)[number]) => (dupes.has(c.subject_code) ? `${c.subject_code} · ${c.section}` : c.subject_code);
  const selected = classes.find((c) => c.schedule_id === value);
  const counts = countsByClass(all);
  const choose = (id: string | undefined) => {
    onChange(id);
    setOpen(false);
  };

  return (
    <>
      <div className="flex items-center gap-1.5">
        <button
          type="button"
          onClick={() => setOpen(true)}
          aria-haspopup="dialog"
          className={cn(
            'flex-1 min-w-0 h-10 px-3 rounded-xl border flex items-center gap-2 text-sm cursor-pointer transition-colors',
            selected ? 'border-navy bg-navy-tint' : 'border-hairline bg-surface hover:bg-surface-low',
          )}
        >
          <BookOpen className="size-4 shrink-0 text-action" />
          <span className="text-ink-muted shrink-0">Class:</span>
          <span className="font-semibold text-ink truncate">{selected ? [short(selected), selected.subject_title].filter(Boolean).join(' · ') : 'All classes'}</span>
          <ChevronDown className="size-4 shrink-0 ml-auto text-ink-muted" />
        </button>
        {selected && (
          <button
            type="button"
            onClick={() => onChange(undefined)}
            aria-label="Show all classes"
            className="size-10 shrink-0 rounded-xl border border-hairline bg-surface flex items-center justify-center text-ink-muted hover:bg-surface-low cursor-pointer"
          >
            <X className="size-4" />
          </button>
        )}
      </div>

      <Sheet open={open} onOpenChange={setOpen}>
        <SheetContent side="bottom" className="max-h-[80dvh] rounded-t-2xl p-0 gap-0 pb-[env(safe-area-inset-bottom)]">
          <SheetHeader className="px-4 pt-4 pb-2">
            <SheetTitle className="font-display text-base text-ink">Choose a class</SheetTitle>
            <SheetDescription className="text-xs text-ink-muted">Counts are for {monthLabel}.</SheetDescription>
          </SheetHeader>
          <ul className="overflow-y-auto border-t border-hairline divide-y divide-hairline">
            <li>
              <button type="button" onClick={() => choose(undefined)} className="w-full px-4 py-3.5 flex items-center justify-between text-left cursor-pointer hover:bg-surface-low">
                <span className="text-sm font-semibold text-ink">All classes</span>
                {!value && <Check className="size-4 text-action" />}
              </button>
            </li>
            {classes.map((c) => {
              const n = counts.get(c.schedule_id);
              const active = c.schedule_id === value;
              return (
                <li key={c.schedule_id}>
                  <button
                    type="button"
                    onClick={() => choose(c.schedule_id)}
                    aria-pressed={active}
                    className={cn('w-full px-4 py-3 flex items-center gap-3 text-left cursor-pointer hover:bg-surface-low', active && 'bg-navy-tint')}
                  >
                    <div className="min-w-0 flex-1">
                      <div className="text-sm text-ink truncate">
                        <span className="font-semibold">{short(c)}</span>
                        {c.subject_title && <span className="text-ink-secondary"> · {c.subject_title}</span>}
                      </div>
                      <div className="mt-0.5 text-xs text-ink-muted tabular-nums">
                        {n ? (
                          <>
                            <span className="text-status-teal-text">{n.PRESENT} Present</span>
                            {' · '}
                            <span className="text-status-amber-text">{n.LATE} Late</span>
                            {' · '}
                            <span className={n.ABSENT ? 'font-semibold text-status-red-text' : undefined}>{n.ABSENT} Absent</span>
                          </>
                        ) : (
                          'No classes recorded this month'
                        )}
                      </div>
                    </div>
                    {active && <Check className="size-4 shrink-0 text-action" />}
                  </button>
                </li>
              );
            })}
          </ul>
        </SheetContent>
      </Sheet>
    </>
  );
};
