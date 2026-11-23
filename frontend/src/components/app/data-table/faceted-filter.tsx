import type { Column } from '@tanstack/react-table';
import { ListFilter } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuCheckboxItem, DropdownMenuContent, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';

export interface FacetOption {
  value: string;
  label: string;
}

/** Multi-select filter on one column. The value is a string[] in the column filter state; empty means no filter. */
export function FacetedFilter<T>({ column, title, options, single }: { column: Column<T, unknown>; title: string; options: FacetOption[]; single?: boolean }) {
  const selected = new Set((column.getFilterValue() as string[] | undefined) ?? []);
  const toggle = (value: string, on: boolean) => {
    if (single) {
      column.setFilterValue(on ? [value] : undefined); // one choice at a time; unticking clears it
      return;
    }
    const next = new Set(selected);
    if (on) next.add(value);
    else next.delete(value);
    column.setFilterValue(next.size ? [...next] : undefined);
  };
  return (
    <DropdownMenu>
      <DropdownMenuTrigger render={<Button type="button" variant="subtle" size="sm" className="h-8 gap-1.5 border border-dashed border-outline text-xs" />}>
        <ListFilter className="size-3.5" />
        {title}
        {selected.size > 0 && <Badge variant="secondary" className="px-1.5 font-mono tabular-nums">{selected.size}</Badge>}
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="min-w-44">
        {options.map((o) => (
          <DropdownMenuCheckboxItem key={o.value} checked={selected.has(o.value)} onCheckedChange={(on) => toggle(o.value, on)}>
            {o.label}
          </DropdownMenuCheckboxItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
