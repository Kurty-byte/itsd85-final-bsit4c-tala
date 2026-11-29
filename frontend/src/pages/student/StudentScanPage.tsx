import React, { useState, useEffect, useRef, useCallback } from 'react';
import { useNavigate } from 'react-router';
import jsQR from 'jsqr';
import { useSessions, useClaimSeat } from '../../lib/queries';
import { useLab } from '../../lib/lab';
import { errorMessage } from '../../lib/api';
import { calculateHaversineMeters } from '../../lib/geo';
import { Button } from '@/components/ui/button';
import { StatusBadge } from '@/components/app/status-badge';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Skeleton } from '@/components/ui/skeleton';
import { toast } from 'sonner';
import { Camera, MapPin, AlertCircle, RefreshCw } from 'lucide-react';

export const StudentScanPage: React.FC = () => {
  const navigate = useNavigate();
  const { currentLab } = useLab();
  const sessionsQ = useSessions({ me: true, active: true, limit: 1 }, { refetchInterval: 5000 });
  const activeStudentSession = sessionsQ.data?.items[0];
  const claim = useClaimSeat();

  const videoRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);

  const [hasCameraPermission, setHasCameraPermission] = useState<boolean | null>(null);
    const [isProcessingClaim, setIsProcessingClaim] = useState(false);
  const [claimError, setClaimError] = useState<string | null>(null);
  const [claimSuccess, setClaimSuccess] = useState<string | null>(null);
  const [retryKey, setRetryKey] = useState(0);
  const [cameraReason, setCameraReason] = useState<'denied' | 'no-device' | 'insecure' | 'other'>('other');
  const [gpsError, setGpsError] = useState<'denied' | 'unavailable' | null>(null);
  const [gpsKey, setGpsKey] = useState(0);
  const [waitingForGps, setWaitingForGps] = useState(false);
  const canClaim = activeStudentSession?.status === 'PENDING_SEAT';

  // GPS Pre-check state
  const [currentGps, setCurrentGps] = useState<{
    lat: number;
    lng: number;
    accuracy?: number;
    distanceM: number;
    inGeofence: boolean;
    hasFix: boolean;
  }>({
    lat: 0,
    lng: 0,
    distanceM: 0,
    inGeofence: false,
    hasFix: false,
  });

  // The camera effect reads these so it does not restart on GPS/claim updates.
  const gpsRef = useRef(currentGps);
  const busyRef = useRef(false);
  const claimRef = useRef<(token: string, lat: number, lng: number, accuracyM?: number) => Promise<void>>(async () => {});
  const lastFailRef = useRef<{ token: string; at: number } | null>(null);
  useEffect(() => {
    gpsRef.current = currentGps;
  }, [currentGps]);
  useEffect(() => {
    busyRef.current = isProcessingClaim || !!claimSuccess;
  }, [isProcessingClaim, claimSuccess]);

  // Watch Real Browser Geolocation
  // Only read location while a claim is possible (RA 10173: no background tracking).
  useEffect(() => {
    if (!canClaim || !currentLab) return;
    if (!('geolocation' in navigator)) return;

    const watchId = navigator.geolocation.watchPosition(
      (pos) => {
        setGpsError(null);
        const lat = pos.coords.latitude;
        const lng = pos.coords.longitude;
        const dist = calculateHaversineMeters(
          lat,
          lng,
          currentLab.location_lat,
          currentLab.location_lng,
        );
        setCurrentGps({
          lat,
          lng,
          accuracy: pos.coords.accuracy,
          distanceM: dist,
          inGeofence: dist <= currentLab.geofence_radius_m,
          hasFix: true,
        });
      },
      // Denied or unavailable: no fix, so scans are not claimed (no fake position).
      (err) => {
        setGpsError(err.code === err.PERMISSION_DENIED ? 'denied' : 'unavailable');
        setCurrentGps((prev) => ({ ...prev, inGeofence: false, hasFix: false }));
      },
      { enableHighAccuracy: true, timeout: 10000 },
    );

    return () => navigator.geolocation.clearWatch(watchId);
  }, [currentLab, canClaim, gpsKey]);

  // Handle Workstation Claim Execution
  const processQrToken = useCallback(
    async (token: string, lat: number, lng: number, accuracyM?: number) => {
      if (isProcessingClaim) return;
      setIsProcessingClaim(true);
      setClaimError(null);

      if (!activeStudentSession) {
        setClaimError('No active check-in session. Tap your RFID card at the door kiosk first.');
        setIsProcessingClaim(false);
        return;
      }

      try {
        await claim.mutateAsync({
          id: activeStudentSession.id,
          qr_token: token,
          lat,
          lng,
          ...(typeof accuracyM === 'number' && Number.isFinite(accuracyM) ? { accuracy_m: accuracyM } : {}),
        });
        setClaimSuccess('Workstation claimed successfully!');
        toast.success('Workstation claimed successfully!');
        setTimeout(() => {
          navigate('/student');
        }, 1200);
      } catch (err: unknown) {
        const msg = errorMessage(err);
        setClaimError(msg);
        toast.error(msg);
        lastFailRef.current = { token, at: Date.now() };
        setIsProcessingClaim(false);
      }
    },
    [activeStudentSession, claim, isProcessingClaim, navigate],
  );

  useEffect(() => {
    claimRef.current = processQrToken;
  }, [processQrToken]);

  // Initialize getUserMedia Live Camera (strictly NO file upload input)
  useEffect(() => {
    if (!canClaim) return;
    let stream: MediaStream | null = null;
    let animFrameId: number;

    const startCamera = async () => {
      try {
        setHasCameraPermission(null);
        if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) {
          setCameraReason('insecure');
          setHasCameraPermission(false);
          return;
        }
        stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: 'environment', width: { ideal: 640 }, height: { ideal: 640 } },
          audio: false,
        });

        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          videoRef.current.setAttribute('playsinline', 'true');
          await videoRef.current.play();
          setHasCameraPermission(true);
        }
      } catch (err) {
        const name = err instanceof DOMException ? err.name : '';
        setCameraReason(name === 'NotAllowedError' || name === 'SecurityError' ? 'denied' : name === 'NotFoundError' || name === 'OverconstrainedError' ? 'no-device' : 'other');
        setHasCameraPermission(false);
      }
    };

    startCamera();

    // Frame-by-frame QR scanning loop using jsQR
    const scanFrame = () => {
      if (
        videoRef.current &&
        videoRef.current.readyState === videoRef.current.HAVE_ENOUGH_DATA &&
        canvasRef.current &&
        !busyRef.current
      ) {
        const video = videoRef.current;
        const canvas = canvasRef.current;
        const ctx = canvas.getContext('2d', { willReadFrequently: true });

        if (ctx) {
          canvas.width = video.videoWidth;
          canvas.height = video.videoHeight;
          ctx.drawImage(video, 0, 0, canvas.width, canvas.height);

          const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
          const code = jsQR(imageData.data, imageData.width, imageData.height, {
            inversionAttempts: 'dontInvert',
          });

          if (code && code.data) {
            const fail = lastFailRef.current;
            const gps = gpsRef.current;
            // Ignore a token that just failed (still in frame) for 3 s.
            if (!(fail && fail.token === code.data && Date.now() - fail.at < 3000)) {
              if (gps.hasFix) {
                setWaitingForGps(false);
                claimRef.current(code.data, gps.lat, gps.lng, gps.accuracy);
              } else {
                setWaitingForGps(true);
              }
            }
          }
        }
      }
      animFrameId = requestAnimationFrame(scanFrame);
    };

    animFrameId = requestAnimationFrame(scanFrame);

    return () => {
      cancelAnimationFrame(animFrameId);
      if (stream) {
        stream.getTracks().forEach((track) => track.stop());
      }
    };
  }, [canClaim, retryKey]);

  return (
    <div className="p-4 space-y-4 font-sans">
      {sessionsQ.isPending && <Skeleton className="h-16 w-full rounded-xl" />}
      {sessionsQ.isError && (
        <Alert variant="destructive" className="py-2.5 px-3">
          <AlertCircle className="size-4 shrink-0 text-status-red-dot" />
          <AlertDescription className="text-xs">{errorMessage(sessionsQ.error)}</AlertDescription>
        </Alert>
      )}
      <div className="flex items-center justify-end">
        {activeStudentSession ? (
          <StatusBadge status={activeStudentSession.status} className="font-sans" />
        ) : (
          <Badge variant="secondary" className="bg-status-amber-bg text-status-amber-text">Not Checked In</Badge>
        )}
      </div>

      {/* Real-time GPS Pre-check Pill (FR-10 Data Privacy) */}
      {canClaim && currentLab && (
        <div className="p-3 rounded-xl bg-surface border border-hairline flex items-center gap-3 shadow-xs">
          <MapPin
            className={`size-5 shrink-0 ${
              currentGps.inGeofence ? 'text-status-teal-dot' : 'text-status-red-dot'
            }`}
          />
          <div className="flex-1 min-w-0">
            <div className="text-xs text-ink-muted">Distance to lab</div>
            <div className="text-sm text-ink">
              <span className="font-mono tabular-nums font-semibold">
                {currentGps.hasFix ? `${currentGps.distanceM.toFixed(1)} m` : '—'}
              </span>
              <span className="text-xs text-ink-muted"> · max {currentLab.geofence_radius_m} m</span>
            </div>
          </div>
          <Badge
            variant="secondary"
            className={`shrink-0 whitespace-nowrap ${
              currentGps.inGeofence ? 'bg-status-teal-bg text-status-teal-text' : 'bg-status-red-bg text-status-red-text'
            }`}
          >
            {!currentGps.hasFix ? 'Location needed' : currentGps.inGeofence ? 'In the lab' : 'Too far from lab'}
          </Badge>
        </div>
      )}

      {canClaim && (gpsError || !('geolocation' in navigator)) && (
        <Alert variant="destructive" className="py-2.5 px-3">
          <MapPin className="size-4 shrink-0" />
          <AlertDescription className="text-sm space-y-2">
            <p>
              {gpsError === 'denied'
                ? 'Location is blocked. Allow location for this site in your browser settings, then try again.'
                : 'Your location could not be read. Move near a window or check that location is turned on.'}
            </p>
            <Button variant="outline" className="h-11 px-4" onClick={() => { setGpsError(null); setGpsKey((k) => k + 1); }}>
              Retry location
            </Button>
          </AlertDescription>
        </Alert>
      )}

      {/* Claim Errors & Alerts */}
      {claimError && (
        <Alert variant="destructive" className="py-2.5 px-3">
          <AlertCircle className="size-4 shrink-0 text-status-red-dot" />
          <AlertDescription className="text-sm">{claimError}</AlertDescription>
        </Alert>
      )}

      {!canClaim && !claimSuccess && (
        <div className="rounded-2xl border border-hairline bg-surface p-5 text-center space-y-3">
          <p className="text-sm text-ink">
            {!activeStudentSession
              ? 'Tap your card at the door kiosk first.'
              : activeStudentSession.status === 'OCCUPIED'
                ? `You're seated at PC-${String(activeStudentSession.pc_number ?? '').padStart(2, '0')}.`
                : activeStudentSession.status === 'AWAITING_TIMEOUT'
                  ? 'Class has ended. Confirm your exit on the Session tab.'
                  : 'Nothing to scan right now.'}
          </p>
        </div>
      )}

      {/* Camera Viewfinder Card */}
      {canClaim && (<>
      <div className="relative rounded-2xl overflow-hidden bg-black aspect-square shadow-inner border border-navy/20 flex items-center justify-center">
        {/* Hidden Canvas for QR decoding */}
        <canvas ref={canvasRef} className="hidden" />

        {/* Live Video Feed */}
        <video
          ref={videoRef}
          className="size-full object-cover"
          playsInline
          muted
          autoPlay
        />

        {/* Viewfinder Reticle Overlay */}
        {hasCameraPermission !== false && (
        <div className="absolute inset-0 pointer-events-none flex items-center justify-center">
          <div className="w-3/5 h-3/5 border-2 border-action/80 rounded-2xl relative shadow-[0_0_0_9999px_rgba(0,0,0,0.45)]">
            {/* Target Corners */}
            <div className="absolute -top-1 -left-1 size-5 border-t-3 border-l-3 border-white rounded-tl" />
            <div className="absolute -top-1 -right-1 size-5 border-t-3 border-r-3 border-white rounded-tr" />
            <div className="absolute -bottom-1 -left-1 size-5 border-b-3 border-l-3 border-white rounded-bl" />
            <div className="absolute -bottom-1 -right-1 size-5 border-b-3 border-r-3 border-white rounded-br" />

            {/* Scanning line animation */}
            <div className="w-full h-0.5 bg-action shadow-[0_0_8px_#2563EB] animate-pulse absolute top-1/2 -translate-y-1/2" />
          </div>
        </div>
        )}

        {/* Camera Permission / Fallback State */}
        {hasCameraPermission === false && (
          <div className="absolute inset-0 bg-navy p-6 flex flex-col items-center justify-center text-center text-white space-y-3 z-10">
            <Camera className="size-10 text-action" />
            <div className="font-semibold text-base">Camera is off</div>
            <p className="text-sm text-white/80 max-w-xs leading-relaxed">
              {cameraReason === 'denied'
                ? 'Camera access is blocked. Allow camera for this site in your browser settings, then try again.'
                : cameraReason === 'no-device'
                  ? 'No camera was found on this device. Use a phone or a device with a rear camera.'
                  : cameraReason === 'insecure'
                    ? 'The camera needs a secure (HTTPS) connection. Open Tala through its https address.'
                    : 'The camera could not start. Close other apps that use it, then try again.'}
            </p>
            <Button variant="accent" onClick={() => setRetryKey((k) => k + 1)} className="mt-2 h-11 px-5">
              Try again
            </Button>
          </div>
        )}

        {waitingForGps && !currentGps.hasFix && (
          <div className="absolute bottom-3 inset-x-3 z-10 rounded-lg bg-black/70 text-white text-xs text-center py-1.5">
            Waiting for your location…
          </div>
        )}

        {/* Live Processing Spinner */}
        {isProcessingClaim && (
          <div className="absolute inset-0 bg-navy/70 backdrop-blur-xs flex flex-col items-center justify-center text-white space-y-2 z-20">
            <RefreshCw className="size-7 text-action animate-spin" />
            <span className="text-xs font-medium">Checking your seat…</span>
          </div>
        )}
      </div>

      <div className="text-center text-sm text-ink-muted space-y-1">
        <p>Position the camera over the static QR code sticker on the PC terminal.</p>
        <p className="text-xs">
          Distance to the lab is automatically verified once via GPS on scan. If indoor GPS is unavailable, ask your instructor or custodian to assign your seat manually.
        </p>
      </div>
      </>)}

    </div>
  );
};
