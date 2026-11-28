import type { ReactNode } from 'react';
import { MoreHorizontal } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Tip } from '@/components/app/tip';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';

export interface RowActionItem {
  label: string;
  icon?: ReactNode;
  onSelect: () => void;
  destructive?: boolean;
  /** Skip the item (e.g. a card action on an instructor row). */
  hidden?: boolean;
  /** Draw a divider above this item. */
  separator?: boolean;
}

/** The "..." menu at the end of a row. `label` names the row for screen readers. */
export function RowActions({ label, items }: { label: string; items: RowActionItem[] }) {
  const shown = items.filter((i) => !i.hidden);
  if (!shown.length) return null;
  return (
    <div className="flex justify-end">
      <DropdownMenu>
        <Tip label="More actions">
          <DropdownMenuTrigger render={<Button type="button" variant="ghost" size="icon-sm" aria-label={`Actions for ${label}`} />}>
            <MoreHorizontal className="size-4" />
          </DropdownMenuTrigger>
        </Tip>
        <DropdownMenuContent align="end" className="min-w-44">
          {shown.map((item, i) => (
            <div key={item.label}>
              {item.separator && i > 0 && <DropdownMenuSeparator />}
              <DropdownMenuItem variant={item.destructive ? 'destructive' : 'default'} onClick={item.onSelect}>
                {item.icon}
                {item.label}
              </DropdownMenuItem>
            </div>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}
