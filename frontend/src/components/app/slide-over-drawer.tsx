import React from 'react';
import { cn } from '../../lib/utils';
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetDescription } from '../ui/sheet';

export interface SlideOverDrawerProps {
  isOpen: boolean;
  onClose: () => void;
  title: React.ReactNode;
  subtitle?: React.ReactNode;
  children: React.ReactNode;
  width?: string;
}

export const SlideOverDrawer: React.FC<SlideOverDrawerProps> = ({
  isOpen,
  onClose,
  title,
  subtitle,
  children,
  width = 'sm:max-w-md',
}) => {
  return (
    <Sheet open={isOpen} onOpenChange={(open) => { if (!open) onClose(); }}>
      <SheetContent side="right" className={cn('p-0 gap-0 border-l border-hairline flex flex-col', width)}>
        <SheetHeader className="px-5 py-4 border-b border-hairline bg-surface-low/60 flex flex-row items-center justify-between">
          <div>
            <SheetTitle className="font-display font-semibold text-base text-ink">{title}</SheetTitle>
            {subtitle && <SheetDescription className="text-xs text-ink-muted mt-0.5">{subtitle}</SheetDescription>}
          </div>
        </SheetHeader>
        <div className="flex-1 overflow-y-auto p-5">{children}</div>
      </SheetContent>
    </Sheet>
  );
};
