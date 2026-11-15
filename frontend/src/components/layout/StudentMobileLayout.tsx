import React from 'react';
import { NavLink, Outlet, useNavigate } from 'react-router';
import { useSmartLabStore } from '../../store/useSmartLabStore';
import { Cpu, QrCode, History, LogOut, Radio } from 'lucide-react';
import { cn } from '../../lib/utils';
import { Button } from '@/components/ui/button';
import {
  Tooltip,
  TooltipTrigger,
  TooltipContent,
} from '@/components/ui/tooltip';

export const StudentMobileLayout: React.FC = () => {
  const { currentUser, activeStudentSession, setCurrentUser } = useSmartLabStore();
  const navigate = useNavigate();

  const handleLogout = () => {
    setCurrentUser(null);
    navigate('/login');
  };

  // Determine badge for Session tab
  const hasPendingAction =
    activeStudentSession?.status === 'PENDING_SEAT' ||
    activeStudentSession?.status === 'AWAITING_TIMEOUT';

  return (
    <div className="min-h-screen bg-canvas flex flex-col font-sans select-none sm:py-6">
      {/* Mobile container centered on desktop */}
      <div className="w-full max-w-md mx-auto bg-surface sm:rounded-2xl sm:border sm:border-hairline sm:shadow-lg flex-1 flex flex-col overflow-hidden relative">
        {/* Compact Top Bar */}
        <header className="bg-navy text-white px-4 py-3 flex items-center justify-between shadow-xs sticky top-0 z-30">
          <div className="flex items-center gap-2.5">
            <div className="w-7 h-7 rounded-lg bg-navy-container flex items-center justify-center text-action shadow-xs">
              <Cpu className="w-4 h-4 text-action" />
            </div>
            <div>
              <h1 className="font-display font-bold text-sm tracking-tight leading-none text-white">
                SmartLab Student
              </h1>
              <p className="text-[10px] text-white/70 font-mono mt-0.5">
                {currentUser?.student_id ? `ID: ${currentUser.student_id}` : 'Student Portal'}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <div className="text-right hidden xs:block">
              <div className="text-xs font-medium text-white truncate max-w-[120px]">
                {currentUser?.full_name}
              </div>
            </div>
            <Tooltip>
              <TooltipTrigger
                render={
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    onClick={handleLogout}
                    className="text-white/70 hover:text-white hover:bg-white/10 rounded-lg cursor-pointer"
                  />
                }
              >
                <LogOut className="size-4" />
              </TooltipTrigger>
              <TooltipContent>Sign Out</TooltipContent>
            </Tooltip>
          </div>
        </header>

        {/* Dynamic Page Outlet with scroll */}
        <main className="flex-1 overflow-y-auto pb-20">
          <Outlet />
        </main>

        {/* Fixed Mobile Bottom Navigation Bar (48-56px touch targets) */}
        <nav className="fixed bottom-0 left-0 right-0 sm:absolute sm:bottom-0 bg-surface/95 backdrop-blur-md border-t border-hairline py-1 px-4 z-40 shadow-lg max-w-md mx-auto">
          <div className="flex items-center justify-around h-14">
            {/* Tab 1: Active Session */}
            <NavLink
              to="/student"
              end
              className={({ isActive }) =>
                cn(
                  'flex flex-col items-center justify-center flex-1 h-full py-1 text-xs font-medium transition-colors cursor-pointer relative',
                  isActive ? 'text-action' : 'text-ink-muted hover:text-ink',
                )
              }
            >
              <div className="relative">
                <Radio className="w-5 h-5 mb-0.5" />
                {hasPendingAction && (
                  <span className="absolute -top-1 -right-1 w-2.5 h-2.5 bg-status-amber-dot rounded-full animate-ping" />
                )}
                {hasPendingAction && (
                  <span className="absolute -top-1 -right-1 w-2.5 h-2.5 bg-status-amber-dot rounded-full" />
                )}
              </div>
              <span className="text-[11px] leading-tight">Session</span>
            </NavLink>

            {/* Tab 2: Scan PC QR */}
            <NavLink
              to="/student/scan"
              className={({ isActive }) =>
                cn(
                  'flex flex-col items-center justify-center flex-1 h-full py-1 text-xs font-medium transition-colors cursor-pointer',
                  isActive ? 'text-action' : 'text-ink-muted hover:text-ink',
                )
              }
            >
              <div className="w-10 h-10 -mt-5 rounded-full bg-navy text-white flex items-center justify-center shadow-md border-2 border-surface hover:bg-navy-container transition-transform active:scale-95">
                <QrCode className="w-5 h-5 text-action" />
              </div>
              <span className="text-[11px] leading-tight mt-0.5 font-medium">Scan PC</span>
            </NavLink>

            {/* Tab 3: History */}
            <NavLink
              to="/student/history"
              className={({ isActive }) =>
                cn(
                  'flex flex-col items-center justify-center flex-1 h-full py-1 text-xs font-medium transition-colors cursor-pointer',
                  isActive ? 'text-action' : 'text-ink-muted hover:text-ink',
                )
              }
            >
              <History className="w-5 h-5 mb-0.5" />
              <span className="text-[11px] leading-tight">History</span>
            </NavLink>
          </div>
        </nav>
      </div>
    </div>
  );
};
