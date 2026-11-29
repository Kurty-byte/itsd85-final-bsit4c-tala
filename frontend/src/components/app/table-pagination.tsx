import React from 'react';
import {
  Pagination,
  PaginationContent,
  PaginationEllipsis,
  PaginationItem,
  PaginationLink,
  PaginationNext,
  PaginationPrevious,
} from '@/components/ui/pagination';
import {
  Select,
  SelectTrigger,
  SelectValue,
  SelectContent,
  SelectGroup,
  SelectItem,
} from '@/components/ui/select';

const PAGE_SIZE_OPTIONS = [5, 10, 20, 50];

export interface TablePaginationProps {
  page: number;
  totalPages: number;
  total: number;
  from: number;
  to: number;
  onPageChange: (page: number) => void;
  // Rows-per-page selector (omit both to hide it)
  pageSize?: number;
  onPageSizeChange?: (size: number) => void;
  pageSizeOptions?: number[];
  // Compact: Previous / "Page x of y" / Next, for mobile lists and drawers.
  compact?: boolean;
}

// Builds page numbers with ellipses, always keeping first, last and the neighbours of the current page.
function pageWindow(page: number, totalPages: number): (number | 'ellipsis')[] {
  const pages: (number | 'ellipsis')[] = [];
  for (let p = 1; p <= totalPages; p++) {
    const nearCurrent = Math.abs(p - page) <= 1;
    const edge = p === 1 || p === totalPages;
    if (nearCurrent || edge) {
      pages.push(p);
    } else if (pages[pages.length - 1] !== 'ellipsis') {
      pages.push('ellipsis');
    }
  }
  return pages;
}

const RowsPerPage: React.FC<{
  pageSize: number;
  options: number[];
  onChange: (size: number) => void;
}> = ({ pageSize, options, onChange }) => (
  <div className="flex items-center gap-2">
    <span className="text-xs font-mono text-ink-muted whitespace-nowrap">Rows per page</span>
    <Select
      value={String(pageSize)}
      onValueChange={(val) => {
        if (val) onChange(Number(val));
      }}
    >
      <SelectTrigger size="sm" className="h-7 w-16 text-xs font-mono bg-surface border-outline text-ink">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectGroup>
          {options.map((n) => (
            <SelectItem key={n} value={String(n)}>
              {n}
            </SelectItem>
          ))}
        </SelectGroup>
      </SelectContent>
    </Select>
  </div>
);

export const TablePagination: React.FC<TablePaginationProps> = ({
  page,
  totalPages,
  total,
  from,
  to,
  onPageChange,
  pageSize,
  onPageSizeChange,
  pageSizeOptions = PAGE_SIZE_OPTIONS,
  compact = false,
}) => {
  if (total <= 0) return null;

  const prevDisabled = page <= 1;
  const nextDisabled = page >= totalPages;
  const showSizeSelect = pageSize !== undefined && onPageSizeChange !== undefined;

  if (compact) {
    if (totalPages <= 1) return null;
    return (
      <div className="flex items-center justify-between gap-2 pt-3">
        <Pagination className="w-full justify-between mx-0">
          <PaginationContent className="w-full justify-between">
            <PaginationItem>
              <PaginationPrevious
                href="#"
                aria-disabled={prevDisabled}
                className={`min-h-12 ${prevDisabled ? 'pointer-events-none opacity-50' : ''}`}
                onClick={(e) => {
                  e.preventDefault();
                  if (!prevDisabled) onPageChange(page - 1);
                }}
              />
            </PaginationItem>
            <PaginationItem>
              <span className="text-xs font-mono text-ink-muted tabular-nums px-2">
                Page {page} of {totalPages}
              </span>
            </PaginationItem>
            <PaginationItem>
              <PaginationNext
                href="#"
                aria-disabled={nextDisabled}
                className={`min-h-12 ${nextDisabled ? 'pointer-events-none opacity-50' : ''}`}
                onClick={(e) => {
                  e.preventDefault();
                  if (!nextDisabled) onPageChange(page + 1);
                }}
              />
            </PaginationItem>
          </PaginationContent>
        </Pagination>
      </div>
    );
  }

  return (
    <div className="flex flex-col sm:flex-row items-center justify-between gap-3 pt-4 border-t border-hairline mt-4">
      <div className="flex flex-wrap items-center gap-4">
        <p className="text-xs font-mono text-ink-muted tabular-nums">
          Showing {from}-{to} of {total}
        </p>
        {showSizeSelect && (
          <RowsPerPage
            pageSize={pageSize}
            options={pageSizeOptions}
            onChange={onPageSizeChange}
          />
        )}
      </div>
      {totalPages > 1 && (
        <Pagination className="w-auto max-w-full mx-0">
          <PaginationContent className="flex-wrap justify-center">
            <PaginationItem>
              <PaginationPrevious
                href="#"
                aria-disabled={prevDisabled}
                className={prevDisabled ? 'pointer-events-none opacity-50' : undefined}
                onClick={(e) => {
                  e.preventDefault();
                  if (!prevDisabled) onPageChange(page - 1);
                }}
              />
            </PaginationItem>
            {pageWindow(page, totalPages).map((p, i) =>
              p === 'ellipsis' ? (
                <PaginationItem key={`e-${i}`}>
                  <PaginationEllipsis />
                </PaginationItem>
              ) : (
                <PaginationItem key={p}>
                  <PaginationLink
                    href="#"
                    isActive={p === page}
                    onClick={(e) => {
                      e.preventDefault();
                      onPageChange(p);
                    }}
                  >
                    {p}
                  </PaginationLink>
                </PaginationItem>
              ),
            )}
            <PaginationItem>
              <PaginationNext
                href="#"
                aria-disabled={nextDisabled}
                className={nextDisabled ? 'pointer-events-none opacity-50' : undefined}
                onClick={(e) => {
                  e.preventDefault();
                  if (!nextDisabled) onPageChange(page + 1);
                }}
              />
            </PaginationItem>
          </PaginationContent>
        </Pagination>
      )}
    </div>
  );
};
