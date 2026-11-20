import { Label } from '@/components/ui/label';
import { Skeleton } from '@/components/ui/skeleton';
import { TableSkeleton } from '@/components/app/skeletons';
import { PageHeader } from '@/components/app/page-header';
import React, { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Calendar } from '@/components/ui/calendar';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { StatusBadge } from '@/components/app/status-badge';
import { TablePagination } from '@/components/app/table-pagination';
import { Card } from '@/components/ui/card';
import { Table, TableHeader, TableBody, TableHead, TableRow, TableCell } from '@/components/ui/table';
import { Select, SelectTrigger, SelectValue, SelectContent, SelectGroup, SelectItem } from '@/components/ui/select';
import { Empty, EmptyHeader, EmptyMedia, EmptyTitle, EmptyDescription } from '@/components/ui/empty';
import { format } from 'date-fns';
import type { DateRange } from 'react-day-picker';
import { toast } from 'sonner';
import { downloadBlob, errorMessage } from '@/lib/api';
import { noteLabel } from '@/lib/utils';
import { exportSessionsCsv, useAbsences, useSchedules, useSessions } from '@/lib/queries';
import { CalendarDays, Download, Monitor, FileSpreadsheet, UserX } from 'lucide-react';

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const REASON = { NO_TAP: 'No tap', ABSENT_RESULT: 'Marked absent' } as const;

// Filter dates are YYYY-MM-DD strings; build local Dates to avoid UTC day shifts.
const toDate = (s: string): Date | undefined => {
  if (!s) return undefined;
  const [y, m, d] = s.split('-').map(Number);
  return new Date(y, m - 1, d);
};
const toIso = (d?: Date): string => (d ? format(d, 'yyyy-MM-dd') : '');
// Local calendar day as YYYY-MM-DD (toISOString would give the UTC day).
const todayLocal = () => toIso(new Date());
const time = (iso: string | null) => (iso ? new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '—');

