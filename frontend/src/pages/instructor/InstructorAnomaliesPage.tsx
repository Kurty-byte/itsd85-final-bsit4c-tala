import React, { useState } from 'react';
import { Button } from '@/components/ui/button';
import { StatusBadge } from '@/components/app/status-badge';
import { Card } from '@/components/ui/card';
import { TablePagination } from '@/components/app/table-pagination';
import { Empty, EmptyHeader, EmptyMedia, EmptyTitle, EmptyDescription } from '@/components/ui/empty';
import { Badge } from '@/components/ui/badge';
import { Spinner } from '@/components/ui/spinner';
import { ConfirmDialog } from '@/components/app/confirm-dialog';
import { CardListSkeleton } from '@/components/app/skeletons';
import { toast } from 'sonner';
import { errorMessage } from '@/lib/api';
import { noteLabel } from '@/lib/utils';
import { useReviewSession, useSessions } from '@/lib/queries';
import { ShieldAlert, CheckCircle2, XCircle, Clock } from 'lucide-react';

const fmt = (iso: string | null) =>
  iso ? new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '—';

export const InstructorAnomaliesPage: React.FC = () => {
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(5);
  const [rejectId, setRejectId] = useState<string | null>(null);
  const { data, isPending, error } = useSessions({
    review_status: 'PENDING_REVIEW',
    limit: pageSize,
    offset: (page - 1) * pageSize,
  });
  const review = useReviewSession();
  const empty = data !== undefined && data.items.length === 0;
  // Resolving the last row of a page leaves it empty: step back.
  if (empty && page > 1) setPage(page - 1);

  const items = data?.items ?? [];
  const total = data?.total ?? 0;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));

  const resolve = (id: string, decision: 'APPROVED' | 'REJECTED') =>
    review.mutate(
      { id, review_status: decision },
      {
        onSuccess: () => { toast.success(`Session marked as ${decision}`); setRejectId(null); },
        onError: (e) => { toast.error(errorMessage(e)); setRejectId(null); },
      },
    );

  return (
    <div className="space-y-6 max-w-7xl mx-auto font-sans">
      <div>
        <div className="flex items-center gap-2">
          <h1 className="font-display font-bold text-xl text-ink">Anomaly Review Queue</h1>
          {total > 0 && (
            <span className="px-2 py-0.5 rounded-full font-mono text-xs font-semibold bg-status-red-bg text-status-red-text border border-status-red-dot/30 animate-pulse">
              {total} Pending Resolution
            </span>
          )}
        </div>
        <p className="text-xs text-ink-muted mt-0.5">
          Unverified exits waiting for your decision. Approve to keep the recorded result, reject to mark the student absent (FR-07).
        </p>
      </div>

      {isPending ? (
        <CardListSkeleton rows={3} />
      ) : error ? (
        <Card className="p-12 text-center text-status-red-text text-xs border border-hairline">{errorMessage(error)}</Card>
      ) : items.length === 0 ? (
        <Card className="p-12 text-center text-ink-muted text-xs border border-hairline">
          <Empty>
            <EmptyMedia>
              <CheckCircle2 className="w-10 h-10 text-status-teal-dot/60" />
            </EmptyMedia>
            <EmptyHeader>
              <EmptyTitle className="font-semibold text-ink text-sm">Review Queue Empty</EmptyTitle>
              <EmptyDescription className="text-xs text-ink-muted">No unverified exits are pending review.</EmptyDescription>
            </EmptyHeader>
          </Empty>
        </Card>
      ) : (
        <div className="space-y-3">
          {items.map((session) => {
            const rowBusy = review.isPending && review.variables?.id === session.id;
            return (
            <Card key={session.id} className="border border-hairline hover:border-outline transition-all p-4 shadow-xs">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-3 border-b border-hairline">
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 rounded-xl bg-status-amber-bg text-status-amber-text flex items-center justify-center shrink-0 border border-status-amber-dot/30">
                    <ShieldAlert className="w-5 h-5 text-status-amber-dot" />
                  </div>
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="font-display font-semibold text-sm text-ink">{session.full_name}</span>
                      <span className="text-xs font-mono text-ink-muted">({session.student_id || 'ID Pending'})</span>
                    </div>
                    <div className="text-xs text-ink-muted font-mono flex items-center gap-2">
                      <span>{session.subject_code}</span>
                      <span>•</span>
                      <span>Seat: {session.pc_number ? `PC-${session.pc_number.toString().padStart(2, '0')}` : 'Unassigned'}</span>
                    </div>
                  </div>
                </div>
                <div className="flex items-center gap-2 self-start sm:self-auto">
                  <StatusBadge status={session.status} size="sm" />
                  <StatusBadge status={session.result} size="sm" />
                  <StatusBadge status={session.review_status} size="sm" />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs bg-surface-low/50 p-3 rounded-lg border border-hairline my-3">
                <div className="space-y-1">
                  <span className="text-ink-muted text-xs uppercase font-semibold block">Time In / Out</span>
                  <span className="text-ink flex items-center gap-1 font-mono">
                    <Clock className="w-3 h-3 text-ink-muted" />
                    {fmt(session.time_in)} – {fmt(session.time_out)}
                  </span>
                </div>
                <div className="space-y-1">
                  <span className="text-ink-muted text-xs uppercase font-semibold block">Grace Window Ended</span>
                  <span className="text-ink font-mono">{fmt(session.grace_expires_at)}</span>
                </div>
                <div className="space-y-1">
                  <span className="text-ink-muted text-xs uppercase font-semibold block">Notes</span>
                  {session.notes.length === 0 ? (
                    <span className="text-ink-muted">None</span>
                  ) : (
                    <div className="flex flex-wrap gap-1">
                      {session.notes.map((n) => (
                        <Badge key={n} variant="secondary" className="bg-status-slate-bg text-status-slate-text">
                          {noteLabel(n)}
                        </Badge>
                      ))}
                    </div>
                  )}
                </div>
              </div>

              <div className="flex items-center justify-between pt-1">
                <div className="text-xs text-ink-muted">Rejecting sets the result to ABSENT.</div>
                <div className="flex items-center gap-2">
                  <Button
                    variant="primary"
                    size="sm"
                    disabled={rowBusy}
                    onClick={() => resolve(session.id, 'APPROVED')}
                    className="bg-status-teal-text hover:bg-status-teal-text/90 text-white font-mono text-xs gap-1.5"
                  >
                    {rowBusy && review.variables?.review_status === 'APPROVED' ? <Spinner className="size-3.5" /> : <CheckCircle2 className="w-3.5 h-3.5" />}
                    Approve
                  </Button>
                  <Button variant="danger" size="sm" disabled={rowBusy} onClick={() => setRejectId(session.id)} className="font-mono text-xs gap-1.5">
                    <XCircle className="w-3.5 h-3.5" />
                    Reject
                  </Button>
                </div>
              </div>
            </Card>
            );
          })}
          <TablePagination
            page={Math.min(page, totalPages)}
            totalPages={totalPages}
            total={total}
            from={(page - 1) * pageSize + 1}
            to={Math.min(page * pageSize, total)}
            onPageChange={setPage}
            pageSize={pageSize}
            onPageSizeChange={(s) => {
              setPageSize(s);
              setPage(1);
            }}
          />
        </div>
      )}

      <ConfirmDialog
        open={rejectId !== null}
        onOpenChange={(o) => !o && setRejectId(null)}
        title="Reject this exit?"
        description="The student's result will be set to ABSENT."
        confirmLabel="Reject exit"
        destructive
        pending={review.isPending}
        onConfirm={() => rejectId && resolve(rejectId, 'REJECTED')}
      />
    </div>
  );
};
