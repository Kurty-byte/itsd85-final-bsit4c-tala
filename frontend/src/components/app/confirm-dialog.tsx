/* eslint-disable react-refresh/only-export-components */
import { useState, type ReactNode } from 'react';
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { Spinner } from '@/components/ui/spinner';

export interface ConfirmDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description: ReactNode;
  confirmLabel?: string;
  cancelLabel?: string;
  destructive?: boolean;
  pending?: boolean;
  /** Blur what is behind, even when opened on top of another dialog (Base UI skips nested backdrops). */
  blurBackdrop?: boolean;
  onConfirm: () => void;
}

// Caller closes the dialog (onOpenChange(false)) when the action settles, so it stays open and
// shows the spinner while the request runs.
export function ConfirmDialog({
  open,
  onOpenChange,
  title,
  description,
  confirmLabel = 'Confirm',
  cancelLabel = 'Cancel',
  destructive,
  pending,
  blurBackdrop,
  onConfirm,
}: ConfirmDialogProps) {
  return (
    <AlertDialog open={open} onOpenChange={(o) => !pending && onOpenChange(o)}>
      <AlertDialogContent backdrop={blurBackdrop ? { forceRender: true, className: 'bg-black/30 supports-backdrop-filter:backdrop-blur-sm' } : undefined}>
        <AlertDialogHeader>
          <AlertDialogTitle>{title}</AlertDialogTitle>
          <AlertDialogDescription>{description}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel disabled={pending}>{cancelLabel}</AlertDialogCancel>
          <Button
            variant={destructive ? 'destructive' : 'default'}
            disabled={pending}
            onClick={onConfirm}
          >
            {pending && <Spinner />}
            {confirmLabel}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

// Asks before closing a form that has unsaved input. `requestClose` replaces the form's onClose
// (X, Esc, backdrop, Cancel); successful submits still call onClose directly.
export function useDiscardGuard(dirty: boolean, onClose: () => void) {
  const [asking, setAsking] = useState(false);
  const requestClose = () => (dirty ? setAsking(true) : onClose());
  const dialog = (
    <ConfirmDialog
      open={asking}
      onOpenChange={setAsking}
      title="Discard changes?"
      description="If you discard, all data inputted will be voided."
      confirmLabel="Discard"
      cancelLabel="Keep editing"
      destructive
      blurBackdrop
      onConfirm={() => { setAsking(false); onClose(); }}
    />
  );
  return { requestClose, dialog };
}
