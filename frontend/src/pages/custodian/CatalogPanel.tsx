import React, { useEffect, useImperativeHandle, useRef, useState } from 'react';
import { ApiError, errorMessage } from '@/lib/api';
import { downloadCsvTemplate, type CsvTemplateKind } from '@/lib/csv-templates';
import type { CatalogFilters, ImportRowError } from '@/lib/queries';
import type { Page } from '@/types/api';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Field, FieldLabel } from '@/components/ui/field';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { InputGroup, InputGroupAddon, InputGroupInput } from '@/components/ui/input-group';
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from '@/components/ui/empty';
import { Spinner } from '@/components/ui/spinner';
import { Modal } from '@/components/app/modal';
import { CsvPreview } from '@/components/app/csv-preview';
import { ConfirmDialog, useDiscardGuard } from '@/components/app/confirm-dialog';
import { useDirty } from '@/lib/useDirty';
import { DataTable, ImportErrorsTable, RowActions, useBulkFeedback, useServerTable } from '@/components/app/data-table';
import type { ColumnDef } from '@tanstack/react-table';
import { toast } from 'sonner';
import { Download, Pencil, Plus, Search, Trash2, Upload } from 'lucide-react';

type Mutation<V, R = unknown> = { mutate: (v: V, o: { onSuccess?: (r: R) => void; onError?: (e: unknown) => void }) => void; isPending: boolean };
type Row = { id: string; schedule_count: number } & Record<string, string | number>;

export interface CatalogConfig {
  noun: 'subject' | 'section';
  /** Editable text columns; the first one names the row in dialogs. */
  fields: { key: string; label: string; placeholder: string; maxLength: number }[];
  csvHelp: string;
  templateKind?: CsvTemplateKind;
  extraColumns?: ColumnDef<Row>[];
  extraRowActions?: (row: Row) => { label: string; icon: React.ReactNode; onSelect: () => void }[];
  useList: (f: CatalogFilters) => { data?: Page<Row>; isPending: boolean; isError: boolean; error: unknown };
  useCreate: () => Mutation<Record<string, string>>;
  useUpdate: () => Mutation<{ id: string } & Record<string, string>>;
  useDelete: () => Mutation<string>;
  useBulkDelete: () => { mutateAsync: (ids: string[]) => Promise<{ count: number }>; isPending: boolean };
  useImport: () => Mutation<string, { created: unknown[] }>;
}

export interface CatalogPanelHandle {
  /** The page header's Add and Import CSV buttons call these. */
  openAdd: () => void;
  openImport: () => void;
}

