import React, { useState } from 'react';
import { useNavigate } from 'react-router';
import { errorMessage } from '@/lib/api';
import { useLab } from '@/lib/lab';
import { useNow } from '@/lib/useNow';
import { cn, noteLabel } from '@/lib/utils';
import { useLabs, useLiveClasses, useReviewSession, useSessions, useUpdateWorkstation, useWorkstations } from '@/lib/queries';
import { PageHeader } from '@/components/app/page-header';
import { Tip } from '@/components/app/tip';
import { StatusBadge } from '@/components/app/status-badge';
import { SlideOverDrawer } from '@/components/app/slide-over-drawer';
import { ConfirmDialog } from '@/components/app/confirm-dialog';
import { ManualCheckInModal, SessionFallbackControls } from '@/components/app/seat-map-actions';
import { GridSkeleton } from '@/components/app/skeletons';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '@/components/ui/empty';
import { toast } from 'sonner';
import { useLiveSocket } from '@/lib/live';
import type { SessionView, Workstation } from '@/types/api';
import { Building2, CheckCircle2, Clock, Monitor, QrCode, ShieldAlert, UserPlus, Users, WifiOff, Wrench, XCircle } from 'lucide-react';
import { ShowQrModal } from '@/components/app/show-qr-modal';
import { LabFloorPlan } from '@/components/app/lab-floor-plan';

const PENDING_SEAT_MS = 10 * 60_000;

const countdown = (session: SessionView, now: number): string => {
  const end =
    session.status === 'AWAITING_TIMEOUT' && session.grace_expires_at
      ? new Date(session.grace_expires_at).getTime()
      : new Date(session.time_in).getTime() + PENDING_SEAT_MS;
  const sec = Math.max(0, Math.floor((end - now) / 1000));
  return `${Math.floor(sec / 60)}:${(sec % 60).toString().padStart(2, '0')}`;
};

export const CustodianLiveMapPage: React.FC = () => {
  const { currentLab } = useLab();
  const navigate = useNavigate();
  if (!currentLab) {
    return (
      <Empty className="py-12">
        <EmptyMedia><Building2 className="w-8 h-8 text-ink-muted/50" /></EmptyMedia>
        <EmptyHeader>
          <EmptyTitle className="font-semibold text-ink text-sm">No laboratory yet</EmptyTitle>
          <EmptyDescription className="text-xs text-ink-muted">Select or add a laboratory first.</EmptyDescription>
        </EmptyHeader>
        <Button variant="primary" size="sm" className="text-xs" onClick={() => navigate('/custodian')}>Add a laboratory</Button>
      </Empty>
    );
  }
  return <CustodianLabMapView lab={currentLab} />;
};

