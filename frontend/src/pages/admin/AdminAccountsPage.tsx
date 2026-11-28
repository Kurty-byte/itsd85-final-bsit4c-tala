import React, { useEffect, useState } from 'react';
import type { ColumnDef } from '@tanstack/react-table';
import { useAuth } from '@/lib/auth';
import { errorMessage } from '@/lib/api';
import { copyText } from '@/lib/copy';
import { useCreateUser, useDeleteUser, useResetPassword, useUpdateUser, useUsers } from '@/lib/queries';
import { useDirty } from '@/lib/useDirty';
import { ConfirmDialog, useDiscardGuard } from '@/components/app/confirm-dialog';
import { DataTable, RowActions, useServerTable } from '@/components/app/data-table';
import { Modal } from '@/components/app/modal';
import { PageHeader } from '@/components/app/page-header';
import { Tip } from '@/components/app/tip';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '@/components/ui/empty';
import { Field, FieldLabel } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { InputGroup, InputGroupAddon, InputGroupInput } from '@/components/ui/input-group';
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Spinner } from '@/components/ui/spinner';
import { Switch } from '@/components/ui/switch';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { toast } from 'sonner';
import type { PublicUser } from '@/types/api';
import { Copy, KeyRound, Pencil, Plus, Search, Trash2, UserCog } from 'lucide-react';

const INPUT_CLS = 'w-full h-8 px-2.5 text-xs bg-surface border-outline rounded-lg text-ink';
type StaffRole = 'ADMIN' | 'CUSTODIAN';
type RoleTab = 'ALL' | StaffRole;

interface FormState {
  id: string | null;
  role: StaffRole;
  f_name: string;
  m_name: string;
  l_name: string;
  suffix: string;
  email: string;
}

