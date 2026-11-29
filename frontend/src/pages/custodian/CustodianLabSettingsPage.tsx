import React, { useEffect, useImperativeHandle, useRef, useState } from 'react';
import { Tip } from '@/components/app/tip';
import { MapContainer, TileLayer, Marker, Circle, Polyline, useMap, useMapEvents } from 'react-leaflet';
import L from 'leaflet';
import { errorMessage } from '@/lib/api';
import { calculateHaversineMeters } from '@/lib/geo';
import type { PlaceSuggestion } from '@/lib/geocode';
import { useLab } from '@/lib/lab';
import { useLabs, useUpdateLab } from '@/lib/queries';
import { Button } from '@/components/ui/button';
import { Spinner } from '@/components/ui/spinner';
import { Input } from '@/components/ui/input';
import { Field, FieldError, FieldLabel } from '@/components/ui/field';
import { Card, CardHeader, CardTitle } from '@/components/ui/card';
import { Slider } from '../../components/ui/slider';
import { Alert, AlertDescription } from '../../components/ui/alert';
import { Tabs, TabsList, TabsTrigger, TabsContent } from '@/components/ui/tabs';
import { PageHeader } from '@/components/app/page-header';
import { useDiscardGuard } from '@/components/app/confirm-dialog';
import { LaboratoriesPanel, type LaboratoriesPanelHandle } from './LaboratoriesPanel';
import { KiosksPanel, type KiosksPanelHandle } from './KiosksPanel';
import { RelocateSearchCard } from './RelocateSearchCard';
import { PageSkeleton } from '@/components/app/skeletons';
import { toast } from 'sonner';
import type { Laboratory } from '../../types/api';
import {
  MapPin,
  Compass,
  Sliders,
  Shield,
  Building2,
  Plus,
  Radio,
  Upload,
} from 'lucide-react';

// Custom Self-Contained Leaflet Marker Icon to avoid asset bundle path bugs
const labMarkerIcon = L.divIcon({
  className: 'custom-lab-marker',
  html: `<div style="background-color: #0F2A4A; width: 32px; height: 32px; border-radius: 50%; border: 3px solid #FFFFFF; box-shadow: 0 4px 10px rgba(11,25,44,0.35); display: flex; align-items: center; justify-content: center; color: #2563EB;">
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
      <path d="M20 10c0 6-8 12-8 12s-8-6-8-12a8 8 0 0 1 16 0Z"/>
      <circle cx="12" cy="10" r="3"/>
    </svg>
  </div>`,
  iconSize: [32, 32],
  iconAnchor: [16, 32],
});

// Faded ghost marker showing the laboratory's previous saved position during relocation
const previousLabMarkerIcon = L.divIcon({
  className: 'custom-lab-marker-previous',
  html: `<div style="background-color: rgba(100,116,139,0.22); width: 26px; height: 26px; border-radius: 50%; border: 2px dashed #64748B; display: flex; align-items: center; justify-content: center; color: #475569;">
    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
      <path d="M20 10c0 6-8 12-8 12s-8-6-8-12a8 8 0 0 1 16 0Z"/>
      <circle cx="12" cy="10" r="3"/>
    </svg>
  </div>`,
  iconSize: [26, 26],
  iconAnchor: [13, 26],
});

// Helper component to pan map when coordinates change
function MapViewUpdater({ center, minZoom }: { center: [number, number]; minZoom?: number }) {
  const map = useMap();
  const [lat, lng] = center;
  React.useEffect(() => {
    const nextZoom = minZoom ? Math.max(map.getZoom(), minZoom) : map.getZoom();
    map.setView([lat, lng], nextZoom);
  }, [lat, lng, minZoom, map]);
  return null;
}