/** Searchable, paged list with add/edit/delete and CSV import, shared by Subjects and Sections. */
export const CatalogPanel: React.FC<{ config: CatalogConfig; ref?: React.Ref<CatalogPanelHandle> }> = ({ config, ref }) => {
  const { noun, fields, csvHelp } = config;
  const [search, setSearch] = useState('');
  const [q, setQ] = useState('');
  const st = useServerTable({ pageSize: 10 });
  const list = config.useList({ q, ...st.params });
  const bulkDelete = config.useBulkDelete();
  const create = config.useCreate();
  const update = config.useUpdate();
  const remove = config.useDelete();
  const importCsv = config.useImport();

  const resetTable = st.reset;
  useEffect(() => {
    const t = setTimeout(() => { setQ(search.trim()); resetTable(); }, 300);
    return () => clearTimeout(t);
  }, [search, resetTable]);

  const [form, setForm] = useState<{ id: string | null; values: Record<string, string> } | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<Row | null>(null);
  const [bulkTarget, setBulkTarget] = useState<{ rows: Row[]; clear: () => void } | null>(null);
  const [importOpen, setImportOpen] = useState(false);
  const [importText, setImportText] = useState('');
  const [importFileName, setImportFileName] = useState('');
  const [importErrors, setImportErrors] = useState<ImportRowError[]>([]);
  const fileRef = useRef<HTMLInputElement>(null);

  const items = list.data?.items ?? [];
  const total = list.data?.total ?? 0;
  const nameOf = (r: Row) => String(r[fields[0].key]);
  const feedback = useBulkFeedback((id) => { const r = items.find((x) => x.id === id); return r ? nameOf(r) : id; });

  const openAdd = () => { setFormError(null); setForm({ id: null, values: Object.fromEntries(fields.map((f) => [f.key, ''])) }); };
  const openEdit = (r: Row) => { setFormError(null); setForm({ id: r.id, values: Object.fromEntries(fields.map((f) => [f.key, String(r[f.key])])) }); };
  useImperativeHandle(ref, () => ({ openAdd, openImport: () => setImportOpen(true) }));
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!form) return;
    const wasEdit = Boolean(form.id);
    const opts = {
      onSuccess: () => { toast.success(wasEdit ? `${noun} updated` : `${noun} added`); setForm(null); },
      onError: (err: unknown) => setFormError(errorMessage(err)),
    };
    const values = Object.fromEntries(Object.entries(form.values).map(([k, v]) => [k, v.trim()]));
    if (form.id) update.mutate({ id: form.id, ...values }, opts);
    else create.mutate(values, opts);
  };
  const confirmDelete = () => {
    if (!deleteTarget) return;
    remove.mutate(deleteTarget.id, {
      onSuccess: () => { toast.success(`${noun} deleted`); setDeleteTarget(null); },
      onError: (err) => { toast.error(errorMessage(err)); setDeleteTarget(null); },
    });
  };

  const closeImport = () => { setImportOpen(false); setImportText(''); setImportFileName(''); setImportErrors([]); };
  const formGuard = useDiscardGuard(useDirty(form !== null, form?.values), () => setForm(null));
  const importGuard = useDiscardGuard(importText !== '', closeImport);
  const handleFile = async (file: File | undefined) => {
    if (!file) return;
    setImportFileName(file.name);
    setImportErrors([]);
    setImportText(await file.text());
  };
  const handleImport = () =>
    importCsv.mutate(importText, {
      onSuccess: (r) => { toast.success(`Imported ${r.created.length} ${noun}${r.created.length === 1 ? '' : 's'}`); closeImport(); st.reset(); },
      onError: (err) => {
        if (err instanceof ApiError && err.code === 'IMPORT_INVALID') setImportErrors((err.details.errors as ImportRowError[]) ?? []);
        else toast.error(errorMessage(err));
      },
    });

  const columns: ColumnDef<Row>[] = [
    ...fields.map((f, i): ColumnDef<Row> => ({ id: f.key, accessorFn: (r) => r[f.key], header: f.label, meta: { className: i === 0 ? 'font-semibold text-ink' : 'text-ink-secondary' } })),
    ...(config.extraColumns ?? []),
    {
      id: 'schedule_count',
      header: 'Used by',
      accessorFn: (r) => r.schedule_count,
      cell: ({ row }) => `${row.original.schedule_count} schedule${row.original.schedule_count === 1 ? '' : 's'}`,
      meta: { className: 'text-ink-secondary' },
    },
    {
      id: 'actions',
      header: 'Actions',
      enableSorting: false,
      enableHiding: false,
      meta: { align: 'right' },
      cell: ({ row }) => (
        <RowActions
          label={nameOf(row.original)}
          items={[
            ...(config.extraRowActions?.(row.original) ?? []),
            { label: 'Edit', icon: <Pencil />, onSelect: () => openEdit(row.original) },
            { label: 'Delete', icon: <Trash2 />, destructive: true, separator: true, onSelect: () => setDeleteTarget(row.original) },
          ]}
        />
      ),
    },
  ];

  return (
    <div className="space-y-3">
      <DataTable
        tableId={`catalog-${noun}`}
        columns={columns}
        data={items}
        getRowId={(r) => r.id}
        server={st}
        total={total}
        isLoading={list.isPending}
        error={list.isError ? errorMessage(list.error) : null}
        rowLabel={nameOf}
        search={
          <InputGroup className="h-8 sm:w-64">
            <InputGroupAddon><Search className="size-3.5" /></InputGroupAddon>
            <InputGroupInput aria-label={`Search ${noun}s`} placeholder={`Search ${noun}s`} value={search} onChange={(e) => setSearch(e.target.value)} className="text-xs" />
          </InputGroup>
        }
        bulkActions={(rows, clear) => (
          <Button type="button" variant="danger" size="xs" className="gap-1" onClick={() => setBulkTarget({ rows, clear })}>
            <Trash2 className="size-3" />
            Delete
          </Button>
        )}
        empty={
          <Empty className="py-10">
            <EmptyHeader>
              <EmptyTitle className="font-semibold text-ink text-sm">{q ? `No ${noun}s match "${q}"` : `No ${noun}s yet`}</EmptyTitle>
              <EmptyDescription className="text-xs text-ink-muted">Add one, or import a CSV.</EmptyDescription>
            </EmptyHeader>
            <Button variant="primary" size="sm" className="text-xs gap-2" onClick={openAdd}><Plus className="w-3.5 h-3.5" />Add {noun}</Button>
          </Empty>
        }
      />

      <ConfirmDialog
        open={bulkTarget !== null}
        onOpenChange={(o) => !o && setBulkTarget(null)}
        title={`Delete ${bulkTarget?.rows.length ?? 0} ${noun}${bulkTarget?.rows.length === 1 ? '' : 's'}?`}
        description={`All of them are deleted together, or none if any is still used by a schedule. It cannot be undone.`}
        confirmLabel="Delete selected"
        destructive
        pending={bulkDelete.isPending}
        onConfirm={async () => {
          if (!bulkTarget) return;
          const done = await feedback.run(bulkDelete.mutateAsync(bulkTarget.rows.map((r) => r.id)), (n) => `Deleted ${n} ${noun}${n === 1 ? '' : 's'}`);
          if (done) bulkTarget.clear();
          setBulkTarget(null);
        }}
      />
      {feedback.dialog}

      <Modal isOpen={form !== null} onClose={formGuard.requestClose} title={`${form?.id ? 'Edit' : 'Add'} ${noun}`}>
        {formGuard.dialog}
        {form && (
          <form onSubmit={submit} className="space-y-3.5">
            {fields.map((f, i) => (
              <Field key={f.key} className="gap-1">
                <FieldLabel htmlFor={`catalog-${f.key}`} className="text-xs font-medium text-ink-secondary">{f.label}</FieldLabel>
                <Input
                  id={`catalog-${f.key}`}
                  autoFocus={i === 0}
                  required
                  maxLength={f.maxLength}
                  value={form.values[f.key]}
                  onChange={(e) => setForm({ ...form, values: { ...form.values, [f.key]: e.target.value } })}
                  placeholder={f.placeholder}
                  className="w-full h-8 px-2.5 text-xs bg-surface border-outline rounded-lg text-ink"
                />
              </Field>
            ))}
            {formError && <Alert variant="destructive" className="py-2 px-3"><AlertDescription className="text-xs">{formError}</AlertDescription></Alert>}
            <div className="flex justify-end gap-2 pt-1">
              <Button type="button" variant="subtle" size="sm" onClick={formGuard.requestClose}>Cancel</Button>
              <Button type="submit" variant="primary" size="sm" disabled={create.isPending || update.isPending || fields.some((f) => !form.values[f.key].trim())}>
                {form.id ? 'Save changes' : `Add ${noun}`}
              </Button>
            </div>
          </form>
        )}
      </Modal>

      <ConfirmDialog
        open={deleteTarget !== null}
        onOpenChange={(o) => !o && setDeleteTarget(null)}
        title={`Delete ${deleteTarget ? nameOf(deleteTarget) : noun}?`}
        description={
          deleteTarget && deleteTarget.schedule_count > 0
            ? `This ${noun} is used by ${deleteTarget.schedule_count} schedule(s) and cannot be deleted until they use a different one.`
            : 'It cannot be undone.'
        }
        confirmLabel={`Delete ${noun}`}
        destructive
        pending={remove.isPending}
        onConfirm={confirmDelete}
      />

      <Modal isOpen={importOpen} onClose={importGuard.requestClose} title={`Import ${noun}s from CSV`} subtitle={`Columns: ${csvHelp}. Nothing is imported unless every row is valid.`} maxWidth="sm:max-w-2xl">
        {importGuard.dialog}
        <div className="space-y-4">
          <div className="flex items-center gap-2">
            <input ref={fileRef} type="file" accept=".csv,text/csv" className="hidden" onChange={(e) => handleFile(e.target.files?.[0])} />
            <Button type="button" variant="subtle" size="sm" className="gap-1.5 text-xs" onClick={() => fileRef.current?.click()}>
              <Upload className="w-3.5 h-3.5" />
              Choose CSV file
            </Button>
            <span className="text-xs text-ink-muted truncate">{importFileName || 'No file chosen'}</span>
            {config.templateKind && (
              <Button type="button" variant="ghost" size="sm" className="ml-auto gap-1.5 text-xs" onClick={() => downloadCsvTemplate(config.templateKind!)}>
                <Download className="w-3.5 h-3.5" />
                Template
              </Button>
            )}
          </div>
          {importText && (
            <CsvPreview csv={importText} requiredColumns={noun === 'subject' ? ['code', 'title'] : ['name']} />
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
            <Button type="button" variant="primary" size="sm" onClick={handleImport} disabled={!importText || importCsv.isPending}>
              {importCsv.isPending && <Spinner />}
              Import {noun}s
            </Button>
          </div>
        </div>
      </Modal>
    </div>
  );
};
