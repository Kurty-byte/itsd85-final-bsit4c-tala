import { useState, type ReactNode } from 'react';
import {
  flexRender,
  getCoreRowModel,
  getFilteredRowModel,
  getPaginationRowModel,
  getSortedRowModel,
  useReactTable,
  type ColumnDef,
  type ColumnFiltersState,
  type PaginationState,
  type RowSelectionState,
  type SortingState,
  type VisibilityState,
} from '@tanstack/react-table';
import './meta';
import { X } from 'lucide-react';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Checkbox } from '@/components/ui/checkbox';
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from '@/components/ui/empty';
import { Skeleton } from '@/components/ui/skeleton';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { TablePagination } from '@/components/app/table-pagination';
import { cn } from '@/lib/utils';
import { DataTableColumnHeader } from './column-header';
import { FacetedFilter, type FacetOption } from './faceted-filter';
import type { ServerTable } from './use-server-table';
import { ViewOptions } from './view-options';

export interface Facet {
  /** Column id the filter applies to. For a server table it is also the key you read with `server.facet(id)`. */
  columnId: string;
  title: string;
  options: FacetOption[];
  /** Only one option can be selected at a time. */
  single?: boolean;
}

export interface DataTableProps<T> {
  /** Column ids must be the backend sort keys on a server table. A string `header` becomes a sortable header. */
  columns: ColumnDef<T>[];
  data: T[];
  getRowId: (row: T) => string;
  /** Key for the remembered column visibility (localStorage `tala_cols_<tableId>`). */
  tableId: string;
  /** Server-side paging, sorting and filtering; pass the matching `total`. Omit for a client-side table. */
  server?: ServerTable;
  total?: number;
  /** First load: skeleton rows. */
  isLoading?: boolean;
  /** Refetching with the previous rows still shown. */
  isFetching?: boolean;
  error?: string | null;
  /** Initial sort of a client-side table. */
  defaultSorting?: SortingState;
  facets?: Facet[];
  /** Left of the toolbar: usually the search box. */
  search?: ReactNode;
  /** Right of the toolbar, before the Columns menu: Import / Add buttons. */
  toolbarExtra?: ReactNode;
  /** Adds the checkbox column. The result replaces the toolbar while rows are selected. */
  bulkActions?: (selected: T[], clear: () => void) => ReactNode;
  /** Screen-reader name of a row, for the row checkbox. */
  rowLabel?: (row: T) => string;
  empty?: ReactNode;
  rowClassName?: (row: T) => string | undefined;
  onRowClick?: (row: T) => void;
  /** Client-side page size. */
  pageSize?: number;
  /** No Card around the table, for a table inside another card. */
  bare?: boolean;
}

const visibilityKey = (id: string) => `tala_cols_${id}`;
const readVisibility = (id: string): VisibilityState => {
  try {
    return JSON.parse(localStorage.getItem(visibilityKey(id)) ?? '{}') as VisibilityState;
  } catch {
    return {};
  }
};

