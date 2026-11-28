import { Label } from '@/components/ui/label';
import { Tip } from '@/components/app/tip';
import { Skeleton } from '@/components/ui/skeleton';
import { ConfirmDialog } from '@/components/app/confirm-dialog';
import { DataTable, useBulkFeedback, useServerTable } from '@/components/app/data-table';
import type { ColumnDef } from '@tanstack/react-table';
import { PageHeader } from '@/components/app/page-header';
import React, { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Calendar } from '@/components/ui/calendar';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { StatusBadge } from '@/components/app/status-badge';
import { Card } from '@/components/ui/card';
import { Select, SelectTrigger, SelectValue, SelectContent, SelectGroup, SelectItem } from '@/components/ui/select';
import { Empty, EmptyHeader, EmptyMedia, EmptyTitle, EmptyDescription } from '@/components/ui/empty';
import { format } from 'date-fns';
import type { DateRange } from 'react-day-picker';
import { toast } from 'sonner';
import { downloadBlob, errorMessage } from '@/lib/api';
import { noteLabel } from '@/lib/utils';
import { generateAttendanceSheetPdf, type SheetPaper } from '@/lib/attendance-sheet-pdf';
import { exportSessionsCsv, fetchAttendanceSheet, useAbsences, useBulkSessions, useSchedules, useSemesters, useSessions } from '@/lib/queries';
import type { AbsenceReport, AttendanceResult, ReviewState, SessionStatus, SessionView } from '@/types/api';
import { CalendarDays, Download, FileText, Monitor, FileSpreadsheet, UserX } from 'lucide-react';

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
const STATUS_LABEL: Record<SessionStatus, string> = { PENDING_SEAT: 'Pending seat', OCCUPIED: 'Occupied', AWAITING_TIMEOUT: 'Awaiting time-out', COMPLETED: 'Completed', UNVERIFIED_EXIT: 'Unverified exit', EXPIRED: 'Expired' };
const REVIEW_LABEL: Record<ReviewState, string> = { NONE: 'None', PENDING_REVIEW: 'Pending review', APPROVED: 'Approved', REJECTED: 'Rejected' };

type Absent = AbsenceReport['absent'][number];
const absenceColumns: ColumnDef<Absent>[] = [
  { id: 'name', header: 'Student', accessorFn: (a) => a.full_name, meta: { className: 'font-medium text-ink' } },
  { id: 'student_id', header: 'Student ID', accessorFn: (a) => a.student_id ?? '', meta: { className: 'font-mono text-ink-muted' } },
  {
    id: 'reason',
    header: 'Reason',
    accessorFn: (a) => a.reason,
    filterFn: 'arrIncludesSome',
    cell: ({ row: { original: a } }) => <StatusBadge status={a.reason === 'NO_TAP' ? 'IDLE' : 'ABSENT'} label={REASON[a.reason]} size="sm" />,
  },
];

const time = (iso: string | null) => (iso ? new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '—');

