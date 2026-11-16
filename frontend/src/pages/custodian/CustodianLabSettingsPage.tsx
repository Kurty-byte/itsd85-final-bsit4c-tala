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
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Modal } from '@/components/app/modal';
import { LaboratoriesPanel, type LabFormState } from './LaboratoriesPanel';
import { RosterDrawer } from '@/components/app/roster-drawer';
import { rosterOf } from '../../lib/admin';
import { findActiveSchedule, type ScheduleInput } from '../../lib/schedule';
import { useNow } from '../../lib/useNow';
import {
  Table,
  TableHeader,
  TableBody,
  TableHead,
  TableRow,
  TableCell,
} from '../../components/ui/table';
import { Alert, AlertDescription } from '../../components/ui/alert';
import { toast } from 'sonner';
import type { ClassSchedule, Laboratory } from '../../types/domain';
import {
  MapPin,
  Compass,
  CheckCircle2,
  Calendar,
  Clock,
  User,
  Sliders,
  Shield,
  Plus,
  Pencil,
  Trash2,
  Users,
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
  const [saveNotice, setSaveNotice] = useState<string | null>(null);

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
    const msg = 'Laboratory geofence and coordinates updated successfully!';
    toast.success(msg);
    setSaveNotice(msg);
    setTimeout(() => setSaveNotice(null), 3000);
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
            Calibrate laboratory physical anchor coordinates, set the geofence radius (30–50 m), and manage class schedules.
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

      {labsTable}

      {saveNotice && (
        <Alert className="border-status-teal-dot/40 bg-status-teal-bg text-status-teal-text">
          <CheckCircle2 className="w-4 h-4 text-status-teal-dot shrink-0" />
          <AlertDescription className="text-xs">{saveNotice}</AlertDescription>
        </Alert>
      )}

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
    </div>
  );
};

