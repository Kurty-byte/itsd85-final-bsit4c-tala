import React from 'react';
import type { PcStatus, SessionStatus, ReviewState, AttendanceResult } from '../../types/api';
import { cn } from '../../lib/utils';
import { Badge } from '../ui/badge';

export type BadgeType =
  | PcStatus
  | SessionStatus
  | ReviewState
  | AttendanceResult
  | 'RAPID_CADENCE_PROXY'
  | 'GEOFENCE_CLAIM_EXCEEDED'
  | 'GEOFENCE_TIMEOUT_EXCEEDED'
  | 'UNCLAIMED_SEAT_EXIT'
  | 'ACTIVE'
  | 'IDLE';

interface BadgeConfig {
  label: string;
  palette: 'teal' | 'blue' | 'amber' | 'slate' | 'red';
}

function resolveBadgeConfig(type: BadgeType): BadgeConfig {
  switch (type) {
    // Verified / Teal Palette
    case 'AVAILABLE':
      return { label: 'Available', palette: 'teal' };
    case 'COMPLETED':
      return { label: 'Completed', palette: 'teal' };
    case 'APPROVED':
      return { label: 'Approved', palette: 'teal' };
    case 'PRESENT':
      return { label: 'Present', palette: 'teal' };
    case 'LATE':
      return { label: 'Late', palette: 'amber' };
    case 'ABSENT':
      return { label: 'Absent', palette: 'red' };

    // Active / Blue Palette
    case 'OCCUPIED':
      return { label: 'Occupied', palette: 'blue' };
    case 'ACTIVE':
      return { label: 'Active', palette: 'blue' };

    // Grace & Warning Amber Palette
    case 'PENDING_SEAT':
      return { label: 'Pending Seat', palette: 'amber' };
    case 'AWAITING_TIMEOUT':
      return { label: 'Awaiting Time-Out', palette: 'amber' };
    case 'PENDING_REVIEW':
      return { label: 'Pending Review', palette: 'amber' };

    // Neutral / Slate Palette
    case 'MAINTENANCE':
      return { label: 'Maintenance', palette: 'slate' };
    case 'EXPIRED':
      return { label: 'Expired', palette: 'slate' };
    case 'NONE':
      return { label: 'Normal', palette: 'slate' };
    case 'IDLE':
      return { label: 'Idle', palette: 'slate' };

    // Alert / Red Palette
    case 'UNVERIFIED_EXIT':
      return { label: 'Unverified Exit', palette: 'red' };
    case 'REJECTED':
      return { label: 'Rejected', palette: 'red' };
    case 'RAPID_CADENCE_PROXY':
      return { label: 'Rapid Tap (<2s)', palette: 'red' };
    case 'GEOFENCE_CLAIM_EXCEEDED':
      return { label: 'Claim Geofence Exceeded', palette: 'red' };
    case 'GEOFENCE_TIMEOUT_EXCEEDED':
      return { label: 'Timeout Geofence Exceeded', palette: 'red' };
    case 'UNCLAIMED_SEAT_EXIT':
      return { label: 'Unclaimed Exit', palette: 'red' };

    default:
      return { label: String(type), palette: 'slate' };
  }
}

export interface StatusBadgeProps {
  status: BadgeType;
  label?: string;
  size?: 'sm' | 'md';
  pulse?: boolean;
  className?: string;
}

export const StatusBadge: React.FC<StatusBadgeProps> = ({
  status,
  label,
  size = 'md',
  pulse = false,
  className,
}) => {
  const config = resolveBadgeConfig(status);
  const displayLabel = label || config.label;

  const paletteStyles = {
    teal: 'bg-status-teal-bg text-status-teal-text border-status-teal-dot/20',
    blue: 'bg-status-blue-bg text-status-blue-text border-status-blue-dot/20',
    amber: 'bg-status-amber-bg text-status-amber-text border-status-amber-dot/25',
    slate: 'bg-status-slate-bg text-status-slate-text border-status-slate-dot/20',
    red: 'bg-status-red-bg text-status-red-text border-status-red-dot/30',
  };

  const dotStyles = {
    teal: 'bg-status-teal-dot',
    blue: 'bg-status-blue-dot',
    amber: 'bg-status-amber-dot',
    slate: 'bg-status-slate-dot',
    red: 'bg-status-red-dot',
  };

  return (
    <Badge
      variant="outline"
      className={cn(
        'font-medium select-none tabular-nums font-mono',
        size === 'sm' ? 'text-[10px] px-1.5 py-0 h-4 gap-1 leading-none' : 'text-xs px-2 py-0.5 h-5 gap-1.5 leading-none',
        paletteStyles[config.palette],
        className,
      )}
    >
      <span
        className={cn(
          'rounded-full shrink-0',
          size === 'sm' ? 'size-1.5' : 'size-2',
          dotStyles[config.palette],
          pulse && 'animate-pulse',
        )}
      />
      <span>{displayLabel}</span>
    </Badge>
  );
};
