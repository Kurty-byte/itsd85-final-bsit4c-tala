import React, { useState } from 'react';
import { Button } from '@/components/ui/button';
import { StatusBadge } from '@/components/app/status-badge';
import { SlideOverDrawer } from '@/components/app/slide-over-drawer';
import { ConfirmDialog } from '@/components/app/confirm-dialog';
import { GridSkeleton } from '@/components/app/skeletons';
import { Skeleton } from '@/components/ui/skeleton';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from '@/components/ui/empty';
import { toast } from 'sonner';
import { errorMessage } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { useLab } from '@/lib/lab';
import { useNow } from '@/lib/useNow';
import { cn, noteLabel } from '@/lib/utils';
import { useReviewSession, useSessions, useSetResult, useWorkstations } from '@/lib/queries';
import type { AttendanceResult, SessionView, Workstation } from '@/types/api';
import { Monitor, Users, Clock, ShieldAlert, CheckCircle2, XCircle } from 'lucide-react';

const RESULTS: AttendanceResult[] = ['PRESENT', 'LATE', 'ABSENT'];
const PENDING_SEAT_MS = 10 * 60_000;

const countdown = (session: SessionView, now: number): string => {
  const end = session.status === 'AWAITING_TIMEOUT' && session.grace_expires_at
    ? new Date(session.grace_expires_at).getTime()
    : new Date(session.time_in).getTime() + PENDING_SEAT_MS;
  const sec = Math.max(0, Math.floor((end - now) / 1000));
  return `${Math.floor(sec / 60)}:${(sec % 60).toString().padStart(2, '0')}`;
};

