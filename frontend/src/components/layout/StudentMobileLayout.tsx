import React, { useState } from 'react';
import { NavLink, Outlet, useNavigate } from 'react-router';
import { useAuth } from '../../lib/auth';
import { useSessions } from '../../lib/queries';
import { QrCode, History, LogOut, Radio, UserRound, FileText } from 'lucide-react';
import { cn } from '../../lib/utils';
import { AccountSecurityModal } from '@/components/app/account-security-modal';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';

export const StudentMobileLayout: React.FC = () => {
  const { user: currentUser, logout } = useAuth();
  const activeStudentSession = useSessions({ me: true, active: true, limit: 1 }, { refetchInterval: 5000 }).data?.items[0];
  const navigate = useNavigate();
  const [confirmLogout, setConfirmLogout] = useState(false);
  const [accountOpen, setAccountOpen] = useState(false);

  const handleLogout = () => {
    logout();
    navigate('/login');
  };

  // Determine badge for Session tab
  const hasPendingAction =
    activeStudentSession?.status === 'PENDING_SEAT' ||
    activeStudentSession?.status === 'AWAITING_TIMEOUT';

  return (
    <div className="min-h-dvh bg-canvas flex flex-col font-sans sm:py-6">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-50 focus:rounded-lg focus:bg-navy focus:px-3 focus:py-2 focus:text-xs focus:font-semibold focus:text-white focus:shadow-md"
      >
        Skip to main content
      </a>

      {/* Mobile container centered on desktop */}
      <div className="w-full max-w-md mx-auto bg-surface sm:rounded-2xl sm:border sm:border-hairline sm:shadow-lg flex-1 flex flex-col sm:overflow-x-clip relative">
        {/* Compact Top Bar */}
        <header className="bg-navy text-white px-4 pb-3 pt-[calc(0.75rem+env(safe-area-inset-top))] sm:rounded-t-2xl flex items-center justify-between shadow-xs sticky top-0 z-30 select-none">
          <div className="flex items-center gap-2.5">
            <img src="/logo.png" alt="SmartLab logo" className="w-7 h-7 rounded-lg bg-white p-0.5 object-contain shadow-xs" />
            <div>
              <h1 className="font-display font-bold text-sm tracking-tight leading-none text-white">
                SmartLab Student
              </h1>
              <p className="text-xs text-white/70 mt-0.5">
                {currentUser?.student_id ? `ID: ${currentUser.student_id}` : 'Student Portal'}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1">
            <Button
              type="button"
              variant="ghost"
              size="icon"
              aria-label="Account and security"
              onClick={() => setAccountOpen(true)}
              className="size-11 text-white/80 hover:text-white hover:bg-white/10 rounded-lg cursor-pointer"
            >
              <UserRound className="size-5" />
            </Button>
            {/* No tooltip: it sticks after a tap on touch screens. */}
            <Button
              variant="ghost"
              size="icon"
              aria-label="Sign out"
              onClick={() => setConfirmLogout(true)}
              className="size-11 text-white/75 hover:text-white hover:bg-white/10 rounded-lg cursor-pointer"
            >
              <LogOut className="size-5" />
            </Button>
          </div>
        </header>

        {/* Dynamic Page Outlet with scroll */}
        <main id="main-content" tabIndex={-1} className="flex-1 overflow-y-auto pb-[calc(5.5rem+env(safe-area-inset-bottom))] focus:outline-none">
          <Outlet />
        </main>

        {/* Fixed Mobile Bottom Navigation Bar (48-56px touch targets) */}
        <nav
          aria-label="Student navigation"
          className="fixed bottom-0 left-0 right-0 w-full sm:sticky sm:bottom-0 bg-surface/95 backdrop-blur-md border-t border-hairline sm:rounded-b-2xl pt-1 pb-[calc(0.25rem+env(safe-area-inset-bottom))] px-4 z-40 shadow-lg max-w-md mx-auto select-none"
        >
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
              <span className="text-xs leading-tight whitespace-nowrap">Session</span>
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
              <span className="text-xs leading-tight mt-0.5 font-medium whitespace-nowrap">Scan PC</span>
            </NavLink>

            {/* Tab 3: Room Use Requests */}
            <NavLink
              to="/student/requests"
              className={({ isActive }) =>
                cn(
                  'flex flex-col items-center justify-center flex-1 h-full py-1 text-xs font-medium transition-colors cursor-pointer',
                  isActive ? 'text-action' : 'text-ink-muted hover:text-ink',
                )
              }
            >
              <FileText className="w-5 h-5 mb-0.5" />
              <span className="text-xs leading-tight whitespace-nowrap">Room Use</span>
            </NavLink>

            {/* Tab 4: History */}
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
              <span className="text-xs leading-tight whitespace-nowrap">History</span>
            </NavLink>
          </div>
        </nav>
      </div>

      <Dialog open={confirmLogout} onOpenChange={setConfirmLogout}>
        <DialogContent showCloseButton={false}>
          <DialogHeader>
            <DialogTitle>Sign out?</DialogTitle>
            <DialogDescription>
              Your active session stays recorded. You can sign in again anytime.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setConfirmLogout(false)}>
              Cancel
            </Button>
            <Button onClick={handleLogout}>Sign out</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <AccountSecurityModal open={accountOpen} onClose={() => setAccountOpen(false)} />
    </div>
  );
};
