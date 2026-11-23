import React, { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { InputGroup, InputGroupAddon, InputGroupInput } from '@/components/ui/input-group';
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { api, errorMessage } from '@/lib/api';
import { useSchedules } from '@/lib/queries';
import type { Page, RosterStudent, Schedule } from '@/types/api';
import { ClipboardPaste, Copy, Plus, Search, X } from 'lucide-react';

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
  /** GET /users is custodian-only; instructors can only remove students. */
  canSearch?: boolean;
  disabled?: boolean;
  /** A class always keeps at least one student, so the last one cannot be removed. */
  keepOne?: boolean;
  excludeScheduleId?: string;
}

/** Builds a class list: search by name or ID, paste a column of student IDs, or copy another class. */
export const StudentPicker: React.FC<Props> = ({ value, onChange, canSearch = true, disabled, keepOne, excludeScheduleId }) => {
  const [query, setQuery] = useState('');
  const [debounced, setDebounced] = useState('');
  const [pasteOpen, setPasteOpen] = useState(false);
  const [pasted, setPasted] = useState('');
  const [copyFrom, setCopyFrom] = useState('');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const schedules = useSchedules({});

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

  const addPasted = async () => {
    const ids = [...new Set(pasted.split(/[\s,;]+/).filter(Boolean))].slice(0, 200);
    if (!ids.length) return;
    setBusy(true);
    setNotice(null);
    try {
      const found = (await api<Page<RosterStudent>>('GET', `/api/v1/students?limit=200&student_ids=${encodeURIComponent(ids.join(','))}`)).items;
      const foundIds = new Set(found.map((u) => u.student_id));
      const missing = ids.filter((id) => !foundIds.has(id));
      merge(found.map(toStudent));
      setPasted(missing.join('\n')); // leave only what did not match, so it can be fixed and retried
      setNotice(missing.length ? `Added ${found.length}. Not found or inactive: ${missing.join(', ')}` : `Added ${found.length} student${found.length === 1 ? '' : 's'}.`);
      if (!missing.length) setPasteOpen(false);
    } catch (e) {
      setNotice(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const copyClass = async () => {
    setBusy(true);
    setNotice(null);
    try {
      const source = await api<RosterStudent[]>('GET', `/api/v1/class-schedules/${copyFrom}/roster`);
      merge(source);
      setCopyFrom('');
      setNotice(`Added ${source.filter((s) => !has(s.id)).length} student(s) from that class.`);
    } catch (e) {
      setNotice(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const blocked = disabled || busy;

  return (
    <div className="space-y-4 text-xs">
      {canSearch ? (
        <div className="space-y-2">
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

          <div className="space-y-2">
            <Button type="button" variant="ghost" size="sm" className="text-xs gap-1.5 -ml-2" aria-expanded={pasteOpen} onClick={() => setPasteOpen((o) => !o)}>
              <ClipboardPaste className="w-3 h-3" />
              Paste student IDs
            </Button>
            {pasteOpen && (
              <div className="space-y-2">
                <Textarea value={pasted} onChange={(e) => setPasted(e.target.value)} rows={4} placeholder={'One ID per line, or separated by commas\n2021-0001\n2021-0002'} aria-label="Student IDs" className="text-xs font-mono bg-surface border-outline" />
                <Button type="button" variant="subtle" size="sm" className="text-xs" disabled={blocked || !pasted.trim()} onClick={addPasted}>
                  Add pasted students
                </Button>
              </div>
            )}
          </div>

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
        <p className="text-ink-muted">Ask the lab custodian to add students to this class. You can remove students here.</p>
      )}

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
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  aria-label={`Remove ${u.full_name}`}
                  title={keepOne && members.length === 1 ? 'A class needs at least one student' : undefined}
                  disabled={blocked || (keepOne && members.length === 1)}
                  onClick={() => onChange(value.filter((m) => m.id !== u.id))}
                >
                  <X className="size-3.5" />
                </Button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
};
