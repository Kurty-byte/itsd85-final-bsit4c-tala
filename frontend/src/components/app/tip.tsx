import type { ReactElement, ReactNode } from 'react';
import { cn } from '@/lib/utils';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';

interface TipProps {
  /** Tooltip text. Falsy renders the child alone (handy for "only when disabled" reasons). */
  label?: ReactNode;
  side?: 'top' | 'bottom' | 'left' | 'right';
  /** Wrap the child in a focusable span: needed for disabled buttons, which get no hover events. */
  wrap?: boolean;
  /** Extra classes for the wrap span (e.g. "w-full" around a full-width select). */
  className?: string;
  children: ReactElement;
}

// One-line shadcn tooltip: <Tip label="Delete"><Button size="icon-sm">…</Button></Tip>
export function Tip({ label, side = 'top', wrap, className, children }: TipProps) {
  if (!label) return children;
  return (
    <Tooltip>
      {wrap ? (
        <TooltipTrigger render={<span tabIndex={0} className={cn('inline-flex', className)} />}>{children}</TooltipTrigger>
      ) : (
        <TooltipTrigger render={children} />
      )}
      <TooltipContent side={side}>{label}</TooltipContent>
    </Tooltip>
  );
}
