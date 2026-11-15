import React, { useId } from 'react';
import type { PCStatus, SessionStatus, ReviewState } from '../../types/domain';
import { cn } from '../../lib/utils';
import { Button as ShadcnButton } from './button';
import { Badge as ShadcnBadge } from './badge';
import { Spinner } from './spinner';
import {
  Card as ShadcnCard,
  CardHeader,
  CardTitle,
  CardDescription,
  CardAction,
} from './card';
import { Input as ShadcnInput } from './input';
import { Field, FieldLabel, FieldDescription, FieldError } from './field';
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
  SheetDescription,
} from './sheet';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from './dialog';

// Re-export standard shadcn primitives
export * from './button';
export * from './badge';
export * from './card';
export * from './input';
export * from './field';
export * from './select';
export * from './table';
export * from './alert';
export * from './sonner';
export * from './empty';
export * from './spinner';
export * from './avatar';
export * from './tooltip';
export * from './dialog';
export * from './sheet';
export * from './dropdown-menu';
export * from './tabs';
export * from './collapsible';
export * from './separator';
export * from './scroll-area';
export * from './slider';
export * from './switch';
export * from './toggle';
export * from './toggle-group';
export * from './input-group';

// ---------------------------------------------------------------------------
// Button Component (Aether Theme Adapter)
// ---------------------------------------------------------------------------
export interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: 'primary' | 'accent' | 'secondary' | 'ghost' | 'danger';
  size?: 'sm' | 'md' | 'lg';
  isLoading?: boolean;
}

export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  (
    {
      className,
      variant = 'primary',
      size = 'md',
      isLoading = false,
      disabled,
      children,
      ...props
    },
    ref,
  ) => {
    // Map SmartLab variants to shadcn / Aether styles
    let shadcnVariant: 'default' | 'outline' | 'secondary' | 'ghost' | 'destructive' = 'default';
    let extraVariantClasses = '';

    if (variant === 'primary') {
      shadcnVariant = 'default';
      extraVariantClasses = 'bg-navy text-white hover:bg-navy-container active:scale-[0.985] shadow-xs cursor-pointer';
    } else if (variant === 'accent') {
      shadcnVariant = 'default';
      extraVariantClasses = 'bg-action text-white hover:bg-action-hover active:scale-[0.985] shadow-xs cursor-pointer';
    } else if (variant === 'secondary') {
      shadcnVariant = 'outline';
      extraVariantClasses = 'bg-surface text-ink-secondary border-outline hover:bg-surface-low hover:border-ink-muted cursor-pointer';
    } else if (variant === 'ghost') {
      shadcnVariant = 'ghost';
      extraVariantClasses = 'text-ink-secondary hover:bg-surface-low hover:text-ink cursor-pointer';
    } else if (variant === 'danger') {
      shadcnVariant = 'destructive';
      extraVariantClasses = 'bg-status-red-bg text-status-red-text border border-status-red-dot/30 hover:bg-red-200/80 active:scale-[0.985] cursor-pointer';
    }

    const shadcnSize: 'sm' | 'default' | 'lg' = size === 'sm' ? 'sm' : size === 'lg' ? 'lg' : 'default';

    return (
      <ShadcnButton
        ref={ref}
        variant={shadcnVariant}
        size={shadcnSize}
        disabled={disabled || isLoading}
        className={cn(extraVariantClasses, className)}
        {...props}
      >
        {isLoading && <Spinner className="size-3.5 animate-spin" />}
        {children}
      </ShadcnButton>
    );
  },
);
Button.displayName = 'Button';

// ---------------------------------------------------------------------------
// Status Badge Component (5 Semantic Palettes with pulsing dot)
// ---------------------------------------------------------------------------
export type BadgeType =
  | PCStatus
  | SessionStatus
  | ReviewState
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
    <ShadcnBadge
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
    </ShadcnBadge>
  );
};

// ---------------------------------------------------------------------------
// Filter Chip Component
// ---------------------------------------------------------------------------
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

// ---------------------------------------------------------------------------
// Card Component (Composing shadcn Card)
// ---------------------------------------------------------------------------
export interface CardProps extends Omit<React.HTMLAttributes<HTMLDivElement>, 'title'> {
  title?: React.ReactNode;
  subtitle?: React.ReactNode;
  action?: React.ReactNode;
  noPadding?: boolean;
}

