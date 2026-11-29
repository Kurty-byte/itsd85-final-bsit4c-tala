import React, { useEffect, useMemo, useState } from 'react';
import type { ColumnDef } from '@tanstack/react-table';
import { format, subDays, subYears } from 'date-fns';
import type { DateRange } from 'react-day-picker';
import { downloadBlob, errorMessage } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { useLab } from '@/lib/lab';
import {
  LAB_ATTENDANCE_PDF_MAX_ROWS,
  downloadLabAttendancePdf,
  formatLabDuration,
  slugifyRoomLabel,
} from '@/lib/lab-attendance-pdf';
import {
  downloadLabAttendanceCsv,
  fetchLabAttendance,
  useLabAttendance,
  useSemesters,
} from '@/lib/queries';
import { cn, noteLabel } from '@/lib/utils';
import { DataTable, useServerTable } from '@/components/app/data-table';
import { Modal } from '@/components/app/modal';
import { PageHeader } from '@/components/app/page-header';
import { SlideOverDrawer } from '@/components/app/slide-over-drawer';
import { StatusBadge } from '@/components/app/status-badge';
import { Tip } from '@/components/app/tip';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Calendar } from '@/components/ui/calendar';
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '@/components/ui/empty';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Spinner } from '@/components/ui/spinner';
import { toast } from 'sonner';
import type { LabAttendanceRow, SessionStatus } from '@/types/api';
import {
  AlertTriangle,
  Building2,
  CalendarDays,
  ChevronRight,
  ChevronsUpDown,
  ClipboardList,
  Download,
  FileText,
  Monitor,
  Search,
  ShieldCheck,
  X,
} from 'lucide-react';

const STATUS_OPTIONS: { value: SessionStatus; label: string }[] = [
  { value: 'PENDING_SEAT', label: 'Pending seat' },
  { value: 'OCCUPIED', label: 'Occupied' },
  { value: 'AWAITING_TIMEOUT', label: 'Awaiting time-out' },
  { value: 'COMPLETED', label: 'Completed' },
  { value: 'UNVERIFIED_EXIT', label: 'Unverified exit' },
  { value: 'EXPIRED', label: 'Expired' },
];

const STATUS_LABEL: Record<SessionStatus, string> = Object.fromEntries(
  STATUS_OPTIONS.map((o) => [o.value, o.label]),
) as Record<SessionStatus, string>;

const toDate = (s: string): Date | undefined => {
  if (!s) return undefined;
  const [y, m, d] = s.split('-').map(Number);
  return new Date(y, m - 1, d);
};

const fmtTime = (iso: string | null) =>
  iso ? new Date(iso).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) : '—';

