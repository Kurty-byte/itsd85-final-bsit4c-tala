import React, { useState, useEffect, useRef } from 'react';
import { useSmartLabStore } from '../../store/useSmartLabStore';
import { Button } from '@/components/ui/button';
import { Modal } from '@/components/app/modal';
import { Card } from '@/components/ui/card';
import { TablePagination } from '@/components/app/table-pagination';
import { usePagination } from '../../lib/usePagination';
import {
  Table,
  TableHeader,
  TableBody,
  TableHead,
  TableRow,
  TableCell,
} from '../../components/ui/table';
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
} from '../../components/ui/input-group';
import {
  Tabs,
  TabsList,
  TabsTrigger,
  TabsContent,
} from '../../components/ui/tabs';
import { Alert, AlertDescription } from '../../components/ui/alert';
import { toast } from 'sonner';
import type { User } from '../../types/domain';
import { normalizeRfidUid, computeRfidHash } from '../../lib/crypto';
import {
  CreditCard,
  Keyboard,
  CheckCircle2,
  Search,
  Check,
  ShieldCheck,
  UserCheck,
  KeyRound,
  Radio,
} from 'lucide-react';

export const CustodianRfidPage: React.FC = () => {
  const { state, enrollStudentRfid } = useSmartLabStore();

  const [searchQuery, setSearchQuery] = useState('');
  const [selectedStudent, setSelectedStudent] = useState<User | null>(null);
  const [isEnrollModalOpen, setIsEnrollModalOpen] = useState(false);
  const [enrollMode, setEnrollMode] = useState<'keyboard' | 'kiosk'>('keyboard');
  const [manualUid, setManualUid] = useState('');
  const [hashPreview, setHashPreview] = useState<string>('');
  const [actionSuccess, setActionSuccess] = useState<string | null>(null);
  const [isListeningForTap, setIsListeningForTap] = useState(false);

  const students = state.users.filter((u) => u.role === 'STUDENT');

  // Page size 10; search changes reset to page 1
  const changeSearch = (q: string) => { setSearchQuery(q); setPage(1); };

  const filteredStudents = students.filter((s) => {
    if (!searchQuery) return true;
    const q = searchQuery.toLowerCase();
    const matchName = s.full_name.toLowerCase().includes(q);
    const matchId = s.student_id?.toLowerCase().includes(q);
    const matchUid = s.rfid_uid_hash?.toLowerCase().includes(q);
    return matchName || matchId || matchUid;
  });

  const { page, setPage, pageItems, totalPages, total, from, to, pageSize, setPageSize } = usePagination(filteredStudents, 10);

  const handleManualUidChange = (val: string) => {
    const upper = val.toUpperCase();
    setManualUid(upper);
    if (!upper) {
      setHashPreview('');
    } else {
      const norm = normalizeRfidUid(upper);
      computeRfidHash(norm).then(setHashPreview);
    }
  };

  // Track kiosk tap events asynchronously
  const lastTapRef = useRef<number | undefined>(state.lastTapRecord?.timestampMs);
  useEffect(() => {
    if (!isListeningForTap || !state.lastTapRecord) return;

    if (state.lastTapRecord.timestampMs !== lastTapRef.current) {
      lastTapRef.current = state.lastTapRecord.timestampMs;
      const capturedUid = state.lastTapRecord.rfidUid;

      const timer = setTimeout(() => {
        setManualUid(capturedUid);
        computeRfidHash(capturedUid).then(setHashPreview);
        setIsListeningForTap(false);
        setEnrollMode('keyboard'); // Switch to review & save
      }, 50);

      return () => clearTimeout(timer);
    }
  }, [isListeningForTap, state.lastTapRecord]);

  const handleOpenEnrollModal = (student: User) => {
    setSelectedStudent(student);
    const existingUid = student.rfid_uid_hash || '';
    setManualUid(existingUid);
    if (existingUid) {
      computeRfidHash(normalizeRfidUid(existingUid)).then(setHashPreview);
    } else {
      setHashPreview('');
    }
    setEnrollMode('keyboard');
    setIsListeningForTap(false);
    setIsEnrollModalOpen(true);
  };

  const handleSaveEnrollment = () => {
    if (!selectedStudent || !manualUid) return;
    const normalized = normalizeRfidUid(manualUid);
    const result = enrollStudentRfid(selectedStudent.id, normalized);
    if (!result.ok) {
      toast.error(result.error);
      return;
    }
    const msg = `Enrolled RFID card (${normalized}) to ${selectedStudent.full_name}`;
    toast.success(msg);
    setActionSuccess(msg);
    setIsEnrollModalOpen(false);
    setTimeout(() => setActionSuccess(null), 3000);
  };

  return (
    <div className="space-y-6 max-w-7xl mx-auto font-sans">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-2 border-b border-hairline">
        <div>
          <h1 className="font-display font-bold text-xl text-ink">
            Student RFID Card Enrollment
          </h1>
          <p className="text-xs text-ink-muted mt-0.5">
            Link each student's RFID card to their record. Card numbers are stored as one-way hashes, never in plain text.
          </p>
        </div>

        <div className="w-full sm:w-64">
          <InputGroup className="bg-surface border-outline h-8">
            <InputGroupAddon align="inline-start">
              <Search className="w-3.5 h-3.5 text-ink-muted" />
            </InputGroupAddon>
            <InputGroupInput
              type="text"
              placeholder="Search student or ID..."
              value={searchQuery}
              onChange={(e) => changeSearch(e.target.value)}
              className="text-xs text-ink placeholder:text-ink-muted"
            />
          </InputGroup>
        </div>
      </div>

      {actionSuccess && (
        <Alert className="border-status-teal-dot/40 bg-status-teal-bg text-status-teal-text">
          <CheckCircle2 className="w-4 h-4 text-status-teal-dot shrink-0" />
          <AlertDescription className="text-xs">{actionSuccess}</AlertDescription>
        </Alert>
      )}

      {/* Student Directory Table */}
      <Card className="border border-hairline shadow-sm overflow-hidden">
        <Table>
          <TableHeader className="bg-surface-low border-b border-hairline text-ink-muted uppercase text-xs tracking-wider select-none">
            <TableRow>
              <TableHead className="py-3 px-4">Student Name</TableHead>
              <TableHead className="py-3 px-4">Student ID</TableHead>
              <TableHead className="py-3 px-4">University Email</TableHead>
              <TableHead className="py-3 px-4">RFID Status</TableHead>
              <TableHead className="py-3 px-4">Card UID (Hex)</TableHead>
              <TableHead className="py-3 px-4 text-right">Actions</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody className="divide-y divide-hairline">
            {pageItems.map((student) => {
              const isEnrolled = Boolean(student.rfid_uid_hash);

              return (
                <TableRow
                  key={student.id}
                  className="hover:bg-surface-low/60 transition-colors duration-100"
                >
                  <TableCell className="py-3 px-4 font-semibold text-ink">
                    {student.full_name}
                  </TableCell>

                  <TableCell className="py-3 px-4 font-mono font-medium text-ink-secondary">
                    {student.student_id || 'Pending'}
                  </TableCell>

                  <TableCell className="py-3 px-4 text-ink-muted font-mono">
                    {student.email}
                  </TableCell>

                  <TableCell className="py-3 px-4">
                    {isEnrolled ? (
                      <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-xs font-semibold bg-status-teal-bg text-status-teal-text border border-status-teal-dot/30">
                        <Check className="w-3 h-3 text-status-teal-dot" />
                        Enrolled
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-xs font-semibold bg-status-amber-bg text-status-amber-text border border-status-amber-dot/30">
                        Unassigned
                      </span>
                    )}
                  </TableCell>

                  <TableCell className="py-3 px-4 font-mono text-ink">
                    {student.rfid_uid_hash ? (
                      <span className="bg-surface-low px-2 py-0.5 rounded border border-hairline">
                        {student.rfid_uid_hash}
                      </span>
                    ) : (
                      <span className="text-ink-muted italic">None</span>
                    )}
                  </TableCell>

                  <TableCell className="py-3 px-4 text-right">
                    <Button
                      variant="subtle"
                      size="sm"
                      onClick={() => handleOpenEnrollModal(student)}
                      className="text-xs gap-1.5"
                    >
                      <CreditCard className="w-3 h-3 text-action" />
                      {isEnrolled ? 'Reassign' : 'Enroll Card'}
                    </Button>
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
        <div className="px-4 pb-3">
          <TablePagination
            page={page}
            totalPages={totalPages}
            total={total}
            from={from}
            to={to}
            onPageChange={setPage}
            pageSize={pageSize}
            onPageSizeChange={setPageSize}
          />
        </div>
      </Card>

      {/* Dual-Mode Enrollment Modal */}
      <Modal
        isOpen={isEnrollModalOpen}
        onClose={() => setIsEnrollModalOpen(false)}
        title="Enroll Student RFID Card"
        subtitle={selectedStudent ? `${selectedStudent.full_name} (${selectedStudent.student_id})` : ''}
        maxWidth="max-w-md"
      >
        <div className="space-y-4 font-sans text-xs">
          {/* Target Student Header Card */}
          {selectedStudent && (
            <div className="p-3 bg-surface-low rounded-xl border border-hairline space-y-1">
              <div className="flex items-center gap-2">
                <UserCheck className="w-4 h-4 text-action" />
                <span className="font-semibold text-ink text-sm">{selectedStudent.full_name}</span>
              </div>
              <div className="text-xs text-ink-muted flex items-center gap-2">
                <span>ID: {selectedStudent.student_id}</span>
                <span>•</span>
                <span>{selectedStudent.email}</span>
              </div>
            </div>
          )}

          {/* Mode Selector Tabs (shadcn/ui Tabs) */}
          <Tabs
            value={enrollMode}
            onValueChange={(val) => {
              const mode = val as 'keyboard' | 'kiosk';
              setEnrollMode(mode);
              setIsListeningForTap(mode === 'kiosk');
            }}
            className="w-full"
          >
            <TabsList className="w-full grid grid-cols-2 bg-surface-low border border-hairline p-1">
              <TabsTrigger value="keyboard" className="gap-1.5 text-xs">
                <Keyboard className="w-3.5 h-3.5" />
                <span>USB Wedge / Manual</span>
              </TabsTrigger>
              <TabsTrigger value="kiosk" className="gap-1.5 text-xs">
                <Radio className="w-3.5 h-3.5 text-action" />
                <span>Listen for Kiosk Tap</span>
              </TabsTrigger>
            </TabsList>

            {/* Mode 1: USB Keyboard-Wedge / Manual Input */}
            <TabsContent value="keyboard" className="space-y-3 pt-3">
              <div>
                <label className="block text-xs font-medium text-ink-secondary mb-1">
                  RFID UID (Hex / Keyboard-Wedge Input)
                </label>
                <input
                  type="text"
                  autoFocus
                  placeholder="e.g. 04A1B2C3"
                  value={manualUid}
                  onChange={(e) => handleManualUidChange(e.target.value)}
                  className="w-full h-9 px-3 text-sm font-mono bg-surface border border-outline rounded-lg text-ink focus:outline-none focus:border-navy focus:ring-2 focus:ring-action/20 tracking-wider"
                />
                <p className="text-xs text-ink-muted mt-1">
                  Supports auto-enter from physical USB RFID keyboard-wedge readers.
                </p>
              </div>

              {/* Server-Side Cryptographic Hash Preview */}
              {hashPreview && (
                <div className="p-3 bg-surface-low rounded-lg border border-hairline space-y-1 font-mono text-xs">
                  <div className="flex items-center gap-1.5 text-ink-secondary font-semibold">
                    <KeyRound className="w-3.5 h-3.5 text-action" />
                    <span>Stored card hash:</span>
                  </div>
                  <div className="text-xs text-ink-muted break-all bg-surface p-2 rounded border border-hairline">
                    {hashPreview}
                  </div>
                  <span className="text-xs text-status-teal-text flex items-center gap-1 pt-0.5">
                    <ShieldCheck className="w-3 h-3 text-status-teal-dot" />
                    UID cannot be reversed from database leak (RA 10173)
                  </span>
                </div>
              )}
            </TabsContent>

            {/* Mode 2: Listen for Kiosk Tap */}
            <TabsContent value="kiosk" className="pt-3">
              <div className="p-6 text-center space-y-3 bg-surface-low/50 rounded-xl border border-hairline">
                <div className="w-14 h-14 rounded-full bg-status-blue-bg text-action mx-auto flex items-center justify-center animate-pulse">
                  <Radio className="w-7 h-7" />
                </div>
                <div className="space-y-1">
                  <div className="font-semibold text-sm text-ink">
                    Waiting for RFID Tap on Door Kiosk...
                  </div>
                  <p className="text-xs text-ink-muted max-w-xs mx-auto">
                    Tap the student&apos;s physical RFID card on the ESP32 reader (or tap in /simulator) to auto-capture the UID.
                  </p>
                </div>
              </div>
            </TabsContent>
          </Tabs>

          {/* Dialog Action Buttons */}
          <div className="flex items-center justify-end gap-2 pt-3 border-t border-hairline">
            <Button
              variant="subtle"
              onClick={() => setIsEnrollModalOpen(false)}
            >
              Cancel
            </Button>
            <Button
              variant="primary"
              onClick={handleSaveEnrollment}
              disabled={!manualUid}
              className="gap-1.5 text-xs"
            >
              <Check className="w-3.5 h-3.5" />
              Bind & Save Card
            </Button>
          </div>
        </div>
      </Modal>
    </div>
  );
};
