import React, { useState } from 'react';
import { useSchedules } from '@/lib/queries';
import { errorMessage } from '@/lib/api';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { TableSkeleton } from '@/components/app/skeletons';
import { RosterDrawer } from '@/components/app/roster-drawer';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '@/components/ui/empty';
import type { Schedule } from '@/types/api';
import { BookOpen, Users } from 'lucide-react';

const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

export const InstructorClassesPage: React.FC = () => {
  const { data, isPending, error } = useSchedules({});
  const [target, setTarget] = useState<Schedule | null>(null);

  const mine = [...(data?.items ?? [])].sort((a, b) => a.day_of_week - b.day_of_week || a.start_time.localeCompare(b.start_time));

  return (
    <div className="space-y-6 max-w-7xl mx-auto font-sans">
      <div className="pb-2 border-b border-hairline">
        <h1 className="font-display font-bold text-xl text-ink">My Classes</h1>
        <p className="text-xs text-ink-muted mt-0.5">
          Manage who is enrolled in each of your classes. Students who tap in but are not on a class roster are flagged for your review.
        </p>
      </div>

      <Card className="border border-hairline shadow-sm overflow-hidden">
        {isPending ? (
          <TableSkeleton rows={4} cols={5} />
        ) : error ? (
          <p className="py-12 text-center text-xs text-status-red-text">{errorMessage(error)}</p>
        ) : mine.length === 0 ? (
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
                const n = s.roster_size;
                return (
                  <TableRow key={s.id} className="hover:bg-surface-low/60 transition-colors">
                    <TableCell className="py-3 px-4 font-semibold text-ink">{s.subject_code}</TableCell>
                    <TableCell className="py-3 px-4 text-ink-secondary">{s.room_name}</TableCell>
                    <TableCell className="py-3 px-4">{DAYS[s.day_of_week]}</TableCell>
                    <TableCell className="py-3 px-4 font-mono">{s.start_time.slice(0, 5)} – {s.end_time.slice(0, 5)}</TableCell>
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
