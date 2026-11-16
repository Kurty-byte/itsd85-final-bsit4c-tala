import React, { useState } from 'react';
import { useSmartLabStore } from '../../store/useSmartLabStore';
import { Button } from '@/components/ui/button';
import { StatusBadge } from '@/components/app/status-badge';
import { FilterChip } from '@/components/app/filter-chip';
import { Card } from '@/components/ui/card';
import { TablePagination } from '@/components/app/table-pagination';
import { usePagination } from '../../lib/usePagination';
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
} from '../../components/ui/input-group';
import {
  Empty,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
  EmptyDescription,
} from '../../components/ui/empty';
import { Alert, AlertDescription } from '../../components/ui/alert';
import { toast } from 'sonner';
import { flagReasonLabel } from '../../lib/utils';
import {
  ShieldAlert,
  CheckCircle2,
  XCircle,
  Zap,
  MapPin,
  Clock,
  Search,
  Check,
} from 'lucide-react';

export const InstructorAnomaliesPage: React.FC = () => {
  const { state, currentLab, reviewSession } = useSmartLabStore();

  const [activeFilter, setActiveFilter] = useState<'ALL' | 'PENDING' | 'UNVERIFIED' | 'RESOLVED'>(
    'PENDING',
  );
  const [searchQuery, setSearchQuery] = useState('');
  const [actionSuccess, setActionSuccess] = useState<string | null>(null);

  // Filter flagged sessions or unverified exits in current lab
  const flaggedSessions = state.sessions.filter(
    (s) => (s.is_flagged || s.status === 'UNVERIFIED_EXIT') && s.lab_id === currentLab.id,
  );

  const pendingCount = flaggedSessions.filter((s) => s.review_status === 'PENDING_REVIEW').length;
  const unverifiedCount = flaggedSessions.filter((s) => s.status === 'UNVERIFIED_EXIT').length;
  const resolvedCount = flaggedSessions.filter(
    (s) => s.review_status === 'APPROVED' || s.review_status === 'REJECTED',
  ).length;

  const filteredSessions = flaggedSessions.filter((s) => {
    // Tab filter
    if (activeFilter === 'PENDING' && s.review_status !== 'PENDING_REVIEW') return false;
    if (activeFilter === 'UNVERIFIED' && s.status !== 'UNVERIFIED_EXIT') return false;
    if (
      activeFilter === 'RESOLVED' &&
      s.review_status !== 'APPROVED' &&
      s.review_status !== 'REJECTED'
    )
      return false;

    // Search query
    if (searchQuery) {
      const q = searchQuery.toLowerCase();
      const matchName = s.user_name?.toLowerCase().includes(q);
      const matchId = s.student_id?.toLowerCase().includes(q);
      const matchReason = s.flag_reason?.toLowerCase().includes(q);
      return matchName || matchId || matchReason;
    }

    return true;
  });

  // Page size 5 (cards are tall); filter changes reset to page 1
  const { page, setPage, pageItems, totalPages, total, from, to, pageSize, setPageSize } = usePagination(filteredSessions, 5);
  const changeFilter = (f: typeof activeFilter) => { setActiveFilter(f); setPage(1); };
  const changeSearch = (q: string) => { setSearchQuery(q); setPage(1); };

  const handleResolve = (sessionId: string, decision: 'APPROVED' | 'REJECTED') => {
    reviewSession(sessionId, decision);
    toast.success(`Session marked as ${decision}`);
    setActionSuccess(`Session marked as ${decision}`);
    setTimeout(() => setActionSuccess(null), 3000);
  };

  return (
    <div className="space-y-6 max-w-7xl mx-auto font-sans">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="font-display font-bold text-xl text-ink">Anomaly Review Queue</h1>
            {pendingCount > 0 && (
              <span className="px-2 py-0.5 rounded-full font-mono text-xs font-semibold bg-status-red-bg text-status-red-text border border-status-red-dot/30 animate-pulse">
                {pendingCount} Pending Resolution
              </span>
            )}
          </div>
          <p className="text-xs text-ink-muted mt-0.5">
            Human-in-the-loop review for rapid card cadences, geofence breaches, and unverified exits (FR-07).
          </p>
        </div>

        {/* Search */}
        <div className="w-full sm:w-64">
          <InputGroup className="bg-surface border-outline h-8">
            <InputGroupAddon align="inline-start">
              <Search className="w-3.5 h-3.5 text-ink-muted" />
            </InputGroupAddon>
            <InputGroupInput
              type="text"
              placeholder="Search student or reason..."
              value={searchQuery}
              onChange={(e) => changeSearch(e.target.value)}
              className="text-xs text-ink placeholder:text-ink-muted"
            />
          </InputGroup>
        </div>
      </div>

      {actionSuccess && (
        <Alert className="border-status-teal-dot/40 bg-status-teal-bg text-status-teal-text">
          <Check className="w-4 h-4 text-status-teal-dot shrink-0" />
          <AlertDescription className="text-xs">{actionSuccess}</AlertDescription>
        </Alert>
      )}

      {/* Filter Chips */}
      <div className="flex items-center gap-2 overflow-x-auto pb-1">
        <FilterChip
          active={activeFilter === 'PENDING'}
          onClick={() => changeFilter('PENDING')}
          count={pendingCount}
        >
          Pending Review
        </FilterChip>
        <FilterChip
          active={activeFilter === 'UNVERIFIED'}
          onClick={() => changeFilter('UNVERIFIED')}
          count={unverifiedCount}
        >
          Unverified Exits
        </FilterChip>
        <FilterChip
          active={activeFilter === 'ALL'}
          onClick={() => changeFilter('ALL')}
          count={flaggedSessions.length}
        >
          All Flagged
        </FilterChip>
        <FilterChip
          active={activeFilter === 'RESOLVED'}
          onClick={() => changeFilter('RESOLVED')}
          count={resolvedCount}
        >
          Resolved
        </FilterChip>
      </div>

      {/* Flagged Sessions List / Cards */}
      {filteredSessions.length === 0 ? (
        <Card className="p-12 text-center text-ink-muted text-xs border border-hairline">
          <Empty>
            <EmptyMedia>
              <CheckCircle2 className="w-10 h-10 text-status-teal-dot/60" />
            </EmptyMedia>
            <EmptyHeader>
              <EmptyTitle className="font-semibold text-ink text-sm">Review Queue Empty</EmptyTitle>
              <EmptyDescription className="text-xs text-ink-muted">
                {activeFilter === 'PENDING'
                  ? 'No flagged attendance anomalies are currently pending review in this laboratory.'
                  : 'No sessions match your filter criteria.'}
              </EmptyDescription>
            </EmptyHeader>
          </Empty>
        </Card>
      ) : (
        <div className="space-y-3">
          {pageItems.map((session) => (
            <Card
              key={session.id}
              className="border border-hairline hover:border-outline transition-all p-4 shadow-xs"
            >
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-3 border-b border-hairline">
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 rounded-xl bg-status-amber-bg text-status-amber-text flex items-center justify-center font-bold text-sm shrink-0 border border-status-amber-dot/30">
                    <ShieldAlert className="w-5 h-5 text-status-amber-dot" />
                  </div>
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="font-display font-semibold text-sm text-ink">
                        {session.user_name}
                      </span>
                      <span className="text-xs font-mono text-ink-muted">
                        ({session.student_id || 'ID Pending'})
                      </span>
                    </div>
                    <div className="text-xs text-ink-muted font-mono flex items-center gap-2">
                      <span>Room: {session.room_name}</span>
                      <span>•</span>
                      <span>
                        Seat:{' '}
                        {session.pc_number
                          ? `PC-${session.pc_number.toString().padStart(2, '0')}`
                          : 'Unassigned'}
                      </span>
                    </div>
                  </div>
                </div>

                <div className="flex items-center gap-2 self-start sm:self-auto">
                  <StatusBadge status={session.status} size="sm" />
                  <StatusBadge status={session.review_status} size="sm" />
                </div>
              </div>

              {/* Anomaly Evidence & Timestamps */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs bg-surface-low/50 p-3 rounded-lg border border-hairline">
                <div className="space-y-1">
                  <span className="text-ink-muted text-xs uppercase font-semibold block">
                    Anomaly Flag Reason
                  </span>
                  <span className="text-status-red-text font-bold">
                    {flagReasonLabel(session.flag_reason)}
                  </span>
                </div>

                <div className="space-y-1">
                  <span className="text-ink-muted text-xs uppercase font-semibold block">
                    Telemetry Metric
                  </span>
                  {session.cadence_delta_ms ? (
                    <span className="flex items-center gap-1 text-ink font-semibold">
                      <Zap className="w-3 h-3 text-status-red-dot" />
                      Δt: {session.cadence_delta_ms} ms (&lt; 2000ms proxy limit)
                    </span>
                  ) : session.distance_m ? (
                    <span className="flex items-center gap-1 text-ink font-semibold">
                      <MapPin className="w-3 h-3 text-status-red-dot" />
                      Distance: {session.distance_m} m (&gt; {currentLab.geofence_radius_m}m limit)
                    </span>
                  ) : (
                    <span className="text-ink-muted">
                      {session.flag_reason === 'NOT_ON_ROSTER'
                        ? 'Checked in, but not on this class roster'
                        : session.flag_reason === 'UNCLAIMED_SEAT_EXIT'
                        ? 'Left without claiming a PC'
                        : 'Grace Expired Exit'}
                    </span>
                  )}
                </div>

                <div className="space-y-1">
                  <span className="text-ink-muted text-xs uppercase font-semibold block">
                    Time In / Out
                  </span>
                  <span className="text-ink flex items-center gap-1">
                    <Clock className="w-3 h-3 text-ink-muted" />
                    {new Date(session.time_in).toLocaleTimeString([], {
                      hour: '2-digit',
                      minute: '2-digit',
                    })}
                    {session.time_out &&
                      ` – ${new Date(session.time_out).toLocaleTimeString([], {
                        hour: '2-digit',
                        minute: '2-digit',
                      })}`}
                  </span>
                </div>
              </div>

              {/* Action Buttons for Instructor */}
              <div className="flex items-center justify-between pt-1">
                <div className="text-xs text-ink-muted">
                  Decision will update student status without penalizing unverified false positives.
                </div>

                <div className="flex items-center gap-2">
                  <Button
                    variant="primary"
                    size="sm"
                    onClick={() => handleResolve(session.id, 'APPROVED')}
                    className="bg-status-teal-text hover:bg-status-teal-text/90 text-white font-mono text-xs gap-1.5"
                  >
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    Approve Presence
                  </Button>

                  <Button
                    variant="danger"
                    size="sm"
                    onClick={() => handleResolve(session.id, 'REJECTED')}
                    className="font-mono text-xs gap-1.5"
                  >
                    <XCircle className="w-3.5 h-3.5" />
                    Reject Proxy Tap
                  </Button>
                </div>
              </div>
            </Card>
          ))}
          <TablePagination
            page={page}
            totalPages={totalPages}
            total={total}
            from={from}
            to={to}
            onPageChange={setPage}
            pageSize={pageSize}
            onPageSizeChange={setPageSize}
          />
        </div>
      )}
    </div>
  );
};
