import React, { useState } from 'react';
import { useSmartLabStore } from '../../store/useSmartLabStore';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { RosterDrawer } from '@/components/app/roster-drawer';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '@/components/ui/empty';
import { rosterOf } from '../../lib/admin';
import type { ClassSchedule } from '../../types/domain';
import { BookOpen, Users } from 'lucide-react';

const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

export const InstructorClassesPage: React.FC = () => {
  const { state, currentUser } = useSmartLabStore();
  const [target, setTarget] = useState<ClassSchedule | null>(null);

  const mine = state.schedules
    .filter((s) => s.instructor_id === currentUser?.id)
    .sort((a, b) => a.day_of_week - b.day_of_week || a.start_time.localeCompare(b.start_time));
  const roomOf = (labId: string) => state.labs.find((l) => l.id === labId)?.room_name ?? '';

  return (
    <div className="space-y-6 max-w-7xl mx-auto font-sans">
      <div className="pb-2 border-b border-hairline">
        <h1 className="font-display font-bold text-xl text-ink">My Classes</h1>
        <p className="text-xs text-ink-muted mt-0.5">
          Manage who is enrolled in each of your classes. Students who tap in but are not on a class roster are flagged for your review.
        </p>
      </div>

      <Card className="border border-hairline shadow-sm overflow-hidden">
        {mine.length === 0 ? (
          <Empty className="py-12">
            <EmptyMedia>
              <BookOpen className="w-8 h-8 text-ink-muted/50" />
            </EmptyMedia>
            <EmptyHeader>
              <EmptyTitle className="font-semibold text-ink text-sm">No classes assigned</EmptyTitle>
              <EmptyDescription className="text-xs text-ink-muted">
                The lab custodian assigns class schedules to you. They will appear here.
              </EmptyDescription>
            </EmptyHeader>
          </Empty>
        ) : (
          <Table>
            <TableHeader className="bg-surface-low border-b border-hairline text-ink-muted uppercase text-xs tracking-wider select-none">
              <TableRow>
                <TableHead className="py-3 px-4">Class</TableHead>
                <TableHead className="py-3 px-4">Room</TableHead>
                <TableHead className="py-3 px-4">Day</TableHead>
                <TableHead className="py-3 px-4">Time</TableHead>
                <TableHead className="py-3 px-4">Enrolled</TableHead>
                <TableHead className="py-3 px-4 text-right">Roster</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody className="divide-y divide-hairline">
              {mine.map((s) => {
                const n = rosterOf(state.enrollments, s.id).length;
                return (
                  <TableRow key={s.id} className="hover:bg-surface-low/60 transition-colors">
                    <TableCell className="py-3 px-4 font-semibold text-ink">{s.subject_code}</TableCell>
                    <TableCell className="py-3 px-4 text-ink-secondary">{roomOf(s.lab_id)}</TableCell>
                    <TableCell className="py-3 px-4">{DAYS[s.day_of_week]}</TableCell>
                    <TableCell className="py-3 px-4 font-mono">{s.start_time} – {s.end_time}</TableCell>
                    <TableCell className="py-3 px-4">
                      {n === 0 ? <span className="text-ink-muted italic">Open class</span> : <span className="font-mono">{n}</span>}
                    </TableCell>
                    <TableCell className="py-3 px-4 text-right">
                      <Button variant="subtle" size="sm" className="text-xs gap-1.5" onClick={() => setTarget(s)}>
                        <Users className="w-3 h-3 text-action" />
                        Manage roster
                      </Button>
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        )}
      </Card>

      <RosterDrawer schedule={target} onClose={() => setTarget(null)} />
    </div>
  );
};
