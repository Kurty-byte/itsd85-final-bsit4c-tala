import React, { useImperativeHandle, useRef, useState } from 'react';
import { Tip } from '@/components/app/tip';
import { api, errorMessage } from '@/lib/api';
import { useLab } from '@/lib/lab';
import {
  useAdvanceSemester,
  useBulkSchedules,
  useCreateSchedule,
  useDeleteSchedule,
  useSchedules,
  useSections,
  useSemesters,
  useSubjects,
  useUpdateSchedule,
  useUsers,
  type ScheduleInput,
} from '@/lib/queries';
import { StudentPicker } from '@/components/app/student-picker';
import { PageHeader } from '@/components/app/page-header';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Field, FieldLabel } from '@/components/ui/field';
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { DataTable, RowActions, useBulkFeedback, useServerTable } from '@/components/app/data-table';
import { ConfirmDialog, useDiscardGuard } from '@/components/app/confirm-dialog';
import { useDirty } from '@/lib/useDirty';
import type { ColumnDef } from '@tanstack/react-table';
import { Modal } from '@/components/app/modal';
import { RosterDrawer } from '@/components/app/roster-drawer';
import { useNow } from '../../lib/useNow';
import { Tabs, TabsList, TabsTrigger, TabsContent } from '@/components/ui/tabs';
import { Combobox, ComboboxContent, ComboboxEmpty, ComboboxInput, ComboboxItem, ComboboxList } from '@/components/ui/combobox';
import type { CatalogPanelHandle } from './CatalogPanel';
import { SubjectsPanel } from './SubjectsPanel';
import { SectionsPanel } from './SectionsPanel';
import { Alert, AlertDescription } from '../../components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Spinner } from '@/components/ui/spinner';
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '@/components/ui/empty';
import { useNavigate } from 'react-router';
import { toast } from 'sonner';
import type { Page, RosterStudent, Schedule } from '../../types/api';
import { Building2, CalendarRange, Clock, User, Plus, Pencil, Trash2, Upload, Users } from 'lucide-react';

type FormInput = Omit<ScheduleInput, 'lab_id'>;
const dayNames = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

type Tab = 'schedules' | 'subjects' | 'sections';
type Option = { value: string; label: string };

/** Searchable single-select; clearing it (optional pickers only) gives null. */
const OptionPicker: React.FC<{ id: string; options: Option[]; value: string | null; onChange: (v: string | null) => void; placeholder: string; clearable?: boolean }> = ({ id, options, value, onChange, placeholder, clearable }) => (
  <Combobox items={options} value={options.find((o) => o.value === value) ?? null} onValueChange={(o: Option | null) => onChange(o?.value ?? null)}>
    <ComboboxInput id={id} placeholder={placeholder} showClear={clearable} className="w-full h-8 text-xs" />
    <ComboboxContent>
      <ComboboxEmpty>No match.</ComboboxEmpty>
      <ComboboxList>{(o: Option) => <ComboboxItem key={o.value} value={o}>{o.label}</ComboboxItem>}</ComboboxList>
    </ComboboxContent>
  </Combobox>
);

export interface SchedulesViewHandle {
  /** The page header's Add Schedule button calls this. */
  openAdd: () => void;
}

