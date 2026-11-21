import type { Table } from '@tanstack/react-table';
import { Columns3 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuCheckboxItem, DropdownMenuContent, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';

/** "Columns" menu: show or hide the columns that allow it. */
export function ViewOptions<T>({ table }: { table: Table<T> }) {
  const columns = table.getAllColumns().filter((c) => c.getCanHide());
  if (!columns.length) return null;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger render={<Button type="button" variant="subtle" size="sm" className="h-8 gap-1.5 text-xs" />}>
        <Columns3 className="size-3.5" />
        Columns
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="min-w-44">
        {columns.map((c) => {
          const header = c.columnDef.header;
          const name = c.columnDef.meta?.label ?? (typeof header === 'string' ? header : c.id);
          return (
            <DropdownMenuCheckboxItem key={c.id} checked={c.getIsVisible()} onCheckedChange={(on) => c.toggleVisibility(on)}>
              {name}
            </DropdownMenuCheckboxItem>
          );
        })}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
