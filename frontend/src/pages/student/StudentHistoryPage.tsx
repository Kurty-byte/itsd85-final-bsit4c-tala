import React, { useState } from 'react';
import { useAttendanceCalendar, useSessions } from '../../lib/queries';
import { AttendanceCalendarGrid } from './AttendanceCalendar';
import { ClassPicker } from './ClassPicker';
import { errorMessage } from '../../lib/api';
import { noteLabel } from '../../lib/utils';
import { StatusBadge } from '@/components/app/status-badge';
import { cn } from '@/lib/utils';
import { Card } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { CardListSkeleton } from '@/components/app/skeletons';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import { Empty, EmptyHeader, EmptyMedia, EmptyTitle, EmptyDescription } from '@/components/ui/empty';
import type { AttendanceResult, ReviewState, SessionStatus, SessionView } from '@/types/api';
import { AlertCircle, Calendar, ChevronDown, CircleSlash, HelpCircle, History, Info, Monitor, X } from 'lucide-react';

const PAGE_SIZE = 10;
const hm = (iso: string) => new Date(iso).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
const dayKey = (iso: string) => new Date(iso).toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' });

// Student wording: what happened to their visit, not the system's state names.
const SESSION_LABEL: Record<SessionStatus, string> = {
  PENDING_SEAT: 'Checked in, no PC yet',
  OCCUPIED: 'In class',
  AWAITING_TIMEOUT: 'Confirm your exit',
  COMPLETED: 'Checked out',
  UNVERIFIED_EXIT: 'Exit not confirmed',
  EXPIRED: 'No PC claimed',
};

const REVIEW_LABEL: Partial<Record<ReviewState, string>> = {
  PENDING_REVIEW: 'Waiting for review',
  APPROVED: 'Exit approved',
  REJECTED: 'Exit rejected',
};

const RESULT_HELP: Record<AttendanceResult, string> = {
  PRESENT: 'Tapped in within 10 minutes of the class start.',
  LATE: 'Tapped in 10 to 30 minutes after the class start.',
  ABSENT: 'Tapped in more than 30 minutes late, or marked absent by your instructor.',
};

/** One plain sentence for anything a student may need to act on or ask about. */
function explain(s: SessionView): string | null {
  if (s.review_status === 'PENDING_REVIEW') return 'You left without confirming your exit. Your instructor will approve or reject this visit.';
  if (s.review_status === 'REJECTED') return 'Your instructor rejected this exit, so the visit counts as Absent.';
  if (s.review_status === 'APPROVED') return 'Your instructor reviewed and accepted this exit.';
  if (s.status === 'EXPIRED') return 'You tapped in but did not scan a PC within 10 minutes.';
  if (s.status === 'AWAITING_TIMEOUT') return 'Class has ended. Confirm your exit on the Session tab within 30 minutes.';
  if (s.status === 'PENDING_SEAT') return 'Scan the QR code on your PC within 10 minutes.';
  return null;
}

function duration(s: SessionView): string | null {
  if (!s.time_out) return null;
  const min = Math.round((new Date(s.time_out).getTime() - new Date(s.time_in).getTime()) / 60_000);
  if (min < 1) return '< 1 min';
  return min < 60 ? `${min} min` : `${Math.floor(min / 60)} h ${String(min % 60).padStart(2, '0')} min`;
}

function timeOut(s: SessionView): string {
  if (s.time_out) return hm(s.time_out);
  if (s.status === 'OCCUPIED' || s.status === 'PENDING_SEAT') return 'In progress';
  if (s.status === 'AWAITING_TIMEOUT') return 'Not yet';
  return '—';
}

const Field: React.FC<{ label: string; children: React.ReactNode; className?: string }> = ({ label, children, className }) => (
  <div className={className}>
    <div className="text-[10px] font-semibold uppercase tracking-wider text-ink-muted">{label}</div>
    <div className="text-sm text-ink font-mono tabular-nums">{children}</div>
  </div>
);