// Enables double-left-click pinning and scroll-wheel zooming while in Relocate mode
function MapRelocateController({
  relocating,
  onPin,
}: {
  relocating: boolean;
  onPin: (lat: number, lng: number) => void;
}) {
  const map = useMap();

  useEffect(() => {
    if (relocating) {
      map.doubleClickZoom.disable();
      map.scrollWheelZoom.enable();
    } else {
      map.doubleClickZoom.enable();
      map.scrollWheelZoom.disable();
    }
    return () => {
      map.doubleClickZoom.enable();
      map.scrollWheelZoom.disable();
    };
  }, [map, relocating]);

  useMapEvents({
    dblclick(e) {
      if (relocating) {
        onPin(e.latlng.lat, e.latlng.lng);
      }
    },
  });

  return null;
}

interface LabEditorHandle {
  /** Saves the edited coordinates and radius (the page header's button calls this). */
  save: () => void;
}

interface LabEditorProps {
  lab: Laboratory;
  onSave: (labId: string, lat: number, lng: number, radiusM: number) => void;
  /** Tells the page header whether the coordinates are valid enough to save. */
  onValidChange: (valid: boolean) => void;
  ref?: React.Ref<LabEditorHandle>;
}

const LabEditor: React.FC<LabEditorProps> = ({ lab, onSave, onValidChange, ref }) => {
  const [lat, setLat] = useState<number>(lab.location_lat);
  const [lng, setLng] = useState<number>(lab.location_lng);
  const [latText, setLatText] = useState(String(lab.location_lat));
  const [lngText, setLngText] = useState(String(lab.location_lng));
  const latValid = latText.trim() !== '' && Number.isFinite(Number(latText)) && Math.abs(Number(latText)) <= 90;
  const lngValid = lngText.trim() !== '' && Number.isFinite(Number(lngText)) && Math.abs(Number(lngText)) <= 180;
  const [radiusM, setRadiusM] = useState<number>(lab.geofence_radius_m);
  const [isCalibratingGps, setIsCalibratingGps] = useState(false);
  const [relocating, setRelocating] = useState(false);
  const [panMinZoom, setPanMinZoom] = useState<number | undefined>(undefined);

  const hasMoved =
    Math.abs(lat - lab.location_lat) > 1e-6 || Math.abs(lng - lab.location_lng) > 1e-6;
  const movedDistanceM = hasMoved
    ? calculateHaversineMeters(lab.location_lat, lab.location_lng, lat, lng)
    : 0;

  const applyCoordinates = (nextLat: number, nextLng: number, minZoom?: number) => {
    const la = Number(nextLat.toFixed(6));
    const ln = Number(nextLng.toFixed(6));
    setPanMinZoom(minZoom);
    setLat(la);
    setLng(ln);
    setLatText(String(la));
    setLngText(String(ln));
  };

  const handleSelectPlace = (place: PlaceSuggestion) => {
    applyCoordinates(place.lat, place.lng, 17);
  };

  const handleMapDoubleClick = (nextLat: number, nextLng: number) => {
    applyCoordinates(nextLat, nextLng, undefined);
  };

  const resetRelocate = () => {
    setPanMinZoom(undefined);
    setLat(lab.location_lat);
    setLng(lab.location_lng);
    setLatText(String(lab.location_lat));
    setLngText(String(lab.location_lng));
    setRelocating(false);
  };

  const discardGuard = useDiscardGuard(hasMoved, resetRelocate);

  // Snap to current browser GPS coordinates
  const handleSnapBrowserGps = () => {
    if (!('geolocation' in navigator)) { toast.error('This browser cannot provide a location.'); return; }
    setIsCalibratingGps(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        applyCoordinates(pos.coords.latitude, pos.coords.longitude, undefined);
        setIsCalibratingGps(false);
      },
      (err) => {
        setIsCalibratingGps(false);
        toast.error(err.code === err.PERMISSION_DENIED ? 'Location permission denied. Allow location access in the browser and try again.' : 'Could not read your location. Try again.');
      },
      { enableHighAccuracy: true, timeout: 8000 },
    );
  };

  useImperativeHandle(ref, () => ({ save: () => onSave(lab.id, lat, lng, radiusM) }));
  useEffect(() => onValidChange(latValid && lngValid), [latValid, lngValid, onValidChange]);

  return (
    <div className="space-y-5">
      {discardGuard.dialog}
      <div>
        <h2 className="font-display font-semibold text-base text-ink">
          Geofence Calibration · {lab.room_name}
        </h2>
        <p className="text-[13px] text-ink-muted mt-0.5">
          Calibrate laboratory physical anchor coordinates and set the geofence radius (30–150 m).
        </p>
      </div>

      {/* Grid: Left Column Map (7 cols) + Right Column Controls (5 cols) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Leaflet Map Preview */}
        <div className="lg:col-span-7 space-y-3">
          <div className="flex items-center justify-between text-xs text-ink-muted">
            <span className="font-semibold text-ink flex items-center gap-1.5">
              <MapPin className="w-4 h-4 text-action" />
              Interactive OpenStreetMap & Geofence Perimeter
            </span>
            <span className="text-xs bg-surface-low px-2 py-0.5 rounded border border-hairline">
              Radius: {radiusM.toFixed(1)}m
            </span>
          </div>

          <div
            className={`h-[380px] w-full rounded-2xl overflow-hidden border shadow-sm relative z-10 ${
              relocating
                ? 'border-action/50 ring-2 ring-action/20 [&_.leaflet-container]:cursor-crosshair'
                : 'border-hairline'
            }`}
          >
            {relocating && (
              <div className="pointer-events-none absolute top-3 left-1/2 -translate-x-1/2 z-[400] px-3 py-1 rounded-full bg-navy/90 text-white text-[11px] font-medium shadow-md whitespace-nowrap">
                Relocate mode · Double-left-click to place pin
              </div>
            )}
            <MapContainer
              center={[lat, lng]}
              zoom={18}
              scrollWheelZoom={false}
              className="h-full w-full"
            >
              <TileLayer
                attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
                url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
              />
              <MapViewUpdater center={[lat, lng]} minZoom={panMinZoom} />
              <MapRelocateController relocating={relocating} onPin={handleMapDoubleClick} />

              {/* Previous saved anchor & dashed connector when relocating */}
              {relocating && hasMoved && (
                <>
                  <Marker position={[lab.location_lat, lab.location_lng]} icon={previousLabMarkerIcon} />
                  <Polyline
                    positions={[
                      [lab.location_lat, lab.location_lng],
                      [lat, lng],
                    ]}
                    pathOptions={{
                      color: '#64748B',
                      weight: 2,
                      dashArray: '5, 6',
                      opacity: 0.75,
                    }}
                  />
                </>
              )}

              {/* Laboratory Anchor Pin */}
              <Marker position={[lat, lng]} icon={labMarkerIcon} />

              {/* Dynamic Geofence Radius Circle */}
              <Circle
                center={[lat, lng]}
                radius={radiusM}
                pathOptions={{
                  color: '#2563EB',
                  fillColor: '#3B82F6',
                  fillOpacity: 0.18,
                  weight: 2,
                  dashArray: '4, 6',
                }}
              />
            </MapContainer>
          </div>

          <p className="text-xs text-ink-muted italic">
            Seat claims and remote time-outs are checked against this circle around the lab.
          </p>
        </div>

        {/* Right Column: Relocate Search + Coordinate & Radius Slider Controls */}
        <div className="lg:col-span-5 space-y-4">
          <RelocateSearchCard
            relocating={relocating}
            hasMoved={hasMoved}
            movedDistanceM={movedDistanceM}
            bias={[lab.location_lat, lab.location_lng]}
            onStartRelocate={() => setRelocating(true)}
            onRequestCancel={discardGuard.requestClose}
            onSelectPlace={handleSelectPlace}
          />

          <Card>
            <CardHeader className="px-4 py-3 border-b border-hairline bg-surface-low/50">
              <CardTitle className="flex items-center gap-2 font-display font-semibold text-sm text-ink">
                <Sliders className="w-4 h-4 text-action" />
                Perimeter Calibration
              </CardTitle>
            </CardHeader>
            <div className="p-4 space-y-4">
              <Button
                variant="subtle"
                size="sm"
                onClick={handleSnapBrowserGps}
                disabled={isCalibratingGps}
                className="w-full text-xs gap-1.5"
              >
                {isCalibratingGps ? <Spinner className="size-3.5" /> : <Compass className="w-3.5 h-3.5 text-action" />}
                Use Current Browser GPS Position
              </Button>

              <div className="grid grid-cols-2 gap-3">
<Field className="gap-1">
                <FieldLabel htmlFor="lab-lat" className="text-xs font-medium text-ink-secondary">
                  Latitude
                </FieldLabel>
                <Input
                  id="lab-lat"
                  className="w-full h-8 px-2.5 text-xs bg-surface border-outline rounded-lg text-ink placeholder:text-ink-muted hover:border-ink-muted focus-visible:border-navy focus-visible:ring-2 focus-visible:ring-action/25"
                  type="number"
                  step="0.000001"
                  value={latText}
                  aria-invalid={!latValid}
                  onChange={(e) => { setLatText(e.target.value); const n = Number(e.target.value); if (e.target.value.trim() !== '' && Number.isFinite(n)) setLat(n); }}
                />
                {!latValid && <FieldError>Enter a latitude between -90 and 90.</FieldError>}
              </Field>

<Field className="gap-1">
                <FieldLabel htmlFor="lab-lng" className="text-xs font-medium text-ink-secondary">
                  Longitude
                </FieldLabel>
                <Input
                  id="lab-lng"
                  className="w-full h-8 px-2.5 text-xs bg-surface border-outline rounded-lg text-ink placeholder:text-ink-muted hover:border-ink-muted focus-visible:border-navy focus-visible:ring-2 focus-visible:ring-action/25"
                  type="number"
                  step="0.000001"
                  value={lngText}
                  aria-invalid={!lngValid}
                  onChange={(e) => { setLngText(e.target.value); const n = Number(e.target.value); if (e.target.value.trim() !== '' && Number.isFinite(n)) setLng(n); }}
                />
                {!lngValid && <FieldError>Enter a longitude between -180 and 180.</FieldError>}
              </Field>
              </div>

              {/* Geofence Radius Slider (30.00m - 150.00m) */}
              <div className="space-y-3 pt-2 border-t border-hairline">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-medium text-ink-secondary">Geofence Radius</span>
                  <span className="font-mono font-bold text-action text-sm">
                    {radiusM.toFixed(1)} meters
                  </span>
                </div>

                <Slider
                  min={30}
                  max={150}
                  step={5}
                  value={[radiusM]}
                  onValueChange={(val) => {
                    const nextVal = Array.isArray(val) ? val[0] : val;
                    if (typeof nextVal === 'number') {
                      setRadiusM(nextVal);
                    }
                  }}
                  className="w-full py-1"
                />

                <div className="flex justify-between text-xs text-ink-muted">
                  <span>30m (Tight)</span>
                  <span>50m (Default)</span>
                  <span>150m (Campus Drift)</span>
                </div>
              </div>

              <div className="p-3 bg-surface-low rounded-lg border border-hairline text-xs text-ink-muted leading-relaxed">
                Configuring between <strong>30.00 m</strong> and <strong>150.00 m</strong> accounts for indoor GPS multipath drift and structural walls while preventing remote claims from outside the campus area.
              </div>
            </div>
          </Card>
        </div>
      </div>

    </div>
  );
};

