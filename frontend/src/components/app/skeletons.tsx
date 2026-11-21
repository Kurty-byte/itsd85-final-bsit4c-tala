import { Skeleton } from '@/components/ui/skeleton';
import { Card } from '@/components/ui/card';

const range = (n: number) => Array.from({ length: n }, (_, i) => i);

export function CardListSkeleton({ rows = 3 }: { rows?: number }) {
  return (
    <div className="space-y-3" role="status" aria-label="Loading" aria-busy="true">
      {range(rows).map((r) => (
        <Card key={r} className="space-y-3 p-4">
          <Skeleton className="h-4 w-1/3" />
          <Skeleton className="h-3 w-2/3" />
          <Skeleton className="h-3 w-1/2" />
        </Card>
      ))}
    </div>
  );
}

export function GridSkeleton({ cells = 12 }: { cells?: number }) {
  return (
    <div
      className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4"
      role="status"
      aria-label="Loading"
      aria-busy="true"
    >
      {range(cells).map((c) => (
        <Skeleton key={c} className="h-24 rounded-lg" />
      ))}
    </div>
  );
}

export function PageSkeleton() {
  return (
    <div className="space-y-4" role="status" aria-label="Loading" aria-busy="true">
      <Skeleton className="h-6 w-48" />
      <Skeleton className="h-4 w-80 max-w-full" />
      <Skeleton className="h-64 w-full rounded-lg" />
    </div>
  );
}