export const CustodianLabSettingsPage: React.FC = () => {
  const { state, currentLab, updateLabGeofence, addSchedule, updateSchedule, deleteSchedule } =
    useSmartLabStore();
  const [labForm, setLabForm] = useState<LabFormState | null>(null);

  // Schedules for this lab
  const labSchedules = state.schedules.filter((s) => s.lab_id === currentLab.id);
  const dayNames = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  const now = useNow();
  const instructors = state.users.filter((u) => u.role === 'INSTRUCTOR');
  const activeScheduleId = findActiveSchedule(labSchedules, currentLab.id, now)?.id;

  // Add / edit form and delete confirmation
  const emptyForm: ScheduleInput = {
    instructor_id: instructors[0]?.id ?? '',
    subject_code: '',
    day_of_week: new Date().getDay(),
    start_time: '08:00',
    end_time: '12:00',
  };
  const [form, setForm] = useState<{ id: string | null; input: ScheduleInput } | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [rosterTarget, setRosterTarget] = useState<ClassSchedule | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<ClassSchedule | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const openAdd = () => {
    setFormError(null);
    setForm({ id: null, input: emptyForm });
  };
  const openEdit = (sched: ClassSchedule) => {
    setFormError(null);
    setForm({
      id: sched.id,
      input: {
        instructor_id: sched.instructor_id,
        subject_code: sched.subject_code,
        day_of_week: sched.day_of_week,
        start_time: sched.start_time.slice(0, 5),
        end_time: sched.end_time.slice(0, 5),
      },
    });
  };
  const setField = <K extends keyof ScheduleInput>(key: K, value: ScheduleInput[K]) =>
    setForm((f) => (f ? { ...f, input: { ...f.input, [key]: value } } : f));
  const handleSubmitForm = (e: React.FormEvent) => {
    e.preventDefault();
    if (!form) return;
    const result = form.id
      ? updateSchedule(form.id, form.input)
      : addSchedule(currentLab.id, form.input);
    if (!result.ok) {
      setFormError(result.error);
      return;
    }
    toast.success(form.id ? 'Schedule updated' : 'Schedule added');
    setForm(null);
  };
  const handleConfirmDelete = () => {
    if (!deleteTarget) return;
    const result = deleteSchedule(deleteTarget.id);
    if (!result.ok) {
      setDeleteError(result.error);
      return;
    }
    toast.success('Schedule deleted');
    setDeleteTarget(null);
  };

  return (
    <div className="space-y-6 max-w-7xl mx-auto font-sans">
      <LabEditor
        key={currentLab.id}
        lab={currentLab}
        onSave={updateLabGeofence}
        onAddLab={() => setLabForm({ id: null, room_name: '', kiosk_id: '' })}
        labsTable={<LaboratoriesPanel form={labForm} setForm={setLabForm} />}
      />

      {/* Class Schedules for this Laboratory */}
      <div className="space-y-3 pt-4 border-t border-hairline">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Calendar className="w-4 h-4 text-action" />
            <h2 className="font-display font-semibold text-sm text-ink">
              Laboratory Class Schedules ({currentLab.room_name})
            </h2>
          </div>
          <div className="flex items-center gap-3">
            <span className="text-xs text-ink-muted">{labSchedules.length} Scheduled Blocks</span>
            <Button variant="subtle" size="sm" onClick={openAdd} className="text-xs gap-1.5">
              <Plus className="w-3.5 h-3.5" />
              Add Schedule
            </Button>
          </div>
        </div>

        <Card className="border border-hairline shadow-sm overflow-hidden">
          <Table>
            <TableHeader className="bg-surface-low border-b border-hairline text-ink-muted uppercase text-xs tracking-wider select-none">
              <TableRow>
                <TableHead className="py-3 px-4">Subject Code & Course</TableHead>
                <TableHead className="py-3 px-4">Instructor</TableHead>
                <TableHead className="py-3 px-4">Day of Week</TableHead>
                <TableHead className="py-3 px-4">Time Slot</TableHead>
                <TableHead className="py-3 px-4">Status</TableHead>
                <TableHead className="py-3 px-4 text-right">Actions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody className="divide-y divide-hairline">
              {labSchedules.map((sched) => (
                <TableRow key={sched.id} className="hover:bg-surface-low/60 transition-colors">
                  <TableCell className="py-3 px-4 font-semibold text-ink">
                    {sched.subject_code}
                  </TableCell>

                  <TableCell className="py-3 px-4 text-ink-secondary">
                    <span className="flex items-center gap-1.5">
                      <User className="w-3.5 h-3.5 text-ink-muted" />
                      {sched.instructor_name || 'Unassigned'}
                    </span>
                  </TableCell>

                  <TableCell className="py-3 px-4 font-mono text-ink">
                    {dayNames[sched.day_of_week] || 'Weekly'}
                  </TableCell>

                  <TableCell className="py-3 px-4 font-mono text-ink">
                    <span className="flex items-center gap-1.5 text-action font-medium">
                      <Clock className="w-3.5 h-3.5" />
                      {sched.start_time} – {sched.end_time}
                    </span>
                  </TableCell>

                  <TableCell className="py-3 px-4">
                    {sched.id === activeScheduleId ? (
                      <span className="px-2 py-0.5 rounded-full text-xs font-semibold bg-status-teal-bg text-status-teal-text border border-status-teal-dot/30">
                        Active now
                      </span>
                    ) : (
                      <span className="px-2 py-0.5 rounded-full text-xs font-semibold bg-status-slate-bg text-status-slate-text border border-status-slate-dot/20">
                        Scheduled
                      </span>
                    )}
                  </TableCell>

                  <TableCell className="py-3 px-4">
                    <div className="flex justify-end gap-1">
                      <Button variant="subtle" size="sm" className="text-xs gap-1.5" onClick={() => setRosterTarget(sched)}>
                        <Users className="w-3 h-3 text-action" />
                        Roster ({rosterOf(state.enrollments, sched.id).length})
                      </Button>
                      <Button
                        variant="ghost"
                        size="icon-sm"
                        aria-label={`Edit ${sched.subject_code}`}
                        onClick={() => openEdit(sched)}
                      >
                        <Pencil className="size-3.5" />
                      </Button>
                      <Button
                        variant="ghost"
                        size="icon-sm"
                        aria-label={`Delete ${sched.subject_code}`}
                        onClick={() => {
                          setDeleteError(null);
                          setDeleteTarget(sched);
                        }}
                      >
                        <Trash2 className="size-3.5" />
                      </Button>
                    </div>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </Card>
      </div>

      <RosterDrawer schedule={rosterTarget && state.schedules.find((x) => x.id === rosterTarget.id) ? rosterTarget : null} onClose={() => setRosterTarget(null)} />

      <Modal
        isOpen={form !== null}
        onClose={() => setForm(null)}
        title={form?.id ? 'Edit Schedule' : 'Add Schedule'}
        subtitle={`${currentLab.room_name}. Taps only count inside a schedule's day and time.`}
      >
        {form && (
          <form onSubmit={handleSubmitForm} className="space-y-3.5">
            <Field className="gap-1">
              <FieldLabel htmlFor="sched-subject" className="text-xs font-medium text-ink-secondary">
                Subject code
              </FieldLabel>
              <Input
                id="sched-subject"
                autoFocus
                maxLength={50}
                value={form.input.subject_code}
                onChange={(e) => setField('subject_code', e.target.value)}
                placeholder="e.g. CISC 101 Laboratory"
                className="w-full h-8 px-2.5 text-xs bg-surface border-outline rounded-lg text-ink"
              />
            </Field>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <Field className="gap-1">
                <FieldLabel className="text-xs font-medium text-ink-secondary">Day</FieldLabel>
                <Select
                  value={String(form.input.day_of_week)}
                  items={dayNames.map((d, i) => ({ value: String(i), label: d }))}
                  onValueChange={(val) => val !== null && setField('day_of_week', Number(val))}
                >
                  <SelectTrigger className="w-full text-xs h-8 bg-surface border-outline text-ink">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectGroup>
                      {dayNames.map((d, i) => (
                        <SelectItem key={d} value={String(i)}>
                          {d}
                        </SelectItem>
                      ))}
                    </SelectGroup>
                  </SelectContent>
                </Select>
              </Field>

              <Field className="gap-1">
                <FieldLabel className="text-xs font-medium text-ink-secondary">Instructor</FieldLabel>
                <Select
                  value={form.input.instructor_id}
                  items={instructors.map((u) => ({ value: u.id, label: u.full_name }))}
                  onValueChange={(val) => val && setField('instructor_id', val)}
                >
                  <SelectTrigger className="w-full text-xs h-8 bg-surface border-outline text-ink">
                    <SelectValue placeholder="Choose instructor" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectGroup>
                      {instructors.map((u) => (
                        <SelectItem key={u.id} value={u.id}>
                          {u.full_name}
                        </SelectItem>
                      ))}
                    </SelectGroup>
                  </SelectContent>
                </Select>
              </Field>

              <Field className="gap-1">
                <FieldLabel htmlFor="sched-start" className="text-xs font-medium text-ink-secondary">
                  Start time
                </FieldLabel>
                <Input
                  id="sched-start"
                  type="time"
                  value={form.input.start_time}
                  onChange={(e) => setField('start_time', e.target.value)}
                  className="w-full h-8 px-2.5 text-xs bg-surface border-outline rounded-lg text-ink"
                />
              </Field>

              <Field className="gap-1">
                <FieldLabel htmlFor="sched-end" className="text-xs font-medium text-ink-secondary">
                  End time
                </FieldLabel>
                <Input
                  id="sched-end"
                  type="time"
                  value={form.input.end_time}
                  onChange={(e) => setField('end_time', e.target.value)}
                  className="w-full h-8 px-2.5 text-xs bg-surface border-outline rounded-lg text-ink"
                />
              </Field>
            </div>

            {formError && (
              <Alert variant="destructive" className="py-2 px-3">
                <AlertDescription className="text-xs">{formError}</AlertDescription>
              </Alert>
            )}

            <div className="flex justify-end gap-2 pt-1">
              <Button type="button" variant="subtle" size="sm" onClick={() => setForm(null)}>
                Cancel
              </Button>
              <Button type="submit" variant="primary" size="sm">
                {form.id ? 'Save changes' : 'Add schedule'}
              </Button>
            </div>
          </form>
        )}
      </Modal>

      <Modal
        isOpen={deleteTarget !== null}
        onClose={() => setDeleteTarget(null)}
        title={`Delete ${deleteTarget?.subject_code ?? 'schedule'}?`}
        subtitle="Taps in this slot will no longer be accepted. It cannot be undone."
        maxWidth="sm:max-w-sm"
      >
        <div className="space-y-4">
          {deleteError && (
            <Alert variant="destructive" className="py-2 px-3">
              <AlertDescription className="text-xs">{deleteError}</AlertDescription>
            </Alert>
          )}
          <div className="flex justify-end gap-2">
            <Button type="button" variant="subtle" size="sm" onClick={() => setDeleteTarget(null)}>
              Cancel
            </Button>
            <Button type="button" variant="danger" size="sm" onClick={handleConfirmDelete}>
              Delete schedule
            </Button>
          </div>
        </div>
      </Modal>
    </div>
  );
};
