import React, { useState, useEffect, useRef, useCallback } from 'react';
import { useNavigate } from 'react-router';
import jsQR from 'jsqr';
import { useSmartLabStore } from '../../store/useSmartLabStore';
import { calculateHaversineMeters } from '../../lib/geo';
import { Button } from '@/components/ui/button';
import { Spinner } from '@/components/ui/spinner';
import { StatusBadge } from '@/components/app/status-badge';
import { isDemo } from '../../lib/utils';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Collapsible, CollapsibleTrigger, CollapsibleContent } from '@/components/ui/collapsible';
import {
  Select,
  SelectTrigger,
  SelectValue,
  SelectContent,
  SelectGroup,
  SelectItem,
} from '@/components/ui/select';
import { toast } from 'sonner';
import {
  Camera,
  MapPin,
  AlertCircle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Cpu,
  Monitor,
  RefreshCw,
} from 'lucide-react';

export const StudentScanPage: React.FC = () => {
  const navigate = useNavigate();
  const {
    state,
    currentLab,
    activeStudentSession,
    claimWorkstation,
  } = useSmartLabStore();

  const videoRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);

  const [hasCameraPermission, setHasCameraPermission] = useState<boolean | null>(null);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [isProcessingClaim, setIsProcessingClaim] = useState(false);
  const [claimError, setClaimError] = useState<string | null>(null);
  const [claimSuccess, setClaimSuccess] = useState<string | null>(null);
  const [retryKey, setRetryKey] = useState(0);
  const [waitingForGps, setWaitingForGps] = useState(false);
  const demo = isDemo();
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
    lat: currentLab.location_lat,
    lng: currentLab.location_lng,
    distanceM: 0,
    inGeofence: false,
    hasFix: false,
  });

  // The camera effect reads these so it does not restart on GPS/claim updates.
  const gpsRef = useRef(currentGps);
  const busyRef = useRef(false);
  const claimRef = useRef<(token: string, lat: number, lng: number) => Promise<void>>(async () => {});
  const lastFailRef = useRef<{ token: string; at: number } | null>(null);
  useEffect(() => {
    gpsRef.current = currentGps;
  }, [currentGps]);
  useEffect(() => {
    busyRef.current = isProcessingClaim || !!claimSuccess;
  }, [isProcessingClaim, claimSuccess]);

  // Dev / Testing Preset Drawer
  const [showDevDrawer, setShowDevDrawer] = useState(false);
  const [selectedMockPcId, setSelectedMockPcId] = useState<string>(
    state.workstations.find((w) => w.status === 'AVAILABLE')?.id || '',
  );
  const [simulatedGpsPreset, setSimulatedGpsPreset] = useState<'inside' | 'outside'>('inside');

  // Watch Real Browser Geolocation
  // Only read location while a claim is possible (RA 10173: no background tracking).
  useEffect(() => {
    if (!canClaim || !('geolocation' in navigator)) return;

    const watchId = navigator.geolocation.watchPosition(
      (pos) => {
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
      () => setCurrentGps((prev) => ({ ...prev, inGeofence: false, hasFix: false })),
      { enableHighAccuracy: true, timeout: 10000 },
    );

    return () => navigator.geolocation.clearWatch(watchId);
  }, [currentLab, canClaim]);

  // Handle Workstation Claim Execution
  const processQrToken = useCallback(
    async (token: string, lat: number, lng: number) => {
      if (isProcessingClaim) return;
      setIsProcessingClaim(true);
      setClaimError(null);

      if (!activeStudentSession) {
        setClaimError('No active check-in session. Tap your RFID card at the door kiosk first.');
        setIsProcessingClaim(false);
        return;
      }

      try {
        await claimWorkstation(activeStudentSession.id, token, lat, lng);
        setClaimSuccess('Workstation claimed successfully!');
        toast.success('Workstation claimed successfully!');
        setTimeout(() => {
          navigate('/student');
        }, 1200);
      } catch (err: unknown) {
        if (err instanceof Error) {
          setClaimError(err.message);
        } else {
          setClaimError('Failed to claim workstation');
        }
        lastFailRef.current = { token, at: Date.now() };
        setIsProcessingClaim(false);
      }
    },
    [activeStudentSession, claimWorkstation, isProcessingClaim, navigate],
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
        setCameraError(null);
        setHasCameraPermission(null);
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
      } catch (err: unknown) {
        setHasCameraPermission(false);
        if (err instanceof Error) {
          setCameraError(err.message);
        } else {
          setCameraError('Camera access denied or unavailable on this device.');
        }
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
                claimRef.current(code.data, gps.lat, gps.lng);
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

  // Handle Mock Scan from Dev Drawer
  const handleMockScanClaim = () => {
    const ws = state.workstations.find((w) => w.id === selectedMockPcId);
    if (!ws) return;

    let testLat = currentLab.location_lat;
    let testLng = currentLab.location_lng;

    if (simulatedGpsPreset === 'inside') {
      testLat += 0.00008; // ~12 meters away
      testLng += 0.00008;
    } else {
      testLat += 0.00085; // ~130 meters away (exceeds 50m geofence!)
      testLng += 0.00085;
    }

    processQrToken(ws.qr_token, testLat, testLng);
  };

  return (
    <div className="p-4 space-y-4 font-sans">
      <div className="flex items-center justify-end">
        {activeStudentSession ? (
          <StatusBadge status={activeStudentSession.status} className="font-sans" />
        ) : (
          <span className="text-xs font-medium text-status-amber-text bg-status-amber-bg px-2 py-0.5 rounded-full">
            Not Checked In
          </span>
        )}
      </div>

      {/* Real-time GPS Pre-check Pill (FR-10 Data Privacy) */}
      {canClaim && (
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
          <span
            className={`shrink-0 whitespace-nowrap px-2.5 py-1 rounded-full text-xs font-semibold ${
              currentGps.inGeofence
                ? 'bg-status-teal-bg text-status-teal-text'
                : 'bg-status-red-bg text-status-red-text'
            }`}
          >
            {!currentGps.hasFix ? 'Location needed' : currentGps.inGeofence ? 'In the lab' : 'Too far from lab'}
          </span>
        </div>
      )}

      {/* Claim Errors & Alerts */}
      {claimError && (
        <Alert variant="destructive" className="py-2.5 px-3">
          <AlertCircle className="size-4 shrink-0 text-status-red-dot" />
          <AlertDescription className="text-xs">{claimError}</AlertDescription>
        </Alert>
      )}

      {claimSuccess && (
        <Alert className="py-2.5 px-3 bg-status-teal-bg border-status-teal-dot/40 text-status-teal-text">
          <CheckCircle2 className="size-4 shrink-0 text-status-teal-dot" />
          <AlertDescription className="text-xs font-semibold">
            {claimSuccess} Redirecting to active session...
          </AlertDescription>
        </Alert>
      )}

      {!canClaim && !claimSuccess && (
        <div className="rounded-2xl border border-hairline bg-surface p-5 text-center space-y-3">
          <p className="text-sm text-ink">
            {!activeStudentSession
              ? 'Tap your card at the door kiosk first.'
              : activeStudentSession.status === 'OCCUPIED'
                ? `You're seated at PC-${String(
                    state.workstations.find((w) => w.id === activeStudentSession.workstation_id)?.pc_number ?? '',
                  ).padStart(2, '0')}.`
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
            <div className="font-semibold text-sm">Camera is off</div>
            <p className="text-xs text-white/80 max-w-xs leading-relaxed">
              {demo && cameraError
                ? cameraError
                : 'Camera access is blocked. Allow camera for this site in your browser settings, then try again.'}
            </p>
            <Button variant="accent" size="sm" onClick={() => setRetryKey((k) => k + 1)} className="mt-2">
              Try again
            </Button>
            {demo && (
              <Button variant="accent" size="sm" onClick={() => setShowDevDrawer(true)}>
                Use Workstation Simulator
              </Button>
            )}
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

      <div className="text-center text-xs text-ink-muted">
        Position the camera over the static QR code sticker on the PC terminal.
      </div>
      </>)}

      {/* Dev / Simulator Drawer (Allows testing without physical QR sticker on desktop) */}
      {demo && <Collapsible
        open={showDevDrawer}
        onOpenChange={setShowDevDrawer}
        className="border border-hairline rounded-xl bg-surface overflow-hidden shadow-xs"
      >
        <CollapsibleTrigger className="w-full px-4 py-2.5 bg-surface-low/60 flex items-center justify-between text-xs font-semibold text-ink-secondary hover:text-ink cursor-pointer">
          <span className="flex items-center gap-1.5">
            <Cpu className="size-3.5 text-action" />
            Desktop Test Drawer (Select PC & Mock GPS)
          </span>
          {showDevDrawer ? <ChevronUp className="size-4" /> : <ChevronDown className="size-4" />}
        </CollapsibleTrigger>

        <CollapsibleContent className="p-4 space-y-3 border-t border-hairline bg-surface">
          <div className="space-y-1">
            <label className="block text-xs font-medium text-ink-secondary">
              Select Workstation to Claim
            </label>
            <Select
              value={selectedMockPcId}
              onValueChange={(val) => {
                if (val) setSelectedMockPcId(val);
              }}
            >
              <SelectTrigger className="w-full h-8 text-xs bg-surface border-outline">
                <SelectValue placeholder="Choose Workstation">
                  {(id: string) => {
                    const ws = state.workstations.find((w) => w.id === id);
                    return ws ? `PC-${ws.pc_number.toString().padStart(2, '0')}` : 'Choose Workstation';
                  }}
                </SelectValue>
              </SelectTrigger>
              <SelectContent>
                <SelectGroup>
                  {state.workstations.map((ws) => (
                    <SelectItem
                      key={ws.id}
                      value={ws.id}
                      disabled={ws.status !== 'AVAILABLE'}
                    >
                      PC-{ws.pc_number.toString().padStart(2, '0')} [{ws.status}]
                      {ws.status !== 'AVAILABLE' ? ' - Occupied/Maint' : ''}
                    </SelectItem>
                  ))}
                </SelectGroup>
              </SelectContent>
            </Select>
          </div>

          <div className="space-y-1">
            <label className="block text-xs font-medium text-ink-secondary">
              Simulated Geolocation Radius
            </label>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setSimulatedGpsPreset('inside')}
                className={`p-2 text-xs rounded-lg border text-left flex flex-col items-start gap-0.5 cursor-pointer transition-colors ${
                  simulatedGpsPreset === 'inside'
                    ? 'bg-status-teal-bg text-status-teal-text border-status-teal-dot'
                    : 'bg-surface text-ink-secondary border-outline hover:bg-surface-low'
                }`}
              >
                <div className="font-semibold">Inside lab</div>
                <div className="text-xs opacity-80">~12 m away</div>
              </button>

              <button
                type="button"
                onClick={() => setSimulatedGpsPreset('outside')}
                className={`p-2 text-xs rounded-lg border text-left flex flex-col items-start gap-0.5 cursor-pointer transition-colors ${
                  simulatedGpsPreset === 'outside'
                    ? 'bg-status-red-bg text-status-red-text border-status-red-dot'
                    : 'bg-surface text-ink-secondary border-outline hover:bg-surface-low'
                }`}
              >
                <div className="font-semibold">Outside geofence</div>
                <div className="text-xs opacity-80">~130 m away, flagged</div>
              </button>
            </div>
          </div>

          <Button
            variant="primary"
            onClick={handleMockScanClaim}
            disabled={!selectedMockPcId || isProcessingClaim}
            className="w-full text-xs mt-1"
          >
            {isProcessingClaim ? <Spinner className="size-3.5" /> : <Monitor className="size-3.5" />}
            Simulate Claim on Selected PC
          </Button>
        </CollapsibleContent>
      </Collapsible>}
    </div>
  );
};
