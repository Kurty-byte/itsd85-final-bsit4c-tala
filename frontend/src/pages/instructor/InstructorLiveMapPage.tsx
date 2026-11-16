import React, { useState, useEffect } from 'react';
import { useSmartLabStore } from '../../store/useSmartLabStore';
import { Button } from '@/components/ui/button';
import { StatusBadge } from '@/components/app/status-badge';
import { SlideOverDrawer } from '@/components/app/slide-over-drawer';
import {
  Select,
  SelectTrigger,
  SelectValue,
  SelectContent,
  SelectGroup,
  SelectItem,
} from '../../components/ui/select';
import { Alert, AlertDescription } from '../../components/ui/alert';
import { Tooltip, TooltipTrigger, TooltipContent } from '../../components/ui/tooltip';
import { toast } from 'sonner';
import { flagReasonLabel } from '../../lib/utils';
import type { Workstation, AttendanceSession } from '../../types/domain';
import {
  Monitor,
  Users,
  Clock,
  ShieldAlert,
  CheckCircle2,
  XCircle,
  MoveRight,
  Zap,
} from 'lucide-react';
import { cn } from '../../lib/utils';

export const InstructorLiveMapPage: React.FC = () => {
  const {
    state,
    currentLab,
    currentUser,
    reviewSession,
  } = useSmartLabStore();

  const [selectedWorkstation, setSelectedWorkstation] = useState<Workstation | null>(null);
  const [selectedSession, setSelectedSession] = useState<AttendanceSession | null>(null);
  const [isDrawerOpen, setIsDrawerOpen] = useState(false);
  const [overrideTargetPcId, setOverrideTargetPcId] = useState<string>('');
  const [actionSuccessMsg, setActionSuccessMsg] = useState<string | null>(null);

  // Live timer tick for countdowns
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);

  // Filter workstations for current lab
  const labWorkstations = state.workstations.filter((w) => w.lab_id === currentLab.id);

  // Active sessions in current lab
  const activeSessions = state.sessions.filter(
    (s) =>
      s.lab_id === currentLab.id &&
      (s.status === 'OCCUPIED' || s.status === 'PENDING_SEAT' || s.status === 'AWAITING_TIMEOUT'),
  );

  // Unseated sessions (Door tapped or Awaiting timeout without PC)
  const unseatedSessions = state.sessions.filter(
    (s) =>
      s.lab_id === currentLab.id &&
      (s.status === 'PENDING_SEAT' || s.status === 'AWAITING_TIMEOUT'),
  );

  // Split workstations into Left Bank (PC 1-8) and Right Bank (PC 9-15)
  const splitIndex = Math.ceil(labWorkstations.length / 2);
  const leftBank = labWorkstations.slice(0, splitIndex);
  const rightBank = labWorkstations.slice(splitIndex);

  // Open detail drawer for a PC
  const handleOpenPcDetail = (ws: Workstation) => {
    setSelectedWorkstation(ws);
    const session = state.sessions.find(
      (s) => s.workstation_id === ws.id && (s.status === 'OCCUPIED' || s.status === 'AWAITING_TIMEOUT'),
    );
    setSelectedSession(session || null);
    setOverrideTargetPcId('');
    setActionSuccessMsg(null);
    setIsDrawerOpen(true);
  };

  // Open detail drawer for an unseated student
  const handleOpenUnseatedDetail = (session: AttendanceSession) => {
    setSelectedSession(session);
    setSelectedWorkstation(null);
    setOverrideTargetPcId('');
    setActionSuccessMsg(null);
    setIsDrawerOpen(true);
  };

  // Instructor Approve / Reject
  const handleReviewAction = (status: 'APPROVED' | 'REJECTED') => {
    if (!selectedSession) return;
    reviewSession(selectedSession.id, status, overrideTargetPcId || undefined);
    toast.success(`Session marked as ${status}!`);
    setActionSuccessMsg(`Session marked as ${status}!`);
    setTimeout(() => {
      setIsDrawerOpen(false);
      setActionSuccessMsg(null);
    }, 1000);
  };

  // Instructor Manual Seat Override
  const handleSeatOverride = () => {
    if (!selectedSession || !overrideTargetPcId) return;
    reviewSession(
      selectedSession.id,
      selectedSession.review_status === 'REJECTED' ? 'REJECTED' : 'APPROVED',
      overrideTargetPcId,
    );
    toast.success('Workstation reassigned successfully!');
    setActionSuccessMsg('Workstation reassigned successfully!');
    setTimeout(() => {
      setIsDrawerOpen(false);
      setActionSuccessMsg(null);
    }, 1000);
  };

  // Metric counts
  const occupiedCount = labWorkstations.filter((w) => w.status === 'OCCUPIED').length;
  const availableCount = labWorkstations.filter((w) => w.status === 'AVAILABLE').length;
  const pendingSeatCount = state.sessions.filter(
    (s) => s.lab_id === currentLab.id && s.status === 'PENDING_SEAT',
  ).length;
  const awaitingTimeoutCount = state.sessions.filter(
    (s) => s.lab_id === currentLab.id && s.status === 'AWAITING_TIMEOUT',
  ).length;
  const flaggedCount = state.sessions.filter(
    (s) => s.lab_id === currentLab.id && s.is_flagged && s.review_status === 'PENDING_REVIEW',
  ).length;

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
            <span>Flagged Anomalies</span>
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
              const elapsedSec = Math.floor((now - new Date(sess.time_in).getTime()) / 1000);
              const limitSec = sess.status === 'PENDING_SEAT' ? 10 * 60 : 30 * 60;
              const remainSec = Math.max(0, limitSec - elapsedSec);
              const remainMinStr = `${Math.floor(remainSec / 60)}:${(remainSec % 60)
                .toString()
                .padStart(2, '0')}`;

              return (
                <button
                  key={sess.id}
                  type="button"
                  onClick={() => handleOpenUnseatedDetail(sess)}
                  className="flex items-center gap-2 px-3 py-1.5 rounded-lg border border-status-amber-dot/30 bg-status-amber-bg/40 hover:bg-status-amber-bg transition-colors cursor-pointer text-left shadow-xs"
                >
                  <span className="w-2 h-2 rounded-full bg-status-amber-dot animate-pulse" />
                  <div className="leading-tight">
                    <div className="text-xs font-semibold text-ink">{sess.user_name}</div>
                    <div className="text-xs font-mono text-status-amber-text">
                      {sess.status === 'PENDING_SEAT' ? 'Pending Claim' : 'Grace Timeout'} •{' '}
                      {remainMinStr}
                    </div>
                  </div>
                  {sess.is_flagged && (
                    <span className="w-2 h-2 rounded-full bg-status-red-dot" title="Flagged Anomaly" />
                  )}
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
          <div className="text-xs text-white/70 whitespace-nowrap">Instructor: {currentUser?.full_name}</div>
        </div>

        {/* Dual Bank Workstation Layout (Left Bank vs Center Aisle vs Right Bank) */}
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
                  activeSession={activeSessions.find((s) => s.workstation_id === ws.id)}
                  onClick={() => handleOpenPcDetail(ws)}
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
                  activeSession={activeSessions.find((s) => s.workstation_id === ws.id)}
                  onClick={() => handleOpenPcDetail(ws)}
                />
              ))}
            </div>
          </div>
        </div>
      </div>

      {/* Slide-Over Detail Drawer (PC & Anomaly Review & Override) */}
      <SlideOverDrawer
        isOpen={isDrawerOpen}
        onClose={() => setIsDrawerOpen(false)}
        title={
          selectedWorkstation
            ? `Workstation PC-${selectedWorkstation.pc_number.toString().padStart(2, '0')}`
            : selectedSession
            ? `Student: ${selectedSession.user_name}`
            : 'Detail'
        }
        subtitle={currentLab.room_name}
      >
        <div className="space-y-5 text-sm">
          {actionSuccessMsg && (
            <Alert className="border-status-teal-dot/40 bg-status-teal-bg text-status-teal-text">
              <CheckCircle2 className="w-4 h-4 text-status-teal-dot shrink-0" />
              <AlertDescription className="text-xs">{actionSuccessMsg}</AlertDescription>
            </Alert>
          )}

          {/* Workstation & Session Status Summary */}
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
                  <span className="font-semibold text-ink">{selectedSession.user_name}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-ink-muted">Student ID:</span>
                  <span className="text-ink">{selectedSession.student_id || 'N/A'}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-ink-muted">Time-In:</span>
                  <span className="text-ink">
                    {new Date(selectedSession.time_in).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}
                  </span>
                </div>
                {selectedSession.distance_m && (
                  <div className="flex justify-between">
                    <span className="text-ink-muted">Geofence Distance:</span>
                    <span className="text-ink">{selectedSession.distance_m} meters</span>
                  </div>
                )}
              </div>
            ) : (
              <div className="text-xs text-ink-muted">
                {selectedWorkstation?.status === 'AVAILABLE' &&
                  'Terminal is currently vacant and available for students.'}
                {selectedWorkstation?.status === 'MAINTENANCE' &&
                  'Terminal marked under maintenance by laboratory custodian.'}
              </div>
            )}
          </div>

          {/* Anomaly Evidence & Inline Review */}
          {selectedSession?.is_flagged && (
            <div className="p-4 bg-status-amber-bg/50 border border-status-amber-dot/30 rounded-xl space-y-3">
              <div className="flex items-center gap-2 text-status-amber-text">
                <ShieldAlert className="w-4 h-4 text-status-amber-dot" />
                <span className="font-semibold text-xs uppercase tracking-wider">
                  Flagged Anomaly Evidence
                </span>
              </div>

              <div className="text-xs font-mono space-y-1.5 text-ink-secondary">
                <div className="flex justify-between">
                  <span className="text-ink-muted">Reason:</span>
                  <span className="font-semibold text-status-red-text">
                    {flagReasonLabel(selectedSession.flag_reason)}
                  </span>
                </div>
                {selectedSession.cadence_delta_ms && (
                  <div className="flex justify-between">
                    <span className="text-ink-muted">Inter-Card Cadence:</span>
                    <span className="font-bold text-status-red-text">
                      {selectedSession.cadence_delta_ms} ms (&lt; 2000 ms threshold)
                    </span>
                  </div>
                )}
                {selectedSession.distance_m && (
                  <div className="flex justify-between">
                    <span className="text-ink-muted">Geofence Offset:</span>
                    <span className="font-bold text-status-red-text">
                      {selectedSession.distance_m} m (&gt; {currentLab.geofence_radius_m}m)
                    </span>
                  </div>
                )}
                <div className="flex justify-between">
                  <span className="text-ink-muted">Review Decision:</span>
                  <StatusBadge status={selectedSession.review_status} size="sm" />
                </div>
              </div>

              {/* Action Buttons */}
              <div className="grid grid-cols-2 gap-2 pt-2 border-t border-status-amber-dot/20">
                <Button
                  variant="primary"
                  size="sm"
                  onClick={() => handleReviewAction('APPROVED')}
                  className="bg-status-teal-text hover:bg-status-teal-text/90 text-white font-mono text-xs"
                >
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  Approve Presence
                </Button>

                <Button
                  variant="danger"
                  size="sm"
                  onClick={() => handleReviewAction('REJECTED')}
                  className="font-mono text-xs"
                >
                  <XCircle className="w-3.5 h-3.5" />
                  Reject Proxy Tap
                </Button>
              </div>
            </div>
          )}

          {/* Manual Workstation Assignment Override (FR-07) */}
          {selectedSession && (
            <div className="p-4 bg-surface rounded-xl border border-hairline space-y-3">
              <div className="flex items-center gap-2">
                <MoveRight className="w-4 h-4 text-action" />
                <span className="font-semibold text-xs text-ink">
                  Manual PC Assignment Override
                </span>
              </div>
              <p className="text-xs text-ink-muted leading-relaxed">
                Move this student to another available workstation or assign a terminal manually.
              </p>

              <div className="space-y-2">
                <Select
                  value={overrideTargetPcId}
                  onValueChange={(val) => setOverrideTargetPcId(val || '')}
                >
                  <SelectTrigger className="w-full text-xs font-mono h-8 bg-surface border-outline text-ink">
                    <SelectValue placeholder="-- Select Target Available PC --" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectGroup>
                      {labWorkstations
                        .filter((ws) => ws.status === 'AVAILABLE')
                        .map((ws) => (
                          <SelectItem key={ws.id} value={ws.id}>
                            PC-{ws.pc_number.toString().padStart(2, '0')} (Available)
                          </SelectItem>
                        ))}
                    </SelectGroup>
                  </SelectContent>
                </Select>

                <Button
                  variant="subtle"
                  size="sm"
                  onClick={handleSeatOverride}
                  disabled={!overrideTargetPcId}
                  className="w-full text-xs font-mono"
                >
                  Confirm Reassignment
                </Button>
              </div>
            </div>
          )}

          {/* Workstation Token Details for Custodians */}
          {selectedWorkstation && (
            <div className="p-3 bg-surface-low/50 rounded-xl border border-hairline text-xs font-mono text-ink-muted space-y-1">
              <div className="font-semibold text-ink">Workstation Security Token:</div>
              <div className="truncate text-xs text-ink-secondary">
                {selectedWorkstation.qr_token}
              </div>
            </div>
          )}
        </div>
      </SlideOverDrawer>
    </div>
  );
};

