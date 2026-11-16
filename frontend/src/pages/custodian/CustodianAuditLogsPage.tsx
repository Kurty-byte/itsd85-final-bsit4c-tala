import React, { useState } from 'react';
import { useSmartLabStore } from '../../store/useSmartLabStore';
import { Button, StatusBadge, Card } from '../../components/ui/ui';
import {
  Table,
  TableHeader,
  TableBody,
  TableHead,
  TableRow,
  TableCell,
} from '../../components/ui/table';
import {
  Select,
  SelectTrigger,
  SelectValue,
  SelectContent,
  SelectGroup,
  SelectItem,
} from '../../components/ui/select';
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
import { toast } from 'sonner';
import {
  Search,
  Monitor,
  Download,
  ShieldCheck,
  FileSpreadsheet,
} from 'lucide-react';

export const CustodianAuditLogsPage: React.FC = () => {
  const { state, currentLab } = useSmartLabStore();

  const [selectedWorkstationId, setSelectedWorkstationId] = useState<string>('ALL');
  const [searchQuery, setSearchQuery] = useState('');
  const [now] = useState(() => Date.now());

  // Workstations in current lab
  const labWorkstations = state.workstations.filter((w) => w.lab_id === currentLab.id);

  // Sessions in current lab that claimed a PC
  const auditSessions = state.sessions.filter(
    (s) => s.lab_id === currentLab.id && s.workstation_id,
  );

  const filteredSessions = auditSessions.filter((s) => {
    if (selectedWorkstationId !== 'ALL' && s.workstation_id !== selectedWorkstationId) {
      return false;
    }
    if (searchQuery) {
      const q = searchQuery.toLowerCase();
      const matchName = s.user_name?.toLowerCase().includes(q);
      const matchId = s.student_id?.toLowerCase().includes(q);
      const matchPc = s.pc_number?.toString().includes(q);
      return matchName || matchId || matchPc;
    }
    return true;
  });

  const handleExportAuditCsv = () => {
    const headers = [
      'Session ID',
      'Workstation PC',
      'Student Name',
      'Student ID',
      'Time In',
      'Time Out',
      'Status',
      'Flagged',
      'Flag Reason',
      'Review Status',
    ];

    const rows = filteredSessions.map((s) => [
      `"${s.id}"`,
      `"PC-${s.pc_number?.toString().padStart(2, '0') || 'N/A'}"`,
      `"${s.user_name || 'N/A'}"`,
      `"${s.student_id || 'N/A'}"`,
      `"${new Date(s.time_in).toLocaleString()}"`,
      `"${s.time_out ? new Date(s.time_out).toLocaleString() : 'N/A'}"`,
      `"${s.status}"`,
      s.is_flagged ? 'TRUE' : 'FALSE',
      `"${s.flag_reason || 'NONE'}"`,
      `"${s.review_status}"`,
    ]);

    const csvContent = [headers.join(','), ...rows.map((r) => r.join(','))].join('\n');
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.setAttribute(
      'download',
      `smartlab_hardware_audit_${currentLab.kiosk_id}_${selectedWorkstationId}.csv`,
    );
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
    toast.success('Equipment audit logs exported to CSV!');
  };

  return (
    <div className="space-y-6 max-w-7xl mx-auto font-sans">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-2 border-b border-hairline">
        <div>
          <h1 className="font-display font-bold text-xl text-ink">
            Equipment Accountability Audit Trail
          </h1>
          <p className="text-xs text-ink-muted mt-0.5">
            Cross-terminal historical log to trace hardware damage, missing peripherals, or unauthorized PC usage (FR-08).
          </p>
        </div>

        <Button
          variant="primary"
          size="md"
          onClick={handleExportAuditCsv}
          className="font-mono text-xs gap-2 shadow-xs cursor-pointer self-start sm:self-auto"
        >
          <Download className="w-3.5 h-3.5" />
          Export Audit Log (CSV)
        </Button>
      </div>

      {/* Filter Bar */}
      <div className="p-4 bg-surface rounded-xl border border-hairline shadow-xs space-y-3">
        <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
          {/* Workstation Selector */}
          <div className="sm:col-span-5">
            <label className="block text-[11px] font-mono uppercase text-ink-muted mb-1 font-semibold">
              Filter by Workstation
            </label>
            <Select
              value={selectedWorkstationId}
              onValueChange={(val) => setSelectedWorkstationId(val || 'ALL')}
            >
              <SelectTrigger className="w-full text-xs font-mono h-8 bg-surface border-outline text-ink">
                <SelectValue placeholder={`All Workstations (PC-01 – PC-${labWorkstations.length.toString().padStart(2, '0')})`} />
              </SelectTrigger>
              <SelectContent>
                <SelectGroup>
                  <SelectItem value="ALL">
                    All Workstations (PC-01 – PC-{labWorkstations.length.toString().padStart(2, '0')})
                  </SelectItem>
                  {labWorkstations.map((ws) => (
                    <SelectItem key={ws.id} value={ws.id}>
                      PC-{ws.pc_number.toString().padStart(2, '0')} [{ws.status}]
                    </SelectItem>
                  ))}
                </SelectGroup>
              </SelectContent>
            </Select>
          </div>

          {/* Search Input */}
          <div className="sm:col-span-7">
            <label className="block text-[11px] font-mono uppercase text-ink-muted mb-1 font-semibold">
              Search by Student Name or ID
            </label>
            <InputGroup className="bg-surface border-outline h-8">
              <InputGroupAddon align="inline-start">
                <Search className="w-3.5 h-3.5 text-ink-muted" />
              </InputGroupAddon>
              <InputGroupInput
                type="text"
                placeholder="Search student or ID..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="text-xs text-ink placeholder:text-ink-muted"
              />
            </InputGroup>
          </div>
        </div>
      </div>

      {/* Audit Data Table */}
      <Card noPadding className="border border-hairline shadow-sm overflow-hidden">
        <Table>
          <TableHeader className="bg-surface-low border-b border-hairline text-ink-muted font-mono uppercase text-[10px] tracking-wider select-none">
            <TableRow>
              <TableHead className="py-3 px-4">Terminal</TableHead>
              <TableHead className="py-3 px-4">Accountable Student</TableHead>
              <TableHead className="py-3 px-4">Time In / Out</TableHead>
              <TableHead className="py-3 px-4">Duration</TableHead>
              <TableHead className="py-3 px-4">Session State</TableHead>
              <TableHead className="py-3 px-4">Integrity Flag</TableHead>
              <TableHead className="py-3 px-4">Review Decision</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody className="divide-y divide-hairline">
            {filteredSessions.length === 0 ? (
              <TableRow>
                <TableCell colSpan={7} className="py-12 text-center text-ink-muted">
                  <Empty>
                    <EmptyMedia>
                      <FileSpreadsheet className="w-8 h-8 text-ink-muted/50" />
                    </EmptyMedia>
                    <EmptyHeader>
                      <EmptyTitle className="font-semibold text-ink text-sm">No Hardware Usage Records</EmptyTitle>
                      <EmptyDescription className="text-xs text-ink-muted">
                        No records match the selected terminal or search criteria.
                      </EmptyDescription>
                    </EmptyHeader>
                  </Empty>
                </TableCell>
              </TableRow>
            ) : (
              filteredSessions.map((session) => {
                const inMs = new Date(session.time_in).getTime();
                const outMs = session.time_out ? new Date(session.time_out).getTime() : now;
                const durationMins = Math.round((outMs - inMs) / 60000);

                return (
                  <TableRow
                    key={session.id}
                    className="hover:bg-surface-low/60 transition-colors duration-100"
                  >
                    {/* Workstation */}
                    <TableCell className="py-3 px-4 font-mono font-bold text-ink">
                      <span className="inline-flex items-center gap-1.5">
                        <Monitor className="w-3.5 h-3.5 text-action" />
                        PC-{session.pc_number?.toString().padStart(2, '0')}
                      </span>
                    </TableCell>

                    {/* Student */}
                    <TableCell className="py-3 px-4">
                      <div className="font-semibold text-ink">{session.user_name}</div>
                      <div className="text-[11px] font-mono text-ink-muted">
                        {session.student_id || 'ID Pending'}
                      </div>
                    </TableCell>

                    {/* Time In / Out */}
                    <TableCell className="py-3 px-4 font-mono text-[11px] text-ink-secondary">
                      <div>In: {new Date(session.time_in).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</div>
                      <div className="text-ink-muted">
                        Out:{' '}
                        {session.time_out
                          ? new Date(session.time_out).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
                          : 'In Session'}
                      </div>
                    </TableCell>

                    {/* Duration */}
                    <TableCell className="py-3 px-4 font-mono text-ink">
                      {durationMins} mins
                    </TableCell>

                    {/* Status */}
                    <TableCell className="py-3 px-4">
                      <StatusBadge status={session.status} size="sm" />
                    </TableCell>

                    {/* Integrity Flag */}
                    <TableCell className="py-3 px-4 font-mono text-[11px]">
                      {session.is_flagged ? (
                        <span className="text-status-red-text font-semibold">
                          {session.flag_reason}
                        </span>
                      ) : (
                        <span className="text-status-teal-text font-medium flex items-center gap-1">
                          <ShieldCheck className="w-3 h-3 text-status-teal-dot" />
                          Verified
                        </span>
                      )}
                    </TableCell>

                    {/* Review State */}
                    <TableCell className="py-3 px-4">
                      <StatusBadge status={session.review_status} size="sm" />
                    </TableCell>
                  </TableRow>
                );
              })
            )}
          </TableBody>
        </Table>
      </Card>
    </div>
  );
};
