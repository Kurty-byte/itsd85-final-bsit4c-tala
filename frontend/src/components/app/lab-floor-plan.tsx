import React from 'react';
import { cn } from '@/lib/utils';
import type { Workstation } from '@/types/api';

interface LabFloorPlanProps {
  workstations: Workstation[];
  subjectCode?: string | null;
  instructorName?: string | null;
  kioskLabel?: string | null;
  kioskOnline?: boolean;
  emptyState: React.ReactNode;
  renderCard: (ws: Workstation) => React.ReactNode;
}

const DoorSwing: React.FC<{ label: string }> = ({ label }) => (
  <div className="flex items-center justify-end gap-1.5 py-1 select-none" aria-hidden="true">
    <span className="text-[10px] font-mono text-ink-muted text-right leading-tight">{label}</span>
    <svg width="26" height="26" viewBox="0 0 28 28" className="shrink-0 text-ink-muted">
      <line x1="27" y1="1" x2="27" y2="27" stroke="currentColor" strokeWidth="1" strokeDasharray="2 2" />
      <line x1="27" y1="1" x2="3" y2="1" stroke="currentColor" strokeWidth="1.5" />
      <path d="M3 1 A24 24 0 0 0 27 25" fill="none" stroke="currentColor" strokeWidth="1" strokeDasharray="2 2" />
    </svg>
  </div>
);

/**
 * Architectural floor plan for Lab 25 (Doors on right, podium at top).
 * Renders PCs row-major across left (2 cols) + center aisle + right (2 cols),
 * with side walkway, front/back doors, kiosk station, and back walkway.
 */
export const LabFloorPlan: React.FC<LabFloorPlanProps> = ({
  workstations,
  subjectCode,
  instructorName,
  kioskLabel,
  kioskOnline,
  emptyState,
  renderCard,
}) => {
  const ordered = [...workstations].sort((a, b) => a.pc_number - b.pc_number);
  const rowCount = Math.max(4, Math.ceil(ordered.length / 4));
  const slots: (Workstation | null)[] = Array.from({ length: rowCount * 4 }, (_, i) => ordered[i] ?? null);

  return (
    <>
      {/* Mobile / Tablet (< lg): clean PC grid without architectural floor-plan chrome */}
      <div className="lg:hidden border-t border-hairline pt-4">
        {ordered.length === 0 ? (
          emptyState
        ) : (
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
            {ordered.map((ws) => (
              <React.Fragment key={ws.id}>{renderCard(ws)}</React.Fragment>
            ))}
          </div>
        )}
      </div>

      {/* Desktop (>= lg): architectural Lab 25 floor plan (Doors on right, podium at top) */}
      <div className="hidden lg:block bg-surface rounded-2xl border-2 border-outline/80 shadow-sm p-5 space-y-3">
      {/* Main architectural shell: Workstation zone + Right Side Walkway / Doors */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-3">
        {/* Left 10 cols: Podium + 4-col PC grid with Center Aisle */}
        <div className="lg:col-span-10 space-y-3">
          {/* Podium */}
          <div className="py-2.5 px-4 rounded-xl bg-navy text-white flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="font-display font-semibold uppercase tracking-wider">
              {/* Instructor Podium &amp; Whiteboard */}
              Front
            </span>
            <span className="text-white/75">
              {instructorName || subjectCode || 'Idle'}
            </span>
          </div>

          {ordered.length === 0 ? (
            emptyState
          ) : (
            <div className="grid grid-cols-1 lg:grid-cols-11 gap-2.5 items-stretch">
              {/* Left Bank (Cols 1-2 across all rows) */}
              <div className="lg:col-span-5 grid grid-cols-2 gap-2.5">
                {Array.from({ length: rowCount }, (_, r) =>
                  [slots[r * 4], slots[r * 4 + 1]].map((ws, cIdx) =>
                    ws ? (
                      <React.Fragment key={ws.id}>{renderCard(ws)}</React.Fragment>
                    ) : (
                      <div
                        key={`empty-l-${r}-${cIdx}`}
                        className="min-h-[76px] rounded-xl border border-dashed border-outline/70 flex items-center justify-center text-[11px] font-mono text-ink-muted"
                      >
                        Spare / empty
                      </div>
                    ),
                  ),
                )}
              </div>

              {/* Center Aisle */}
              <div className="lg:col-span-1 flex lg:flex-col items-center justify-center py-1.5 lg:py-4 border-y lg:border-y-0 lg:border-x border-dashed border-outline/70">
                <span className="text-[11px] font-mono uppercase tracking-widest text-ink-muted whitespace-nowrap select-none lg:[writing-mode:vertical-rl] lg:rotate-180">
                  Center aisle
                </span>
              </div>

              {/* Right Bank (Cols 3-4 across all rows) */}
              <div className="lg:col-span-5 grid grid-cols-2 gap-2.5">
                {Array.from({ length: rowCount }, (_, r) =>
                  [slots[r * 4 + 2], slots[r * 4 + 3]].map((ws, cIdx) =>
                    ws ? (
                      <React.Fragment key={ws.id}>{renderCard(ws)}</React.Fragment>
                    ) : (
                      <div
                        key={`empty-r-${r}-${cIdx}`}
                        className="min-h-[76px] rounded-xl border border-dashed border-outline/70 flex items-center justify-center text-[11px] font-mono text-ink-muted"
                      >
                        Spare / empty
                      </div>
                    ),
                  ),
                )}
              </div>
            </div>
          )}
        </div>

        {/* Right 2 cols: Door 1 (front) + Door 2 (back/main) + Kiosk */}
        <div className="lg:col-span-2 border-t lg:border-t-0 border-dashed border-outline/70 pt-3 lg:pt-0 lg:pl-2 flex flex-row lg:flex-col items-center lg:items-stretch justify-between gap-2">
          <DoorSwing label="Door 1 · front" />

          <div className="flex flex-col items-end lg:items-stretch gap-2">
            <DoorSwing label="Door 2 · back (main)" />
            <div className="rounded-lg border border-outline bg-surface-low px-2.5 py-1.5 text-center space-y-0.5">
              <div className="text-[10px] font-mono uppercase tracking-wider text-ink-muted">Kiosk</div>
              <div className="text-[11px] font-mono font-semibold text-ink flex items-center justify-center gap-1.5 truncate">
                {typeof kioskOnline === 'boolean' && (
                  <span className={cn('size-1.5 rounded-full shrink-0', kioskOnline ? 'bg-status-teal-dot' : 'bg-status-slate-dot')} />
                )}
                <span className="truncate">{kioskLabel ?? 'Door Kiosk'}</span>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Bottom: Back walkway */}
      <div className="border-t border-dashed border-outline/70 pt-2 text-center">
        <span className="text-[11px] font-mono uppercase tracking-widest text-ink-muted select-none">
          Back walkway (doors to aisles)
        </span>
      </div>
      </div>
    </>
  );
};
