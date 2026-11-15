import React, { useState, useEffect, useRef, useCallback } from 'react';
import { useNavigate } from 'react-router';
import jsQR from 'jsqr';
import { useSmartLabStore } from '../../store/useSmartLabStore';
import { calculateHaversineMeters } from '../../lib/geo';
import { Button, StatusBadge } from '../../components/ui/ui';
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
  ArrowLeft,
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

  // GPS Pre-check state
  const [currentGps, setCurrentGps] = useState<{
    lat: number;
    lng: number;
    accuracy?: number;
    distanceM: number;
    inGeofence: boolean;
  }>({
    lat: currentLab.location_lat,
    lng: currentLab.location_lng,
    distanceM: 0,
    inGeofence: true,
  });

  // Dev / Testing Preset Drawer
  const [showDevDrawer, setShowDevDrawer] = useState(false);
  const [selectedMockPcId, setSelectedMockPcId] = useState<string>(
    state.workstations.find((w) => w.status === 'AVAILABLE')?.id || '',
  );
  const [simulatedGpsPreset, setSimulatedGpsPreset] = useState<'inside' | 'outside'>('inside');

  // Watch Real Browser Geolocation
  useEffect(() => {
    if (!('geolocation' in navigator)) return;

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
        });
      },
      () => {
        // Geolocation denied or unavailable; fallback to lab coordinates
        const defaultDist = 8.4;
        setCurrentGps({
          lat: currentLab.location_lat + 0.00007,
          lng: currentLab.location_lng + 0.00007,
          accuracy: 10,
          distanceM: defaultDist,
          inGeofence: defaultDist <= currentLab.geofence_radius_m,
        });
      },
      { enableHighAccuracy: true, timeout: 10000 },
    );

    return () => navigator.geolocation.clearWatch(watchId);
  }, [currentLab]);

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
        setIsProcessingClaim(false);
      }
    },
    [activeStudentSession, claimWorkstation, isProcessingClaim, navigate],
  );

  // Initialize getUserMedia Live Camera (strictly NO file upload input)
  useEffect(() => {
    let stream: MediaStream | null = null;
    let animFrameId: number;

    const startCamera = async () => {
      try {
        setCameraError(null);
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
        !isProcessingClaim &&
        !claimSuccess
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
            // Found QR Code in video frame!
            processQrToken(code.data, currentGps.lat, currentGps.lng);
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
  }, [claimSuccess, currentGps.lat, currentGps.lng, isProcessingClaim, processQrToken]);

  // Handle Mock Scan from Dev Drawer
  const handleMockScanClaim = () => {
    const ws = state.workstations.find((w) => w.id === selectedMockPcId);
    if (!ws) return;

    let testLat = currentLab.location_lat;
    let testLng = currentLab.location_lng;

    if (simulatedGpsPreset === 'inside') {
      testLat += 0.00008; // ~9 meters away
      testLng += 0.00008;
    } else {
      testLat += 0.00085; // ~95 meters away (exceeds 50m geofence!)
      testLng += 0.00085;
    }

    processQrToken(ws.qr_token, testLat, testLng);
  };

  return (
    <div className="p-4 space-y-4 font-sans">
      {/* Top Navigation Back Action */}
      <div className="flex items-center justify-between">
        <button
          type="button"
          onClick={() => navigate('/student')}
          className="inline-flex items-center gap-1.5 text-xs font-medium text-ink-muted hover:text-ink cursor-pointer"
        >
          <ArrowLeft className="size-4" />
          Back to Session
        </button>

        {activeStudentSession ? (
          <StatusBadge status="PENDING_SEAT" />
        ) : (
          <span className="text-[11px] font-mono text-status-amber-text bg-status-amber-bg px-2 py-0.5 rounded-full">
            Not Checked In
          </span>
        )}
      </div>

      {/* Real-time GPS Pre-check Pill (FR-10 Data Privacy) */}
      <div className="p-2.5 rounded-xl bg-surface border border-hairline flex items-center justify-between text-xs font-mono shadow-xs">
        <div className="flex items-center gap-2">
          <MapPin
            className={`size-4 ${
              currentGps.inGeofence ? 'text-status-teal-dot' : 'text-status-red-dot'
            }`}
          />
          <div>
            <span className="font-semibold text-ink">Distance to Lab: </span>
            <span
              className={
                currentGps.inGeofence ? 'text-status-teal-text' : 'text-status-red-text font-bold'
              }
            >
              {currentGps.distanceM.toFixed(1)} m
            </span>
            <span className="text-ink-muted text-[10px]"> / max {currentLab.geofence_radius_m}m</span>
          </div>
        </div>

        <span
          className={`px-2 py-0.5 rounded text-[10px] font-semibold ${
            currentGps.inGeofence
              ? 'bg-status-teal-bg text-status-teal-text'
              : 'bg-status-red-bg text-status-red-text'
          }`}
        >
          {currentGps.inGeofence ? 'IN GEOFENCE' : 'OUTSIDE RADIUS'}
        </span>
      </div>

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

      {/* Camera Viewfinder Card */}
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

        {/* Camera Permission / Fallback State */}
        {hasCameraPermission === false && (
          <div className="absolute inset-0 bg-[#0F2A4A]/90 p-6 flex flex-col items-center justify-center text-center text-white space-y-3 z-10">
            <Camera className="size-10 text-action" />
            <div className="font-semibold text-sm">Camera Stream Inactive</div>
            <p className="text-xs text-white/80 max-w-xs leading-relaxed">
              {cameraError ||
                'Webcam access blocked or not supported. You can still claim any workstation using the simulator selector below.'}
            </p>
            <Button
              variant="accent"
              size="sm"
              onClick={() => setShowDevDrawer(true)}
              className="mt-2"
            >
              Use Workstation Simulator
            </Button>
          </div>
        )}

        {/* Live Processing Spinner */}
        {isProcessingClaim && (
          <div className="absolute inset-0 bg-navy/70 backdrop-blur-xs flex flex-col items-center justify-center text-white space-y-2 z-20">
            <RefreshCw className="size-7 text-action animate-spin" />
            <span className="text-xs font-mono font-medium">Verifying GPS & Token...</span>
          </div>
        )}
      </div>

      <div className="text-center text-xs text-ink-muted">
        Position the camera over the static QR code sticker on the PC terminal.
      </div>

      {/* Dev / Simulator Drawer (Allows testing without physical QR sticker on desktop) */}
      <Collapsible
        open={showDevDrawer}
        onOpenChange={setShowDevDrawer}
        className="border border-hairline rounded-xl bg-surface overflow-hidden shadow-xs"
      >
        <CollapsibleTrigger className="w-full px-4 py-2.5 bg-surface-low/60 flex items-center justify-between text-xs font-semibold text-ink-secondary hover:text-ink cursor-pointer">
          <span className="flex items-center gap-1.5 font-mono">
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
                <SelectValue placeholder="Choose Workstation" />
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
                className={`p-2 text-xs font-mono rounded-lg border text-left flex flex-col items-start gap-0.5 cursor-pointer transition-colors ${
                  simulatedGpsPreset === 'inside'
                    ? 'bg-status-teal-bg text-status-teal-text border-status-teal-dot'
                    : 'bg-surface text-ink-secondary border-outline hover:bg-surface-low'
                }`}
              >
                <div className="font-semibold">Inside Lab</div>
                <div className="text-[10px] opacity-80">~8.5m (&lt; 50m geofence)</div>
              </button>

              <button
                type="button"
                onClick={() => setSimulatedGpsPreset('outside')}
                className={`p-2 text-xs font-mono rounded-lg border text-left flex flex-col items-start gap-0.5 cursor-pointer transition-colors ${
                  simulatedGpsPreset === 'outside'
                    ? 'bg-status-red-bg text-status-red-text border-status-red-dot'
                    : 'bg-surface text-ink-secondary border-outline hover:bg-surface-low'
                }`}
              >
                <div className="font-semibold">Outside Geofence</div>
                <div className="text-[10px] opacity-80">~95m (Flags Anomaly)</div>
              </button>
            </div>
          </div>

          <Button
            variant="primary"
            size="md"
            onClick={handleMockScanClaim}
            isLoading={isProcessingClaim}
            disabled={!selectedMockPcId}
            className="w-full text-xs font-mono mt-1"
          >
            <Monitor className="size-3.5" />
            Simulate Claim on Selected PC
          </Button>
        </CollapsibleContent>
      </Collapsible>
    </div>
  );
};