export const CustodianLabAttendancePage: React.FC = () => {
  const { user: currentUser } = useAuth();
  const { labs, currentLab } = useLab();
  const semestersQuery = useSemesters();
  const st = useServerTable({ pageSize: 25 });

  // Empty string means "follow the header's currently selected lab".
  const [labOverride, setLabOverride] = useState<string>('');
  const [selectedSemesterId, setSelectedSemesterId] = useState<string>('');
  const [searchInput, setSearchInput] = useState('');
  const [debouncedQuery, setDebouncedQuery] = useState('');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [dateOpen, setDateOpen] = useState(false);
  const [selected, setSelected] = useState<LabAttendanceRow | null>(null);
  const [exporting, setExporting] = useState(false);
  const [exportingPdf, setExportingPdf] = useState(false);
  const [pdfCapModalOpen, setPdfCapModalOpen] = useState(false);

  useEffect(() => {
    const id = window.setTimeout(() => {
      setDebouncedQuery(searchInput.trim());
    }, 250);
    return () => window.clearTimeout(id);
  }, [searchInput]);

  const effectiveLabValue = labOverride || currentLab?.id || 'ALL';
  const effectiveLabId = effectiveLabValue === 'ALL' ? undefined : effectiveLabValue;
  const showingAllLabs = effectiveLabId === undefined;

  const effectiveSemesterId =
    selectedSemesterId === 'all'
      ? 'all'
      : selectedSemesterId || semestersQuery.data?.active_semester_id || undefined;
  const semesterSelectValue =
    selectedSemesterId || semestersQuery.data?.active_semester_id || 'all';

  const statusFacet = st.facet('status') as SessionStatus[];

  const filters = {
    lab_id: effectiveLabId,
    semester_id: effectiveSemesterId,
    from: dateFrom || undefined,
    to: dateTo || undefined,
    q: debouncedQuery || undefined,
    status: statusFacet.length ? statusFacet : undefined,
  };

  const attendanceQ = useLabAttendance({ ...filters, ...st.params });
  const pageItems = attendanceQ.data?.items ?? [];
  const totalMatching = attendanceQ.data?.total ?? 0;

  const datePresets = useMemo(() => {
    const today = new Date();
    const to = format(today, 'yyyy-MM-dd');
    return [
      { id: 'today', label: 'Today', from: to, to },
      { id: 'last-7d', label: 'Last 7 days', from: format(subDays(today, 6), 'yyyy-MM-dd'), to },
      { id: 'last-30d', label: 'Last 30 days', from: format(subDays(today, 29), 'yyyy-MM-dd'), to },
      { id: 'last-90d', label: 'Last 90 days', from: format(subDays(today, 89), 'yyyy-MM-dd'), to },
      { id: 'last-year', label: 'Last year', from: format(subYears(today, 1), 'yyyy-MM-dd'), to },
    ];
  }, []);

  const dateRange: DateRange = { from: toDate(dateFrom), to: toDate(dateTo) };
  const handleDateRange = (r?: DateRange) => {
    setDateFrom(r?.from ? format(r.from, 'yyyy-MM-dd') : '');
    setDateTo(r?.to ? format(r.to, 'yyyy-MM-dd') : '');
    st.reset();
  };
  const applyDatePreset = (from: string, to: string) => {
    setDateFrom(from);
    setDateTo(to);
    st.reset();
    setDateOpen(false);
  };
  const activeDatePreset = datePresets.find((p) => p.from === dateFrom && p.to === dateTo);
  const dateLabel = dateRange.from
    ? `${format(dateRange.from, 'MMM d, yyyy')} – ${dateRange.to ? format(dateRange.to, 'MMM d, yyyy') : '…'}`
    : 'Any date';
  const dateButtonLabel = activeDatePreset ? activeDatePreset.label : dateLabel;

  const labItems = [
    { value: 'ALL', label: 'All Laboratories' },
    ...labs.map((l) => ({ value: l.id, label: l.room_name })),
  ];
  const semesterItems = [
    ...(semestersQuery.data?.items ?? []).map((sem) => ({
      value: sem.id,
      label: `${sem.name} ${sem.is_active ? '(Active)' : '(Archived)'}`,
    })),
    { value: 'all', label: 'All Semesters' },
  ];

  const activeLabLabel = labItems.find((l) => l.value === effectiveLabValue)?.label ?? 'All Laboratories';
  const activeSemesterLabel = semesterItems.find((s) => s.value === semesterSelectValue)?.label ?? 'All Semesters';

  const hasFilters =
    labOverride !== '' ||
    selectedSemesterId !== '' ||
    searchInput.trim() !== '' ||
    dateFrom !== '' ||
    dateTo !== '';

  const handleExportCsv = async () => {
    setExporting(true);
    try {
      const blob = await downloadLabAttendanceCsv({
        ...filters,
        sort: st.params.sort,
        order: st.params.order,
      });
      const slug = slugifyRoomLabel(activeLabLabel);
      downloadBlob(blob, `tala-lab-attendance-${slug}-${format(new Date(), 'yyyy-MM-dd')}.csv`);
      toast.success('Laboratory attendance exported to CSV!');
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setExporting(false);
    }
  };

  const runPdfExport = async () => {
    setExportingPdf(true);
    try {
      const canReuseLoaded =
        st.params.offset === 0 &&
        attendanceQ.data &&
        attendanceQ.data.items.length >= Math.min(attendanceQ.data.total, LAB_ATTENDANCE_PDF_MAX_ROWS);

      const page = canReuseLoaded
        ? attendanceQ.data
        : await fetchLabAttendance({
            ...filters,
            sort: st.params.sort,
            order: st.params.order,
            limit: LAB_ATTENDANCE_PDF_MAX_ROWS,
            offset: 0,
          });

      const filterParts: string[] = [];
      if (statusFacet.length > 0) {
        filterParts.push(
          statusFacet.length <= 2
            ? statusFacet.map((s) => STATUS_LABEL[s]).join(', ')
            : `${statusFacet.length} states`,
        );
      }
      if (debouncedQuery) filterParts.push(`Search: "${debouncedQuery}"`);

      downloadLabAttendancePdf({
        rows: page.items,
        total: page.total,
        showRoomColumn: showingAllLabs,
        filters: {
          laboratory: activeLabLabel,
          semester: activeSemesterLabel,
          dateRange: dateLabel,
          filters: filterParts.length ? filterParts.join(' · ') : 'All entries',
        },
        generatedBy: currentUser?.full_name ?? 'Laboratory Custodian',
      });

      const capped = page.total > LAB_ATTENDANCE_PDF_MAX_ROWS;
      toast.success(
        capped
          ? `PDF exported with the latest ${LAB_ATTENDANCE_PDF_MAX_ROWS} of ${page.total.toLocaleString()} records.`
          : `Laboratory attendance PDF exported (${page.items.length} record${page.items.length === 1 ? '' : 's'}).`,
      );
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setExportingPdf(false);
    }
  };

  const handlePdfClick = () => {
    if (totalMatching === 0) {
      toast.info('No laboratory attendance records to export.');
      return;
    }
    if (totalMatching > LAB_ATTENDANCE_PDF_MAX_ROWS) {
      setPdfCapModalOpen(true);
      return;
    }
    void runPdfExport();
  };

  const columns: ColumnDef<LabAttendanceRow>[] = [
    {
      id: 'time_in',
      header: 'Date & Time In',
      meta: { className: 'font-mono text-xs tabular-nums whitespace-nowrap text-ink-secondary' },
      cell: ({ row: { original: r } }) => (
        <>
          <div className="font-semibold text-ink">{format(new Date(r.time_in), 'yyyy-MM-dd')}</div>
          <div className="text-ink-muted">In: {fmtTime(r.time_in)}</div>
        </>
      ),
    },
    {
      id: 'student',
      header: 'Student',
      cell: ({ row: { original: r } }) => (
        <>
          <div className="font-semibold text-ink text-xs">{r.full_name}</div>
          <div className="text-[11px] font-mono text-ink-muted">{r.student_id || 'ID Pending'}</div>
        </>
      ),
    },
    {
      id: 'time_out',
      header: 'Time Out',
      meta: { className: 'font-mono text-xs tabular-nums whitespace-nowrap text-ink-secondary' },
      cell: ({ row: { original: r } }) =>
        r.time_out ? (
          <>
            <div className="text-ink">{fmtTime(r.time_out)}</div>
            <div className="text-[11px] text-ink-muted">{formatLabDuration(r.time_in, r.time_out)}</div>
          </>
        ) : (
          <span className="text-ink-muted italic">In Lab / No Exit</span>
        ),
    },
    {
      id: 'pc_number',
      header: 'Workstation',
      meta: { className: 'font-mono text-xs whitespace-nowrap' },
      cell: ({ row: { original: r } }) =>
        r.pc_number ? (
          <span className="inline-flex items-center gap-1.5 font-semibold text-ink">
            <Monitor className="w-3.5 h-3.5 text-action" />
            PC-{r.pc_number.toString().padStart(2, '0')}
          </span>
        ) : (
          <span className="text-ink-muted italic">Unseated</span>
        ),
    },
    {
      id: 'room_name',
      header: showingAllLabs ? 'Laboratory & Class' : 'Class',
      cell: ({ row: { original: r } }) => (
        <div className="text-xs">
          {showingAllLabs && (
            <div className="font-semibold text-ink flex items-center gap-1">
              <Building2 className="w-3 h-3 text-action shrink-0" />
              <span>{r.room_name}</span>
            </div>
          )}
          <div className={showingAllLabs ? 'text-ink-muted' : 'font-medium text-ink'}>
            {r.subject_code} · {r.section}
          </div>
          {!showingAllLabs && <div className="text-[11px] text-ink-muted">{r.instructor_name}</div>}
        </div>
      ),
    },
    {
      id: 'status',
      header: 'Status',
      cell: ({ row: { original: r } }) => <StatusBadge status={r.status} size="sm" />,
    },
    {
      id: 'inspect',
      header: '',
      enableSorting: false,
      enableHiding: false,
      meta: { align: 'right', className: 'w-8' },
      cell: () => <ChevronRight className="w-3.5 h-3.5 text-ink-muted inline-block" />,
    },
  ];

  return (
    <div className="space-y-6 max-w-7xl mx-auto font-sans">
      <PageHeader
        title="Lab Attendance"
        description="Room-level entry and exit log for every student entering a laboratory, separate from per-class instructor attendance."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Tip label={`Generates an official CMU CISC PDF log (max ${LAB_ATTENDANCE_PDF_MAX_ROWS} entries)`} side="bottom">
              <Button
                type="button"
                variant="outline"
                disabled={exportingPdf || attendanceQ.isPending || totalMatching === 0}
                onClick={handlePdfClick}
                className="text-xs gap-2 bg-surface border-outline text-ink shadow-xs cursor-pointer"
              >
                {exportingPdf ? <Spinner className="size-3.5" /> : <FileText className="w-3.5 h-3.5" />}
                {exportingPdf ? 'Building PDF...' : 'Export PDF'}
              </Button>
            </Tip>
            <Button
              type="button"
              variant="primary"
              disabled={exporting}
              onClick={handleExportCsv}
              className="text-xs gap-2 shadow-xs cursor-pointer"
            >
              {exporting ? <Spinner className="size-3.5" /> : <Download className="w-3.5 h-3.5" />}
              {exporting ? 'Exporting...' : 'Export CSV'}
            </Button>
          </div>
        }
      />

      {/* Unified Filter Bar */}
      <div className="p-4 bg-surface rounded-xl border border-hairline shadow-xs space-y-3">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-12 gap-3">
          <div className="lg:col-span-3">
            <Label htmlFor="lab-att-room" className="block text-xs uppercase text-ink-muted mb-1 font-semibold">
              Laboratory
            </Label>
            <Select
              value={effectiveLabValue}
              items={labItems}
              onValueChange={(val) => {
                setLabOverride(val ?? 'ALL');
                st.reset();
              }}
            >
              <SelectTrigger id="lab-att-room" className="w-full text-xs h-8 bg-surface border-outline text-ink">
                <SelectValue placeholder="Select Laboratory" />
              </SelectTrigger>
              <SelectContent>
                <SelectGroup>
                  {labItems.map((l) => (
                    <SelectItem key={l.value} value={l.value}>
                      {l.label}
                    </SelectItem>
                  ))}
                </SelectGroup>
              </SelectContent>
            </Select>
          </div>

          <div className="lg:col-span-3">
            <Label htmlFor="lab-att-semester" className="block text-xs uppercase text-ink-muted mb-1 font-semibold">
              Semester
            </Label>
            <Select
              value={semesterSelectValue}
              items={semesterItems}
              onValueChange={(val) => {
                setSelectedSemesterId(val || 'all');
                st.reset();
              }}
            >
              <SelectTrigger id="lab-att-semester" className="w-full text-xs h-8 bg-surface border-outline text-ink">
                <SelectValue placeholder="Semester" />
              </SelectTrigger>
              <SelectContent>
                <SelectGroup>
                  {semesterItems.map((sem) => (
                    <SelectItem key={sem.value} value={sem.value}>
                      {sem.label}
                    </SelectItem>
                  ))}
                </SelectGroup>
              </SelectContent>
            </Select>
          </div>

          <div className="lg:col-span-3">
            <Label htmlFor="lab-att-search" className="block text-xs uppercase text-ink-muted mb-1 font-semibold">
              Student
            </Label>
            <div className="relative">
              <Search className="size-3.5 text-ink-muted absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <Input
                id="lab-att-search"
                value={searchInput}
                onChange={(e) => {
                  setSearchInput(e.target.value);
                  st.reset();
                }}
                placeholder="Search name or student ID..."
                className="h-8 pl-8 pr-7 text-xs bg-surface border-outline"
              />
              {searchInput && (
                <button
                  type="button"
                  aria-label="Clear student search"
                  onClick={() => {
                    setSearchInput('');
                    setDebouncedQuery('');
                    st.reset();
                  }}
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-ink-muted hover:text-ink cursor-pointer"
                >
                  <X className="size-3.5" />
                </button>
              )}
            </div>
          </div>

          <div className="lg:col-span-3">
            <label htmlFor="lab-att-date" className="block text-xs uppercase text-ink-muted mb-1 font-semibold">
              Date Range
            </label>
            <Popover open={dateOpen} onOpenChange={setDateOpen}>
              <PopoverTrigger
                id="lab-att-date"
                render={
                  <Button
                    type="button"
                    variant="outline"
                    title={dateLabel}
                    className="w-full justify-between h-8 px-2.5 text-xs font-normal bg-surface border-outline text-ink"
                  >
                    <span className="flex items-center gap-1.5 min-w-0">
                      <CalendarDays className="size-3.5 shrink-0 text-ink-muted" />
                      <span className={cn('truncate', !dateFrom && !dateTo ? 'text-ink-muted' : 'font-medium text-ink')}>
                        {dateButtonLabel}
                      </span>
                    </span>
                    <ChevronsUpDown className="size-3.5 shrink-0 text-ink-muted ml-1" />
                  </Button>
                }
              />
              <PopoverContent align="end" className="w-auto p-0 gap-0 overflow-hidden">
                <div className="flex flex-col sm:flex-row">
                  <div className="p-2.5 sm:w-36 border-b sm:border-b-0 sm:border-r border-hairline bg-surface-low/40 flex flex-col gap-1">
                    <div className="px-1.5 pb-1 text-[10px] font-mono font-bold uppercase tracking-wider text-ink-muted">
                      Presets
                    </div>
                    <div className="flex flex-wrap sm:flex-col gap-1">
                      {datePresets.map((preset) => {
                        const active = activeDatePreset?.id === preset.id;
                        return (
                          <button
                            key={preset.id}
                            type="button"
                            onClick={() => applyDatePreset(preset.from, preset.to)}
                            className={cn(
                              'px-2.5 py-1.5 rounded-md text-xs text-left transition-colors cursor-pointer',
                              active
                                ? 'bg-navy text-white font-semibold'
                                : 'text-ink-secondary hover:bg-surface-mid/70 hover:text-ink',
                            )}
                          >
                            {preset.label}
                          </button>
                        );
                      })}
                    </div>
                    {(dateFrom || dateTo) && (
                      <Button
                        type="button"
                        variant="ghost"
                        size="xs"
                        className="mt-auto pt-1 text-xs text-ink-muted hover:text-ink justify-start px-2.5"
                        onClick={() => {
                          handleDateRange(undefined);
                          setDateOpen(false);
                        }}
                      >
                        Clear range
                      </Button>
                    )}
                  </div>

                  <div className="p-2">
                    <Calendar
                      mode="range"
                      selected={dateRange}
                      defaultMonth={dateRange.to ?? dateRange.from}
                      onSelect={handleDateRange}
                    />
                  </div>
                </div>
              </PopoverContent>
            </Popover>
          </div>
        </div>

        {hasFilters && (
          <div className="pt-2.5 border-t border-hairline flex justify-end">
            <Button
              type="button"
              variant="ghost"
              size="xs"
              className="text-xs text-ink-muted hover:text-ink"
              onClick={() => {
                setLabOverride('');
                setSelectedSemesterId('');
                setSearchInput('');
                setDebouncedQuery('');
                setDateFrom('');
                setDateTo('');
                st.reset();
              }}
            >
              Reset filters
            </Button>
          </div>
        )}
      </div>

      {/* Lab Attendance Data Table */}
      <DataTable
        tableId="custodian-lab-attendance"
        columns={columns}
        data={pageItems}
        getRowId={(r) => r.id}
        server={st}
        total={totalMatching}
        isLoading={attendanceQ.isPending}
        isFetching={attendanceQ.isFetching}
        error={attendanceQ.isError ? errorMessage(attendanceQ.error) : null}
        onRowClick={(r) => setSelected(r)}
        facets={[{ columnId: 'status', title: 'Status', options: STATUS_OPTIONS }]}
        empty={
          <Empty className="py-12">
            <EmptyMedia>
              <ClipboardList className="w-8 h-8 text-ink-muted/50" />
            </EmptyMedia>
            <EmptyHeader>
              <EmptyTitle className="font-semibold text-ink text-sm">No Laboratory Attendance Records</EmptyTitle>
              <EmptyDescription className="text-xs text-ink-muted">
                No student entries match the selected laboratory, semester, student search, or dates.
              </EmptyDescription>
            </EmptyHeader>
          </Empty>
        }
      />

      {/* Entry Detail Drawer */}
      <SlideOverDrawer
        isOpen={selected !== null}
        onClose={() => setSelected(null)}
        title={selected ? selected.full_name : 'Entry Details'}
        subtitle={
          selected
            ? `${selected.room_name} · ${format(new Date(selected.time_in), 'yyyy-MM-dd HH:mm:ss')}`
            : undefined
        }
        width="sm:max-w-lg"
      >
        {selected && (
          <div className="space-y-4 text-xs">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 p-3.5 rounded-xl bg-surface-low border border-hairline">
              <div>
                <div className="text-[11px] uppercase font-semibold text-ink-muted">Laboratory</div>
                <div className="font-semibold text-ink mt-0.5">{selected.room_name}</div>
              </div>
              <div>
                <div className="text-[11px] uppercase font-semibold text-ink-muted">Student ID</div>
                <div className="font-mono text-ink mt-0.5">{selected.student_id || 'ID Pending'}</div>
              </div>
              <div>
                <div className="text-[11px] uppercase font-semibold text-ink-muted">Time In</div>
                <div className="font-mono text-ink mt-0.5">
                  {format(new Date(selected.time_in), 'yyyy-MM-dd hh:mm:ss a')}
                </div>
              </div>
              <div>
                <div className="text-[11px] uppercase font-semibold text-ink-muted">Time Out</div>
                <div className="font-mono text-ink mt-0.5">
                  {selected.time_out ? format(new Date(selected.time_out), 'yyyy-MM-dd hh:mm:ss a') : 'No exit recorded'}
                </div>
              </div>
              <div>
                <div className="text-[11px] uppercase font-semibold text-ink-muted">Duration</div>
                <div className="font-mono text-ink mt-0.5">
                  {formatLabDuration(selected.time_in, selected.time_out)}
                </div>
              </div>
              <div>
                <div className="text-[11px] uppercase font-semibold text-ink-muted">Workstation</div>
                <div className="font-mono text-ink mt-0.5">
                  {selected.pc_number ? `PC-${selected.pc_number.toString().padStart(2, '0')}` : 'Unseated'}
                </div>
              </div>
              <div>
                <div className="text-[11px] uppercase font-semibold text-ink-muted">Class</div>
                <div className="font-semibold text-ink mt-0.5">
                  {selected.subject_code} · {selected.section}
                </div>
              </div>
              <div>
                <div className="text-[11px] uppercase font-semibold text-ink-muted">Instructor</div>
                <div className="text-ink mt-0.5">{selected.instructor_name}</div>
              </div>
              <div className="sm:col-span-2 pt-2 border-t border-hairline/70 flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className="text-[11px] uppercase font-semibold text-ink-muted">Status</span>
                  <StatusBadge status={selected.status} size="sm" />
                </div>
                <div className="flex items-center gap-2">
                  <span className="text-[11px] uppercase font-semibold text-ink-muted">Review</span>
                  <StatusBadge status={selected.review_status} size="sm" />
                </div>
              </div>
            </div>

            <div className="p-3.5 rounded-xl bg-surface-low border border-hairline space-y-1.5">
              <div className="text-[11px] font-mono font-bold uppercase tracking-wider text-ink-muted">
                Audit Notes
              </div>
              {selected.notes.length > 0 ? (
                <div className="text-status-red-text font-medium">
                  {selected.notes.map(noteLabel).join(', ')}
                </div>
              ) : (
                <div className="text-status-teal-text font-medium flex items-center gap-1.5">
                  <ShieldCheck className="w-3.5 h-3.5 text-status-teal-dot" />
                  Standard verified entry
                </div>
              )}
            </div>
          </div>
        )}
      </SlideOverDrawer>

      {/* PDF Row-Cap Choice Modal */}
      <Modal
        isOpen={pdfCapModalOpen}
        onClose={() => setPdfCapModalOpen(false)}
        title="PDF Export Limit Reached"
        subtitle={`PDF reports are capped at ${LAB_ATTENDANCE_PDF_MAX_ROWS} entries to keep generation fast and readable.`}
        maxWidth="sm:max-w-md"
      >
        <div className="space-y-4 text-xs">
          <Alert className="py-2.5 px-3 bg-status-amber-bg/50 border-status-amber-dot/30">
            <AlertTriangle className="size-4 text-status-amber-text" />
            <AlertDescription className="text-xs text-status-amber-text">
              Your current filters match{' '}
              <span className="font-mono font-bold tabular-nums">{totalMatching.toLocaleString()}</span> laboratory
              attendance records. Narrow the laboratory, date range, or student filter to fit within{' '}
              {LAB_ATTENDANCE_PDF_MAX_ROWS}, export only the latest {LAB_ATTENDANCE_PDF_MAX_ROWS} entries as PDF, or
              export the full set as CSV.
            </AlertDescription>
          </Alert>

          <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2 pt-1">
            <Button type="button" variant="subtle" size="sm" onClick={() => setPdfCapModalOpen(false)}>
              Narrow Filters
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={exporting}
              onClick={() => {
                setPdfCapModalOpen(false);
                void handleExportCsv();
              }}
              className="gap-1.5"
            >
              <Download className="size-3.5" />
              Export All as CSV
            </Button>
            <Button
              type="button"
              variant="primary"
              size="sm"
              disabled={exportingPdf}
              onClick={() => {
                setPdfCapModalOpen(false);
                void runPdfExport();
              }}
              className="gap-1.5"
            >
              <FileText className="size-3.5" />
              Export Latest {LAB_ATTENDANCE_PDF_MAX_ROWS} as PDF
            </Button>
          </div>
        </div>
      </Modal>
    </div>
  );
};
