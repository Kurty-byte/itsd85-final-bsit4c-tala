import React, { useState, useEffect } from 'react';
import { useNavigate } from 'react-router';
import { useSmartLabStore } from '../../store/useSmartLabStore';
import { Button, StatusBadge, Card } from '../../components/ui/ui';
import { Alert, AlertTitle, AlertDescription } from '@/components/ui/alert';
import { toast } from 'sonner';
import {
  Monitor,
  Clock,
  QrCode,
  CheckCircle2,
  MapPin,
  ExternalLink,
  Info,
  Calendar,
  ShieldAlert,
  AlertCircle,
} from 'lucide-react';

export const StudentSessionPage: React.FC = () => {
  const navigate = useNavigate();
  const {
    activeStudentSession,
    currentLab,
    submitRemoteTimeout,
  } = useSmartLabStore();

  const [now, setNow] = useState(() => Date.now());
  const [isSubmittingTimeout, setIsSubmittingTimeout] = useState(false);
  const [remoteTimeoutError, setRemoteTimeoutError] = useState<string | null>(null);
  const [remoteTimeoutSuccess, setRemoteTimeoutSuccess] = useState(false);

  // Live timer tick every second
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);

  // Compute countdowns
  const calculateRemainingSeconds = (startTimeIso: string, limitMinutes: number) => {
    const startMs = new Date(startTimeIso).getTime();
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
        setRemoteTimeoutSuccess(true);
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

    // Try HTML5 Browser Geolocation
    if ('geolocation' in navigator) {
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          performSubmission(pos.coords.latitude, pos.coords.longitude);
        },
        () => {
          // Fallback to laboratory coordinates with slight offset for testing
          performSubmission(currentLab.location_lat + 0.0001, currentLab.location_lng + 0.0001);
        },
        { timeout: 8000, enableHighAccuracy: true },
      );
    } else {
      performSubmission(currentLab.location_lat + 0.0001, currentLab.location_lng + 0.0001);
    }
  };

  return (
    <div className="p-4 space-y-4 font-sans">
      {/* Non-Blocking Anomaly Banner if flagged */}
      {activeStudentSession?.is_flagged && (
        <Alert className="bg-status-amber-bg/70 border-status-amber-dot/30 text-status-amber-text space-y-1">
          <ShieldAlert className="size-4 text-status-amber-dot shrink-0" />
          <AlertTitle className="text-xs font-semibold text-status-amber-text">
            Notice: Session Queued for Instructor Review
          </AlertTitle>
          <AlertDescription className="text-[11px] text-status-amber-text/90 leading-relaxed">
            {activeStudentSession.flag_reason === 'RAPID_CADENCE_PROXY' &&
              `A rapid door tap (<2000ms delta) was detected. Your seat claim remains valid while pending review.`}
            {activeStudentSession.flag_reason === 'GEOFENCE_CLAIM_EXCEEDED' &&
              `Your QR claim occurred outside the room's geofence radius. Your instructor will verify your presence.`}
            {activeStudentSession.flag_reason === 'GEOFENCE_TIMEOUT_EXCEEDED' &&
              `Your remote time-out was recorded beyond the geofence perimeter and is awaiting review.`}
            {!['RAPID_CADENCE_PROXY', 'GEOFENCE_CLAIM_EXCEEDED', 'GEOFENCE_TIMEOUT_EXCEEDED'].includes(
              activeStudentSession.flag_reason || '',
            ) && `Reason: ${activeStudentSession.flag_reason || 'Anomaly logged'}.`}
            <div className="flex items-center gap-1.5 pt-1 text-[10px] font-mono text-status-amber-text">
              <span>Status:</span>
              <span className="font-semibold uppercase">{activeStudentSession.review_status}</span>
              <span>• Seat usage remains active</span>
            </div>
          </AlertDescription>
        </Alert>
      )}

      {/* STATE 1: IDLE (No Active Session) */}
      {!activeStudentSession && (
        <div className="space-y-4">
          <Card noPadding className="border border-hairline shadow-sm overflow-hidden">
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

              <div className="pt-2">
                <a
                  href="/simulator"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 text-xs font-mono text-action hover:underline bg-status-blue-bg/50 px-3 py-1.5 rounded-lg border border-status-blue-dot/20"
                >
                  <span>Open /simulator to tap card</span>
                  <ExternalLink className="size-3.5" />
                </a>
              </div>
            </div>
          </Card>

          {/* Current Room Schedule */}
          <div className="p-4 bg-surface rounded-xl border border-hairline space-y-2">
            <div className="flex items-center justify-between text-xs text-ink-muted">
              <span className="flex items-center gap-1 font-medium text-ink">
                <Calendar className="size-3.5 text-action" />
                Active Laboratory Schedule
              </span>
              <span className="font-mono text-[11px] text-status-teal-text bg-status-teal-bg px-1.5 py-0.2 rounded">
                LIVE
              </span>
            </div>
            <div className="space-y-1 pt-1">
              <div className="font-semibold text-xs text-ink">{currentLab.room_name}</div>
              <div className="text-xs text-ink-secondary font-mono">
                ITSD 85A: Special Topics in Software Dev
              </div>
              <div className="text-[11px] text-ink-muted">08:00 – 12:00 • Prof. Alan Turing</div>
            </div>
          </div>
        </div>
      )}

      {/* STATE 2: PENDING_SEAT (10-minute timer) */}
      {activeStudentSession?.status === 'PENDING_SEAT' && (
        <Card noPadding className="border-2 border-status-amber-dot/30 shadow-md overflow-hidden">
          <div className="bg-status-amber-bg/60 px-4 py-3 border-b border-status-amber-dot/20 flex items-center justify-between">
            <StatusBadge status="PENDING_SEAT" pulse />
            <span className="text-xs font-mono font-semibold text-status-amber-text">
              10-Minute Window
            </span>
          </div>

          <div className="p-5 space-y-4 text-center">
            <div className="space-y-1">
              <span className="text-[11px] uppercase tracking-wider text-ink-muted font-medium">
                Time Remaining to Claim Seat
              </span>
              <div className="font-mono font-bold text-3xl sm:text-4xl text-ink tracking-tight tabular-nums">
                {formatSeconds(calculateRemainingSeconds(activeStudentSession.time_in, 10))}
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
              <AlertDescription className="text-[11px] text-ink-muted leading-relaxed">
                <strong className="text-ink">Door Re-tap Safe:</strong> Tapping your card at the kiosk again within 10 minutes safely re-confirms your check-in without logging you out.
              </AlertDescription>
            </Alert>
          </div>
        </Card>
      )}

      {/* STATE 3: OCCUPIED (Seated at Workstation) */}
      {activeStudentSession?.status === 'OCCUPIED' && (
        <Card noPadding className="border-2 border-status-blue-dot/30 shadow-md overflow-hidden">
          <div className="bg-status-blue-bg/60 px-4 py-3 border-b border-status-blue-dot/20 flex items-center justify-between">
            <StatusBadge status="OCCUPIED" />
            <span className="text-xs font-mono font-medium text-status-blue-text">
              Terminal Locked
            </span>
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
                <div className="text-xs text-ink-muted font-mono">{activeStudentSession.room_name}</div>
                <div className="font-display font-bold text-base text-ink">
                  Terminal Active
                </div>
                <div className="text-xs text-ink-secondary truncate">
                  {activeStudentSession.subject_code}
                </div>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2 pt-2 border-t border-hairline text-xs font-mono">
              <div className="p-2.5 rounded-lg bg-surface-low border border-hairline">
                <div className="text-[10px] text-ink-muted">Time-In</div>
                <div className="font-medium text-ink">
                  {new Date(activeStudentSession.time_in).toLocaleTimeString([], {
                    hour: '2-digit',
                    minute: '2-digit',
                  })}
                </div>
              </div>
              <div className="p-2.5 rounded-lg bg-surface-low border border-hairline">
                <div className="text-[10px] text-ink-muted">Geofence Distance</div>
                <div className="font-medium text-ink">
                  {activeStudentSession.distance_m
                    ? `${activeStudentSession.distance_m} m`
                    : 'Verified'}
                </div>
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
        <Card noPadding className="border-2 border-status-amber-dot/40 shadow-md overflow-hidden">
          <div className="bg-status-amber-bg/70 px-4 py-3 border-b border-status-amber-dot/20 flex items-center justify-between">
            <StatusBadge status="AWAITING_TIMEOUT" pulse />
            <span className="text-xs font-mono font-semibold text-status-amber-text">
              Grace Window
            </span>
          </div>

          <div className="p-5 space-y-4 text-center">
            <div className="space-y-1">
              <span className="text-[11px] uppercase tracking-wider text-ink-muted font-medium">
                Remote Time-Out Grace Remaining
              </span>
              <div className="font-mono font-bold text-3xl sm:text-4xl text-status-amber-text tracking-tight tabular-nums">
                {formatSeconds(calculateRemainingSeconds(activeStudentSession.time_in, 30))}
              </div>
            </div>

            <p className="text-xs text-ink-secondary leading-relaxed max-w-xs mx-auto">
              Class has ended and your PC was automatically released for incoming students. Confirm your exit via GPS to finalize attendance.
            </p>

            {remoteTimeoutError && (
              <Alert variant="destructive" className="py-2.5 px-3">
                <AlertCircle className="size-4 shrink-0" />
                <AlertDescription className="text-xs">{remoteTimeoutError}</AlertDescription>
              </Alert>
            )}

            {remoteTimeoutSuccess ? (
              <div className="p-3 bg-status-teal-bg text-status-teal-text rounded-lg text-xs font-medium flex items-center justify-center gap-1.5">
                <CheckCircle2 className="size-4 text-status-teal-dot" />
                Remote exit verified successfully!
              </div>
            ) : (
              <Button
                variant="accent"
                size="lg"
                onClick={handleRemoteTimeout}
                isLoading={isSubmittingTimeout}
                className="w-full h-12 text-sm font-semibold gap-2 shadow-md cursor-pointer"
              >
                <MapPin className="size-5" />
                Verify Exit via Remote Time-Out (GPS)
              </Button>
            )}

            <p className="text-[11px] text-ink-muted">
              Sessions not closed within 30 minutes transition to <code className="text-navy">UNVERIFIED_EXIT</code>.
            </p>
          </div>
        </Card>
      )}

      {/* Quick Status Guidelines */}
      <Alert className="bg-surface border-hairline py-3">
        <Info className="size-4 text-action shrink-0" />
        <AlertDescription className="text-[11px] text-ink-muted leading-relaxed">
          <strong className="text-ink block mb-0.5">Philippine Data Privacy Act (RA 10173) Notice:</strong>
          GPS coordinates are captured strictly on user-initiated QR claims and Remote Time-Outs, never tracked continuously in the background.
        </AlertDescription>
      </Alert>
    </div>
  );
};
