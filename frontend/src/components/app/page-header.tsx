import React from 'react';
import { cn } from '@/lib/utils';

export interface PageHeaderProps {
  title: string;
  description?: string;
  badge?: React.ReactNode;
  actions?: React.ReactNode;
  className?: string;
}

export const PageHeader: React.FC<PageHeaderProps> = ({
  title,
  description,
  badge,
  actions,
  className,
}) => (
  <div
    className={cn(
      'flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-hairline',
      className,
    )}
  >
    <div className="min-w-0">
      <div className="flex flex-wrap items-center gap-2">
        <h1 className="font-display font-bold text-xl text-ink tracking-tight">
          {title}
        </h1>
        {badge}
      </div>
      {description && (
        <p className="text-[13px] text-ink-muted mt-0.5 leading-snug">
          {description}
        </p>
      )}
    </div>
    {actions && (
      <div className="flex flex-wrap items-center gap-2 self-start sm:self-auto shrink-0">
        {actions}
      </div>
    )}
  </div>
);
