import React, { useState } from 'react';
import { useSmartLabStore } from '../../store/useSmartLabStore';
import { Button } from '@/components/ui/button';
import { Card, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { Badge } from '@/components/ui/badge';
import { ScrollArea } from '@/components/ui/scroll-area';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { toast } from 'sonner';
import { findActiveSchedule } from '../../lib/schedule';
import { isActive } from '../../lib/admin';
import { useNow } from '../../lib/useNow';
import {
  Wifi,
  WifiOff,
  Zap,
  Clock,
  RotateCcw,
  Volume2,
  ExternalLink,
  Layers,
  CheckCircle,
} from 'lucide-react';

export const SimulatorPage: React.FC = () => {
  const {
    state,
    currentLab,
    setSelectedLabId,
    simulateKioskTap,
    runTickerStep,
    resetToSeed,
  } = useSmartLabStore();

  const [selectedStudentId, setSelectedStudentId] = useState(
    state.users.find((u) => u.role === 'STUDENT')?.id || '',
  );
  const [customUid, setCustomUid] = useState('04A1B2C1');
  const [isWifiOnline, setIsWifiOnline] = useState(true);
  // On by default so demos work at any hour; turn off to test the real day/time rule.
  const [ignoreSchedule, setIgnoreSchedule] = useState(true);
  const [offlineQueue, setOfflineQueue] = useState<
    { rfid_uid: string; recorded_at_ms: number; student_name: string }[]
  >([]);
  const [rapidFeedback, setRapidFeedback] = useState<string | null>(null);

  // Kiosk ACK representation
  const ack = state.lastKioskAck || {
    status: 'ALREADY_CHECKED_IN',
    student_name: 'SYSTEM READY',
    lcd_line_1: 'SMARTLAB READY',
    lcd_line_2: 'TAP RFID CARD',
    beep_pattern: 'SINGLE_SHORT',
  };

  const now = useNow();
  const activeSchedule = findActiveSchedule(state.schedules, currentLab.id, now);

  // Find currently selected student
  const activeStudent = state.users.find((u) => u.id === selectedStudentId);

  // Normal tap handler
  const handleSingleTap = () => {
    const uidToTap = activeStudent?.rfid_uid_hash || customUid;
    const nowMs = Date.now();

    if (!isWifiOnline) {
      // LittleFS Offline Queue Simulation
      setOfflineQueue((prev) => [
        ...prev,
        {
          rfid_uid: uidToTap,
          recorded_at_ms: nowMs,
          student_name: activeStudent?.full_name || 'Card ' + uidToTap,
        },
      ]);
      toast.info(`Queued offline tap for ${activeStudent?.full_name || uidToTap}`);
      return;
    }

    simulateKioskTap(currentLab.kiosk_id, uidToTap, nowMs, ignoreSchedule);
    toast.success(`Tapped card at ${currentLab.room_name}`);
  };

  // Rapid Buddy-Punch (< 2000 ms) simulation
  const handleRapidBuddyPunch = () => {
    // Pick two distinct students
    const students = state.users.filter((u) => u.role === 'STUDENT' && u.rfid_uid_hash);
    if (students.length < 2) return;

    const studentA = students[0];
    const studentB = students[1];

    const baseTime = Date.now();
    // Tap card A at t0
    simulateKioskTap(currentLab.kiosk_id, studentA.rfid_uid_hash!, baseTime - 850, ignoreSchedule);
    // Tap card B at t0 + 850ms (delta = 850ms < 2000ms threshold)
    simulateKioskTap(currentLab.kiosk_id, studentB.rfid_uid_hash!, baseTime, ignoreSchedule);

    const msg = `Triggered rapid tap: ${studentA.full_name} -> ${studentB.full_name} (Δt = 850 ms < 2000 ms). RAPID_CADENCE_PROXY anomaly flagged!`;
    setRapidFeedback(msg);
    toast.warning('RAPID_CADENCE_PROXY anomaly flagged (<2000ms delta)!');
    setTimeout(() => setRapidFeedback(null), 5000);
  };

  // Flush LittleFS offline queue
  const handleFlushOfflineQueue = () => {
    if (offlineQueue.length === 0) return;

    offlineQueue.forEach((scan) => {
      simulateKioskTap(currentLab.kiosk_id, scan.rfid_uid, scan.recorded_at_ms, ignoreSchedule);
    });

    const count = offlineQueue.length;
    setOfflineQueue([]);
    toast.success(`Flushed ${count} offline scans to backend!`);
  };

  return (
    <div className="min-h-screen bg-canvas p-4 sm:p-6 lg:p-8 font-sans">
      <div className="max-w-6xl mx-auto space-y-6">
        {/* Header Bar */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-hairline">
          <div className="flex items-center gap-3">
            <img src="/logo.png" alt="SmartLab logo" className="size-10 rounded-xl object-contain shadow-xs" />
            <div>
              <div className="flex items-center gap-2">
                <h1 className="font-display font-bold text-xl text-ink">
                  Hardware & Server Ticker Console
                </h1>
                <Badge
                  variant="outline"
                  className="text-[10px] font-mono font-medium px-2 py-0.5 rounded-full bg-status-teal-bg text-status-teal-text border-status-teal-dot/30"
                >
                  LIVE SYNC (BroadcastChannel)
                </Badge>
              </div>
              <p className="text-xs text-ink-muted">
                Simulates ESP32 RC522 RFID edge taps, LittleFS offline queues, and 1-minute server tickers.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <Button
              variant="subtle"
              size="sm"
              onClick={() => {
                resetToSeed();
                toast.info('Database reset to seed state');
              }}
              className="text-xs text-ink-secondary"
            >
              <RotateCcw className="size-3.5" />
              Reset DB to Seed
            </Button>

            <a
              href="/login"
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 text-xs font-mono font-medium text-navy hover:text-action bg-surface border border-outline px-3 py-1.5 rounded-lg transition-colors shadow-xs"
            >
              <span>Open Portal Tab</span>
              <ExternalLink className="size-3.5" />
            </a>
          </div>
        </div>

        {rapidFeedback && (
          <Alert variant="destructive" className="py-3 bg-status-red-bg border-status-red-dot/40 text-status-red-text">
            <Zap className="size-4 shrink-0 text-status-red-dot" />
            <AlertDescription className="font-mono text-xs">{rapidFeedback}</AlertDescription>
          </Alert>
        )}

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          {/* Left Column: Virtual ESP32 Hardware Unit (8 cols) */}
          <div className="lg:col-span-8 space-y-6">
            <Card>
              <CardHeader className="px-4 py-3 border-b border-hairline bg-surface-low/50">
                <CardTitle className="font-display font-semibold text-sm text-ink">
                <div className="flex items-center justify-between w-full">
                  <div className="flex items-center gap-2">
                    <span className="font-display font-bold text-sm text-ink">
                      Virtual ESP32 RFID Kiosk Node
                    </span>
                    <span className="font-mono text-xs text-ink-muted">({currentLab.kiosk_id})</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-mono text-ink-muted flex items-center gap-1">
                      {isWifiOnline ? (
                        <>
                          <Wifi className="size-3.5 text-status-teal-dot" /> Wi-Fi LAN
                        </>
                      ) : (
                        <>
                          <WifiOff className="size-3.5 text-status-red-dot" /> LittleFS
                        </>
                      )}
                    </span>
                    <Switch
                      checked={isWifiOnline}
                      onCheckedChange={setIsWifiOnline}
                      aria-label="Toggle Wi-Fi connection"
                    />
                  </div>
                </div>
                </CardTitle>
              </CardHeader>
              <div className="p-4 space-y-6">
                {/* Laboratory Selector */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs font-medium text-ink-secondary mb-1">
                      Select Active Kiosk / Laboratory
                    </label>
                    <Select
                      value={currentLab.id}
                      items={state.labs.filter(isActive).map((l) => ({ value: l.id, label: `${l.room_name} (${l.kiosk_id})` }))}
                      onValueChange={(val) => val && setSelectedLabId(val)}
                    >
                      <SelectTrigger className="w-full text-xs h-8 bg-surface border-outline text-ink">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectGroup>
                          {state.labs.filter(isActive).map((l) => (
                            <SelectItem key={l.id} value={l.id}>
                              {`${l.room_name} (${l.kiosk_id})`}
                            </SelectItem>
                          ))}
                        </SelectGroup>
                      </SelectContent>
                    </Select>
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-ink-secondary mb-1">
                      Kiosk Status & Schedule
                    </label>
                    <div className="h-8 px-2.5 rounded-lg bg-surface-low border border-hairline flex items-center justify-between text-xs">
                      <span className="text-ink-secondary">Schedule Active:</span>
                      {activeSchedule ? (
                        <span className="font-mono font-medium text-status-teal-text">
                          {activeSchedule.subject_code} ({activeSchedule.start_time} - {activeSchedule.end_time})
                        </span>
                      ) : (
                        <span className="font-mono font-medium text-status-amber-text">No active class</span>
                      )}
                    </div>
                  </div>
                </div>

                <label className="flex items-center justify-between gap-3 text-xs text-ink-secondary">
                  <span>Ignore class schedule time (demo). Turn off to test the real day and time rule.</span>
                  <Switch
                    checked={ignoreSchedule}
                    onCheckedChange={setIgnoreSchedule}
                    aria-label="Ignore class schedule time"
                  />
                </label>

                {/* Virtual 16x2 I2C LCD Display & Buzzer */}
                <div className="bg-[#051E17] border-4 border-[#0F382E] rounded-xl p-4 shadow-inner space-y-3">
                  <div className="flex items-center justify-between border-b border-[#0F382E] pb-2 text-[10px] font-mono text-emerald-500 uppercase tracking-wider">
                    <span>16x2 I2C LCD (PCF8574 • 0x27)</span>
                    <div className="flex items-center gap-2">
                      <Volume2 className="size-3 text-emerald-400" />
                      <span>Buzzer: {ack.beep_pattern}</span>
                    </div>
                  </div>

                  <div className="font-mono text-base tracking-widest text-emerald-300 space-y-1 bg-[#02130E] p-3 rounded-lg border border-[#0A2E24] shadow-inner select-none">
                    <div className="truncate">
                      {!isWifiOnline
                        ? 'OFFLINE: SAVED'
                        : ack.lcd_line_1.padEnd(16, ' ').slice(0, 16)}
                    </div>
                    <div className="truncate text-emerald-400/90">
                      {!isWifiOnline
                        ? `QUEUED: #${offlineQueue.length + 1}`
                        : ack.lcd_line_2.padEnd(16, ' ').slice(0, 16)}
                    </div>
                  </div>
                </div>

                {/* RFID Card Selection & Tap Triggers */}
                <div className="space-y-4 pt-2 border-t border-hairline">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-ink uppercase tracking-wider">
                      Physical RC522 RFID Card Emulation
                    </span>
                    <span className="text-xs text-ink-muted font-mono">13.56 MHz Mifare Classic</span>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-medium text-ink-secondary mb-1">
                        Select Registered Student Card
                      </label>
                      <Select
                        value={selectedStudentId}
                        items={state.users
                          .filter((u) => u.role === 'STUDENT' && isActive(u))
                          .map((u) => ({ value: u.id, label: `${u.full_name} (${u.rfid_uid_hash})` }))}
                        onValueChange={(val) => {
                          if (!val) return;
                          setSelectedStudentId(val);
                          const user = state.users.find((u) => u.id === val);
                          if (user?.rfid_uid_hash) setCustomUid(user.rfid_uid_hash);
                        }}
                      >
                        <SelectTrigger className="w-full text-xs h-8 bg-surface border-outline text-ink">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectGroup>
                            {state.users
                              .filter((u) => u.role === 'STUDENT' && isActive(u))
                              .map((u) => (
                                <SelectItem key={u.id} value={u.id}>
                                  {`${u.full_name} (${u.rfid_uid_hash})`}
                                </SelectItem>
                              ))}
                          </SelectGroup>
                        </SelectContent>
                      </Select>
                    </div>

                    <div>
                      <label className="block text-xs font-medium text-ink-secondary mb-1">
                        Current Card UID (Hex)
                      </label>
                      <input
                        type="text"
                        value={customUid}
                        onChange={(e) => setCustomUid(e.target.value.toUpperCase())}
                        className="w-full h-8 px-2.5 text-xs font-mono bg-surface border border-outline rounded-lg text-ink focus:outline-none focus:border-navy"
                        placeholder="e.g. 04A1B2C3"
                      />
                    </div>
                  </div>

                  {/* Action Buttons */}
                  <div className="flex flex-wrap gap-2.5 pt-2">
                    <Button
                      variant="primary"
                      onClick={handleSingleTap}
                      className="gap-2 font-mono text-xs"
                    >
                      <Zap className="size-3.5" />
                      Tap RFID Card at Door ({customUid})
                    </Button>

                    <Button
                      variant="danger"
                      onClick={handleRapidBuddyPunch}
                      className="gap-2 font-mono text-xs"
                    >
                      <Zap className="size-3.5" />
                      Simulate Rapid Buddy-Punch (&lt;2000ms)
                    </Button>
                  </div>
                </div>

                {/* LittleFS Offline Queue Status */}
                {!isWifiOnline && (
                  <div className="p-3 bg-surface-low rounded-xl border border-hairline space-y-2">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-medium text-ink flex items-center gap-1.5">
                        <Layers className="size-4 text-ink-muted" />
                        LittleFS Queue: {offlineQueue.length} taps pending
                      </span>
                      <Button
                        variant="accent"
                        size="sm"
                        onClick={handleFlushOfflineQueue}
                        disabled={offlineQueue.length === 0}
                      >
                        Flush Batch to Backend (POST /iot/telemetry)
                      </Button>
                    </div>

                    {offlineQueue.length > 0 && (
                      <ScrollArea className="max-h-24">
                        <div className="space-y-1 font-mono text-[11px] text-ink-muted pr-2">
                          {offlineQueue.map((item, idx) => (
                            <div key={idx} className="flex justify-between py-0.5 border-b border-hairline">
                              <span>#{idx + 1} UID: {item.rfid_uid} ({item.student_name})</span>
                              <span>{new Date(item.recorded_at_ms).toLocaleTimeString()}</span>
                            </div>
                          ))}
                        </div>
                      </ScrollArea>
                    )}
                  </div>
                )}
              </div>
            </Card>
          </div>

          {/* Right Column: 1-Minute Server Ticker & Expiry Controls (4 cols) */}
          <div className="lg:col-span-4 space-y-6">
            <Card>
              <CardHeader className="px-4 py-3 border-b border-hairline bg-surface-low/50">
                <CardTitle className="font-display font-semibold text-sm text-ink">
                <div className="flex items-center gap-2">
                  <Clock className="size-4 text-action" />
                  <span className="font-display font-bold text-sm text-ink">
                    1-Minute Server Ticker
                  </span>
                </div>
                </CardTitle>
                <CardDescription className="text-xs text-ink-muted">Schedule &amp; session grace transitions</CardDescription>
              </CardHeader>
              <div className="p-4">
              <div className="space-y-4">
                <div className="text-xs text-ink-secondary leading-relaxed">
                  In production, the Go backend runs a 1-minute background ticker. Use these controls to trigger time-based transitions on demand:
                </div>

                <div className="space-y-2.5">
                  {/* Ticker Action 1: Expire Pending 10m */}
                  <div className="p-3 rounded-lg border border-hairline bg-surface-low/50 space-y-1.5">
                    <div className="flex items-center justify-between">
                      <span className="font-medium text-xs text-ink">Unclaimed Seat Expiry</span>
                      <Badge variant="outline" className="text-[10px] font-mono text-status-amber-text bg-status-amber-bg border-status-amber-dot/30 px-1.5 py-0">
                        10m Limit
                      </Badge>
                    </div>
                    <p className="text-[11px] text-ink-muted">
                      Expires unclaimed <code className="text-navy">PENDING_SEAT</code> sessions to <code className="text-navy">EXPIRED</code>.
                    </p>
                    <Button
                      variant="subtle"
                      size="sm"
                      className="w-full text-xs mt-1"
                      onClick={() => {
                        runTickerStep('expire_pending_10m');
                        toast.info('Triggered 10m unclaimed seat expiry');
                      }}
                    >
                      Trigger 10m Expiry
                    </Button>
                  </div>

                  {/* Ticker Action 2: Class End Release */}
                  <div className="p-3 rounded-lg border border-hairline bg-surface-low/50 space-y-1.5">
                    <div className="flex items-center justify-between">
                      <span className="font-medium text-xs text-ink">Class End Release</span>
                      <Badge variant="outline" className="text-[10px] font-mono text-status-blue-text bg-status-blue-bg border-status-blue-dot/30 px-1.5 py-0">
                        Schedule End
                      </Badge>
                    </div>
                    <p className="text-[11px] text-ink-muted">
                      Frees occupied PCs to <code className="text-navy">AVAILABLE</code> and moves active sessions to <code className="text-navy">AWAITING_TIMEOUT</code> (30m grace).
                    </p>
                    <Button
                      variant="subtle"
                      size="sm"
                      className="w-full text-xs mt-1"
                      onClick={() => {
                        runTickerStep('class_end_release');
                        toast.info('Triggered class-end workstation release');
                      }}
                    >
                      Trigger Class-End Release
                    </Button>
                  </div>

                  {/* Ticker Action 3: Expire Grace 30m */}
                  <div className="p-3 rounded-lg border border-hairline bg-surface-low/50 space-y-1.5">
                    <div className="flex items-center justify-between">
                      <span className="font-medium text-xs text-ink">30m Grace Expiry</span>
                      <Badge variant="outline" className="text-[10px] font-mono text-status-red-text bg-status-red-bg border-status-red-dot/30 px-1.5 py-0">
                        Unverified
                      </Badge>
                    </div>
                    <p className="text-[11px] text-ink-muted">
                      Transitions unclosed <code className="text-navy">AWAITING_TIMEOUT</code> sessions to <code className="text-navy">UNVERIFIED_EXIT</code>.
                    </p>
                    <Button
                      variant="subtle"
                      size="sm"
                      className="w-full text-xs mt-1"
                      onClick={() => {
                        runTickerStep('expire_grace_30m');
                        toast.info('Triggered 30m grace timeout expiry');
                      }}
                    >
                      Trigger 30m Grace Expiry
                    </Button>
                  </div>
                </div>

                <div className="pt-2 border-t border-hairline text-center">
                  <span className="text-[11px] text-ink-muted flex items-center justify-center gap-1">
                    <CheckCircle className="size-3.5 text-status-teal-dot" />
                    Synchronized live across all open tabs
                  </span>
                </div>
              </div>
            </div>
            </Card>
          </div>
        </div>
      </div>
    </div>
  );
};
