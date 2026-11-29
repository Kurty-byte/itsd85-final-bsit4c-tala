import { useEffect, useState, type ReactElement } from 'react';
import { BrowserRouter, Routes, Route, Navigate } from 'react-router';
import { useAuth } from './lib/auth';
import type { Role } from './types/api';
import { LoginPage } from './pages/auth/LoginPage';
import { TooltipProvider } from '@/components/ui/tooltip';
import { Spinner } from '@/components/ui/spinner';
import { Toaster } from '@/components/ui/sonner';

// Student PWA Views
import { StudentMobileLayout } from './components/layout/StudentMobileLayout';
import { StudentSessionPage } from './pages/student/StudentSessionPage';
import { StudentScanPage } from './pages/student/StudentScanPage';
import { StudentHistoryPage } from './pages/student/StudentHistoryPage';

// Instructor Views
import { AdminLayout, InstructorLayout, CustodianLayout } from './components/layout/DesktopSidebarLayout';
import { AdminHealthPage } from './pages/admin/AdminHealthPage';
import { AdminAccountsPage } from './pages/admin/AdminAccountsPage';
import { AdminAuditLogPage } from './pages/admin/AdminAuditLogPage';
import { AdminSemestersPage } from './pages/admin/AdminSemestersPage';
import { AdminBackupsPage } from './pages/admin/AdminBackupsPage';
import { InstructorLiveMapPage } from './pages/instructor/InstructorLiveMapPage';
import { InstructorAnomaliesPage } from './pages/instructor/InstructorAnomaliesPage';
import { InstructorLogsPage } from './pages/instructor/InstructorLogsPage';
import { InstructorClassesPage } from './pages/instructor/InstructorClassesPage';

// Custodian Views
import { CustodianWorkstationsPage } from './pages/custodian/CustodianWorkstationsPage';
import { CustodianAuditLogsPage } from './pages/custodian/CustodianAuditLogsPage';
import { CustodianLabAttendancePage } from './pages/custodian/CustodianLabAttendancePage';
import { CustodianPeoplePage } from './pages/custodian/CustodianPeoplePage';
import { CustodianSchedulesPage } from './pages/custodian/CustodianSchedulesPage';
import { CustodianLabSettingsPage } from './pages/custodian/CustodianLabSettingsPage';
import { CustodianLiveMapPage } from './pages/custodian/CustodianLiveMapPage';
import { CustodianBulkEnrollmentPage } from './pages/custodian/CustodianBulkEnrollmentPage';
import { RoomUseRequestsPage } from './pages/shared/RoomUseRequestsPage';

const HOME: Record<Role, string> = {
  STUDENT: '/student',
  INSTRUCTOR: '/instructor',
  CUSTODIAN: '/custodian',
  ADMIN: '/admin',
};

function RequireRole({ role, children }: { role: Role; children: ReactElement }) {
  const { user, status } = useAuth();
  if (status === 'loading') return <div className="min-h-screen grid place-items-center bg-canvas"><Spinner className="size-6 text-ink-muted" /></div>;
  if (!user) return <Navigate to="/login" replace />;
  // Forced first-login password change happens on the login page.
  if (user.must_change_password) return <Navigate to="/login" replace />;
  if (user.role !== role) return <Navigate to={HOME[user.role]} replace />;
  return children;
}

// Clears the student bottom tab bar (same space main-content reserves in StudentMobileLayout).
const ABOVE_BOTTOM_NAV = { bottom: 'calc(5.5rem + env(safe-area-inset-bottom))' };

// Colored by type so a finished action is hard to miss: top center on desktop, just above the bottom nav on phones.
function AppToaster() {
  const [isMobile, setIsMobile] = useState(() => window.matchMedia('(max-width: 639px)').matches);

  useEffect(() => {
    const mq = window.matchMedia('(max-width: 639px)');
    const onChange = (e: MediaQueryListEvent) => setIsMobile(e.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  return isMobile ? (
    <Toaster position="bottom-center" offset={ABOVE_BOTTOM_NAV} mobileOffset={ABOVE_BOTTOM_NAV} richColors closeButton />
  ) : (
    <Toaster position="top-center" richColors closeButton />
  );
}

export default function App() {
  const { user, status } = useAuth();

  return (
    <TooltipProvider>
      <BrowserRouter>
        <Routes>
          <Route path="/login" element={<LoginPage />} />

          {/* Student Mobile PWA Routes */}
          <Route path="/student" element={<RequireRole role="STUDENT"><StudentMobileLayout /></RequireRole>}>
            <Route index element={<StudentSessionPage />} />
            <Route path="scan" element={<StudentScanPage />} />
            <Route path="requests" element={<RoomUseRequestsPage />} />
            <Route path="history" element={<StudentHistoryPage />} />
          </Route>

          {/* Instructor Desktop Dashboard Routes */}
          <Route path="/instructor" element={<RequireRole role="INSTRUCTOR"><InstructorLayout /></RequireRole>}>
            <Route index element={<InstructorLiveMapPage />} />
            <Route path="anomalies" element={<InstructorAnomaliesPage />} />
            <Route path="logs" element={<InstructorLogsPage />} />
            <Route path="classes" element={<InstructorClassesPage />} />
            <Route path="requests" element={<RoomUseRequestsPage />} />
          </Route>

          {/* Custodian Desktop Dashboard Routes */}
          <Route path="/custodian" element={<RequireRole role="CUSTODIAN"><CustodianLayout /></RequireRole>}>
            <Route index element={<CustodianLabSettingsPage />} />
            <Route path="live-map" element={<CustodianLiveMapPage />} />
            <Route path="lab-attendance" element={<CustodianLabAttendancePage />} />
            <Route path="workstations" element={<CustodianWorkstationsPage />} />
            <Route path="audit" element={<CustodianAuditLogsPage />} />
            <Route path="people" element={<CustodianPeoplePage />} />
            <Route path="enrollment" element={<CustodianBulkEnrollmentPage />} />
            <Route path="rfid" element={<Navigate to="/custodian/people" replace />} />
            <Route path="labs" element={<Navigate to="/custodian" replace />} />
            <Route path="schedules" element={<CustodianSchedulesPage />} />
            <Route path="requests" element={<RoomUseRequestsPage />} />
          </Route>

          {/* Admin Desktop Dashboard Routes */}
          <Route path="/admin" element={<RequireRole role="ADMIN"><AdminLayout /></RequireRole>}>
            <Route index element={<AdminHealthPage />} />
            <Route path="audit" element={<AdminAuditLogPage />} />
            <Route path="accounts" element={<AdminAccountsPage />} />
            <Route path="semesters" element={<AdminSemestersPage />} />
            <Route path="backups" element={<AdminBackupsPage />} />
          </Route>

          {/* Fallback & Root Navigation */}
          <Route
            path="/"
            element={status === 'loading' ? <></> : <Navigate to={user ? HOME[user.role] : '/login'} replace />}
          />

          <Route path="*" element={<Navigate to="/login" replace />} />
        </Routes>
      </BrowserRouter>
      <AppToaster />
    </TooltipProvider>
  );
}
