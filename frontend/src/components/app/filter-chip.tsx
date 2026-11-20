import React from 'react';
import { cn } from '../../lib/utils';

export interface FilterChipProps {
  active: boolean;
  onClick: () => void;
  count?: number;
  children: React.ReactNode;
  className?: string;
}

export const FilterChip: React.FC<FilterChipProps> = ({
  active,
  onClick,
  count,
  children,
  className,
}) => {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={cn(
        'inline-flex items-center text-xs font-medium h-7 px-2.5 rounded transition-colors duration-150 border cursor-pointer select-none',
        active
          ? 'bg-navy text-white border-navy'
          : 'bg-surface text-ink-secondary border-outline hover:bg-surface-low hover:text-ink',
        className,
      )}
    >
      {children}
      {typeof count === 'number' && (
        <span
          className={cn(
            'ml-1.5 px-1 py-0.2 rounded-full text-[10px] font-mono tabular-nums',
            active ? 'bg-white/20 text-white' : 'bg-surface-mid text-ink-muted',
          )}
        >
          {count}
        </span>
      )}
    </button>
  );
};
