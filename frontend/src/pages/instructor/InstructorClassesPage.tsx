import React, { useState } from 'react';
import { useSchedules, useSemesters } from '@/lib/queries';
import { errorMessage } from '@/lib/api';
import { PageHeader } from '@/components/app/page-header';
import { DataTable, RowActions } from '@/components/app/data-table';
import type { ColumnDef } from '@tanstack/react-table';
import { RosterDrawer } from '@/components/app/roster-drawer';
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '@/components/ui/empty';
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import type { Schedule } from '@/types/api';
import { BookOpen, Users } from 'lucide-react';

const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

export const InstructorClassesPage: React.FC = () => {
  const semestersQuery = useSemesters();
  const [selectedSemesterId, setSelectedSemesterId] = useState<string>('');
  const effectiveSemesterId =
    selectedSemesterId === 'all'
      ? undefined
      : selectedSemesterId || semestersQuery.data?.active_semester_id || undefined;
  const semesterSelectValue =
    selectedSemesterId || semestersQuery.data?.active_semester_id || 'all';

  const { data, isPending, error } = useSchedules(
    effectiveSemesterId ? { semester_id: effectiveSemesterId } : selectedSemesterId === 'all' ? { semester_id: 'all' } : {},
  );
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
      cell: ({ row }) => <span className="font-mono">{row.original.roster_size}</span>,
    },
    {
      id: 'actions',
      header: 'Roster',
      enableSorting: false,
      enableHiding: false,
      meta: { align: 'right' },
      cell: ({ row: { original: s } }) => (
        <RowActions
          label={s.subject_code}
          items={[{ label: s.semester_is_active === false ? 'View roster' : 'Manage roster', icon: <Users />, onSelect: () => setTarget(s) }]}
        />
      ),
    },
  ];

  return (
    <div className="space-y-6 max-w-7xl mx-auto font-sans">
      <PageHeader
        title="My Classes"
        description="Manage the students enrolled in each of your classes. Only students on the roster can tap in at the door kiosk."
        actions={
          <Select
            value={semesterSelectValue}
            items={[
              ...(semestersQuery.data?.items ?? []).map((sem) => ({
                value: sem.id,
                label: `${sem.name} ${sem.is_active ? '(Active)' : '(Archived)'}`,
              })),
              { value: 'all', label: 'All Semesters' },
            ]}
            onValueChange={(v) => setSelectedSemesterId(v || 'all')}
          >
            <SelectTrigger className="w-[220px] h-8 text-xs bg-surface border-outline text-ink">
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
        }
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
