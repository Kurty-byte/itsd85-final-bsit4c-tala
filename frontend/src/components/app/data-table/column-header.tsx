import type { Column } from '@tanstack/react-table';
import { ArrowDown, ArrowUp, ChevronsUpDown } from 'lucide-react';
import { cn } from '@/lib/utils';

/** Header cell: a sort toggle (none, ascending, descending) when the column sorts, plain text otherwise. */
export function DataTableColumnHeader<T>({ column, title, className }: { column: Column<T, unknown>; title: string; className?: string }) {
  if (!column.getCanSort()) return <span className={className}>{title}</span>;
  const dir = column.getIsSorted();
  const Icon = dir === 'asc' ? ArrowUp : dir === 'desc' ? ArrowDown : ChevronsUpDown;
  return (
    <button
      type="button"
      onClick={column.getToggleSortingHandler()}
      className={cn('-mx-1.5 inline-flex cursor-pointer items-center gap-1 rounded px-1.5 py-0.5 uppercase tracking-wider transition-colors hover:bg-surface-high hover:text-ink focus-visible:outline-2 focus-visible:outline-action', dir && 'text-ink', className)}
      aria-label={`Sort by ${title}${dir ? `, currently ${dir === 'asc' ? 'ascending' : 'descending'}` : ''}`}
    >
      {title}
      <Icon className={cn('size-3', !dir && 'opacity-50')} aria-hidden />
    </button>
  );
}
