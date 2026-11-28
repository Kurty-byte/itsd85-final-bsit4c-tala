import React, { useMemo, useState } from 'react';
import type { ColumnDef } from '@tanstack/react-table';
import { format, subDays, subYears } from 'date-fns';
import type { DateRange } from 'react-day-picker';
import { downloadBlob, errorMessage } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { AUDIT_PDF_MAX_ROWS, downloadAuditLogPdf } from '@/lib/audit-log-pdf';
import { downloadAuditCsv, fetchAuditLogs, useAuditActors, useAuditLogs } from '@/lib/queries';
import { cn } from '@/lib/utils';
import { DataTable, useServerTable } from '@/components/app/data-table';
import { FilterChip } from '@/components/app/filter-chip';
import { Modal } from '@/components/app/modal';
import { PageHeader } from '@/components/app/page-header';
import { SlideOverDrawer } from '@/components/app/slide-over-drawer';
import { Tip } from '@/components/app/tip';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Calendar } from '@/components/ui/calendar';
import { Checkbox } from '@/components/ui/checkbox';
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '@/components/ui/empty';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Spinner } from '@/components/ui/spinner';
import { toast } from 'sonner';
import { AUDIT_ACTIONS, type AuditAction, type AuditLogRow, type AuditTargetType } from '@/types/api';
import { AlertTriangle, CalendarDays, ChevronRight, ChevronsUpDown, Download, FileText, ListFilter, ScrollText, Search, X } from 'lucide-react';
import {
  AUDIT_ACTION_META,
  AUDIT_ACTION_PRESETS,
  AUDIT_CATEGORIES,
  AUDIT_TARGET_LABEL,
  AUDIT_TARGET_TYPES,
  actionBadgeClass,
  actionDotClass,
  actionLabel,
} from './audit-actions';

const toDate = (s: string): Date | undefined => {
  if (!s) return undefined;
  const [y, m, d] = s.split('-').map(Number);
  return new Date(y, m - 1, d);
};

function setsEqual(a: readonly AuditAction[], b: readonly AuditAction[]): boolean {
  if (a.length !== b.length) return false;
  const setA = new Set(a);
  return b.every((x) => setA.has(x));
}

interface ActionFilterPopoverProps {
  selected: AuditAction[];
  onChange: (next: AuditAction[]) => void;
}