export const InstructorLogsPage: React.FC = () => {
  const [scheduleId, setScheduleId] = useState('ALL');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [absDate, setAbsDate] = useState(todayLocal);
  const [absCalendarOpen, setAbsCalendarOpen] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [printing, setPrinting] = useState(false);
  const [sheetPaper, setSheetPaper] = useState<SheetPaper>('long');
  const st = useServerTable({ pageSize: 10 });
  const bulk = useBulkSessions();
  const [bulkTarget, setBulkTarget] = useState<{ label: string; confirm?: boolean; request: Parameters<typeof bulk.mutateAsync>[0]; clear: () => void } | null>(null);

  const semestersQuery = useSemesters();
  const [selectedSemesterId, setSelectedSemesterId] = useState<string>('');
  const effectiveSemesterId =
    selectedSemesterId === 'all'
      ? 'all'
      : selectedSemesterId || semestersQuery.data?.active_semester_id || undefined;
  const semesterSelectValue =
    selectedSemesterId || semestersQuery.data?.active_semester_id || 'all';

  const schedules = useSchedules(effectiveSemesterId ? { semester_id: effectiveSemesterId } : {});
  // Labels for both the list and the trigger, so the trigger never falls back to the raw schedule id.
  const classItems = [
    { value: 'ALL', label: 'All my classes' },
    ...(schedules.data?.items ?? []).map((s) => ({
      value: s.id,
      label: `${s.subject_code} · ${s.section} · ${DAYS[s.day_of_week]} ${s.start_time.slice(0, 5)} – ${s.end_time.slice(0, 5)}`,
    })),
  ];
  const filters = {
    semester_id: effectiveSemesterId,
    schedule_id: scheduleId === 'ALL' ? undefined : scheduleId,
    from: from || undefined,
    to: to || undefined,
    status: st.facet('status') as SessionStatus[],
    result: st.facet('result') as AttendanceResult[],
    review_status: st.facet('review_status') as ReviewState[],
  };
  const sessions = useSessions({ ...filters, ...st.params });
  const absences = useAbsences(filters.schedule_id, absDate || undefined);

  const items = sessions.data?.items ?? [];
  const total = sessions.data?.total ?? 0;
  const feedback = useBulkFeedback((id) => items.find((s) => s.id === id)?.full_name ?? id);
  const reset = <T,>(set: (v: T) => void) => (v: T) => {
    set(v);
    st.reset();
  };
  const dateRange: DateRange = { from: toDate(from), to: toDate(to) };
  const changeDateRange = (r?: DateRange) => {
    setFrom(toIso(r?.from));
    setTo(toIso(r?.to));
    st.reset();
  };
  const dateLabel = dateRange.from
    ? `${format(dateRange.from, 'MMM d, yyyy')} – ${dateRange.to ? format(dateRange.to, 'MMM d, yyyy') : '…'}`
    : 'Any date';
  const absDateObj = toDate(absDate);
  const absDateLabel = absDateObj ? format(absDateObj, 'MMM d, yyyy') : 'Pick a date';

  const columns: ColumnDef<SessionView>[] = [
    {
      id: 'student',
      header: 'Student',
      cell: ({ row: { original: s } }) => (
        <>
          <div className="font-semibold text-ink">{s.full_name}</div>
          <div className="text-xs font-mono text-ink-muted">{s.student_id || 'N/A'}</div>
        </>
      ),
    },
    {
      id: 'pc_number',
      header: 'Workstation',
      meta: { className: 'font-mono font-medium' },
      cell: ({ row: { original: s } }) =>
        s.pc_number ? (
          <span className="inline-flex items-center gap-1 text-ink">
            <Monitor className="w-3.5 h-3.5 text-action" />
            PC-{s.pc_number.toString().padStart(2, '0')}
          </span>
        ) : (
          <span className="text-ink-muted italic">Unseated</span>
        ),
    },
    { id: 'subject', header: 'Subject', accessorFn: (s) => s.subject_code, meta: { className: 'text-ink' } },
    {
      id: 'time_in',
      header: 'Time In / Out',
      meta: { className: 'font-mono text-xs text-ink-secondary' },
      cell: ({ row: { original: s } }) => (
        <>
          <div>{new Date(s.time_in).toLocaleDateString()} In: {time(s.time_in)}</div>
          <div className="text-ink-muted">Out: {time(s.time_out)}</div>
        </>
      ),
    },
    { id: 'status', header: 'Status', cell: ({ row }) => <StatusBadge status={row.original.status} size="sm" /> },
    { id: 'result', header: 'Result', cell: ({ row }) => <StatusBadge status={row.original.result} size="sm" /> },
    {
      id: 'review_status',
      header: 'Review',
      cell: ({ row: { original: s } }) => (s.review_status === 'NONE' ? <span className="text-ink-muted text-xs">—</span> : <StatusBadge status={s.review_status} size="sm" />),
    },
    {
      id: 'notes',
      header: 'Notes',
      enableSorting: false,
      meta: { className: 'text-xs text-ink-secondary' },
      cell: ({ row: { original: s } }) => (s.notes.length === 0 ? <span className="text-ink-muted">None</span> : s.notes.map(noteLabel).join(', ')),
    },
  ];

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

  const handleSheet = async () => {
    if (!filters.schedule_id) return;
    setPrinting(true);
    try {
      generateAttendanceSheetPdf(await fetchAttendanceSheet(filters.schedule_id), sheetPaper);
      toast.success('Attendance sheet downloaded');
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setPrinting(false);
    }
  };

  return (
    <div className="space-y-6 max-w-7xl mx-auto font-sans">
      <PageHeader
        title="Attendance Logs & CSV Export"
        description="Filter attendance records by class and date, check who was absent, and export official CSV reports."
        actions={
          <>
            <Select
              value={sheetPaper}
              items={[
                { value: 'long', label: 'Long (8.5 × 13 in)' },
                { value: 'letter', label: 'Letter (8.5 × 11 in)' },
              ]}
              onValueChange={(v) => setSheetPaper(v as SheetPaper)}
            >
              <SelectTrigger aria-label="Attendance sheet paper size" className="w-40 font-mono text-xs">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectGroup>
                  <SelectItem value="long">Long (8.5 × 13 in)</SelectItem>
                  <SelectItem value="letter">Letter (8.5 × 11 in)</SelectItem>
                </SelectGroup>
              </SelectContent>
            </Select>
            <Tip label={filters.schedule_id ? undefined : 'Pick a class first'} wrap>
            <Button
              variant="outline"
              onClick={handleSheet}
              disabled={printing || !filters.schedule_id}
              className="font-mono text-xs gap-2 shadow-sm cursor-pointer"
            >
              <FileText className="w-3.5 h-3.5" />
              {printing ? 'Preparing...' : 'Attendance Sheet (PDF)'}
            </Button>
            </Tip>
            <Button variant="primary" onClick={handleExport} disabled={exporting} className="font-mono text-xs gap-2 shadow-sm cursor-pointer">
              <Download className="w-3.5 h-3.5" />
              {exporting ? 'Exporting...' : 'Export CSV'}
            </Button>
          </>
        }
      />

      <div className="p-4 bg-surface rounded-xl border border-hairline shadow-xs grid grid-cols-1 sm:grid-cols-12 gap-3 items-end">
        <div className="sm:col-span-4">
          <Label htmlFor="logs-semester" className="block text-xs font-mono uppercase text-ink-muted mb-1 font-semibold">Semester</Label>
          <Select
            value={semesterSelectValue}
            items={[
              ...(semestersQuery.data?.items ?? []).map((sem) => ({
                value: sem.id,
                label: `${sem.name} ${sem.is_active ? '(Active)' : '(Archived)'}`,
              })),
              { value: 'all', label: 'All Semesters' },
            ]}
            onValueChange={(v) => {
              setSelectedSemesterId(v || 'all');
              setScheduleId('ALL');
              st.reset();
            }}
          >
            <SelectTrigger id="logs-semester" className="w-full text-xs font-mono h-8 bg-surface border-outline text-ink">
              <SelectValue placeholder="Semester" />
            </SelectTrigger>
            <SelectContent>
              <SelectGroup>
                {(semestersQuery.data?.items ?? []).map((sem) => (
                  <SelectItem key={sem.id} value={sem.id}>
                    {sem.name} {sem.is_active ? '(Active)' : '(Archived)'}
                  </SelectItem>
                ))}
                <SelectItem value="all">All Semesters</SelectItem>
              </SelectGroup>
            </SelectContent>
          </Select>
        </div>
        <div className="sm:col-span-4">
          <Label htmlFor="logs-class" className="block text-xs font-mono uppercase text-ink-muted mb-1 font-semibold">Class</Label>
          <Select value={scheduleId} items={classItems} onValueChange={(v) => reset(setScheduleId)(v || 'ALL')}>
            <SelectTrigger id="logs-class" className="w-full text-xs font-mono h-8 bg-surface border-outline text-ink">
              <SelectValue placeholder="All my classes" />
            </SelectTrigger>
            <SelectContent>
              <SelectGroup>
                {classItems.map((c) => (
                  <SelectItem key={c.value} value={c.value}>
                    {c.label}
                  </SelectItem>
                ))}
              </SelectGroup>
            </SelectContent>
          </Select>
        </div>
        <div className="sm:col-span-4">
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
        {(selectedSemesterId !== '' || scheduleId !== 'ALL' || from !== '' || to !== '') && (
          <div className="sm:col-span-12 flex justify-end">
            <Button
              type="button"
              variant="ghost"
              size="xs"
              className="text-xs text-ink-muted hover:text-ink"
              onClick={() => {
                setSelectedSemesterId('');
                setScheduleId('ALL');
                setFrom('');
                setTo('');
                st.reset();
              }}
            >
              Reset filters
            </Button>
          </div>
        )}
      </div>

      <DataTable
        tableId="instructor-logs"
        columns={columns}
        data={items}
        getRowId={(s) => s.id}
        server={st}
        total={total}
        isLoading={sessions.isPending}
        isFetching={sessions.isFetching}
        error={sessions.isError ? errorMessage(sessions.error) : null}
        rowLabel={(s) => s.full_name}
        facets={[
          { columnId: 'status', title: 'Status', options: (['PENDING_SEAT', 'OCCUPIED', 'AWAITING_TIMEOUT', 'COMPLETED', 'UNVERIFIED_EXIT', 'EXPIRED'] as const).map((v) => ({ value: v, label: STATUS_LABEL[v] })) },
          { columnId: 'result', title: 'Result', options: (['PRESENT', 'LATE', 'ABSENT'] as const).map((v) => ({ value: v, label: v[0] + v.slice(1).toLowerCase() })) },
          { columnId: 'review_status', title: 'Review', options: (['NONE', 'PENDING_REVIEW', 'APPROVED', 'REJECTED'] as const).map((v) => ({ value: v, label: REVIEW_LABEL[v] })) },
        ]}
        bulkActions={(rows, clear) => {
          const ids = rows.map((r) => r.id);
          return (
            <>
              {(['PRESENT', 'LATE', 'ABSENT'] as const).map((result) => (
                <Button key={result} type="button" variant="subtle" size="xs" onClick={() => setBulkTarget({ label: `Mark ${result.toLowerCase()}`, request: { action: 'set_result', result, ids }, clear })}>
                  Mark {result.toLowerCase()}
                </Button>
              ))}
              <Button type="button" variant="subtle" size="xs" onClick={() => setBulkTarget({ label: 'Approve exits', request: { action: 'instructor_review', review_status: 'APPROVED', ids }, clear })}>
                Approve exit
              </Button>
              <Button type="button" variant="danger" size="xs" onClick={() => setBulkTarget({ label: 'Reject exits', confirm: true, request: { action: 'instructor_review', review_status: 'REJECTED', ids }, clear })}>
                Reject exit
              </Button>
            </>
          );
        }}
        empty={
          <Empty className="py-12">
            <EmptyMedia>
              <FileSpreadsheet className="w-8 h-8 text-ink-muted/50" />
            </EmptyMedia>
            <EmptyHeader>
              <EmptyTitle className="font-semibold text-ink text-sm">No Attendance Records Found</EmptyTitle>
              <EmptyDescription className="text-xs text-ink-muted">No records match the selected class or dates.</EmptyDescription>
            </EmptyHeader>
          </Empty>
        }
      />

      <ConfirmDialog
        open={bulkTarget !== null}
        onOpenChange={(o) => !o && setBulkTarget(null)}
        title={`${bulkTarget?.label ?? ''} for ${bulkTarget?.request.ids.length ?? 0} record${bulkTarget?.request.ids.length === 1 ? '' : 's'}?`}
        description={
          bulkTarget?.request.action === 'instructor_review'
            ? 'Only unverified exits can be reviewed. Rejecting also marks the student absent. If any selected record cannot be reviewed, none are changed.'
            : 'Overrides the late/absent result of every selected record.'
        }
        confirmLabel="Apply"
        destructive={bulkTarget?.confirm}
        pending={bulk.isPending}
        onConfirm={async () => {
          if (!bulkTarget) return;
          const { request, clear } = bulkTarget;
          const done = await feedback.run(bulk.mutateAsync(request), (n) => `Updated ${n} record${n === 1 ? '' : 's'}`);
          if (done) clear();
          setBulkTarget(null);
        }}
      />
      {feedback.dialog}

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
          <DataTable bare tableId="instructor-absences" columns={absenceColumns} data={absences.data.absent} getRowId={(a) => a.user_id} pageSize={10} facets={[{ columnId: 'reason', title: 'Reason', options: [{ value: 'NO_TAP', label: REASON.NO_TAP }, { value: 'ABSENT_RESULT', label: REASON.ABSENT_RESULT }] }]} />
        )}
      </Card>
    </div>
  );
};