const SessionCard: React.FC<{ s: SessionView }> = ({ s }) => {
  const note = explain(s);
  const review = REVIEW_LABEL[s.review_status];
  return (
    <Card className="border border-hairline shadow-xs p-0 overflow-hidden">
      <div className="px-3.5 pt-3 pb-2.5 flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="font-display font-semibold text-base text-ink leading-tight">{s.subject_code}</div>
          <div className="mt-0.5 flex items-center gap-1 text-xs text-ink-muted">
            <Monitor className="size-3.5 text-action" />
            {s.pc_number ? `PC-${String(s.pc_number).padStart(2, '0')}` : 'No PC'}
          </div>
        </div>
        <div className="text-right shrink-0">
          <div className="text-[10px] font-semibold uppercase tracking-wider text-ink-muted mb-0.5">Attendance</div>
          <StatusBadge status={s.result} className="font-sans" />
        </div>
      </div>

      <div className="grid grid-cols-3 gap-2 px-3.5 py-2.5 bg-surface-low border-y border-hairline">
        <Field label="Time in">{hm(s.time_in)}</Field>
        <Field label="Time out">{timeOut(s)}</Field>
        <Field label="Stayed">{duration(s) ?? '—'}</Field>
      </div>

      <div className="px-3.5 py-2.5 space-y-2">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5">
          <div className="flex items-center gap-1.5">
            <span className="text-[11px] text-ink-muted">Visit:</span>
            <StatusBadge status={s.status} label={SESSION_LABEL[s.status]} size="sm" className="font-sans text-xs h-5" />
          </div>
          {review && (
            <div className="flex items-center gap-1.5">
              <span className="text-[11px] text-ink-muted">Review:</span>
              <StatusBadge status={s.review_status} label={review} size="sm" className="font-sans text-xs h-5" />
            </div>
          )}
        </div>
        {note && (
          <p className="flex gap-1.5 text-xs text-ink-secondary leading-relaxed">
            <Info className="size-3.5 shrink-0 mt-0.5 text-action" />
            {note}
          </p>
        )}
        {s.notes.length > 0 && (
          <p className="text-[11px] text-ink-muted">Notes: {s.notes.map(noteLabel).join(' · ')}</p>
        )}
      </div>
    </Card>
  );
};

/** Explains the two badges every card has, since "Checked out" and "Present" answer different questions. */
const Legend: React.FC = () => (
  <Collapsible className="rounded-xl border border-hairline bg-surface">
    <CollapsibleTrigger className="group w-full flex items-center justify-between gap-2 px-3.5 py-2.5 text-xs font-medium text-ink-secondary cursor-pointer">
      <span className="inline-flex items-center gap-1.5">
        <HelpCircle className="size-4 text-action" />
        What do the labels mean?
      </span>
      <ChevronDown className="size-4 transition-transform group-data-[panel-open]:rotate-180" />
    </CollapsibleTrigger>
    <CollapsibleContent className="px-3.5 pb-3 space-y-3 text-xs text-ink-secondary">
      <div className="space-y-1.5">
        <div className="font-semibold text-ink">Attendance: what your instructor records</div>
        {(['PRESENT', 'LATE', 'ABSENT'] as const).map((r) => (
          <div key={r} className="flex items-start gap-2">
            <StatusBadge status={r} size="sm" className="font-sans text-xs h-5 shrink-0 w-16 justify-center" />
            <span>{RESULT_HELP[r]}</span>
          </div>
        ))}
      </div>
      <div className="space-y-1.5">
        <div className="font-semibold text-ink">Calendar dots: one per class meeting</div>
        <div className="grid grid-cols-2 gap-x-3 gap-y-1">
          {(
            [
              ['bg-status-teal-dot', 'Present'],
              ['bg-status-amber-dot', 'Late'],
              ['bg-status-red-dot', 'Absent (you did not tap in, but the class met)'],
              ['bg-status-slate-dot/40', 'No class recorded (nobody tapped in)'],
              ['border-[1.5px] border-status-blue-dot', 'Upcoming'],
            ] as const
          ).map(([dot, text]) => (
            <span key={text} className="flex items-start gap-1.5">
              <span className={`size-2 rounded-full shrink-0 mt-1 ${dot}`} />
              {text}
            </span>
          ))}
        </div>
      </div>
      <div className="space-y-1.5">
        <div className="font-semibold text-ink">Visit: how your time in the lab ended</div>
        {(
          [
            ['COMPLETED', 'You tapped out at the door or confirmed your exit.'],
            ['UNVERIFIED_EXIT', 'You left without confirming your exit; it goes to your instructor for review.'],
            ['EXPIRED', 'You tapped in but did not scan a PC within 10 minutes.'],
          ] as const
        ).map(([st, text]) => (
          <div key={st} className="flex items-start gap-2">
            <StatusBadge status={st} label={SESSION_LABEL[st]} size="sm" className="font-sans text-xs h-5 shrink-0" />
            <span>{text}</span>
          </div>
        ))}
      </div>
    </CollapsibleContent>
  </Collapsible>
);

const thisMonth = () => new Date().toLocaleDateString('en-CA').slice(0, 7);
const dayTitle = (day: string) => new Date(`${day}T00:00:00`).toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' });

