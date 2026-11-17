import type { ReactElement } from 'react';
import { BrowserRouter, Routes, Route, Navigate } from 'react-router';
import { useSmartLabStore } from './store/useSmartLabStore';
import type { UserRole } from './types/domain';
import { LoginPage } from './pages/auth/LoginPage';
import { SimulatorPage } from './pages/simulator/SimulatorPage';
import { TooltipProvider } from '@/components/ui/tooltip';
import { Toaster } from '@/components/ui/sonner';

// Student PWA Views
import { StudentMobileLayout } from './components/layout/StudentMobileLayout';
import { StudentSessionPage } from './pages/student/StudentSessionPage';
import { StudentScanPage } from './pages/student/StudentScanPage';
import { StudentHistoryPage } from './pages/student/StudentHistoryPage';

// Instructor Views
import { InstructorLayout, CustodianLayout } from './components/layout/DesktopSidebarLayout';
import { InstructorLiveMapPage } from './pages/instructor/InstructorLiveMapPage';
import { InstructorAnomaliesPage } from './pages/instructor/InstructorAnomaliesPage';
import { InstructorLogsPage } from './pages/instructor/InstructorLogsPage';
import { InstructorClassesPage } from './pages/instructor/InstructorClassesPage';

// Custodian Views
import { CustodianWorkstationsPage } from './pages/custodian/CustodianWorkstationsPage';
import { CustodianAuditLogsPage } from './pages/custodian/CustodianAuditLogsPage';
import { CustodianPeoplePage } from './pages/custodian/CustodianPeoplePage';
import { CustodianSchedulesPage } from './pages/custodian/CustodianSchedulesPage';
import { CustodianLabSettingsPage } from './pages/custodian/CustodianLabSettingsPage';

const HOME: Record<UserRole, string> = {
  STUDENT: '/student',
  INSTRUCTOR: '/instructor',
  CUSTODIAN: '/custodian',
};

function RequireRole({ role, children }: { role: UserRole; children: ReactElement }) {
  const { currentUser } = useSmartLabStore();
  if (!currentUser) return <Navigate to="/login" replace />;
  // Forced first-login password change happens on the login page.
  if (currentUser.must_change_password) return <Navigate to="/login" replace />;
  if (currentUser.role !== role) return <Navigate to={HOME[currentUser.role]} replace />;
  return children;
}

export default function App() {
  const { currentUser } = useSmartLabStore();

  return (
    <TooltipProvider>
      <BrowserRouter>
        <Routes>
          <Route path="/login" element={<LoginPage />} />
          <Route path="/simulator" element={<SimulatorPage />} />

          {/* Student Mobile PWA Routes */}
          <Route path="/student" element={<RequireRole role="STUDENT"><StudentMobileLayout /></RequireRole>}>
            <Route index element={<StudentSessionPage />} />
            <Route path="scan" element={<StudentScanPage />} />
            <Route path="history" element={<StudentHistoryPage />} />
          </Route>

          {/* Instructor Desktop Dashboard Routes */}
          <Route path="/instructor" element={<RequireRole role="INSTRUCTOR"><InstructorLayout /></RequireRole>}>
            <Route index element={<InstructorLiveMapPage />} />
            <Route path="anomalies" element={<InstructorAnomaliesPage />} />
            <Route path="logs" element={<InstructorLogsPage />} />
            <Route path="classes" element={<InstructorClassesPage />} />
          </Route>

          {/* Custodian Desktop Dashboard Routes */}
          <Route path="/custodian" element={<RequireRole role="CUSTODIAN"><CustodianLayout /></RequireRole>}>
            <Route index element={<CustodianWorkstationsPage />} />
            <Route path="audit" element={<CustodianAuditLogsPage />} />
            <Route path="people" element={<CustodianPeoplePage />} />
            <Route path="rfid" element={<Navigate to="/custodian/people" replace />} />
            <Route path="labs" element={<CustodianLabSettingsPage />} />
            <Route path="schedules" element={<CustodianSchedulesPage />} />
          </Route>

          {/* Fallback & Root Navigation */}
          <Route
            path="/"
            element={<Navigate to={currentUser ? HOME[currentUser.role] : '/login'} replace />}
          />

          <Route path="*" element={<Navigate to="/login" replace />} />
        </Routes>
      </BrowserRouter>
      <Toaster position="top-right" richColors />
    </TooltipProvider>
  );
}
