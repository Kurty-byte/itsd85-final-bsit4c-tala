import React from 'react';
import { StatusBadge } from '@/components/app/status-badge';
import { Card } from '@/components/ui/card';
import { cn } from '@/lib/utils';
import type { MyClass } from '@/types/api';
import { BellRing, CalendarClock, CalendarDays, CheckCircle2, CircleSlash, DoorOpen, MapPin } from 'lucide-react';

const time = (iso: string) => new Date(iso).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });

function countdown(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = String(s % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${sec}` : `${m}:${sec}`;
}

/** What a tap right now would be marked, and how long until that gets worse. */
function tapWindow(c: MyClass, now: number) {
  const present = new Date(c.present_until).getTime();
  const late = new Date(c.late_until).getTime();
  if (now <= present) return { tone: 'teal' as const, label: 'On time if you tap within', left: present - now };
  if (now <= late) return { tone: 'amber' as const, label: 'You will be marked Late. Absent in', left: late - now };
  return { tone: 'red' as const, label: 'Over 30 minutes late: a tap now is marked Absent', left: null };
}

const Meta: React.FC<{ c: MyClass }> = ({ c }) => (
  <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] text-ink-muted">
    <span className="inline-flex items-center gap-1">
      <MapPin className="size-3" />
      {c.room_name}
    </span>
    <span className="font-mono tabular-nums">
      {time(c.start_at)}–{time(c.end_at)}
    </span>
    <span className="truncate">{c.instructor_name}</span>
  </div>
);

/** The class running now that the student hasn't tapped into: the first thing they see. */
const NeedsTap: React.FC<{ c: MyClass; now: number }> = ({ c, now }) => {
  const open = c.state === 'OPEN';
  const w = tapWindow(c, now);
  const tone = open ? 'blue' : w.tone;
  return (
    <Card
      role="status"
      className={cn(
        'border-2 shadow-md overflow-hidden',
        tone === 'blue' && 'border-status-blue-dot/30',
        tone === 'teal' && 'border-status-teal-dot/30',
        tone === 'amber' && 'border-status-amber-dot/40',
        tone === 'red' && 'border-status-red-dot/40',
      )}
    >
      <div
        className={cn(
          'px-4 py-2.5 flex items-center gap-2 text-xs font-semibold',
          tone === 'blue' && 'bg-status-blue-bg text-status-blue-text',
          tone === 'teal' && 'bg-status-teal-bg text-status-teal-text',
          tone === 'amber' && 'bg-status-amber-bg text-status-amber-text',
          tone === 'red' && 'bg-status-red-bg text-status-red-text',
        )}
      >
        <BellRing className="size-4 shrink-0" />
        {open ? `Check-in open · starts in ${countdown(new Date(c.start_at).getTime() - now)}` : 'Class started · you are not checked in'}
      </div>
      <div className="p-4 space-y-3">
        <div className="space-y-1">
          <h2 className="font-display font-semibold text-base text-ink leading-tight">
            {c.subject_code} <span className="font-normal text-ink-secondary">· {c.subject_title}</span>
          </h2>
          <Meta c={c} />
        </div>

        {!open && (
          <div className="space-y-0.5">
            <div className="text-[11px] font-medium text-ink-muted">{w.label}</div>
            {w.left !== null && (
              <div
                className={cn(
                  'font-mono font-bold text-3xl tracking-tight tabular-nums',
                  w.tone === 'teal' ? 'text-ink' : 'text-status-amber-text',
                )}
              >
                {countdown(w.left)}
              </div>
            )}
          </div>
        )}

        <div className="flex gap-2.5 rounded-lg bg-surface-low border border-hairline px-3 py-2.5 text-xs text-ink-secondary">
          <DoorOpen className="size-4 shrink-0 text-action mt-0.5" />
          <div>
            Tap your RFID card at the <span className="font-semibold text-ink">{c.room_name}</span> door kiosk.
            <div className="text-ink-muted mt-0.5">Forgot your card? Ask your instructor to check you in.</div>
          </div>
        </div>
      </div>
    </Card>
  );
};

const Row: React.FC<{ c: MyClass }> = ({ c }) => {
  const status = (() => {
    switch (c.state) {
      case 'UPCOMING':
        return (
          <span className="inline-flex items-center gap-1 text-[11px] text-ink-muted">
            <CalendarClock className="size-3.5" />
            Starts {time(c.start_at)}
          </span>
        );
      case 'CHECKED_IN':
        return (
          <span className="inline-flex items-center gap-1.5">
            <CheckCircle2 className="size-3.5 text-status-teal-dot" />
            {c.session && <StatusBadge status={c.session.result} className="font-sans" />}
          </span>
        );
      case 'DONE':
        return c.session ? <StatusBadge status={c.session.result} className="font-sans" /> : null;
      case 'MISSED':
        return (
          <span className="inline-flex items-center gap-1 text-[11px] font-medium text-status-red-text">
            <CircleSlash className="size-3.5" />
            No check-in
          </span>
        );
      default:
        return null;
    }
  })();
  const past = c.state === 'DONE' || c.state === 'MISSED';
  return (
    <li className={cn('flex items-center justify-between gap-3 px-4 py-3', past && 'opacity-70')}>
      <div className="min-w-0 space-y-0.5">
        <div className="text-sm font-semibold text-ink truncate">
          {c.subject_code} <span className="font-normal text-ink-secondary">· {c.subject_title}</span>
        </div>
        <Meta c={c} />
      </div>
      <div className="shrink-0">{status}</div>
    </li>
  );
};

/**
 * Student home: today's classes plus tomorrow's that start within 24 hours. Classes that need a tap now are pinned as big cards on top,
 * the rest of the day is a list in time order.
 */
export const TodayClasses: React.FC<{ items: MyClass[]; now: number }> = ({ items, now }) => {
  const needsTap = items.filter((c) => c.state === 'NOT_CHECKED_IN' || c.state === 'OPEN');
  const rest = items.filter((c) => !needsTap.includes(c));
  // Device-local date as YYYY-MM-DD; the phone is in the lab's time zone. Tomorrow's meetings only start within 24 hours.
  const today = new Date(now).toLocaleDateString('en-CA');
  const groups = [
    { label: "Today's classes", items: rest.filter((c) => c.date === today) },
    { label: 'Tomorrow', items: rest.filter((c) => c.date !== today) },
  ].filter((g) => g.items.length);

  if (!items.length) {
    return (
      <Card className="border border-hairline shadow-sm p-5 text-center space-y-2">
        <div className="size-12 rounded-full bg-navy-tint mx-auto flex items-center justify-center">
          <CalendarDays className="size-6 text-action" />
        </div>
        <h2 className="font-display font-semibold text-base text-ink">No classes in the next 24 hours</h2>
        <p className="text-xs text-ink-secondary leading-relaxed">
          Your lab classes show up here a day ahead, with your check-in status.
        </p>
      </Card>
    );
  }

  return (
    <div className="space-y-4">
      {needsTap.map((c) => (
        <NeedsTap key={`${c.schedule_id}:${c.date}`} c={c} now={now} />
      ))}
      {groups.map((g) => (
        <section key={g.label} className="space-y-2">
          <h2 className="text-xs font-semibold uppercase tracking-wider text-ink-muted px-1">{g.label}</h2>
          <Card className="border border-hairline shadow-sm overflow-hidden p-0">
            <ul className="divide-y divide-hairline">
              {g.items.map((c) => (
                <Row key={`${c.schedule_id}:${c.date}`} c={c} />
              ))}
            </ul>
          </Card>
        </section>
      ))}
    </div>
  );
};
