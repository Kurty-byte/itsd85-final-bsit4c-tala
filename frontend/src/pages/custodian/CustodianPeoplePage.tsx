import React, { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router';
import { ApiError, downloadBlob, errorMessage } from '@/lib/api';
import { downloadCsvTemplate } from '@/lib/csv-templates';
import {
  useBlockRfid, useBulkUsers, useCreateUser, useDeleteUser, useImportUsers, useResetPassword, useSections, useUnblockRfid, useUpdateUser, useUsers,
  type ImportRowError,
} from '@/lib/queries';
import { Button } from '@/components/ui/button';
import { PageHeader } from '@/components/app/page-header';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Field, FieldLabel } from '@/components/ui/field';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Switch } from '@/components/ui/switch';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Modal } from '@/components/app/modal';
import { CsvPreview } from '@/components/app/csv-preview';
import { DataTable, ImportErrorsTable, RowActions, useBulkFeedback, useServerTable } from '@/components/app/data-table';
import type { ColumnDef } from '@tanstack/react-table';
import { InputGroup, InputGroupAddon, InputGroupInput } from '@/components/ui/input-group';
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '@/components/ui/empty';
import { Badge } from '@/components/ui/badge';
import { Spinner } from '@/components/ui/spinner';
import { ConfirmDialog, useDiscardGuard } from '@/components/app/confirm-dialog';
import { useDirty } from '@/lib/useDirty';
import { Tip } from '@/components/app/tip';
import { copyText } from '@/lib/copy';
import { toast } from 'sonner';
import type { PublicUser } from '../../types/api';
import { CardEnrollModal } from './CardEnrollModal';
import { CreditCard, Copy, Download, KeyRound, Layers, Pencil, Plus, Search, ShieldBan, ShieldCheck, Trash2, Upload, Users } from 'lucide-react';

const INPUT_CLS = 'w-full h-8 px-2.5 text-xs bg-surface border-outline rounded-lg text-ink';
type Role = 'STUDENT' | 'INSTRUCTOR';
interface Credential {
  email: string;
  temporary_password: string;
}

const downloadText = (filename: string, text: string) => downloadBlob(new Blob([text], { type: 'text/csv;charset=utf-8;' }), filename);

interface FormState {
  id: string | null; // null while adding
  role: Role;
  f_name: string;
  m_name: string;
  l_name: string;
  suffix: string;
  email: string;
  student_id: string;
  rfid_uid: string;
  section_ids: string[];
}