// Subcomponent: Individual Workstation Tile in the Blueprint Grid
interface WorkstationCardProps {
  workstation: Workstation;
  activeSession?: AttendanceSession;
  onClick: () => void;
}

const WorkstationCard: React.FC<WorkstationCardProps> = ({
  workstation,
  activeSession,
  onClick,
}) => {
  const isOccupied = workstation.status === 'OCCUPIED';
  const isMaintenance = workstation.status === 'MAINTENANCE';
  const isFlagged = activeSession?.is_flagged;

  return (
    <div
      onClick={onClick}
      className={cn(
        'p-3 rounded-xl border transition-all duration-150 cursor-pointer select-none space-y-2 relative group shadow-xs',
        isOccupied
          ? 'bg-status-blue-bg/25 border-status-blue-dot/30 hover:border-action hover:shadow-sm'
          : isMaintenance
          ? 'bg-surface-low border-hairline opacity-70 hover:opacity-100'
          : 'bg-surface border-outline hover:border-status-teal-dot hover:shadow-xs',
      )}
    >
      {/* Header: PC Number & Status */}
      <div className="flex items-center justify-between">
        <span className="font-mono font-bold text-xs text-ink">
          PC-{workstation.pc_number.toString().padStart(2, '0')}
        </span>
        <StatusBadge status={workstation.status} size="sm" />
      </div>

      {/* Occupant Details or Vacant State */}
      <div className="min-h-[32px] flex flex-col justify-center">
        {activeSession ? (
          <div className="space-y-0.5">
            <div className="text-xs font-semibold text-ink truncate leading-tight">
              {activeSession.user_name}
            </div>
            <div className="text-xs font-mono text-ink-muted">
              {activeSession.student_id || 'Enrolled'}
            </div>
          </div>
        ) : isMaintenance ? (
          <span className="text-xs text-ink-muted italic">Under Maintenance</span>
        ) : (
          <span className="text-xs font-mono text-status-teal-text">Ready / Vacant</span>
        )}
      </div>

      {/* Flagged Anomaly Badge */}
      {isFlagged && (
        <Tooltip>
          <TooltipTrigger
            render={
              <div className="pt-1 border-t border-hairline/60 flex items-center justify-between text-xs font-mono text-status-red-text" />
            }
          >
            <span className="flex items-center gap-1 font-semibold truncate">
              <Zap className="w-2.5 h-2.5 text-status-red-dot shrink-0" />
              {activeSession.flag_reason === 'RAPID_CADENCE_PROXY' ? 'Rapid Tap' : 'Geofence'}
            </span>
            <span className="w-1.5 h-1.5 rounded-full bg-status-red-dot animate-ping" />
          </TooltipTrigger>
          <TooltipContent className="text-xs">
            {flagReasonLabel(activeSession.flag_reason)}. Needs review
          </TooltipContent>
        </Tooltip>
      )}
    </div>
  );
};
