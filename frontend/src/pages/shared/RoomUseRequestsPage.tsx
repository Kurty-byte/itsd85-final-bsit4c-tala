import React, { useMemo, useState } from 'react';
import { Tip } from '@/components/app/tip';
import type { ColumnDef } from '@tanstack/react-table';
import {
  AlertCircle,
  Ban,
  Building2,
  Calendar,
  CheckCircle2,
  Clock,
  FileText,
  Plus,
  XCircle,
} from 'lucide-react';
import { useAuth } from '@/lib/auth';
import { errorMessage } from '@/lib/api';
import {
  useCancelRoomUseRequest,
  useEndorseRoomUseRequest,
  useReviewRoomUseRequest,
  useRoomUseRequests,
} from '@/lib/queries';
import type { RoomRequestStatus, RoomUseRequest } from '@/types/api';
import { ConfirmDialog, useDiscardGuard } from '@/components/app/confirm-dialog';
import { DataTable, RowActions, useServerTable } from '@/components/app/data-table';
import { PageHeader } from '@/components/app/page-header';
import { RoomPermissionSlipModal } from '@/components/app/room-permission-slip-modal';
import { RoomUseRequestModal } from '@/components/app/room-use-request-modal';
import { CardListSkeleton } from '@/components/app/skeletons';
import { Modal } from '@/components/app/modal';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '@/components/ui/empty';
import { Field, FieldError, FieldLabel } from '@/components/ui/field';
import { Separator } from '@/components/ui/separator';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Textarea } from '@/components/ui/textarea';
import { toast } from 'sonner';

const STATUS_META: Record<
  RoomRequestStatus,
  { label: string; cls: string; icon: React.ComponentType<{ className?: string }> }
> = {
  PENDING_ENDORSEMENT: {
    label: 'Pending Endorsement',
    cls: 'bg-status-amber-bg text-status-amber-text border-status-amber-border',
    icon: Clock,
  },
  PENDING_CUSTODIAN_APPROVAL: {
    label: 'Pending Custodian',
    cls: 'bg-status-blue-bg text-status-blue-text border-status-blue-border',
    icon: Clock,
  },
  APPROVED: {
    label: 'Approved',
    cls: 'bg-status-teal-bg text-status-teal-text border-status-teal-border',
    icon: CheckCircle2,
  },
  REJECTED: {
    label: 'Rejected',
    cls: 'bg-status-red-bg text-status-red-text border-status-red-border',
    icon: XCircle,
  },
  CANCELLED: {
    label: 'Cancelled',
    cls: 'bg-surface-low text-ink-muted border-hairline',
    icon: Ban,
  },
};

function RequestStatusBadge({ status }: { status: RoomRequestStatus }) {
  const meta = STATUS_META[status];
  const Icon = meta.icon;
  return (
    <Badge variant="outline" className={`${meta.cls} whitespace-nowrap gap-1 shrink-0`}>
      <Icon className="size-3" />
      {meta.label}
    </Badge>
  );
}

type ActionModalState =
  | { kind: 'endorse'; req: RoomUseRequest; decision: 'ENDORSE' | 'DECLINE' }
  | { kind: 'review'; req: RoomUseRequest; decision: 'APPROVE' | 'REJECT' };