export const CustodianPeoplePage: React.FC = () => {
  const navigate = useNavigate();
  const [role, setRole] = useState<Role>('STUDENT');
  const [sectionFilter, setSectionFilter] = useState<string>('ALL');
  const [search, setSearch] = useState('');
  const [debounced, setDebounced] = useState('');
  const st = useServerTable({ pageSize: 10 });

  const resetTable = st.reset;
  useEffect(() => {
    const t = setTimeout(() => { setDebounced(search.trim()); resetTable(); }, 300);
    return () => clearTimeout(t);
  }, [search, resetTable]);

  // One value selected is a filter; both or none is no filter.
  const activeFacet = st.facet('is_active');
  const rfidFacet = st.facet('rfid');
  const usersQuery = useUsers({
    role,
    q: debounced || undefined,
    section_id: role === 'STUDENT' && sectionFilter !== 'ALL' ? sectionFilter : undefined,
    is_active: activeFacet.length === 1 ? activeFacet[0] === 'ACTIVE' : undefined,
    has_rfid: rfidFacet.length === 1 ? rfidFacet[0] === 'BOUND' : undefined,
    ...st.params,
  });
  const sectionsQ = useSections({ limit: 200 });
  const allSections = sectionsQ.data?.items ?? [];
  const bulkUsers = useBulkUsers();
  const createUser = useCreateUser();
  const updateUser = useUpdateUser();
  const deleteUser = useDeleteUser();
  const importUsers = useImportUsers();
  const resetPassword = useResetPassword();
  const blockRfid = useBlockRfid();
  const unblockRfid = useUnblockRfid();

  const [form, setForm] = useState<FormState | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [cardStudent, setCardStudent] = useState<PublicUser | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<PublicUser | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [credentials, setCredentials] = useState<Credential[] | null>(null);
  const [credsSaved, setCredsSaved] = useState(false);
  const [credsWarned, setCredsWarned] = useState(false);
  const [bulkTarget, setBulkTarget] = useState<{ action: 'activate' | 'deactivate' | 'delete'; rows: PublicUser[]; clear: () => void } | null>(null);
  const [bulkSectionTarget, setBulkSectionTarget] = useState<{ rows: PublicUser[]; clear: () => void } | null>(null);
  const [bulkSectionMode, setBulkSectionMode] = useState<'bind_sections' | 'replace_sections' | 'unbind_sections'>('bind_sections');
  const [bulkSectionIds, setBulkSectionIds] = useState<string[]>([]);
  const [confirm, setConfirm] = useState<{ kind: 'reset' | 'block' | 'deactivate'; user: PublicUser } | null>(null);
  const showCredentials = (c: Credential[]) => { setCredentials(c); setCredsSaved(false); setCredsWarned(false); };
  const closeCredentials = () => {
    if (!credsSaved && !credsWarned) { setCredsWarned(true); return; }
    setCredentials(null);
  };

  const [importOpen, setImportOpen] = useState(false);
  const [importText, setImportText] = useState('');
  const [importFileName, setImportFileName] = useState('');
  const [importErrors, setImportErrors] = useState<ImportRowError[]>([]);
  const fileRef = useRef<HTMLInputElement>(null);

  const pageItems = usersQuery.data?.items ?? [];
  const total = usersQuery.data?.total ?? 0;
  const feedback = useBulkFeedback((id) => pageItems.find((u) => u.id === id)?.full_name ?? id);

  // ---- add / edit ----
  const openAdd = () => {
    setFormError(null);
    setForm({ id: null, role, f_name: '', m_name: '', l_name: '', suffix: '', email: '', student_id: '', rfid_uid: '', section_ids: [] });
  };
  const openEdit = (u: PublicUser) => {
    setFormError(null);
    setForm({
      id: u.id,
      role: u.role as Role,
      f_name: u.f_name,
      m_name: u.m_name ?? '',
      l_name: u.l_name,
      suffix: u.suffix ?? '',
      email: u.email,
      student_id: u.student_id ?? '',
      rfid_uid: '',
      section_ids: u.sections.map((s) => s.id),
    });
  };
  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!form) return;
    const onError = (err: unknown) => setFormError(errorMessage(err));
    const student_id = form.role === 'STUDENT' ? form.student_id.trim() : null;
    const m_name = form.m_name.trim() || null;
    const suffix = form.suffix.trim() || null;
    const section_ids = form.role === 'STUDENT' ? form.section_ids : undefined;
    if (form.id) {
      updateUser.mutate(
        { id: form.id, f_name: form.f_name.trim(), m_name, l_name: form.l_name.trim(), suffix, email: form.email.trim(), student_id, section_ids },
        { onSuccess: () => { toast.success('Account updated'); setForm(null); }, onError },
      );
    } else {
      createUser.mutate(
        { f_name: form.f_name.trim(), m_name, l_name: form.l_name.trim(), suffix, email: form.email.trim(), role: form.role, student_id, rfid_uid: form.rfid_uid.trim() || null, section_ids },
        {
          onSuccess: (r) => {
            showCredentials([{ email: r.user.email, temporary_password: r.temporary_password }]);
            toast.success(`${form.role === 'STUDENT' ? 'Student' : 'Instructor'} added`);
            setForm(null);
          },
          onError,
        },
      );
    }
  };

  const handleToggleActive = (u: PublicUser, active: boolean) =>
    updateUser.mutate(
      { id: u.id, is_active: active },
      {
        onSuccess: () => { setConfirm(null); toast.success(`${u.full_name} ${active ? 'activated' : 'deactivated'}`); },
        onError: (err) => { setConfirm(null); toast.error(errorMessage(err)); },
      },
    );

  const handleConfirmDelete = () => {
    if (!deleteTarget) return;
    const target = deleteTarget;
    deleteUser.mutate(target.id, {
      onSuccess: () => { toast.success(`Deleted ${target.full_name}`); setDeleteTarget(null); },
      onError: (err) => { setDeleteError(errorMessage(err)); toast.error(errorMessage(err)); },
    });
  };

  const handleReset = (u: PublicUser) =>
    resetPassword.mutate(u.id, {
      onSuccess: (r) => { setConfirm(null); showCredentials([{ email: u.email, temporary_password: r.temporary_password }]); },
      onError: (err) => { setConfirm(null); toast.error(errorMessage(err)); },
    });

  const handleBlock = (u: PublicUser) => {
    const blocked = Boolean(u.rfid_blocked_at);
    (blocked ? unblockRfid : blockRfid).mutate(u.id, {
      onSuccess: () => { setConfirm(null); toast.success(`${u.full_name}'s card ${blocked ? 'unblocked' : 'blocked'}`); },
      onError: (err) => { setConfirm(null); toast.error(errorMessage(err)); },
    });
  };

  // ---- import ----
  const closeImport = () => {
    setImportOpen(false);
    setImportText('');
    setImportFileName('');
    setImportErrors([]);
  };
  const formGuard = useDiscardGuard(useDirty(form !== null, form), () => setForm(null));
  const importGuard = useDiscardGuard(importText !== '', closeImport);
  const handleFile = async (file: File | undefined) => {
    if (!file) return;
    setImportFileName(file.name);
    setImportErrors([]);
    setImportText(await file.text());
  };
  const handleImport = () =>
    importUsers.mutate(
      { csv: importText, role },
      {
        onSuccess: (r) => {
          toast.success(`Imported ${r.created.length} ${role === 'STUDENT' ? 'student' : 'instructor'}${r.created.length === 1 ? '' : 's'}`);
          showCredentials(r.created);
          closeImport();
          st.reset();
        },
        onError: (err) => {
          if (err instanceof ApiError && err.code === 'IMPORT_INVALID') setImportErrors((err.details.errors as ImportRowError[]) ?? []);
          else toast.error(errorMessage(err));
        },
      },
    );

  const changeTab = (r: Role) => {
    setRole(r);
    st.setSorting([]); // the other role may not have the sorted column; this also goes back to page 1
    st.setFilters([]);
  };

  const columns: ColumnDef<PublicUser>[] = [
    {
      id: 'full_name',
      header: 'Name',
      meta: { className: 'font-semibold text-ink' },
      cell: ({ row: { original: u } }) => (
        <>
          {u.full_name}
          {u.must_change_password && <Badge variant="secondary" className="ml-2 bg-status-amber-bg text-status-amber-text">Password not set</Badge>}
        </>
      ),
    },
    ...(role === 'STUDENT' ? [
      { id: 'student_id', header: 'Student ID', accessorFn: (u: PublicUser) => u.student_id, meta: { className: 'font-mono text-ink-secondary' } } as ColumnDef<PublicUser>,
      {
        id: 'sections',
        header: 'Sections',
        enableSorting: false,
        cell: ({ row: { original: u } }: { row: { original: PublicUser } }) =>
          u.sections.length === 0 ? (
            <span className="text-ink-muted italic text-xs">Unbound</span>
          ) : (
            <div className="flex flex-wrap gap-1">
              {u.sections.map((s) => (
                <Badge key={s.id} variant="secondary" className="text-[11px] bg-surface-low text-ink-secondary">
                  {s.name}
                </Badge>
              ))}
            </div>
          ),
      } as ColumnDef<PublicUser>,
    ] : []),
    { id: 'email', header: 'Email', accessorFn: (u) => u.email, meta: { className: 'font-mono text-ink-muted' } },
    {
      id: 'rfid',
      header: 'RFID Card',
      enableSorting: false,
      meta: { className: 'text-xs' },
      cell: ({ row: { original: u } }) =>
        !u.has_rfid ? (
          <span className="text-ink-muted italic">None</span>
        ) : u.rfid_blocked_at ? (
          <Badge variant="secondary" className="bg-status-red-bg text-status-red-text">Blocked</Badge>
        ) : (
          <Badge variant="secondary" className="bg-status-teal-bg text-status-teal-text">Bound</Badge>
        ),
    },
    {
      id: 'is_active',
      header: 'Active',
      cell: ({ row: { original: u } }) => (
        <Switch checked={u.is_active} onCheckedChange={(v) => (v ? handleToggleActive(u, true) : setConfirm({ kind: 'deactivate', user: u }))} aria-label={`${u.full_name} active`} />
      ),
    },
    {
      id: 'actions',
      header: 'Actions',
      enableSorting: false,
      enableHiding: false,
      meta: { align: 'right' },
      cell: ({ row: { original: u } }) => (
        <RowActions
          label={u.full_name}
          items={[
            { label: u.has_rfid ? 'Card' : 'Add card', icon: <CreditCard />, onSelect: () => setCardStudent(u) },
            {
              label: u.rfid_blocked_at ? 'Unblock card' : 'Block card (lost)',
              icon: u.rfid_blocked_at ? <ShieldCheck /> : <ShieldBan />,
              hidden: !u.has_rfid,
              onSelect: () => (u.rfid_blocked_at ? handleBlock(u) : setConfirm({ kind: 'block', user: u })),
            },
            { label: 'Reset password', icon: <KeyRound />, onSelect: () => setConfirm({ kind: 'reset', user: u }) },
            { label: 'Edit', icon: <Pencil />, separator: true, onSelect: () => openEdit(u) },
            { label: 'Delete', icon: <Trash2 />, destructive: true, onSelect: () => { setDeleteError(null); setDeleteTarget(u); } },
          ]}
        />
      ),
    },
  ];

  const bulkVerb = { activate: 'Activate', deactivate: 'Deactivate', delete: 'Delete' } as const;
  const bulkDone = { activate: 'activated', deactivate: 'deactivated', delete: 'deleted' } as const;

  return (
    <div className="space-y-6 max-w-7xl mx-auto font-sans">
      <PageHeader
        title="People"
        description="Create and manage student and instructor accounts, import a class list, and link RFID cards. Card numbers are stored as one-way hashes."
        actions={
          <>
            {role === 'STUDENT' && (
              <Button variant="subtle" onClick={() => navigate('/custodian/enrollment')} className="text-xs gap-2">
                <CreditCard className="w-3.5 h-3.5" />
                Bulk Enrollment
              </Button>
            )}
            <Button variant="subtle" onClick={() => setImportOpen(true)} className="text-xs gap-2">
              <Upload className="w-3.5 h-3.5" />
              Import CSV
            </Button>
            <Button variant="primary" onClick={openAdd} className="text-xs gap-2">
              <Plus className="w-3.5 h-3.5" />
              Add {role === 'STUDENT' ? 'Student' : 'Instructor'}
            </Button>
          </>
        }
      />

      <Tabs value={role} onValueChange={(v) => changeTab(v as Role)}>
        <TabsList className="bg-surface-low border border-hairline p-1">
          <TabsTrigger value="STUDENT" className="gap-1.5 text-xs">
            Students
          </TabsTrigger>
          <TabsTrigger value="INSTRUCTOR" className="gap-1.5 text-xs">
            Instructors
          </TabsTrigger>
        </TabsList>
      </Tabs>

      <DataTable
        tableId={`people-${role}`}
        columns={columns}
        data={pageItems}
        getRowId={(u) => u.id}
        server={st}
        total={total}
        isLoading={usersQuery.isPending}
        isFetching={usersQuery.isFetching}
        error={usersQuery.isError ? errorMessage(usersQuery.error) : null}
        rowLabel={(u) => u.full_name}
        facets={[
          { columnId: 'is_active', title: 'Status', single: true, options: [{ value: 'ACTIVE', label: 'Active' }, { value: 'INACTIVE', label: 'Inactive' }] },
          { columnId: 'rfid', title: 'RFID Card', single: true, options: [{ value: 'BOUND', label: 'Bound' }, { value: 'UNBOUND', label: 'No card' }] },
        ]}
        search={
          <div className="flex flex-wrap items-center gap-2">
            <InputGroup className="bg-surface border-outline h-8 w-56">
              <InputGroupAddon align="inline-start">
                <Search className="w-3.5 h-3.5 text-ink-muted" />
              </InputGroupAddon>
              <InputGroupInput
                type="text"
                placeholder="Search name, email, ID..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className="text-xs text-ink placeholder:text-ink-muted"
              />
            </InputGroup>
            {role === 'STUDENT' && allSections.length > 0 && (
              <Select
                value={sectionFilter}
                items={[
                  { value: 'ALL', label: 'All sections' },
                  ...allSections.map((sec) => ({ value: sec.id, label: sec.name })),
                ]}
                onValueChange={(v) => { setSectionFilter(v ?? 'ALL'); st.reset(); }}
              >
                <SelectTrigger aria-label="Filter by section" className="h-8 min-w-36 text-xs bg-surface border-outline text-ink">
                  <SelectValue placeholder="All sections" />
                </SelectTrigger>
                <SelectContent>
                  <SelectGroup>
                    <SelectItem value="ALL">All sections</SelectItem>
                    {allSections.map((sec) => (
                      <SelectItem key={sec.id} value={sec.id}>{sec.name}</SelectItem>
                    ))}
                  </SelectGroup>
                </SelectContent>
              </Select>
            )}
          </div>
        }
        bulkActions={(rows, clear) => (
          <>
            {role === 'STUDENT' && (
              <Button
                type="button"
                variant="subtle"
                size="xs"
                className="gap-1"
                onClick={() => {
                  setBulkSectionMode('bind_sections');
                  setBulkSectionIds([]);
                  setBulkSectionTarget({ rows, clear });
                }}
              >
                <Layers className="size-3" />
                Bind to section
              </Button>
            )}
            <Button type="button" variant="subtle" size="xs" onClick={() => setBulkTarget({ action: 'activate', rows, clear })}>Activate</Button>
            <Button type="button" variant="subtle" size="xs" onClick={() => setBulkTarget({ action: 'deactivate', rows, clear })}>Deactivate</Button>
            <Button type="button" variant="danger" size="xs" className="gap-1" onClick={() => setBulkTarget({ action: 'delete', rows, clear })}>
              <Trash2 className="size-3" />
              Delete
            </Button>
          </>
        )}
        empty={
          <Empty className="py-12">
            <EmptyMedia>
              <Users className="w-8 h-8 text-ink-muted/50" />
            </EmptyMedia>
            <EmptyHeader>
              <EmptyTitle className="font-semibold text-ink text-sm">No accounts found</EmptyTitle>
              <EmptyDescription className="text-xs text-ink-muted">Adjust the search or filter, or add a new account.</EmptyDescription>
            </EmptyHeader>
          </Empty>
        }
      />

      <ConfirmDialog
        open={bulkTarget !== null}
        onOpenChange={(o) => !o && setBulkTarget(null)}
        title={bulkTarget ? `${bulkVerb[bulkTarget.action]} ${bulkTarget.rows.length} account${bulkTarget.rows.length === 1 ? '' : 's'}?` : ''}
        description={
          bulkTarget?.action === 'delete'
            ? 'All of them are deleted together, or none if any has attendance history (deactivate those instead). It cannot be undone.'
            : bulkTarget?.action === 'deactivate'
              ? 'They can no longer sign in or tap in until reactivated.'
              : 'They can sign in and tap in again.'
        }
        confirmLabel={bulkTarget ? bulkVerb[bulkTarget.action] : 'Confirm'}
        destructive={bulkTarget?.action !== 'activate'}
        pending={bulkUsers.isPending}
        onConfirm={async () => {
          if (!bulkTarget) return;
          const { action, rows, clear } = bulkTarget;
          const done = await feedback.run(bulkUsers.mutateAsync({ action, ids: rows.map((u) => u.id) }), (n) => `${n} account${n === 1 ? '' : 's'} ${bulkDone[action]}`);
          if (done) clear();
          setBulkTarget(null);
        }}
      />

      <Modal
        isOpen={bulkSectionTarget !== null}
        onClose={() => !bulkUsers.isPending && setBulkSectionTarget(null)}
        title={
          bulkSectionTarget
            ? `Section binding for ${bulkSectionTarget.rows.length} student${bulkSectionTarget.rows.length === 1 ? '' : 's'}`
            : ''
        }
        subtitle="Update section memberships for all selected students at once."
        maxWidth="sm:max-w-md"
      >
        {bulkSectionTarget && (
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              const { rows, clear } = bulkSectionTarget;
              const pickedNames = allSections.filter((s) => bulkSectionIds.includes(s.id)).map((s) => s.name);
              const sectionSummary = pickedNames.length ? pickedNames.join(', ') : 'none';
              const done = await feedback.run(
                bulkUsers.mutateAsync({
                  action: bulkSectionMode,
                  ids: rows.map((u) => u.id),
                  section_ids: bulkSectionIds,
                }),
                (n) => {
                  const noun = `${n} student${n === 1 ? '' : 's'}`;
                  if (bulkSectionMode === 'bind_sections') return `${noun} bound to ${sectionSummary}`;
                  if (bulkSectionMode === 'unbind_sections') return `${noun} removed from ${sectionSummary}`;
                  return bulkSectionIds.length === 0 ? `Cleared sections for ${noun}` : `Replaced sections for ${noun} with ${sectionSummary}`;
                },
              );
              if (done) {
                clear();
                setBulkSectionTarget(null);
              }
            }}
            className="space-y-4"
          >
            <Field className="gap-1.5">
              <FieldLabel className="text-xs font-medium text-ink-secondary">Action</FieldLabel>
              <Tabs
                value={bulkSectionMode}
                onValueChange={(v) => setBulkSectionMode(v as 'bind_sections' | 'replace_sections' | 'unbind_sections')}
              >
                <TabsList className="grid w-full grid-cols-3 h-8">
                  <TabsTrigger value="bind_sections" className="text-xs">Add</TabsTrigger>
                  <TabsTrigger value="replace_sections" className="text-xs">Replace</TabsTrigger>
                  <TabsTrigger value="unbind_sections" className="text-xs">Remove</TabsTrigger>
                </TabsList>
              </Tabs>
              <p className="text-xs text-ink-muted">
                {bulkSectionMode === 'bind_sections'
                  ? 'Adds the selected sections while keeping any sections each student is already bound to.'
                  : bulkSectionMode === 'replace_sections'
                    ? 'Replaces each student’s current sections with the selection below. Leave none selected to clear.'
                    : 'Removes the selected sections while keeping any other sections each student belongs to.'}
              </p>
            </Field>

            <Field className="gap-1.5">
              <FieldLabel className="text-xs font-medium text-ink-secondary">
                Sections{bulkSectionIds.length > 0 ? ` (${bulkSectionIds.length} selected)` : ''}
              </FieldLabel>
              {allSections.length === 0 ? (
                <p className="text-xs text-ink-muted rounded-lg border border-hairline bg-surface-low/40 p-3">
                  No sections exist yet. Create sections under Lab Settings → Sections first.
                </p>
              ) : (
                <div className="flex flex-wrap gap-1.5 max-h-40 overflow-y-auto p-2.5 rounded-lg border border-hairline bg-surface-low/40">
                  {allSections.map((sec) => {
                    const checked = bulkSectionIds.includes(sec.id);
                    return (
                      <button
                        key={sec.id}
                        type="button"
                        aria-pressed={checked}
                        onClick={() =>
                          setBulkSectionIds((prev) =>
                            checked ? prev.filter((id) => id !== sec.id) : [...prev, sec.id],
                          )
                        }
                        className={`px-2.5 py-1 rounded-md text-xs font-medium border transition-colors cursor-pointer ${
                          checked
                            ? 'bg-navy text-white border-navy'
                            : 'bg-surface text-ink-secondary border-outline hover:border-ink-muted'
                        }`}
                      >
                        {sec.name}
                      </button>
                    );
                  })}
                </div>
              )}
            </Field>

            <div className="flex justify-end gap-2 pt-2 border-t border-hairline">
              <Button type="button" variant="subtle" size="sm" onClick={() => setBulkSectionTarget(null)} disabled={bulkUsers.isPending}>
                Cancel
              </Button>
              <Button
                type="submit"
                variant={bulkSectionMode === 'unbind_sections' || (bulkSectionMode === 'replace_sections' && bulkSectionIds.length === 0) ? 'danger' : 'primary'}
                size="sm"
                className="gap-1.5"
                disabled={bulkUsers.isPending || (bulkSectionMode !== 'replace_sections' && bulkSectionIds.length === 0)}
              >
                {bulkUsers.isPending && <Spinner className="w-3.5 h-3.5" />}
                {bulkSectionMode === 'bind_sections'
                  ? `Bind to section${bulkSectionIds.length === 1 ? '' : 's'}`
                  : bulkSectionMode === 'unbind_sections'
                    ? `Remove from section${bulkSectionIds.length === 1 ? '' : 's'}`
                    : bulkSectionIds.length === 0
                      ? 'Clear sections'
                      : 'Replace sections'}
              </Button>
            </div>
          </form>
        )}
      </Modal>
      {feedback.dialog}

      <CardEnrollModal student={cardStudent} onClose={() => setCardStudent(null)} />

      {/* Add / edit */}
      <Modal
        isOpen={form !== null}
        onClose={formGuard.requestClose}
        title={form ? `${form.id ? 'Edit' : 'Add'} ${form.role === 'STUDENT' ? 'Student' : 'Instructor'}` : ''}
        subtitle={form?.id ? 'The RFID card is managed from the Card button.' : 'A one-time temporary password is shown after saving.'}
        maxWidth="sm:max-w-md"
      >
        {formGuard.dialog}
        {form && (
          <form onSubmit={handleSubmit} className="space-y-3.5">
            <div className="grid grid-cols-2 gap-3">
              <Field className="gap-1">
                <FieldLabel htmlFor="user-fname" className="text-xs font-medium text-ink-secondary">First name</FieldLabel>
                <Input id="user-fname" autoFocus maxLength={80} value={form.f_name} onChange={(e) => setForm({ ...form, f_name: e.target.value })} className={INPUT_CLS} />
              </Field>
              <Field className="gap-1">
                <FieldLabel htmlFor="user-mname" className="text-xs font-medium text-ink-secondary">Middle name (optional)</FieldLabel>
                <Input id="user-mname" maxLength={80} value={form.m_name} onChange={(e) => setForm({ ...form, m_name: e.target.value })} className={INPUT_CLS} />
              </Field>
              <Field className="gap-1">
                <FieldLabel htmlFor="user-lname" className="text-xs font-medium text-ink-secondary">Last name</FieldLabel>
                <Input id="user-lname" maxLength={80} value={form.l_name} onChange={(e) => setForm({ ...form, l_name: e.target.value })} className={INPUT_CLS} />
              </Field>
              <Field className="gap-1">
                <FieldLabel htmlFor="user-suffix" className="text-xs font-medium text-ink-secondary">Suffix (optional)</FieldLabel>
                <Input id="user-suffix" maxLength={20} placeholder="Jr., III" value={form.suffix} onChange={(e) => setForm({ ...form, suffix: e.target.value })} className={INPUT_CLS} />
              </Field>
            </div>
            <Field className="gap-1">
              <FieldLabel htmlFor="user-email" className="text-xs font-medium text-ink-secondary">University email</FieldLabel>
              <Input id="user-email" type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} className={INPUT_CLS} />
            </Field>
            {form.role === 'STUDENT' && (
              <>
                <Field className="gap-1">
                  <FieldLabel htmlFor="user-sid" className="text-xs font-medium text-ink-secondary">Student ID</FieldLabel>
                  <Input id="user-sid" maxLength={50} value={form.student_id} onChange={(e) => setForm({ ...form, student_id: e.target.value })} className={INPUT_CLS} />
                </Field>
                {!form.id && (
                  <Field className="gap-1">
                    <FieldLabel htmlFor="user-card" className="text-xs font-medium text-ink-secondary">RFID card UID (optional)</FieldLabel>
                    <Input id="user-card" value={form.rfid_uid} onChange={(e) => setForm({ ...form, rfid_uid: e.target.value.toUpperCase() })} placeholder="e.g. 04A1B2C3" className={`${INPUT_CLS} font-mono`} />
                  </Field>
                )}
                {allSections.length > 0 && (
                  <Field className="gap-1.5">
                    <FieldLabel className="text-xs font-medium text-ink-secondary">Sections (optional)</FieldLabel>
                    <div className="flex flex-wrap gap-1.5 max-h-28 overflow-y-auto p-2 rounded-lg border border-hairline bg-surface-low/40">
                      {allSections.map((sec) => {
                        const checked = form.section_ids.includes(sec.id);
                        return (
                          <button
                            key={sec.id}
                            type="button"
                            aria-pressed={checked}
                            onClick={() =>
                              setForm({
                                ...form,
                                section_ids: checked
                                  ? form.section_ids.filter((id) => id !== sec.id)
                                  : [...form.section_ids, sec.id],
                              })
                            }
                            className={`px-2 py-0.5 rounded-md text-[11px] font-medium border transition-colors cursor-pointer ${
                              checked
                                ? 'bg-navy text-white border-navy'
                                : 'bg-surface text-ink-secondary border-outline hover:border-ink-muted'
                            }`}
                          >
                            {sec.name}
                          </button>
                        );
                      })}
                    </div>
                  </Field>
                )}
              </>
            )}
            {formError && (
              <Alert variant="destructive" className="py-2 px-3">
                <AlertDescription className="text-xs">{formError}</AlertDescription>
              </Alert>
            )}
            <div className="flex justify-end gap-2 pt-1">
              <Button type="button" variant="subtle" size="sm" onClick={formGuard.requestClose}>Cancel</Button>
              <Button type="submit" variant="primary" size="sm" disabled={createUser.isPending || updateUser.isPending}>{form.id ? 'Save changes' : 'Create account'}</Button>
            </div>
          </form>
        )}
      </Modal>

      {/* Delete */}
      <Modal
        isOpen={deleteTarget !== null}
        onClose={() => setDeleteTarget(null)}
        title={`Delete ${deleteTarget?.full_name ?? 'account'}?`}
        subtitle="The account and its class roster entries are removed. It cannot be undone."
        maxWidth="sm:max-w-sm"
      >
        <div className="space-y-4">
          {deleteError && (
            <Alert variant="destructive" className="py-2 px-3">
              <AlertDescription className="text-xs">{deleteError}</AlertDescription>
            </Alert>
          )}
          <div className="flex justify-end gap-2">
            <Button type="button" variant="subtle" size="sm" onClick={() => setDeleteTarget(null)}>Cancel</Button>
            <Button type="button" variant="danger" size="sm" disabled={deleteUser.isPending} onClick={handleConfirmDelete}>
              {deleteUser.isPending && <Spinner />}
              Delete account
            </Button>
          </div>
        </div>
      </Modal>

      <ConfirmDialog
        open={confirm !== null}
        onOpenChange={(o) => !o && setConfirm(null)}
        title={
          confirm?.kind === 'reset' ? `Reset password for ${confirm.user.full_name}?`
          : confirm?.kind === 'block' ? `Block card of ${confirm?.user.full_name}?`
          : `Deactivate ${confirm?.user.full_name}?`
        }
        description={
          confirm?.kind === 'reset' ? 'Their current password stops working immediately and a new temporary password is shown once.'
          : confirm?.kind === 'block' ? 'Taps with this card are rejected as CARD BLOCKED until you unblock it. The card stays bound.'
          : 'They will no longer be able to sign in. Existing attendance history is kept.'
        }
        confirmLabel={confirm?.kind === 'reset' ? 'Reset password' : confirm?.kind === 'block' ? 'Block card' : 'Deactivate'}
        destructive
        pending={resetPassword.isPending || blockRfid.isPending || updateUser.isPending}
        onConfirm={() => {
          if (!confirm) return;
          if (confirm.kind === 'reset') handleReset(confirm.user);
          else if (confirm.kind === 'block') handleBlock(confirm.user);
          else handleToggleActive(confirm.user, false);
        }}
      />

      {/* One-time temporary passwords */}
      <Modal
        isOpen={credentials !== null}
        onClose={closeCredentials}
        title={credentials && credentials.length > 1 ? `${credentials.length} accounts created` : 'Temporary password'}
        subtitle="Temporary passwords are shown once. Give them to each person now; they must set their own at first sign-in."
        maxWidth="sm:max-w-lg"
      >
        {credentials && (
          <div className="space-y-4">
            {credsWarned && !credsSaved && (
              <Alert variant="destructive" className="py-2 px-3">
                <AlertDescription className="text-xs">
                  These passwords are shown only once and have not been copied or downloaded. Copy them now, or press Done again to discard them.
                </AlertDescription>
              </Alert>
            )}
            <div className="max-h-64 overflow-y-auto rounded-lg border border-hairline divide-y divide-hairline">
              {credentials.map((c) => (
                <div key={c.email} className="flex items-center justify-between gap-3 px-3 py-2 text-xs">
                  <Tip label={c.email}><span className="font-mono text-ink-secondary truncate">{c.email}</span></Tip>
                  <span className="flex items-center gap-1">
                    <span className="font-mono font-semibold text-ink">{c.temporary_password}</span>
                    <Tip label="Copy password">
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-sm"
                      aria-label={`Copy temporary password for ${c.email}`}
                      onClick={async () => { if (await copyText(c.temporary_password, 'Password copied')) setCredsSaved(true); }}
                    >
                      <Copy className="size-3.5" />
                    </Button>
                    </Tip>
                  </span>
                </div>
              ))}
            </div>
            <div className="flex justify-end gap-2">
              <Button
                type="button"
                variant="subtle"
                size="sm"
                className="gap-1.5 text-xs"
                onClick={async () => {
                  if (await copyText(credentials.map((c) => `${c.email}\t${c.temporary_password}`).join('\n'), 'Copied to clipboard')) setCredsSaved(true);
                }}
              >
                <Copy className="w-3.5 h-3.5" />
                Copy
              </Button>
              <Button
                type="button"
                variant="subtle"
                size="sm"
                className="gap-1.5 text-xs"
                onClick={() => { downloadText('tala_temporary_passwords.csv', `email,temporary_password\n${credentials.map((c) => `${c.email},${c.temporary_password}`).join('\n')}\n`); setCredsSaved(true); }}
              >
                <Download className="w-3.5 h-3.5" />
                Download CSV
              </Button>
              <Button type="button" variant="primary" size="sm" onClick={closeCredentials}>Done</Button>
            </div>
          </div>
        )}
      </Modal>

      {/* CSV import */}
      <Modal
        isOpen={importOpen}
        onClose={importGuard.requestClose}
        title={role === 'STUDENT' ? 'Import students from CSV' : 'Import instructors from CSV'}
        subtitle={
          role === 'STUDENT'
            ? 'Columns: First Name, Middle Name, Last Name, Suffix, Email, Student ID, and optional Section & RFID UID. Leave Email blank to generate s.lastname.initials@tala.cisc.edu. Nothing is imported unless every row is valid.'
            : 'Columns: First Name, Middle Name, Last Name, Suffix, Email. Leave Email blank to generate f.firstname.lastname@tala.cisc.edu. Nothing is imported unless every row is valid.'
        }
        maxWidth="sm:max-w-2xl"
      >
        {importGuard.dialog}
        <div className="space-y-4">
          <div className="flex items-center gap-2">
            <input ref={fileRef} type="file" accept=".csv,text/csv" className="hidden" onChange={(e) => handleFile(e.target.files?.[0])} />
            <Button type="button" variant="subtle" size="sm" className="gap-1.5 text-xs" onClick={() => fileRef.current?.click()}>
              <Upload className="w-3.5 h-3.5" />
              Choose CSV file
            </Button>
            <span className="text-xs text-ink-muted truncate">{importFileName || 'No file chosen'}</span>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="ml-auto gap-1.5 text-xs"
              onClick={() => downloadCsvTemplate(role === 'STUDENT' ? 'students' : 'instructors')}
            >
              <Download className="w-3.5 h-3.5" />
              Template
            </Button>
          </div>

          {importText && (
            <CsvPreview
              csv={importText}
              requiredColumns={role === 'STUDENT' ? ['f_name', 'l_name', 'student_id'] : ['f_name', 'l_name']}
            />
          )}

          {importErrors.length > 0 && (
            <div className="space-y-2">
              <div className="text-xs font-semibold text-status-red-text">
                {importErrors.length} problem{importErrors.length === 1 ? '' : 's'} found. Nothing was imported.
              </div>
              <ImportErrorsTable errors={importErrors} />
            </div>
          )}

          <div className="flex justify-end gap-2 pt-1">
            <Button type="button" variant="subtle" size="sm" onClick={importGuard.requestClose}>Cancel</Button>
            <Button
              type="button"
              variant="primary"
              size="sm"
              onClick={handleImport}
              disabled={!importText || importUsers.isPending}
            >
              Import {role === 'STUDENT' ? 'students' : 'instructors'}
            </Button>
          </div>
        </div>
      </Modal>
    </div>
  );
};
