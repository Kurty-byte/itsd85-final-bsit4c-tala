import React, { useState } from 'react';
import { errorMessage } from '@/lib/api';
import { useLab } from '@/lib/lab';
import { useCreateSchedule, useDeleteSchedule, useSchedules, useUpdateSchedule, useUsers, type ScheduleInput } from '@/lib/queries';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Field, FieldLabel } from '@/components/ui/field';
import { Card } from '@/components/ui/card';
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { TablePagination } from '@/components/app/table-pagination';
import { Modal } from '@/components/app/modal';
import { RosterDrawer } from '@/components/app/roster-drawer';
import { useNow } from '../../lib/useNow';
import {
  Table,
  TableHeader,
  TableBody,
  TableHead,
  TableRow,
  TableCell,
} from '../../components/ui/table';
import { Alert, AlertDescription } from '../../components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Spinner } from '@/components/ui/spinner';
import { TableSkeleton } from '@/components/app/skeletons';
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from '@/components/ui/empty';
import { toast } from 'sonner';
import type { Schedule } from '../../types/api';
import { Clock, User, Plus, Pencil, Trash2, Users } from 'lucide-react';

type FormInput = Omit<ScheduleInput, 'lab_id'>;
const dayNames = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

export const CustodianSchedulesPage: React.FC = () => {
  const { currentLab } = useLab();
  if (!currentLab) return <p className="text-xs text-ink-muted">No laboratory available.</p>;
  return <SchedulesView lab={currentLab} />;
};