export const CustodianSchedulesPage: React.FC = () => {
  const { currentLab } = useLab();
  const navigate = useNavigate();
  const [tab, setTab] = useState<Tab>('schedules');
  const schedulesRef = useRef<SchedulesViewHandle>(null);
  const subjectsRef = useRef<CatalogPanelHandle>(null);
  const sectionsRef = useRef<CatalogPanelHandle>(null);
  const catalogRef = tab === 'subjects' ? subjectsRef : sectionsRef;
  return (
    <div className="space-y-6 max-w-7xl mx-auto font-sans">
      <PageHeader
        title="Schedules & Catalog"
        description={
          currentLab
            ? `Manage class schedules, subjects, and sections for ${currentLab.room_name}.`
            : 'Manage class schedules, subjects, and sections.'
        }
        actions={
          tab === 'schedules' ? (
            currentLab && (
              <Button variant="primary" onClick={() => schedulesRef.current?.openAdd()} className="text-xs gap-2">
                <Plus className="w-3.5 h-3.5" />
                Add schedule
              </Button>
            )
          ) : (
            <>
              <Button variant="subtle" onClick={() => catalogRef.current?.openImport()} className="text-xs gap-2">
                <Upload className="w-3.5 h-3.5" />
                Import CSV
              </Button>
              <Button variant="primary" onClick={() => catalogRef.current?.openAdd()} className="text-xs gap-2">
                <Plus className="w-3.5 h-3.5" />
                Add {tab === 'subjects' ? 'subject' : 'section'}
              </Button>
            </>
          )
        }
      />

      <Tabs value={tab} onValueChange={(v) => setTab(v as Tab)}>
        <TabsList className="bg-surface-low border border-hairline p-1">
          <TabsTrigger value="schedules" className="text-xs">Schedules</TabsTrigger>
          <TabsTrigger value="subjects" className="text-xs">Subjects</TabsTrigger>
          <TabsTrigger value="sections" className="text-xs">Sections</TabsTrigger>
        </TabsList>
        <TabsContent value="schedules" className="mt-4">
          {currentLab ? (
            <SchedulesView ref={schedulesRef} lab={currentLab} onGoTab={setTab} />
          ) : (
            <Empty className="py-12">
              <EmptyMedia><Building2 className="w-8 h-8 text-ink-muted/50" /></EmptyMedia>
              <EmptyHeader>
                <EmptyTitle className="font-semibold text-ink text-sm">No laboratory yet</EmptyTitle>
                <EmptyDescription className="text-xs text-ink-muted">Schedules belong to a laboratory. Add one first.</EmptyDescription>
              </EmptyHeader>
              <Button variant="primary" size="sm" className="text-xs" onClick={() => navigate('/custodian')}>Add a laboratory</Button>
            </Empty>
          )}
        </TabsContent>
        <TabsContent value="subjects" className="mt-4"><SubjectsPanel ref={subjectsRef} /></TabsContent>
        <TabsContent value="sections" className="mt-4"><SectionsPanel ref={sectionsRef} /></TabsContent>
      </Tabs>
    </div>
  );
};

