import React, { useRef, useState } from 'react';
import { useSmartLabStore } from '../../store/useSmartLabStore';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Field, FieldLabel } from '@/components/ui/field';
import { Switch } from '@/components/ui/switch';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Modal } from '@/components/app/modal';
import { TablePagination } from '@/components/app/table-pagination';
import { usePagination } from '../../lib/usePagination';
import { InputGroup, InputGroupAddon, InputGroupInput } from '@/components/ui/input-group';
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '@/components/ui/empty';
import { toast } from 'sonner';
import { isActive, type UserInput } from '../../lib/admin';
import { IMPORT_TEMPLATE, validateImport } from '../../lib/csv';
import type { User } from '../../types/domain';
import { CardEnrollModal } from './CardEnrollModal';
import { CreditCard, Copy, Download, Pencil, Plus, Search, Trash2, Upload, Users } from 'lucide-react';

const INPUT_CLS = 'w-full h-8 px-2.5 text-xs bg-surface border-outline rounded-lg text-ink';
type Role = 'STUDENT' | 'INSTRUCTOR';
type StatusFilter = 'ALL' | 'ACTIVE' | 'INACTIVE';
interface Credential {
  email: string;
  temporary_password: string;
}

const downloadText = (filename: string, text: string) => {
  const url = URL.createObjectURL(new Blob([text], { type: 'text/csv;charset=utf-8;' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
};

interface FormState {
  id: string | null; // null while adding
  role: Role;
  full_name: string;
  email: string;
  student_id: string;
  rfid_uid: string;
}

export const CustodianPeoplePage: React.FC = () => {
  const { state, addUser, updateUser, setUserActive, deleteUser, importStudents } = useSmartLabStore();

  const [role, setRole] = useState<Role>('STUDENT');
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState<StatusFilter>('ALL');

  const [form, setForm] = useState<FormState | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [cardStudent, setCardStudent] = useState<User | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<User | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [credentials, setCredentials] = useState<Credential[] | null>(null);

  const [importOpen, setImportOpen] = useState(false);
  const [importText, setImportText] = useState('');
  const [importFileName, setImportFileName] = useState('');
  const fileRef = useRef<HTMLInputElement>(null);

  const q = search.trim().toLowerCase();
  const list = state.users.filter((u) => {
    if (u.role !== role) return false;
    if (status === 'ACTIVE' && !isActive(u)) return false;
    if (status === 'INACTIVE' && isActive(u)) return false;
    if (!q) return true;
    return [u.full_name, u.email, u.student_id, u.rfid_uid_hash].some((v) => v?.toLowerCase().includes(q));
  });
  const { page, setPage, pageItems, totalPages, total, from, to, pageSize, setPageSize } = usePagination(list, 10);

  const preview = importText ? validateImport(importText, state.users) : null;
  const scheduleCount = (u: User) => state.schedules.filter((s) => s.instructor_id === u.id).length;

  // ---- add / edit ----
  const openAdd = () => {
    setFormError(null);
    setForm({ id: null, role, full_name: '', email: '', student_id: '', rfid_uid: '' });
  };
  const openEdit = (u: User) => {
    setFormError(null);
    setForm({ id: u.id, role: u.role as Role, full_name: u.full_name, email: u.email, student_id: u.student_id ?? '', rfid_uid: '' });
  };
  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!form) return;
    if (form.id) {
      const result = updateUser(form.id, form);
      if (!result.ok) return setFormError(result.error);
      toast.success('Account updated');
    } else {
      const input: UserInput = { ...form };
      const result = addUser(input);
      if (!result.ok) return setFormError(result.error);
      if (result.user && result.temporary_password) {
        setCredentials([{ email: result.user.email, temporary_password: result.temporary_password }]);
      }
      toast.success(`${form.role === 'STUDENT' ? 'Student' : 'Instructor'} added`);
    }
    setForm(null);
  };

  const handleToggleActive = (u: User, active: boolean) => {
    const result = setUserActive(u.id, active);
    if (!result.ok) toast.error(result.error);
    else toast.success(`${u.full_name} ${active ? 'activated' : 'deactivated'}`);
  };

  const handleConfirmDelete = () => {
    if (!deleteTarget) return;
    const result = deleteUser(deleteTarget.id);
    if (!result.ok) return setDeleteError(result.error);
    toast.success(`Deleted ${deleteTarget.full_name}`);
    setDeleteTarget(null);
  };

  // ---- import ----
  const closeImport = () => {
    setImportOpen(false);
    setImportText('');
    setImportFileName('');
  };
  const handleFile = async (file: File | undefined) => {
    if (!file) return;
    setImportFileName(file.name);
    setImportText(await file.text());
  };
  const handleImport = () => {
    const result = importStudents(importText);
    if (!result.ok) return toast.error('Fix the errors in the file first.');
    toast.success(`Imported ${result.created.length} students`);
    setCredentials(result.created);
    closeImport();
    setRole('STUDENT');
  };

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
              Students ({state.users.filter((u) => u.role === 'STUDENT').length})
            </TabsTrigger>
            <TabsTrigger value="INSTRUCTOR" className="gap-1.5 text-xs">
              Instructors ({state.users.filter((u) => u.role === 'INSTRUCTOR').length})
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
                onChange={(e) => {
                  setSearch(e.target.value);
                  setPage(1);
                }}
                className="text-xs text-ink placeholder:text-ink-muted"
              />
            </InputGroup>
          </div>
        </div>
      </div>

      <Card className="border border-hairline shadow-sm overflow-hidden">
        {list.length === 0 ? (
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
                  {role === 'STUDENT' ? (
                    <TableHead className="py-3 px-4">RFID Card</TableHead>
                  ) : (
                    <TableHead className="py-3 px-4">Schedules</TableHead>
                  )}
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
                        <span className="ml-2 px-1.5 py-0.5 rounded-full text-xs font-medium bg-status-amber-bg text-status-amber-text">
                          Password not set
                        </span>
                      )}
                    </TableCell>
                    {role === 'STUDENT' && <TableCell className="py-3 px-4 font-mono text-ink-secondary">{u.student_id}</TableCell>}
                    <TableCell className="py-3 px-4 text-ink-muted font-mono">{u.email}</TableCell>
                    {role === 'STUDENT' ? (
                      <TableCell className="py-3 px-4 font-mono">
                        {u.rfid_uid_hash ? (
                          <span className="bg-surface-low px-2 py-0.5 rounded border border-hairline">{u.rfid_uid_hash}</span>
                        ) : (
                          <span className="text-ink-muted italic">None</span>
                        )}
                      </TableCell>
                    ) : (
                      <TableCell className="py-3 px-4 font-mono">{scheduleCount(u)}</TableCell>
                    )}
                    <TableCell className="py-3 px-4">
                      <Switch checked={isActive(u)} onCheckedChange={(v) => handleToggleActive(u, v)} aria-label={`${u.full_name} active`} />
                    </TableCell>
                    <TableCell className="py-3 px-4">
                      <div className="flex justify-end gap-1">
                        {role === 'STUDENT' && (
                          <Button variant="subtle" size="sm" className="text-xs gap-1.5" onClick={() => setCardStudent(u)}>
                            <CreditCard className="w-3 h-3 text-action" />
                            {u.rfid_uid_hash ? 'Card' : 'Add card'}
                          </Button>
                        )}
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
              <Button type="submit" variant="primary" size="sm">{form.id ? 'Save changes' : 'Create account'}</Button>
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
            <Button type="button" variant="danger" size="sm" onClick={handleConfirmDelete}>Delete account</Button>
          </div>
        </div>
      </Modal>

      {/* One-time temporary passwords */}
      <Modal
        isOpen={credentials !== null}
        onClose={() => setCredentials(null)}
        title={credentials && credentials.length > 1 ? `${credentials.length} accounts created` : 'Account created'}
        subtitle="Temporary passwords are shown once. Give them to each person now; they must set their own at first sign-in."
        maxWidth="sm:max-w-lg"
      >
        {credentials && (
          <div className="space-y-4">
            <div className="max-h-64 overflow-y-auto rounded-lg border border-hairline divide-y divide-hairline">
              {credentials.map((c) => (
                <div key={c.email} className="flex items-center justify-between gap-3 px-3 py-2 text-xs">
                  <span className="font-mono text-ink-secondary truncate">{c.email}</span>
                  <span className="font-mono font-semibold text-ink">{c.temporary_password}</span>
                </div>
              ))}
            </div>
            <div className="flex justify-end gap-2">
              <Button
                type="button"
                variant="subtle"
                size="sm"
                className="gap-1.5 text-xs"
                onClick={() => {
                  navigator.clipboard.writeText(credentials.map((c) => `${c.email}\t${c.temporary_password}`).join('\n'));
                  toast.success('Copied to clipboard');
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
                onClick={() => downloadText('smartlab_temporary_passwords.csv', `email,temporary_password\n${credentials.map((c) => `${c.email},${c.temporary_password}`).join('\n')}\n`)}
              >
                <Download className="w-3.5 h-3.5" />
                Download CSV
              </Button>
              <Button type="button" variant="primary" size="sm" onClick={() => setCredentials(null)}>Done</Button>
            </div>
          </div>
        )}
      </Modal>

      {/* CSV import */}
      <Modal
        isOpen={importOpen}
        onClose={closeImport}
        title="Import students from CSV"
        subtitle="Columns: full_name, email, student_id, and optionally rfid_uid. Nothing is imported unless every row is valid."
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

          {preview && (
            <div className="space-y-3">
              <div className="text-xs">
                <span className="font-semibold text-status-teal-text">{preview.rows.length} valid</span>
                {' · '}
                <span className={preview.errors.length ? 'font-semibold text-status-red-text' : 'text-ink-muted'}>
                  {preview.errors.length} with errors
                </span>
              </div>

              {preview.errors.length > 0 && (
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
                      {preview.errors.map((e, i) => (
                        <TableRow key={`${e.row}-${i}`}>
                          <TableCell className="px-3 py-2 font-mono">{e.row}</TableCell>
                          <TableCell className="px-3 py-2 font-mono">{e.field}</TableCell>
                          <TableCell className="px-3 py-2">{e.message}</TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
              )}

              {preview.rows.length > 0 && (
                <div className="max-h-48 overflow-y-auto rounded-lg border border-hairline">
                  <Table>
                    <TableHeader className="bg-surface-low text-ink-muted text-xs uppercase">
                      <TableRow>
                        <TableHead className="px-3 py-2">Name</TableHead>
                        <TableHead className="px-3 py-2">Email</TableHead>
                        <TableHead className="px-3 py-2">Student ID</TableHead>
                        <TableHead className="px-3 py-2">Card</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {preview.rows.map((r) => (
                        <TableRow key={r.email}>
                          <TableCell className="px-3 py-2">{r.full_name}</TableCell>
                          <TableCell className="px-3 py-2 font-mono">{r.email}</TableCell>
                          <TableCell className="px-3 py-2 font-mono">{r.student_id}</TableCell>
                          <TableCell className="px-3 py-2 font-mono">{r.rfid_uid || '-'}</TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
              )}
            </div>
          )}

          <div className="flex justify-end gap-2 pt-1">
            <Button type="button" variant="subtle" size="sm" onClick={closeImport}>Cancel</Button>
            <Button
              type="button"
              variant="primary"
              size="sm"
              onClick={handleImport}
              disabled={!preview || preview.errors.length > 0 || preview.rows.length === 0}
            >
              Import {preview && preview.errors.length === 0 ? preview.rows.length : ''} students
            </Button>
          </div>
        </div>
      </Modal>
    </div>
  );
};