const ActionFilterPopover: React.FC<ActionFilterPopoverProps> = ({ selected, onChange }) => {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');

  const selectedSet = useMemo(() => new Set(selected), [selected]);
  const trimmed = query.trim().toLowerCase();

  const filteredCategories = useMemo(() => {
    if (!trimmed) return AUDIT_CATEGORIES;
    return AUDIT_CATEGORIES.map((cat) => {
      const catMatches = cat.label.toLowerCase().includes(trimmed);
      const matchingActions = catMatches
        ? cat.actions
        : cat.actions.filter(
            (a) =>
              actionLabel(a).toLowerCase().includes(trimmed) ||
              a.toLowerCase().includes(trimmed),
          );
      return { ...cat, actions: matchingActions };
    }).filter((cat) => cat.actions.length > 0);
  }, [trimmed]);

  const toggleAction = (action: AuditAction) => {
    const next = new Set(selectedSet);
    if (next.has(action)) next.delete(action);
    else next.add(action);
    onChange(AUDIT_ACTIONS.filter((a) => next.has(a)));
  };

  const toggleCategory = (actions: AuditAction[]) => {
    const allSelected = actions.every((a) => selectedSet.has(a));
    const next = new Set(selectedSet);
    for (const a of actions) {
      if (allSelected) next.delete(a);
      else next.add(a);
    }
    onChange(AUDIT_ACTIONS.filter((a) => next.has(a)));
  };

  const applyPreset = (actions: AuditAction[]) => {
    onChange(setsEqual(selected, actions) ? [] : [...actions]);
  };

  const triggerLabel = useMemo(() => {
    if (selected.length === 0) return 'All actions';
    if (selected.length === 1) return actionLabel(selected[0]);
    const matchingPreset = AUDIT_ACTION_PRESETS.find((p) => setsEqual(selected, p.actions));
    if (matchingPreset) return matchingPreset.label;
    const fullCat = AUDIT_CATEGORIES.find(
      (cat) => cat.actions.length === selected.length && cat.actions.every((a) => selectedSet.has(a)),
    );
    if (fullCat) return fullCat.label;
    return `${selected.length} actions selected`;
  }, [selected, selectedSet]);

  return (
    <Popover
      open={open}
      onOpenChange={(nextOpen) => {
        setOpen(nextOpen);
        if (!nextOpen) setQuery('');
      }}
    >
      <PopoverTrigger
        id="admin-audit-actions"
        render={
          <Button
            type="button"
            variant="outline"
            className="w-full justify-between h-8 px-2.5 text-xs font-normal bg-surface border-outline text-ink"
          >
            <span className="flex items-center gap-1.5 min-w-0">
              <ListFilter className="size-3.5 shrink-0 text-ink-muted" />
              <span className={cn('truncate', selected.length === 0 ? 'text-ink-muted' : 'font-medium text-ink')}>
                {triggerLabel}
              </span>
            </span>
            <span className="flex items-center gap-1 shrink-0 ml-1">
              {selected.length > 0 && (
                <Badge
                  variant="secondary"
                  className="h-4 px-1.5 bg-navy-tint text-navy font-mono text-[10px] tabular-nums"
                >
                  {selected.length}
                </Badge>
              )}
              <ChevronsUpDown className="size-3.5 text-ink-muted" />
            </span>
          </Button>
        }
      />

      <PopoverContent align="start" className="w-[min(24rem,calc(100vw-2rem))] p-0 gap-0 overflow-hidden">
        {/* Search Input */}
        <div className="p-2.5 border-b border-hairline bg-surface">
          <div className="relative">
            <Search className="size-3.5 text-ink-muted absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <Input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search actions (e.g. sign-in, RFID, delete)..."
              aria-label="Search audit actions"
              className="h-8 pl-8 pr-7 text-xs bg-surface-low/60 border-outline"
            />
            {query && (
              <button
                type="button"
                aria-label="Clear search"
                onClick={() => setQuery('')}
                className="absolute right-2 top-1/2 -translate-y-1/2 text-ink-muted hover:text-ink cursor-pointer"
              >
                <X className="size-3.5" />
              </button>
            )}
          </div>
        </div>

        {/* Quick Investigation Presets */}
        {!trimmed && (
          <div className="px-2.5 py-2 border-b border-hairline bg-surface-low/40 space-y-1.5">
            <div className="text-[10px] font-mono font-bold uppercase tracking-wider text-ink-muted">
              Quick Filters
            </div>
            <div className="flex flex-wrap gap-1.5">
              {AUDIT_ACTION_PRESETS.map((preset) => (
                <FilterChip
                  key={preset.id}
                  active={setsEqual(selected, preset.actions)}
                  onClick={() => applyPreset(preset.actions)}
                  className="h-6 px-2 text-[11px]"
                >
                  {preset.label}
                </FilterChip>
              ))}
            </div>
          </div>
        )}

        {/* Categorized Scrollable Checklist */}
        <div className="max-h-72 overflow-y-auto divide-y divide-hairline">
          {filteredCategories.length === 0 ? (
            <div className="py-8 px-4 text-center text-xs text-ink-muted">
              No actions match <span className="font-medium text-ink">&ldquo;{query}&rdquo;</span>.
            </div>
          ) : (
            filteredCategories.map((cat) => {
              const selectedInCat = cat.actions.filter((a) => selectedSet.has(a)).length;
              const allInCat = selectedInCat === cat.actions.length;
              return (
                <div key={cat.id}>
                  <div className="sticky top-0 z-10 px-3 py-1.5 bg-surface-low/95 backdrop-blur-xs border-b border-hairline/70 flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <span className="text-[10px] font-mono font-bold uppercase tracking-wider text-ink-secondary truncate">
                        {cat.label}
                      </span>
                      {selectedInCat > 0 && (
                        <span className="text-[10px] font-mono tabular-nums text-navy font-semibold">
                          {selectedInCat}/{cat.actions.length}
                        </span>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={() => toggleCategory(cat.actions)}
                      className="text-[11px] font-medium text-action hover:underline shrink-0 cursor-pointer"
                    >
                      {allInCat ? 'Clear' : 'Select all'}
                    </button>
                  </div>

                  <div className="py-1">
                    {cat.actions.map((action) => {
                      const checked = selectedSet.has(action);
                      return (
                        <button
                          key={action}
                          type="button"
                          role="checkbox"
                          aria-checked={checked}
                          onClick={() => toggleAction(action)}
                          className={cn(
                            'w-full px-3 py-1.5 flex items-center justify-between gap-2 text-left text-xs transition-colors cursor-pointer',
                            checked ? 'bg-navy-tint/40 text-ink font-medium' : 'text-ink-secondary hover:bg-surface-low hover:text-ink',
                          )}
                        >
                          <span className="flex items-center gap-2 min-w-0">
                            <Checkbox checked={checked} tabIndex={-1} className="pointer-events-none" />
                            <span className={cn('size-1.5 rounded-full shrink-0', actionDotClass(action))} />
                            <span className="truncate">{actionLabel(action)}</span>
                          </span>
                          <span className="font-mono text-[10px] text-ink-muted shrink-0 hidden sm:inline">
                            {action}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              );
            })
          )}
        </div>

        {/* Sticky Footer */}
        <div className="px-3 py-2 border-t border-hairline bg-surface-low/50 flex items-center justify-between gap-2">
          <span className="text-[11px] text-ink-muted tabular-nums">
            {selected.length > 0 ? `${selected.length} of ${AUDIT_ACTIONS.length} selected` : `All ${AUDIT_ACTIONS.length} actions`}
          </span>
          <div className="flex items-center gap-1.5">
            {selected.length > 0 && (
              <Button
                type="button"
                variant="ghost"
                size="xs"
                className="text-xs text-ink-muted hover:text-ink"
                onClick={() => onChange([])}
              >
                Clear
              </Button>
            )}
            <Button type="button" variant="primary" size="xs" className="text-xs" onClick={() => setOpen(false)}>
              Done
            </Button>
          </div>
        </div>
      </PopoverContent>
    </Popover>
  );
};

export const AdminAuditLogPage: React.FC = () => {
  const { user: currentUser } = useAuth();
  const st = useServerTable({ pageSize: 25 });
  const [selectedActions, setSelectedActions] = useState<AuditAction[]>([]);
  const [actorId, setActorId] = useState<string>('ALL');
  const [targetType, setTargetType] = useState<string>('ALL');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [dateOpen, setDateOpen] = useState(false);
  const [selected, setSelected] = useState<AuditLogRow | null>(null);
  const [exporting, setExporting] = useState(false);
  const [exportingPdf, setExportingPdf] = useState(false);
  const [pdfCapModalOpen, setPdfCapModalOpen] = useState(false);

  const actorsQ = useAuditActors();

  const filters = {
    actor_id: actorId === 'ALL' ? undefined : actorId,
    action: selectedActions.length ? selectedActions : undefined,
    target_type: targetType === 'ALL' ? undefined : (targetType as AuditTargetType),
    from: dateFrom ? `${dateFrom}T00:00:00` : undefined,
    to: dateTo ? `${dateTo}T23:59:59.999` : undefined,
  };

  const logsQ = useAuditLogs({ ...filters, limit: st.params.limit, offset: st.params.offset });

  const datePresets = useMemo(() => {
    const today = new Date();
    const to = format(today, 'yyyy-MM-dd');
    return [
      { id: 'today', label: 'Today', from: to, to },
      { id: 'last-7d', label: 'Last 7 days', from: format(subDays(today, 6), 'yyyy-MM-dd'), to },
      { id: 'last-30d', label: 'Last 30 days', from: format(subDays(today, 29), 'yyyy-MM-dd'), to },
      { id: 'last-90d', label: 'Last 90 days', from: format(subDays(today, 89), 'yyyy-MM-dd'), to },
      { id: 'last-year', label: 'Last year', from: format(subYears(today, 1), 'yyyy-MM-dd'), to },
    ];
  }, []);

  const dateRange: DateRange = { from: toDate(dateFrom), to: toDate(dateTo) };
  const handleDateRange = (r?: DateRange) => {
    setDateFrom(r?.from ? format(r.from, 'yyyy-MM-dd') : '');
    setDateTo(r?.to ? format(r.to, 'yyyy-MM-dd') : '');
    st.reset();
  };
  const applyDatePreset = (from: string, to: string) => {
    setDateFrom(from);
    setDateTo(to);
    st.reset();
    setDateOpen(false);
  };
  const activeDatePreset = datePresets.find((p) => p.from === dateFrom && p.to === dateTo);
  const dateLabel = dateRange.from
    ? `${format(dateRange.from, 'MMM d, yyyy')} – ${dateRange.to ? format(dateRange.to, 'MMM d, yyyy') : '…'}`
    : 'Any date';
  const dateButtonLabel = activeDatePreset ? activeDatePreset.label : dateLabel;

  const handleActionsChange = (next: AuditAction[]) => {
    setSelectedActions(next);
    st.reset();
  };

  const removeAction = (action: AuditAction) => {
    handleActionsChange(selectedActions.filter((a) => a !== action));
  };

  const removeCategory = (actions: AuditAction[]) => {
    const drop = new Set(actions);
    handleActionsChange(selectedActions.filter((a) => !drop.has(a)));
  };

  const handleExport = async () => {
    setExporting(true);
    try {
      const blob = await downloadAuditCsv(filters);
      downloadBlob(blob, `tala-audit-log-${format(new Date(), 'yyyy-MM-dd')}.csv`);
      toast.success('Audit log exported to CSV!');
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setExporting(false);
    }
  };

  const totalMatching = logsQ.data?.total ?? 0;

  const actorItems = [
    { value: 'ALL', label: 'All Staff Actors' },
    ...(actorsQ.data?.items ?? []).map((a) => ({ value: a.actor_id, label: `${a.full_name} (${a.role})` })),
  ];
  const targetItems = [{ value: 'ALL', label: 'All Target Types' }, ...AUDIT_TARGET_TYPES];
  const hasFilters = selectedActions.length > 0 || actorId !== 'ALL' || targetType !== 'ALL' || dateFrom !== '' || dateTo !== '';

  const runPdfExport = async () => {
    setExportingPdf(true);
    try {
      const canReuseLoaded =
        st.params.offset === 0 &&
        logsQ.data &&
        logsQ.data.items.length >= Math.min(logsQ.data.total, AUDIT_PDF_MAX_ROWS);

      const page = canReuseLoaded
        ? logsQ.data
        : await fetchAuditLogs({ ...filters, limit: AUDIT_PDF_MAX_ROWS, offset: 0 });

      const actorLabel = actorItems.find((a) => a.value === actorId)?.label ?? 'All Staff Actors';
      const targetLabel = targetItems.find((t) => t.value === targetType)?.label ?? 'All Target Types';
      const actionsSummary =
        selectedActions.length === 0
          ? 'All actions'
          : selectedActions.length <= 3
          ? selectedActions.map((a) => actionLabel(a)).join(', ')
          : `${selectedActions.length} selected actions`;

      downloadAuditLogPdf({
        rows: page.items,
        total: page.total,
        filters: {
          dateRange: dateLabel,
          actor: actorLabel,
          actions: actionsSummary,
          targetType: targetLabel,
        },
        generatedBy: currentUser?.full_name ?? 'System Administrator',
      });

      const capped = page.total > AUDIT_PDF_MAX_ROWS;
      toast.success(
        capped
          ? `PDF exported with the latest ${AUDIT_PDF_MAX_ROWS} of ${page.total.toLocaleString()} records.`
          : `Audit log PDF exported (${page.items.length} record${page.items.length === 1 ? '' : 's'}).`,
      );
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setExportingPdf(false);
    }
  };

  const handlePdfClick = () => {
    if (totalMatching === 0) {
      toast.info('No audit records to export.');
      return;
    }
    if (totalMatching > AUDIT_PDF_MAX_ROWS) {
      setPdfCapModalOpen(true);
      return;
    }
    void runPdfExport();
  };

  // Collapse any fully-selected categories into one summary chip so active filters stay tidy.
  const activeActionChips = useMemo(() => {
    const selectedSet = new Set(selectedActions);
    const chips: { key: string; label: string; dotClass?: string; onRemove: () => void }[] = [];
    const consumed = new Set<AuditAction>();

    for (const cat of AUDIT_CATEGORIES) {
      if (cat.actions.length > 1 && cat.actions.every((a) => selectedSet.has(a))) {
        chips.push({
          key: `cat:${cat.id}`,
          label: `${cat.label} (${cat.actions.length})`,
          onRemove: () => removeCategory(cat.actions),
        });
        for (const a of cat.actions) consumed.add(a);
      }
    }

    for (const action of selectedActions) {
      if (consumed.has(action)) continue;
      chips.push({
        key: action,
        label: actionLabel(action),
        dotClass: actionDotClass(action),
        onRemove: () => removeAction(action),
      });
    }
    return chips;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedActions]);

  const columns: ColumnDef<AuditLogRow>[] = [
    {
      id: 'occurred_at',
      header: 'When',
      enableSorting: false,
      meta: { className: 'font-mono text-xs tabular-nums whitespace-nowrap text-ink-secondary' },
      cell: ({ row: { original: r } }) => format(new Date(r.occurred_at), 'yyyy-MM-dd HH:mm:ss'),
    },
    {
      id: 'actor',
      header: 'Actor',
      enableSorting: false,
      cell: ({ row: { original: r } }) =>
        r.actor_name ? (
          <div className="flex flex-wrap items-center gap-1.5 text-xs">
            <span className="font-semibold text-ink">{r.actor_name}</span>
            {r.actor_role && (
              <Badge
                variant="secondary"
                className={
                  r.actor_role === 'ADMIN'
                    ? 'bg-navy-tint text-navy font-mono text-[10px]'
                    : r.actor_role === 'CUSTODIAN'
                    ? 'bg-status-teal-bg text-status-teal-text font-mono text-[10px]'
                    : 'bg-status-amber-bg text-status-amber-text font-mono text-[10px]'
                }
              >
                {r.actor_role}
              </Badge>
            )}
          </div>
        ) : (
          <span className="text-xs text-ink-muted italic">System / Unauthenticated</span>
        ),
    },
    {
      id: 'action',
      header: 'Action',
      enableSorting: false,
      cell: ({ row: { original: r } }) => (
        <Tip label={r.action}>
          <Badge variant="secondary" className={cn('gap-1.5 text-[11px] font-medium', actionBadgeClass(r.action))}>
            <span className={cn('size-1.5 rounded-full shrink-0', actionDotClass(r.action))} />
            {actionLabel(r.action)}
          </Badge>
        </Tip>
      ),
    },
    {
      id: 'target',
      header: 'Target',
      enableSorting: false,
      cell: ({ row: { original: r } }) => {
        if (!r.target_type && !r.target_id) return <span className="text-xs text-ink-muted">—</span>;
        const targetKind = r.target_type ? AUDIT_TARGET_LABEL[r.target_type] ?? r.target_type : 'Record';
        return (
          <div className="text-xs">
            <span className="text-ink-muted">{targetKind}</span>
            <span className="mx-1.5 text-ink-muted">·</span>
            {r.target_label ? (
              <span className="text-ink font-medium">{r.target_label}</span>
            ) : (
              <span className="font-mono text-[11px] text-ink-secondary">{r.target_id ?? '—'}</span>
            )}
          </div>
        );
      },
    },
    {
      id: 'inspect',
      header: '',
      enableSorting: false,
      enableHiding: false,
      meta: { align: 'right', className: 'w-8' },
      cell: () => <ChevronRight className="w-3.5 h-3.5 text-ink-muted inline-block" />,
    },
  ];

  return (
    <div className="space-y-6 max-w-7xl mx-auto font-sans">
      <PageHeader
        title="Audit Log"
        description="Append-only record of every staff write, attendance override, and sign-in event. Students are referenced by internal UUID only."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Tip label={`Generates an official CMU CISC PDF report (max ${AUDIT_PDF_MAX_ROWS} entries)`} side="bottom">
              <Button
                type="button"
                variant="outline"
                disabled={exportingPdf || logsQ.isPending || totalMatching === 0}
                onClick={handlePdfClick}
                className="text-xs gap-2 bg-surface border-outline text-ink shadow-xs cursor-pointer"
              >
                {exportingPdf ? <Spinner className="size-3.5" /> : <FileText className="w-3.5 h-3.5" />}
                {exportingPdf ? 'Building PDF...' : 'Export PDF'}
              </Button>
            </Tip>
            <Button
              type="button"
              variant="primary"
              disabled={exporting}
              onClick={handleExport}
              className="text-xs gap-2 shadow-xs cursor-pointer"
            >
              {exporting ? <Spinner className="size-3.5" /> : <Download className="w-3.5 h-3.5" />}
              {exporting ? 'Exporting...' : 'Export CSV'}
            </Button>
          </div>
        }
      />

      {/* Unified Filter Bar — matches CustodianAuditLogsPage */}
      <div className="p-4 bg-surface rounded-xl border border-hairline shadow-xs space-y-3">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-12 gap-3">
          <div className="lg:col-span-3">
            <Label htmlFor="admin-audit-actions" className="block text-xs uppercase text-ink-muted mb-1 font-semibold">
              Actions
            </Label>
            <ActionFilterPopover selected={selectedActions} onChange={handleActionsChange} />
          </div>

          <div className="lg:col-span-3">
            <Label htmlFor="admin-audit-actor" className="block text-xs uppercase text-ink-muted mb-1 font-semibold">
              Staff Actor
            </Label>
            <Select value={actorId} items={actorItems} onValueChange={(v) => { setActorId(v ?? 'ALL'); st.reset(); }}>
              <SelectTrigger id="admin-audit-actor" className="w-full text-xs h-8 bg-surface border-outline text-ink">
                <SelectValue placeholder="All Staff Actors" />
              </SelectTrigger>
              <SelectContent>
                <SelectGroup>
                  {actorItems.map((a) => (
                    <SelectItem key={a.value} value={a.value}>{a.label}</SelectItem>
                  ))}
                </SelectGroup>
              </SelectContent>
            </Select>
          </div>

          <div className="lg:col-span-3">
            <Label htmlFor="admin-audit-target" className="block text-xs uppercase text-ink-muted mb-1 font-semibold">
              Target Type
            </Label>
            <Select value={targetType} items={targetItems} onValueChange={(v) => { setTargetType(v ?? 'ALL'); st.reset(); }}>
              <SelectTrigger id="admin-audit-target" className="w-full text-xs h-8 bg-surface border-outline text-ink">
                <SelectValue placeholder="All Target Types" />
              </SelectTrigger>
              <SelectContent>
                <SelectGroup>
                  {targetItems.map((t) => (
                    <SelectItem key={t.value} value={t.value}>{t.label}</SelectItem>
                  ))}
                </SelectGroup>
              </SelectContent>
            </Select>
          </div>

          <div className="lg:col-span-3">
            <label htmlFor="admin-audit-date" className="block text-xs uppercase text-ink-muted mb-1 font-semibold">
              Date Range
            </label>
            <Popover open={dateOpen} onOpenChange={setDateOpen}>
              <PopoverTrigger
                id="admin-audit-date"
                render={
                  <Button
                    type="button"
                    variant="outline"
                    title={dateLabel}
                    className="w-full justify-between h-8 px-2.5 text-xs font-normal bg-surface border-outline text-ink"
                  >
                    <span className="flex items-center gap-1.5 min-w-0">
                      <CalendarDays className="size-3.5 shrink-0 text-ink-muted" />
                      <span className={cn('truncate', !dateFrom && !dateTo ? 'text-ink-muted' : 'font-medium text-ink')}>
                        {dateButtonLabel}
                      </span>
                    </span>
                    <ChevronsUpDown className="size-3.5 shrink-0 text-ink-muted ml-1" />
                  </Button>
                }
              />
              <PopoverContent align="end" className="w-auto p-0 gap-0 overflow-hidden">
                <div className="flex flex-col sm:flex-row">
                  {/* Quick Date Range Presets */}
                  <div className="p-2.5 sm:w-36 border-b sm:border-b-0 sm:border-r border-hairline bg-surface-low/40 flex flex-col gap-1">
                    <div className="px-1.5 pb-1 text-[10px] font-mono font-bold uppercase tracking-wider text-ink-muted">
                      Presets
                    </div>
                    <div className="flex flex-wrap sm:flex-col gap-1">
                      {datePresets.map((preset) => {
                        const active = activeDatePreset?.id === preset.id;
                        return (
                          <button
                            key={preset.id}
                            type="button"
                            onClick={() => applyDatePreset(preset.from, preset.to)}
                            className={cn(
                              'px-2.5 py-1.5 rounded-md text-xs text-left transition-colors cursor-pointer',
                              active
                                ? 'bg-navy text-white font-semibold'
                                : 'text-ink-secondary hover:bg-surface-mid/70 hover:text-ink',
                            )}
                          >
                            {preset.label}
                          </button>
                        );
                      })}
                    </div>
                    {(dateFrom || dateTo) && (
                      <Button
                        type="button"
                        variant="ghost"
                        size="xs"
                        className="mt-auto pt-1 text-xs text-ink-muted hover:text-ink justify-start px-2.5"
                        onClick={() => {
                          handleDateRange(undefined);
                          setDateOpen(false);
                        }}
                      >
                        Clear range
                      </Button>
                    )}
                  </div>

                  {/* Custom Range Calendar */}
                  <div className="p-2">
                    <Calendar
                      mode="range"
                      selected={dateRange}
                      defaultMonth={dateRange.to ?? dateRange.from}
                      onSelect={handleDateRange}
                    />
                  </div>
                </div>
              </PopoverContent>
            </Popover>
          </div>
        </div>

        {/* Active Filter Pills & Reset */}
        {hasFilters && (
          <div className="pt-2.5 border-t border-hairline flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5">
              {activeActionChips.slice(0, 6).map((chip) => (
                <span
                  key={chip.key}
                  className="inline-flex items-center gap-1.5 h-6 pl-2 pr-1 rounded-md bg-surface-low border border-hairline text-[11px] font-medium text-ink"
                >
                  {chip.dotClass && <span className={cn('size-1.5 rounded-full shrink-0', chip.dotClass)} />}
                  <span>{chip.label}</span>
                  <button
                    type="button"
                    aria-label={`Remove ${chip.label} filter`}
                    onClick={chip.onRemove}
                    className="p-0.5 rounded hover:bg-surface-mid text-ink-muted hover:text-ink cursor-pointer"
                  >
                    <X className="size-3" />
                  </button>
                </span>
              ))}
              {activeActionChips.length > 6 && (
                <Badge variant="secondary" className="h-6 bg-surface-low text-ink-secondary font-mono text-[10px]">
                  +{activeActionChips.length - 6} more
                </Badge>
              )}
            </div>

            <Button
              type="button"
              variant="ghost"
              size="xs"
              className="text-xs text-ink-muted hover:text-ink ml-auto"
              onClick={() => {
                setSelectedActions([]);
                setActorId('ALL');
                setTargetType('ALL');
                setDateFrom('');
                setDateTo('');
                st.reset();
              }}
            >
              Reset filters
            </Button>
          </div>
        )}
      </div>

      <DataTable
        tableId="admin-audit-log"
        columns={columns}
        data={logsQ.data?.items ?? []}
        getRowId={(r) => r.id}
        server={st}
        total={logsQ.data?.total ?? 0}
        isLoading={logsQ.isPending}
        isFetching={logsQ.isFetching}
        error={logsQ.isError ? errorMessage(logsQ.error) : null}
        onRowClick={(r) => setSelected(r)}
        empty={
          <Empty className="py-12">
            <EmptyMedia><ScrollText className="w-8 h-8 text-ink-muted/50" /></EmptyMedia>
            <EmptyHeader>
              <EmptyTitle className="font-semibold text-ink text-sm">No Audit Records</EmptyTitle>
              <EmptyDescription className="text-xs text-ink-muted">
                No audit entries match the selected actions, actor, target, or dates.
              </EmptyDescription>
            </EmptyHeader>
          </Empty>
        }
      />

      {/* Row Detail Drawer — matches Custodian SlideOverDrawer */}
      <SlideOverDrawer
        isOpen={selected !== null}
        onClose={() => setSelected(null)}
        title={
          selected ? (
            <span className="flex flex-wrap items-center gap-2">
              <span>{actionLabel(selected.action)}</span>
              <Badge variant="secondary" className={cn('font-mono text-[10px]', actionBadgeClass(selected.action))}>
                {selected.action}
              </Badge>
            </span>
          ) : (
            'Audit Entry'
          )
        }
        subtitle={selected ? `${format(new Date(selected.occurred_at), 'yyyy-MM-dd HH:mm:ss')} · ${selected.id}` : undefined}
        width="sm:max-w-lg"
      >
        {selected && (
          <div className="space-y-4 text-xs">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 p-3.5 rounded-xl bg-surface-low border border-hairline">
              <div>
                <div className="text-[11px] uppercase font-semibold text-ink-muted">Actor</div>
                <div className="font-semibold text-ink mt-0.5">
                  {selected.actor_name ? `${selected.actor_name} (${selected.actor_role})` : 'System / Unauthenticated'}
                </div>
                {selected.actor_email && (
                  <div className="font-mono text-[11px] text-ink-muted mt-0.5">{selected.actor_email}</div>
                )}
              </div>
              <div>
                <div className="text-[11px] uppercase font-semibold text-ink-muted">Target</div>
                <div className="font-semibold text-ink mt-0.5">
                  {selected.target_type ? AUDIT_TARGET_LABEL[selected.target_type] ?? selected.target_type : '—'}
                  {selected.target_label ? ` · ${selected.target_label}` : ''}
                </div>
                {selected.target_id && (
                  <div className="font-mono text-[11px] text-ink-muted break-all mt-0.5">{selected.target_id}</div>
                )}
              </div>
              <div className="sm:col-span-2 pt-2 border-t border-hairline/70 flex items-center justify-between gap-2">
                <span className="text-[11px] uppercase font-semibold text-ink-muted">Category</span>
                <span className="font-medium text-ink">
                  {AUDIT_CATEGORIES.find((c) => c.id === AUDIT_ACTION_META[selected.action]?.category)?.label ?? 'General'}
                </span>
              </div>
            </div>

            <div className="space-y-1.5">
              <div className="text-[11px] font-mono font-bold uppercase tracking-wider text-ink-muted">Payload Details</div>
              <pre className="p-3.5 rounded-xl bg-surface-low border border-hairline font-mono text-[11px] text-ink overflow-x-auto whitespace-pre-wrap break-all">
                {JSON.stringify(selected.details ?? {}, null, 2)}
              </pre>
            </div>
          </div>
        )}
      </SlideOverDrawer>
      {/* PDF Row-Cap Choice Modal */}
      <Modal
        isOpen={pdfCapModalOpen}
        onClose={() => setPdfCapModalOpen(false)}
        title="PDF Export Limit Reached"
        subtitle={`PDF reports are capped at ${AUDIT_PDF_MAX_ROWS} entries to keep generation fast and readable.`}
        maxWidth="sm:max-w-md"
      >
        <div className="space-y-4 text-xs">
          <Alert className="py-2.5 px-3 bg-status-amber-bg/50 border-status-amber-dot/30">
            <AlertTriangle className="size-4 text-status-amber-text" />
            <AlertDescription className="text-xs text-status-amber-text">
              Your current filters match{' '}
              <span className="font-mono font-bold tabular-nums">{totalMatching.toLocaleString()}</span> audit records.
              Narrow the date range, actor, or actions to fit within {AUDIT_PDF_MAX_ROWS}, export only the latest{' '}
              {AUDIT_PDF_MAX_ROWS} entries as PDF, or export the full set as CSV.
            </AlertDescription>
          </Alert>

          <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2 pt-1">
            <Button type="button" variant="subtle" size="sm" onClick={() => setPdfCapModalOpen(false)}>
              Narrow Filters
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={exporting}
              onClick={() => {
                setPdfCapModalOpen(false);
                void handleExport();
              }}
              className="gap-1.5"
            >
              <Download className="size-3.5" />
              Export All as CSV
            </Button>
            <Button
              type="button"
              variant="primary"
              size="sm"
              disabled={exportingPdf}
              onClick={() => {
                setPdfCapModalOpen(false);
                void runPdfExport();
              }}
              className="gap-1.5"
            >
              <FileText className="size-3.5" />
              Export Latest {AUDIT_PDF_MAX_ROWS} as PDF
            </Button>
          </div>
        </div>
      </Modal>
    </div>
  );
};
