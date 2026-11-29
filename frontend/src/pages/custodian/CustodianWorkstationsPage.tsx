import React, { useState } from 'react';
import { QRCodeSVG } from 'qrcode.react';
import { useLab } from '@/lib/lab';
import { errorMessage } from '@/lib/api';
import { useBulkRotateWorkstations, useCreateWorkstations, useDeleteWorkstation, useSessions, useUpdateWorkstation, useWorkstations } from '@/lib/queries';
import { Button } from '@/components/ui/button';
import { PageHeader } from '@/components/app/page-header';
import { StatusBadge } from '@/components/app/status-badge';
import { FilterChip } from '@/components/app/filter-chip';
import { Card } from '@/components/ui/card';
import { TablePagination } from '@/components/app/table-pagination';
import { Input } from '@/components/ui/input';
import { Field, FieldLabel } from '@/components/ui/field';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { SlideOverDrawer } from '@/components/app/slide-over-drawer';
import { Modal } from '@/components/app/modal';
import { ShowQrModal } from '@/components/app/show-qr-modal';
import { WorkstationSelector } from '@/components/app/workstation-selector';
import { generateWorkstationStickerPdf, type PaperSize } from '@/lib/sticker-pdf';
import { Alert, AlertDescription } from '../../components/ui/alert';
import { Tooltip, TooltipTrigger, TooltipContent } from '../../components/ui/tooltip';
import {
  Empty,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
  EmptyDescription,
} from '../../components/ui/empty';
import { Spinner } from '@/components/ui/spinner';
import { ConfirmDialog, useDiscardGuard } from '@/components/app/confirm-dialog';
import { useDirty } from '@/lib/useDirty';
import { Tip } from '@/components/app/tip';
import { GridSkeleton, CardListSkeleton } from '@/components/app/skeletons';
import { copyText } from '@/lib/copy';
import { toast } from 'sonner';
import type { Workstation, PcStatus } from '@/types/api';
import {
  Download,
  RotateCw,
  Wrench,
  History,
  QrCode,
  Copy,
  Check,
  UserCheck,
  Plus,
  Pencil,
  Trash2,
  MoreHorizontal,
  Building2,
  AlertTriangle,
  CheckCircle2,
} from 'lucide-react';
import { useNavigate } from 'react-router';
import { cn } from '../../lib/utils';

export const CustodianWorkstationsPage: React.FC = () => {
  const { currentLab } = useLab();
  const navigate = useNavigate();
  if (!currentLab)
    return (
      <Empty className="py-12">
        <EmptyMedia><Building2 className="w-8 h-8 text-ink-muted/50" /></EmptyMedia>
        <EmptyHeader>
          <EmptyTitle className="font-semibold text-ink text-sm">No laboratory yet</EmptyTitle>
          <EmptyDescription className="text-xs text-ink-muted">PCs belong to a laboratory. Add one first.</EmptyDescription>
        </EmptyHeader>
        <Button variant="primary" size="sm" className="text-xs" onClick={() => navigate('/custodian')}>Add a laboratory</Button>
      </Empty>
    );
  return <WorkstationsView lab={currentLab} />;
};

/** Most PCs one Add Workstation submit can create (matches the API limit). */
const MAX_ADD = 100;

