import React, { useState, useEffect } from 'react';
import { useNavigate } from 'react-router';
import { useMyClasses, useSessions, useRemoteTimeout } from '../../lib/queries';
import { TodayClasses } from './TodayClasses';
import { useLab } from '../../lib/lab';
import { errorMessage } from '../../lib/api';
import { noteLabel } from '../../lib/utils';
import { Button } from '@/components/ui/button';
import { Spinner } from '@/components/ui/spinner';
import { StatusBadge } from '@/components/app/status-badge';
import { Card } from '@/components/ui/card';
import { Alert, AlertTitle, AlertDescription } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { ConfirmDialog } from '@/components/app/confirm-dialog';
import { CardListSkeleton } from '@/components/app/skeletons';
import { toast } from 'sonner';
import { Monitor, Clock, QrCode, MapPin, Info, ShieldAlert, AlertCircle } from 'lucide-react';

const PENDING_SEAT_MINUTES = 10; // display only; the server expires the seat

export const StudentSessionPage: React.FC = () => {
  const navigate = useNavigate();
  const { currentLab } = useLab();
  const sessionsQ = useSessions({ me: true, active: true, limit: 1 }, { refetchInterval: 5000 });
  const activeStudentSession = sessionsQ.data?.items[0];
  const classesQ = useMyClasses();
  // A tap or a timeout changes a class's state: refresh the list as soon as the session changes.
  const sessionKey = `${activeStudentSession?.id ?? ''}:${activeStudentSession?.status ?? ''}`;
  const refetchClasses = classesQ.refetch;
  useEffect(() => {
    void refetchClasses();
  }, [sessionKey, refetchClasses]);
  const remoteTimeout = useRemoteTimeout();

  const [now, setNow] = useState(() => Date.now());
  const [remoteTimeoutError, setRemoteTimeoutError] = useState<string | null>(null);

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);

  const remainingSeconds = (targetMs: number) => Math.max(0, Math.floor((targetMs - now) / 1000));

  const formatSeconds = (totalSeconds: number) => {
    const m = Math.floor(totalSeconds / 60).toString().padStart(2, '0');
    const s = (totalSeconds % 60).toString().padStart(2, '0');
    return `${m}:${s}`;
  };

  const handleRemoteTimeout = () => {
    if (!activeStudentSession) return;
    setRemoteTimeoutError(null);
    const id = activeStudentSession.id;
    // No fake position: an unverifiable exit must not pass the geofence.
    const failNoLocation = () =>
      setRemoteTimeoutError('Location is required to confirm your exit. Allow location access and try again.');
    if (!('geolocation' in navigator)) return failNoLocation();
    navigator.geolocation.getCurrentPosition(
      (pos) =>
        remoteTimeout.mutate(
          {
            id,
            lat: pos.coords.latitude,
            lng: pos.coords.longitude,
            ...(Number.isFinite(pos.coords.accuracy) ? { accuracy_m: pos.coords.accuracy } : {}),
          },
          {
            onSuccess: () => toast.success('Remote exit verified successfully!'),
            onError: (err) => setRemoteTimeoutError(errorMessage(err)),
          },
        ),
      failNoLocation,
      { timeout: 8000, enableHighAccuracy: true },
    );
  };

  const s = activeStudentSession;
  const [confirmExit, setConfirmExit] = useState(false);
  // Announced to screen readers only when it crosses a threshold, never every second.
  const claimRemain = s?.status === 'PENDING_SEAT' ? remainingSeconds(new Date(s.time_in).getTime() + PENDING_SEAT_MINUTES * 60000) : null;
  const claimAnnouncement =
    claimRemain === null ? '' : claimRemain <= 0 ? 'Time to claim your seat has expired.' : claimRemain <= 60 ? 'Less than one minute left to claim your seat.' : claimRemain <= 120 ? 'Less than two minutes left to claim your seat.' : '';
  const chips = s && (
    <div className="flex flex-wrap items-center gap-1.5">
      <StatusBadge status={s.result} className="font-sans" />
      {s.notes.map((n) => (
        <Badge key={n} variant="secondary">{noteLabel(n)}</Badge>
      ))}
    </div>
  );

  return (
    <div className="p-4 space-y-4 font-sans">
      {sessionsQ.isPending && (
        <CardListSkeleton rows={1} />
      )}
      {sessionsQ.isError && (
        <Alert variant="destructive" className="py-2.5 px-3">
          <AlertCircle className="size-4 shrink-0" />
          <AlertDescription className="text-xs">{errorMessage(sessionsQ.error)}</AlertDescription>
        </Alert>
      )}

      {s && s.review_status !== 'NONE' && (
        <Alert className="bg-status-amber-bg/70 border-status-amber-dot/30 text-status-amber-text space-y-1">
          <ShieldAlert className="size-4 text-status-amber-dot shrink-0" />
          <AlertTitle className="text-xs font-semibold text-status-amber-text">Under instructor review</AlertTitle>
          <AlertDescription className="text-xs text-status-amber-text/90">
            <StatusBadge status={s.review_status} className="font-sans" />
          </AlertDescription>
        </Alert>
      )}

      {chips}

      {/* STATE 1: IDLE (No Active Session): today's classes take the place of the generic card */}
      {sessionsQ.isSuccess && !s && classesQ.isSuccess && <TodayClasses items={classesQ.data.items} now={now} />}
      {sessionsQ.isSuccess && !s && classesQ.isError && (
        <Card className="border border-hairline shadow-sm overflow-hidden">
          <div className="p-5 text-center space-y-3">
            <div className="size-12 rounded-full bg-navy-tint text-navy mx-auto flex items-center justify-center">
              <Clock className="size-6 text-action" />
            </div>
            <div className="space-y-1">
              <h2 className="font-display font-semibold text-base text-ink">Ready for Check-In</h2>
              <p className="text-xs text-ink-secondary leading-relaxed">
                Tap your RFID card at the laboratory door kiosk to register your attendance and begin claiming your PC.
              </p>
            </div>
          </div>
        </Card>
      )}

      {/* STATE 2: PENDING_SEAT (10-minute timer) */}
      {s?.status === 'PENDING_SEAT' && (
        <Card className="border-2 border-status-amber-dot/30 shadow-md overflow-hidden">
          <div className="bg-status-amber-bg/60 px-4 py-3 border-b border-status-amber-dot/20 flex items-center">
            <StatusBadge status="PENDING_SEAT" label="Checked in" pulse className="font-sans" />
          </div>

          <div className="p-5 space-y-4 text-center">
            <div className="space-y-1">
              <span className="text-xs uppercase tracking-wider text-ink-muted font-medium">
                Time Remaining to Claim Seat
              </span>
              <div className={`font-mono font-bold text-3xl sm:text-4xl tracking-tight tabular-nums ${claimRemain !== null && claimRemain < 120 ? 'text-status-amber-text' : 'text-ink'}`}>
                {formatSeconds(remainingSeconds(new Date(s.time_in).getTime() + PENDING_SEAT_MINUTES * 60000))}
              </div>
              <span className="sr-only" role="status" aria-live="polite">{claimAnnouncement}</span>
            </div>

            <p className="text-sm text-ink-secondary leading-relaxed max-w-xs mx-auto">
              Scan the physical QR sticker on your assigned computer to link your attendance session.
            </p>

            <Button
              variant="accent"
              size="lg"
              onClick={() => navigate('/student/scan')}
              className="w-full h-12 text-sm font-semibold gap-2 shadow-md cursor-pointer"
            >
              <QrCode className="size-5" />
              Scan Workstation QR Code
            </Button>

            <Alert className="bg-surface-low border-hairline text-left py-2 px-3">
              <Info className="size-4 text-action shrink-0" />
              <AlertDescription className="text-xs text-ink-muted leading-relaxed">
                Tapped your card again? You're still checked in.
              </AlertDescription>
            </Alert>
          </div>
        </Card>
      )}

      {/* STATE 3: OCCUPIED (Seated at Workstation) */}
      {s?.status === 'OCCUPIED' && (
        <Card className="border-2 border-status-blue-dot/30 shadow-md overflow-hidden">
          <div className="bg-status-blue-bg/60 px-4 py-3 border-b border-status-blue-dot/20 flex items-center">
            <StatusBadge status="OCCUPIED" label="Seated" className="font-sans" />
          </div>

          <div className="p-5 space-y-4">
            <div className="flex items-center gap-3.5">
              <div className="size-14 rounded-2xl bg-navy text-white flex flex-col items-center justify-center shadow-md shrink-0">
                <Monitor className="size-5 text-action mb-0.5" />
                <span className="font-mono font-bold text-xs">
                  PC-{s.pc_number?.toString().padStart(2, '0')}
                </span>
              </div>
              <div className="space-y-0.5">
                <div className="text-sm text-ink-muted">{currentLab?.room_name}</div>
                <div className="font-display font-bold text-base text-ink">
                  You're at PC-{s.pc_number?.toString().padStart(2, '0')}
                </div>
                <div className="text-sm text-ink-secondary truncate">
                  {s.subject_code}
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-2 pt-2 border-t border-hairline text-sm">
              <div className="p-2.5 rounded-lg bg-surface-low border border-hairline">
                <div className="text-xs text-ink-muted">Checked in</div>
                <div className="font-mono tabular-nums font-medium text-ink">
                  {new Date(s.time_in).toLocaleTimeString([], {
                    hour: 'numeric',
                    minute: '2-digit',
                  })}
                </div>
              </div>
            </div>

            <div className="p-3 rounded-lg bg-surface-low border border-hairline text-sm text-ink-secondary leading-relaxed">
              <div className="font-semibold text-ink mb-1">Check-Out Instructions</div>
              When laboratory class ends, tap your card at the kiosk to check out, or your workstation will automatically release for the next incoming class.
            </div>
          </div>
        </Card>
      )}

      {/* STATE 4: AWAITING_TIMEOUT (30-Minute Grace Window) */}
      {s?.status === 'AWAITING_TIMEOUT' && (
        <Card className="border-2 border-status-amber-dot/40 shadow-md overflow-hidden">
          <div className="bg-status-amber-bg/70 px-4 py-3 border-b border-status-amber-dot/20 flex items-center">
            <StatusBadge status="AWAITING_TIMEOUT" label="Class ended" pulse className="font-sans" />
          </div>

          <div className="p-5 space-y-4 text-center">
            <div className="space-y-1">
              <span className="text-xs uppercase tracking-wider text-ink-muted font-medium">
                Time left to confirm your exit
              </span>
              <div className="font-mono font-bold text-3xl sm:text-4xl text-status-amber-text tracking-tight tabular-nums">
                {s.grace_expires_at ? formatSeconds(remainingSeconds(new Date(s.grace_expires_at).getTime())) : '--:--'}
              </div>
            </div>

            <p className="text-sm text-ink-secondary leading-relaxed max-w-xs mx-auto">
              Class has ended and your PC was automatically released for incoming students. Confirm your exit to finish your attendance.
            </p>

            {remoteTimeoutError && (
              <Alert variant="destructive" className="py-2.5 px-3">
                <AlertCircle className="size-4 shrink-0" />
                <AlertDescription className="text-xs">{remoteTimeoutError}</AlertDescription>
              </Alert>
            )}

            <Button
              variant="accent"
              size="lg"
              onClick={() => setConfirmExit(true)}
              disabled={remoteTimeout.isPending}
              className="w-full h-12 text-sm font-semibold gap-2 shadow-md cursor-pointer"
            >
              {remoteTimeout.isPending ? <Spinner className="size-5" /> : <MapPin className="size-5" />}
              Confirm I've left
            </Button>

            <p className="text-xs text-ink-muted">
              Sessions not closed within 30 minutes are marked as an unverified exit and sent for instructor review.
            </p>
          </div>
        </Card>
      )}

      {/* With a session open, the rest of today's classes follow below it */}
      {s && classesQ.isSuccess && classesQ.data.items.length > 1 && <TodayClasses items={classesQ.data.items} now={now} />}

      <ConfirmDialog
        open={confirmExit}
        onOpenChange={setConfirmExit}
        title="Confirm you have left?"
        description="Only confirm if you have already left the laboratory. Your phone's location is checked once, now."
        confirmLabel="Yes, I've left"
        pending={remoteTimeout.isPending}
        onConfirm={() => { handleRemoteTimeout(); setConfirmExit(false); }}
      />

      {/* Quick Status & Automated Decision Disclosure (T6 / RA 10173) */}
      <p className="px-1 text-xs text-ink-muted leading-relaxed text-center">
        Attendance status (Present / Late / Absent) and geofence checks are automatically computed from kiosk taps and one-time GPS readings, and can be reviewed or overridden by your instructor. Location is never tracked in the background (RA 10173).
      </p>
    </div>
  );
};
