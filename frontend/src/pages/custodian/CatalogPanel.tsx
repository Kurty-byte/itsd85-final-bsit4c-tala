import React, { useEffect, useRef, useState } from 'react';
import { ApiError, errorMessage } from '@/lib/api';
import type { CatalogFilters, ImportRowError } from '@/lib/queries';
import type { Page } from '@/types/api';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Field, FieldLabel } from '@/components/ui/field';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { InputGroup, InputGroupAddon, InputGroupInput } from '@/components/ui/input-group';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from '@/components/ui/empty';
import { Spinner } from '@/components/ui/spinner';
import { Modal } from '@/components/app/modal';
import { ConfirmDialog } from '@/components/app/confirm-dialog';
import { TablePagination } from '@/components/app/table-pagination';
import { TableSkeleton } from '@/components/app/skeletons';
import { toast } from 'sonner';
import { Pencil, Plus, Search, Trash2, Upload } from 'lucide-react';

type Mutation<V, R = unknown> = { mutate: (v: V, o: { onSuccess?: (r: R) => void; onError?: (e: unknown) => void }) => void; isPending: boolean };
type Row = { id: string; schedule_count: number } & Record<string, string | number>;

export interface CatalogConfig {
  noun: 'subject' | 'section';
  /** Editable text columns; the first one names the row in dialogs. */
  fields: { key: string; label: string; placeholder: string; maxLength: number }[];
  csvHelp: string;
  useList: (f: CatalogFilters) => { data?: Page<Row>; isPending: boolean; isError: boolean; error: unknown };
  useCreate: () => Mutation<Record<string, string>>;
  useUpdate: () => Mutation<{ id: string } & Record<string, string>>;
  useDelete: () => Mutation<string>;
  useImport: () => Mutation<string, { created: unknown[] }>;
}

