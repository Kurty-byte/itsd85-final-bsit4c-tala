import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ApiError, downloadBlob, errorMessage } from '@/lib/api';
import { copyText } from '@/lib/copy';
import { downloadCsvTemplate } from '@/lib/csv-templates';
import { useLab } from '@/lib/lab';
import { useCardTapped, useEnrollmentBound, useLiveSocket } from '@/lib/live';
import {
  useBindRfid,
  useCreateEnrollmentBatch,
  useDeleteEnrollmentBatch,
  useEnrollBatchSchedules,
  useEnrollmentBatch,
  useEnrollmentBatches,
  useKiosks,
  useSchedules,
  useUnbindRfid,
  useUpdateEnrollmentBatch,
  type ImportRowError,
} from '@/lib/queries';
import { EnrollmentSummary, formatEnrollmentSummary, type EnrollmentOutcome } from '@/components/app/enrollment-summary';
import { useNow } from '@/lib/useNow';
import { PageHeader } from '@/components/app/page-header';
import { Modal } from '@/components/app/modal';
import { ConfirmDialog, useDiscardGuard } from '@/components/app/confirm-dialog';
import { Tip } from '@/components/app/tip';
import { ImportErrorsTable } from '@/components/app/data-table';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Checkbox } from '@/components/ui/checkbox';
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '@/components/ui/empty';
import { Input } from '@/components/ui/input';
import { InputGroup, InputGroupAddon, InputGroupInput } from '@/components/ui/input-group';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Spinner } from '@/components/ui/spinner';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { toast } from 'sonner';
import type { EnrollmentBatchCreateResponse, EnrollmentBatchItem, EnrollmentBatchStatus } from '@/types/api';
import {
  Archive,
  ArrowLeft,
  CalendarPlus,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Copy,
  CreditCard,
  Download,
  Keyboard,
  Layers,
  Radio,
  RotateCcw,
  Search,
  SkipForward,
  Trash2,
  TriangleAlert,
  Upload,
  WifiOff,
} from 'lucide-react';

const BULK_TIMEOUT_MS = 180_000;

export const CustodianBulkEnrollmentPage: React.FC = () => {
  const [activeBatchId, setActiveBatchId] = useState<string | null>(null);
  const [recentCreated, setRecentCreated] = useState<EnrollmentBatchCreateResponse | null>(null);
  const [uploadOpen, setUploadOpen] = useState(false);

  if (activeBatchId) {
    return (
      <BulkScannerWorkspace
        batchId={activeBatchId}
        recentCreated={recentCreated?.batch.id === activeBatchId ? recentCreated : null}
        onDismissCreated={() => setRecentCreated(null)}
        onBack={() => { setActiveBatchId(null); setRecentCreated(null); }}
      />
    );
  }

  return (
    <BatchListView
      onOpen={(id) => setActiveBatchId(id)}
      onCreated={(res) => {
        setRecentCreated(res);
        setActiveBatchId(res.batch.id);
        setUploadOpen(false);
      }}
      uploadOpen={uploadOpen}
      setUploadOpen={setUploadOpen}
    />
  );
};

