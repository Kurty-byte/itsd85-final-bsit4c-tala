import React, { useState } from 'react';
import { MapContainer, TileLayer, Marker, Circle, useMap } from 'react-leaflet';
import L from 'leaflet';
import { useSmartLabStore } from '../../store/useSmartLabStore';
import { Button } from '@/components/ui/button';
import { Spinner } from '@/components/ui/spinner';
import { Input } from '@/components/ui/input';
import { Field, FieldLabel } from '@/components/ui/field';
import { Card, CardHeader, CardTitle } from '@/components/ui/card';
import { Slider } from '../../components/ui/slider';
import { LaboratoriesPanel, type LabFormState } from './LaboratoriesPanel';
import { toast } from 'sonner';
import type { Laboratory } from '../../types/domain';
import {
  MapPin,
  Compass,
  Sliders,
  Shield,
  Plus,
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

// Helper component to pan map when coordinates change
function MapViewUpdater({ center }: { center: [number, number] }) {
  const map = useMap();
  React.useEffect(() => {
    map.setView(center, map.getZoom());
  }, [center, map]);
  return null;
}

interface LabEditorProps {
  onAddLab: () => void;
  labsTable: React.ReactNode;
  lab: Laboratory;
  onSave: (labId: string, lat: number, lng: number, radiusM: number) => void;
}

const LabEditor: React.FC<LabEditorProps & { lab: Laboratory; onSave: (labId: string, lat: number, lng: number, radiusM: number) => void }> = ({ lab, onSave, onAddLab, labsTable }) => {
  const [lat, setLat] = useState<number>(lab.location_lat);
  const [lng, setLng] = useState<number>(lab.location_lng);
  const [radiusM, setRadiusM] = useState<number>(lab.geofence_radius_m);
  const [isCalibratingGps, setIsCalibratingGps] = useState(false);

  // Snap to current browser GPS coordinates
  const handleSnapBrowserGps = () => {
    if (!('geolocation' in navigator)) return;
    setIsCalibratingGps(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setLat(Number(pos.coords.latitude.toFixed(6)));
        setLng(Number(pos.coords.longitude.toFixed(6)));
        setIsCalibratingGps(false);
      },
      () => {
        setIsCalibratingGps(false);
      },
      { enableHighAccuracy: true, timeout: 8000 },
    );
  };

  const handleSaveGeofence = () => {
    onSave(lab.id, lat, lng, radiusM);
    toast.success('Laboratory geofence and coordinates updated successfully!');
  };

  return (
    <div className="space-y-6">
      {/* Header Bar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-2 border-b border-hairline">
        <div>
          <h1 className="font-display font-bold text-xl text-ink">
            Laboratory Rooms & Geofence Configuration
          </h1>
          <p className="text-xs text-ink-muted mt-0.5">
            Calibrate laboratory physical anchor coordinates, and set the geofence radius (30–50 m).
          </p>
        </div>

        <div className="flex items-center gap-2 self-start sm:self-auto">
          <Button variant="subtle" onClick={onAddLab} className="text-xs gap-2 shadow-xs cursor-pointer">
            <Plus className="w-3.5 h-3.5" />
            Add Laboratory
          </Button>
          <Button
            variant="primary"
            onClick={handleSaveGeofence}
            className="text-xs gap-2 shadow-xs cursor-pointer"
          >
            <Shield className="w-3.5 h-3.5" />
            Save Geofence Settings
          </Button>
        </div>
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

          <div className="h-[380px] w-full rounded-2xl overflow-hidden border border-hairline shadow-sm relative z-10">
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
              <MapViewUpdater center={[lat, lng]} />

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

        {/* Right Column: Coordinate & Radius Slider Controls */}
        <div className="lg:col-span-5 space-y-4">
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
                  value={lat}
                  onChange={(e) => setLat(parseFloat(e.target.value) || 0)}
                />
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
                  value={lng}
                  onChange={(e) => setLng(parseFloat(e.target.value) || 0)}
                />
              </Field>
              </div>

              {/* Geofence Radius Slider (30.00m - 50.00m) */}
              <div className="space-y-3 pt-2 border-t border-hairline">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-medium text-ink-secondary">Geofence Radius</span>
                  <span className="font-mono font-bold text-action text-sm">
                    {radiusM.toFixed(1)} meters
                  </span>
                </div>

                <Slider
                  min={30}
                  max={50}
                  step={0.5}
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
                  <span>30.0m (Tight Room)</span>
                  <span>40.0m</span>
                  <span>50.0m (Default)</span>
                </div>
              </div>

              <div className="p-3 bg-surface-low rounded-lg border border-hairline text-xs text-ink-muted leading-relaxed">
                Configuring between <strong>30.00 m</strong> and <strong>50.00 m</strong> accounts for indoor GPS multipath drift and structural walls while preventing remote claims from outside the campus building.
              </div>
            </div>
          </Card>
        </div>
      </div>

      {labsTable}
    </div>
  );
};

export const CustodianLabSettingsPage: React.FC = () => {
  const { currentLab, updateLabGeofence } = useSmartLabStore();
  const [labForm, setLabForm] = useState<LabFormState | null>(null);

  return (
    <div className="space-y-6 max-w-7xl mx-auto font-sans">
      <LabEditor
        key={currentLab.id}
        lab={currentLab}
        onSave={updateLabGeofence}
        onAddLab={() => setLabForm({ id: null, room_name: '', kiosk_id: '' })}
        labsTable={<LaboratoriesPanel form={labForm} setForm={setLabForm} />}
      />
    </div>
  );
};