const CustodianLabMapView: React.FC<{ lab: NonNullable<ReturnType<typeof useLab>['currentLab']> }> = ({ lab }) => {
  const now = useNow(1000);
  const { connected } = useLiveSocket();
  const fullLab = useLabs().data?.find((l) => l.id === lab.id);
  const stations = useWorkstations({ lab_id: lab.id, limit: 200 });
  const liveClasses = useLiveClasses('current');
  const labClasses = (liveClasses.data?.items ?? []).filter((c) => c.lab_id === lab.id);
  const [pickedClassId, setPickedClassId] = useState<string | null>(null);
  const activeClass = labClasses.find((c) => c.id === pickedClassId) ?? labClasses[labClasses.length - 1] ?? null;

  const sessions = useSessions(
    activeClass ? { active: true, schedule_id: activeClass.id, limit: 200 } : { active: true, limit: 200 },
  );
  const pendingReviews = useSessions({ review_status: 'PENDING_REVIEW', limit: 1 });
  const updateWs = useUpdateWorkstation();
  const review = useReviewSession();

  const [wsId, setWsId] = useState<string | null>(null);
  const [qrTarget, setQrTarget] = useState<Workstation | null>(null);
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [manualCheckInOpen, setManualCheckInOpen] = useState(false);
  const [defaultPcId, setDefaultPcId] = useState<string | null>(null);
  const [confirmReject, setConfirmReject] = useState(false);

  if (stations.isPending || sessions.isPending) return <GridSkeleton cells={12} />;
  if (stations.isError || sessions.isError) {
    return <p className="text-xs text-status-red-text">{errorMessage(stations.error ?? sessions.error)}</p>;
  }

  const labWorkstations = [...stations.data.items].sort((a, b) => a.pc_number - b.pc_number);
  const wsIds = new Set(labWorkstations.map((w) => w.id));
  const activeSessions = activeClass
    ? sessions.data.items
    : sessions.data.items.filter((s) => s.workstation_id && wsIds.has(s.workstation_id));

  const sessionOf = (ws: Workstation) => activeSessions.find((s) => s.workstation_id === ws.id);
  const unseatedSessions = activeSessions.filter((s) => s.status === 'PENDING_SEAT' || s.status === 'AWAITING_TIMEOUT');

  const selectedWorkstation = labWorkstations.find((w) => w.id === wsId) ?? null;
  const selectedSession = activeSessions.find((s) => s.id === sessionId) ?? null;

  const occupiedCount = labWorkstations.filter((w) => w.status === 'OCCUPIED').length;
  const availableCount = labWorkstations.filter((w) => w.status === 'AVAILABLE').length;
  const maintCount = labWorkstations.filter((w) => w.status === 'MAINTENANCE').length;
  const flaggedCount = pendingReviews.data?.total ?? 0;

  const openPc = (ws: Workstation) => {
    setWsId(ws.id);
    setSessionId(sessionOf(ws)?.id ?? null);
    setDrawerOpen(true);
  };
  const openUnseated = (s: SessionView) => {
    setWsId(null);
    setSessionId(s.id);
    setDrawerOpen(true);
  };

  const toggleMaint = (ws: Workstation) => {
    const next = ws.status === 'MAINTENANCE' ? 'AVAILABLE' : 'MAINTENANCE';
    updateWs.mutate(
      { id: ws.id, status: next },
      {
        onSuccess: () => toast.success(`PC-${String(ws.pc_number).padStart(2, '0')} marked ${next.toLowerCase()}`),
        onError: (e) => toast.error(errorMessage(e)),
      },
    );
  };

  const handleReview = (decision: 'APPROVED' | 'REJECTED') => {
    if (!selectedSession) return;
    review.mutate(
      { id: selectedSession.id, review_status: decision },
      {
        onSuccess: () => { toast.success(`Session ${decision.toLowerCase()}`); setDrawerOpen(false); setConfirmReject(false); },
        onError: (e) => { toast.error(errorMessage(e)); setConfirmReject(false); },
      },
    );
  };

  return (
    <div className="space-y-4 max-w-7xl mx-auto">
      <PageHeader
        title={`Live Map · ${lab.room_name}`}
        description={
          activeClass
            ? `${activeClass.subject_code} · ${activeClass.section} · ${activeClass.instructor_name} (${activeClass.start_time.slice(0, 5)}–${activeClass.end_time.slice(0, 5)})`
            : 'No class currently in session in this laboratory.'
        }
        badge={
          fullLab?.kiosk_id ? (
            <Badge
              variant="secondary"
              className={fullLab.kiosk_online ? 'bg-status-teal-bg text-status-teal-text gap-1.5 font-mono text-xs' : 'bg-status-slate-bg text-status-slate-text gap-1.5 font-mono text-xs'}
            >
              <span className={cn('size-1.5 rounded-full', fullLab.kiosk_online ? 'bg-status-teal-dot animate-pulse' : 'bg-status-slate-dot')} />
              {fullLab.kiosk_name ?? fullLab.kiosk_id} · {fullLab.kiosk_online ? 'Online' : 'Offline'}
            </Badge>
          ) : (
            <Badge variant="secondary" className="bg-status-amber-bg text-status-amber-text text-xs">No kiosk assigned</Badge>
          )
        }
        actions={
          activeClass && activeClass.phase !== 'GRACE' && (
            <Button
              variant="primary"
              onClick={() => { setDefaultPcId(null); setManualCheckInOpen(true); }}
              className="text-xs gap-2 shadow-xs cursor-pointer"
            >
              <UserPlus className="w-3.5 h-3.5" />
              Manual Check-In
            </Button>
          )
        }
      />

      {(!connected || (fullLab && (!fullLab.kiosk_id || !fullLab.kiosk_online))) && (
        <Alert role="status" className="bg-status-amber-bg/60 border-status-amber-dot/30 text-status-amber-text py-2.5 px-3.5">
          <WifiOff className="size-4 shrink-0 text-status-amber-dot" />
          <AlertDescription className="text-xs flex flex-wrap items-center justify-between gap-2 text-status-amber-text">
            <span>
              {!connected
                ? 'Live telemetry connection lost — reconnecting automatically. The seat map will sync once restored.'
                : !fullLab?.kiosk_id
                  ? 'No RFID kiosk is assigned to this laboratory. Assign one in Laboratories or use Manual Check-In.'
                  : `Kiosk ${fullLab.kiosk_name ?? fullLab.kiosk_id} is offline${fullLab.kiosk_offline_queue_count ? ` (${fullLab.kiosk_offline_queue_count} queued offline)` : ''}. Door taps are cached on the device until it reconnects — use Manual Check-In as a fallback.`}
            </span>
            {activeClass && activeClass.phase !== 'GRACE' && (
              <Button
                type="button"
                variant="outline"
                size="xs"
                onClick={() => { setDefaultPcId(null); setManualCheckInOpen(true); }}
                className="bg-surface text-ink border-status-amber-dot/40 hover:bg-surface-low shrink-0"
              >
                Open Manual Check-In
              </Button>
            )}
          </AlertDescription>
        </Alert>
      )}

      {labClasses.length > 1 && (
        <div className="flex flex-wrap gap-2">
          {labClasses.map((c) => (
            <Button
              key={c.id}
              size="sm"
              variant={c.id === activeClass?.id ? 'default' : 'outline'}
              onClick={() => setPickedClassId(c.id)}
              className="text-xs"
            >
              {c.subject_code} · {c.section} ({c.start_time.slice(0, 5)})
            </Button>
          ))}
        </div>
      )}

      {/* KPI Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
        <div className="px-3.5 py-2.5 bg-surface rounded-xl border border-hairline shadow-xs flex items-center justify-between gap-2">
          <div>
            <div className="text-[11px] font-medium text-ink-muted">Occupied</div>
            <div className="text-xl font-display font-bold text-ink tabular-nums">
              {occupiedCount} <span className="text-xs font-mono text-ink-muted font-normal">/ {labWorkstations.length}</span>
            </div>
          </div>
          <Monitor className="w-4 h-4 text-action" />
        </div>
        <div className="px-3.5 py-2.5 bg-surface rounded-xl border border-hairline shadow-xs flex items-center justify-between gap-2">
          <div>
            <div className="text-[11px] font-medium text-ink-muted">Available</div>
            <div className="text-xl font-display font-bold text-status-teal-text tabular-nums">{availableCount}</div>
          </div>
          <span className="w-2.5 h-2.5 rounded-full bg-status-teal-dot" />
        </div>
        <div className="px-3.5 py-2.5 bg-surface rounded-xl border border-hairline shadow-xs flex items-center justify-between gap-2">
          <div>
            <div className="text-[11px] font-medium text-ink-muted">Maintenance</div>
            <div className="text-xl font-display font-bold text-ink-secondary tabular-nums">{maintCount}</div>
          </div>
          <Wrench className="w-4 h-4 text-ink-muted" />
        </div>
        <div className="px-3.5 py-2.5 bg-surface rounded-xl border border-hairline shadow-xs flex items-center justify-between gap-2">
          <div>
            <div className="text-[11px] font-medium text-ink-muted">Pending Reviews</div>
            <div className={cn('text-xl font-display font-bold tabular-nums', flaggedCount > 0 ? 'text-status-red-text' : 'text-ink')}>
              {flaggedCount}
            </div>
          </div>
          <ShieldAlert className={cn('w-4 h-4', flaggedCount > 0 ? 'text-status-red-dot animate-pulse' : 'text-ink-muted')} />
        </div>
      </div>

      {/* Door & Grace Queue */}
      {unseatedSessions.length > 0 && (
        <div className="p-3.5 bg-surface rounded-xl border border-status-amber-dot/30 shadow-xs space-y-2.5">
          <div className="flex items-center gap-2 text-xs">
            <Clock className="w-3.5 h-3.5 text-status-amber-dot" />
            <span className="font-display font-semibold uppercase tracking-wider text-ink">Door &amp; Grace Queue</span>
            <span className="font-mono text-status-amber-text font-semibold">({unseatedSessions.length})</span>
          </div>
          <div className="flex flex-wrap gap-2">
            {unseatedSessions.map((sess) => (
              <button
                key={sess.id}
                type="button"
                onClick={() => openUnseated(sess)}
                className="flex items-center gap-2 px-3 py-1.5 rounded-lg border border-status-amber-dot/30 bg-status-amber-bg/40 hover:bg-status-amber-bg transition-colors cursor-pointer text-left"
              >
                <span className="w-2 h-2 rounded-full bg-status-amber-dot animate-pulse" />
                <div className="leading-tight">
                  <div className="text-xs font-semibold text-ink">{sess.full_name}</div>
                  <div className="text-[11px] font-mono text-status-amber-text tabular-nums">
                    {sess.status === 'PENDING_SEAT' ? 'Pending Seat' : 'Grace'} · {countdown(sess, now)}
                  </div>
                </div>
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Floor Plan (Lab 25: Doors on right, podium at top) */}
      <LabFloorPlan
        workstations={labWorkstations}
        subjectCode={activeClass?.subject_code ?? null}
        instructorName={activeClass?.instructor_name ?? null}
        kioskLabel={fullLab?.kiosk_name ?? fullLab?.kiosk_id ?? 'Unassigned'}
        kioskOnline={fullLab?.kiosk_id ? fullLab.kiosk_online : undefined}
        emptyState={
          <Empty>
            <EmptyHeader>
              <EmptyTitle>No workstations in this lab</EmptyTitle>
              <EmptyDescription>Add PCs under Workstations.</EmptyDescription>
            </EmptyHeader>
          </Empty>
        }
        renderCard={(ws) => (
          <CustodianPcCard key={ws.id} ws={ws} session={sessionOf(ws)} onClick={() => openPc(ws)} onShowQr={() => setQrTarget(ws)} />
        )}
      />

      <SlideOverDrawer
        isOpen={drawerOpen}
        onClose={() => setDrawerOpen(false)}
        title={
          selectedWorkstation
            ? `Workstation PC-${String(selectedWorkstation.pc_number).padStart(2, '0')}`
            : selectedSession
            ? `Student: ${selectedSession.full_name}`
            : 'Detail'
        }
        subtitle={lab.room_name}
      >
        <div className="space-y-4 text-xs">
          <div className="p-4 bg-surface-low rounded-xl border border-hairline space-y-2.5">
            <div className="flex items-center justify-between">
              <span className="font-semibold text-ink">Status</span>
              {selectedSession ? (
                <StatusBadge status={selectedSession.status} />
              ) : selectedWorkstation ? (
                <StatusBadge status={selectedWorkstation.status} />
              ) : null}
            </div>
            {selectedSession && (
              <div className="space-y-1 font-mono">
                <div className="flex justify-between"><span className="text-ink-muted">Student:</span><span className="font-semibold text-ink">{selectedSession.full_name}</span></div>
                <div className="flex justify-between"><span className="text-ink-muted">ID:</span><span>{selectedSession.student_id || 'N/A'}</span></div>
                <div className="flex justify-between"><span className="text-ink-muted">Class:</span><span>{selectedSession.subject_code}</span></div>
                <div className="flex justify-between"><span className="text-ink-muted">Result:</span><StatusBadge status={selectedSession.result} size="sm" /></div>
                {selectedSession.notes.map((n) => (
                  <div key={n} className="text-ink-secondary font-sans pt-0.5">{noteLabel(n)}</div>
                ))}
              </div>
            )}
          </div>

          {selectedSession && (
            <SessionFallbackControls
              session={selectedSession}
              workstations={labWorkstations}
              role="CUSTODIAN"
              onDone={() => setDrawerOpen(false)}
            />
          )}

          {selectedSession?.status === 'UNVERIFIED_EXIT' && selectedSession.review_status === 'PENDING_REVIEW' && (
            <div className="p-4 bg-status-amber-bg/50 border border-status-amber-dot/30 rounded-xl space-y-3">
              <div className="flex items-center gap-2 text-status-amber-text font-semibold uppercase tracking-wider">
                <ShieldAlert className="w-4 h-4" /> Unverified Exit Review
              </div>
              <div className="grid grid-cols-2 gap-2">
                <Button variant="primary" size="sm" disabled={review.isPending} onClick={() => handleReview('APPROVED')} className="gap-1">
                  <CheckCircle2 className="w-3.5 h-3.5" /> Approve
                </Button>
                <Button variant="danger" size="sm" disabled={review.isPending} onClick={() => setConfirmReject(true)} className="gap-1">
                  <XCircle className="w-3.5 h-3.5" /> Reject
                </Button>
              </div>
            </div>
          )}

          {selectedWorkstation?.qr_token && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="w-full gap-1.5 text-xs"
              onClick={() => setQrTarget(selectedWorkstation)}
            >
              <QrCode className="w-3.5 h-3.5" />
              Show QR Code
            </Button>
          )}
          {selectedWorkstation && !selectedSession && (
            <div className="space-y-2">
              {activeClass && activeClass.phase !== 'GRACE' && selectedWorkstation.status === 'AVAILABLE' && (
                <Button
                  type="button"
                  variant="primary"
                  size="sm"
                  className="w-full gap-1.5 text-xs"
                  onClick={() => {
                    setDefaultPcId(selectedWorkstation.id);
                    setDrawerOpen(false);
                    setManualCheckInOpen(true);
                  }}
                >
                  <Users className="w-3.5 h-3.5" />
                  Check in student to PC-{String(selectedWorkstation.pc_number).padStart(2, '0')}
                </Button>
              )}
              {selectedWorkstation.status !== 'OCCUPIED' && (
                <Button
                  type="button"
                  variant="subtle"
                  size="sm"
                  disabled={updateWs.isPending}
                  onClick={() => toggleMaint(selectedWorkstation)}
                  className="w-full gap-1.5 text-xs"
                >
                  <Wrench className="w-3.5 h-3.5" />
                  {selectedWorkstation.status === 'MAINTENANCE' ? 'Mark Available' : 'Mark Maintenance'}
                </Button>
              )}
            </div>
          )}
        </div>
      </SlideOverDrawer>

      <ConfirmDialog
        open={confirmReject}
        onOpenChange={setConfirmReject}
        title="Reject this exit?"
        description="The student's result will be set to ABSENT."
        confirmLabel="Reject exit"
        destructive
        pending={review.isPending}
        onConfirm={() => handleReview('REJECTED')}
      />

      {activeClass && (
        <ManualCheckInModal
          key={defaultPcId ?? 'none'}
          open={manualCheckInOpen}
          onClose={() => setManualCheckInOpen(false)}
          schedule={activeClass}
          workstations={labWorkstations}
          activeSessions={activeSessions}
          defaultWorkstationId={defaultPcId}
        />
      )}

      <ShowQrModal
        workstation={qrTarget}
        roomName={lab.room_name}
        canCopyToken
        onClose={() => setQrTarget(null)}
      />
    </div>
  );
};

const CustodianPcCard: React.FC<{
  ws: Workstation;
  session?: SessionView;
  onClick: () => void;
  onShowQr: () => void;
}> = ({ ws, session, onClick, onShowQr }) => (
  <div
    className={cn(
      'w-full rounded-xl border transition-all space-y-1.5 p-3 shadow-xs',
      ws.status === 'OCCUPIED'
        ? 'bg-status-blue-bg/25 border-status-blue-dot/30 hover:border-action'
        : ws.status === 'MAINTENANCE'
        ? 'bg-surface-low border-hairline opacity-70 hover:opacity-100'
        : 'bg-surface border-outline hover:border-status-teal-dot',
    )}
  >
    <div className="flex items-center justify-between gap-1.5">
      <span className="font-mono font-bold text-xs text-ink">PC-{String(ws.pc_number).padStart(2, '0')}</span>
      <div className="flex items-center gap-1.5">
        {ws.qr_token && (
          <Tip label="Show QR code">
          <button
            type="button"
            aria-label={`Show QR for PC-${String(ws.pc_number).padStart(2, '0')}`}
            onClick={onShowQr}
            className="inline-flex items-center justify-center min-w-7 min-h-7 p-1.5 rounded-md border border-outline/70 bg-surface-low text-ink-secondary hover:text-ink hover:bg-surface cursor-pointer focus-visible:outline-2 focus-visible:outline-action"
          >
            <QrCode className="w-3.5 h-3.5" />
          </button>
          </Tip>
        )}
        <StatusBadge status={ws.status} size="sm" />
      </div>
    </div>
    <button
      type="button"
      onClick={onClick}
      aria-label={`Open PC-${String(ws.pc_number).padStart(2, '0')} details${session ? `, ${session.full_name}` : `, ${ws.status.toLowerCase()}`}`}
      className="w-full text-left min-h-[32px] flex flex-col justify-center cursor-pointer rounded-md focus-visible:outline-2 focus-visible:outline-action"
    >
      {session ? (
        <div>
          <Tip label={session.full_name}><div className="text-xs font-semibold text-ink truncate">{session.full_name}</div></Tip>
          <div className="text-[11px] font-mono text-ink-muted flex items-center gap-1.5">
            {session.student_id || 'Student'} <StatusBadge status={session.result} size="sm" />
          </div>
        </div>
      ) : ws.status === 'MAINTENANCE' ? (
        <span className="text-xs text-ink-muted italic">Under Maintenance</span>
      ) : ws.status === 'OCCUPIED' ? (
        <span className="text-xs text-ink-muted italic">Occupied</span>
      ) : (
        <span className="text-xs font-mono text-status-teal-text">Ready / Vacant</span>
      )}
    </button>
  </div>
);
