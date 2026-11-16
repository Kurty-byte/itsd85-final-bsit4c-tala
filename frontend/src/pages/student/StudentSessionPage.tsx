import React, { useState, useEffect } from 'react';
import { useNavigate } from 'react-router';
import { useSmartLabStore } from '../../store/useSmartLabStore';
import { Button } from '@/components/ui/button';
import { Spinner } from '@/components/ui/spinner';
import { StatusBadge } from '@/components/app/status-badge';
import { Card } from '@/components/ui/card';
import { Alert, AlertTitle, AlertDescription } from '@/components/ui/alert';
import { toast } from 'sonner';
import {
  Monitor,
  Clock,
  QrCode,
  MapPin,
  Info,
  Calendar,
  ShieldAlert,
  AlertCircle,
} from 'lucide-react';

export const StudentSessionPage: React.FC = () => {
  const navigate = useNavigate();
  const {
    state,
    activeStudentSession,
    currentLab,
    submitRemoteTimeout,
  } = useSmartLabStore();

  const sessionSchedule = state.schedules.find(
    (s) => s.id === activeStudentSession?.schedule_id && s.lab_id === currentLab.id,
  );
  const hhmm = (t?: string) => (t ? t.slice(0, 5) : '');
  // "13:00:00" -> "1:00 PM", matching the locale time shown for time-in.
  const clock = (t?: string) => {
    if (!t) return '';
    const [h, m] = t.split(':').map(Number);
    const d = new Date();
    d.setHours(h, m, 0, 0);
    return d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  };
  // Class end on the day the student checked in; grace window counts from here.
  const classEndMs = (() => {
    if (!sessionSchedule || !activeStudentSession) return null;
    const d = new Date(activeStudentSession.time_in);
    const [h, m] = sessionSchedule.end_time.split(':').map(Number);
    d.setHours(h, m, 0, 0);
    return d.getTime();
  })();

  const [now, setNow] = useState(() => Date.now());
  const [isSubmittingTimeout, setIsSubmittingTimeout] = useState(false);
  const [remoteTimeoutError, setRemoteTimeoutError] = useState<string | null>(null);

  // Live timer tick every second
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);

  // Idle: the class running now, else the next one today.
  const nowHHMM = new Date(now).toTimeString().slice(0, 5);
  const todays = state.schedules
    .filter((s) => s.lab_id === currentLab.id && s.day_of_week === new Date(now).getDay())
    .sort((a, b) => a.start_time.localeCompare(b.start_time));
  const schedule =
    sessionSchedule ??
    todays.find((s) => hhmm(s.start_time) <= nowHHMM && nowHHMM < hhmm(s.end_time)) ??
    todays.find((s) => hhmm(s.start_time) > nowHHMM);

  // Compute countdowns
  const calculateRemainingSeconds = (startMs: number, limitMinutes: number) => {
    const elapsedSeconds = Math.floor((now - startMs) / 1000);
    const totalLimitSeconds = limitMinutes * 60;
    const remaining = totalLimitSeconds - elapsedSeconds;
    return remaining > 0 ? remaining : 0;
  };

  const formatSeconds = (totalSeconds: number) => {
    const m = Math.floor(totalSeconds / 60)
      .toString()
      .padStart(2, '0');
    const s = (totalSeconds % 60).toString().padStart(2, '0');
    return `${m}:${s}`;
  };

  // Remote Time-Out Handler
  const handleRemoteTimeout = async () => {
    if (!activeStudentSession) return;
    setIsSubmittingTimeout(true);
    setRemoteTimeoutError(null);

    const performSubmission = async (lat: number, lng: number) => {
      try {
        await submitRemoteTimeout(activeStudentSession.id, lat, lng);
        toast.success('Remote exit verified successfully!');
      } catch (err: unknown) {
        if (err instanceof Error) {
          setRemoteTimeoutError(err.message);
        } else {
          setRemoteTimeoutError('Failed to submit remote time-out');
        }
      } finally {
        setIsSubmittingTimeout(false);
      }
    };

    // No fake position: an unverifiable exit must not pass the geofence.
    const failNoLocation = () => {
      setRemoteTimeoutError('Location is required to confirm your exit. Allow location access and try again.');
      setIsSubmittingTimeout(false);
    };

    // Try HTML5 Browser Geolocation
    if ('geolocation' in navigator) {
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          performSubmission(pos.coords.latitude, pos.coords.longitude);
        },
        () => failNoLocation(),
        { timeout: 8000, enableHighAccuracy: true },
      );
    } else {
      failNoLocation();
    }
  };

  return (
    <div className="p-4 space-y-4 font-sans">
      {/* Non-Blocking Anomaly Banner if flagged */}
      {activeStudentSession?.is_flagged && (
        <Alert className="bg-status-amber-bg/70 border-status-amber-dot/30 text-status-amber-text space-y-1">
          <ShieldAlert className="size-4 text-status-amber-dot shrink-0" />
          <AlertTitle className="text-xs font-semibold text-status-amber-text">
            Under instructor review
          </AlertTitle>
          <AlertDescription className="text-xs text-status-amber-text/90 leading-relaxed">
            {activeStudentSession.flag_reason === 'RAPID_CADENCE_PROXY' &&
              'Your check-in tap looked unusual. Your seat stays valid while your instructor looks at it.'}
            {activeStudentSession.flag_reason === 'GEOFENCE_CLAIM_EXCEEDED' &&
              'You scanned your seat from outside the lab area. Your instructor will confirm you were present.'}
            {activeStudentSession.flag_reason === 'GEOFENCE_TIMEOUT_EXCEEDED' &&
              'You confirmed your exit from outside the lab area. Your instructor will review it.'}
            {!['RAPID_CADENCE_PROXY', 'GEOFENCE_CLAIM_EXCEEDED', 'GEOFENCE_TIMEOUT_EXCEEDED'].includes(
              activeStudentSession.flag_reason || '',
            ) && 'Your instructor will review this session.'}
            <div className="pt-1">
              <StatusBadge status={activeStudentSession.review_status} className="font-sans" />
            </div>
          </AlertDescription>
        </Alert>
      )}

      {/* STATE 1: IDLE (No Active Session) */}
      {!activeStudentSession && (
        <div className="space-y-4">
          <Card className="border border-hairline shadow-sm overflow-hidden">
            <div className="p-5 text-center space-y-3">
              <div className="size-12 rounded-full bg-navy-tint text-navy mx-auto flex items-center justify-center">
                <Clock className="size-6 text-action" />
              </div>
              <div className="space-y-1">
                <h3 className="font-display font-semibold text-base text-ink">Ready for Check-In</h3>
                <p className="text-xs text-ink-secondary leading-relaxed">
                  Tap your RFID card at the laboratory door kiosk to register your attendance and begin claiming your PC.
                </p>
              </div>
            </div>
          </Card>

          {/* Current Room Schedule */}
          <div className="p-4 bg-surface rounded-xl border border-hairline space-y-2">
            <div className="flex items-center justify-between text-xs text-ink-muted">
              <span className="flex items-center gap-1 font-medium text-ink">
                <Calendar className="size-3.5 text-action" />
                Today's Laboratory Schedule
              </span>
            </div>
            <div className="space-y-1 pt-1">
              <div className="font-semibold text-xs text-ink">{currentLab.room_name}</div>
              {schedule ? (
                <>
                  <div className="text-xs text-ink-secondary">{schedule.subject_code}</div>
                  <div className="text-xs text-ink-muted">
                    {clock(schedule.start_time)} – {clock(schedule.end_time)}
                    {schedule.instructor_name && ` • ${schedule.instructor_name}`}
                  </div>
                </>
              ) : (
                <div className="text-xs text-ink-muted">No more classes today.</div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* STATE 2: PENDING_SEAT (10-minute timer) */}
      {activeStudentSession?.status === 'PENDING_SEAT' && (
        <Card className="border-2 border-status-amber-dot/30 shadow-md overflow-hidden">
          <div className="bg-status-amber-bg/60 px-4 py-3 border-b border-status-amber-dot/20 flex items-center">
            <StatusBadge status="PENDING_SEAT" label="Checked in" pulse className="font-sans" />
          </div>

          <div className="p-5 space-y-4 text-center">
            <div className="space-y-1">
              <span className="text-xs uppercase tracking-wider text-ink-muted font-medium">
                Time Remaining to Claim Seat
              </span>
              <div className="font-mono font-bold text-3xl sm:text-4xl text-ink tracking-tight tabular-nums">
                {formatSeconds(calculateRemainingSeconds(new Date(activeStudentSession.time_in).getTime(), 10))}
              </div>
            </div>

            <p className="text-xs text-ink-secondary leading-relaxed max-w-xs mx-auto">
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
      {activeStudentSession?.status === 'OCCUPIED' && (
        <Card className="border-2 border-status-blue-dot/30 shadow-md overflow-hidden">
          <div className="bg-status-blue-bg/60 px-4 py-3 border-b border-status-blue-dot/20 flex items-center">
            <StatusBadge status="OCCUPIED" label="Seated" className="font-sans" />
          </div>

          <div className="p-5 space-y-4">
            <div className="flex items-center gap-3.5">
              <div className="size-14 rounded-2xl bg-navy text-white flex flex-col items-center justify-center shadow-md shrink-0">
                <Monitor className="size-5 text-action mb-0.5" />
                <span className="font-mono font-bold text-xs">
                  PC-{activeStudentSession.pc_number?.toString().padStart(2, '0')}
                </span>
              </div>
              <div className="space-y-0.5">
                <div className="text-xs text-ink-muted">{activeStudentSession.room_name}</div>
                <div className="font-display font-bold text-base text-ink">
                  You're at PC-{activeStudentSession.pc_number?.toString().padStart(2, '0')}
                </div>
                <div className="text-xs text-ink-secondary truncate">
                  {activeStudentSession.subject_code}
                </div>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2 pt-2 border-t border-hairline text-xs">
              <div className="p-2.5 rounded-lg bg-surface-low border border-hairline">
                <div className="text-xs text-ink-muted">Checked in</div>
                <div className="font-mono tabular-nums font-medium text-ink">
                  {new Date(activeStudentSession.time_in).toLocaleTimeString([], {
                    hour: 'numeric',
                    minute: '2-digit',
                  })}
                </div>
              </div>
              <div className="p-2.5 rounded-lg bg-surface-low border border-hairline">
                <div className="text-xs text-ink-muted">Class ends</div>
                <div className="font-mono tabular-nums font-medium text-ink">{clock(sessionSchedule?.end_time) || '—'}</div>
              </div>
            </div>

            <div className="p-3 rounded-lg bg-surface-low border border-hairline text-xs text-ink-secondary leading-relaxed">
              <div className="font-semibold text-ink mb-1">Check-Out Instructions</div>
              When laboratory class ends, tap your card at the kiosk to check out, or your workstation will automatically release for the next incoming class.
            </div>
          </div>
        </Card>
      )}

      {/* STATE 4: AWAITING_TIMEOUT (30-Minute Grace Window) */}
      {activeStudentSession?.status === 'AWAITING_TIMEOUT' && (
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
                {/* Clamp: a release before end_time (manual/simulated) would otherwise show hours. */}
                {formatSeconds(Math.min(30 * 60, calculateRemainingSeconds(
                  classEndMs ?? new Date(activeStudentSession.time_in).getTime(),
                  30,
                )))}
              </div>
            </div>

            <p className="text-xs text-ink-secondary leading-relaxed max-w-xs mx-auto">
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
              onClick={handleRemoteTimeout}
              disabled={isSubmittingTimeout}
              className="w-full h-12 text-sm font-semibold gap-2 shadow-md cursor-pointer"
            >
              {isSubmittingTimeout ? <Spinner className="size-5" /> : <MapPin className="size-5" />}
              Confirm I've left
            </Button>

            <p className="text-xs text-ink-muted">
              Sessions not closed within 30 minutes are marked as an unverified exit and sent for instructor review.
            </p>
          </div>
        </Card>
      )}

      {/* Quick Status Guidelines */}
      <p className="px-1 text-xs text-ink-muted leading-relaxed text-center">
        Location is read only when you claim a PC or confirm an exit, never in the background (RA 10173).
      </p>
    </div>
  );
};
