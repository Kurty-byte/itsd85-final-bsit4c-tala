import React from 'react';
import { useSmartLabStore } from '../../store/useSmartLabStore';
import { StatusBadge, Card } from '../../components/ui/ui';
import {
  Empty,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
  EmptyDescription,
} from '@/components/ui/empty';
import { Separator } from '@/components/ui/separator';
import { History, Monitor, Calendar, MapPin, Zap } from 'lucide-react';

export const StudentHistoryPage: React.FC = () => {
  const { currentUser, state } = useSmartLabStore();

  const studentSessions = state.sessions
    .filter((s) => s.user_id === currentUser?.id)
    .sort((a, b) => new Date(b.time_in).getTime() - new Date(a.time_in).getTime());

  return (
    <div className="p-4 space-y-4 font-sans">
      <div className="flex items-center justify-between">
        <div>
          <h2 className="font-display font-bold text-base text-ink">Attendance History</h2>
          <p className="text-xs text-ink-muted">Personal log of laboratory visits and workstation usage</p>
        </div>
        <div className="size-8 rounded-lg bg-surface-low border border-hairline flex items-center justify-center text-ink-muted">
          <History className="size-4" />
        </div>
      </div>

      {studentSessions.length === 0 ? (
        <Card noPadding className="p-8 border border-hairline">
          <Empty>
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <Calendar className="size-4" />
              </EmptyMedia>
              <EmptyTitle>No attendance sessions recorded</EmptyTitle>
              <EmptyDescription>
                Tap your RFID card at the kiosk to create your first session.
              </EmptyDescription>
            </EmptyHeader>
          </Empty>
        </Card>
      ) : (
        <div className="space-y-3">
          {studentSessions.map((session) => {
            const timeInDate = new Date(session.time_in);
            const timeOutDate = session.time_out ? new Date(session.time_out) : null;

            return (
              <Card
                key={session.id}
                noPadding
                className="border border-hairline hover:border-outline transition-colors p-3.5 space-y-2.5 shadow-xs"
              >
                {/* Header Row */}
                <div className="flex items-start justify-between gap-2">
                  <div className="space-y-0.5">
                    <div className="font-semibold text-xs text-ink">
                      {session.subject_code || 'Laboratory Period'}
                    </div>
                    <div className="text-[11px] text-ink-muted font-mono">{session.room_name}</div>
                  </div>
                  <StatusBadge status={session.status} size="sm" />
                </div>

                <Separator className="bg-hairline/60 my-1" />

                {/* Details Grid */}
                <div className="grid grid-cols-2 gap-2 text-xs font-mono pt-0.5">
                  <div className="flex items-center gap-1.5 text-ink-secondary">
                    <Monitor className="size-3.5 text-action" />
                    <span>
                      {session.pc_number
                        ? `PC-${session.pc_number.toString().padStart(2, '0')}`
                        : 'Unseated'}
                    </span>
                  </div>

                  <div className="flex items-center gap-1.5 text-ink-secondary">
                    <Calendar className="size-3.5 text-ink-muted" />
                    <span>
                      {timeInDate.toLocaleDateString([], { month: 'short', day: 'numeric' })}
                    </span>
                  </div>
                </div>

                {/* Time Range */}
                <div className="text-[11px] font-mono text-ink-muted flex items-center justify-between">
                  <span>
                    In: {timeInDate.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                  </span>
                  <span>
                    Out:{' '}
                    {timeOutDate
                      ? timeOutDate.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
                      : session.status === 'OCCUPIED' || session.status === 'PENDING_SEAT'
                      ? 'In Progress'
                      : 'None'}
                  </span>
                </div>

                {/* Orthogonal Anomaly Flag Indicator */}
                {session.is_flagged && (
                  <>
                    <Separator className="bg-hairline/60 my-1" />
                    <div className="flex flex-wrap items-center justify-between gap-1 text-[10px] font-mono">
                      <div className="flex items-center gap-1 text-status-amber-text">
                        <Zap className="size-3 text-status-amber-dot" />
                        <span>{session.flag_reason || 'Anomaly Detected'}</span>
                      </div>

                      <div className="flex items-center gap-1">
                        {session.cadence_delta_ms && (
                          <span className="text-ink-muted bg-surface-low px-1 py-0.2 rounded">
                            Δt: {session.cadence_delta_ms}ms
                          </span>
                        )}
                        {session.distance_m && (
                          <span className="text-ink-muted bg-surface-low px-1 py-0.2 rounded flex items-center gap-0.5">
                            <MapPin className="size-2.5" />
                            {session.distance_m}m
                          </span>
                        )}
                        <StatusBadge status={session.review_status} size="sm" />
                      </div>
                    </div>
                  </>
                )}
              </Card>
            );
          })}
        </div>
      )}
    </div>
  );
};
