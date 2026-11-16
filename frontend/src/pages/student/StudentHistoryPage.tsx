import React from 'react';
import { useSmartLabStore } from '../../store/useSmartLabStore';
import { StatusBadge } from '@/components/app/status-badge';
import { Card } from '@/components/ui/card';
import { TablePagination } from '@/components/app/table-pagination';
import { usePagination } from '../../lib/usePagination';
import {
  Empty,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
  EmptyDescription,
} from '@/components/ui/empty';
import { Separator } from '@/components/ui/separator';
import { History, Monitor, Calendar, Zap } from 'lucide-react';

export const StudentHistoryPage: React.FC = () => {
  const { currentUser, state } = useSmartLabStore();

  const studentSessions = state.sessions
    .filter((s) => s.user_id === currentUser?.id)
    .sort((a, b) => new Date(b.time_in).getTime() - new Date(a.time_in).getTime());

  // Compact mobile pagination, 5 per page
  const { page, setPage, pageItems, totalPages, total, from, to } = usePagination(studentSessions, 5);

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
        <Card className="p-8 border border-hairline">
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
          {pageItems.map((session) => {
            const timeInDate = new Date(session.time_in);
            const timeOutDate = session.time_out ? new Date(session.time_out) : null;

            return (
              <Card
                key={session.id}
                className="border border-hairline hover:border-outline transition-colors p-3.5 shadow-xs"
              >
                {/* Header Row */}
                <div className="flex items-start justify-between gap-2">
                  <div className="space-y-0.5">
                    <div className="font-semibold text-xs text-ink">
                      {session.subject_code || 'Laboratory Period'}
                    </div>
                    <div className="text-xs text-ink-muted">{session.room_name}</div>
                  </div>
                  <StatusBadge status={session.status} size="sm" className="font-sans text-xs h-5 shrink-0" />
                </div>

                <Separator className="bg-hairline/60 my-1" />

                {/* Details Grid */}
                <div className="grid grid-cols-2 gap-2 text-xs pt-0.5">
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
                <div className="text-xs text-ink-muted flex items-center justify-between">
                  <span>
                    In: {timeInDate.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}
                  </span>
                  <span>
                    Out:{' '}
                    {timeOutDate
                      ? timeOutDate.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
                      : session.status === 'OCCUPIED' || session.status === 'PENDING_SEAT'
                      ? 'In progress'
                      : session.status === 'AWAITING_TIMEOUT'
                      ? 'Awaiting exit'
                      : '—'}
                  </span>
                </div>

                {/* Orthogonal Anomaly Flag Indicator */}
                {session.is_flagged && (
                  <>
                    <Separator className="bg-hairline/60 my-1" />
                    <div className="flex flex-wrap items-center justify-between gap-1 text-xs">
                      <div className="flex items-center gap-1 text-status-amber-text">
                        <Zap className="size-3 text-status-amber-dot" />
                        <span>Under instructor review</span>
                      </div>
                      <StatusBadge status={session.review_status} size="sm" className="font-sans text-xs h-5" />
                    </div>
                  </>
                )}
              </Card>
            );
          })}
          <TablePagination
            compact
            page={page}
            totalPages={totalPages}
            total={total}
            from={from}
            to={to}
            onPageChange={setPage}
          />
        </div>
      )}
    </div>
  );
};