/** Searchable, paged list with add/edit/delete and CSV import, shared by Subjects and Sections. */
export const CatalogPanel: React.FC<{ config: CatalogConfig }> = ({ config }) => {
  const { noun, fields, csvHelp } = config;
  const [search, setSearch] = useState('');
  const [q, setQ] = useState('');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSizeState] = useState(10);
  const list = config.useList({ q, limit: pageSize, offset: (page - 1) * pageSize });
  const create = config.useCreate();
  const update = config.useUpdate();
  const remove = config.useDelete();
  const importCsv = config.useImport();

  useEffect(() => {
    const t = setTimeout(() => { setQ(search.trim()); setPage(1); }, 300);
    return () => clearTimeout(t);
  }, [search]);

  const [form, setForm] = useState<{ id: string | null; values: Record<string, string> } | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<Row | null>(null);
  const [importOpen, setImportOpen] = useState(false);
  const [importText, setImportText] = useState('');
  const [importFileName, setImportFileName] = useState('');
  const [importErrors, setImportErrors] = useState<ImportRowError[]>([]);
  const fileRef = useRef<HTMLInputElement>(null);

  const items = list.data?.items ?? [];
  const total = list.data?.total ?? 0;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const from = total === 0 ? 0 : (page - 1) * pageSize + 1;
  const to = Math.min(total, page * pageSize);
  const nameOf = (r: Row) => String(r[fields[0].key]);

  const openAdd = () => { setFormError(null); setForm({ id: null, values: Object.fromEntries(fields.map((f) => [f.key, ''])) }); };
  const openEdit = (r: Row) => { setFormError(null); setForm({ id: r.id, values: Object.fromEntries(fields.map((f) => [f.key, String(r[f.key])])) }); };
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
  const handleFile = async (file: File | undefined) => {
    if (!file) return;
    setImportFileName(file.name);
    setImportErrors([]);
    setImportText(await file.text());
  };
  const handleImport = () =>
    importCsv.mutate(importText, {
      onSuccess: (r) => { toast.success(`Imported ${r.created.length} ${noun}${r.created.length === 1 ? '' : 's'}`); closeImport(); setPage(1); },
      onError: (err) => {
        if (err instanceof ApiError && err.code === 'IMPORT_INVALID') setImportErrors((err.details.errors as ImportRowError[]) ?? []);
        else toast.error(errorMessage(err));
      },
    });

  const cols = fields.length + 2;
  return (
    <div className="space-y-3">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
        <InputGroup className="sm:max-w-xs h-8">
          <InputGroupAddon><Search className="size-3.5" /></InputGroupAddon>
          <InputGroupInput aria-label={`Search ${noun}s`} placeholder={`Search ${noun}s`} value={search} onChange={(e) => setSearch(e.target.value)} className="text-xs" />
        </InputGroup>
        <div className="flex gap-2 self-start sm:self-auto">
          <Button variant="subtle" onClick={() => setImportOpen(true)} className="text-xs gap-2">
            <Upload className="w-3.5 h-3.5" />
            Import CSV
          </Button>
          <Button variant="primary" onClick={openAdd} className="text-xs gap-2">
            <Plus className="w-3.5 h-3.5" />
            Add {noun}
          </Button>
        </div>
      </div>

      {list.isPending ? (
        <Card className="border border-hairline shadow-sm overflow-hidden"><TableSkeleton rows={5} cols={cols} /></Card>
      ) : list.isError ? (
        <Alert variant="destructive" className="py-2 px-3"><AlertDescription className="text-xs">{errorMessage(list.error)}</AlertDescription></Alert>
      ) : (
        <Card className="border border-hairline shadow-sm overflow-hidden">
          <Table>
            <TableHeader sticky className="bg-surface-low border-b border-hairline text-ink-muted uppercase text-xs tracking-wider select-none">
              <TableRow>
                {fields.map((f) => <TableHead key={f.key} className="py-3 px-4">{f.label}</TableHead>)}
                <TableHead className="py-3 px-4">Used by</TableHead>
                <TableHead className="py-3 px-4 text-right">Actions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody className="divide-y divide-hairline">
              {items.length === 0 && (
                <TableRow>
                  <TableCell colSpan={cols}>
                    <Empty className="py-10">
                      <EmptyHeader>
                        <EmptyTitle className="font-semibold text-ink text-sm">{q ? `No ${noun}s match "${q}"` : `No ${noun}s yet`}</EmptyTitle>
                        <EmptyDescription className="text-xs text-ink-muted">Add one, or import a CSV.</EmptyDescription>
                      </EmptyHeader>
                      <Button variant="primary" size="sm" className="text-xs gap-2" onClick={openAdd}><Plus className="w-3.5 h-3.5" />Add {noun}</Button>
                    </Empty>
                  </TableCell>
                </TableRow>
              )}
              {items.map((r) => (
                <TableRow key={r.id} className="hover:bg-surface-low/60 transition-colors">
                  {fields.map((f, i) => (
                    <TableCell key={f.key} className={i === 0 ? 'py-3 px-4 font-semibold text-ink' : 'py-3 px-4 text-ink-secondary'}>{r[f.key]}</TableCell>
                  ))}
                  <TableCell className="py-3 px-4 text-ink-secondary">{r.schedule_count} schedule{r.schedule_count === 1 ? '' : 's'}</TableCell>
                  <TableCell className="py-3 px-4">
                    <div className="flex justify-end gap-1">
                      <Button variant="ghost" size="icon-sm" aria-label={`Edit ${nameOf(r)}`} onClick={() => openEdit(r)}><Pencil className="size-3.5" /></Button>
                      <Button variant="ghost" size="icon-sm" aria-label={`Delete ${nameOf(r)}`} onClick={() => setDeleteTarget(r)}><Trash2 className="size-3.5" /></Button>
                    </div>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
          <div className="px-4 pb-3">
            <TablePagination page={page} totalPages={totalPages} total={total} from={from} to={to} onPageChange={setPage} pageSize={pageSize} onPageSizeChange={(n) => { setPageSizeState(n); setPage(1); }} />
          </div>
        </Card>
      )}

      <Modal isOpen={form !== null} onClose={() => setForm(null)} title={`${form?.id ? 'Edit' : 'Add'} ${noun}`}>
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
              <Button type="button" variant="subtle" size="sm" onClick={() => setForm(null)}>Cancel</Button>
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

      <Modal isOpen={importOpen} onClose={closeImport} title={`Import ${noun}s from CSV`} subtitle={`Columns: ${csvHelp}. Nothing is imported unless every row is valid.`} maxWidth="sm:max-w-2xl">
        <div className="space-y-4">
          <div className="flex items-center gap-2">
            <input ref={fileRef} type="file" accept=".csv,text/csv" className="hidden" onChange={(e) => handleFile(e.target.files?.[0])} />
            <Button type="button" variant="subtle" size="sm" className="gap-1.5 text-xs" onClick={() => fileRef.current?.click()}>
              <Upload className="w-3.5 h-3.5" />
              Choose CSV file
            </Button>
            <span className="text-xs text-ink-muted truncate">{importFileName || 'No file chosen'}</span>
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