export const InstructorLiveMapPage: React.FC = () => {
  const { user } = useAuth();
  const { currentLab } = useLab();
  const now = useNow(1000);
  const [wsId, setWsId] = useState<string | null>(null);
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const [confirmReject, setConfirmReject] = useState(false);

  const stations = useWorkstations({ lab_id: currentLab?.id, limit: 200 }, Boolean(currentLab));
  const sessions = useSessions({ active: true, limit: 200 });
  const flagged = useSessions({ review_status: 'PENDING_REVIEW', limit: 1 });
  const review = useReviewSession();
  const setResult = useSetResult();

  if (!currentLab) return <p className="text-xs text-ink-muted">No laboratory available.</p>;
  if (stations.isPending || sessions.isPending)
    return (
      <div className="space-y-6 max-w-7xl mx-auto">
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3.5">
          {Array.from({ length: 5 }, (_, i) => <Skeleton key={i} className="h-20 rounded-xl" />)}
        </div>
        <GridSkeleton cells={12} />
      </div>
    );
  if (stations.isError || sessions.isError)
    return <p className="text-xs text-status-red-text">{errorMessage(stations.error ?? sessions.error)}</p>;

  const labWorkstations = [...stations.data.items].sort((a, b) => a.pc_number - b.pc_number);
  const activeSessions = sessions.data.items;
  const unseatedSessions = activeSessions.filter((s) => s.status === 'PENDING_SEAT' || s.status === 'AWAITING_TIMEOUT');
  const sessionOf = (ws: Workstation) => activeSessions.find((s) => s.workstation_id === ws.id);

  const splitIndex = Math.ceil(labWorkstations.length / 2);
  const leftBank = labWorkstations.slice(0, splitIndex);
  const rightBank = labWorkstations.slice(splitIndex);

  const selectedWorkstation = labWorkstations.find((w) => w.id === wsId) ?? null;
  // The drawer reads live data, so a socket update refreshes it. A session that left the active list falls back to nothing.
  const selectedSession = activeSessions.find((s) => s.id === sessionId) ?? null;

  const openPc = (ws: Workstation) => {
    setWsId(ws.id);
    setSessionId(sessionOf(ws)?.id ?? null);
    setOpen(true);
  };
  const openUnseated = (s: SessionView) => {
    setWsId(null);
    setSessionId(s.id);
    setOpen(true);
  };

  const handleReview = (status: 'APPROVED' | 'REJECTED') => {
    if (!selectedSession) return;
    review.mutate(
      { id: selectedSession.id, review_status: status },
      {
        onSuccess: () => { toast.success(`Session marked as ${status}`); setOpen(false); setConfirmReject(false); },
        onError: (e) => { toast.error(errorMessage(e)); setConfirmReject(false); },
      },
    );
  };

  const handleResult = (result: AttendanceResult) => {
    if (!selectedSession || result === selectedSession.result) return;
    setResult.mutate(
      { id: selectedSession.id, result },
      { onSuccess: () => toast.success(`Result set to ${result}`), onError: (e) => toast.error(errorMessage(e)) },
    );
  };

  const occupiedCount = labWorkstations.filter((w) => w.status === 'OCCUPIED').length;
  const availableCount = labWorkstations.filter((w) => w.status === 'AVAILABLE').length;
  const pendingSeatCount = activeSessions.filter((s) => s.status === 'PENDING_SEAT').length;
  const awaitingTimeoutCount = activeSessions.filter((s) => s.status === 'AWAITING_TIMEOUT').length;
  const flaggedCount = flagged.data?.total ?? 0;

  return (
    <div className="space-y-6 max-w-7xl mx-auto">
      {/* KPI Metrics Summary Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3.5">
        <div className="p-3.5 bg-surface rounded-xl border border-hairline shadow-xs space-y-1">
          <div className="flex items-center justify-between text-xs text-ink-muted">
            <span>Seated Occupants</span>
            <Monitor className="w-4 h-4 text-action" />
          </div>
          <div className="text-2xl font-display font-bold text-ink tabular-nums">
            {occupiedCount}
            <span className="text-xs font-mono text-ink-muted font-normal"> / {labWorkstations.length}</span>
          </div>
        </div>

        <div className="p-3.5 bg-surface rounded-xl border border-hairline shadow-xs space-y-1">
          <div className="flex items-center justify-between text-xs text-ink-muted">
            <span>Available Terminals</span>
            <span className="w-2 h-2 rounded-full bg-status-teal-dot" />
          </div>
          <div className="text-2xl font-display font-bold text-status-teal-text tabular-nums">
            {availableCount}
          </div>
        </div>

        <div className="p-3.5 bg-surface rounded-xl border border-hairline shadow-xs space-y-1">
          <div className="flex items-center justify-between text-xs text-ink-muted">
            <span>Pending Seat</span>
            <Clock className="w-4 h-4 text-status-amber-dot" />
          </div>
          <div className="text-2xl font-display font-bold text-status-amber-text tabular-nums">
            {pendingSeatCount}
          </div>
        </div>

        <div className="p-3.5 bg-surface rounded-xl border border-hairline shadow-xs space-y-1">
          <div className="flex items-center justify-between text-xs text-ink-muted">
            <span>Awaiting Time-Out</span>
            <Users className="w-4 h-4 text-status-amber-dot" />
          </div>
          <div className="text-2xl font-display font-bold text-status-amber-text tabular-nums">
            {awaitingTimeoutCount}
          </div>
        </div>

        <div className="p-3.5 bg-surface rounded-xl border border-hairline shadow-xs space-y-1 col-span-2 sm:col-span-1">
          <div className="flex items-center justify-between text-xs text-ink-muted">
            <span>Pending Reviews</span>
            <ShieldAlert
              className={`w-4 h-4 ${
                flaggedCount > 0 ? 'text-status-red-dot animate-pulse' : 'text-ink-muted'
              }`}
            />
          </div>
          <div
            className={`text-2xl font-display font-bold tabular-nums ${
              flaggedCount > 0 ? 'text-status-red-text' : 'text-ink'
            }`}
          >
            {flaggedCount}
          </div>
        </div>
      </div>

      {/* Door / Grace Queue Strip (Unseated Students) */}
      <div className="p-4 bg-surface rounded-xl border border-hairline shadow-xs space-y-3">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <span className="font-display font-semibold text-xs uppercase tracking-wider text-ink">
              Door & Grace Queue Strip
            </span>
            <span className="text-xs font-mono text-ink-muted">
              ({unseatedSessions.length} unseated students)
            </span>
          </div>
          <span className="text-xs text-ink-muted">
            Students who tapped at door or awaiting exit confirmation
          </span>
        </div>

        {unseatedSessions.length === 0 ? (
          <div className="py-2.5 px-3 rounded-lg bg-surface-low/50 border border-hairline text-center text-xs text-ink-muted">
            No students currently in door check-in queue or grace window.
          </div>
        ) : (
          <div className="flex flex-wrap gap-2.5">
            {unseatedSessions.map((sess) => {
              const remainMinStr = countdown(sess, now);

              return (
                <button
                  key={sess.id}
                  type="button"
                  onClick={() => openUnseated(sess)}
                  className="flex items-center gap-2 px-3 py-1.5 rounded-lg border border-status-amber-dot/30 bg-status-amber-bg/40 hover:bg-status-amber-bg transition-colors cursor-pointer text-left shadow-xs"
                >
                  <span className="w-2 h-2 rounded-full bg-status-amber-dot animate-pulse" />
                  <div className="leading-tight">
                    <div className="text-xs font-semibold text-ink">{sess.full_name}</div>
                    <div className="text-xs font-mono text-status-amber-text">
                      {sess.status === 'PENDING_SEAT' ? 'Pending Claim' : 'Grace Timeout'} •{' '}
                      {remainMinStr}
                    </div>
                  </div>
                  <StatusBadge status={sess.result} size="sm" />
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* Classroom Blueprint Grid */}
      <div className="bg-surface rounded-2xl border border-hairline shadow-sm overflow-hidden space-y-4 p-5 sm:p-6">
        {/* Instructor Podium & Whiteboard Banner */}
        <div className="w-full py-2.5 px-4 rounded-xl bg-navy text-white text-center shadow-xs flex items-center justify-between">
          <div className="hidden lg:block text-xs text-white/70">Door kiosk</div>
          <div className="font-display font-semibold text-xs tracking-wider uppercase text-white flex items-center gap-2">
            <span>Instructor Podium & Presentation Whiteboard</span>
          </div>
          <div className="text-xs text-white/70 whitespace-nowrap">Instructor: {user?.full_name}</div>
        </div>

        {/* Dual Bank Workstation Layout (Left Bank vs Center Aisle vs Right Bank) */}
        {labWorkstations.length === 0 && (
          <Empty>
            <EmptyHeader>
              <EmptyTitle>No workstations in this lab</EmptyTitle>
              <EmptyDescription>Ask the laboratory custodian to register PCs under Workstations &amp; QR.</EmptyDescription>
            </EmptyHeader>
          </Empty>
        )}
        <div className="grid grid-cols-1 lg:grid-cols-11 gap-4 pt-2">
          {/* Left Bank */}
          <div className="lg:col-span-5 space-y-2.5">
            <div className="flex items-center justify-between text-xs font-mono font-medium text-ink-muted border-b border-hairline pb-1">
              <span>
                BANK A (PC 01 – {leftBank.length.toString().padStart(2, '0')})
              </span>
              <span>Window Side</span>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-2 gap-2.5">
              {leftBank.map((ws) => (
                <WorkstationCard
                  key={ws.id}
                  workstation={ws}
                  activeSession={sessionOf(ws)}
                  onClick={() => openPc(ws)}
                />
              ))}
            </div>
          </div>

          {/* Center Walkway Aisle */}
          <div className="lg:col-span-1 flex lg:flex-col items-center justify-center py-2 lg:py-0 border-y lg:border-y-0 lg:border-x border-dashed border-outline/70">
            <span className="text-xs font-mono uppercase tracking-widest text-ink-muted rotate-0 lg:rotate-90 select-none py-1">
              Center Walkway Aisle
            </span>
          </div>

          {/* Right Bank */}
          <div className="lg:col-span-5 space-y-2.5">
            <div className="flex items-center justify-between text-xs font-mono font-medium text-ink-muted border-b border-hairline pb-1">
              <span>
                BANK B (PC {(leftBank.length + 1).toString().padStart(2, '0')} –{' '}
                {labWorkstations.length.toString().padStart(2, '0')})
              </span>
              <span>Door Side</span>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-2 gap-2.5">
              {rightBank.map((ws) => (
                <WorkstationCard
                  key={ws.id}
                  workstation={ws}
                  activeSession={sessionOf(ws)}
                  onClick={() => openPc(ws)}
                />
              ))}
            </div>
          </div>
        </div>
      </div>

      <SlideOverDrawer
        isOpen={open}
        onClose={() => setOpen(false)}
        title={
          selectedWorkstation
            ? `Workstation PC-${selectedWorkstation.pc_number.toString().padStart(2, '0')}`
            : selectedSession
            ? `Student: ${selectedSession.full_name}`
            : 'Detail'
        }
        subtitle={currentLab.room_name}
      >
        <div className="space-y-5 text-sm">
          <div className="p-4 bg-surface-low rounded-xl border border-hairline space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-ink">Current Status</span>
              {selectedSession ? (
                <StatusBadge status={selectedSession.status} />
              ) : selectedWorkstation ? (
                <StatusBadge status={selectedWorkstation.status} />
              ) : null}
            </div>

            {selectedSession ? (
              <div className="space-y-1 pt-1 text-xs font-mono">
                <div className="flex justify-between">
                  <span className="text-ink-muted">Student Name:</span>
                  <span className="font-semibold text-ink">{selectedSession.full_name}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-ink-muted">Student ID:</span>
                  <span className="text-ink">{selectedSession.student_id || 'N/A'}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-ink-muted">Subject:</span>
                  <span className="text-ink">{selectedSession.subject_code}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-ink-muted">Time-In:</span>
                  <span className="text-ink">
                    {new Date(selectedSession.time_in).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}
                  </span>
                </div>
                {selectedSession.status === 'AWAITING_TIMEOUT' && (
                  <div className="flex justify-between">
                    <span className="text-ink-muted">Grace remaining:</span>
                    <span className="text-status-amber-text">{countdown(selectedSession, now)}</span>
                  </div>
                )}
                {selectedSession.notes.length > 0 && (
                  <div className="pt-1 space-y-0.5">
                    {selectedSession.notes.map((n) => (
                      <div key={n} className="text-ink-secondary font-sans">{noteLabel(n)}</div>
                    ))}
                  </div>
                )}
              </div>
            ) : (
              <div className="text-xs text-ink-muted">
                {selectedWorkstation?.status === 'AVAILABLE' && 'Terminal is currently vacant and available for students.'}
                {selectedWorkstation?.status === 'MAINTENANCE' && 'Terminal marked under maintenance by laboratory custodian.'}
                {selectedWorkstation?.status === 'OCCUPIED' && 'Occupied by a student outside your classes.'}
              </div>
            )}
          </div>

          {selectedSession && (
            <div className="p-4 bg-surface rounded-xl border border-hairline space-y-3">
              <div className="flex items-center justify-between">
                <span className="font-semibold text-xs text-ink">Attendance Result</span>
                <StatusBadge status={selectedSession.result} size="sm" />
              </div>
              <ToggleGroup
                aria-label="Override attendance result"
                value={[selectedSession.result]}
                disabled={setResult.isPending}
                onValueChange={(v) => { const r = v[0] as AttendanceResult | undefined; if (r) handleResult(r); }}
                spacing={1}
                className="grid w-full grid-cols-3 p-1 rounded-lg bg-surface-low border border-hairline"
              >
                {RESULTS.map((r) => (
                  <ToggleGroupItem
                    key={r}
                    value={r}
                    className="h-9 text-xs font-mono font-semibold text-ink-muted data-pressed:bg-navy data-pressed:text-white"
                  >
                    {r.charAt(0) + r.slice(1).toLowerCase()}
                  </ToggleGroupItem>
                ))}
              </ToggleGroup>
            </div>
          )}

          {selectedSession?.status === 'UNVERIFIED_EXIT' && selectedSession.review_status === 'PENDING_REVIEW' && (
            <div className="p-4 bg-status-amber-bg/50 border border-status-amber-dot/30 rounded-xl space-y-3">
              <div className="flex items-center gap-2 text-status-amber-text">
                <ShieldAlert className="w-4 h-4 text-status-amber-dot" />
                <span className="font-semibold text-xs uppercase tracking-wider">Unverified Exit</span>
              </div>
              <div className="grid grid-cols-2 gap-2 pt-2 border-t border-status-amber-dot/20">
                <Button
                  variant="primary"
                  size="sm"
                  disabled={review.isPending}
                  onClick={() => handleReview('APPROVED')}
                  className="bg-status-teal-text hover:bg-status-teal-text/90 text-white font-mono text-xs"
                >
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  Approve
                </Button>
                <Button variant="danger" size="sm" disabled={review.isPending} onClick={() => setConfirmReject(true)} className="font-mono text-xs">
                  <XCircle className="w-3.5 h-3.5" />
                  Reject
                </Button>
              </div>
            </div>
          )}
        </div>
      </SlideOverDrawer>

      <ConfirmDialog
        open={confirmReject}
        onOpenChange={setConfirmReject}
        title="Reject this exit?"
        description="The student's result will be set to ABSENT. This cannot be undone from here, but you can override the result afterwards."
        confirmLabel="Reject exit"
        destructive
        pending={review.isPending}
        onConfirm={() => handleReview('REJECTED')}
      />
    </div>
  );
};

const WorkstationCard: React.FC<{ workstation: Workstation; activeSession?: SessionView; onClick: () => void }> = ({
  workstation,
  activeSession,
  onClick,
}) => {
  const isOccupied = workstation.status === 'OCCUPIED';
  const isMaintenance = workstation.status === 'MAINTENANCE';

  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={`PC ${workstation.pc_number}, ${workstation.status.toLowerCase()}${activeSession ? `, ${activeSession.full_name}` : ''}`}
      className={cn(
        'block w-full text-left p-3 rounded-xl border transition-all duration-150 cursor-pointer select-none space-y-2 relative group shadow-xs focus-visible:outline-2 focus-visible:outline-action',
        isOccupied
          ? 'bg-status-blue-bg/25 border-status-blue-dot/30 hover:border-action hover:shadow-sm'
          : isMaintenance
          ? 'bg-surface-low border-hairline opacity-70 hover:opacity-100'
          : 'bg-surface border-outline hover:border-status-teal-dot hover:shadow-xs',
      )}
    >
      <div className="flex items-center justify-between">
        <span className="font-mono font-bold text-xs text-ink">PC-{workstation.pc_number.toString().padStart(2, '0')}</span>
        <StatusBadge status={workstation.status} size="sm" />
      </div>
      <div className="min-h-[32px] flex flex-col justify-center">
        {activeSession ? (
          <div className="space-y-0.5">
            <div className="text-xs font-semibold text-ink truncate leading-tight">{activeSession.full_name}</div>
            <div className="text-xs font-mono text-ink-muted flex items-center gap-1.5">
              {activeSession.student_id || 'Enrolled'}
              <StatusBadge status={activeSession.result} size="sm" />
            </div>
          </div>
        ) : isMaintenance ? (
          <span className="text-xs text-ink-muted italic">Under Maintenance</span>
        ) : isOccupied ? (
          <span className="text-xs text-ink-muted italic">In use</span>
        ) : (
          <span className="text-xs font-mono text-status-teal-text">Ready / Vacant</span>
        )}
      </div>
    </button>
  );
};
