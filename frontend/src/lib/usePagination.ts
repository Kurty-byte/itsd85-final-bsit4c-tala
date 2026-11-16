import { useState } from 'react';

// Client-side pagination over an already-filtered list.
// The effective page is clamped during render, so deletes, reviews and cross-tab updates
// that shrink the list never leave the view on an empty page.
export function usePagination<T>(items: T[], defaultPageSize: number) {
  const [pageSize, setPageSizeState] = useState(defaultPageSize);
  const [requestedPage, setPage] = useState(1);
  const total = items.length;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const page = Math.min(requestedPage, totalPages);
  const start = (page - 1) * pageSize;
  const pageItems = items.slice(start, start + pageSize);
  const from = total === 0 ? 0 : start + 1;
  const to = Math.min(start + pageSize, total);

  // Changing rows per page restarts at page 1
  const setPageSize = (size: number) => {
    setPageSizeState(size);
    setPage(1);
  };

  return { page, setPage, pageItems, totalPages, total, from, to, pageSize, setPageSize };
}
