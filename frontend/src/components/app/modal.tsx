import React from 'react';
import { cn } from '../../lib/utils';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from '../ui/dialog';

export interface ModalProps {
  isOpen: boolean;
  onClose: () => void;
  title: React.ReactNode;
  subtitle?: React.ReactNode;
  children: React.ReactNode;
  maxWidth?: string;
}

export const Modal: React.FC<ModalProps> = ({
  isOpen,
  onClose,
  title,
  subtitle,
  children,
  maxWidth = 'sm:max-w-lg',
}) => {
  return (
    <Dialog open={isOpen} onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent className={cn('p-0 gap-0 border border-hairline rounded-xl overflow-hidden max-h-[90vh] flex flex-col', maxWidth)}>
        <DialogHeader className="px-5 py-3.5 border-b border-hairline bg-surface-low/70 flex flex-row items-center justify-between shrink-0">
          <div>
            <DialogTitle className="font-display font-semibold text-base text-ink">{title}</DialogTitle>
            {subtitle && <DialogDescription className="text-xs text-ink-muted mt-0.5">{subtitle}</DialogDescription>}
          </div>
        </DialogHeader>
        <div className="p-5 overflow-y-auto flex-1">{children}</div>
      </DialogContent>
    </Dialog>
  );
};