export function DataTable<T>({
  columns,
  data,
  getRowId,
  tableId,
  server,
  total,
  isLoading,
  isFetching,
  error,
  defaultSorting,
  facets,
  search,
  toolbarExtra,
  bulkActions,
  rowLabel,
  empty,
  rowClassName,
  onRowClick,
  pageSize = 10,
  bare,
}: DataTableProps<T>) {
  const [sorting, setSorting] = useState<SortingState>(defaultSorting ?? []);
  const [pagination, setPagination] = useState<PaginationState>({ pageIndex: 0, pageSize });
  const [filters, setFilters] = useState<ColumnFiltersState>([]);
  const [selection, setSelection] = useState<RowSelectionState>({});
  const [visibility, setVisibility] = useState<VisibilityState>(() => readVisibility(tableId));

  // TanStack sorts only columns that have an accessor. Server tables sort in the API and display via `cell`,
  // so a column without one gets a no-op accessor unless it opted out of sorting.
  const withAccessors = columns.map((c): ColumnDef<T> => ('accessorKey' in c || 'accessorFn' in c || c.enableSorting === false ? c : { ...c, accessorFn: () => null }));

  const selectColumn: ColumnDef<T> = {
    id: 'select',
    enableSorting: false,
    enableHiding: false,
    meta: { className: 'w-10' },
    header: ({ table }) => (
      <Checkbox
        checked={table.getIsAllPageRowsSelected()}
        indeterminate={table.getIsSomePageRowsSelected()}
        onCheckedChange={(on) => table.toggleAllPageRowsSelected(on)}
        aria-label="Select all rows on this page"
      />
    ),
    cell: ({ row }) => <Checkbox checked={row.getIsSelected()} onCheckedChange={(on) => row.toggleSelected(on)} aria-label={`Select ${rowLabel?.(row.original) ?? 'row'}`} />,
  };

  // eslint-disable-next-line react-hooks/incompatible-library -- the table object is only read in this component
  const table = useReactTable({
    data,
    columns: bulkActions ? [selectColumn, ...withAccessors] : withAccessors,
    getRowId,
    state: {
      sorting: server?.sorting ?? sorting,
      pagination: server?.pagination ?? pagination,
      columnFilters: server?.filters ?? filters,
      rowSelection: server?.rowSelection ?? selection,
      columnVisibility: visibility,
    },
    onSortingChange: server?.setSorting ?? setSorting,
    onPaginationChange: server?.setPagination ?? setPagination,
    onColumnFiltersChange: server?.setFilters ?? setFilters,
    onRowSelectionChange: server?.setRowSelection ?? setSelection,
    onColumnVisibilityChange: (u) =>
      setVisibility((prev) => {
        const next = typeof u === 'function' ? u(prev) : u;
        try {
          localStorage.setItem(visibilityKey(tableId), JSON.stringify(next));
        } catch {
          /* storage blocked: visibility lasts for this visit */
        }
        return next;
      }),
    manualPagination: Boolean(server),
    manualSorting: Boolean(server),
    manualFiltering: Boolean(server),
    rowCount: server ? total ?? 0 : undefined,
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: server ? undefined : getSortedRowModel(),
    getFilteredRowModel: server ? undefined : getFilteredRowModel(),
    getPaginationRowModel: server ? undefined : getPaginationRowModel(),
    enableRowSelection: Boolean(bulkActions),
    enableMultiSort: false,
    sortDescFirst: false, // numbers would otherwise start descending
  });

  const rows = table.getRowModel().rows;
  const visibleColumns = table.getVisibleLeafColumns().length;
  const totalRows = server ? total ?? 0 : table.getFilteredRowModel().rows.length;
  const { pageIndex, pageSize: size } = table.getState().pagination;
  const selected = table.getSelectedRowModel().rows.map((r) => r.original);
  const filtered = table.getState().columnFilters.length > 0;

  const toolbar = selected.length > 0 && bulkActions ? (
    <div className="flex flex-wrap items-center gap-2 rounded-lg border border-action/30 bg-action/5 px-3 py-1.5" role="region" aria-label="Bulk actions">
      <span className="text-xs font-medium text-ink tabular-nums">{selected.length} selected</span>
      <div className="flex flex-wrap items-center gap-1.5">{bulkActions(selected, () => table.resetRowSelection())}</div>
      <Button type="button" variant="ghost" size="xs" className="ml-auto gap-1" onClick={() => table.resetRowSelection()}>
        <X className="size-3" />
        Clear
      </Button>
    </div>
  ) : (
    <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
      <div className="flex flex-wrap items-center gap-2">
        {search}
        {facets?.map((f) => {
          const column = table.getColumn(f.columnId);
          return column ? <FacetedFilter key={f.columnId} column={column} title={f.title} options={f.options} single={f.single} /> : null;
        })}
        {filtered && (
          <Button type="button" variant="ghost" size="xs" className="gap-1" onClick={() => table.resetColumnFilters()}>
            <X className="size-3" />
            Reset filters
          </Button>
        )}
      </div>
      <div className="flex flex-wrap items-center gap-2 self-start sm:self-auto">
        {toolbarExtra}
        <ViewOptions table={table} />
      </div>
    </div>
  );

  return (
    <div className="space-y-3">
      {toolbar}
      {error ? (
        <Alert variant="destructive" className="px-3 py-2">
          <AlertDescription className="text-xs">{error}</AlertDescription>
        </Alert>
      ) : (
        <Card className={cn('overflow-hidden', bare ? 'border-0 shadow-none ring-0 rounded-none bg-transparent' : 'border border-hairline shadow-sm')}>
          <Table aria-busy={isLoading || isFetching || undefined} className={cn(isFetching && !isLoading && 'opacity-70 transition-opacity')}>
            <TableHeader sticky className="select-none border-b border-hairline bg-surface-low text-xs uppercase tracking-wider text-ink-muted">
              {table.getHeaderGroups().map((group) => (
                <TableRow key={group.id}>
                  {group.headers.map((header) => {
                    const def = header.column.columnDef;
                    const sorted = header.column.getIsSorted();
                    return (
                      <TableHead
                        key={header.id}
                        aria-sort={header.column.getCanSort() ? (sorted === 'asc' ? 'ascending' : sorted === 'desc' ? 'descending' : 'none') : undefined}
                        className={cn('px-4 py-3', def.meta?.align === 'right' && 'text-right', def.meta?.className)}
                      >
                        {header.isPlaceholder
                          ? null
                          : typeof def.header === 'string'
                            ? <DataTableColumnHeader column={header.column} title={def.header} />
                            : flexRender(def.header, header.getContext())}
                      </TableHead>
                    );
                  })}
                </TableRow>
              ))}
            </TableHeader>
            <TableBody className="divide-y divide-hairline">
              {isLoading ? (
                Array.from({ length: Math.min(size, 6) }, (_, r) => (
                  <TableRow key={r}>
                    {Array.from({ length: visibleColumns }, (_, c) => (
                      <TableCell key={c} className="px-4 py-3"><Skeleton className="h-4 w-full max-w-32" /></TableCell>
                    ))}
                  </TableRow>
                ))
              ) : rows.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={visibleColumns}>
                    {filtered ? (
                      <Empty className="py-10">
                        <EmptyHeader>
                          <EmptyTitle className="text-sm font-semibold text-ink">No results</EmptyTitle>
                          <EmptyDescription className="text-xs text-ink-muted">No rows match the selected filters.</EmptyDescription>
                        </EmptyHeader>
                      </Empty>
                    ) : (
                      empty ?? (
                        <Empty className="py-10">
                          <EmptyHeader>
                            <EmptyTitle className="text-sm font-semibold text-ink">Nothing here yet</EmptyTitle>
                          </EmptyHeader>
                        </Empty>
                      )
                    )}
                  </TableCell>
                </TableRow>
              ) : (
                rows.map((row) => (
                  <TableRow
                    key={row.id}
                    data-state={row.getIsSelected() ? 'selected' : undefined}
                    onClick={onRowClick ? () => onRowClick(row.original) : undefined}
                    className={cn(
                      'transition-colors hover:bg-surface-low/60 data-[state=selected]:bg-action/5',
                      onRowClick && 'cursor-pointer',
                      rowClassName?.(row.original),
                    )}
                  >
                    {row.getVisibleCells().map((cell) => (
                      <TableCell key={cell.id} className={cn('px-4 py-3', cell.column.columnDef.meta?.align === 'right' && 'text-right', cell.column.columnDef.meta?.className)}>
                        {flexRender(cell.column.columnDef.cell, cell.getContext())}
                      </TableCell>
                    ))}
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
          {!isLoading && (
            <div className="px-4 pb-3">
              <TablePagination
                page={pageIndex + 1}
                totalPages={Math.max(1, Math.ceil(totalRows / size))}
                total={totalRows}
                from={totalRows === 0 ? 0 : pageIndex * size + 1}
                to={Math.min(totalRows, (pageIndex + 1) * size)}
                onPageChange={(p) => table.setPageIndex(p - 1)}
                pageSize={size}
                onPageSizeChange={(n) => table.setPageSize(n)}
              />
            </div>
          )}
        </Card>
      )}
    </div>
  );
}