const SchedulesView: React.FC<{ lab: { id: string; room_name: string } }> = ({ lab: currentLab }) => {
  const [page, setPage] = useState(1);
  const [pageSize, setPageSizeState] = useState(5);
  const schedulesQuery = useSchedules({ lab_id: currentLab.id, limit: pageSize, offset: (page - 1) * pageSize });
  const instructorsQuery = useUsers({ role: 'INSTRUCTOR', limit: 200 });
  const createSchedule = useCreateSchedule();
  const updateSchedule = useUpdateSchedule();
  const deleteSchedule = useDeleteSchedule();

  const pageItems = schedulesQuery.data?.items ?? [];
  const total = schedulesQuery.data?.total ?? 0;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const from = total === 0 ? 0 : (page - 1) * pageSize + 1;
  const to = Math.min(total, page * pageSize);
  const setPageSize = (n: number) => { setPageSizeState(n); setPage(1); };
  const instructors = instructorsQuery.data?.items ?? [];
  const nowDate = new Date(useNow());
  const nowTime = `${String(nowDate.getHours()).padStart(2, '0')}:${String(nowDate.getMinutes()).padStart(2, '0')}:00`;
  const isActiveNow = (s: Schedule) => s.day_of_week === nowDate.getDay() && s.start_time <= nowTime && nowTime < s.end_time;

  const emptyForm: FormInput = {
    instructor_id: instructors[0]?.id ?? '',
    subject_code: '',
    day_of_week: new Date().getDay(),
    start_time: '08:00',
    end_time: '12:00',
  };
  const [form, setForm] = useState<{ id: string | null; input: FormInput } | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [rosterTarget, setRosterTarget] = useState<Schedule | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<Schedule | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const openAdd = () => {
    setFormError(null);
    setForm({ id: null, input: emptyForm });
  };
  const openEdit = (sched: Schedule) => {
    setFormError(null);
    setForm({
      id: sched.id,
      input: {
        instructor_id: sched.instructor_id,
        subject_code: sched.subject_code,
        day_of_week: sched.day_of_week,
        start_time: sched.start_time.slice(0, 5),
        end_time: sched.end_time.slice(0, 5),
      },
    });
  };
  const setField = <K extends keyof FormInput>(key: K, value: FormInput[K]) =>
    setForm((f) => (f ? { ...f, input: { ...f.input, [key]: value } } : f));
  const handleSubmitForm = (e: React.FormEvent) => {
    e.preventDefault();
    if (!form) return;
    const body: ScheduleInput = { lab_id: currentLab.id, ...form.input };
    const wasEdit = Boolean(form.id);
    const opts = {
      onSuccess: () => { toast.success(wasEdit ? 'Schedule updated' : 'Schedule added'); setForm(null); },
      onError: (err: unknown) => setFormError(errorMessage(err)),
    };
    if (form.id) updateSchedule.mutate({ id: form.id, ...body }, opts);
    else createSchedule.mutate(body, opts);
  };
  const handleConfirmDelete = () => {
    if (!deleteTarget) return;
    deleteSchedule.mutate(deleteTarget.id, {
      onSuccess: () => { toast.success('Schedule deleted'); setDeleteTarget(null); },
      onError: (err) => { setDeleteError(errorMessage(err)); toast.error(errorMessage(err)); },
    });
  };

  if (schedulesQuery.isPending)
    return (
      <Card className="border border-hairline shadow-sm overflow-hidden">
        <TableSkeleton rows={5} cols={6} />
      </Card>
    );
  if (schedulesQuery.isError)
    return (
      <Alert variant="destructive" className="py-2 px-3">
        <AlertDescription className="text-xs">{errorMessage(schedulesQuery.error)}</AlertDescription>
      </Alert>
    );


  return (
    <div className="space-y-6 max-w-7xl mx-auto font-sans">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-2 border-b border-hairline">
        <div>
          <h1 className="font-display font-bold text-xl text-ink">Class Schedules</h1>
          <p className="text-xs text-ink-muted mt-0.5">
            Manage class schedules and rosters for {currentLab.room_name}. Taps only count inside a schedule's day and time.
          </p>
        </div>
        <Button variant="primary" onClick={openAdd} className="text-xs gap-2 shadow-xs cursor-pointer self-start sm:self-auto">
          <Plus className="w-3.5 h-3.5" />
          Add Schedule
        </Button>
      </div>

      <div className="space-y-3">
        <Card className="border border-hairline shadow-sm overflow-hidden">
          <Table>
            <TableHeader className="bg-surface-low border-b border-hairline text-ink-muted uppercase text-xs tracking-wider select-none">
              <TableRow>
                <TableHead className="py-3 px-4">Subject Code & Course</TableHead>
                <TableHead className="py-3 px-4">Instructor</TableHead>
                <TableHead className="py-3 px-4">Day of Week</TableHead>
                <TableHead className="py-3 px-4">Time Slot</TableHead>
                <TableHead className="py-3 px-4">Status</TableHead>
                <TableHead className="py-3 px-4 text-right">Actions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody className="divide-y divide-hairline">
              {pageItems.length === 0 && (
                <TableRow>
                  <TableCell colSpan={6}>
                    <Empty className="py-10">
                      <EmptyHeader>
                        <EmptyTitle className="font-semibold text-ink text-sm">No class schedules yet</EmptyTitle>
                        <EmptyDescription className="text-xs text-ink-muted">Use Add Schedule to create the first class slot.</EmptyDescription>
                      </EmptyHeader>
                    </Empty>
                  </TableCell>
                </TableRow>
              )}
              {pageItems.map((sched) => (
                <TableRow key={sched.id} className="hover:bg-surface-low/60 transition-colors">
                  <TableCell className="py-3 px-4 font-semibold text-ink">
                    {sched.subject_code}
                  </TableCell>

                  <TableCell className="py-3 px-4 text-ink-secondary">
                    <span className="flex items-center gap-1.5">
                      <User className="w-3.5 h-3.5 text-ink-muted" />
                      {sched.instructor_name || 'Unassigned'}
                    </span>
                  </TableCell>

                  <TableCell className="py-3 px-4 font-mono text-ink">
                    {dayNames[sched.day_of_week] || 'Weekly'}
                  </TableCell>

                  <TableCell className="py-3 px-4 font-mono text-ink">
                    <span className="flex items-center gap-1.5 text-action font-medium">
                      <Clock className="w-3.5 h-3.5" />
                      {sched.start_time.slice(0, 5)} – {sched.end_time.slice(0, 5)}
                    </span>
                  </TableCell>

                  <TableCell className="py-3 px-4">
                    {isActiveNow(sched) ? (
                      <Badge variant="secondary" className="bg-status-teal-bg text-status-teal-text">Active now</Badge>
                    ) : (
                      <Badge variant="secondary" className="bg-status-slate-bg text-status-slate-text">Scheduled</Badge>
                    )}
                  </TableCell>

                  <TableCell className="py-3 px-4">
                    <div className="flex justify-end gap-1">
                      <Button variant="subtle" size="sm" className="text-xs gap-1.5" onClick={() => setRosterTarget(sched)}>
                        <Users className="w-3 h-3 text-action" />
                        Roster ({sched.roster_size})
                      </Button>
                      <Button
                        variant="ghost"
                        size="icon-sm"
                        aria-label={`Edit ${sched.subject_code}`}
                        onClick={() => openEdit(sched)}
                      >
                        <Pencil className="size-3.5" />
                      </Button>
                      <Button
                        variant="ghost"
                        size="icon-sm"
                        aria-label={`Delete ${sched.subject_code}`}
                        onClick={() => {
                          setDeleteError(null);
                          setDeleteTarget(sched);
                        }}
                      >
                        <Trash2 className="size-3.5" />
                      </Button>
                    </div>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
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

      <RosterDrawer schedule={rosterTarget} onClose={() => setRosterTarget(null)} />

      <Modal
        isOpen={form !== null}
        onClose={() => setForm(null)}
        title={form?.id ? 'Edit Schedule' : 'Add Schedule'}
        subtitle={`${currentLab.room_name}. Taps only count inside a schedule's day and time.`}
      >
        {form && (
          <form onSubmit={handleSubmitForm} className="space-y-3.5">
            <Field className="gap-1">
              <FieldLabel htmlFor="sched-subject" className="text-xs font-medium text-ink-secondary">
                Subject code
              </FieldLabel>
              <Input
                id="sched-subject"
                autoFocus
                maxLength={50}
                value={form.input.subject_code}
                onChange={(e) => setField('subject_code', e.target.value)}
                placeholder="e.g. CISC 101 Laboratory"
                className="w-full h-8 px-2.5 text-xs bg-surface border-outline rounded-lg text-ink"
              />
            </Field>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <Field className="gap-1">
                <FieldLabel className="text-xs font-medium text-ink-secondary">Day</FieldLabel>
                <Select
                  value={String(form.input.day_of_week)}
                  items={dayNames.map((d, i) => ({ value: String(i), label: d }))}
                  onValueChange={(val) => val !== null && setField('day_of_week', Number(val))}
                >
                  <SelectTrigger className="w-full text-xs h-8 bg-surface border-outline text-ink">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectGroup>
                      {dayNames.map((d, i) => (
                        <SelectItem key={d} value={String(i)}>
                          {d}
                        </SelectItem>
                      ))}
                    </SelectGroup>
                  </SelectContent>
                </Select>
              </Field>

              <Field className="gap-1">
                <FieldLabel className="text-xs font-medium text-ink-secondary">Instructor</FieldLabel>
                <Select
                  value={form.input.instructor_id}
                  items={instructors.map((u) => ({ value: u.id, label: u.full_name }))}
                  onValueChange={(val) => val && setField('instructor_id', val)}
                >
                  <SelectTrigger className="w-full text-xs h-8 bg-surface border-outline text-ink">
                    <SelectValue placeholder="Choose instructor" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectGroup>
                      {instructors.map((u) => (
                        <SelectItem key={u.id} value={u.id}>
                          {u.full_name}
                        </SelectItem>
                      ))}
                    </SelectGroup>
                  </SelectContent>
                </Select>
              </Field>

              <Field className="gap-1">
                <FieldLabel htmlFor="sched-start" className="text-xs font-medium text-ink-secondary">
                  Start time
                </FieldLabel>
                <Input
                  id="sched-start"
                  type="time"
                  step={60}
                  value={form.input.start_time}
                  onChange={(e) => setField('start_time', e.target.value)}
                  className="w-full h-8 px-2.5 text-xs bg-surface border-outline rounded-lg text-ink appearance-none [&::-webkit-calendar-picker-indicator]:hidden"
                />
              </Field>

              <Field className="gap-1">
                <FieldLabel htmlFor="sched-end" className="text-xs font-medium text-ink-secondary">
                  End time
                </FieldLabel>
                <Input
                  id="sched-end"
                  type="time"
                  step={60}
                  value={form.input.end_time}
                  onChange={(e) => setField('end_time', e.target.value)}
                  className="w-full h-8 px-2.5 text-xs bg-surface border-outline rounded-lg text-ink appearance-none [&::-webkit-calendar-picker-indicator]:hidden"
                />
              </Field>
            </div>

            {formError && (
              <Alert variant="destructive" className="py-2 px-3">
                <AlertDescription className="text-xs">{formError}</AlertDescription>
              </Alert>
            )}

            <div className="flex justify-end gap-2 pt-1">
              <Button type="button" variant="subtle" size="sm" onClick={() => setForm(null)}>
                Cancel
              </Button>
              <Button type="submit" variant="primary" size="sm" disabled={createSchedule.isPending || updateSchedule.isPending}>
                {form.id ? 'Save changes' : 'Add schedule'}
              </Button>
            </div>
          </form>
        )}
      </Modal>

      <Modal
        isOpen={deleteTarget !== null}
        onClose={() => setDeleteTarget(null)}
        title={`Delete ${deleteTarget?.subject_code ?? 'schedule'}?`}
        subtitle="Taps in this slot will no longer be accepted. It cannot be undone."
        maxWidth="sm:max-w-sm"
      >
        <div className="space-y-4">
          {deleteError && (
            <Alert variant="destructive" className="py-2 px-3">
              <AlertDescription className="text-xs">{deleteError}</AlertDescription>
            </Alert>
          )}
          <div className="flex justify-end gap-2">
            <Button type="button" variant="subtle" size="sm" onClick={() => setDeleteTarget(null)}>
              Cancel
            </Button>
            <Button type="button" variant="danger" size="sm" disabled={deleteSchedule.isPending} onClick={handleConfirmDelete}>
              {deleteSchedule.isPending && <Spinner />}
              Delete schedule
            </Button>
          </div>
        </div>
      </Modal>
    </div>
  );
};
