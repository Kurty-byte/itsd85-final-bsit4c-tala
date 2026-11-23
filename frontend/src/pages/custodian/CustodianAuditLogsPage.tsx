import React, { useState } from 'react';
import { useLab } from '@/lib/lab';
import { downloadBlob, errorMessage } from '@/lib/api';
import { exportSessionsCsv, useSemesters, useSessions, useWorkstations } from '@/lib/queries';
import { Button } from '@/components/ui/button';
import { PageHeader } from '@/components/app/page-header';
import { Calendar } from '@/components/ui/calendar';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { StatusBadge } from '@/components/app/status-badge';
import { format } from 'date-fns';
import type { DateRange } from 'react-day-picker';
import { Label } from '@/components/ui/label';
import { Spinner } from '@/components/ui/spinner';
import { DataTable, useServerTable } from '@/components/app/data-table';
import type { ColumnDef } from '@tanstack/react-table';
import type { ReviewState, SessionStatus, SessionView } from '@/types/api';
import {
  Select,
  SelectTrigger,
  SelectValue,
  SelectContent,
  SelectGroup,
  SelectItem,
} from '../../components/ui/select';
import {
  Empty,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
  EmptyDescription,
} from '../../components/ui/empty';
import { toast } from 'sonner';
import { noteLabel } from '../../lib/utils';
import {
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
  const { currentLab } = useLab();

  const semestersQuery = useSemesters();
  const [selectedSemesterId, setSelectedSemesterId] = useState<string>('');
  const effectiveSemesterId =
    selectedSemesterId === 'all'
      ? 'all'
      : selectedSemesterId || semestersQuery.data?.active_semester_id || undefined;
  const semesterSelectValue =
    selectedSemesterId || semestersQuery.data?.active_semester_id || 'all';

  const [selectedWorkstationId, setSelectedWorkstationId] = useState<string>('ALL');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [now] = useState(() => Date.now());
  const st = useServerTable({ pageSize: 10 });

  const wsQuery = useWorkstations({ lab_id: currentLab?.id, limit: 200 }, Boolean(currentLab));
  const labWorkstations = wsQuery.data?.items ?? [];

  const sessionsQuery = useSessions({
    semester_id: effectiveSemesterId,
    workstation_id: selectedWorkstationId === 'ALL' ? undefined : selectedWorkstationId,
    from: dateFrom,
    to: dateTo,
    has_workstation: true, // sessions that never claimed a PC are not equipment evidence
    status: st.facet('status') as SessionStatus[],
    review_status: st.facet('review_status') as ReviewState[],
    ...st.params,
  });
  const pageItems = sessionsQuery.data?.items ?? [];
  const total = sessionsQuery.data?.total ?? 0;

  const changeWorkstation = (id: string) => { setSelectedWorkstationId(id); st.reset(); };
  const dateRange: DateRange = { from: toDate(dateFrom), to: toDate(dateTo) };
  const changeDateRange = (r?: DateRange) => {
    setDateFrom(toIso(r?.from));
    setDateTo(toIso(r?.to));
    st.reset();
  };
  const dateLabel = dateRange.from
    ? `${format(dateRange.from, 'MMM d, yyyy')} – ${dateRange.to ? format(dateRange.to, 'MMM d, yyyy') : '…'}`
    : 'Any date';

  const columns: ColumnDef<SessionView>[] = [
    {
      id: 'pc_number',
      header: 'Terminal',
      meta: { className: 'font-mono font-bold text-ink' },
      cell: ({ row }) => (
        <span className="inline-flex items-center gap-1.5">
          <Monitor className="w-3.5 h-3.5 text-action" />
          PC-{row.original.pc_number?.toString().padStart(2, '0')}
        </span>
      ),
    },
    {
      id: 'student',
      header: 'Accountable Student',
      cell: ({ row: { original: s } }) => (
        <>
          <div className="font-semibold text-ink">{s.full_name}</div>
          <div className="text-xs font-mono text-ink-muted">{s.student_id || 'ID Pending'}</div>
        </>
      ),
    },
    {
      id: 'time_in',
      header: 'Time In / Out',
      meta: { className: 'font-mono text-xs text-ink-secondary' },
      cell: ({ row: { original: s } }) => (
        <>
          <div>In: {new Date(s.time_in).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}</div>
          <div className="text-ink-muted">
            Out: {s.time_out ? new Date(s.time_out).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) : 'In Session'}
          </div>
        </>
      ),
    },
    {
      id: 'duration',
      header: 'Duration',
      enableSorting: false,
      meta: { className: 'font-mono text-ink' },
      cell: ({ row: { original: s } }) => `${Math.round(((s.time_out ? new Date(s.time_out).getTime() : now) - new Date(s.time_in).getTime()) / 60000)} mins`,
    },
    { id: 'status', header: 'Session State', cell: ({ row }) => <StatusBadge status={row.original.status} size="sm" /> },
    {
      id: 'notes',
      header: 'Notes',
      enableSorting: false,
      meta: { className: 'text-xs' },
      cell: ({ row: { original: s } }) =>
        s.notes.length > 0 ? (
          <span className="text-status-red-text font-semibold">{s.notes.map(noteLabel).join(', ')}</span>
        ) : (
          <span className="text-status-teal-text font-medium flex items-center gap-1">
            <ShieldCheck className="w-3 h-3 text-status-teal-dot" />
            Verified
          </span>
        ),
    },
    { id: 'review_status', header: 'Review Decision', cell: ({ row }) => <StatusBadge status={row.original.review_status} size="sm" /> },
  ];

  const [exporting, setExporting] = useState(false);
  const handleExportAuditCsv = async () => {
    setExporting(true);
    try {
      const blob = await exportSessionsCsv({
        semester_id: effectiveSemesterId,
        workstation_id: selectedWorkstationId === 'ALL' ? undefined : selectedWorkstationId,
        from: dateFrom || undefined,
        to: dateTo || undefined,
        has_workstation: true,
        status: st.facet('status') as SessionStatus[],
        review_status: st.facet('review_status') as ReviewState[],
      });
      downloadBlob(blob, `smartlab_hardware_audit${dateFrom ? `_from-${dateFrom}` : ''}${dateTo ? `_to-${dateTo}` : ''}.csv`);
      toast.success('Equipment audit logs exported to CSV!');
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setExporting(false);
    }
  };

  return (
    <div className="space-y-6 max-w-7xl mx-auto font-sans">
      <PageHeader
        title="Equipment Accountability Audit Trail"
        description="See who used each computer and when, to trace damaged or missing equipment."
        actions={
          <Button
            variant="primary"
            onClick={handleExportAuditCsv}
            disabled={exporting}
            className="text-xs gap-2 shadow-xs cursor-pointer"
          >
            {exporting ? <Spinner className="size-3.5" /> : <Download className="w-3.5 h-3.5" />}
            {exporting ? 'Exporting...' : 'Export Audit Log (CSV)'}
          </Button>
        }
      />

      {/* Filter Bar */}
      <div className="p-4 bg-surface rounded-xl border border-hairline shadow-xs space-y-3">
        <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
          {/* Semester Selector */}
          <div className="sm:col-span-4">
            <Label htmlFor="audit-semester" className="block text-xs uppercase text-ink-muted mb-1 font-semibold">
              Semester
            </Label>
            <Select
              value={semesterSelectValue}
              items={[
                ...(semestersQuery.data?.items ?? []).map((sem) => ({
                  value: sem.id,
                  label: `${sem.name} ${sem.is_active ? '(Active)' : '(Archived)'}`,
                })),
                { value: 'all', label: 'All Semesters' },
              ]}
              onValueChange={(val) => {
                setSelectedSemesterId(val || 'all');
                st.reset();
              }}
            >
              <SelectTrigger id="audit-semester" className="w-full text-xs h-8 bg-surface border-outline text-ink">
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

          {/* Workstation Selector */}
          <div className="sm:col-span-4">
            <Label htmlFor="audit-workstation" className="block text-xs uppercase text-ink-muted mb-1 font-semibold">
              Filter by Workstation
            </Label>
            <Select
              value={selectedWorkstationId}
              onValueChange={(val) => changeWorkstation(val || 'ALL')}
            >
              <SelectTrigger id="audit-workstation" className="w-full text-xs h-8 bg-surface border-outline text-ink">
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
        </div>
        {(selectedSemesterId !== '' || selectedWorkstationId !== 'ALL' || dateFrom !== '' || dateTo !== '') && (
          <div className="flex justify-end">
            <Button
              type="button"
              variant="ghost"
              size="xs"
              className="text-xs text-ink-muted hover:text-ink"
              onClick={() => {
                setSelectedSemesterId('');
                setSelectedWorkstationId('ALL');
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

      {/* Audit Data Table */}
      <DataTable
        tableId="custodian-audit"
        columns={columns}
        data={pageItems}
        getRowId={(s) => s.id}
        server={st}
        total={total}
        isLoading={sessionsQuery.isPending}
        isFetching={sessionsQuery.isFetching}
        error={sessionsQuery.isError ? errorMessage(sessionsQuery.error) : null}
        facets={[
          { columnId: 'status', title: 'State', options: (['PENDING_SEAT', 'OCCUPIED', 'AWAITING_TIMEOUT', 'COMPLETED', 'UNVERIFIED_EXIT', 'EXPIRED'] as const).map((v) => ({ value: v, label: v.replace('_', ' ').toLowerCase().replace(/^./, (c) => c.toUpperCase()) })) },
          { columnId: 'review_status', title: 'Review', options: (['NONE', 'PENDING_REVIEW', 'APPROVED', 'REJECTED'] as const).map((v) => ({ value: v, label: v.replace('_', ' ').toLowerCase().replace(/^./, (c) => c.toUpperCase()) })) },
        ]}
        empty={
          <Empty className="py-12">
            <EmptyMedia>
              <FileSpreadsheet className="w-8 h-8 text-ink-muted/50" />
            </EmptyMedia>
            <EmptyHeader>
              <EmptyTitle className="font-semibold text-ink text-sm">No Hardware Usage Records</EmptyTitle>
              <EmptyDescription className="text-xs text-ink-muted">
                No records match the selected terminal or dates.
              </EmptyDescription>
            </EmptyHeader>
          </Empty>
        }
      />
    </div>
  );
};