const SchedulesView: React.FC<{ lab: { id: string; room_name: string }; onGoTab: (t: Tab) => void; ref?: React.Ref<SchedulesViewHandle> }> = ({ lab: currentLab, onGoTab, ref }) => {
  const st = useServerTable({ pageSize: 5 });
  const days = st.facet('day').map(Number);
  const semestersQ = useSemesters();
  const semesters = semestersQ.data?.items ?? [];
  const activeSemesterId = semestersQ.data?.active_semester_id ?? '';
  const [selectedSemesterId, setSelectedSemesterId] = useState<string>('');
  const effectiveSemesterId = selectedSemesterId || activeSemesterId;
  const viewingActive = !effectiveSemesterId || effectiveSemesterId === activeSemesterId;

  const advanceSemester = useAdvanceSemester();
  const [advanceOpen, setAdvanceOpen] = useState(false);
  const [newSemName, setNewSemName] = useState('');
  const [confirmPhrase, setConfirmPhrase] = useState('');
  const [advanceError, setAdvanceError] = useState<string | null>(null);

  const schedulesQuery = useSchedules({ lab_id: currentLab.id, semester_id: effectiveSemesterId || undefined, day_of_week: days, ...st.params });
  const bulkDelete = useBulkSchedules();
  const subjectOptions = (useSubjects({ limit: 200 }).data?.items ?? []).map((x) => ({ value: x.id, label: `${x.code} · ${x.title}` }));
  const sectionOptions = (useSections({ limit: 200 }).data?.items ?? []).map((x) => ({ value: x.id, label: x.name }));
  const instructorsQuery = useUsers({ role: 'INSTRUCTOR', limit: 200 });
  const createSchedule = useCreateSchedule();
  const updateSchedule = useUpdateSchedule();
  const deleteSchedule = useDeleteSchedule();
  const [bulkTarget, setBulkTarget] = useState<{ rows: Schedule[]; clear: () => void } | null>(null);

  const pageItems = schedulesQuery.data?.items ?? [];
  const total = schedulesQuery.data?.total ?? 0;
  const instructors = instructorsQuery.data?.items ?? [];
  const nowDate = new Date(useNow());
  const nowTime = `${String(nowDate.getHours()).padStart(2, '0')}:${String(nowDate.getMinutes()).padStart(2, '0')}:00`;
  const isActiveNow = (s: Schedule) => s.semester_is_active && s.day_of_week === nowDate.getDay() && s.start_time <= nowTime && nowTime < s.end_time;

  const emptyForm: FormInput = {
    instructor_id: instructors[0]?.id ?? '',
    subject_id: '',
    section_id: '',
    day_of_week: new Date().getDay(),
    start_time: '08:00',
    end_time: '12:00',
  };
  const [form, setForm] = useState<{ id: string | null; input: FormInput } | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [students, setStudents] = useState<RosterStudent[]>([]); // roster of a new class: required
  const [prefillNotice, setPrefillNotice] = useState<string | null>(null);
  const [rosterTarget, setRosterTarget] = useState<Schedule | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<Schedule | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const formGuard = useDiscardGuard(useDirty(form !== null, [form, students]), () => setForm(null));
  const closeAdvance = () => { setAdvanceOpen(false); setNewSemName(''); setConfirmPhrase(''); };
  const advanceGuard = useDiscardGuard(useDirty(advanceOpen, [newSemName, confirmPhrase]), closeAdvance);

  const openAdd = () => {
    setFormError(null);
    setStudents([]);
    setPrefillNotice(null);
    setForm({ id: null, input: emptyForm });
  };
  useImperativeHandle(ref, () => ({ openAdd }));
  const openEdit = (sched: Schedule) => {
    setFormError(null);
    setPrefillNotice(null);
    setForm({
      id: sched.id,
      input: {
        instructor_id: sched.instructor_id,
        subject_id: sched.subject_id,
        section_id: sched.section_id,
        day_of_week: sched.day_of_week,
        start_time: sched.start_time.slice(0, 5),
        end_time: sched.end_time.slice(0, 5),
      },
    });
  };
  const setField = <K extends keyof FormInput>(key: K, value: FormInput[K]) =>
    setForm((f) => (f ? { ...f, input: { ...f.input, [key]: value } } : f));

  const handleSectionSelect = async (sectionId: string | null) => {
    setField('section_id', sectionId ?? '');
    setPrefillNotice(null);
    if (!sectionId || form?.id) return;
    try {
      const res = await api<Page<RosterStudent>>('GET', `/api/v1/students?section_id=${encodeURIComponent(sectionId)}&limit=200`);
      if (res.items.length > 0) {
        const secLabel = sectionOptions.find((o) => o.value === sectionId)?.label ?? 'section';
        setStudents(res.items);
        setPrefillNotice(`Pre-filled ${res.items.length} student${res.items.length === 1 ? '' : 's'} from ${secLabel} — you can still add, remove, or upload a CSV.`);
      }
    } catch {
      // Non-blocking: user can still pick students manually.
    }
  };

  const handleAdvanceSemester = (e: React.FormEvent) => {
    e.preventDefault();
    setAdvanceError(null);
    advanceSemester.mutate(newSemName.trim(), {
      onSuccess: (r) => {
        toast.success(`Started "${r.semester.name}" (${r.cleared_section_bindings} section binding(s) cleared, ${r.archived_batches} batch(es) archived)`);
        setSelectedSemesterId(r.semester.id);
        setAdvanceOpen(false);
        setNewSemName('');
        setConfirmPhrase('');
        st.reset();
      },
      onError: (err) => setAdvanceError(errorMessage(err)),
    });
  };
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
    else createSchedule.mutate({ ...body, user_ids: students.map((s) => s.id) }, opts);
  };
  const handleConfirmDelete = () => {
    if (!deleteTarget) return;
    deleteSchedule.mutate(deleteTarget.id, {
      onSuccess: () => { toast.success('Schedule deleted'); setDeleteTarget(null); },
      onError: (err) => { setDeleteError(errorMessage(err)); toast.error(errorMessage(err)); },
    });
  };

  const columns: ColumnDef<Schedule>[] = [
    {
      id: 'subject',
      header: 'Subject & Section',
      meta: { className: 'font-semibold text-ink' },
      cell: ({ row: { original: sched } }) => (
        <>
          {sched.subject_code}
          <span className="ml-2 font-normal text-ink-muted">{sched.subject_title}</span>
          <span className="ml-2 font-normal text-ink-secondary">{sched.section}</span>
          {sched.roster_size === 0 && (
            <Tip label="Nobody can tap in to this class until students are added"><Badge variant="secondary" className="ml-2 bg-status-red-bg text-status-red-text">Roster empty</Badge></Tip>
          )}
        </>
      ),
    },
    {
      id: 'instructor',
      header: 'Instructor',
      meta: { className: 'text-ink-secondary' },
      cell: ({ row: { original: sched } }) => (
        <span className="flex items-center gap-1.5">
          <User className="w-3.5 h-3.5 text-ink-muted" />
          {sched.instructor_name || 'Unassigned'}
        </span>
      ),
    },
    { id: 'day', header: 'Day of Week', accessorFn: (s) => String(s.day_of_week), cell: ({ row }) => dayNames[row.original.day_of_week] || 'Weekly', meta: { className: 'font-mono text-ink' } },
    {
      id: 'time',
      header: 'Time Slot',
      enableSorting: false,
      meta: { className: 'font-mono text-ink' },
      cell: ({ row: { original: sched } }) => (
        <span className="flex items-center gap-1.5 text-action font-medium">
          <Clock className="w-3.5 h-3.5" />
          {sched.start_time.slice(0, 5)} – {sched.end_time.slice(0, 5)}
        </span>
      ),
    },
    {
      id: 'status',
      header: 'Status',
      enableSorting: false,
      cell: ({ row }) =>
        isActiveNow(row.original) ? (
          <Badge variant="secondary" className="bg-status-teal-bg text-status-teal-text">Active now</Badge>
        ) : (
          <Badge variant="secondary" className="bg-status-slate-bg text-status-slate-text">Scheduled</Badge>
        ),
    },
    {
      id: 'actions',
      header: 'Actions',
      enableSorting: false,
      enableHiding: false,
      meta: { align: 'right' },
      cell: ({ row: { original: sched } }) => (
        <RowActions
          label={sched.subject_code}
          items={[
            { label: `Roster (${sched.roster_size})`, icon: <Users />, onSelect: () => setRosterTarget(sched) },
            { label: 'Edit', icon: <Pencil />, hidden: !sched.semester_is_active, onSelect: () => openEdit(sched) },
            { label: 'Delete', icon: <Trash2 />, destructive: true, hidden: !sched.semester_is_active, separator: true, onSelect: () => { setDeleteError(null); setDeleteTarget(sched); } },
          ]}
        />
      ),
    },
  ];
  const feedback = useBulkFeedback((id) => { const x = pageItems.find((r) => r.id === id); return x ? `${x.subject_code} ${x.section}` : id; });

  return (
    <div className="space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="font-display font-semibold text-base text-ink">Class Schedules</h2>
          <p className="text-[13px] text-ink-muted mt-0.5">
            Taps only count inside an active-semester schedule&apos;s day, time, and enrolled student roster.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {semesters.length > 0 && (
            <Select
              value={effectiveSemesterId}
              items={semesters.map((sem) => ({ value: sem.id, label: `${sem.name} ${sem.is_active ? '(Active)' : '(Archived)'}` }))}
              onValueChange={(v) => { if (v) { setSelectedSemesterId(v); st.reset(); } }}
            >
              <SelectTrigger className="h-8 w-52 text-xs bg-surface border-outline text-ink">
                <SelectValue placeholder="Semester" />
              </SelectTrigger>
              <SelectContent>
                <SelectGroup>
                  {semesters.map((sem) => (
                    <SelectItem key={sem.id} value={sem.id}>
                      {sem.name} {sem.is_active ? '(Active)' : '(Archived)'}
                    </SelectItem>
                  ))}
                </SelectGroup>
              </SelectContent>
            </Select>
          )}
          <Button type="button" variant="subtle" size="sm" onClick={() => { setAdvanceError(null); setAdvanceOpen(true); }} className="text-xs gap-1.5">
            <CalendarRange className="w-3.5 h-3.5" />
            Next Semester
          </Button>
        </div>
      </div>

      {!viewingActive && (
        <Alert className="py-2 px-3 bg-surface-low border-hairline">
          <AlertDescription className="text-xs text-ink-secondary">
            Viewing an archived semester (read-only). Switch back to the active semester to add or edit schedules.
          </AlertDescription>
        </Alert>
      )}

      <DataTable
        tableId="schedules"
        columns={columns}
        data={pageItems}
        getRowId={(r) => r.id}
        server={st}
        total={total}
        isLoading={schedulesQuery.isPending}
        error={schedulesQuery.isError ? errorMessage(schedulesQuery.error) : null}
        rowLabel={(r) => `${r.subject_code} ${r.section}`}
        facets={[{ columnId: 'day', title: 'Day', options: dayNames.map((d, i) => ({ value: String(i), label: d })) }]}
        bulkActions={(rows, clear) => (
          <Button type="button" variant="danger" size="xs" className="gap-1" onClick={() => setBulkTarget({ rows, clear })}>
            <Trash2 className="size-3" />
            Delete
          </Button>
        )}
        empty={
          <Empty className="py-10">
            <EmptyHeader>
              <EmptyTitle className="font-semibold text-ink text-sm">No class schedules yet</EmptyTitle>
              <EmptyDescription className="text-xs text-ink-muted">Use Add Schedule to create the first class slot.</EmptyDescription>
            </EmptyHeader>
          </Empty>
        }
      />

      <ConfirmDialog
        open={bulkTarget !== null}
        onOpenChange={(o) => !o && setBulkTarget(null)}
        title={`Delete ${bulkTarget?.rows.length ?? 0} schedule${bulkTarget?.rows.length === 1 ? '' : 's'}?`}
        description="All of them are deleted together, or none if any already has attendance history. It cannot be undone."
        confirmLabel="Delete selected"
        destructive
        pending={bulkDelete.isPending}
        onConfirm={async () => {
          if (!bulkTarget) return;
          const done = await feedback.run(bulkDelete.mutateAsync(bulkTarget.rows.map((r) => r.id)), (n) => `Deleted ${n} schedule${n === 1 ? '' : 's'}`);
          if (done) bulkTarget.clear();
          setBulkTarget(null);
        }}
      />
      {feedback.dialog}

      <RosterDrawer schedule={rosterTarget} onClose={() => setRosterTarget(null)} />

      <Modal
        isOpen={form !== null}
        onClose={formGuard.requestClose}
        title={form?.id ? 'Edit Schedule' : 'Add Schedule'}
        subtitle={`${currentLab.room_name}. Taps only count inside a schedule's day and time.`}
      >
        {formGuard.dialog}
        {form && (
          <form onSubmit={handleSubmitForm} className="space-y-3.5">
            <Field className="gap-1">
              <FieldLabel htmlFor="sched-subject" className="text-xs font-medium text-ink-secondary">Subject</FieldLabel>
              <OptionPicker id="sched-subject" options={subjectOptions} value={form.input.subject_id || null} onChange={(v) => setField('subject_id', v ?? '')} placeholder="Search by code or title" />
              {subjectOptions.length === 0 && (
                <p className="text-xs text-ink-muted">
                  No subjects yet. <Button type="button" variant="link" size="sm" className="h-auto p-0 text-xs" onClick={() => onGoTab('subjects')}>Add subjects</Button>
                </p>
              )}
            </Field>

            <Field className="gap-1">
              <FieldLabel htmlFor="sched-section" className="text-xs font-medium text-ink-secondary">Section</FieldLabel>
              <OptionPicker id="sched-section" options={sectionOptions} value={form.input.section_id || null} onChange={handleSectionSelect} placeholder="Search by section name" />
              {sectionOptions.length === 0 && (
                <p className="text-xs text-ink-muted">
                  No sections yet. <Button type="button" variant="link" size="sm" className="h-auto p-0 text-xs" onClick={() => onGoTab('sections')}>Add sections</Button>
                </p>
              )}
              {prefillNotice && <p className="text-xs text-status-teal-text">{prefillNotice}</p>}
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

            {!form.id && (
              <div className="space-y-1.5">
                <p className="text-xs text-ink-muted">Only the students added here can check in to this class.</p>
                <StudentPicker value={students} onChange={setStudents} disabled={createSchedule.isPending} />
              </div>
            )}

            {formError && (
              <Alert variant="destructive" className="py-2 px-3">
                <AlertDescription className="text-xs">{formError}</AlertDescription>
              </Alert>
            )}

            <div className="flex justify-end gap-2 pt-1">
              <Button type="button" variant="subtle" size="sm" onClick={formGuard.requestClose}>
                Cancel
              </Button>
              <Button type="submit" variant="primary" size="sm" disabled={createSchedule.isPending || updateSchedule.isPending || !form.input.subject_id || !form.input.section_id || (!form.id && students.length === 0)}>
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
      <Modal
        isOpen={advanceOpen}
        onClose={advanceGuard.requestClose}
        title="Advance to Next Semester"
        subtitle="Starts a clean term. This cannot be undone."
        maxWidth="sm:max-w-md"
      >
        {advanceGuard.dialog}
        <form onSubmit={handleAdvanceSemester} className="space-y-4 text-xs">
          <Alert className="py-2.5 px-3 bg-status-amber-bg/50 border-status-amber-dot/30">
            <AlertDescription className="text-xs text-status-amber-text space-y-1">
              <div>Moving to a new semester will:</div>
              <ul className="list-disc pl-4 space-y-0.5">
                <li>Archive all current schedules (read-only; attendance history is preserved).</li>
                <li>Unbind all students from their sections (section labels stay intact).</li>
                <li>Archive all active bulk enrollment batches.</li>
              </ul>
            </AlertDescription>
          </Alert>

          <Field className="gap-1">
            <FieldLabel htmlFor="new-sem-name" className="text-xs font-medium text-ink-secondary">New Semester Name</FieldLabel>
            <Input id="new-sem-name" autoFocus required maxLength={100} placeholder="e.g. AY 2026-2027 · 2nd Semester" value={newSemName} onChange={(e) => setNewSemName(e.target.value)} className="h-8 text-xs" />
          </Field>

          <Field className="gap-1">
            <FieldLabel htmlFor="confirm-sem-phrase" className="text-xs font-medium text-ink-secondary">
              Type <span className="font-mono font-bold text-ink">RESET SEMESTER</span> to confirm
            </FieldLabel>
            <Input id="confirm-sem-phrase" required placeholder="RESET SEMESTER" value={confirmPhrase} onChange={(e) => setConfirmPhrase(e.target.value)} className="h-8 text-xs font-mono" />
          </Field>

          {advanceError && (
            <Alert variant="destructive" className="py-2 px-3">
              <AlertDescription className="text-xs">{advanceError}</AlertDescription>
            </Alert>
          )}

          <div className="flex justify-end gap-2 pt-1">
            <Button type="button" variant="subtle" size="sm" onClick={advanceGuard.requestClose}>Cancel</Button>
            <Button
              type="submit"
              variant="danger"
              size="sm"
              disabled={!newSemName.trim() || confirmPhrase.trim() !== 'RESET SEMESTER' || advanceSemester.isPending}
            >
              {advanceSemester.isPending && <Spinner className="w-3.5 h-3.5 mr-1" />}
              Advance Semester
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
};