export const AdminAccountsPage: React.FC = () => {
  const { user: currentUser } = useAuth();
  const [roleTab, setRoleTab] = useState<RoleTab>('ALL');
  const st = useServerTable({ pageSize: 10 });
  const [search, setSearch] = useState('');
  const [debounced, setDebounced] = useState('');

  const resetTable = st.reset;
  useEffect(() => {
    const t = setTimeout(() => { setDebounced(search.trim()); resetTable(); }, 300);
    return () => clearTimeout(t);
  }, [search, resetTable]);

  const activeFacet = st.facet('is_active');
  const usersQ = useUsers({
    role: roleTab === 'ALL' ? undefined : roleTab,
    is_active: activeFacet.length === 1 ? activeFacet[0] === 'ACTIVE' : undefined,
    q: debounced || undefined,
    ...st.params,
  });

  const createUser = useCreateUser();
  const updateUser = useUpdateUser();
  const deleteUser = useDeleteUser();
  const resetPassword = useResetPassword();

  const [form, setForm] = useState<FormState | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [credential, setCredential] = useState<{ email: string; temporary_password: string } | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<PublicUser | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<{ kind: 'deactivate' | 'reset'; user: PublicUser } | null>(null);

  const formGuard = useDiscardGuard(useDirty(form !== null, [form]), () => setForm(null));

  const changeTab = (tab: RoleTab) => {
    setRoleTab(tab);
    st.reset();
  };

  const openCreate = () => {
    setFormError(null);
    setForm({
      id: null,
      role: roleTab === 'ADMIN' ? 'ADMIN' : 'CUSTODIAN',
      f_name: '',
      m_name: '',
      l_name: '',
      suffix: '',
      email: '',
    });
  };

  const openEdit = (u: PublicUser) => {
    setFormError(null);
    setForm({
      id: u.id,
      role: u.role as StaffRole,
      f_name: u.f_name,
      m_name: u.m_name ?? '',
      l_name: u.l_name,
      suffix: u.suffix ?? '',
      email: u.email,
    });
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!form) return;
    setFormError(null);
    if (form.id) {
      updateUser.mutate(
        {
          id: form.id,
          f_name: form.f_name,
          m_name: form.m_name || null,
          l_name: form.l_name,
          suffix: form.suffix || null,
          email: form.email,
        },
        {
          onSuccess: () => { toast.success('Staff account updated'); setForm(null); },
          onError: (err) => setFormError(errorMessage(err)),
        },
      );
    } else {
      createUser.mutate(
        {
          f_name: form.f_name,
          m_name: form.m_name || null,
          l_name: form.l_name,
          suffix: form.suffix || null,
          email: form.email,
          role: form.role,
        },
        {
          onSuccess: (res) => {
            setForm(null);
            setCredential({ email: res.user.email, temporary_password: res.temporary_password });
            toast.success(`${res.user.role === 'ADMIN' ? 'Admin' : 'Custodian'} account created`);
          },
          onError: (err) => setFormError(errorMessage(err)),
        },
      );
    }
  };

  const handleToggleActive = (u: PublicUser, active: boolean) => {
    updateUser.mutate(
      { id: u.id, is_active: active },
      {
        onSuccess: () => toast.success(active ? `Activated ${u.full_name}` : `Deactivated ${u.full_name}`),
        onError: (err) => toast.error(errorMessage(err)),
      },
    );
  };

  const columns: ColumnDef<PublicUser>[] = [
    {
      id: 'full_name',
      header: 'Name',
      meta: { className: 'font-semibold text-ink' },
      cell: ({ row: { original: u } }) => (
        <div className="flex flex-wrap items-center gap-1.5">
          <span>{u.full_name}</span>
          {u.id === currentUser?.id && (
            <Badge variant="secondary" className="bg-navy-tint text-navy font-mono text-[10px]">You</Badge>
          )}
          {u.must_change_password && (
            <Badge variant="secondary" className="bg-status-amber-bg text-status-amber-text">Password not set</Badge>
          )}
        </div>
      ),
    },
    {
      id: 'email',
      header: 'Email',
      accessorFn: (u) => u.email,
      meta: { className: 'font-mono text-ink-muted' },
    },
    {
      id: 'role',
      header: 'Role',
      enableSorting: false,
      cell: ({ row: { original: u } }) => (
        <Badge
          variant="secondary"
          className={
            u.role === 'ADMIN'
              ? 'bg-navy-tint text-navy font-mono text-[11px]'
              : 'bg-status-teal-bg text-status-teal-text font-mono text-[11px]'
          }
        >
          {u.role === 'ADMIN' ? 'Admin' : 'Custodian'}
        </Badge>
      ),
    },
    {
      id: 'is_active',
      header: 'Active',
      cell: ({ row: { original: u } }) => {
        const isSelf = u.id === currentUser?.id;
        const sw = (
          <Switch
            checked={u.is_active}
            disabled={isSelf}
            onCheckedChange={(v) => (v ? handleToggleActive(u, true) : setConfirm({ kind: 'deactivate', user: u }))}
            aria-label={`${u.full_name} active`}
          />
        );
        return isSelf ? <Tip label="You cannot deactivate your own account.">{sw}</Tip> : sw;
      },
    },
    {
      id: 'created_at',
      header: 'Created',
      enableSorting: false,
      meta: { className: 'font-mono text-xs tabular-nums text-ink-muted' },
      cell: ({ row: { original: u } }) => new Date(u.created_at).toLocaleDateString(),
    },
    {
      id: 'actions',
      header: 'Actions',
      enableSorting: false,
      enableHiding: false,
      meta: { align: 'right' },
      cell: ({ row: { original: u } }) => {
        const isSelf = u.id === currentUser?.id;
        return (
          <RowActions
            label={u.full_name}
            items={[
              { label: 'Reset password', icon: <KeyRound />, onSelect: () => setConfirm({ kind: 'reset', user: u }) },
              { label: 'Edit', icon: <Pencil />, separator: true, onSelect: () => openEdit(u) },
              {
                label: 'Delete',
                icon: <Trash2 />,
                destructive: true,
                hidden: isSelf,
                onSelect: () => { setDeleteError(null); setDeleteTarget(u); },
              },
            ]}
          />
        );
      },
    },
  ];

  return (
    <div className="space-y-6 max-w-7xl mx-auto font-sans">
      <PageHeader
        title="Staff Accounts"
        description="Create and manage administrator and laboratory custodian accounts. Roles are fixed after creation to preserve audit attribution."
        actions={
          <Button type="button" variant="primary" className="text-xs gap-2" onClick={openCreate}>
            <Plus className="w-3.5 h-3.5" />
            Add {roleTab === 'ADMIN' ? 'Admin' : roleTab === 'CUSTODIAN' ? 'Custodian' : 'Staff Account'}
          </Button>
        }
      />

      <Tabs value={roleTab} onValueChange={(v) => changeTab(v as RoleTab)}>
        <TabsList className="bg-surface-low border border-hairline p-1">
          <TabsTrigger value="ALL" className="gap-1.5 text-xs">All Staff</TabsTrigger>
          <TabsTrigger value="ADMIN" className="gap-1.5 text-xs">Admins</TabsTrigger>
          <TabsTrigger value="CUSTODIAN" className="gap-1.5 text-xs">Custodians</TabsTrigger>
        </TabsList>
      </Tabs>

      <DataTable
        tableId={`admin-accounts-${roleTab}`}
        columns={columns}
        data={usersQ.data?.items ?? []}
        getRowId={(u) => u.id}
        server={st}
        total={usersQ.data?.total ?? 0}
        isLoading={usersQ.isPending}
        isFetching={usersQ.isFetching}
        error={usersQ.isError ? errorMessage(usersQ.error) : null}
        facets={[
          { columnId: 'is_active', title: 'Status', single: true, options: [{ value: 'ACTIVE', label: 'Active' }, { value: 'INACTIVE', label: 'Inactive' }] },
        ]}
        search={
          <InputGroup className="bg-surface border-outline h-8 w-56">
            <InputGroupAddon align="inline-start">
              <Search className="w-3.5 h-3.5 text-ink-muted" />
            </InputGroupAddon>
            <InputGroupInput
              type="text"
              placeholder="Search name or email..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="text-xs text-ink placeholder:text-ink-muted"
            />
          </InputGroup>
        }
        empty={
          <Empty className="py-12">
            <EmptyMedia><UserCog className="w-8 h-8 text-ink-muted/50" /></EmptyMedia>
            <EmptyHeader>
              <EmptyTitle className="font-semibold text-ink text-sm">No staff accounts found</EmptyTitle>
              <EmptyDescription className="text-xs text-ink-muted">Adjust your search or add a new staff account.</EmptyDescription>
            </EmptyHeader>
          </Empty>
        }
      />

      {/* Create / Edit Modal */}
      <Modal
        isOpen={form !== null}
        onClose={formGuard.requestClose}
        title={form?.id ? 'Edit Staff Account' : 'Add Staff Account'}
        subtitle={form?.id ? 'Update name or email address. Staff roles cannot be changed.' : 'A one-time temporary password will be generated.'}
        maxWidth="sm:max-w-md"
      >
        {formGuard.dialog}
        {form && (
          <form onSubmit={handleSubmit} className="space-y-3.5">
            <div className="grid grid-cols-2 gap-3">
              <Field className="gap-1">
                <FieldLabel htmlFor="staff-fname" className="text-xs font-medium text-ink-secondary">First Name</FieldLabel>
                <Input id="staff-fname" autoFocus required value={form.f_name} onChange={(e) => setForm({ ...form, f_name: e.target.value })} className={INPUT_CLS} />
              </Field>
              <Field className="gap-1">
                <FieldLabel htmlFor="staff-mname" className="text-xs font-medium text-ink-secondary">Middle Name (optional)</FieldLabel>
                <Input id="staff-mname" value={form.m_name} onChange={(e) => setForm({ ...form, m_name: e.target.value })} className={INPUT_CLS} />
              </Field>
              <Field className="gap-1">
                <FieldLabel htmlFor="staff-lname" className="text-xs font-medium text-ink-secondary">Last Name</FieldLabel>
                <Input id="staff-lname" required value={form.l_name} onChange={(e) => setForm({ ...form, l_name: e.target.value })} className={INPUT_CLS} />
              </Field>
              <Field className="gap-1">
                <FieldLabel htmlFor="staff-suffix" className="text-xs font-medium text-ink-secondary">Suffix (optional)</FieldLabel>
                <Input id="staff-suffix" placeholder="Jr., III" value={form.suffix} onChange={(e) => setForm({ ...form, suffix: e.target.value })} className={INPUT_CLS} />
              </Field>
            </div>

            <Field className="gap-1">
              <FieldLabel htmlFor="staff-email" className="text-xs font-medium text-ink-secondary">Email</FieldLabel>
              <Input id="staff-email" type="email" required value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} className={INPUT_CLS} />
            </Field>

            {!form.id && (
              <Field className="gap-1">
                <FieldLabel className="text-xs font-medium text-ink-secondary">Role</FieldLabel>
                <Select
                  value={form.role}
                  items={[{ value: 'CUSTODIAN', label: 'Laboratory Custodian' }, { value: 'ADMIN', label: 'System Administrator' }]}
                  onValueChange={(v) => v && setForm({ ...form, role: v as StaffRole })}
                >
                  <SelectTrigger className="w-full h-8 text-xs bg-surface border-outline text-ink">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectGroup>
                      <SelectItem value="CUSTODIAN">Laboratory Custodian</SelectItem>
                      <SelectItem value="ADMIN">System Administrator</SelectItem>
                    </SelectGroup>
                  </SelectContent>
                </Select>
              </Field>
            )}

            {formError && (
              <Alert variant="destructive" className="py-2 px-3">
                <AlertDescription className="text-xs">{formError}</AlertDescription>
              </Alert>
            )}

            <div className="flex justify-end gap-2 pt-1">
              <Button type="button" variant="subtle" size="sm" onClick={formGuard.requestClose}>Cancel</Button>
              <Button type="submit" variant="primary" size="sm" disabled={createUser.isPending || updateUser.isPending}>
                {(createUser.isPending || updateUser.isPending) && <Spinner className="w-3.5 h-3.5 mr-1" />}
                {form.id ? 'Save changes' : 'Create account'}
              </Button>
            </div>
          </form>
        )}
      </Modal>

      {/* One-time Temporary Password Modal */}
      <Modal
        isOpen={credential !== null}
        onClose={() => setCredential(null)}
        title="Temporary password"
        subtitle="Shown once. Share it in person; they will be asked to change it on sign-in."
        maxWidth="sm:max-w-sm"
      >
        {credential && (
          <div className="space-y-4">
            <div className="rounded-lg border border-hairline bg-surface-low px-3 py-2.5 flex items-center justify-between gap-2 text-xs">
              <span className="font-mono text-ink-secondary truncate">{credential.email}</span>
              <span className="font-mono font-bold text-ink tracking-wider shrink-0">{credential.temporary_password}</span>
            </div>
            <div className="flex justify-end gap-2">
              <Button
                type="button"
                variant="subtle"
                size="sm"
                className="gap-1.5 text-xs"
                onClick={() => void copyText(credential.temporary_password, 'Temporary password copied')}
              >
                <Copy className="w-3.5 h-3.5" />
                Copy
              </Button>
              <Button type="button" variant="primary" size="sm" onClick={() => setCredential(null)}>Done</Button>
            </div>
          </div>
        )}
      </Modal>

      {/* Deactivate / Reset Password Confirmation */}
      <ConfirmDialog
        open={confirm !== null}
        onOpenChange={(o) => !o && setConfirm(null)}
        title={
          confirm?.kind === 'deactivate'
            ? `Deactivate ${confirm.user.full_name}?`
            : `Reset password for ${confirm?.user.full_name ?? ''}?`
        }
        description={
          confirm?.kind === 'deactivate'
            ? 'They will be signed out immediately and unable to log in until reactivated. At least one active admin must always remain.'
            : 'Generates a new one-time temporary password and forces a password change on next sign-in.'
        }
        confirmLabel={confirm?.kind === 'deactivate' ? 'Deactivate' : 'Reset password'}
        destructive={confirm?.kind === 'deactivate'}
        pending={updateUser.isPending || resetPassword.isPending}
        onConfirm={() => {
          if (!confirm) return;
          if (confirm.kind === 'deactivate') {
            handleToggleActive(confirm.user, false);
            setConfirm(null);
          } else {
            const target = confirm.user;
            resetPassword.mutate(target.id, {
              onSuccess: (res) => {
                setCredential({ email: target.email, temporary_password: res.temporary_password });
                setConfirm(null);
              },
              onError: (err) => { toast.error(errorMessage(err)); setConfirm(null); },
            });
          }
        }}
      />

      {/* Delete Modal */}
      <Modal
        isOpen={deleteTarget !== null}
        onClose={() => setDeleteTarget(null)}
        title={`Delete ${deleteTarget?.full_name ?? 'account'}?`}
        subtitle="Accounts with audit history cannot be deleted — deactivate them instead."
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
            <Button
              type="button"
              variant="danger"
              size="sm"
              disabled={deleteUser.isPending}
              onClick={() => {
                if (!deleteTarget) return;
                deleteUser.mutate(deleteTarget.id, {
                  onSuccess: () => { toast.success('Account deleted'); setDeleteTarget(null); },
                  onError: (err) => setDeleteError(errorMessage(err)),
                });
              }}
            >
              {deleteUser.isPending && <Spinner className="w-3.5 h-3.5 mr-1" />}
              Delete account
            </Button>
          </div>
        </div>
      </Modal>
    </div>
  );
};