export const CustodianLabSettingsPage: React.FC = () => {
  const { currentLab, setSelectedLabId } = useLab();
  const labs = useLabs();
  const updateLab = useUpdateLab();
  const [tab, setTab] = useState<'labs' | 'kiosks' | 'geofence'>('labs');
  const labsPanel = useRef<LaboratoriesPanelHandle>(null);
  const kiosksPanel = useRef<KiosksPanelHandle>(null);
  const labEditor = useRef<LabEditorHandle>(null);
  const [geofenceValid, setGeofenceValid] = useState(true);
  const lab = labs.data?.find((l) => l.id === currentLab?.id) ?? labs.data?.[0];

  const handleSave = (id: string, lat: number, lng: number, radiusM: number) =>
    updateLab.mutate(
      { id, location_lat: lat, location_lng: lng, geofence_radius_m: radiusM },
      {
        onSuccess: () => toast.success('Laboratory geofence and coordinates updated successfully!'),
        onError: (err) => toast.error(errorMessage(err)),
      },
    );

  const handleCalibrateGeofence = (target: Laboratory) => {
    setSelectedLabId(target.id);
    setTab('geofence');
  };

  if (labs.isPending) return <PageSkeleton />;
  if (labs.isError)
    return (
      <Alert variant="destructive" className="py-2 px-3">
        <AlertDescription className="text-xs">{errorMessage(labs.error)}</AlertDescription>
      </Alert>
    );

  return (
    <div className="space-y-6 max-w-7xl mx-auto font-sans">
      <PageHeader
        title="Laboratories & Geofence"
        description="Add laboratories, assign door kiosks, and calibrate each room's GPS geofence perimeter."
        actions={
          (tab === 'labs' && (
            <>
              <Button variant="subtle" onClick={() => labsPanel.current?.openImport()} className="text-xs gap-2">
                <Upload className="w-3.5 h-3.5" />
                Import CSV
              </Button>
              <Button variant="primary" onClick={() => labsPanel.current?.openAdd()} className="text-xs gap-2">
                <Plus className="w-3.5 h-3.5" />
                Add laboratory
              </Button>
            </>
          )) ||
          (tab === 'kiosks' && (
            <Button variant="primary" onClick={() => kiosksPanel.current?.openAdd()} className="text-xs gap-2">
              <Plus className="w-3.5 h-3.5" />
              Register Kiosk
            </Button>
          )) ||
          (tab === 'geofence' && lab && (
            <Tip label={!geofenceValid ? 'Enter a valid latitude and longitude' : undefined} wrap>
              <Button
                variant="primary"
                onClick={() => labEditor.current?.save()}
                disabled={updateLab.isPending || !geofenceValid}
                className="text-xs gap-2 shadow-xs cursor-pointer"
              >
                {updateLab.isPending ? <Spinner className="size-3.5" /> : <Shield className="w-3.5 h-3.5" />}
                Save Geofence Settings
              </Button>
            </Tip>
          ))
        }
      />

      <Tabs value={tab} onValueChange={(v) => setTab(v as 'labs' | 'kiosks' | 'geofence')}>
        <TabsList className="bg-surface-low border border-hairline p-1">
          <TabsTrigger value="labs" className="gap-1.5 text-xs">
            <Building2 className="size-3.5" />
            Laboratories
          </TabsTrigger>
          <TabsTrigger value="kiosks" className="gap-1.5 text-xs">
            <Radio className="size-3.5" />
            Kiosks
          </TabsTrigger>
          <TabsTrigger value="geofence" disabled={!lab} className="gap-1.5 text-xs">
            <MapPin className="size-3.5" />
            Geofence Calibration
          </TabsTrigger>
        </TabsList>

        <TabsContent value="labs" className="mt-4">
          <LaboratoriesPanel ref={labsPanel} labs={labs.data} onCalibrateGeofence={handleCalibrateGeofence} />
        </TabsContent>

        <TabsContent value="kiosks" className="mt-4">
          <KiosksPanel ref={kiosksPanel} />
        </TabsContent>

        <TabsContent value="geofence" className="mt-4">
          {lab && (
            <LabEditor
              key={`${lab.id}:${lab.location_lat}:${lab.location_lng}:${lab.geofence_radius_m}`}
              ref={labEditor}
              lab={lab}
              onSave={handleSave}
              onValidChange={setGeofenceValid}
            />
          )}
        </TabsContent>
      </Tabs>
    </div>
  );
};
