import React, { useState } from 'react';
import { useSmartLabStore } from '../../store/useSmartLabStore';
import { Button } from '@/components/ui/button';
import { Calendar } from '@/components/ui/calendar';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { StatusBadge } from '@/components/app/status-badge';
import { format } from 'date-fns';
import type { DateRange } from 'react-day-picker';
import { Card } from '@/components/ui/card';
import { TablePagination } from '@/components/app/table-pagination';
import { usePagination } from '../../lib/usePagination';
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
import { flagReasonLabel } from '../../lib/utils';
import { inDateRange } from '../../lib/admin';
import {
  Search,
  Monitor,
  Download,
  ShieldCheck,
  FileSpreadsheet,
  CalendarDays,
} from 'lucide-react';

// Filter dates are YYYY-MM-DD strings; build local Dates to avoid UTC day shifts.
const toDate = (s: string): Date | undefined => {
  if (!s) return undefined;
  const [y, m, d] = s.split('-').map(Number);
  return new Date(y, m - 1, d);
};
const toIso = (d?: Date): string =>
  d ? format(d, 'yyyy-MM-dd') : '';

export const CustodianAuditLogsPage: React.FC = () => {
  const { state, currentLab } = useSmartLabStore();

  const [selectedWorkstationId, setSelectedWorkstationId] = useState<string>('ALL');
  const [searchQuery, setSearchQuery] = useState('');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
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
    if (!inDateRange(s.time_in, dateFrom, dateTo)) return false;
    if (searchQuery) {
      const q = searchQuery.toLowerCase();
      const matchName = s.user_name?.toLowerCase().includes(q);
      const matchId = s.student_id?.toLowerCase().includes(q);
      const matchPc = s.pc_number?.toString().includes(q);
      return matchName || matchId || matchPc;
    }
    return true;
  });

  // Page size 10; filter changes reset to page 1
  const { page, setPage, pageItems, totalPages, total, from, to, pageSize, setPageSize } = usePagination(filteredSessions, 10);
  const changeWorkstation = (id: string) => { setSelectedWorkstationId(id); setPage(1); };
  const changeSearch = (q: string) => { setSearchQuery(q); setPage(1); };
  const dateRange: DateRange = { from: toDate(dateFrom), to: toDate(dateTo) };
  const changeDateRange = (r?: DateRange) => {
    setDateFrom(toIso(r?.from));
    setDateTo(toIso(r?.to));
    setPage(1);
  };
  const dateLabel = dateRange.from
    ? `${format(dateRange.from, 'MMM d, yyyy')} – ${dateRange.to ? format(dateRange.to, 'MMM d, yyyy') : '…'}`
    : 'Any date';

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
      `smartlab_hardware_audit_${currentLab.kiosk_id}_${selectedWorkstationId}${dateFrom ? `_from-${dateFrom}` : ''}${dateTo ? `_to-${dateTo}` : ''}.csv`,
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
            See who used each computer and when, to trace damaged or missing equipment.
          </p>
        </div>

        <Button
          variant="primary"
          onClick={handleExportAuditCsv}
          className="text-xs gap-2 shadow-xs cursor-pointer self-start sm:self-auto"
        >
          <Download className="w-3.5 h-3.5" />
          Export Audit Log (CSV)
        </Button>
      </div>

      {/* Filter Bar */}
      <div className="p-4 bg-surface rounded-xl border border-hairline shadow-xs space-y-3">
        <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
          {/* Workstation Selector */}
          <div className="sm:col-span-4">
            <label className="block text-xs uppercase text-ink-muted mb-1 font-semibold">
              Filter by Workstation
            </label>
            <Select
              value={selectedWorkstationId}
              onValueChange={(val) => changeWorkstation(val || 'ALL')}
            >
              <SelectTrigger className="w-full text-xs h-8 bg-surface border-outline text-ink">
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

          {/* Date Range Picker */}
          <div className="sm:col-span-4">
            <label htmlFor="audit-date-range" className="block text-xs uppercase text-ink-muted mb-1 font-semibold">
              Date Range
            </label>
            <Popover>
              <PopoverTrigger
                id="audit-date-range"
                render={
                  <Button
                    variant="outline"
                    className="w-full justify-start h-8 text-xs font-normal bg-surface border-outline text-ink"
                  >
                    <CalendarDays data-icon="inline-start" />
                    {dateLabel}
                  </Button>
                }
              />
              <PopoverContent align="start" className="w-auto p-2">
                <Calendar
                  mode="range"
                  selected={dateRange}
                  defaultMonth={dateRange.from}
                  onSelect={changeDateRange}
                />
                <div className="flex justify-end pt-1">
                  <Button variant="ghost" size="sm" className="text-xs" onClick={() => changeDateRange(undefined)}>
                    Clear
                  </Button>
                </div>
              </PopoverContent>
            </Popover>
          </div>

          <div className="sm:col-span-4">
            <label className="block text-xs uppercase text-ink-muted mb-1 font-semibold">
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
                onChange={(e) => changeSearch(e.target.value)}
                className="text-xs text-ink placeholder:text-ink-muted"
              />
            </InputGroup>
          </div>
        </div>
      </div>

      {/* Audit Data Table */}
      <Card className="border border-hairline shadow-sm overflow-hidden">
        {filteredSessions.length === 0 ? (
          <Empty className="py-12">
            <EmptyMedia>
              <FileSpreadsheet className="w-8 h-8 text-ink-muted/50" />
            </EmptyMedia>
            <EmptyHeader>
              <EmptyTitle className="font-semibold text-ink text-sm">No Hardware Usage Records</EmptyTitle>
              <EmptyDescription className="text-xs text-ink-muted">
                No records match the selected terminal, dates or search.
              </EmptyDescription>
            </EmptyHeader>
          </Empty>
        ) : (
        <Table>
          <TableHeader className="bg-surface-low border-b border-hairline text-ink-muted uppercase text-xs tracking-wider select-none">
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
            {pageItems.map((session) => {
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
                      <div className="text-xs font-mono text-ink-muted">
                        {session.student_id || 'ID Pending'}
                      </div>
                    </TableCell>

                    {/* Time In / Out */}
                    <TableCell className="py-3 px-4 font-mono text-xs text-ink-secondary">
                      <div>In: {new Date(session.time_in).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}</div>
                      <div className="text-ink-muted">
                        Out:{' '}
                        {session.time_out
                          ? new Date(session.time_out).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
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
                    <TableCell className="py-3 px-4 text-xs">
                      {session.is_flagged ? (
                        <span className="text-status-red-text font-semibold">
                          {flagReasonLabel(session.flag_reason)}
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
              })}
          </TableBody>
        </Table>
        )}
        <div className="px-4 pb-3">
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
      </Card>
    </div>
  );
};