export const StudentHistoryPage: React.FC = () => {
  const [page, setPage] = useState(0);
  const [month, setMonth] = useState(thisMonth);
  const [scheduleId, setScheduleId] = useState<string | undefined>(undefined);
  const [day, setDay] = useState<string | null>(null);
  const calQ = useAttendanceCalendar(month, scheduleId);
  // Unfiltered month: class list and per-class counts for the picker (same query as calQ when no class is chosen).
  const allQ = useAttendanceCalendar(month);
  const q = useSessions({ me: true, schedule_id: scheduleId, from: day ?? undefined, to: day ?? undefined, limit: PAGE_SIZE, offset: page * PAGE_SIZE });
  const items = q.data?.items ?? [];
  const total = q.data?.total ?? 0;
  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const filtered = scheduleId !== undefined || day !== null;

  // Any filter change starts the list from its first page.
  const pick = <T,>(set: (v: T) => void) => (v: T) => {
    set(v);
    setPage(0);
  };
  const changeMonth = (m: string) => {
    setMonth(m);
    setDay(null);
    setPage(0);
  };

  // Meetings of the chosen day the student never tapped into: shown as rows next to the visits.
  const missed = day
    ? (calQ.data?.meetings ?? []).filter(
        (mt) => mt.date === day && (mt.mark === 'ABSENT' || mt.mark === 'NO_CLASS') && !items.some((s) => s.schedule_id === mt.schedule_id),
      )
    : [];

  // Newest first from the API, so consecutive grouping keeps the order.
  const groups: { day: string; items: SessionView[] }[] = [];
  for (const s of items) {
    const key = dayKey(s.time_in);
    if (groups.at(-1)?.day === key) groups.at(-1)!.items.push(s);
    else groups.push({ day: key, items: [s] });
  }

  return (
    <div className="p-4 space-y-4 font-sans">
      <div className="flex items-center justify-between">
        <div>
          <h2 className="font-display font-bold text-base text-ink">Attendance History</h2>
          <p className="text-xs text-ink-muted">Your lab visits, newest first</p>
        </div>
        <div className="size-8 rounded-lg bg-surface-low border border-hairline flex items-center justify-center text-ink-muted">
          <History className="size-4" />
        </div>
      </div>

      {q.isPending && <CardListSkeleton rows={3} />}
      {q.isError && (
        <Alert variant="destructive" className="py-2.5 px-3">
          <AlertCircle className="size-4 shrink-0" />
          <AlertDescription className="text-xs">{errorMessage(q.error)}</AlertDescription>
        </Alert>
      )}

      <ClassPicker
        all={allQ.data}
        monthLabel={new Date(`${month}-01T00:00:00`).toLocaleDateString([], { month: 'long', year: 'numeric' })}
        value={scheduleId}
        onChange={pick(setScheduleId)}
      />

      <AttendanceCalendarGrid
        month={month}
        data={calQ.data}
        loading={calQ.isFetching}
        today={new Date().toLocaleDateString('en-CA')}
        selectedDay={day}
        onSelectDay={pick(setDay)}
        onMonth={changeMonth}
      />

      <Legend />

      {day && (
        <div className="flex items-center justify-between gap-2 px-1">
          <h3 className="text-xs font-semibold uppercase tracking-wider text-ink-muted">
            {dayTitle(day)} · {total} {total === 1 ? 'visit' : 'visits'}
          </h3>
          <Button variant="ghost" size="sm" className="h-8 gap-1 text-xs" onClick={() => pick(setDay)(null)}>
            <X className="size-3.5" />
            Clear
          </Button>
        </div>
      )}

      {missed.map((mt) => (
        <div
          key={mt.schedule_id}
          className={cn(
            'flex items-center gap-2 rounded-xl border px-3.5 py-2.5 text-xs',
            mt.mark === 'ABSENT' ? 'border-status-red-dot/30 bg-status-red-bg/50 text-status-red-text' : 'border-hairline bg-surface-low text-ink-secondary',
          )}
        >
          <CircleSlash className="size-4 shrink-0" />
          <span>
            <b>{mt.subject_code}</b>: {mt.mark === 'ABSENT' ? 'no check-in recorded, counted as Absent' : 'no class recorded (nobody tapped in)'}
          </span>
        </div>
      ))}

      {q.isSuccess && total === 0 && !missed.length && (
        <Card className="p-8 border border-hairline">
          <Empty>
            <EmptyHeader>
              <EmptyMedia variant="icon"><Calendar className="size-4" /></EmptyMedia>
              <EmptyTitle>{filtered ? 'No visits match' : 'No attendance sessions recorded'}</EmptyTitle>
              <EmptyDescription>
                {filtered ? 'Pick another day or class, or clear the filter.' : 'Tap your RFID card at the kiosk to create your first session.'}
              </EmptyDescription>
            </EmptyHeader>
          </Empty>
        </Card>
      )}

      {items.length > 0 && (
        <>
          <div className="space-y-5">
            {groups.map((g) => (
              <section key={g.day} className="space-y-2">
                {!day && (
                  <h3 className="flex items-center gap-1.5 px-1 text-xs font-semibold uppercase tracking-wider text-ink-muted">
                    <Calendar className="size-3.5" />
                    {g.day}
                  </h3>
                )}
                {g.items.map((s) => (
                  <SessionCard key={s.id} s={s} />
                ))}
              </section>
            ))}
          </div>
          {totalPages > 1 && (
            <div className="flex items-center justify-between text-xs text-ink-muted">
              <Button variant="outline" className="h-11 px-4" disabled={page === 0} onClick={() => setPage((p) => p - 1)}>Previous</Button>
              <span>Page {page + 1} of {totalPages} · {total} visits</span>
              <Button variant="outline" className="h-11 px-4" disabled={page + 1 >= totalPages} onClick={() => setPage((p) => p + 1)}>Next</Button>
            </div>
          )}
        </>
      )}
    </div>
  );
};