const WorkstationsView: React.FC<{ lab: { id: string; room_name: string } }> = ({ lab: currentLab }) => {
  const wsQuery = useWorkstations({ lab_id: currentLab.id, limit: 200 });
  const createWs = useCreateWorkstations();
  const updateWs = useUpdateWorkstation();
  const bulkRotateWs = useBulkRotateWorkstations();
  const deleteWs = useDeleteWorkstation();

  const [statusFilter, setStatusFilter] = useState<'ALL' | PcStatus>('ALL');
  const [selectedWorkstation, setSelectedWorkstation] = useState<Workstation | null>(null);
  const [isHistoryDrawerOpen, setIsHistoryDrawerOpen] = useState(false);
  const [isPdfModalOpen, setIsPdfModalOpen] = useState(false);
  const [pdfPaper, setPdfPaper] = useState<PaperSize>('a4');
  const [pdfMode, setPdfMode] = useState<'all' | 'selected'>('all');
  const [selectedPcIds, setSelectedPcIds] = useState<string[]>([]);
  const [isBulkRotateOpen, setIsBulkRotateOpen] = useState(false);
  const [rotateMode, setRotateMode] = useState<'all' | 'selected'>('all');
  const [rotateSelectedIds, setRotateSelectedIds] = useState<string[]>([]);
  const [rotateAck, setRotateAck] = useState(false);
  const [rotatedIds, setRotatedIds] = useState<string[] | null>(null);
  const [qrTarget, setQrTarget] = useState<Workstation | null>(null);
  const [copiedToken, setCopiedToken] = useState<string | null>(null);
  const [rotateTarget, setRotateTarget] = useState<Workstation | null>(null);

  // Workstations in current lab
  const labWorkstations = wsQuery.data?.items ?? [];

  // Add / renumber form and delete confirmation
  // `count` only applies when adding (ws === null): adds PCs value..value+count-1 in one go.
  const [pcForm, setPcForm] = useState<{ ws: Workstation | null; value: string; count: string } | null>(null);
  const [pcFormError, setPcFormError] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<Workstation | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const pcGuard = useDiscardGuard(useDirty(pcForm !== null, [pcForm?.value, pcForm?.count]), () => setPcForm(null));

  const openAddForm = () => {
    const next = labWorkstations.reduce((max, w) => Math.max(max, w.pc_number), 0) + 1;
    setPcFormError(null);
    setPcForm({ ws: null, value: String(next), count: '1' });
  };
  const openRenumberForm = (ws: Workstation) => {
    setPcFormError(null);
    setPcForm({ ws, value: String(ws.pc_number), count: '1' });
  };
  const pcLabel = (n: number) => `PC-${String(n).padStart(2, '0')}`;
  // Add form: the planned range and any numbers already used in this lab (checked again on the server).
  const addStart = Number(pcForm?.value);
  const addCount = Number(pcForm?.count);
  const addLast = addStart + addCount - 1;
  const addValid =
    pcForm !== null && pcForm.ws === null && Number.isInteger(addStart) && addStart >= 1 && Number.isInteger(addCount) && addCount >= 1 && addCount <= MAX_ADD && addLast <= 9999;
  const usedNumbers = new Set(labWorkstations.map((w) => w.pc_number));
  const addTaken = addValid ? Array.from({ length: addCount }, (_, i) => addStart + i).filter((n) => usedNumbers.has(n)) : [];
  const nextFree = labWorkstations.reduce((max, w) => Math.max(max, w.pc_number), 0) + 1;

  const handleSubmitPcForm = (e: React.FormEvent) => {
    e.preventDefault();
    if (!pcForm) return;
    const num = Number(pcForm.value);
    const ws = pcForm.ws;
    const onError = (err: unknown) => setPcFormError(errorMessage(err));
    if (ws) {
      updateWs.mutate(
        { id: ws.id, pc_number: num },
        { onSuccess: () => { toast.success(`Renumbered to ${pcLabel(num)}`); setPcForm(null); }, onError },
      );
      return;
    }
    if (!addValid || addTaken.length) return;
    createWs.mutate(
      { lab_id: currentLab.id, start: addStart, count: addCount },
      {
        onSuccess: () => {
          toast.success(addCount === 1 ? `Added ${pcLabel(addStart)}` : `Added ${addCount} PCs: ${pcLabel(addStart)} to ${pcLabel(addLast)}`);
          setPcForm(null);
        },
        onError,
      },
    );
  };
  const handleConfirmDelete = () => {
    if (!deleteTarget) return;
    const target = deleteTarget;
    deleteWs.mutate(target.id, {
      onSuccess: () => {
        toast.success(`Deleted PC-${String(target.pc_number).padStart(2, '0')}`);
        setDeleteTarget(null);
      },
      onError: (err) => {
        setDeleteError(errorMessage(err));
        toast.error(errorMessage(err));
      },
    });
  };

  // Filtered workstations
  const filteredWorkstations = labWorkstations.filter((ws) => {
    if (statusFilter !== 'ALL' && ws.status !== statusFilter) return false;
    return true;
  });

  // History sessions for a specific workstation
  const [page, setPage] = useState(1);
  const PAGE_SIZE = 10;
  const historyQuery = useSessions(
    { workstation_id: selectedWorkstation?.id, limit: PAGE_SIZE, offset: (page - 1) * PAGE_SIZE },
    { enabled: isHistoryDrawerOpen && Boolean(selectedWorkstation) },
  );
  const pageItems = historyQuery.data?.items ?? [];
  const total = historyQuery.data?.total ?? 0;
  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const from = total === 0 ? 0 : (page - 1) * PAGE_SIZE + 1;
  const to = Math.min(total, page * PAGE_SIZE);

  const handleCopyToken = async (token?: string) => {
    if (!token) return;
    if (!(await copyText(token, 'Workstation QR token copied to clipboard'))) return;
    setCopiedToken(token);
    setTimeout(() => setCopiedToken(null), 2000);
  };

  const handleOpenHistoryDrawer = (ws: Workstation) => {
    setSelectedWorkstation(ws);
    setPage(1);
    setIsHistoryDrawerOpen(true);
  };

  const handleToggleMaint = (ws: Workstation) => {
    if (ws.status === 'OCCUPIED') return;
    const status = ws.status === 'MAINTENANCE' ? 'AVAILABLE' : 'MAINTENANCE';
    updateWs.mutate(
      { id: ws.id, status },
      {
        onSuccess: () => toast.success(`PC-${ws.pc_number} status set to ${status === 'AVAILABLE' ? 'Available' : 'Maintenance'}`),
        onError: (err) => toast.error(errorMessage(err)),
      },
    );
  };

  const handleRotateQr = (ws: Workstation) => {
    updateWs.mutate(
      { id: ws.id, regenerate_qr: true },
      {
        onSuccess: () => { setRotateTarget(null); toast.success(`Rotated security QR token for PC-${ws.pc_number}`); },
        onError: (err) => { setRotateTarget(null); toast.error(errorMessage(err)); },
      },
    );
  };

  // Status counts
  const availableCount = labWorkstations.filter((w) => w.status === 'AVAILABLE').length;
  const occupiedCount = labWorkstations.filter((w) => w.status === 'OCCUPIED').length;
  const maintenanceCount = labWorkstations.filter((w) => w.status === 'MAINTENANCE').length;

  if (wsQuery.isPending) return <GridSkeleton cells={8} />;
  if (wsQuery.isError)
    return (
      <Alert variant="destructive" className="py-2 px-3">
        <AlertDescription className="text-xs">{errorMessage(wsQuery.error)}</AlertDescription>
      </Alert>
    );

  return (
    <div className="space-y-6 max-w-7xl mx-auto font-sans">
      <PageHeader
        title="Workstations & Static QR Fleet"
        description="Manage terminal maintenance states, rotate security QR tokens, and print laboratory sticker sheets."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Tip label={labWorkstations.length === 0 ? 'Add a workstation first' : undefined} wrap>
            <Button
              variant="subtle"
              disabled={labWorkstations.length === 0}
              onClick={() => {
                setRotateMode('all');
                setRotateSelectedIds(labWorkstations.map((ws) => ws.id));
                setRotateAck(false);
                setRotatedIds(null);
                setIsBulkRotateOpen(true);
              }}
              className="text-xs gap-2 cursor-pointer"
            >
              <RotateCw className="w-3.5 h-3.5" />
              Rotate QR
            </Button>
            </Tip>
            <Button
              variant="primary"
              onClick={() => {
                setPdfMode('all');
                setSelectedPcIds(labWorkstations.filter((ws) => ws.qr_token).map((ws) => ws.id));
                setIsPdfModalOpen(true);
              }}
              className="text-xs gap-2 shadow-xs cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              Download Sticker PDF
            </Button>
          </div>
        }
      />

      {/* Metric Counters & Filters */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <FilterChip
            active={statusFilter === 'ALL'}
            onClick={() => setStatusFilter('ALL')}
            count={labWorkstations.length}
          >
            All Workstations
          </FilterChip>
          <FilterChip
            active={statusFilter === 'AVAILABLE'}
            onClick={() => setStatusFilter('AVAILABLE')}
            count={availableCount}
          >
            Available
          </FilterChip>
          <FilterChip
            active={statusFilter === 'OCCUPIED'}
            onClick={() => setStatusFilter('OCCUPIED')}
            count={occupiedCount}
          >
            Occupied
          </FilterChip>
          <FilterChip
            active={statusFilter === 'MAINTENANCE'}
            onClick={() => setStatusFilter('MAINTENANCE')}
            count={maintenanceCount}
          >
            Maintenance
          </FilterChip>
        </div>

        <span className="text-xs text-ink-muted">
          Showing {filteredWorkstations.length} of {labWorkstations.length} terminals in {currentLab.room_name}
        </span>
      </div>

      {/* Workstation Fleet Grid */}
      {filteredWorkstations.length === 0 && (
        <Empty className="py-12">
          <EmptyMedia>
            <QrCode className="w-8 h-8 text-ink-muted/50" />
          </EmptyMedia>
          <EmptyHeader>
            <EmptyTitle className="font-semibold text-ink text-sm">No workstations to show</EmptyTitle>
            <EmptyDescription className="text-xs text-ink-muted">
              {labWorkstations.length === 0 ? 'Add the first PC for this laboratory.' : 'No terminals match the selected filter.'}
            </EmptyDescription>
          </EmptyHeader>
          {labWorkstations.length === 0 && (
            <Button variant="primary" size="sm" onClick={openAddForm} className="text-xs gap-2">
              <Plus className="w-3.5 h-3.5" />
              Add Workstation
            </Button>
          )}
        </Empty>
      )}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4 gap-3.5">
        {filteredWorkstations.map((ws) => {
          const isOccupied = ws.status === 'OCCUPIED';
          const isMaintenance = ws.status === 'MAINTENANCE';

          return (
            <Card
              key={ws.id}
              className={cn(
                'border transition-all duration-150 p-4 shadow-xs relative',
                isOccupied
                  ? 'border-status-blue-dot/30 bg-status-blue-bg/15'
                  : isMaintenance
                  ? 'border-hairline bg-surface-low opacity-80'
                  : 'border-outline hover:border-status-teal-dot',
              )}
            >
              {/* Top Row: PC Number & Status */}
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <div className="w-8 h-8 rounded-lg bg-navy text-white flex items-center justify-center font-mono font-bold text-xs">
                    {ws.pc_number.toString().padStart(2, '0')}
                  </div>
                  <div>
                    <span className="font-display font-semibold text-xs text-ink block">
                      PC-{ws.pc_number.toString().padStart(2, '0')}
                    </span>
                    <span className="text-xs text-ink-muted">
                      {isOccupied ? 'In Session' : isMaintenance ? 'Inactive' : 'Vacant'}
                    </span>
                  </div>
                </div>
                <div className="flex items-center gap-1">
                  <StatusBadge status={ws.status} size="sm" />
                  <DropdownMenu>
                    <Tip label="Manage PC">
                    <DropdownMenuTrigger
                      render={
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon-sm"
                          aria-label={`Manage PC-${ws.pc_number}`}
                        />
                      }
                    >
                      <MoreHorizontal className="w-4 h-4" />
                    </DropdownMenuTrigger>
                    </Tip>
                    <DropdownMenuContent align="end">
                      <DropdownMenuItem onClick={() => openRenumberForm(ws)}>
                        <Pencil className="w-3.5 h-3.5" />
                        Change PC number
                      </DropdownMenuItem>
                      <DropdownMenuItem
                        variant="destructive"
                        onClick={() => {
                          setDeleteError(null);
                          setDeleteTarget(ws);
                        }}
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        Delete
                      </DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenu>
                </div>
              </div>

              {/* QR Token Preview with Copy */}
              <div className="p-2 rounded-lg bg-surface border border-hairline flex items-center justify-between text-xs font-mono text-ink-secondary">
                <div className="flex items-center gap-1.5 truncate max-w-[170px]">
                  <QrCode className="w-3.5 h-3.5 text-action shrink-0" />
                  <span className="truncate text-ink-muted">{ws.qr_token ?? ''}</span>
                </div>
                <Tooltip>
                  <TooltipTrigger
                    render={
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon-sm"
                        aria-label={`Copy QR token of PC-${ws.pc_number}`}
                        onClick={() => handleCopyToken(ws.qr_token)}
                      />
                    }
                  >
                    {copiedToken === ws.qr_token ? (
                      <Check className="w-3 h-3 text-status-teal-dot" />
                    ) : (
                      <Copy className="w-3 h-3" />
                    )}
                  </TooltipTrigger>
                  <TooltipContent className="text-xs">
                    Copy QR Token
                  </TooltipContent>
                </Tooltip>
              </div>

              <div className="text-xs min-h-[22px]">
                {isOccupied ? (
                  <span className="text-status-blue-text font-medium">In session</span>
                ) : isMaintenance ? (
                  <span className="text-xs text-ink-muted italic">Marked for inspection</span>
                ) : (
                  <span className="text-xs text-status-teal-text">Ready for claim</span>
                )}
              </div>

              {/* Action Buttons */}
              <div className="grid grid-cols-2 gap-1.5 pt-2 border-t border-hairline text-xs font-mono">
                {/* Show QR */}
                <Tooltip>
                  <TooltipTrigger
                    render={
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={!ws.qr_token}
                        onClick={() => setQrTarget(ws)}
                        className="p-1.5 rounded-lg border border-outline bg-surface text-ink-secondary hover:bg-surface-low hover:text-ink flex items-center justify-center gap-1 text-xs transition-colors cursor-pointer select-none"
                      />
                    }
                  >
                    <QrCode className="w-3 h-3" />
                    <span>Show QR</span>
                  </TooltipTrigger>
                  <TooltipContent className="text-xs">
                    Show Scannable QR Code
                  </TooltipContent>
                </Tooltip>

                {/* Toggle Maintenance */}
                <Tooltip>
                  <TooltipTrigger
                    render={
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={isOccupied || updateWs.isPending}
                        onClick={() => handleToggleMaint(ws)}
                        className={cn(
                          'p-1.5 rounded-lg border flex items-center justify-center gap-1 text-xs transition-colors cursor-pointer select-none',
                          isMaintenance
                            ? 'bg-status-teal-bg text-status-teal-text border-status-teal-dot/30 hover:bg-status-teal-bg/80'
                            : 'bg-surface text-ink-secondary border-outline hover:bg-surface-low hover:text-ink disabled:opacity-40 disabled:pointer-events-none',
                        )}
                      />
                    }
                  >
                    <Wrench className="w-3 h-3" />
                    <span>{isMaintenance ? 'Clear' : 'Maint'}</span>
                  </TooltipTrigger>
                  <TooltipContent className="text-xs">
                    {isOccupied
                      ? 'Cannot toggle maintenance while PC is occupied'
                      : isMaintenance
                      ? 'Set terminal Available'
                      : 'Mark terminal Maintenance'}
                  </TooltipContent>
                </Tooltip>

                {/* Rotate Token */}
                <Tooltip>
                  <TooltipTrigger
                    render={
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={updateWs.isPending}
                        onClick={() => setRotateTarget(ws)}
                        className="p-1.5 rounded-lg border border-outline bg-surface text-ink-secondary hover:bg-surface-low hover:text-ink flex items-center justify-center gap-1 text-xs transition-colors cursor-pointer select-none"
                      />
                    }
                  >
                    <RotateCw className="w-3 h-3" />
                    <span>Rotate</span>
                  </TooltipTrigger>
                  <TooltipContent className="text-xs">
                    Rotate Security QR Token
                  </TooltipContent>
                </Tooltip>

                {/* Accountability Audit Drawer */}
                <Tooltip>
                  <TooltipTrigger
                    render={
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => handleOpenHistoryDrawer(ws)}
                        className="p-1.5 rounded-lg border border-outline bg-surface text-ink-secondary hover:bg-surface-low hover:text-ink flex items-center justify-center gap-1 text-xs transition-colors cursor-pointer select-none"
                      />
                    }
                  >
                    <History className="w-3 h-3" />
                    <span>Audit</span>
                  </TooltipTrigger>
                  <TooltipContent className="text-xs">
                    Accountability Trail (Who used it last?)
                  </TooltipContent>
                </Tooltip>
              </div>
            </Card>
          );
        })}
        {labWorkstations.length > 0 && statusFilter === 'ALL' && (
          <button
            type="button"
            onClick={openAddForm}
            className="min-h-32 flex flex-col items-center justify-center gap-2 rounded-xl border-2 border-dashed border-outline text-ink-muted hover:border-action hover:text-action hover:bg-action/5 transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-action"
          >
            <Plus className="w-5 h-5" />
            <span className="text-xs font-semibold">Add Workstation</span>
          </button>
        )}
      </div>

      {/* "Who Used It Last" Accountability Drawer (FR-08) */}
      <SlideOverDrawer
        isOpen={isHistoryDrawerOpen}
        onClose={() => setIsHistoryDrawerOpen(false)}
        title={
          selectedWorkstation
            ? `PC-${selectedWorkstation.pc_number.toString().padStart(2, '0')} Accountability Trail`
            : 'Workstation Audit'
        }
        subtitle="Hardware traceability & student session history"
      >
        <div className="space-y-5 text-sm font-sans">
          {selectedWorkstation?.qr_token && (
            <div className="p-4 bg-surface-low rounded-xl border border-hairline flex items-center justify-between">
              <div className="flex items-center gap-3">
                <div className="w-12 h-12 bg-surface border border-hairline rounded-xl flex items-center justify-center p-1.5 shadow-xs">
                  <QRCodeSVG value={selectedWorkstation.qr_token} size={36} />
                </div>
                <div>
                  <div className="font-display font-semibold text-sm text-ink">
                    PC-{selectedWorkstation.pc_number.toString().padStart(2, '0')}
                  </div>
                  <div className="text-xs font-mono text-ink-muted">
                    Token: {selectedWorkstation.qr_token.slice(0, 24)}...
                  </div>
                </div>
              </div>
              <StatusBadge status={selectedWorkstation.status} />
            </div>
          )}

          {/* Session History List */}
          <div className="space-y-3">
            <div className="flex items-center justify-between text-xs text-ink-muted uppercase tracking-wider font-semibold">
              <span>Chronological Student History</span>
              <span>{total} total sessions</span>
            </div>

            {historyQuery.isError ? (
              <Alert variant="destructive" className="py-2 px-3">
                <AlertDescription className="text-xs">{errorMessage(historyQuery.error)}</AlertDescription>
              </Alert>
            ) : historyQuery.isPending ? (
              <CardListSkeleton rows={3} />
            ) : total === 0 ? (
              <div className="p-8 text-center text-xs text-ink-muted rounded-xl bg-surface border border-hairline">
                <Empty>
                  <EmptyMedia>
                    <UserCheck className="w-8 h-8 text-ink-muted/50" />
                  </EmptyMedia>
                  <EmptyHeader>
                    <EmptyTitle className="font-semibold text-ink text-sm">No Session History</EmptyTitle>
                    <EmptyDescription className="text-xs text-ink-muted">
                      No past student sessions recorded for this terminal.
                    </EmptyDescription>
                  </EmptyHeader>
                </Empty>
              </div>
            ) : (
              pageItems.map((sess, idx) => (
                <div
                  key={sess.id}
                  className="p-3.5 bg-surface rounded-xl border border-hairline space-y-2 shadow-xs"
                >
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-xs text-ink flex items-center gap-1.5">
                      {page === 1 && idx === 0 && (
                        <span className="text-xs font-mono bg-status-blue-bg text-status-blue-text px-1.5 py-0.2 rounded font-semibold">
                          LAST USER
                        </span>
                      )}
                      {sess.full_name}
                    </span>
                    <StatusBadge status={sess.status} size="sm" />
                  </div>

                  <div className="grid grid-cols-2 gap-2 text-xs font-mono text-ink-secondary pt-1 border-t border-hairline/60">
                    <div>
                      <span className="text-ink-muted block text-xs">Student ID</span>
                      <span>{sess.student_id || 'N/A'}</span>
                    </div>
                    <div>
                      <span className="text-ink-muted block text-xs">Date</span>
                      <span>{new Date(sess.time_in).toLocaleDateString()}</span>
                    </div>
                  </div>

                  <div className="text-xs font-mono text-ink-muted flex items-center justify-between pt-1">
                    <span>In: {new Date(sess.time_in).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}</span>
                    <span>
                      Out:{' '}
                      {sess.time_out
                        ? new Date(sess.time_out).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
                        : 'Active / Unverified'}
                    </span>
                  </div>

                  {sess.review_status !== 'NONE' && (
                    <div className="text-xs font-mono text-status-red-text pt-1 border-t border-hairline/60 flex items-center justify-between">
                      <span>Review</span>
                      <StatusBadge status={sess.review_status} size="sm" />
                    </div>
                  )}
                </div>
              ))
            )}
            {total > 0 && (
              <TablePagination
                compact
                page={page}
                totalPages={totalPages}
                total={total}
                from={from}
                to={to}
                onPageChange={setPage}
              />
            )}
          </div>
        </div>
      </SlideOverDrawer>

      {/* Printable Static QR Sticker Sheet Modal (qrcode.react) */}
      <Modal
        isOpen={pcForm !== null}
        onClose={pcGuard.requestClose}
        title={pcForm?.ws ? `Change number for PC-${String(pcForm.ws.pc_number).padStart(2, '0')}` : 'Add Workstation'}
        subtitle={pcForm?.ws ? 'The QR sticker stays valid. Only the label changes.' : 'Add one PC or a numbered run of PCs. Each gets its own QR token.'}
        maxWidth="sm:max-w-sm"
      >
        {pcGuard.dialog}
        <form onSubmit={handleSubmitPcForm} className="space-y-4">
          <div className={cn('grid gap-3', !pcForm?.ws && 'grid-cols-2')}>
            <Field className="gap-1">
              <FieldLabel htmlFor="pc-number" className="text-xs font-medium text-ink-secondary">
                {pcForm?.ws ? 'PC number' : 'Starting PC number'}
              </FieldLabel>
              <Input
                id="pc-number"
                type="number"
                min={1}
                max={9999}
                step={1}
                autoFocus
                value={pcForm?.value ?? ''}
                onChange={(e) => setPcForm((f) => (f ? { ...f, value: e.target.value } : f))}
                className="w-full h-8 px-2.5 text-xs bg-surface border-outline rounded-lg text-ink font-mono tabular-nums"
              />
            </Field>
            {!pcForm?.ws && (
              <Field className="gap-1">
                <FieldLabel htmlFor="pc-count" className="text-xs font-medium text-ink-secondary">
                  How many PCs
                </FieldLabel>
                <Input
                  id="pc-count"
                  type="number"
                  min={1}
                  max={MAX_ADD}
                  step={1}
                  value={pcForm?.count ?? ''}
                  onChange={(e) => setPcForm((f) => (f ? { ...f, count: e.target.value } : f))}
                  className="w-full h-8 px-2.5 text-xs bg-surface border-outline rounded-lg text-ink font-mono tabular-nums"
                />
              </Field>
            )}
          </div>

          {!pcForm?.ws && (
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[11px] text-ink-muted mr-0.5">Quick:</span>
              {[1, 5, 10, 20, 30].map((n) => (
                <button
                  key={n}
                  type="button"
                  onClick={() => setPcForm((f) => (f ? { ...f, count: String(n) } : f))}
                  className={cn(
                    'h-6 px-2 rounded-md border text-[11px] font-mono tabular-nums cursor-pointer transition-colors',
                    pcForm?.count === String(n)
                      ? 'border-action bg-status-blue-bg text-status-blue-text'
                      : 'border-hairline bg-surface text-ink-secondary hover:bg-surface-low',
                  )}
                >
                  {n}
                </button>
              ))}
            </div>
          )}

          {!pcForm?.ws &&
            (addValid ? (
              addTaken.length ? (
                <Alert variant="destructive" className="py-2 px-3">
                  <AlertDescription className="text-xs space-y-1.5">
                    <div>
                      Already in {currentLab.room_name}: {addTaken.slice(0, 8).map(pcLabel).join(', ')}
                      {addTaken.length > 8 ? ` +${addTaken.length - 8} more` : ''}. Nothing will be added.
                    </div>
                    <button
                      type="button"
                      className="underline font-medium cursor-pointer"
                      onClick={() => setPcForm((f) => (f ? { ...f, value: String(nextFree) } : f))}
                    >
                      Start at {pcLabel(nextFree)} instead
                    </button>
                  </AlertDescription>
                </Alert>
              ) : (
                <div className="px-3 py-2 rounded-lg bg-surface-low border border-hairline text-xs text-ink-secondary">
                  {addCount === 1 ? (
                    <>Adds <span className="font-mono font-semibold text-ink">{pcLabel(addStart)}</span> to {currentLab.room_name}.</>
                  ) : (
                    <>
                      Adds <span className="font-semibold text-ink">{addCount} PCs</span>,{' '}
                      <span className="font-mono font-semibold text-ink">{pcLabel(addStart)}</span> to{' '}
                      <span className="font-mono font-semibold text-ink">{pcLabel(addLast)}</span>, to {currentLab.room_name}.
                    </>
                  )}{' '}
                  Print their QR stickers afterwards.
                </div>
              )
            ) : (
              <div className="text-[11px] text-ink-muted">
                Enter a starting number of 1 or more and between 1 and {MAX_ADD} PCs (last PC number at most 9999).
              </div>
            ))}

          {pcFormError && (
            <Alert variant="destructive" className="py-2 px-3">
              <AlertDescription className="text-xs">{pcFormError}</AlertDescription>
            </Alert>
          )}
          <div className="flex justify-end gap-2">
            <Button type="button" variant="subtle" size="sm" onClick={pcGuard.requestClose}>
              Cancel
            </Button>
            <Button
              type="submit"
              variant="primary"
              size="sm"
              disabled={createWs.isPending || updateWs.isPending || (!pcForm?.ws && (!addValid || addTaken.length > 0))}
            >
              {pcForm?.ws ? 'Save' : createWs.isPending ? 'Adding…' : addValid && addCount > 1 ? `Add ${addCount} PCs` : 'Add PC'}
            </Button>
          </div>
        </form>
      </Modal>

      <Modal
        isOpen={deleteTarget !== null}
        onClose={() => setDeleteTarget(null)}
        title={`Delete PC-${String(deleteTarget?.pc_number ?? 0).padStart(2, '0')}?`}
        subtitle="This removes the PC and its QR sticker stops working. It cannot be undone."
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
            <Button type="button" variant="danger" size="sm" disabled={deleteWs.isPending} onClick={handleConfirmDelete}>
              {deleteWs.isPending && <Spinner />}
              Delete PC
            </Button>
          </div>
        </div>
      </Modal>

      <ConfirmDialog
        open={rotateTarget !== null}
        onOpenChange={(o) => !o && setRotateTarget(null)}
        title={`Rotate QR token for PC-${String(rotateTarget?.pc_number ?? 0).padStart(2, '0')}?`}
        description="The printed QR sticker on this PC stops working immediately. Print and attach a new one afterwards."
        confirmLabel="Rotate token"
        destructive
        pending={updateWs.isPending}
        onConfirm={() => rotateTarget && handleRotateQr(rotateTarget)}
      />

      <Modal
        isOpen={isPdfModalOpen}
        onClose={() => setIsPdfModalOpen(false)}
        title="Download Workstation QR Sticker PDF"
        subtitle={`${currentLab.room_name} (${labWorkstations.filter((ws) => ws.qr_token).length} Workstations)`}
        maxWidth="sm:max-w-4xl"
      >
        {(() => {
          const printable = labWorkstations.filter((ws) => ws.qr_token);
          const targetWorkstations =
            pdfMode === 'all'
              ? printable
              : printable.filter((ws) => selectedPcIds.includes(ws.id));

          return (
            <div className="space-y-4">
              <div className="p-3 bg-surface-low rounded-lg border border-hairline flex flex-wrap items-center justify-between gap-3 text-xs">
                <div className="flex flex-wrap items-center gap-3">
                  <label className="flex items-center gap-1.5 text-ink-secondary font-medium">
                    <span>Paper:</span>
                    <select
                      value={pdfPaper}
                      onChange={(e) => setPdfPaper(e.target.value as PaperSize)}
                      className="px-2 py-1 rounded-md border border-outline bg-surface text-ink text-xs"
                    >
                      <option value="a4">A4 (3 × 4 per page)</option>
                      <option value="letter">US Letter (3 × 4 per page)</option>
                    </select>
                  </label>
                  <div className="flex items-center gap-1 rounded-md border border-outline bg-surface p-0.5">
                    <button
                      type="button"
                      onClick={() => setPdfMode('all')}
                      className={cn(
                        'px-2.5 py-1 rounded text-xs font-medium cursor-pointer transition-colors',
                        pdfMode === 'all' ? 'bg-action text-white' : 'text-ink-secondary hover:text-ink',
                      )}
                    >
                      All PCs ({printable.length})
                    </button>
                    <button
                      type="button"
                      onClick={() => setPdfMode('selected')}
                      className={cn(
                        'px-2.5 py-1 rounded text-xs font-medium cursor-pointer transition-colors',
                        pdfMode === 'selected' ? 'bg-action text-white' : 'text-ink-secondary hover:text-ink',
                      )}
                    >
                      Selected ({selectedPcIds.length})
                    </button>
                  </div>
                </div>

                <Tip label={targetWorkstations.length === 0 ? 'Select at least one PC' : undefined} wrap>
                <Button
                  variant="primary"
                  size="sm"
                  disabled={targetWorkstations.length === 0}
                  onClick={() => {
                    generateWorkstationStickerPdf({
                      roomName: currentLab.room_name,
                      workstations: targetWorkstations,
                      paper: pdfPaper,
                    });
                    toast.success(`Downloaded sticker PDF for ${targetWorkstations.length} workstation(s).`);
                  }}
                  className="gap-1.5 text-xs"
                >
                  <Download className="w-3.5 h-3.5" />
                  Download PDF ({targetWorkstations.length})
                </Button>
                </Tip>
              </div>

              {pdfMode === 'selected' && (
                <WorkstationSelector
                  workstations={printable}
                  selectedIds={selectedPcIds}
                  onChange={setSelectedPcIds}
                />
              )}

              <p className="text-xs text-ink-muted">
                Exact 2.5&quot; × 2.5&quot; vector stickers with cut guides, lab name, and PC label (3 × 4 grid per page).{' '}
                <strong className="text-ink-secondary font-medium">
                  Print at 100% / Actual Size (disable &apos;Fit to page&apos;) so stickers stay exactly 2.5&quot; × 2.5&quot;.
                </strong>
              </p>

              {/* Sticker Preview Grid */}
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-4 p-4 bg-white border border-hairline rounded-xl max-h-[52vh] overflow-y-auto">
                {targetWorkstations.map((ws) => (
                  <div
                    key={ws.id}
                    className="p-3.5 border border-dashed border-ink/40 rounded-lg flex flex-col items-center text-center space-y-2 bg-white"
                  >
                    <div className="font-display font-bold text-xs uppercase tracking-tight text-ink truncate max-w-full">
                      {currentLab.room_name}
                    </div>

                    <div className="p-1 bg-white border border-hairline rounded-lg">
                      <QRCodeSVG
                        value={ws.qr_token ?? ''}
                        size={96}
                        level="M"
                        includeMargin={false}
                      />
                    </div>

                    <div className="font-mono font-bold text-sm text-ink">
                      PC-{ws.pc_number.toString().padStart(2, '0')}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          );
        })()}
      </Modal>

      <ShowQrModal
        workstation={qrTarget}
        roomName={currentLab.room_name}
        canCopyToken
        onClose={() => setQrTarget(null)}
      />

      <Modal
        isOpen={isBulkRotateOpen}
        onClose={() => !bulkRotateWs.isPending && setIsBulkRotateOpen(false)}
        title="Bulk Rotate QR Tokens"
        subtitle={`${currentLab.room_name} (${labWorkstations.length} Workstations)`}
        maxWidth="sm:max-w-xl"
      >
        {rotatedIds ? (
          (() => {
            const rotatedPcs = labWorkstations.filter((w) => rotatedIds.includes(w.id));
            return (
              <div className="space-y-4 text-xs">
                <Alert role="status" className="py-3 px-3.5 bg-status-teal-bg/40 border-status-teal-dot/30">
                  <CheckCircle2 className="size-4 text-status-teal-dot shrink-0" />
                  <AlertDescription className="text-xs text-ink space-y-1">
                    <div>
                      Rotated QR tokens for <strong>{rotatedIds.length}</strong> workstation{rotatedIds.length === 1 ? '' : 's'}. Old printed stickers have been invalidated.
                    </div>
                    {rotatedPcs.length > 0 && (
                      <div className="font-mono text-[11px] text-ink-secondary">
                        Updated: {rotatedPcs.slice(0, 8).map((w) => `PC-${String(w.pc_number).padStart(2, '0')}`).join(', ')}
                        {rotatedPcs.length > 8 ? ` +${rotatedPcs.length - 8} more` : ''}
                      </div>
                    )}
                  </AlertDescription>
                </Alert>
                <div className="flex flex-wrap justify-end gap-2">
                  <Button type="button" variant="subtle" size="sm" onClick={() => setIsBulkRotateOpen(false)}>
                    Done
                  </Button>
                  <Button
                    type="button"
                    variant="primary"
                    size="sm"
                    className="gap-1.5"
                    onClick={() => {
                      setSelectedPcIds(rotatedIds);
                      setPdfMode('selected');
                      setIsBulkRotateOpen(false);
                      setIsPdfModalOpen(true);
                    }}
                  >
                    <Download className="w-3.5 h-3.5" />
                    Download New Sticker PDF ({rotatedIds.length})
                  </Button>
                </div>
              </div>
            );
          })()
        ) : (
          (() => {
            const targetList = rotateMode === 'all'
              ? labWorkstations
              : labWorkstations.filter((ws) => rotateSelectedIds.includes(ws.id));
            const targetCount = targetList.length;
            const occupiedTargetCount = targetList.filter((ws) => ws.status === 'OCCUPIED').length;

            return (
              <div className="space-y-4 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-1 rounded-md border border-outline bg-surface p-0.5 w-fit">
                    <button
                      type="button"
                      aria-pressed={rotateMode === 'all'}
                      onClick={() => setRotateMode('all')}
                      className={cn(
                        'px-2.5 py-1 rounded text-xs font-medium cursor-pointer transition-colors focus-visible:outline-2 focus-visible:outline-action',
                        rotateMode === 'all' ? 'bg-action text-white' : 'text-ink-secondary hover:text-ink',
                      )}
                    >
                      All PCs in Lab ({labWorkstations.length})
                    </button>
                    <button
                      type="button"
                      aria-pressed={rotateMode === 'selected'}
                      onClick={() => setRotateMode('selected')}
                      className={cn(
                        'px-2.5 py-1 rounded text-xs font-medium cursor-pointer transition-colors focus-visible:outline-2 focus-visible:outline-action',
                        rotateMode === 'selected' ? 'bg-action text-white' : 'text-ink-secondary hover:text-ink',
                      )}
                    >
                      Selected ({rotateSelectedIds.length})
                    </button>
                  </div>

                  <span className="font-mono text-[11px] text-ink-muted">
                    {targetCount === 0
                      ? 'No workstations selected'
                      : targetCount === labWorkstations.length
                      ? `Target: All ${targetCount} PCs`
                      : `Target: ${targetList.slice(0, 4).map((w) => `PC-${String(w.pc_number).padStart(2, '0')}`).join(', ')}${targetCount > 4 ? ` +${targetCount - 4} more` : ''}`}
                  </span>
                </div>

                {rotateMode === 'selected' && (
                  <WorkstationSelector
                    workstations={labWorkstations}
                    selectedIds={rotateSelectedIds}
                    onChange={setRotateSelectedIds}
                  />
                )}

                <Alert variant="destructive" className="py-2.5 px-3">
                  <AlertTriangle className="size-4 shrink-0" />
                  <AlertDescription className="text-xs space-y-1">
                    <div>
                      Printed QR stickers for the selected workstation(s) will stop working immediately.
                    </div>
                    {occupiedTargetCount > 0 && (
                      <div>
                        {occupiedTargetCount} target PC{occupiedTargetCount === 1 ? ' is' : 's are'} currently occupied — seated students stay connected, and only new scans require updated stickers.
                      </div>
                    )}
                  </AlertDescription>
                </Alert>

                <label className="flex items-start gap-2.5 p-2.5 rounded-lg border border-outline bg-surface-low/60 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={rotateAck}
                    onChange={(e) => setRotateAck(e.target.checked)}
                    className="mt-0.5 accent-status-red-dot size-4 shrink-0"
                  />
                  <span className="text-xs text-ink-secondary leading-snug">
                    I understand the old printed stickers for {targetCount === 1 ? 'this PC' : `these ${targetCount} PCs`} will stop working immediately and must be replaced.
                  </span>
                </label>

                <div className="flex justify-end gap-2 pt-1">
                  <Button
                    type="button"
                    variant="subtle"
                    size="sm"
                    disabled={bulkRotateWs.isPending}
                    onClick={() => setIsBulkRotateOpen(false)}
                  >
                    Cancel
                  </Button>
                  <Button
                    type="button"
                    variant="danger"
                    size="sm"
                    disabled={targetCount === 0 || !rotateAck || bulkRotateWs.isPending}
                    onClick={async () => {
                      try {
                        const res = await bulkRotateWs.mutateAsync({
                          lab_id: currentLab.id,
                          ...(rotateMode === 'selected' ? { workstation_ids: rotateSelectedIds } : {}),
                        });
                        const ids = res.items.map((w) => w.id);
                        setRotatedIds(ids);
                        toast.success(`Rotated QR tokens for ${res.rotated} workstation(s).`);
                      } catch (err) {
                        toast.error(errorMessage(err));
                      }
                    }}
                  >
                    {bulkRotateWs.isPending && <Spinner className="w-3.5 h-3.5 mr-1" />}
                    Rotate {targetCount} QR Token{targetCount === 1 ? '' : 's'}
                  </Button>
                </div>
              </div>
            );
          })()
        )}
      </Modal>
    </div>
  );
};
