import { useState, type ReactNode } from 'react';
import { toast } from 'sonner';
import { ApiError, errorMessage } from '@/lib/api';
import type { BulkError } from '@/lib/queries';
import { Button } from '@/components/ui/button';
import { Modal } from '@/components/app/modal';

/**
 * Runs a bulk request and reports it: a toast on success; on `BULK_FAILED` (nothing was changed) a dialog
 * listing every row that blocked the batch. `nameOf` turns a row id into text from the loaded page.
 */
export function useBulkFeedback(nameOf: (id: string) => string) {
  const [errors, setErrors] = useState<BulkError[] | null>(null);

  /** Resolves true when the batch was applied. */
  const run = async (request: Promise<{ count: number }>, success: (count: number) => string): Promise<boolean> => {
    try {
      const { count } = await request;
      toast.success(success(count));
      return true;
    } catch (err) {
      const list = err instanceof ApiError && err.code === 'BULK_FAILED' ? (err.details.errors as BulkError[] | undefined) : undefined;
      if (list?.length) setErrors(list);
      else toast.error(errorMessage(err));
      return false;
    }
  };

  const dialog: ReactNode = (
    <Modal isOpen={errors !== null} onClose={() => setErrors(null)} title="Nothing was changed" subtitle="Fix or deselect these rows, then run the action again." maxWidth="sm:max-w-md">
      <div className="space-y-3 p-5">
        <ul className="divide-y divide-hairline rounded-lg border border-hairline text-xs">
          {errors?.map((e) => (
            <li key={e.id} className="px-3 py-2">
              <span className="font-medium text-ink">{nameOf(e.id)}</span>
              <span className="block text-ink-muted">{e.message}</span>
            </li>
          ))}
        </ul>
        <div className="flex justify-end">
          <Button type="button" variant="subtle" onClick={() => setErrors(null)}>Close</Button>
        </div>
      </div>
    </Modal>
  );

  return { run, dialog };
}
