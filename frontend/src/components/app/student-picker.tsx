import React, { useEffect, useRef, useState } from 'react';
import { Tip } from '@/components/app/tip';
import { useQuery } from '@tanstack/react-query';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { InputGroup, InputGroupAddon, InputGroupInput } from '@/components/ui/input-group';
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { api, errorMessage } from '@/lib/api';
import { downloadCsvTemplate } from '@/lib/csv-templates';
import { useResolveStudents, useSchedules } from '@/lib/queries';
import { EnrollmentSummary, formatEnrollmentSummary, type EnrollmentOutcome } from './enrollment-summary';
import { toast } from 'sonner';
import type { Page, RosterStudent, Schedule } from '@/types/api';
import { ClipboardPaste, Copy, Download, Plus, Search, Upload, X } from 'lucide-react';

const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const labelOf = (s: Schedule) => `${s.subject_code}${s.section ? ` ${s.section}` : ''} · ${DAYS[s.day_of_week]} ${s.start_time.slice(0, 5)} (${s.roster_size})`;
const toStudent = (u: RosterStudent): RosterStudent => ({
  id: u.id,
  f_name: u.f_name,
  m_name: u.m_name,
  l_name: u.l_name,
  suffix: u.suffix,
  full_name: u.full_name,
  student_id: u.student_id,
  email: u.email,
});

interface Props {
  value: RosterStudent[];
  onChange: (next: RosterStudent[]) => void;
  canSearch?: boolean;
  disabled?: boolean;
  /** A class always keeps at least one student, so the last one cannot be removed. */
  keepOne?: boolean;
  excludeScheduleId?: string;
}

