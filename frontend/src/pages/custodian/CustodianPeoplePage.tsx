import React, { useEffect, useRef, useState } from 'react';
import { ApiError, downloadBlob, errorMessage } from '@/lib/api';
import {
  useBlockRfid, useCreateUser, useDeleteUser, useImportUsers, useResetPassword, useUnblockRfid, useUpdateUser, useUsers,
  type ImportRowError,
} from '@/lib/queries';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Field, FieldLabel } from '@/components/ui/field';
import { Switch } from '@/components/ui/switch';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Modal } from '@/components/app/modal';
import { TablePagination } from '@/components/app/table-pagination';
import { InputGroup, InputGroupAddon, InputGroupInput } from '@/components/ui/input-group';
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '@/components/ui/empty';
import { Badge } from '@/components/ui/badge';
import { Spinner } from '@/components/ui/spinner';
import { ConfirmDialog } from '@/components/app/confirm-dialog';
import { TableSkeleton } from '@/components/app/skeletons';
import { copyText } from '@/lib/copy';
import { toast } from 'sonner';
import type { PublicUser } from '../../types/api';
import { CardEnrollModal } from './CardEnrollModal';
import { CreditCard, Copy, Download, KeyRound, Pencil, Plus, Search, ShieldBan, ShieldCheck, Trash2, Upload, Users } from 'lucide-react';

const INPUT_CLS = 'w-full h-8 px-2.5 text-xs bg-surface border-outline rounded-lg text-ink';
type Role = 'STUDENT' | 'INSTRUCTOR';
type StatusFilter = 'ALL' | 'ACTIVE' | 'INACTIVE';
interface Credential {
  email: string;
  temporary_password: string;
}

const IMPORT_TEMPLATE = 'full_name,email,student_id,rfid_uid\nJuan Dela Cruz,dela.cruz.juan@university.edu,202600101,04A1B2D1\n';
const downloadText = (filename: string, text: string) => downloadBlob(new Blob([text], { type: 'text/csv;charset=utf-8;' }), filename);

interface FormState {
  id: string | null; // null while adding
  role: Role;
  full_name: string;
  email: string;
  student_id: string;
  rfid_uid: string;
}

