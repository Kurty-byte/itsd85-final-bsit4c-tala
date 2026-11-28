import React, { useState } from 'react';
import { parsePcRange } from '@/lib/pc-range';
import { cn } from '@/lib/utils';
import type { Workstation } from '@/types/api';

interface WorkstationSelectorProps {
  workstations: Workstation[];
  selectedIds: string[];
  onChange: (next: string[]) => void;
}

export const WorkstationSelector: React.FC<WorkstationSelectorProps> = ({
  workstations,
  selectedIds,
  onChange,
}) => {
  const [rangeInput, setRangeInput] = useState('');

  const applyRange = (e: React.FormEvent) => {
    e.preventDefault();
    const nums = parsePcRange(rangeInput);
    if (nums.size > 0) {
      onChange(workstations.filter((ws) => nums.has(ws.pc_number)).map((ws) => ws.id));
    }
  };

  return (
    <div className="p-3 rounded-lg border border-outline bg-surface space-y-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        <span className="font-medium text-ink-secondary">Select workstations to include:</span>
        <div className="flex flex-wrap items-center gap-2">
          <form onSubmit={applyRange} className="flex items-center gap-1">
            <input
              type="text"
              value={rangeInput}
              onChange={(e) => setRangeInput(e.target.value)}
              placeholder="e.g. 1-10, 15"
              aria-label="PC range filter"
              className="w-28 h-6 px-2 rounded border border-outline bg-surface-low text-[11px] font-mono text-ink placeholder:text-ink-muted"
            />
            <button
              type="submit"
              className="px-2 h-6 rounded border border-outline bg-surface-low text-[11px] font-medium text-ink hover:bg-surface cursor-pointer"
            >
              Apply
            </button>
          </form>
          <button
            type="button"
            onClick={() => onChange(workstations.filter((ws) => ws.status === 'AVAILABLE').map((ws) => ws.id))}
            className="text-action hover:underline cursor-pointer"
          >
            Available only
          </button>
          <button
            type="button"
            onClick={() => onChange(workstations.map((ws) => ws.id))}
            className="text-action hover:underline cursor-pointer"
          >
            Select all
          </button>
          <button
            type="button"
            onClick={() => onChange([])}
            className="text-ink-muted hover:text-ink cursor-pointer"
          >
            Clear
          </button>
        </div>
      </div>

      <div className="flex flex-wrap gap-1.5 max-h-32 overflow-y-auto">
        {workstations.map((ws) => {
          const checked = selectedIds.includes(ws.id);
          return (
            <label
              key={ws.id}
              className={cn(
                'inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border text-xs font-mono cursor-pointer select-none',
                checked
                  ? 'bg-action/10 border-action text-ink font-semibold'
                  : 'bg-surface-low border-outline text-ink-secondary',
              )}
            >
              <input
                type="checkbox"
                checked={checked}
                onChange={(e) => {
                  onChange(
                    e.target.checked
                      ? [...selectedIds, ws.id]
                      : selectedIds.filter((id) => id !== ws.id),
                  );
                }}
                className="accent-action"
              />
              PC-{ws.pc_number.toString().padStart(2, '0')}
            </label>
          );
        })}
      </div>
    </div>
  );
};
