import React from 'react';
import type { ColumnDef } from '@tanstack/react-table';
import { errorMessage } from '@/lib/api';
import { useSystemStatus } from '@/lib/queries';
import { useNow } from '@/lib/useNow';
import { DataTable } from '@/components/app/data-table';
import { PageHeader } from '@/components/app/page-header';
import { Tip } from '@/components/app/tip';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '@/components/ui/empty';
import { Skeleton } from '@/components/ui/skeleton';
import { cn } from '@/lib/utils';
import type { SystemKiosk } from '@/types/api';
import { useNavigate } from 'react-router';
import { Clock, Database, DatabaseBackup, Radio, RefreshCw, Wifi } from 'lucide-react';

function formatUptime(seconds: number): string {
  if (seconds < 60) return `${seconds}s`;
  const mins = Math.floor(seconds / 60);
  if (mins < 60) return `${mins}m`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ${mins % 60}m`;
  const days = Math.floor(hrs / 24);
  return `${days}d ${hrs % 24}h`;
}

function ago(iso: string | null, nowMs: number): string {
  if (!iso) return 'Never';
  const diffSec = Math.max(0, Math.floor((nowMs - new Date(iso).getTime()) / 1000));
  if (diffSec < 60) return diffSec < 5 ? 'just now' : `${diffSec}s ago`;
  const mins = Math.floor(diffSec / 60);
  if (mins < 60) return `${mins} min ago`;
  const hrs = Math.floor(mins / 60);
  return hrs < 24 ? `${hrs} h ago` : new Date(iso).toLocaleDateString();
}

export const AdminHealthPage: React.FC = () => {
  const q = useSystemStatus();
  const navigate = useNavigate();
  const now = useNow(1_000);
  const data = q.data;

  const backupRed = data?.backup?.enabled ? data.backup.stale || data.backup.last_attempt_ok === false : false;
  const degraded = data ? !data.db.up || data.ticker.stale || backupRed : false;
  const kiosks = data?.kiosks ?? [];
  const onlineKiosks = kiosks.filter((k) => k.online).length;

  const kioskColumns: ColumnDef<SystemKiosk>[] = [
    {
      id: 'name',
      header: 'Display Name',
      accessorFn: (k) => k.name,
      cell: ({ row: { original: k } }) => (
        <div>
          <div className="font-semibold text-ink">{k.name}</div>
          <div className="text-[11px] font-mono text-ink-muted">{k.kiosk_id}</div>
        </div>
      ),
    },
    {
      id: 'room_name',
      header: 'Assigned Laboratory',
      accessorFn: (k) => k.room_name ?? '',
      cell: ({ row: { original: k } }) =>
        k.room_name ? (
          <span className="font-medium text-ink">{k.room_name}</span>
        ) : (
          <Badge variant="secondary" className="bg-status-slate-bg text-status-slate-text">
            Unassigned (Enrollment Desk)
          </Badge>
        ),
    },
    {
      id: 'status',
      header: 'Live Status',
      enableSorting: false,
      cell: ({ row: { original: k } }) => (
        <div className="flex flex-wrap items-center gap-2">
          {k.online ? (
            <Tip label="Kiosk is connected and taking taps live.">
              <Badge variant="secondary" className="bg-status-teal-bg text-status-teal-text gap-1.5">
                <span className="size-1.5 rounded-full bg-status-teal-dot animate-pulse" />
                Online
              </Badge>
            </Tip>
          ) : (
            <Tip label="Kiosk is not connected. Taps are saved on the device and uploaded when it reconnects.">
              <Badge variant="secondary" className="bg-status-slate-bg text-status-slate-text gap-1.5">
                <span className="size-1.5 rounded-full bg-status-slate-dot" />
                Offline{k.last_seen_at ? ` · ${ago(k.last_seen_at, now)}` : ''}
              </Badge>
            </Tip>
          )}
          {typeof k.offline_queue_count === 'number' && k.offline_queue_count > 0 && (
            <Tip label="Taps saved on the kiosk while offline, waiting to upload.">
              <Badge variant="secondary" className="bg-status-amber-bg text-status-amber-text font-mono tabular-nums">
                {k.offline_queue_count} queued
              </Badge>
            </Tip>
          )}
        </div>
      ),
    },
    {
      id: 'last_seen_at',
      header: 'Last Seen',
      accessorFn: (k) => k.last_seen_at ?? '',
      meta: { align: 'right', className: 'font-mono text-xs tabular-nums text-ink-secondary' },
      cell: ({ row: { original: k } }) => ago(k.last_seen_at, now),
    },
  ];

  return (
    <div className="space-y-6 max-w-7xl mx-auto font-sans">
      <PageHeader
        title="System Health"
        description="Live database, MQTT broker, background ticker, WebSocket hub, and RFID kiosk fleet telemetry. Refreshes every 15 seconds."
        badge={
          data && (
            <Badge
              variant="secondary"
              className={cn(
                'gap-1.5 font-mono text-xs',
                degraded
                  ? 'bg-status-red-bg text-status-red-text'
                  : 'bg-status-teal-bg text-status-teal-text',
              )}
            >
              <span
                className={cn(
                  'size-1.5 rounded-full',
                  degraded ? 'bg-status-red-dot animate-pulse' : 'bg-status-teal-dot animate-pulse',
                )}
              />
              {degraded ? 'Attention Required' : 'All Systems Operational'}
            </Badge>
          )
        }
        actions={
          <div className="flex items-center gap-2">
            {data && (
              <Badge variant="secondary" className="bg-surface-low text-ink-secondary border border-hairline font-mono text-xs tabular-nums">
                v{data.commit} · up {formatUptime(data.uptime_s)}
              </Badge>
            )}
            <Button
              type="button"
              variant="subtle"
              size="sm"
              className="text-xs gap-1.5 cursor-pointer"
              disabled={q.isFetching}
              onClick={() => void q.refetch()}
            >
              <RefreshCw className={cn('w-3.5 h-3.5', q.isFetching && 'animate-spin')} />
              Refresh
            </Button>
          </div>
        }
      />

      {q.isError && (
        <Alert variant="destructive" className="py-2.5 px-3.5">
          <AlertDescription className="text-xs">
            Failed to load system status: {errorMessage(q.error)}
          </AlertDescription>
        </Alert>
      )}

      {/* KPI Strip — matches Custodian Live Map card treatment */}
      {q.isPending && !data ? (
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
          {Array.from({ length: 4 }, (_, i) => (
            <div key={i} className="px-3.5 py-3 bg-surface rounded-xl border border-hairline shadow-xs space-y-2">
              <Skeleton className="h-3 w-20" />
              <Skeleton className="h-6 w-24" />
              <Skeleton className="h-3 w-28" />
            </div>
          ))}
        </div>
      ) : data ? (
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
          <Tip label="PostgreSQL connection health and round-trip ping latency.">
            <div
              className={cn(
                'px-3.5 py-3 bg-surface rounded-xl border shadow-xs flex items-center justify-between gap-2',
                data.db.up ? 'border-hairline' : 'border-status-red-dot/30 bg-status-red-bg/40',
              )}
            >
              <div className="min-w-0">
                <div className="text-[11px] font-medium text-ink-muted">Database</div>
                <div className={cn('text-xl font-display font-bold tabular-nums', data.db.up ? 'text-status-teal-text' : 'text-status-red-text')}>
                  {data.db.up ? 'Up' : 'Down'}
                </div>
                <div className="text-[11px] font-mono tabular-nums text-ink-muted truncate">
                  {data.db.latency_ms !== null ? `${data.db.latency_ms.toFixed(1)} ms ping` : 'No response'}
                </div>
              </div>
              <Database className={cn('w-4 h-4 shrink-0', data.db.up ? 'text-status-teal-dot' : 'text-status-red-dot animate-pulse')} />
            </div>
          </Tip>

          <Tip label="Eclipse Mosquitto broker connection for live RFID tap pub/sub.">
            <div className="px-3.5 py-3 bg-surface rounded-xl border border-hairline shadow-xs flex items-center justify-between gap-2">
              <div className="min-w-0">
                <div className="text-[11px] font-medium text-ink-muted">MQTT Broker</div>
                <div className={cn('text-xl font-display font-bold', data.mqtt.connected ? 'text-status-teal-text' : 'text-status-amber-text')}>
                  {data.mqtt.connected ? 'Online' : 'Offline'}
                </div>
                <div className="text-[11px] text-ink-muted truncate">
                  {data.mqtt.connected ? 'Kiosk pub/sub active' : 'Broker unreachable'}
                </div>
              </div>
              <Radio className={cn('w-4 h-4 shrink-0', data.mqtt.connected ? 'text-status-teal-dot' : 'text-status-amber-dot')} />
            </div>
          </Tip>

          <Tip label="1-minute attendance ticker that releases PCs at class end and expires stale sessions. Turns red if older than 2 minutes.">
            <div
              className={cn(
                'px-3.5 py-3 bg-surface rounded-xl border shadow-xs flex items-center justify-between gap-2',
                data.ticker.stale ? 'border-status-red-dot/30 bg-status-red-bg/40' : 'border-hairline',
              )}
            >
              <div className="min-w-0">
                <div className="text-[11px] font-medium text-ink-muted">Background Ticker</div>
                <div className={cn('text-xl font-display font-bold', data.ticker.stale ? 'text-status-red-text' : 'text-ink')}>
                  {data.ticker.stale ? 'Stale' : 'Healthy'}
                </div>
                <div className={cn('text-[11px] font-mono tabular-nums truncate', data.ticker.stale ? 'text-status-red-text' : 'text-ink-muted')}>
                  Last run {ago(data.ticker.last_run_at, now)}
                </div>
              </div>
              <Clock className={cn('w-4 h-4 shrink-0', data.ticker.stale ? 'text-status-red-dot animate-pulse' : 'text-action')} />
            </div>
          </Tip>

          <Tip label="Currently connected instructor and custodian Live Map WebSocket streams.">
            <div className="px-3.5 py-3 bg-surface rounded-xl border border-hairline shadow-xs flex items-center justify-between gap-2">
              <div className="min-w-0">
                <div className="text-[11px] font-medium text-ink-muted">Live Sockets</div>
                <div className="text-xl font-display font-bold text-ink tabular-nums">
                  {data.websocket.clients}
                </div>
                <div className="text-[11px] text-ink-muted truncate">
                  Active staff streams
                </div>
              </div>
              <Wifi className="w-4 h-4 shrink-0 text-action" />
            </div>
          </Tip>
        </div>
      ) : null}

      {data?.backup && (
        <div
          className={cn(
            'px-3.5 py-3 bg-surface rounded-xl border shadow-xs flex flex-col sm:flex-row sm:items-center justify-between gap-3',
            backupRed ? 'border-status-red-dot/30 bg-status-red-bg/40' : 'border-hairline',
          )}
        >
          <div className="flex items-center gap-3 min-w-0">
            <DatabaseBackup className={cn('w-4 h-4 shrink-0', backupRed ? 'text-status-red-dot animate-pulse' : 'text-action')} />
            <div className="min-w-0">
              <div className="text-[11px] font-medium text-ink-muted">Database Backups</div>
              {data.backup.enabled ? (
                <>
                  <div className={cn('text-base font-display font-bold', backupRed ? 'text-status-red-text' : 'text-ink')}>
                    {data.backup.last_attempt_ok === false ? 'Last backup failed' : data.backup.stale ? 'Backup overdue' : 'Up to date'}
                  </div>
                  <div className="text-[11px] font-mono tabular-nums text-ink-muted truncate">
                    Last success {ago(data.backup.last_success_at, now)} · red after 26 h or a failed run
                  </div>
                </>
              ) : (
                <div className="text-[13px] text-ink-secondary">
                  Off: <span className="font-mono">BACKUP_ENCRYPTION_KEY</span> is not set.
                </div>
              )}
            </div>
          </div>
          <Button variant="subtle" size="sm" className="text-xs self-start sm:self-auto cursor-pointer" onClick={() => navigate('/admin/backups')}>
            Manage backups
          </Button>
        </div>
      )}

      {/* Kiosk Fleet — matches Custodian KiosksPanel DataTable */}
      <div className="space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div>
            <h2 className="font-display font-semibold text-base text-ink">RFID Kiosk Fleet</h2>
            <p className="text-[13px] text-ink-muted mt-0.5">
              Real-time heartbeat status and LittleFS offline queue counts reported by registered ESP32 kiosks.
            </p>
          </div>
          {data && (
            <Badge variant="secondary" className="bg-surface-low text-ink-secondary border border-hairline font-mono text-xs tabular-nums self-start sm:self-auto">
              {onlineKiosks} / {kiosks.length} online
            </Badge>
          )}
        </div>

        <DataTable
          tableId="admin-kiosks"
          columns={kioskColumns}
          data={kiosks}
          getRowId={(k) => k.kiosk_id}
          isLoading={q.isPending && !data}
          isFetching={q.isFetching}
          empty={
            <Empty className="py-12">
              <EmptyMedia><Radio className="w-8 h-8 text-ink-muted/50" /></EmptyMedia>
              <EmptyHeader>
                <EmptyTitle className="font-semibold text-ink text-sm">No kiosks registered yet</EmptyTitle>
                <EmptyDescription className="text-xs text-ink-muted">
                  Devices appear here automatically on their first MQTT heartbeat.
                </EmptyDescription>
              </EmptyHeader>
            </Empty>
          }
        />
      </div>
    </div>
  );
};