export const RoomUseRequestsPage: React.FC = () => {
  const { user } = useAuth();
  const role = user?.role ?? 'STUDENT';

  const [tab, setTab] = useState<'queue' | 'mine' | 'all'>(() =>
    role === 'STUDENT' ? 'mine' : 'queue',
  );
  const [createOpen, setCreateOpen] = useState(false);
  const [slipId, setSlipId] = useState<string | null>(null);
  const [cancelTarget, setCancelTarget] = useState<RoomUseRequest | null>(null);
  const [actionModal, setActionModal] = useState<ActionModalState | null>(null);
  const [remark, setRemark] = useState('');
  const [remarkError, setRemarkError] = useState<string | null>(null);
  const actionGuard = useDiscardGuard(actionModal !== null && remark !== '', () => setActionModal(null));

  const st = useServerTable({ pageSize: 10 });

  const facetStatuses = st.facet('status') as RoomRequestStatus[];
  const queryFilter = useMemo(() => {
    if (role === 'STUDENT') return { mine: true, limit: 100 };
    if (role === 'INSTRUCTOR') {
      return tab === 'queue'
        ? { status: ['PENDING_ENDORSEMENT'] as RoomRequestStatus[], limit: st.params.limit, offset: st.params.offset }
        : { mine: true, status: facetStatuses.length ? facetStatuses : undefined, limit: st.params.limit, offset: st.params.offset };
    }
    return tab === 'queue'
      ? { status: ['PENDING_CUSTODIAN_APPROVAL'] as RoomRequestStatus[], limit: st.params.limit, offset: st.params.offset }
      : { status: facetStatuses.length ? facetStatuses : undefined, limit: st.params.limit, offset: st.params.offset };
  }, [role, tab, st.params.limit, st.params.offset, facetStatuses]);

  const listQuery = useRoomUseRequests(queryFilter);
  const endorseMut = useEndorseRoomUseRequest();
  const reviewMut = useReviewRoomUseRequest();
  const cancelMut = useCancelRoomUseRequest();

  const items = useMemo(() => {
    const raw = listQuery.data?.items ?? [];
    if (role === 'INSTRUCTOR' && tab === 'queue') {
      return raw.filter((r) => r.endorser_id === user?.id);
    }
    return raw;
  }, [listQuery.data, role, tab, user?.id]);

  const total = role === 'INSTRUCTOR' && tab === 'queue' ? items.length : (listQuery.data?.total ?? 0);

  const canCancel = (r: RoomUseRequest) =>
    r.requester_id === user?.id &&
    (r.status === 'PENDING_ENDORSEMENT' || r.status === 'PENDING_CUSTODIAN_APPROVAL' || r.status === 'APPROVED');

  const needsRemark = Boolean(
    actionModal &&
      ((actionModal.kind === 'endorse' && actionModal.decision === 'DECLINE') ||
        (actionModal.kind === 'review' && actionModal.decision === 'REJECT')),
  );

  const handleActionSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!actionModal) return;
    const trimmed = remark.trim();
    if (needsRemark && !trimmed) {
      setRemarkError('Please enter a reason or remark.');
      return;
    }
    setRemarkError(null);

    if (actionModal.kind === 'endorse') {
      endorseMut.mutate(
        { id: actionModal.req.id, decision: actionModal.decision, remark: trimmed || undefined },
        {
          onSuccess: () => {
            toast.success(actionModal.decision === 'ENDORSE' ? 'Request endorsed' : 'Request declined');
            setActionModal(null);
            setRemark('');
          },
          onError: (err) => toast.error(errorMessage(err)),
        },
      );
    } else {
      reviewMut.mutate(
        { id: actionModal.req.id, decision: actionModal.decision, remark: trimmed || undefined },
        {
          onSuccess: () => {
            toast.success(actionModal.decision === 'APPROVE' ? 'Request approved & stamped' : 'Request rejected');
            setActionModal(null);
            setRemark('');
          },
          onError: (err) => toast.error(errorMessage(err)),
        },
      );
    }
  };

  const handleConfirmCancel = () => {
    if (!cancelTarget) return;
    cancelMut.mutate(cancelTarget.id, {
      onSuccess: () => {
        toast.success('Request cancelled');
        setCancelTarget(null);
      },
      onError: (err) => toast.error(errorMessage(err)),
    });
  };

  const columns: ColumnDef<RoomUseRequest>[] = [
    {
      id: 'room_name',
      header: 'Laboratory',
      enableSorting: false,
      cell: ({ row: { original: r } }) => (
        <div className="min-w-0">
          <div className="font-medium text-ink">{r.room_name}</div>
          {r.permission_code && (
            <div className="font-mono text-[11px] text-ink-muted">{r.permission_code}</div>
          )}
        </div>
      ),
    },
    {
      id: 'slot',
      header: 'Date & Slot',
      enableSorting: false,
      meta: { className: 'font-mono text-xs text-ink-secondary whitespace-nowrap' },
      cell: ({ row: { original: r } }) => (
        <div>
          <div>{r.request_date}</div>
          <div className="text-ink-muted">{r.start_time} – {r.end_time}</div>
        </div>
      ),
    },
    {
      id: 'requester',
      header: 'Requester',
      enableSorting: false,
      cell: ({ row: { original: r } }) => (
        <div className="text-xs">
          <div className="text-ink font-medium">{r.requester_name}</div>
          <div className="text-ink-muted">
            {r.requester_role}
            {r.endorser_name ? ` · Endorser: ${r.endorser_name}` : ''}
          </div>
        </div>
      ),
    },
    {
      id: 'purpose',
      header: 'Purpose & Remarks',
      enableSorting: false,
      cell: ({ row: { original: r } }) => (
        <div className="text-xs max-w-xs space-y-0.5">
          <div className="text-ink line-clamp-2">{r.purpose}</div>
          {(r.custodian_remark || r.endorser_remark) && (
            <div className="text-ink-muted italic line-clamp-1">
              Remark: {r.custodian_remark ?? r.endorser_remark}
            </div>
          )}
        </div>
      ),
    },
    {
      id: 'status',
      header: 'Status',
      enableSorting: false,
      cell: ({ row: { original: r } }) => <RequestStatusBadge status={r.status} />,
    },
    {
      id: 'actions',
      header: 'Actions',
      meta: { align: 'right' },
      cell: ({ row: { original: r } }) => (
        <RowActions
          label={`${r.room_name} (${r.request_date})`}
          items={[
            {
              label: 'Endorse',
              icon: <CheckCircle2 />,
              hidden: !(role === 'INSTRUCTOR' && r.status === 'PENDING_ENDORSEMENT' && r.endorser_id === user?.id),
              onSelect: () => { setRemark(''); setRemarkError(null); setActionModal({ kind: 'endorse', req: r, decision: 'ENDORSE' }); },
            },
            {
              label: 'Decline',
              icon: <XCircle />,
              destructive: true,
              hidden: !(role === 'INSTRUCTOR' && r.status === 'PENDING_ENDORSEMENT' && r.endorser_id === user?.id),
              onSelect: () => { setRemark(''); setRemarkError(null); setActionModal({ kind: 'endorse', req: r, decision: 'DECLINE' }); },
            },
            {
              label: 'Approve & Stamp',
              icon: <CheckCircle2 />,
              hidden: !(role === 'CUSTODIAN' && r.status === 'PENDING_CUSTODIAN_APPROVAL'),
              onSelect: () => { setRemark(''); setRemarkError(null); setActionModal({ kind: 'review', req: r, decision: 'APPROVE' }); },
            },
            {
              label: 'Reject',
              icon: <XCircle />,
              destructive: true,
              hidden: !(role === 'CUSTODIAN' && r.status === 'PENDING_CUSTODIAN_APPROVAL'),
              onSelect: () => { setRemark(''); setRemarkError(null); setActionModal({ kind: 'review', req: r, decision: 'REJECT' }); },
            },
            {
              label: 'Permission Slip',
              icon: <FileText />,
              hidden: r.status !== 'APPROVED',
              onSelect: () => setSlipId(r.id),
            },
            {
              label: 'Cancel Request',
              icon: <Ban />,
              destructive: true,
              hidden: !canCancel(r),
              onSelect: () => setCancelTarget(r),
            },
          ]}
        />
      ),
    },
  ];

  // Shared modals across student mobile and staff desktop
  const modals = (
    <>
      <RoomUseRequestModal open={createOpen} onClose={() => setCreateOpen(false)} role={role} />
      <RoomPermissionSlipModal requestId={slipId} onClose={() => setSlipId(null)} />

      <ConfirmDialog
        open={cancelTarget !== null}
        onOpenChange={(open) => !open && setCancelTarget(null)}
        title="Cancel room use request?"
        description={
          cancelTarget
            ? `This will cancel your ${cancelTarget.room_name} request for ${cancelTarget.request_date} (${cancelTarget.start_time}–${cancelTarget.end_time}).`
            : ''
        }
        confirmLabel="Cancel Request"
        destructive
        pending={cancelMut.isPending}
        onConfirm={handleConfirmCancel}
      />

      <Modal
        isOpen={actionModal !== null}
        onClose={actionGuard.requestClose}
        title={
          actionModal?.kind === 'endorse'
            ? actionModal.decision === 'ENDORSE'
              ? 'Endorse Room Use Request'
              : 'Decline Room Use Request'
            : actionModal?.decision === 'APPROVE'
              ? 'Approve & Digitally Stamp Request'
              : 'Reject Room Use Request'
        }
        subtitle={
          actionModal
            ? `${actionModal.req.room_name} · ${actionModal.req.request_date} (${actionModal.req.start_time}–${actionModal.req.end_time})`
            : ''
        }
        maxWidth="sm:max-w-md"
      >
        {actionGuard.dialog}
        <form onSubmit={handleActionSubmit} className="space-y-3" noValidate>
          <Field className="gap-1">
            <FieldLabel htmlFor="rur-action-remark" className="text-xs font-medium text-ink-secondary">
              {needsRemark ? 'Reason / Remark (required)' : 'Remark (optional)'}
            </FieldLabel>
            <Textarea
              id="rur-action-remark"
              rows={3}
              maxLength={1000}
              value={remark}
              onChange={(e) => setRemark(e.target.value)}
              placeholder={needsRemark ? 'Explain why this request is declined or rejected...' : 'Optional instructions (e.g., key pickup note)...'}
              className="text-xs"
            />
            {remarkError && <FieldError>{remarkError}</FieldError>}
          </Field>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" size="sm" onClick={actionGuard.requestClose}>Cancel</Button>
            <Button type="submit" variant="primary" size="sm" disabled={endorseMut.isPending || reviewMut.isPending}>
              {endorseMut.isPending || reviewMut.isPending ? 'Saving...' : 'Confirm'}
            </Button>
          </div>
        </form>
      </Modal>
    </>
  );

  // Student Mobile PWA Layout (matches StudentHistoryPage)
  if (role === 'STUDENT') {
    return (
      <div className="p-4 space-y-4 font-sans">
        <div className="flex items-center justify-between gap-2">
          <div>
            <h2 className="font-display font-bold text-base text-ink">Room Use Requests</h2>
            <p className="text-xs text-ink-muted">Request unscheduled laboratory access</p>
          </div>
          <Button variant="primary" size="sm" onClick={() => setCreateOpen(true)} className="min-h-10 gap-1.5 text-xs shrink-0">
            <Plus className="size-3.5" />
            New Request
          </Button>
        </div>

        {listQuery.isPending && <CardListSkeleton rows={3} />}
        {listQuery.isError && (
          <Alert variant="destructive" className="py-2.5 px-3">
            <AlertCircle className="size-4 shrink-0" />
            <AlertDescription className="text-xs">{errorMessage(listQuery.error)}</AlertDescription>
          </Alert>
        )}

        {listQuery.isSuccess && items.length === 0 && (
          <Card className="p-8 border border-hairline">
            <Empty>
              <EmptyHeader>
                <EmptyMedia variant="icon"><Building2 className="size-4" /></EmptyMedia>
                <EmptyTitle>No room use requests yet</EmptyTitle>
                <EmptyDescription>Submit a request for an unscheduled lab slot and pick an endorsing instructor.</EmptyDescription>
              </EmptyHeader>
            </Empty>
          </Card>
        )}

        {items.length > 0 && (
          <div className="space-y-3">
            {items.map((r) => (
              <Card key={r.id} className="border border-hairline hover:border-outline transition-colors p-3.5 shadow-xs space-y-2">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <Tip label={r.room_name}><div className="font-semibold text-sm text-ink truncate">{r.room_name}</div></Tip>
                    {r.permission_code && (
                      <div className="font-mono text-[11px] text-ink-muted">{r.permission_code}</div>
                    )}
                  </div>
                  <RequestStatusBadge status={r.status} />
                </div>

                <Separator className="bg-hairline/60" />

                <div className="flex items-center justify-between text-xs text-ink-secondary font-mono">
                  <span className="flex items-center gap-1.5">
                    <Calendar className="size-3.5 text-ink-muted" />
                    {r.request_date}
                  </span>
                  <span>{r.start_time} – {r.end_time}</span>
                </div>

                <p className="text-xs text-ink">{r.purpose}</p>

                {r.endorser_name && (
                  <p className="text-[11px] text-ink-muted">Endorser: {r.endorser_name}</p>
                )}

                {(r.custodian_remark || r.endorser_remark) && (
                  <p className="text-[11px] text-ink-muted italic">
                    Remark: {r.custodian_remark ?? r.endorser_remark}
                  </p>
                )}

                {(r.status === 'APPROVED' || canCancel(r)) && (
                  <>
                    <Separator className="bg-hairline/60" />
                    <div className="flex items-center justify-end gap-2">
                      {r.status === 'APPROVED' && (
                        <Button size="sm" variant="subtle" className="min-h-10 text-xs gap-1.5" onClick={() => setSlipId(r.id)}>
                          <FileText className="size-3.5" />
                          Permission Slip
                        </Button>
                      )}
                      {canCancel(r) && (
                        <Button
                          size="sm"
                          variant="ghost"
                          className="min-h-10 text-xs text-ink-muted hover:text-status-red-text"
                          onClick={() => setCancelTarget(r)}
                        >
                          Cancel
                        </Button>
                      )}
                    </div>
                  </>
                )}
              </Card>
            ))}
          </div>
        )}

        {modals}
      </div>
    );
  }

  // Staff Desktop View (Instructor & Custodian — matches DataTable + Tabs pattern)
  return (
    <div className="space-y-6 max-w-7xl mx-auto font-sans">
      <PageHeader
        title="Room Use Requests"
        description={
          role === 'INSTRUCTOR'
            ? 'Endorse student room requests or submit your own laboratory requests directly to the custodian.'
            : 'Review pending room use requests, issue digitally stamped permission slips, and inspect kiosk entry/exit logs.'
        }
        actions={
          role === 'INSTRUCTOR' ? (
            <Button variant="primary" onClick={() => setCreateOpen(true)} className="text-xs gap-2">
              <Plus className="w-3.5 h-3.5" />
              New Request
            </Button>
          ) : undefined
        }
      />

      <Tabs
        value={tab}
        onValueChange={(v) => {
          setTab(v as typeof tab);
          st.reset();
        }}
      >
        <TabsList>
          <TabsTrigger value="queue" className="gap-1.5">
            {role === 'INSTRUCTOR' ? 'Pending Endorsements' : 'Pending Approval'}
            {tab === 'queue' && total > 0 && (
              <Badge variant="secondary" className="h-4 px-1.5 text-[10px] font-mono">
                {total}
              </Badge>
            )}
          </TabsTrigger>
          <TabsTrigger value={role === 'INSTRUCTOR' ? 'mine' : 'all'}>
            {role === 'INSTRUCTOR' ? 'My Requests' : 'All Requests'}
          </TabsTrigger>
        </TabsList>
      </Tabs>

      <DataTable
        tableId="room-use-requests"
        getRowId={(r) => r.id}
        columns={columns}
        data={items}
        total={total}
        server={st}
        isLoading={listQuery.isLoading}
        isFetching={listQuery.isFetching}
        error={listQuery.isError ? errorMessage(listQuery.error) : null}
        facets={
          tab !== 'queue'
            ? [
                {
                  columnId: 'status',
                  title: 'Status',
                  options: (Object.keys(STATUS_META) as RoomRequestStatus[]).map((s) => ({
                    value: s,
                    label: STATUS_META[s].label,
                  })),
                },
              ]
            : undefined
        }
        empty={
          <Empty>
            <EmptyHeader>
              <EmptyMedia variant="icon"><Building2 className="size-4" /></EmptyMedia>
              <EmptyTitle>
                {tab === 'queue'
                  ? role === 'INSTRUCTOR'
                    ? 'No pending endorsements'
                    : 'No requests awaiting approval'
                  : 'No room use requests found'}
              </EmptyTitle>
              <EmptyDescription>
                {tab === 'queue'
                  ? 'Requests assigned for your review will appear here.'
                  : 'Submitted room use requests will appear here.'}
              </EmptyDescription>
            </EmptyHeader>
          </Empty>
        }
      />

      {modals}
    </div>
  );
};