export const InstructorLogsPage: React.FC = () => {
  const [scheduleId, setScheduleId] = useState('ALL');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [absDate, setAbsDate] = useState(todayLocal);
  const [absCalendarOpen, setAbsCalendarOpen] = useState(false);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);
  const [exporting, setExporting] = useState(false);

  const schedules = useSchedules({});
  const filters = { schedule_id: scheduleId === 'ALL' ? undefined : scheduleId, from: from || undefined, to: to || undefined };
  const sessions = useSessions({ ...filters, limit: pageSize, offset: (page - 1) * pageSize });
  const absences = useAbsences(filters.schedule_id, absDate || undefined);

  const items = sessions.data?.items ?? [];
  const total = sessions.data?.total ?? 0;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const reset = <T,>(set: (v: T) => void) => (v: T) => {
    set(v);
    setPage(1);
  };
  const dateRange: DateRange = { from: toDate(from), to: toDate(to) };
  const changeDateRange = (r?: DateRange) => {
    setFrom(toIso(r?.from));
    setTo(toIso(r?.to));
    setPage(1);
  };
  const dateLabel = dateRange.from
    ? `${format(dateRange.from, 'MMM d, yyyy')} – ${dateRange.to ? format(dateRange.to, 'MMM d, yyyy') : '…'}`
    : 'Any date';
  const absDateObj = toDate(absDate);
  const absDateLabel = absDateObj ? format(absDateObj, 'MMM d, yyyy') : 'Pick a date';

  const handleExport = async () => {
    setExporting(true);
    try {
      downloadBlob(await exportSessionsCsv(filters), 'attendance.csv');
      toast.success('Attendance exported to CSV');
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setExporting(false);
    }
  };

  return (
    <div className="space-y-6 max-w-7xl mx-auto font-sans">
      <PageHeader
        title="Attendance Logs & CSV Export"
        description="Filter attendance records by class and date, check who was absent, and export official CSV reports."
        actions={
          <Button variant="primary" onClick={handleExport} disabled={exporting} className="font-mono text-xs gap-2 shadow-sm cursor-pointer">
            <Download className="w-3.5 h-3.5" />
            {exporting ? 'Exporting...' : 'Export CSV'}
          </Button>
        }
      />

      <div className="p-4 bg-surface rounded-xl border border-hairline shadow-xs grid grid-cols-1 sm:grid-cols-12 gap-3 items-end">
        <div className="sm:col-span-6">
          <Label htmlFor="logs-class" className="block text-xs font-mono uppercase text-ink-muted mb-1 font-semibold">Class</Label>
          <Select value={scheduleId} onValueChange={(v) => reset(setScheduleId)(v || 'ALL')}>
            <SelectTrigger id="logs-class" className="w-full text-xs font-mono h-8 bg-surface border-outline text-ink">
              <SelectValue placeholder="All my classes" />
            </SelectTrigger>
            <SelectContent>
              <SelectGroup>
                <SelectItem value="ALL">All my classes</SelectItem>
                {schedules.data?.items.map((s) => (
                  <SelectItem key={s.id} value={s.id}>
                    {s.subject_code} · {DAYS[s.day_of_week]} {s.start_time.slice(0, 5)} – {s.end_time.slice(0, 5)}
                  </SelectItem>
                ))}
              </SelectGroup>
            </SelectContent>
          </Select>
        </div>
        <div className="sm:col-span-6">
          <Label htmlFor="logs-date-range" className="block text-xs font-mono uppercase text-ink-muted mb-1 font-semibold">Date Range</Label>
          <Popover>
            <PopoverTrigger
              id="logs-date-range"
              render={
                <Button
                  variant="outline"
                  className="w-full justify-start h-8 text-xs font-mono font-normal bg-surface border-outline text-ink"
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
      </div>

      <Card className="border border-hairline shadow-sm overflow-hidden">
        {sessions.isPending ? (
          <TableSkeleton rows={8} cols={8} />
        ) : sessions.isError ? (
          <p className="py-12 text-center text-xs text-status-red-text">{errorMessage(sessions.error)}</p>
        ) : items.length === 0 ? (
          <Empty className="py-12">
            <EmptyMedia>
              <FileSpreadsheet className="w-8 h-8 text-ink-muted/50" />
            </EmptyMedia>
            <EmptyHeader>
              <EmptyTitle className="font-semibold text-ink text-sm">No Attendance Records Found</EmptyTitle>
              <EmptyDescription className="text-xs text-ink-muted">No records match the selected class or dates.</EmptyDescription>
            </EmptyHeader>
          </Empty>
        ) : (
          <Table>
            <TableHeader sticky className="bg-surface-low border-b border-hairline text-ink-muted font-mono uppercase text-xs tracking-wider select-none">
              <TableRow>
                <TableHead className="py-3 px-4">Student</TableHead>
                <TableHead className="py-3 px-4">Workstation</TableHead>
                <TableHead className="py-3 px-4">Subject</TableHead>
                <TableHead className="py-3 px-4">Time In / Out</TableHead>
                <TableHead className="py-3 px-4">Status</TableHead>
                <TableHead className="py-3 px-4">Result</TableHead>
                <TableHead className="py-3 px-4">Review</TableHead>
                <TableHead className="py-3 px-4">Notes</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody className="divide-y divide-hairline">
              {items.map((s) => (
                <TableRow key={s.id} className="hover:bg-surface-low/60 transition-colors duration-100">
                  <TableCell className="py-3 px-4">
                    <div className="font-semibold text-ink">{s.full_name}</div>
                    <div className="text-xs font-mono text-ink-muted">{s.student_id || 'N/A'}</div>
                  </TableCell>
                  <TableCell className="py-3 px-4 font-mono font-medium">
                    {s.pc_number ? (
                      <span className="inline-flex items-center gap-1 text-ink">
                        <Monitor className="w-3.5 h-3.5 text-action" />
                        PC-{s.pc_number.toString().padStart(2, '0')}
                      </span>
                    ) : (
                      <span className="text-ink-muted italic">Unseated</span>
                    )}
                  </TableCell>
                  <TableCell className="py-3 px-4 text-ink">{s.subject_code}</TableCell>
                  <TableCell className="py-3 px-4 font-mono text-xs text-ink-secondary">
                    <div>{new Date(s.time_in).toLocaleDateString()} In: {time(s.time_in)}</div>
                    <div className="text-ink-muted">Out: {time(s.time_out)}</div>
                  </TableCell>
                  <TableCell className="py-3 px-4"><StatusBadge status={s.status} size="sm" /></TableCell>
                  <TableCell className="py-3 px-4"><StatusBadge status={s.result} size="sm" /></TableCell>
                  <TableCell className="py-3 px-4">
                    {s.review_status === 'NONE' ? <span className="text-ink-muted text-xs">—</span> : <StatusBadge status={s.review_status} size="sm" />}
                  </TableCell>
                  <TableCell className="py-3 px-4 text-xs text-ink-secondary">
                    {s.notes.length === 0 ? <span className="text-ink-muted">None</span> : s.notes.map(noteLabel).join(', ')}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
        <div className="px-4 pb-3">
          <TablePagination
            page={Math.min(page, totalPages)}
            totalPages={totalPages}
            total={total}
            from={total === 0 ? 0 : (page - 1) * pageSize + 1}
            to={Math.min(page * pageSize, total)}
            onPageChange={setPage}
            pageSize={pageSize}
            onPageSizeChange={(s) => {
              setPageSize(s);
              setPage(1);
            }}
          />
        </div>
      </Card>

      <Card className="border border-hairline shadow-sm p-4 space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
          <div>
            <h2 className="font-display font-semibold text-sm text-ink flex items-center gap-2">
              <UserX className="w-4 h-4 text-status-red-dot" />
              Absences
            </h2>
            <p className="text-xs text-ink-muted mt-0.5">Roster students with no tap that day, or whose sessions are all marked absent.</p>
          </div>
          <div className="w-full sm:w-52">
            <Label htmlFor="abs-date" className="block text-xs font-mono uppercase text-ink-muted mb-1 font-semibold">Date</Label>
            <Popover open={absCalendarOpen} onOpenChange={setAbsCalendarOpen}>
              <PopoverTrigger
                id="abs-date"
                render={
                  <Button
                    variant="outline"
                    className="w-full justify-start h-8 text-xs font-mono font-normal bg-surface border-outline text-ink"
                  >
                    <CalendarDays data-icon="inline-start" />
                    {absDateLabel}
                  </Button>
                }
              />
              <PopoverContent align="end" className="w-auto p-2">
                <Calendar
                  mode="single"
                  selected={absDateObj}
                  defaultMonth={absDateObj}
                  onSelect={(date) => {
                    if (date) {
                      setAbsDate(toIso(date));
                      setAbsCalendarOpen(false);
                    }
                  }}
                />
                <div className="flex justify-end pt-1">
                  <Button
                    variant="ghost"
                    size="sm"
                    className="text-xs"
                    onClick={() => {
                      setAbsDate(todayLocal());
                      setAbsCalendarOpen(false);
                    }}
                  >
                    Today
                  </Button>
                </div>
              </PopoverContent>
            </Popover>
          </div>
        </div>

        {!filters.schedule_id ? (
          <p className="text-xs text-ink-muted">Pick a class above to see its absences.</p>
        ) : absences.isPending ? (
          <Skeleton className="h-24 w-full rounded-lg" />
        ) : absences.isError ? (
          <p className="text-xs text-status-red-text">{errorMessage(absences.error)}</p>
        ) : absences.data.absent.length === 0 ? (
          <p className="text-xs text-status-teal-text">No absences on {absences.data.date}.</p>
        ) : (
          <ul className="rounded-lg border border-hairline divide-y divide-hairline text-xs">
            {absences.data.absent.map((a) => (
              <li key={a.user_id} className="flex items-center justify-between gap-2 px-3 py-2">
                <span className="truncate">
                  <span className="font-medium text-ink">{a.full_name}</span>{' '}
                  <span className="font-mono text-ink-muted">{a.student_id}</span>
                </span>
                <StatusBadge status={a.reason === 'NO_TAP' ? 'IDLE' : 'ABSENT'} label={REASON[a.reason]} size="sm" />
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
};
