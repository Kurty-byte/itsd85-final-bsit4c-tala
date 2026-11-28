import React, { useState } from 'react';
import { AlertCircle, Download, Printer, ShieldCheck } from 'lucide-react';
import { errorMessage } from '@/lib/api';
import { useRoomUseRequest } from '@/lib/queries';
import type { SheetPaper } from '@/lib/attendance-sheet-pdf';
import { canIssueSlip, downloadRoomPermissionPdf, printRoomPermissionPdf } from '@/lib/room-permission-pdf';
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { toast } from 'sonner';
import { Modal } from './modal';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Separator } from '@/components/ui/separator';
import { Spinner } from '@/components/ui/spinner';

interface Props {
  requestId: string | null;
  onClose: () => void;
}

const fmt = (iso: string | null) =>
  iso
    ? new Date(iso).toLocaleString(undefined, {
        year: 'numeric',
        month: 'short',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      })
    : '—';

export const RoomPermissionSlipModal: React.FC<Props> = ({ requestId, onClose }) => {
  const detail = useRoomUseRequest(requestId ?? undefined);
  const req = detail.data;
  const [paper, setPaper] = useState<SheetPaper>('long');
  const issuable = req ? canIssueSlip(req) : false;

  return (
    <Modal
      isOpen={Boolean(requestId)}
      onClose={onClose}
      title="Room Use Permission Slip"
      subtitle={req?.permission_code ? `Permission Code: ${req.permission_code}` : 'Documented laboratory access record'}
      maxWidth="sm:max-w-lg"
    >
      {detail.isLoading ? (
        <div className="py-10 flex justify-center"><Spinner className="size-6 text-ink-muted" /></div>
      ) : detail.isError ? (
        <Alert variant="destructive" className="py-2.5 px-3">
          <AlertCircle className="size-4 shrink-0" />
          <AlertDescription className="text-xs">{errorMessage(detail.error)}</AlertDescription>
        </Alert>
      ) : !req ? (
        <p className="text-xs text-ink-muted py-4">Unable to load permission details.</p>
      ) : (
        <div className="space-y-4">
          <Card className="bg-surface-low border border-hairline p-4 space-y-2.5 text-xs shadow-none">
            <div className="flex items-center justify-between gap-2">
              <span className="font-mono font-bold text-ink">{req.permission_code ?? 'PENDING'}</span>
              <Badge variant="outline" className="bg-status-teal-bg text-status-teal-text border-status-teal-border whitespace-nowrap gap-1">
                <ShieldCheck className="size-3" />
                {req.status}
              </Badge>
            </div>
            <Separator className="bg-hairline/70" />
            <div className="grid grid-cols-[120px_1fr] gap-y-1.5 gap-x-2">
              <span className="text-ink-muted">Laboratory</span>
              <span className="font-medium text-ink">{req.room_name}</span>
              <span className="text-ink-muted">Date & Slot</span>
              <span className="font-mono text-ink">{req.request_date} · {req.start_time} – {req.end_time}</span>
              <span className="text-ink-muted">Requester</span>
              <span className="text-ink">
                {req.requester_name} ({req.requester_role}{req.requester_student_id ? ` · ${req.requester_student_id}` : ''})
              </span>
              <span className="text-ink-muted">Purpose</span>
              <span className="text-ink">{req.purpose}</span>
              {req.endorser_name && (
                <>
                  <span className="text-ink-muted">Endorsed By</span>
                  <span className="text-ink">{req.endorser_name} ({fmt(req.endorsed_at)})</span>
                </>
              )}
              <span className="text-ink-muted">Custodian Stamp</span>
              <span className="text-ink font-medium">{req.custodian_name ?? '—'} ({fmt(req.decided_at)})</span>
              {req.custodian_remark && (
                <>
                  <span className="text-ink-muted">Remark</span>
                  <span className="text-ink">{req.custodian_remark}</span>
                </>
              )}
            </div>
          </Card>

          <div className="space-y-1.5">
            <h4 className="text-xs font-semibold text-ink-secondary">Kiosk Entry / Exit Logs</h4>
            {!req.logs?.length ? (
              <p className="text-xs text-ink-muted">No kiosk taps recorded yet for this request.</p>
            ) : (
              <div className="rounded-lg border border-hairline divide-y divide-hairline text-xs bg-surface">
                {req.logs.map((log) => (
                  <div key={log.id} className="px-3 py-2 flex items-center justify-between font-mono">
                    <span>In: {fmt(log.time_in)}</span>
                    <span>Out: {fmt(log.time_out)}</span>
                  </div>
                ))}
              </div>
            )}
          </div>

          {!issuable && (
            <Alert className="py-2.5 px-3">
              <AlertCircle className="size-4 shrink-0" />
              <AlertDescription className="text-xs">Only an approved request has a valid permission slip to print or download.</AlertDescription>
            </Alert>
          )}

          <div className="flex flex-wrap items-center justify-end gap-2 pt-2">
            <Select
              value={paper}
              items={[
                { value: 'long', label: 'Long (8.5 × 13 in)' },
                { value: 'letter', label: 'Letter (8.5 × 11 in)' },
              ]}
              onValueChange={(v) => setPaper(v as SheetPaper)}
              disabled={!issuable}
            >
              <SelectTrigger aria-label="Permission slip paper size" className="w-40 h-8 font-mono text-xs mr-auto">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectGroup>
                  <SelectItem value="long">Long (8.5 × 13 in)</SelectItem>
                  <SelectItem value="letter">Letter (8.5 × 11 in)</SelectItem>
                </SelectGroup>
              </SelectContent>
            </Select>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={!issuable}
              onClick={() => {
                if (!printRoomPermissionPdf(req, paper)) toast.error('Your browser blocked the print window. Allow pop-ups for this site, or use Download PDF.');
              }}
              className="gap-1.5"
            >
              <Printer className="size-3.5" />
              Print
            </Button>
            <Button type="button" variant="primary" size="sm" disabled={!issuable} onClick={() => downloadRoomPermissionPdf(req, paper)} className="gap-1.5">
              <Download className="size-3.5" />
              Download PDF
            </Button>
          </div>
        </div>
      )}
    </Modal>
  );
};