const BatchListView: React.FC<{
  onOpen: (id: string) => void;
  onCreated: (res: EnrollmentBatchCreateResponse) => void;
  uploadOpen: boolean;
  setUploadOpen: (o: boolean) => void;
}> = ({ onOpen, onCreated, uploadOpen, setUploadOpen }) => {
  const [statusTab, setStatusTab] = useState<EnrollmentBatchStatus>('ACTIVE');
  const batchesQ = useEnrollmentBatches({ status: statusTab, limit: 50 });
  const updateBatch = useUpdateEnrollmentBatch();
  const deleteBatch = useDeleteEnrollmentBatch();
  const [deleteId, setDeleteId] = useState<string | null>(null);

  const items = batchesQ.data?.items ?? [];

  return (
    <div className="space-y-6 max-w-7xl mx-auto font-sans">
      <PageHeader
        title="Bulk Student & Card Enrollment"
        description="Import a CSV class list, create or match student profiles, and tap physical RFID cards sequentially or via search."
        actions={
          <Button variant="primary" onClick={() => setUploadOpen(true)} className="text-xs gap-2">
            <Upload className="w-3.5 h-3.5" />
            New Bulk Batch (CSV)
          </Button>
        }
      />

      <Tabs value={statusTab} onValueChange={(v) => setStatusTab(v as EnrollmentBatchStatus)}>
        <TabsList className="bg-surface-low border border-hairline p-1">
          <TabsTrigger value="ACTIVE" className="text-xs">Active Batches</TabsTrigger>
          <TabsTrigger value="ARCHIVED" className="text-xs">Archived</TabsTrigger>
        </TabsList>
      </Tabs>

      {batchesQ.isPending ? (
        <div className="py-12 flex justify-center"><Spinner className="size-6 text-ink-muted" /></div>
      ) : batchesQ.isError ? (
        <Alert variant="destructive"><AlertDescription className="text-xs">{errorMessage(batchesQ.error)}</AlertDescription></Alert>
      ) : items.length === 0 ? (
        <Card className="border border-hairline">
          <Empty className="py-14">
            <EmptyMedia><Layers className="w-8 h-8 text-ink-muted/50" /></EmptyMedia>
            <EmptyHeader>
              <EmptyTitle className="text-sm font-semibold text-ink">
                {statusTab === 'ACTIVE' ? 'No active enrollment batches' : 'No archived batches'}
              </EmptyTitle>
              <EmptyDescription className="text-xs text-ink-muted">
                {statusTab === 'ACTIVE'
                  ? 'Upload a CSV file to create student accounts and start rapid card scanning.'
                  : 'Completed batches you archive appear here.'}
              </EmptyDescription>
            </EmptyHeader>
            {statusTab === 'ACTIVE' && (
              <Button variant="primary" size="sm" onClick={() => setUploadOpen(true)} className="text-xs gap-1.5">
                <Upload className="w-3.5 h-3.5" />
                Upload CSV Batch
              </Button>
            )}
          </Empty>
        </Card>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {items.map((b) => {
            const pct = b.total_count > 0 ? Math.round((b.enrolled_count / b.total_count) * 100) : 0;
            return (
              <Card key={b.id} className="p-4 border border-hairline space-y-3 flex flex-col justify-between">
                <div className="space-y-2">
                  <div className="flex items-start justify-between gap-2">
                    <Tip label={b.name}><h3 className="font-display font-semibold text-sm text-ink truncate">{b.name}</h3></Tip>
                    <Badge variant="secondary" className={pct === 100 ? 'bg-status-teal-bg text-status-teal-text font-mono' : 'bg-status-blue-bg text-status-blue-text font-mono'}>
                      {b.enrolled_count} / {b.total_count}
                    </Badge>
                  </div>
                  <div className="h-2 w-full rounded-full bg-surface-low overflow-hidden border border-hairline">
                    <div className="h-full bg-status-teal-dot transition-all" style={{ width: `${pct}%` }} />
                  </div>
                  <p className="text-[11px] text-ink-muted">
                    Created {new Date(b.created_at).toLocaleDateString()} · {pct}% cards bound
                  </p>
                </div>

                <div className="flex items-center justify-between gap-2 pt-2 border-t border-hairline">
                  <Button variant="primary" size="sm" onClick={() => onOpen(b.id)} className="text-xs gap-1.5 flex-1">
                    <CreditCard className="w-3.5 h-3.5" />
                    {b.enrolled_count < b.total_count ? 'Resume Scanning' : 'Open Batch'}
                  </Button>
                  <Tip label={b.status === 'ACTIVE' ? 'Archive batch' : 'Restore batch'}>
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    aria-label={b.status === 'ACTIVE' ? 'Archive batch' : 'Restore batch'}
                    onClick={() =>
                      updateBatch.mutate(
                        { id: b.id, status: b.status === 'ACTIVE' ? 'ARCHIVED' : 'ACTIVE' },
                        { onSuccess: () => toast.success(b.status === 'ACTIVE' ? 'Batch archived' : 'Batch restored') },
                      )
                    }
                  >
                    <Archive className="size-3.5" />
                  </Button>
                  </Tip>
                  <Tip label="Delete batch (keeps accounts and cards)">
                  <Button variant="ghost" size="icon-sm" aria-label="Delete batch metadata" onClick={() => setDeleteId(b.id)}>
                    <Trash2 className="size-3.5 text-status-red-text" />
                  </Button>
                  </Tip>
                </div>
              </Card>
            );
          })}
        </div>
      )}

      <UploadBatchModal open={uploadOpen} onClose={() => setUploadOpen(false)} onCreated={onCreated} />

      <ConfirmDialog
        open={deleteId !== null}
        onOpenChange={(o) => !o && setDeleteId(null)}
        title="Delete this enrollment batch?"
        description="Only the batch list is removed. All created student accounts and bound RFID cards remain intact."
        confirmLabel="Delete batch"
        destructive
        pending={deleteBatch.isPending}
        onConfirm={() => {
          if (!deleteId) return;
          deleteBatch.mutate(deleteId, {
            onSuccess: () => { toast.success('Batch deleted'); setDeleteId(null); },
            onError: (e) => toast.error(errorMessage(e)),
          });
        }}
      />
    </div>
  );
};

