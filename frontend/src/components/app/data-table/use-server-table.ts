import { useCallback, useState } from 'react';
import type { ColumnFiltersState, OnChangeFn, PaginationState, RowSelectionState, SortingState, Updater } from '@tanstack/react-table';

const resolve = <T,>(u: Updater<T>, prev: T): T => (typeof u === 'function' ? (u as (p: T) => T)(prev) : u);

export interface ServerTable {
  sorting: SortingState;
  setSorting: OnChangeFn<SortingState>;
  pagination: PaginationState;
  setPagination: OnChangeFn<PaginationState>;
  filters: ColumnFiltersState;
  setFilters: OnChangeFn<ColumnFiltersState>;
  rowSelection: RowSelectionState;
  setRowSelection: OnChangeFn<RowSelectionState>;
  /** Back to page 1 and no selection, e.g. when the page's search box changes. */
  reset: () => void;
  /** Query-string params for the list hooks. Column ids are the backend sort keys. */
  params: { sort?: string; order?: 'asc' | 'desc'; limit: number; offset: number };
  /** Selected values of a facet filter (empty array when unset). */
  facet: (columnId: string) => string[];
}

/**
 * State of a server-paginated table. Any change to sort, filters or paging goes back to page 1 and drops
 * the selection: selected rows exist only in the loaded page, so a selection could never act on rows out of view.
 */
export function useServerTable({ pageSize = 10, sort }: { pageSize?: number; sort?: SortingState } = {}): ServerTable {
  const [sorting, setSortingState] = useState<SortingState>(sort ?? []);
  const [pagination, setPaginationState] = useState<PaginationState>({ pageIndex: 0, pageSize });
  const [filters, setFiltersState] = useState<ColumnFiltersState>([]);
  const [rowSelection, setRowSelection] = useState<RowSelectionState>({});

  // Stable, so a page can list it in an effect's dependencies.
  const reset = useCallback(() => {
    setPaginationState((p) => ({ ...p, pageIndex: 0 }));
    setRowSelection({});
  }, []);

  return {
    sorting,
    setSorting: (u) => {
      setSortingState((p) => resolve(u, p));
      reset();
    },
    pagination,
    setPagination: (u) => {
      setPaginationState((p) => {
        const next = resolve(u, p);
        // A new page size restarts at page 1.
        return next.pageSize !== p.pageSize ? { ...next, pageIndex: 0 } : next;
      });
      setRowSelection({});
    },
    filters,
    setFilters: (u) => {
      setFiltersState((p) => resolve(u, p));
      reset();
    },
    rowSelection,
    setRowSelection,
    reset,
    params: {
      sort: sorting[0]?.id,
      order: sorting[0] ? (sorting[0].desc ? 'desc' : 'asc') : undefined,
      limit: pagination.pageSize,
      offset: pagination.pageIndex * pagination.pageSize,
    },
    facet: (id) => (filters.find((f) => f.id === id)?.value as string[] | undefined) ?? [],
  };
}
