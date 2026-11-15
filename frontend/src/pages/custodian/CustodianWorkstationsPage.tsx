import React, { useState } from 'react';
import { QRCodeSVG } from 'qrcode.react';
import { useSmartLabStore } from '../../store/useSmartLabStore';
import { Button, StatusBadge, FilterChip, Card, SlideOverDrawer, Modal } from '../../components/ui/ui';
import { Alert, AlertDescription } from '../../components/ui/alert';
import { Tooltip, TooltipTrigger, TooltipContent } from '../../components/ui/tooltip';
import {
  Empty,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
  EmptyDescription,
} from '../../components/ui/empty';
import { toast } from 'sonner';
import type { Workstation, PCStatus } from '../../types/domain';
import {
  Printer,
  RotateCw,
  Wrench,
  History,
  QrCode,
  CheckCircle2,
  Copy,
  Check,
  UserCheck,
} from 'lucide-react';
import { cn } from '../../lib/utils';

export const CustodianWorkstationsPage: React.FC = () => {
  const {
    state,
    currentLab,
    toggleWorkstationMaintenance,
    rotateWorkstationQr,
  } = useSmartLabStore();

  const [statusFilter, setStatusFilter] = useState<'ALL' | PCStatus>('ALL');
  const [selectedWorkstation, setSelectedWorkstation] = useState<Workstation | null>(null);
  const [isHistoryDrawerOpen, setIsHistoryDrawerOpen] = useState(false);
  const [isPrintModalOpen, setIsPrintModalOpen] = useState(false);
  const [copiedToken, setCopiedToken] = useState<string | null>(null);
  const [actionNotice, setActionNotice] = useState<string | null>(null);

  // Workstations in current lab
  const labWorkstations = state.workstations.filter((w) => w.lab_id === currentLab.id);

  // Filtered workstations
  const filteredWorkstations = labWorkstations.filter((ws) => {
    if (statusFilter !== 'ALL' && ws.status !== statusFilter) return false;
    return true;
  });

  // History sessions for a specific workstation
  const workstationSessions = state.sessions
    .filter((s) => s.workstation_id === selectedWorkstation?.id)
    .sort((a, b) => new Date(b.time_in).getTime() - new Date(a.time_in).getTime());

  const handleCopyToken = (token: string) => {
    navigator.clipboard.writeText(token);
    setCopiedToken(token);
    toast.success('Workstation QR token copied to clipboard');
    setTimeout(() => setCopiedToken(null), 2000);
  };

  const handleOpenHistoryDrawer = (ws: Workstation) => {
    setSelectedWorkstation(ws);
    setIsHistoryDrawerOpen(true);
  };

  const handleToggleMaint = (ws: Workstation) => {
    if (ws.status === 'OCCUPIED') return;
    toggleWorkstationMaintenance(ws.id);
    const next = ws.status === 'MAINTENANCE' ? 'Available' : 'Maintenance';
    const msg = `PC-${ws.pc_number} status set to ${next}`;
    toast.success(msg);
    setActionNotice(msg);
    setTimeout(() => setActionNotice(null), 3000);
  };

  const handleRotateQr = (ws: Workstation) => {
    rotateWorkstationQr(ws.id);
    const msg = `Rotated security QR token for PC-${ws.pc_number}`;
    toast.success(msg);
    setActionNotice(msg);
    setTimeout(() => setActionNotice(null), 3000);
  };

  // Status counts
  const availableCount = labWorkstations.filter((w) => w.status === 'AVAILABLE').length;
  const occupiedCount = labWorkstations.filter((w) => w.status === 'OCCUPIED').length;
  const maintenanceCount = labWorkstations.filter((w) => w.status === 'MAINTENANCE').length;

  return (
    <div className="space-y-6 max-w-7xl mx-auto font-sans">
      {/* Header Bar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-2 border-b border-hairline">
        <div>
          <h1 className="font-display font-bold text-xl text-ink">
            Workstations & Static QR Fleet
          </h1>
          <p className="text-xs text-ink-muted mt-0.5">
            Manage terminal maintenance states, rotate security QR tokens, and print laboratory sticker sheets.
          </p>
        </div>

        <div className="flex items-center gap-2 self-start sm:self-auto">
          <Button
            variant="primary"
            size="md"
            onClick={() => setIsPrintModalOpen(true)}
            className="font-mono text-xs gap-2 shadow-xs cursor-pointer"
          >
            <Printer className="w-3.5 h-3.5" />
            Print Static QR Sheet
          </Button>
        </div>
      </div>

      {actionNotice && (
        <Alert className="border-status-teal-dot/40 bg-status-teal-bg text-status-teal-text">
          <CheckCircle2 className="w-4 h-4 text-status-teal-dot shrink-0" />
          <AlertDescription className="text-xs">{actionNotice}</AlertDescription>
        </Alert>
      )}

      {/* Metric Counters & Filters */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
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

        <span className="text-xs font-mono text-ink-muted">
          Showing {filteredWorkstations.length} of {labWorkstations.length} terminals in {currentLab.room_name}
        </span>
      </div>

      {/* Workstation Fleet Grid */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
        {filteredWorkstations.map((ws) => {
          const isOccupied = ws.status === 'OCCUPIED';
          const isMaintenance = ws.status === 'MAINTENANCE';

          return (
            <Card
              key={ws.id}
              noPadding
              className={cn(
                'border transition-all duration-150 p-4 space-y-3.5 shadow-xs relative',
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
                    <span className="text-[10px] font-mono text-ink-muted">
                      {isOccupied ? 'In Session' : isMaintenance ? 'Inactive' : 'Vacant'}
                    </span>
                  </div>
                </div>
                <StatusBadge status={ws.status} size="sm" />
              </div>

              {/* QR Token Preview with Copy */}
              <div className="p-2 rounded-lg bg-surface border border-hairline flex items-center justify-between text-[11px] font-mono text-ink-secondary">
                <div className="flex items-center gap-1.5 truncate max-w-[170px]">
                  <QrCode className="w-3.5 h-3.5 text-action shrink-0" />
                  <span className="truncate text-ink-muted">{ws.qr_token}</span>
                </div>
                <Tooltip>
                  <TooltipTrigger
                    render={
                      <button
                        type="button"
                        onClick={() => handleCopyToken(ws.qr_token)}
                        className="p-1 text-ink-muted hover:text-ink cursor-pointer rounded"
                      />
                    }
                  >
                    {copiedToken === ws.qr_token ? (
                      <Check className="w-3 h-3 text-status-teal-dot" />
                    ) : (
                      <Copy className="w-3 h-3" />
                    )}
                  </TooltipTrigger>
                  <TooltipContent className="text-[11px] font-mono">
                    Copy QR Token
                  </TooltipContent>
                </Tooltip>
              </div>

              {/* Occupant Detail */}
              <div className="text-xs min-h-[22px]">
                {ws.current_user_name ? (
                  <div className="flex items-center gap-1.5 text-status-blue-text font-medium truncate">
                    <span className="w-2 h-2 rounded-full bg-status-blue-dot shrink-0" />
                    <span className="truncate">{ws.current_user_name}</span>
                  </div>
                ) : isMaintenance ? (
                  <span className="text-[11px] text-ink-muted italic">Marked for inspection</span>
                ) : (
                  <span className="text-[11px] font-mono text-status-teal-text">Ready for claim</span>
                )}
              </div>

              {/* Action Buttons */}
              <div className="grid grid-cols-3 gap-1.5 pt-2 border-t border-hairline text-xs font-mono">
                {/* Toggle Maintenance */}
                <Tooltip>
                  <TooltipTrigger
                    render={
                      <button
                        type="button"
                        disabled={isOccupied}
                        onClick={() => handleToggleMaint(ws)}
                        className={cn(
                          'p-1.5 rounded-lg border flex items-center justify-center gap-1 text-[11px] transition-colors cursor-pointer select-none',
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
                  <TooltipContent className="text-[11px] font-mono">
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
                      <button
                        type="button"
                        onClick={() => handleRotateQr(ws)}
                        className="p-1.5 rounded-lg border border-outline bg-surface text-ink-secondary hover:bg-surface-low hover:text-ink flex items-center justify-center gap-1 text-[11px] transition-colors cursor-pointer select-none"
                      />
                    }
                  >
                    <RotateCw className="w-3 h-3" />
                    <span>Rotate</span>
                  </TooltipTrigger>
                  <TooltipContent className="text-[11px] font-mono">
                    Rotate Security QR Token
                  </TooltipContent>
                </Tooltip>

                {/* Accountability Audit Drawer */}
                <Tooltip>
                  <TooltipTrigger
                    render={
                      <button
                        type="button"
                        onClick={() => handleOpenHistoryDrawer(ws)}
                        className="p-1.5 rounded-lg border border-outline bg-surface text-ink-secondary hover:bg-surface-low hover:text-ink flex items-center justify-center gap-1 text-[11px] transition-colors cursor-pointer select-none"
                      />
                    }
                  >
                    <History className="w-3 h-3" />
                    <span>Audit</span>
                  </TooltipTrigger>
                  <TooltipContent className="text-[11px] font-mono">
                    Accountability Trail (Who used it last?)
                  </TooltipContent>
                </Tooltip>
              </div>
            </Card>
          );
        })}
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
          {selectedWorkstation && (
            <div className="p-4 bg-surface-low rounded-xl border border-hairline flex items-center justify-between">
              <div className="flex items-center gap-3">
                <div className="w-12 h-12 bg-surface border border-hairline rounded-xl flex items-center justify-center p-1.5 shadow-xs">
                  <QRCodeSVG value={selectedWorkstation.qr_token} size={36} />
                </div>
                <div>
                  <div className="font-display font-semibold text-sm text-ink">
                    PC-{selectedWorkstation.pc_number.toString().padStart(2, '0')}
                  </div>
                  <div className="text-[11px] font-mono text-ink-muted">
                    Token: {selectedWorkstation.qr_token.slice(0, 24)}...
                  </div>
                </div>
              </div>
              <StatusBadge status={selectedWorkstation.status} />
            </div>
          )}

          {/* Session History List */}
          <div className="space-y-3">
            <div className="flex items-center justify-between text-xs text-ink-muted font-mono uppercase tracking-wider font-semibold">
              <span>Chronological Student History</span>
              <span>{workstationSessions.length} total sessions</span>
            </div>

            {workstationSessions.length === 0 ? (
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
              workstationSessions.map((sess, idx) => (
                <div
                  key={sess.id}
                  className="p-3.5 bg-surface rounded-xl border border-hairline space-y-2 shadow-xs"
                >
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-xs text-ink flex items-center gap-1.5">
                      {idx === 0 && (
                        <span className="text-[9px] font-mono bg-status-blue-bg text-status-blue-text px-1.5 py-0.2 rounded font-semibold">
                          LAST USER
                        </span>
                      )}
                      {sess.user_name}
                    </span>
                    <StatusBadge status={sess.status} size="sm" />
                  </div>

                  <div className="grid grid-cols-2 gap-2 text-xs font-mono text-ink-secondary pt-1 border-t border-hairline/60">
                    <div>
                      <span className="text-ink-muted block text-[10px]">Student ID</span>
                      <span>{sess.student_id || 'N/A'}</span>
                    </div>
                    <div>
                      <span className="text-ink-muted block text-[10px]">Date</span>
                      <span>{new Date(sess.time_in).toLocaleDateString()}</span>
                    </div>
                  </div>

                  <div className="text-[11px] font-mono text-ink-muted flex items-center justify-between pt-1">
                    <span>In: {new Date(sess.time_in).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>
                    <span>
                      Out:{' '}
                      {sess.time_out
                        ? new Date(sess.time_out).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
                        : 'Active / Unverified'}
                    </span>
                  </div>

                  {sess.is_flagged && (
                    <div className="text-[10px] font-mono text-status-red-text pt-1 border-t border-hairline/60 flex items-center justify-between">
                      <span>Flagged: {sess.flag_reason}</span>
                      <StatusBadge status={sess.review_status} size="sm" />
                    </div>
                  )}
                </div>
              ))
            )}
          </div>
        </div>
      </SlideOverDrawer>

      {/* Printable Static QR Sticker Sheet Modal (qrcode.react) */}
      <Modal
        isOpen={isPrintModalOpen}
        onClose={() => setIsPrintModalOpen(false)}
        title="Print-Ready Static QR Sticker Sheet"
        subtitle={`${currentLab.room_name} (${labWorkstations.length} Workstations)`}
        maxWidth="max-w-4xl"
      >
        <div className="space-y-4">
          <div className="p-3 bg-surface-low rounded-lg text-xs text-ink-secondary flex items-center justify-between no-print">
            <span>
              Formatted for 2.5&quot; x 2.5&quot; physical terminal stickers. Click Print to open the browser print dialog.
            </span>
            <Button
              variant="primary"
              size="sm"
              onClick={() => window.print()}
              className="gap-1.5 font-mono text-xs"
            >
              <Printer className="w-3.5 h-3.5" />
              Print Sticker Sheet
            </Button>
          </div>

          {/* Sticker Grid (Styled for Clean Print Layout) */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 p-4 bg-white border border-hairline rounded-xl printable-sticker-sheet max-h-[60vh] overflow-y-auto">
            {labWorkstations.map((ws) => (
              <div
                key={ws.id}
                className="p-3.5 border-2 border-dashed border-ink/40 rounded-xl flex flex-col items-center text-center space-y-2 bg-white break-inside-avoid"
              >
                <div className="font-display font-bold text-xs uppercase tracking-tight text-ink">
                  {currentLab.room_name.split(' ')[0]}
                </div>

                <div className="p-1 bg-white border border-hairline rounded-lg">
                  <QRCodeSVG
                    value={ws.qr_token}
                    size={100}
                    level="H"
                    includeMargin={false}
                  />
                </div>

                <div className="font-mono font-bold text-sm text-ink">
                  PC-{ws.pc_number.toString().padStart(2, '0')}
                </div>
                <div className="text-[8px] font-mono text-ink-muted truncate max-w-[120px]">
                  {ws.qr_token.slice(0, 20)}
                </div>
              </div>
            ))}
          </div>
        </div>
      </Modal>
    </div>
  );
};