export const Card: React.FC<CardProps> = ({
  title,
  subtitle,
  action,
  noPadding = false,
  className,
  children,
  ...props
}) => {
  return (
    <ShadcnCard
      className={cn(
        'bg-surface rounded-xl border border-hairline overflow-hidden shadow-xs ring-0 py-0 gap-0',
        className,
      )}
      {...props}
    >
      {(title || subtitle || action) && (
        <CardHeader className="px-4 py-3 border-b border-hairline bg-surface-low/50 flex flex-row items-center justify-between gap-2">
          <div>
            {title && <CardTitle className="font-display font-semibold text-sm text-ink">{title}</CardTitle>}
            {subtitle && <CardDescription className="text-xs text-ink-muted mt-0.5">{subtitle}</CardDescription>}
          </div>
          {action && <CardAction className="flex items-center gap-1.5">{action}</CardAction>}
        </CardHeader>
      )}
      <div className={cn(!noPadding && 'p-4')}>{children}</div>
    </ShadcnCard>
  );
};

// ---------------------------------------------------------------------------
// Form Controls (Input & Select)
// ---------------------------------------------------------------------------
export interface InputProps extends React.InputHTMLAttributes<HTMLInputElement> {
  label?: string;
  error?: string;
  hint?: string;
}

export const Input = React.forwardRef<HTMLInputElement, InputProps>(
  ({ label, error, hint, className, id, ...props }, ref) => {
    const generatedId = useId();
    const inputId = id || generatedId;

    return (
      <Field data-invalid={Boolean(error)} className="gap-1">
        {label && (
          <FieldLabel htmlFor={inputId} className="text-xs font-medium text-ink-secondary">
            {label}
          </FieldLabel>
        )}
        <ShadcnInput
          id={inputId}
          ref={ref}
          aria-invalid={Boolean(error)}
          className={cn(
            'w-full h-8 px-2.5 text-xs bg-surface border rounded-lg text-ink placeholder:text-ink-muted transition-colors duration-150',
            'focus-visible:border-navy focus-visible:ring-2 focus-visible:ring-action/25',
            error ? 'border-status-red-dot' : 'border-outline hover:border-ink-muted',
            className,
          )}
          {...props}
        />
        {error && <FieldError className="text-[11px] text-status-red-text">{error}</FieldError>}
        {hint && !error && <FieldDescription className="text-[11px] text-ink-muted">{hint}</FieldDescription>}
      </Field>
    );
  },
);
Input.displayName = 'Input';

export interface SelectProps extends React.SelectHTMLAttributes<HTMLSelectElement> {
  label?: string;
  error?: string;
  hint?: string;
  options?: { value: string; label: string }[];
}

export const Select = React.forwardRef<HTMLSelectElement, SelectProps>(
  ({ label, error, hint, options, className, id, children, ...props }, ref) => {
    const generatedId = useId();
    const selectId = id || generatedId;

    return (
      <Field data-invalid={Boolean(error)} className="gap-1">
        {label && (
          <FieldLabel htmlFor={selectId} className="text-xs font-medium text-ink-secondary">
            {label}
          </FieldLabel>
        )}
        <select
          id={selectId}
          ref={ref}
          aria-invalid={Boolean(error)}
          className={cn(
            'w-full h-8 px-2.5 text-xs bg-surface border rounded-lg text-ink transition-colors duration-150',
            'focus:outline-none focus:border-navy focus:ring-2 focus:ring-action/25 cursor-pointer',
            error ? 'border-status-red-dot' : 'border-outline hover:border-ink-muted',
            className,
          )}
          {...props}
        >
          {options
            ? options.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))
            : children}
        </select>
        {error && <FieldError className="text-[11px] text-status-red-text">{error}</FieldError>}
        {hint && !error && <FieldDescription className="text-[11px] text-ink-muted">{hint}</FieldDescription>}
      </Field>
    );
  },
);
Select.displayName = 'Select';

// ---------------------------------------------------------------------------
// SlideOver Drawer Component (Composing shadcn Sheet)
// ---------------------------------------------------------------------------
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

// ---------------------------------------------------------------------------
// Modal Component (Composing shadcn Dialog)
// ---------------------------------------------------------------------------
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
      <DialogContent className={cn('p-0 gap-0 border border-hairline rounded-xl overflow-hidden', maxWidth)}>
        <DialogHeader className="px-5 py-3.5 border-b border-hairline bg-surface-low/70 flex flex-row items-center justify-between">
          <div>
            <DialogTitle className="font-display font-semibold text-base text-ink">{title}</DialogTitle>
            {subtitle && <DialogDescription className="text-xs text-ink-muted mt-0.5">{subtitle}</DialogDescription>}
          </div>
        </DialogHeader>
        <div className="p-5">{children}</div>
      </DialogContent>
    </Dialog>
  );
};
