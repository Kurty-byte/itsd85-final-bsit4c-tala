/* eslint-disable react-refresh/only-export-components */
import React, { useState } from 'react';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { ChevronDown, ChevronUp, Info } from 'lucide-react';

export interface EnrollmentOutcome {
  enrolled: number;
  skippedAlready: { label: string }[];
  skippedInactive: { label: string }[];
  failedNotFound: string[];
}

export function formatEnrollmentSummary(o: EnrollmentOutcome): string {
  const parts: string[] = [`${o.enrolled} student${o.enrolled === 1 ? '' : 's'} enrolled`];
  if (o.skippedAlready.length > 0) {
    parts.push(`${o.skippedAlready.length} skipped (already enrolled)`);
  }
  if (o.skippedInactive.length > 0) {
    parts.push(`${o.skippedInactive.length} skipped (inactive)`);
  }
  if (o.failedNotFound.length > 0) {
    parts.push(`${o.failedNotFound.length} failed (student ID not found)`);
  }
  return parts.join(', ');
}

export const EnrollmentSummary: React.FC<{ outcome: EnrollmentOutcome; onDismiss?: () => void }> = ({ outcome, onDismiss }) => {
  const [expanded, setExpanded] = useState(false);
  const issueCount = outcome.skippedAlready.length + outcome.skippedInactive.length + outcome.failedNotFound.length;
  const allFailed = outcome.enrolled === 0 && outcome.failedNotFound.length > 0;

  return (
    <Alert
      role="status"
      aria-live="polite"
      variant={allFailed ? 'destructive' : 'default'}
      className={allFailed ? 'py-2.5 px-3 text-xs' : 'py-2.5 px-3 bg-surface-low border-hairline text-xs'}
    >
      <AlertDescription className="space-y-2">
        <div className="flex items-start justify-between gap-2">
          <div className="flex items-start gap-2 text-ink">
            <Info className="w-3.5 h-3.5 text-action mt-0.5 shrink-0" />
            <span className="font-medium">{formatEnrollmentSummary(outcome)}.</span>
          </div>
          <div className="flex items-center gap-1 shrink-0">
            {issueCount > 0 && (
              <Button type="button" variant="ghost" size="xs" onClick={() => setExpanded((e) => !e)} className="gap-1 text-[11px]">
                {expanded ? 'Hide details' : `Details (${issueCount})`}
                {expanded ? <ChevronUp className="size-3" /> : <ChevronDown className="size-3" />}
              </Button>
            )}
            {onDismiss && (
              <Button type="button" variant="ghost" size="xs" onClick={onDismiss} className="text-[11px]">
                Dismiss
              </Button>
            )}
          </div>
        </div>

        {expanded && issueCount > 0 && (
          <div className="max-h-40 overflow-y-auto rounded-lg border border-hairline bg-surface p-2.5 space-y-2 text-[11px]">
            {outcome.skippedAlready.length > 0 && (
              <div>
                <div className="font-semibold text-ink-secondary mb-0.5">Skipped — already enrolled ({outcome.skippedAlready.length})</div>
                <div className="text-ink-muted font-mono">{outcome.skippedAlready.map((s) => s.label).join(', ')}</div>
              </div>
            )}
            {outcome.skippedInactive.length > 0 && (
              <div>
                <div className="font-semibold text-status-amber-text mb-0.5">Skipped — inactive account ({outcome.skippedInactive.length})</div>
                <div className="text-ink-muted font-mono">{outcome.skippedInactive.map((s) => s.label).join(', ')}</div>
              </div>
            )}
            {outcome.failedNotFound.length > 0 && (
              <div>
                <div className="font-semibold text-status-red-text mb-0.5">Failed — student ID / email not found ({outcome.failedNotFound.length})</div>
                <div className="text-ink-muted font-mono">{outcome.failedNotFound.join(', ')}</div>
              </div>
            )}
          </div>
        )}
      </AlertDescription>
    </Alert>
  );
};
