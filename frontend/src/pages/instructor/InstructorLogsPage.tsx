import React, { useState } from 'react';
import { useSmartLabStore } from '../../store/useSmartLabStore';
import { Button } from '@/components/ui/button';
import { StatusBadge } from '@/components/app/status-badge';
import { FilterChip } from '@/components/app/filter-chip';
import { TablePagination } from '@/components/app/table-pagination';
import { usePagination } from '../../lib/usePagination';
import { Card } from '@/components/ui/card';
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
import {
  Download,
  Search,
  Monitor,
  FileSpreadsheet,
} from 'lucide-react';

export const InstructorLogsPage: React.FC = () => {
  const { state, currentLab } = useSmartLabStore();

  const [selectedScheduleId, setSelectedScheduleId] = useState<string>('ALL');
  const [selectedStatus, setSelectedStatus] = useState<string>('ALL');
  const [searchQuery, setSearchQuery] = useState('');

  // Class schedules in current lab
  const labSchedules = state.schedules.filter((s) => s.lab_id === currentLab.id);

  // Sessions in current lab
  const labSessions = state.sessions.filter((s) => s.lab_id === currentLab.id);

  // Filtered sessions
  const filteredSessions = labSessions.filter((s) => {
    if (selectedScheduleId !== 'ALL' && s.schedule_id !== selectedScheduleId) return false;
    if (selectedStatus !== 'ALL' && s.status !== selectedStatus) return false;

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
  const changeSchedule = (id: string) => { setSelectedScheduleId(id); setPage(1); };
  const changeStatus = (status: string) => { setSelectedStatus(status); setPage(1); };
  const changeSearch = (q: string) => { setSearchQuery(q); setPage(1); };

  // Export CSV Handler (FR-07 Attendance CSV Export)
  const handleExportCsv = () => {
    const headers = [
      'Session ID',
      'Student ID',
      'Full Name',
      'Subject Code',
      'Laboratory Room',
      'Workstation PC',
      'Time In',
      'Time Out',
      'Session Status',
      'Is Flagged',
      'Flag Reason',
      'Review Status',
      'Cadence Delta (ms)',
      'Geofence Distance (m)',
    ];

    const rows = filteredSessions.map((s) => [
      `"${s.id}"`,
      `"${s.student_id || 'N/A'}"`,
      `"${s.user_name || 'N/A'}"`,
      `"${s.subject_code || 'N/A'}"`,
      `"${s.room_name || currentLab.room_name}"`,
      `"${s.pc_number ? `PC-${s.pc_number.toString().padStart(2, '0')}` : 'Unseated'}"`,
      `"${new Date(s.time_in).toLocaleString()}"`,
      `"${s.time_out ? new Date(s.time_out).toLocaleString() : 'N/A'}"`,
      `"${s.status}"`,
      s.is_flagged ? 'TRUE' : 'FALSE',
      `"${s.flag_reason || 'NONE'}"`,
      `"${s.review_status}"`,
      s.cadence_delta_ms || '',
      s.distance_m || '',
    ]);

    const csvContent = [headers.join(','), ...rows.map((r) => r.join(','))].join('\n');

    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.setAttribute(
      'download',
      `smartlab_attendance_${currentLab.kiosk_id}_${new Date().toISOString().slice(0, 10)}.csv`,
    );
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
    toast.success('Attendance logs exported to CSV successfully!');
  };

  // Summary Metrics
  const totalCompleted = labSessions.filter((s) => s.status === 'COMPLETED').length;
  const totalOccupied = labSessions.filter((s) => s.status === 'OCCUPIED').length;
  const totalUnverified = labSessions.filter((s) => s.status === 'UNVERIFIED_EXIT').length;

  return (
    <div className="space-y-6 max-w-7xl mx-auto font-sans">
      {/* Header Bar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-2">
        <div>
          <h1 className="font-display font-bold text-xl text-ink">
            Attendance Logs & CSV Export
          </h1>
          <p className="text-xs text-ink-muted mt-0.5">
            Filter historical and live attendance records by schedule block and export official CSV reports.
          </p>
        </div>

        <Button
          variant="primary"
          onClick={handleExportCsv}
          className="font-mono text-xs gap-2 shadow-sm self-start sm:self-auto cursor-pointer"
        >
          <Download className="w-3.5 h-3.5" />
          Export CSV
        </Button>
      </div>

      {/* Metric Counters */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <div className="p-3 bg-surface rounded-xl border border-hairline shadow-xs space-y-0.5">
          <span className="text-xs text-ink-muted">Total Records</span>
          <div className="text-xl font-bold font-display text-ink tabular-nums">
            {labSessions.length}
          </div>
        </div>
        <div className="p-3 bg-surface rounded-xl border border-hairline shadow-xs space-y-0.5">
          <span className="text-xs text-ink-muted">Completed Sessions</span>
          <div className="text-xl font-bold font-display text-status-teal-text tabular-nums">
            {totalCompleted}
          </div>
        </div>
        <div className="p-3 bg-surface rounded-xl border border-hairline shadow-xs space-y-0.5">
          <span className="text-xs text-ink-muted">Currently Active</span>
          <div className="text-xl font-bold font-display text-status-blue-text tabular-nums">
            {totalOccupied}
          </div>
        </div>
        <div className="p-3 bg-surface rounded-xl border border-hairline shadow-xs space-y-0.5">
          <span className="text-xs text-ink-muted">Unverified Exits</span>
          <div className="text-xl font-bold font-display text-status-red-text tabular-nums">
            {totalUnverified}
          </div>
        </div>
      </div>

      {/* Filter Toolbar */}
      <div className="p-4 bg-surface rounded-xl border border-hairline shadow-xs space-y-3">
        <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-center">
          {/* Schedule Select */}
          <div className="sm:col-span-5">
            <label className="block text-xs font-mono uppercase text-ink-muted mb-1 font-semibold">
              Filter by Schedule
            </label>
            <Select
              value={selectedScheduleId}
              onValueChange={(val) => changeSchedule(val || 'ALL')}
            >
              <SelectTrigger className="w-full text-xs font-mono h-8 bg-surface border-outline text-ink">
                <SelectValue placeholder="All Schedules (Active & Past)" />
              </SelectTrigger>
              <SelectContent>
                <SelectGroup>
                  <SelectItem value="ALL">All Schedules (Active & Past)</SelectItem>
                  {labSchedules.map((sched) => (
                    <SelectItem key={sched.id} value={sched.id}>
                      {sched.subject_code} ({sched.start_time} – {sched.end_time})
                    </SelectItem>
                  ))}
                </SelectGroup>
              </SelectContent>
            </Select>
          </div>

          {/* Search Input */}
          <div className="sm:col-span-7">
            <label className="block text-xs font-mono uppercase text-ink-muted mb-1 font-semibold">
              Search Student or PC
            </label>
            <InputGroup className="bg-surface border-outline h-8">
              <InputGroupAddon align="inline-start">
                <Search className="w-3.5 h-3.5 text-ink-muted" />
              </InputGroupAddon>
              <InputGroupInput
                type="text"
                placeholder="Search by student name, ID number, or PC-01..."
                value={searchQuery}
                onChange={(e) => changeSearch(e.target.value)}
                className="text-xs text-ink placeholder:text-ink-muted"
              />
            </InputGroup>
          </div>
        </div>

        {/* Status Filter Chips */}
        <div className="flex flex-wrap items-center gap-1.5 pt-2 border-t border-hairline">
          <FilterChip active={selectedStatus === 'ALL'} onClick={() => changeStatus('ALL')}>
            All Statuses
          </FilterChip>
          <FilterChip
            active={selectedStatus === 'OCCUPIED'}
            onClick={() => changeStatus('OCCUPIED')}
          >
            Occupied
          </FilterChip>
          <FilterChip
            active={selectedStatus === 'COMPLETED'}
            onClick={() => changeStatus('COMPLETED')}
          >
            Completed
          </FilterChip>
          <FilterChip
            active={selectedStatus === 'PENDING_SEAT'}
            onClick={() => changeStatus('PENDING_SEAT')}
          >
            Pending Seat
          </FilterChip>
          <FilterChip
            active={selectedStatus === 'AWAITING_TIMEOUT'}
            onClick={() => changeStatus('AWAITING_TIMEOUT')}
          >
            Awaiting Timeout
          </FilterChip>
          <FilterChip
            active={selectedStatus === 'UNVERIFIED_EXIT'}
            onClick={() => changeStatus('UNVERIFIED_EXIT')}
          >
            Unverified Exit
          </FilterChip>
          <FilterChip
            active={selectedStatus === 'EXPIRED'}
            onClick={() => changeStatus('EXPIRED')}
          >
            Expired
          </FilterChip>
        </div>
      </div>

      {/* Attendance Session Data Table */}
      <Card className="border border-hairline shadow-sm overflow-hidden">
        {filteredSessions.length === 0 ? (
          <Empty className="py-12">
            <EmptyMedia>
              <FileSpreadsheet className="w-8 h-8 text-ink-muted/50" />
            </EmptyMedia>
            <EmptyHeader>
              <EmptyTitle className="font-semibold text-ink text-sm">No Attendance Records Found</EmptyTitle>
              <EmptyDescription className="text-xs text-ink-muted">
                No records match the selected schedule or filter criteria.
              </EmptyDescription>
            </EmptyHeader>
          </Empty>
        ) : (
        <Table>
          <TableHeader className="bg-surface-low border-b border-hairline text-ink-muted font-mono uppercase text-xs tracking-wider select-none">
            <TableRow>
              <TableHead className="py-3 px-4">Student</TableHead>
              <TableHead className="py-3 px-4">Workstation</TableHead>
              <TableHead className="py-3 px-4">Subject</TableHead>
              <TableHead className="py-3 px-4">Time In / Out</TableHead>
              <TableHead className="py-3 px-4">Session Status</TableHead>
              <TableHead className="py-3 px-4">Anomaly Flag</TableHead>
              <TableHead className="py-3 px-4">Review State</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody className="divide-y divide-hairline">
            {pageItems.map((session) => (
                <TableRow
                  key={session.id}
                  className="hover:bg-surface-low/60 transition-colors duration-100"
                >
                  {/* Student Info */}
                  <TableCell className="py-3 px-4">
                    <div className="font-semibold text-ink">{session.user_name}</div>
                    <div className="text-xs font-mono text-ink-muted">
                      {session.student_id || 'N/A'}
                    </div>
                  </TableCell>

                  {/* Workstation */}
                  <TableCell className="py-3 px-4 font-mono font-medium">
                    {session.pc_number ? (
                      <span className="inline-flex items-center gap-1 text-ink">
                        <Monitor className="w-3.5 h-3.5 text-action" />
                        PC-{session.pc_number.toString().padStart(2, '0')}
                      </span>
                    ) : (
                      <span className="text-ink-muted italic">Unseated</span>
                    )}
                  </TableCell>

                  {/* Subject */}
                  <TableCell className="py-3 px-4">
                    <span className="text-ink truncate block max-w-[180px]">
                      {session.subject_code || 'Lab Class'}
                    </span>
                  </TableCell>

                  {/* Time In / Out */}
                  <TableCell className="py-3 px-4 font-mono text-xs text-ink-secondary">
                    <div>In: {new Date(session.time_in).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</div>
                    <div className="text-ink-muted">
                      Out:{' '}
                      {session.time_out
                        ? new Date(session.time_out).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
                        : '—'}
                    </div>
                  </TableCell>

                  {/* Status Badge */}
                  <TableCell className="py-3 px-4">
                    <StatusBadge status={session.status} size="sm" />
                  </TableCell>

                  {/* Anomaly Flag */}
                  <TableCell className="py-3 px-4 font-mono text-xs">
                    {session.is_flagged ? (
                      <span className="text-status-red-text font-semibold flex items-center gap-1">
                        {session.flag_reason ? flagReasonLabel(session.flag_reason) : 'Flagged'}
                      </span>
                    ) : (
                      <span className="text-ink-muted">None</span>
                    )}
                  </TableCell>

                  {/* Review State */}
                  <TableCell className="py-3 px-4">
                    <StatusBadge status={session.review_status} size="sm" />
                  </TableCell>
                </TableRow>
              ))}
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