const UploadBatchModal: React.FC<{
  open: boolean;
  onClose: () => void;
  onCreated: (res: EnrollmentBatchCreateResponse) => void;
}> = ({ open, onClose, onCreated }) => {
  const createBatch = useCreateEnrollmentBatch();
  const schedulesQ = useSchedules({ limit: 200 });
  const fileRef = useRef<HTMLInputElement>(null);

  const [name, setName] = useState('');
  const [csv, setCsv] = useState('');
  const [fileName, setFileName] = useState('');
  const [selectedSchedules, setSelectedSchedules] = useState<string[]>([]);
  const [errors, setErrors] = useState<ImportRowError[]>([]);

  const close = () => {
    setName('');
    setCsv('');
    setFileName('');
    setSelectedSchedules([]);
    setErrors([]);
    onClose();
  };
  const guard = useDiscardGuard(!!(name || csv || selectedSchedules.length), close);

  const handleFile = async (f: File | undefined) => {
    if (!f) return;
    setFileName(f.name);
    if (!name.trim()) setName(f.name.replace(/\.csv$/i, ''));
    setErrors([]);
    setCsv(await f.text());
  };

  const toggleSchedule = (id: string) =>
    setSelectedSchedules((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));

  const submit = () => {
    createBatch.mutate(
      { csv, name: name.trim() || undefined, schedule_ids: selectedSchedules.length ? selectedSchedules : undefined },
      {
        onSuccess: (res) => {
          toast.success(`Batch ready: ${res.summary.created_count} created, ${res.summary.matched_count} matched`);
          onCreated(res);
        },
        onError: (err) => {
          if (err instanceof ApiError && err.code === 'IMPORT_INVALID') {
            setErrors((err.details.errors as ImportRowError[]) ?? []);
          } else {
            toast.error(errorMessage(err));
          }
        },
      },
    );
  };

  const schedules = schedulesQ.data?.items ?? [];

  return (
    <Modal
      isOpen={open}
      onClose={guard.requestClose}
      title="New Bulk Enrollment Batch"
      subtitle="Upload a CSV (First Name, Middle Name, Last Name, Suffix, Email, Student ID, optional Section & RFID UID). Existing students are matched automatically; a blank Email is generated for new accounts."
      maxWidth="sm:max-w-2xl"
    >
      {guard.dialog}
      <div className="space-y-4 text-xs">
        <div className="space-y-1.5">
          <Label htmlFor="batch-name" className="text-xs font-medium text-ink-secondary">Batch Name</Label>
          <Input id="batch-name" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. BSIT 3A Lab Roster" className="h-8 text-xs" />
        </div>

        <div className="flex items-center gap-2">
          <input ref={fileRef} type="file" accept=".csv,text/csv" className="hidden" onChange={(e) => handleFile(e.target.files?.[0])} />
          <Button type="button" variant="subtle" size="sm" className="gap-1.5 text-xs" onClick={() => fileRef.current?.click()}>
            <Upload className="w-3.5 h-3.5" /> Choose CSV File
          </Button>
          <span className="text-xs text-ink-muted truncate">{fileName || 'No file chosen'}</span>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="ml-auto gap-1.5 text-xs"
            onClick={() => downloadCsvTemplate('bulk_enrollment')}
          >
            <Download className="w-3.5 h-3.5" /> Template
          </Button>
        </div>

        {schedules.length > 0 && (
          <div className="space-y-1.5">
            <Label className="text-xs font-medium text-ink-secondary">Also enroll into class schedule(s) (optional)</Label>
            <div className="max-h-36 overflow-y-auto rounded-lg border border-hairline divide-y divide-hairline">
              {schedules.map((s) => (
                <label key={s.id} className="flex items-center gap-2.5 px-3 py-1.5 hover:bg-surface-low cursor-pointer">
                  <Checkbox checked={selectedSchedules.includes(s.id)} onCheckedChange={() => toggleSchedule(s.id)} />
                  <span className="font-medium text-ink">{s.subject_code} · {s.section}</span>
                  <span className="text-ink-muted ml-auto font-mono">{s.room_name} · {s.start_time.slice(0, 5)}</span>
                </label>
              ))}
            </div>
          </div>
        )}

        {errors.length > 0 && (
          <div className="space-y-2">
            <div className="text-xs font-semibold text-status-red-text">{errors.length} error(s) found. Nothing was imported.</div>
            <ImportErrorsTable errors={errors} />
          </div>
        )}

        <div className="flex justify-end gap-2 pt-2 border-t border-hairline">
          <Button type="button" variant="subtle" size="sm" onClick={guard.requestClose}>Cancel</Button>
          <Button type="button" variant="primary" size="sm" onClick={submit} disabled={!csv || createBatch.isPending}>
            {createBatch.isPending && <Spinner className="size-3.5 mr-1.5" />}
            Start Batch
          </Button>
        </div>
      </div>
    </Modal>
  );
};

