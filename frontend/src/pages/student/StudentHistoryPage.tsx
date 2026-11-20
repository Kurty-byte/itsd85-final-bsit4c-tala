import React, { useState } from 'react';
import { useSessions } from '../../lib/queries';
import { errorMessage } from '../../lib/api';
import { noteLabel } from '../../lib/utils';
import { StatusBadge } from '@/components/app/status-badge';
import { Card } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { CardListSkeleton } from '@/components/app/skeletons';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Empty, EmptyHeader, EmptyMedia, EmptyTitle, EmptyDescription } from '@/components/ui/empty';
import { Separator } from '@/components/ui/separator';
import { History, Monitor, Calendar, AlertCircle } from 'lucide-react';

const PAGE_SIZE = 5;
const hm = (iso: string) => new Date(iso).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });

export const StudentHistoryPage: React.FC = () => {
  const [page, setPage] = useState(0);
  const q = useSessions({ me: true, limit: PAGE_SIZE, offset: page * PAGE_SIZE });
  const items = q.data?.items ?? [];
  const total = q.data?.total ?? 0;
  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));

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

      {q.isPending && <CardListSkeleton rows={3} />}
      {q.isError && (
        <Alert variant="destructive" className="py-2.5 px-3">
          <AlertCircle className="size-4 shrink-0" />
          <AlertDescription className="text-xs">{errorMessage(q.error)}</AlertDescription>
        </Alert>
      )}

      {q.isSuccess && total === 0 && (
        <Card className="p-8 border border-hairline">
          <Empty>
            <EmptyHeader>
              <EmptyMedia variant="icon"><Calendar className="size-4" /></EmptyMedia>
              <EmptyTitle>No attendance sessions recorded</EmptyTitle>
              <EmptyDescription>Tap your RFID card at the kiosk to create your first session.</EmptyDescription>
            </EmptyHeader>
          </Empty>
        </Card>
      )}

      {items.length > 0 && (
        <div className="space-y-3">
          {items.map((s) => (
            <Card key={s.id} className="border border-hairline hover:border-outline transition-colors p-3.5 shadow-xs">
              <div className="flex items-start justify-between gap-2">
                <div className="font-semibold text-sm text-ink">{s.subject_code}</div>
                <div className="flex flex-wrap justify-end gap-1">
                  <StatusBadge status={s.status} size="sm" className="font-sans text-xs h-5 shrink-0" />
                  <StatusBadge status={s.result} size="sm" className="font-sans text-xs h-5 shrink-0" />
                </div>
              </div>

              <Separator className="bg-hairline/60 my-1" />

              <div className="grid grid-cols-2 gap-2 text-sm pt-0.5">
                <div className="flex items-center gap-1.5 text-ink-secondary">
                  <Monitor className="size-3.5 text-action" />
                  <span>{s.pc_number ? `PC-${s.pc_number.toString().padStart(2, '0')}` : 'Unseated'}</span>
                </div>
                <div className="flex items-center gap-1.5 text-ink-secondary">
                  <Calendar className="size-3.5 text-ink-muted" />
                  <span>{new Date(s.time_in).toLocaleDateString([], { month: 'short', day: 'numeric' })}</span>
                </div>
              </div>

              <div className="text-sm text-ink-muted flex items-center justify-between">
                <span>In: {hm(s.time_in)}</span>
                <span>
                  Out:{' '}
                  {s.time_out
                    ? hm(s.time_out)
                    : s.status === 'OCCUPIED' || s.status === 'PENDING_SEAT'
                      ? 'In progress'
                      : s.status === 'AWAITING_TIMEOUT'
                        ? 'Awaiting exit'
                        : '—'}
                </span>
              </div>

              {(s.review_status !== 'NONE' || s.notes.length > 0) && (
                <>
                  <Separator className="bg-hairline/60 my-1" />
                  <div className="flex flex-wrap items-center gap-1 text-xs">
                    {s.review_status !== 'NONE' && (
                      <StatusBadge status={s.review_status} size="sm" className="font-sans text-xs h-5" />
                    )}
                    {s.notes.map((n) => (
                      <Badge key={n} variant="secondary">{noteLabel(n)}</Badge>
                    ))}
                  </div>
                </>
              )}
            </Card>
          ))}
          <div className="flex items-center justify-between text-xs text-ink-muted">
            <Button variant="outline" className="h-11 px-4" disabled={page === 0} onClick={() => setPage((p) => p - 1)}>Previous</Button>
            <span>Page {page + 1} of {totalPages} · {total} total</span>
            <Button variant="outline" className="h-11 px-4" disabled={page + 1 >= totalPages} onClick={() => setPage((p) => p + 1)}>Next</Button>
          </div>
        </div>
      )}
    </div>
  );
};