/** Builds a class list: search by name or ID, upload a CSV, paste student IDs, or copy another class. */
export const StudentPicker: React.FC<Props> = ({ value, onChange, canSearch = true, disabled, keepOne, excludeScheduleId }) => {
  const [query, setQuery] = useState('');
  const [debounced, setDebounced] = useState('');
  const [pasteOpen, setPasteOpen] = useState(false);
  const [pasted, setPasted] = useState('');
  const [copyFrom, setCopyFrom] = useState('');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [outcome, setOutcome] = useState<EnrollmentOutcome | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const schedules = useSchedules({});
  const resolveStudents = useResolveStudents();

  useEffect(() => {
    const t = setTimeout(() => setDebounced(query.trim()), 300);
    return () => clearTimeout(t);
  }, [query]);

  const search = useQuery({
    queryKey: ['student-picker-search', debounced],
    queryFn: () => api<Page<RosterStudent>>('GET', `/api/v1/students?q=${encodeURIComponent(debounced)}&limit=8`),
    enabled: canSearch && debounced !== '',
  });

  const members = [...value].sort((a, b) => a.l_name.localeCompare(b.l_name) || a.f_name.localeCompare(b.f_name));
  const has = (id: string) => value.some((m) => m.id === id);
  const suggestions = (search.data?.items ?? []).filter((u) => !has(u.id));
  const others = (schedules.data?.items ?? []).filter((s) => s.id !== excludeScheduleId && s.roster_size > 0);
  const merge = (add: RosterStudent[]) => onChange([...value, ...add.filter((s, i) => !has(s.id) && add.findIndex((x) => x.id === s.id) === i)]);

  const applyResolved = (res: Awaited<ReturnType<typeof resolveStudents.mutateAsync>>) => {
    const newlyAdded = res.matched.filter((s) => !has(s.id));
    const already = res.matched.filter((s) => has(s.id));
    if (newlyAdded.length) merge(newlyAdded.map(toStudent));

    const summary: EnrollmentOutcome = {
      enrolled: newlyAdded.length,
      skippedAlready: already.map((s) => ({ label: s.student_id ? `${s.full_name} (${s.student_id})` : s.full_name })),
      skippedInactive: res.skipped_inactive.map((s) => ({ label: s.student_id ? `${s.full_name} (${s.student_id})` : s.full_name })),
      failedNotFound: res.failed_not_found,
    };
    setOutcome(summary);
    setNotice(null);
    const msg = formatEnrollmentSummary(summary);
    if (summary.enrolled === 0 && summary.failedNotFound.length > 0) {
      toast.error(msg);
    } else if (summary.failedNotFound.length > 0 || summary.skippedInactive.length > 0) {
      toast.warning(msg);
    } else {
      toast.success(msg);
    }
    return summary;
  };

  const addPasted = async () => {
    const ids = [...new Set(pasted.split(/[\s,;]+/).filter(Boolean))].slice(0, 500);
    if (!ids.length) return;
    setBusy(true);
    setNotice(null);
    try {
      const res = await resolveStudents.mutateAsync({ identifiers: ids });
      const summary = applyResolved(res);
      setPasted(summary.failedNotFound.join('\n'));
      if (!summary.failedNotFound.length) setPasteOpen(false);
    } catch (e) {
      setNotice(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const handleCsvUpload = async (file: File | undefined) => {
    if (!file) return;
    setBusy(true);
    setNotice(null);
    try {
      const csv = await file.text();
      const res = await resolveStudents.mutateAsync({ csv });
      applyResolved(res);
    } catch (e) {
      setNotice(errorMessage(e));
      toast.error(errorMessage(e));
    } finally {
      setBusy(false);
      if (fileRef.current) fileRef.current.value = '';
    }
  };

  const copyClass = async () => {
    setBusy(true);
    setNotice(null);
    try {
      const source = await api<RosterStudent[]>('GET', `/api/v1/class-schedules/${copyFrom}/roster`);
      const addedCount = source.filter((s) => !has(s.id)).length;
      merge(source);
      setCopyFrom('');
      setOutcome(null);
      setNotice(`Added ${addedCount} student(s) from that class.`);
    } catch (e) {
      setNotice(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const blocked = disabled || busy || resolveStudents.isPending;

  return (
    <div className="space-y-4 text-xs">
      {canSearch ? (
        <div className="space-y-2.5">
          <label htmlFor="picker-search" className="block font-semibold text-ink-secondary">Add students</label>
          <InputGroup className="bg-surface border-outline h-8">
            <InputGroupAddon align="inline-start">
              <Search className="w-3.5 h-3.5 text-ink-muted" />
            </InputGroupAddon>
            <InputGroupInput id="picker-search" type="text" placeholder="Search name or student ID..." value={query} onChange={(e) => setQuery(e.target.value)} className="text-xs text-ink placeholder:text-ink-muted" />
          </InputGroup>
          {search.isError && <p className="text-status-red-text">{errorMessage(search.error)}</p>}
          {debounced && search.isSuccess && suggestions.length === 0 && <p className="text-ink-muted">No matching students outside this class.</p>}
          {suggestions.length > 0 && (
            <ul className="rounded-lg border border-hairline divide-y divide-hairline">
              {suggestions.map((u) => (
                <li key={u.id} className="flex items-center justify-between gap-2 px-3 py-2">
                  <span className="truncate">
                    <span className="font-medium text-ink">{u.full_name}</span> <span className="font-mono text-ink-muted">{u.student_id}</span>
                  </span>
                  <Button type="button" variant="subtle" size="sm" className="text-xs gap-1" aria-label={`Add ${u.full_name}`} disabled={blocked} onClick={() => merge([toStudent(u)])}>
                    <Plus className="w-3 h-3" />
                    Add
                  </Button>
                </li>
              ))}
            </ul>
          )}

          <div className="flex flex-wrap items-center gap-1.5">
            <input ref={fileRef} type="file" accept=".csv,text/csv" className="hidden" onChange={(e) => handleCsvUpload(e.target.files?.[0])} />
            <Button type="button" variant="subtle" size="sm" className="text-xs gap-1.5" disabled={blocked} onClick={() => fileRef.current?.click()}>
              <Upload className="w-3 h-3" />
              Upload CSV
            </Button>
            <Button type="button" variant="ghost" size="sm" className="text-xs gap-1" onClick={() => downloadCsvTemplate('schedule_roster')}>
              <Download className="w-3 h-3" />
              Template
            </Button>
            <Button type="button" variant="ghost" size="sm" className="text-xs gap-1.5" aria-expanded={pasteOpen} onClick={() => setPasteOpen((o) => !o)}>
              <ClipboardPaste className="w-3 h-3" />
              Paste student IDs
            </Button>
          </div>

          {pasteOpen && (
            <div className="space-y-2">
              <Textarea value={pasted} onChange={(e) => setPasted(e.target.value)} rows={4} placeholder={'One ID or email per line, or separated by commas\n202600101\n202600102'} aria-label="Student IDs" className="text-xs font-mono bg-surface border-outline" />
              <Button type="button" variant="subtle" size="sm" className="text-xs" disabled={blocked || !pasted.trim()} onClick={addPasted}>
                Add pasted students
              </Button>
            </div>
          )}

          {others.length > 0 && (
            <div className="space-y-2">
              <label className="block font-semibold text-ink-secondary">Copy students from another class</label>
              <div className="flex items-center gap-2">
                <div className="flex-1 min-w-0">
                  <Select value={copyFrom} items={others.map((s) => ({ value: s.id, label: labelOf(s) }))} onValueChange={(v) => setCopyFrom(v ?? '')}>
                    <SelectTrigger className="w-full text-xs h-8 bg-surface border-outline text-ink">
                      <SelectValue placeholder="Choose a class" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectGroup>
                        {others.map((s) => (
                          <SelectItem key={s.id} value={s.id}>{labelOf(s)}</SelectItem>
                        ))}
                      </SelectGroup>
                    </SelectContent>
                  </Select>
                </div>
                <Button type="button" variant="subtle" size="sm" className="text-xs gap-1.5" disabled={blocked || !copyFrom} onClick={copyClass}>
                  <Copy className="w-3 h-3" />
                  Add
                </Button>
              </div>
            </div>
          )}
        </div>
      ) : (
        <p className="text-ink-muted">This schedule belongs to an archived semester and is read-only.</p>
      )}

      {outcome && <EnrollmentSummary outcome={outcome} onDismiss={() => setOutcome(null)} />}
      {notice && <p role="status" className="text-ink-secondary">{notice}</p>}

      <div className="space-y-2">
        <div className="font-semibold text-ink-secondary">Students in this class ({members.length})</div>
        {members.length === 0 ? (
          <p className="text-ink-muted italic">No one yet. A class needs at least one student; nobody else can tap in.</p>
        ) : (
          <ul className="rounded-lg border border-hairline divide-y divide-hairline max-h-80 overflow-y-auto">
            {members.map((u) => (
              <li key={u.id} className="flex items-center justify-between gap-2 px-3 py-2">
                <span className="truncate">
                  <span className="font-medium text-ink">{u.full_name}</span> <span className="font-mono text-ink-muted">{u.student_id}</span>
                </span>
                {canSearch && (
                  <Tip label={keepOne && members.length === 1 ? 'A class needs at least one student' : 'Remove from list'} wrap={keepOne && members.length === 1}>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    aria-label={`Remove ${u.full_name}`}
                    disabled={blocked || (keepOne && members.length === 1)}
                    onClick={() => onChange(value.filter((m) => m.id !== u.id))}
                  >
                    <X className="size-3.5" />
                  </Button>
                  </Tip>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
};
