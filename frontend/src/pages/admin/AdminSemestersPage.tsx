import React, { useState } from 'react';
import type { ColumnDef } from '@tanstack/react-table';
import { errorMessage } from '@/lib/api';
import { useSemesters } from '@/lib/queries';
import { DataTable } from '@/components/app/data-table';
import { PageHeader } from '@/components/app/page-header';
import { SemesterAdvanceDialog } from './SemesterAdvanceDialog';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '@/components/ui/empty';
import type { Semester } from '@/types/api';
import { Archive, CalendarCheck2, CalendarRange, Layers } from 'lucide-react';

export const AdminSemestersPage: React.FC = () => {
  const semestersQ = useSemesters();
  const [advanceOpen, setAdvanceOpen] = useState(false);
  const semesters = semestersQ.data?.items ?? [];
  const activeSemester = semesters.find((s) => s.is_active) ?? null;

  const columns: ColumnDef<Semester>[] = [
    {
      id: 'name',
      header: 'Semester',
      accessorFn: (s) => s.name,
      meta: { className: 'font-semibold text-ink' },
    },
    {
      id: 'status',
      header: 'Status',
      enableSorting: false,
      cell: ({ row: { original: s } }) =>
        s.is_active ? (
          <Badge variant="secondary" className="bg-status-teal-bg text-status-teal-text gap-1.5">
            <span className="size-1.5 rounded-full bg-status-teal-dot animate-pulse" />
            Active
          </Badge>
        ) : (
          <Badge variant="secondary" className="bg-status-slate-bg text-status-slate-text">
            Archived
          </Badge>
        ),
    },
    {
      id: 'schedule_count',
      header: 'Schedules',
      accessorFn: (s) => s.schedule_count,
      meta: { align: 'right', className: 'font-mono text-xs tabular-nums text-ink-secondary' },
    },
    {
      id: 'created_at',
      header: 'Started',
      accessorFn: (s) => s.created_at,
      meta: { className: 'font-mono text-xs tabular-nums text-ink-muted' },
      cell: ({ row: { original: s } }) => new Date(s.created_at).toLocaleDateString(),
    },
    {
      id: 'ended_at',
      header: 'Ended',
      accessorFn: (s) => s.ended_at ?? '',
      meta: { className: 'font-mono text-xs tabular-nums text-ink-muted' },
      cell: ({ row: { original: s } }) => (s.ended_at ? new Date(s.ended_at).toLocaleDateString() : '—'),
    },
  ];

  return (
    <div className="space-y-6 max-w-7xl mx-auto font-sans">
      <PageHeader
        title="Semesters"
        description="Manage academic terms. Advancing to the next semester archives current schedules, clears student-section bindings, and archives active enrollment batches."
        badge={
          activeSemester && (
            <Badge variant="secondary" className="bg-status-teal-bg text-status-teal-text gap-1.5 font-mono text-xs">
              <span className="size-1.5 rounded-full bg-status-teal-dot animate-pulse" />
              {activeSemester.name}
            </Badge>
          )
        }
        actions={
          <Button
            type="button"
            variant="primary"
            className="text-xs gap-2 shadow-xs cursor-pointer"
            onClick={() => setAdvanceOpen(true)}
          >
            <CalendarRange className="w-3.5 h-3.5" />
            Next Semester
          </Button>
        }
      />

      {semestersQ.isError && (
        <Alert variant="destructive" className="py-2.5 px-3.5">
          <AlertDescription className="text-xs">{errorMessage(semestersQ.error)}</AlertDescription>
        </Alert>
      )}

      {/* KPI Strip — matches Custodian Live Map */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
        <div className="px-3.5 py-2.5 bg-surface rounded-xl border border-hairline shadow-xs flex items-center justify-between gap-2">
          <div className="min-w-0">
            <div className="text-[11px] font-medium text-ink-muted">Active Semester</div>
            <div className="text-base font-display font-bold text-ink truncate">
              {activeSemester?.name ?? 'None'}
            </div>
          </div>
          <CalendarCheck2 className="w-4 h-4 text-status-teal-dot shrink-0" />
        </div>
        <div className="px-3.5 py-2.5 bg-surface rounded-xl border border-hairline shadow-xs flex items-center justify-between gap-2">
          <div>
            <div className="text-[11px] font-medium text-ink-muted">Active Term Schedules</div>
            <div className="text-xl font-display font-bold text-ink tabular-nums">
              {activeSemester?.schedule_count ?? 0}
            </div>
          </div>
          <Layers className="w-4 h-4 text-action shrink-0" />
        </div>
        <div className="px-3.5 py-2.5 bg-surface rounded-xl border border-hairline shadow-xs flex items-center justify-between gap-2">
          <div>
            <div className="text-[11px] font-medium text-ink-muted">Archived Semesters</div>
            <div className="text-xl font-display font-bold text-ink-secondary tabular-nums">
              {semesters.filter((s) => !s.is_active).length}
            </div>
          </div>
          <Archive className="w-4 h-4 text-ink-muted shrink-0" />
        </div>
      </div>

      <DataTable
        tableId="admin-semesters"
        columns={columns}
        data={semesters}
        getRowId={(s) => s.id}
        isLoading={semestersQ.isPending}
        isFetching={semestersQ.isFetching}
        empty={
          <Empty className="py-12">
            <EmptyMedia><CalendarRange className="w-8 h-8 text-ink-muted/50" /></EmptyMedia>
            <EmptyHeader>
              <EmptyTitle className="font-semibold text-ink text-sm">No semesters configured yet</EmptyTitle>
              <EmptyDescription className="text-xs text-ink-muted">
                Use Next Semester to initialize the first academic term.
              </EmptyDescription>
            </EmptyHeader>
          </Empty>
        }
      />

      <SemesterAdvanceDialog open={advanceOpen} onClose={() => setAdvanceOpen(false)} />
    </div>
  );
};