export const CustodianPeoplePage: React.FC = () => {
  const [role, setRole] = useState<Role>('STUDENT');
  const [search, setSearch] = useState('');
  const [debounced, setDebounced] = useState('');
  const [status, setStatus] = useState<StatusFilter>('ALL');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSizeState] = useState(10);

  useEffect(() => {
    const t = setTimeout(() => { setDebounced(search.trim()); setPage(1); }, 300);
    return () => clearTimeout(t);
  }, [search]);

  const usersQuery = useUsers({ role, q: debounced || undefined, limit: pageSize, offset: (page - 1) * pageSize });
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

  // The API has no is_active filter, so status filters the current page only.
  const pageItems = (usersQuery.data?.items ?? []).filter((u) => status === 'ALL' || u.is_active === (status === 'ACTIVE'));
  const total = usersQuery.data?.total ?? 0;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const from = total === 0 ? 0 : (page - 1) * pageSize + 1;
  const to = Math.min(total, page * pageSize);
  const setPageSize = (n: number) => { setPageSizeState(n); setPage(1); };

  // ---- add / edit ----
  const openAdd = () => {
    setFormError(null);
    setForm({ id: null, role, full_name: '', email: '', student_id: '', rfid_uid: '' });
  };
  const openEdit = (u: PublicUser) => {
    setFormError(null);
    setForm({ id: u.id, role: u.role as Role, full_name: u.full_name, email: u.email, student_id: u.student_id ?? '', rfid_uid: '' });
  };
  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!form) return;
    const onError = (err: unknown) => setFormError(errorMessage(err));
    const student_id = form.role === 'STUDENT' ? form.student_id.trim() : null;
    if (form.id) {
      updateUser.mutate(
        { id: form.id, full_name: form.full_name.trim(), email: form.email.trim(), student_id },
        { onSuccess: () => { toast.success('Account updated'); setForm(null); }, onError },
      );
    } else {
      createUser.mutate(
        { full_name: form.full_name.trim(), email: form.email.trim(), role: form.role, student_id, rfid_uid: form.rfid_uid.trim() || null },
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
  const handleFile = async (file: File | undefined) => {
    if (!file) return;
    setImportFileName(file.name);
    setImportErrors([]);
    setImportText(await file.text());
  };
  const handleImport = () =>
    importUsers.mutate(importText, {
      onSuccess: (r) => {
        toast.success(`Imported ${r.created.length} students`);
        showCredentials(r.created);
        closeImport();
        setRole('STUDENT');
        setPage(1);
      },
      onError: (err) => {
        if (err instanceof ApiError && err.code === 'IMPORT_INVALID') setImportErrors((err.details.errors as ImportRowError[]) ?? []);
        else toast.error(errorMessage(err));
      },
    });

  const changeTab = (r: Role) => {
    setRole(r);
    setPage(1);
  };

  return (
    <div className="space-y-6 max-w-7xl mx-auto font-sans">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-2 border-b border-hairline">
        <div>
          <h1 className="font-display font-bold text-xl text-ink">People</h1>
          <p className="text-xs text-ink-muted mt-0.5">
            Create and manage student and instructor accounts, import a class list, and link RFID cards. Card numbers are stored as one-way hashes.
          </p>
        </div>
        <div className="flex items-center gap-2 self-start sm:self-auto">
          {role === 'STUDENT' && (
            <Button variant="subtle" onClick={() => setImportOpen(true)} className="text-xs gap-2">
              <Upload className="w-3.5 h-3.5" />
              Import CSV
            </Button>
          )}
          <Button variant="primary" onClick={openAdd} className="text-xs gap-2">
            <Plus className="w-3.5 h-3.5" />
            Add {role === 'STUDENT' ? 'Student' : 'Instructor'}
          </Button>
        </div>
      </div>

      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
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

        <div className="flex items-center gap-2">
          <div className="w-44">
            <Select
              value={status}
              items={[
                { value: 'ALL', label: 'All accounts' },
                { value: 'ACTIVE', label: 'Active only' },
                { value: 'INACTIVE', label: 'Inactive only' },
              ]}
              onValueChange={(v) => {
                if (v) setStatus(v as StatusFilter);
                setPage(1);
              }}
            >
              <SelectTrigger className="w-full text-xs h-8 bg-surface border-outline text-ink">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectGroup>
                  <SelectItem value="ALL">All accounts</SelectItem>
                  <SelectItem value="ACTIVE">Active only</SelectItem>
                  <SelectItem value="INACTIVE">Inactive only</SelectItem>
                </SelectGroup>
              </SelectContent>
            </Select>
          </div>
          <div className="w-56">
            <InputGroup className="bg-surface border-outline h-8">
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
          </div>
        </div>
      </div>

      <Card className="border border-hairline shadow-sm overflow-hidden">
        {usersQuery.isError ? (
          <Alert variant="destructive" className="m-4 py-2 px-3">
            <AlertDescription className="text-xs">{errorMessage(usersQuery.error)}</AlertDescription>
          </Alert>
        ) : usersQuery.isPending ? (
          <TableSkeleton rows={6} cols={role === 'STUDENT' ? 6 : 4} />
        ) : pageItems.length === 0 ? (
          <Empty className="py-12">
            <EmptyMedia>
              <Users className="w-8 h-8 text-ink-muted/50" />
            </EmptyMedia>
            <EmptyHeader>
              <EmptyTitle className="font-semibold text-ink text-sm">No accounts found</EmptyTitle>
              <EmptyDescription className="text-xs text-ink-muted">Adjust the search or filter, or add a new account.</EmptyDescription>
            </EmptyHeader>
          </Empty>
        ) : (
          <>
            <Table>
              <TableHeader className="bg-surface-low border-b border-hairline text-ink-muted uppercase text-xs tracking-wider select-none">
                <TableRow>
                  <TableHead className="py-3 px-4">Name</TableHead>
                  {role === 'STUDENT' && <TableHead className="py-3 px-4">Student ID</TableHead>}
                  <TableHead className="py-3 px-4">Email</TableHead>
                  {role === 'STUDENT' && <TableHead className="py-3 px-4">RFID Card</TableHead>}
                  <TableHead className="py-3 px-4">Active</TableHead>
                  <TableHead className="py-3 px-4 text-right">Actions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody className="divide-y divide-hairline">
                {pageItems.map((u) => (
                  <TableRow key={u.id} className="hover:bg-surface-low/60 transition-colors">
                    <TableCell className="py-3 px-4 font-semibold text-ink">
                      {u.full_name}
                      {u.must_change_password && (
                        <Badge variant="secondary" className="ml-2 bg-status-amber-bg text-status-amber-text">Password not set</Badge>
                      )}
                    </TableCell>
                    {role === 'STUDENT' && <TableCell className="py-3 px-4 font-mono text-ink-secondary">{u.student_id}</TableCell>}
                    <TableCell className="py-3 px-4 text-ink-muted font-mono">{u.email}</TableCell>
                    {role === 'STUDENT' && (
                      <TableCell className="py-3 px-4 text-xs">
                        {!u.has_rfid ? (
                          <span className="text-ink-muted italic">None</span>
                        ) : u.rfid_blocked_at ? (
                          <Badge variant="secondary" className="bg-status-red-bg text-status-red-text">Blocked</Badge>
                        ) : (
                          <Badge variant="secondary" className="bg-status-teal-bg text-status-teal-text">Bound</Badge>
                        )}
                      </TableCell>
                    )}
                    <TableCell className="py-3 px-4">
                      <Switch checked={u.is_active} onCheckedChange={(v) => (v ? handleToggleActive(u, true) : setConfirm({ kind: 'deactivate', user: u }))} aria-label={`${u.full_name} active`} />
                    </TableCell>
                    <TableCell className="py-3 px-4">
                      <div className="flex justify-end gap-1">
                        {role === 'STUDENT' && (
                          <Button variant="subtle" size="sm" className="text-xs gap-1.5" onClick={() => setCardStudent(u)}>
                            <CreditCard className="w-3 h-3 text-action" />
                            {u.has_rfid ? 'Card' : 'Add card'}
                          </Button>
                        )}
                        {role === 'STUDENT' && u.has_rfid && (
                          <Button
                            variant="ghost"
                            size="icon-sm"
                            aria-label={`${u.rfid_blocked_at ? 'Unblock' : 'Block'} card of ${u.full_name}`}
                            title={u.rfid_blocked_at ? 'Unblock card' : 'Block card (lost)'}
                            onClick={() => (u.rfid_blocked_at ? handleBlock(u) : setConfirm({ kind: 'block', user: u }))}
                          >
                            {u.rfid_blocked_at ? <ShieldCheck className="size-3.5" /> : <ShieldBan className="size-3.5" />}
                          </Button>
                        )}
                        <Button variant="ghost" size="icon-sm" aria-label={`Reset password of ${u.full_name}`} title="Reset password" onClick={() => setConfirm({ kind: 'reset', user: u })}>
                          <KeyRound className="size-3.5" />
                        </Button>
                        <Button variant="ghost" size="icon-sm" aria-label={`Edit ${u.full_name}`} onClick={() => openEdit(u)}>
                          <Pencil className="size-3.5" />
                        </Button>
                        <Button
                          variant="ghost"
                          size="icon-sm"
                          aria-label={`Delete ${u.full_name}`}
                          onClick={() => {
                            setDeleteError(null);
                            setDeleteTarget(u);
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
          </>
        )}
      </Card>

      <CardEnrollModal student={cardStudent} onClose={() => setCardStudent(null)} />

      {/* Add / edit */}
      <Modal
        isOpen={form !== null}
        onClose={() => setForm(null)}
        title={form ? `${form.id ? 'Edit' : 'Add'} ${form.role === 'STUDENT' ? 'Student' : 'Instructor'}` : ''}
        subtitle={form?.id ? 'The RFID card is managed from the Card button.' : 'A one-time temporary password is shown after saving.'}
        maxWidth="sm:max-w-md"
      >
        {form && (
          <form onSubmit={handleSubmit} className="space-y-3.5">
            <Field className="gap-1">
              <FieldLabel htmlFor="user-name" className="text-xs font-medium text-ink-secondary">Full name</FieldLabel>
              <Input id="user-name" autoFocus maxLength={150} value={form.full_name} onChange={(e) => setForm({ ...form, full_name: e.target.value })} className={INPUT_CLS} />
            </Field>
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
              </>
            )}
            {formError && (
              <Alert variant="destructive" className="py-2 px-3">
                <AlertDescription className="text-xs">{formError}</AlertDescription>
              </Alert>
            )}
            <div className="flex justify-end gap-2 pt-1">
              <Button type="button" variant="subtle" size="sm" onClick={() => setForm(null)}>Cancel</Button>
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
                  <span className="font-mono text-ink-secondary truncate">{c.email}</span>
                  <span className="flex items-center gap-1">
                    <span className="font-mono font-semibold text-ink">{c.temporary_password}</span>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-sm"
                      aria-label={`Copy temporary password for ${c.email}`}
                      onClick={async () => { if (await copyText(c.temporary_password, 'Password copied')) setCredsSaved(true); }}
                    >
                      <Copy className="size-3.5" />
                    </Button>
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
                onClick={() => { downloadText('smartlab_temporary_passwords.csv', `email,temporary_password\n${credentials.map((c) => `${c.email},${c.temporary_password}`).join('\n')}\n`); setCredsSaved(true); }}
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
        onClose={closeImport}
        title="Import students from CSV"
        subtitle="Columns: full_name, email, student_id, and optionally rfid_uid. The server checks the whole file; nothing is imported unless every row is valid."
        maxWidth="sm:max-w-2xl"
      >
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
              onClick={() => downloadText('smartlab_student_import_template.csv', IMPORT_TEMPLATE)}
            >
              <Download className="w-3.5 h-3.5" />
              Template
            </Button>
          </div>

          {importErrors.length > 0 && (
            <div className="space-y-2">
              <div className="text-xs font-semibold text-status-red-text">
                {importErrors.length} problem{importErrors.length === 1 ? '' : 's'} found. Nothing was imported.
              </div>
              <div className="max-h-48 overflow-y-auto rounded-lg border border-status-red-dot/30">
                <Table>
                  <TableHeader className="bg-status-red-bg text-status-red-text text-xs">
                    <TableRow>
                      <TableHead className="px-3 py-2">Line</TableHead>
                      <TableHead className="px-3 py-2">Field</TableHead>
                      <TableHead className="px-3 py-2">Problem</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {importErrors.map((e, i) => (
                      <TableRow key={`${e.row}-${i}`}>
                        <TableCell className="px-3 py-2 font-mono">{e.row}</TableCell>
                        <TableCell className="px-3 py-2 font-mono">{e.field}</TableCell>
                        <TableCell className="px-3 py-2">{e.message}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            </div>
          )}

          <div className="flex justify-end gap-2 pt-1">
            <Button type="button" variant="subtle" size="sm" onClick={closeImport}>Cancel</Button>
            <Button
              type="button"
              variant="primary"
              size="sm"
              onClick={handleImport}
              disabled={!importText || importUsers.isPending}
            >
              Import students
            </Button>
          </div>
        </div>
      </Modal>
    </div>
  );
};
