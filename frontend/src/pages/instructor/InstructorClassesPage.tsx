import React, { useState } from 'react';
import { useSchedules } from '@/lib/queries';
import { errorMessage } from '@/lib/api';
import { PageHeader } from '@/components/app/page-header';
import { DataTable, RowActions } from '@/components/app/data-table';
import type { ColumnDef } from '@tanstack/react-table';
import { RosterDrawer } from '@/components/app/roster-drawer';
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '@/components/ui/empty';
import type { Schedule } from '@/types/api';
import { BookOpen, Users } from 'lucide-react';

const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

export const InstructorClassesPage: React.FC = () => {
  const { data, isPending, error } = useSchedules({});
  const [target, setTarget] = useState<Schedule | null>(null);

  const mine = [...(data?.items ?? [])].sort((a, b) => a.day_of_week - b.day_of_week || a.start_time.localeCompare(b.start_time));

  const columns: ColumnDef<Schedule>[] = [
    { id: 'class', header: 'Class', accessorFn: (s) => s.subject_code, meta: { className: 'font-semibold text-ink' } },
    { id: 'room', header: 'Room', accessorFn: (s) => s.room_name, meta: { className: 'text-ink-secondary' } },
    { id: 'day', header: 'Day', accessorFn: (s) => String(s.day_of_week), sortingFn: (a, b) => a.original.day_of_week - b.original.day_of_week, filterFn: 'arrIncludesSome', cell: ({ row }) => DAYS[row.original.day_of_week] },
    { id: 'time', header: 'Time', accessorFn: (s) => s.start_time, cell: ({ row: { original: s } }) => `${s.start_time.slice(0, 5)} – ${s.end_time.slice(0, 5)}`, meta: { className: 'font-mono' } },
    {
      id: 'enrolled',
      header: 'Enrolled',
      accessorFn: (s) => s.roster_size,
      cell: ({ row }) => (row.original.roster_size === 0 ? <span className="text-ink-muted italic">Open class</span> : <span className="font-mono">{row.original.roster_size}</span>),
    },
    {
      id: 'actions',
      header: 'Roster',
      enableSorting: false,
      enableHiding: false,
      meta: { align: 'right' },
      cell: ({ row: { original: s } }) => <RowActions label={s.subject_code} items={[{ label: 'Manage roster', icon: <Users />, onSelect: () => setTarget(s) }]} />,
    },
  ];

  return (
    <div className="space-y-6 max-w-7xl mx-auto font-sans">
      <PageHeader
        title="My Classes"
        description="Manage who is enrolled in each of your classes. Students who tap in but are not on a class roster are flagged for your review."
      />

      <DataTable
        tableId="instructor-classes"
        columns={columns}
        data={mine}
        getRowId={(s) => s.id}
        isLoading={isPending}
        error={error ? errorMessage(error) : null}
        facets={[{ columnId: 'day', title: 'Day', options: DAYS.map((d, i) => ({ value: String(i), label: d })) }]}
        empty={
          <Empty className="py-12">
            <EmptyMedia>
              <BookOpen className="w-8 h-8 text-ink-muted/50" />
            </EmptyMedia>
            <EmptyHeader>
              <EmptyTitle className="font-semibold text-ink text-sm">No classes assigned</EmptyTitle>
              <EmptyDescription className="text-xs text-ink-muted">
                The lab custodian assigns class schedules to you. They will appear here.
              </EmptyDescription>
            </EmptyHeader>
          </Empty>
        }
      />

      <RosterDrawer schedule={target} onClose={() => setTarget(null)} />
    </div>
  );
};