const BulkScannerWorkspace: React.FC<{
  batchId: string;
  recentCreated: EnrollmentBatchCreateResponse | null;
  onDismissCreated: () => void;
  onBack: () => void;
}> = ({ batchId, recentCreated, onDismissCreated, onBack }) => {
  const { selectedLabId } = useLab();
  const kiosksQ = useKiosks();
  const kiosks = kiosksQ.data ?? [];
  const batchQ = useEnrollmentBatch(batchId);
  const schedulesQ = useSchedules({ limit: 200 });
  const enrollSchedules = useEnrollBatchSchedules();
  const bindRfid = useBindRfid();
  const unbindRfid = useUnbindRfid();
  const { connected, armEnrollListen } = useLiveSocket();
  const now = useNow(1000);

  const [filterTab, setFilterTab] = useState<'ALL' | 'PENDING' | 'ENROLLED'>('ALL');
  const [search, setSearch] = useState('');
  const [selectedUserId, setSelectedUserId] = useState<string | null>(null);
  const [wedgeUid, setWedgeUid] = useState('');
  const [scanError, setScanError] = useState<string | null>(null);
  const [replacePrompt, setReplacePrompt] = useState<{ userId: string; uid?: string } | null>(null);
  const [lastBound, setLastBound] = useState<{ userId: string; fullName: string } | null>(null);
  const [pickedKiosk, setPickedKiosk] = useState<string | null>(null);
  const [kioskArmedUntil, setKioskArmedUntil] = useState<number | null>(null);
  const [scheduleModalOpen, setScheduleModalOpen] = useState(false);
  const [pickedSchedules, setPickedSchedules] = useState<string[]>([]);
  const scheduleGuard = useDiscardGuard(pickedSchedules.length > 0, () => { setScheduleModalOpen(false); setPickedSchedules([]); });
  const [enrollOutcome, setEnrollOutcome] = useState<EnrollmentOutcome | null>(null);
  const wedgeInputRef = useRef<HTMLInputElement>(null);

  const batch = batchQ.data?.batch;
  const items = useMemo(() => batchQ.data?.items ?? [], [batchQ.data?.items]);

  // Default cursor to first pending student in CSV order, or first student if all enrolled.
  const firstPending = items.find((i) => !i.has_rfid);
  const currentItem: EnrollmentBatchItem | null =
    items.find((i) => i.user_id === selectedUserId) ?? firstPending ?? items[0] ?? null;

  const kioskId = pickedKiosk ?? (kiosks.find((k) => k.lab_id === selectedLabId) ?? kiosks[0])?.kiosk_id ?? null;
  const activeKiosk = kiosks.find((k) => k.kiosk_id === kioskId);
  const kioskListening = kioskArmedUntil !== null && now < kioskArmedUntil;
  const kioskSecondsLeft = kioskArmedUntil ? Math.max(0, Math.ceil((kioskArmedUntil - now) / 1000)) : 0;

  const advanceToNextPending = useCallback(
    (afterUserId: string) => {
      const idx = items.findIndex((i) => i.user_id === afterUserId);
      const after = items.slice(idx + 1).find((i) => !i.has_rfid && i.is_active);
      const wrap = items.slice(0, Math.max(0, idx)).find((i) => !i.has_rfid && i.is_active);
      const next = after ?? wrap ?? null;
      setSelectedUserId(next ? next.user_id : null);
      setReplacePrompt(null);
      setScanError(null);
    },
    [items],
  );

  // Sync kiosk ENROLL target whenever cursor or replace confirmation changes while listening.
  useEffect(() => {
    if (!kioskId || !kioskListening || !currentItem) return;
    armEnrollListen(kioskId, true, {
      mode: 'BULK',
      target_user_id: currentItem.user_id,
      replace: replacePrompt?.userId === currentItem.user_id,
    });
  }, [kioskId, kioskListening, currentItem, replacePrompt, armEnrollListen]);

  const stopKiosk = () => {
    if (kioskId) armEnrollListen(kioskId, false);
    setKioskArmedUntil(null);
  };

  useEffect(() => () => { if (kioskId && kioskArmedUntil) armEnrollListen(kioskId, false); }, [kioskId, kioskArmedUntil, armEnrollListen]);

  useEnrollmentBound(
    useCallback(
      (p) => {
        if (!kioskListening) return;
        setKioskArmedUntil(Date.now() + BULK_TIMEOUT_MS);
        setLastBound({ userId: p.user_id, fullName: p.full_name });
        toast.success(`Bound card to ${p.full_name}`);
        void batchQ.refetch();
        advanceToNextPending(p.user_id);
      },
      [kioskListening, batchQ, advanceToNextPending],
    ),
  );

  useCardTapped(
    useCallback(
      (p) => {
        if (!kioskListening || !currentItem) return;
        if (p.bound_to && p.bound_to.id !== currentItem.user_id) {
          setScanError(`Card is already bound to ${p.bound_to.full_name}. Scan a different card.`);
        } else if (currentItem.has_rfid) {
          setReplacePrompt({ userId: currentItem.user_id });
          setScanError(`${currentItem.full_name} already has a card. Confirm replacement, then tap again.`);
        }
      },
      [kioskListening, currentItem],
    ),
  );

  const handleWedgeSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!currentItem || !wedgeUid.trim()) return;
    const uid = wedgeUid.trim().toUpperCase();
    if (currentItem.has_rfid && replacePrompt?.userId !== currentItem.user_id) {
      setReplacePrompt({ userId: currentItem.user_id, uid });
      setScanError(`${currentItem.full_name} already has a card bound. Click "Confirm Replace" to overwrite it.`);
      return;
    }
    bindRfid.mutate(
      { id: currentItem.user_id, rfid_uid: uid },
      {
        onSuccess: (u) => {
          setLastBound({ userId: u.id, fullName: u.full_name });
          setWedgeUid('');
          toast.success(`Bound card to ${u.full_name}`);
          advanceToNextPending(u.id);
          wedgeInputRef.current?.focus();
        },
        onError: (err) => setScanError(errorMessage(err)),
      },
    );
  };

  const confirmReplaceWedge = () => {
    if (!replacePrompt?.uid) return;
    const { userId, uid } = replacePrompt;
    bindRfid.mutate(
      { id: userId, rfid_uid: uid },
      {
        onSuccess: (u) => {
          setLastBound({ userId: u.id, fullName: u.full_name });
          setWedgeUid('');
          toast.success(`Replaced card for ${u.full_name}`);
          advanceToNextPending(u.id);
        },
        onError: (err) => setScanError(errorMessage(err)),
      },
    );
  };

  const handleUndo = () => {
    if (!lastBound) return;
    const { userId, fullName } = lastBound;
    unbindRfid.mutate(userId, {
      onSuccess: () => {
        toast.success(`Unbound last card from ${fullName}`);
        setSelectedUserId(userId);
        setLastBound(null);
        setScanError(null);
      },
      onError: (err) => toast.error(errorMessage(err)),
    });
  };

  if (batchQ.isPending) return <div className="py-12 flex justify-center"><Spinner className="size-6" /></div>;
  if (batchQ.isError || !batch) {
    return (
      <div className="space-y-4">
        <Button variant="subtle" size="sm" onClick={onBack} className="gap-1.5 text-xs"><ArrowLeft className="size-3.5" /> Back</Button>
        <Alert variant="destructive"><AlertDescription className="text-xs">{errorMessage(batchQ.error)}</AlertDescription></Alert>
      </div>
    );
  }

  const pct = batch.total_count > 0 ? Math.round((batch.enrolled_count / batch.total_count) * 100) : 0;
  const qLower = search.trim().toLowerCase();
  const visibleItems = items.filter((i) => {
    if (filterTab === 'PENDING' && i.has_rfid) return false;
    if (filterTab === 'ENROLLED' && !i.has_rfid) return false;
    if (qLower && !`${i.full_name} ${i.student_id ?? ''} ${i.email}`.toLowerCase().includes(qLower)) return false;
    return true;
  });

  const currentIdx = currentItem ? items.findIndex((i) => i.user_id === currentItem.user_id) : -1;

  return (
    <div className="space-y-5 max-w-7xl mx-auto font-sans">
      <PageHeader
        title={batch.name}
        description={`${batch.enrolled_count} of ${batch.total_count} enrolled (${pct}%)`}
        actions={
          <div className="flex items-center gap-2">
            <Button variant="subtle" onClick={() => setScheduleModalOpen(true)} className="text-xs gap-2">
              <CalendarPlus className="w-3.5 h-3.5" />
              Enroll in Class
            </Button>
            <Button variant="subtle" onClick={onBack} className="text-xs gap-2">
              <ArrowLeft className="w-3.5 h-3.5" />
              All Batches
            </Button>
          </div>
        }
      />

      {/* Progress Bar */}
      <div className="h-2.5 w-full rounded-full bg-surface-low border border-hairline overflow-hidden">
        <div className="h-full bg-status-teal-dot transition-all duration-300" style={{ width: `${pct}%` }} />
      </div>

      {/* One-time temporary passwords banner */}
      {recentCreated && recentCreated.created.length > 0 && (
        <Alert className="bg-status-amber-bg/60 border-status-amber-dot/40 text-xs">
          <AlertDescription className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <span className="font-semibold text-ink">{recentCreated.created.length} new student account(s) created.</span>{' '}
              Download or copy their one-time temporary passwords before leaving.
            </div>
            <div className="flex items-center gap-2">
              <Button
                type="button"
                variant="subtle"
                size="xs"
                className="gap-1"
                onClick={() => copyText(recentCreated.created.map((c) => `${c.email}\t${c.temporary_password}`).join('\n'), 'Passwords copied')}
              >
                <Copy className="size-3" /> Copy
              </Button>
              <Button
                type="button"
                variant="primary"
                size="xs"
                className="gap-1"
                onClick={() =>
                  downloadBlob(
                    new Blob(
                      [`email,student_id,full_name,temporary_password\n${recentCreated.created.map((c) => `${c.email},${c.student_id ?? ''},"${c.full_name}",${c.temporary_password}`).join('\n')}\n`],
                      { type: 'text/csv;charset=utf-8;' },
                    ),
                    `${batch.name.replace(/\s+/g, '_')}_passwords.csv`,
                  )
                }
              >
                <Download className="size-3" /> Download Passwords CSV
              </Button>
              <Button type="button" variant="ghost" size="xs" onClick={onDismissCreated}>Dismiss</Button>
            </div>
          </AlertDescription>
        </Alert>
      )}

      {/* 1-Click Undo Bar */}
      {lastBound && (
        <div className="px-4 py-2.5 rounded-xl bg-status-teal-bg/60 border border-status-teal-dot/30 flex items-center justify-between gap-3 text-xs">
          <div className="flex items-center gap-2 text-status-teal-text font-medium">
            <CheckCircle2 className="size-4 shrink-0" />
            <span>Bound card to <strong>{lastBound.fullName}</strong></span>
          </div>
          <Button type="button" variant="subtle" size="xs" onClick={handleUndo} disabled={unbindRfid.isPending} className="gap-1">
            <RotateCcw className="size-3" /> Undo last scan
          </Button>
        </div>
      )}

      {enrollOutcome && <EnrollmentSummary outcome={enrollOutcome} onDismiss={() => setEnrollOutcome(null)} />}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        {/* Left: Active Student Spotlight + Scanner */}
        <div className="lg:col-span-5 space-y-4">
          {currentItem ? (
            <Card className="p-5 border border-hairline space-y-4">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="text-[11px] font-mono uppercase tracking-wider text-ink-muted">
                    Queue #{currentItem.position} of {items.length}
                  </div>
                  <h2 className="font-display font-bold text-lg text-ink mt-0.5">{currentItem.full_name}</h2>
                  <div className="text-xs font-mono text-ink-secondary">
                    {currentItem.student_id ?? 'No ID'} · {currentItem.email}
                  </div>
                </div>
                {currentItem.has_rfid ? (
                  <Badge variant="secondary" className="bg-status-teal-bg text-status-teal-text">Card Bound</Badge>
                ) : (
                  <Badge variant="secondary" className="bg-status-amber-bg text-status-amber-text">Pending Card</Badge>
                )}
              </div>

              <div className="flex items-center gap-2">
                <Button
                  type="button"
                  variant="subtle"
                  size="sm"
                  disabled={currentIdx <= 0}
                  onClick={() => { setSelectedUserId(items[currentIdx - 1].user_id); setScanError(null); setReplacePrompt(null); }}
                  className="gap-1 text-xs"
                >
                  <ChevronLeft className="size-3.5" /> Prev
                </Button>
                <Button
                  type="button"
                  variant="subtle"
                  size="sm"
                  onClick={() => advanceToNextPending(currentItem.user_id)}
                  className="gap-1 text-xs flex-1"
                >
                  <SkipForward className="size-3.5" /> Skip to Next Pending
                </Button>
                <Button
                  type="button"
                  variant="subtle"
                  size="sm"
                  disabled={currentIdx < 0 || currentIdx >= items.length - 1}
                  onClick={() => { setSelectedUserId(items[currentIdx + 1].user_id); setScanError(null); setReplacePrompt(null); }}
                  className="gap-1 text-xs"
                >
                  Next <ChevronRight className="size-3.5" />
                </Button>
              </div>

              {/* USB Wedge Scanner */}
              <form onSubmit={handleWedgeSubmit} className="space-y-2 pt-3 border-t border-hairline">
                <Label htmlFor="bulk-wedge" className="text-xs font-medium text-ink-secondary flex items-center gap-1.5">
                  <Keyboard className="size-3.5" /> USB Wedge / Manual UID (press Enter)
                </Label>
                <div className="flex gap-2">
                  <Input
                    ref={wedgeInputRef}
                    id="bulk-wedge"
                    autoFocus
                    value={wedgeUid}
                    onChange={(e) => { setWedgeUid(e.target.value.toUpperCase()); setScanError(null); }}
                    placeholder="Scan or type UID (e.g. 04A1B2C3)"
                    className="h-9 font-mono tracking-wider text-xs"
                  />
                  <Button type="submit" variant="primary" size="sm" disabled={!wedgeUid.trim() || bindRfid.isPending}>
                    Bind
                  </Button>
                </div>
              </form>

              {/* Continuous Kiosk ENROLL */}
              <div className="space-y-2.5 pt-3 border-t border-hairline">
                <div className="flex items-center justify-between">
                  <Label className="text-xs font-medium text-ink-secondary flex items-center gap-1.5">
                    <Radio className="size-3.5 text-action" /> Continuous Kiosk ENROLL (180 s sliding)
                  </Label>
                  {kioskListening && (
                    <Badge variant="secondary" className="bg-status-blue-bg text-status-blue-text font-mono text-[11px]">
                      {kioskSecondsLeft}s left
                    </Badge>
                  )}
                </div>
                <div className="flex gap-2">
                  <div className="flex-1 min-w-0">
                    <Tip label={kioskListening ? 'Stop enrollment mode to change the kiosk' : undefined} wrap className="w-full">
                    <Select value={kioskId ?? ''} onValueChange={(v) => !kioskListening && setPickedKiosk(v)} disabled={kioskListening || kiosks.length === 0}>
                      <SelectTrigger className="w-full h-8 text-xs bg-surface border-outline">
                        <SelectValue placeholder="No kiosks registered" />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectGroup>
                          {kiosks.map((k) => (
                            <SelectItem key={k.kiosk_id} value={k.kiosk_id}>
                              {k.name} · {k.room_name ?? 'Unassigned'} · {k.online ? 'Online' : 'Offline'}
                            </SelectItem>
                          ))}
                        </SelectGroup>
                      </SelectContent>
                    </Select>
                    </Tip>
                  </div>
                  {kioskListening ? (
                    <Button type="button" variant="subtle" size="sm" onClick={stopKiosk}>Stop</Button>
                  ) : (
                    <Tip label={!kioskId ? 'Register a kiosk first' : !connected ? 'Live connection offline. Wait for it to reconnect.' : undefined} wrap>
                    <Button
                      type="button"
                      variant="primary"
                      size="sm"
                      disabled={!kioskId || !connected}
                      onClick={() => {
                        if (!kioskId) return;
                        armEnrollListen(kioskId, true, { mode: 'BULK', target_user_id: currentItem.user_id });
                        setKioskArmedUntil(Date.now() + BULK_TIMEOUT_MS);
                      }}
                    >
                      Start Kiosk
                    </Button>
                    </Tip>
                  )}
                </div>
                {!connected && (
                  <p className="text-[11px] text-status-red-text flex items-center gap-1"><WifiOff className="size-3" /> WebSocket disconnected</p>
                )}
                {kioskListening && activeKiosk && (
                  <p className="text-[11px] text-ink-muted flex items-center gap-1">
                    <TriangleAlert className="size-3 text-status-amber-dot shrink-0" />
                    Tap cards on <strong>{activeKiosk.name}</strong>. Valid taps bind &amp; advance automatically.
                  </p>
                )}
              </div>

              {scanError && (
                <Alert variant="destructive" className="py-2 px-3">
                  <AlertDescription className="text-xs flex items-center justify-between gap-2">
                    <span>{scanError}</span>
                    {replacePrompt?.uid && (
                      <Button type="button" variant="danger" size="xs" onClick={confirmReplaceWedge}>
                        Confirm Replace
                      </Button>
                    )}
                  </AlertDescription>
                </Alert>
              )}
            </Card>
          ) : (
            <Card className="p-6 text-center border border-hairline">
              <CheckCircle2 className="size-8 text-status-teal-dot mx-auto mb-2" />
              <div className="font-semibold text-sm text-ink">All students in this batch have cards bound!</div>
            </Card>
          )}
        </div>

        {/* Right: Searchable Ordered CSV Queue */}
        <div className="lg:col-span-7">
          <Card className="border border-hairline overflow-hidden">
            <div className="p-3.5 border-b border-hairline flex flex-wrap items-center justify-between gap-3 bg-surface-low/40">
              <Tabs value={filterTab} onValueChange={(v) => setFilterTab(v as 'ALL' | 'PENDING' | 'ENROLLED')}>
                <TabsList className="bg-surface border border-hairline p-0.5 h-8">
                  <TabsTrigger value="ALL" className="text-xs h-7">All ({items.length})</TabsTrigger>
                  <TabsTrigger value="PENDING" className="text-xs h-7">Pending ({items.filter((i) => !i.has_rfid).length})</TabsTrigger>
                  <TabsTrigger value="ENROLLED" className="text-xs h-7">Enrolled ({items.filter((i) => i.has_rfid).length})</TabsTrigger>
                </TabsList>
              </Tabs>

              <InputGroup className="bg-surface border-outline h-8 w-56">
                <InputGroupAddon align="inline-start"><Search className="w-3.5 h-3.5 text-ink-muted" /></InputGroupAddon>
                <InputGroupInput
                  type="text"
                  placeholder="Jump to student..."
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  className="text-xs"
                />
              </InputGroup>
            </div>

            <div className="max-h-[520px] overflow-y-auto divide-y divide-hairline">
              {visibleItems.map((item) => {
                const isSelected = currentItem?.user_id === item.user_id;
                return (
                  <button
                    key={item.user_id}
                    type="button"
                    onClick={() => { setSelectedUserId(item.user_id); setScanError(null); setReplacePrompt(null); }}
                    className={`w-full px-4 py-2.5 flex items-center justify-between gap-3 text-left transition-colors cursor-pointer ${
                      isSelected ? 'bg-navy-tint' : 'hover:bg-surface-low'
                    }`}
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <span className="font-mono text-[11px] text-ink-muted w-7 shrink-0">#{item.position}</span>
                      <div className="min-w-0">
                        <div className="text-xs font-semibold text-ink truncate">{item.full_name}</div>
                        <div className="text-[11px] font-mono text-ink-muted truncate">{item.student_id ?? 'No ID'} · {item.email}</div>
                      </div>
                    </div>
                    {item.has_rfid ? (
                      <Badge variant="secondary" className="bg-status-teal-bg text-status-teal-text text-[11px]">Enrolled</Badge>
                    ) : (
                      <Badge variant="secondary" className="bg-status-amber-bg text-status-amber-text text-[11px]">Pending</Badge>
                    )}
                  </button>
                );
              })}
              {visibleItems.length === 0 && (
                <div className="py-10 text-center text-xs text-ink-muted">No matching students in this view.</div>
              )}
            </div>
          </Card>
        </div>
      </div>

      {/* Enroll batch into class schedules modal */}
      <Modal
        isOpen={scheduleModalOpen}
        onClose={scheduleGuard.requestClose}
        title="Enroll Batch in Class Schedule(s)"
        subtitle="Adds all active students in this batch to the selected class rosters."
        maxWidth="sm:max-w-lg"
      >
        {scheduleGuard.dialog}
        <div className="space-y-4 text-xs">
          <div className="max-h-60 overflow-y-auto rounded-lg border border-hairline divide-y divide-hairline">
            {(schedulesQ.data?.items ?? []).map((s) => (
              <label key={s.id} className="flex items-center gap-2.5 px-3 py-2 hover:bg-surface-low cursor-pointer">
                <Checkbox
                  checked={pickedSchedules.includes(s.id)}
                  onCheckedChange={() =>
                    setPickedSchedules((prev) => (prev.includes(s.id) ? prev.filter((x) => x !== s.id) : [...prev, s.id]))
                  }
                />
                <span className="font-medium text-ink">{s.subject_code} · {s.section}</span>
                <span className="text-ink-muted ml-auto font-mono">{s.room_name} · {s.start_time.slice(0, 5)}</span>
              </label>
            ))}
          </div>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="subtle" size="sm" onClick={scheduleGuard.requestClose}>Cancel</Button>
            <Button
              type="button"
              variant="primary"
              size="sm"
              disabled={!pickedSchedules.length || enrollSchedules.isPending}
              onClick={() =>
                enrollSchedules.mutate(
                  { id: batchId, schedule_ids: pickedSchedules },
                  {
                    onSuccess: (r) => {
                      const summary: EnrollmentOutcome = {
                        enrolled: r.enrolled_count,
                        skippedAlready: r.details.skipped_already_enrolled.map((s) => ({
                          label: s.student_id ? `${s.full_name} (${s.student_id})` : s.full_name,
                        })),
                        skippedInactive: r.details.skipped_inactive.map((s) => ({
                          label: s.student_id ? `${s.full_name} (${s.student_id})` : s.full_name,
                        })),
                        failedNotFound: [],
                      };
                      toast.success(formatEnrollmentSummary(summary));
                      setEnrollOutcome(summary);
                      setScheduleModalOpen(false);
                      setPickedSchedules([]);
                    },
                    onError: (e) => toast.error(errorMessage(e)),
                  },
                )
              }
            >
              Enroll Students
            </Button>
          </div>
        </div>
      </Modal>
    </div>
  );
};
