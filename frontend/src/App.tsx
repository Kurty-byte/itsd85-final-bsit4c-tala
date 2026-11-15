import { BrowserRouter, Routes, Route, Navigate } from 'react-router';
import { useSmartLabStore } from './store/useSmartLabStore';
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

// Custodian Views
import { CustodianWorkstationsPage } from './pages/custodian/CustodianWorkstationsPage';
import { CustodianAuditLogsPage } from './pages/custodian/CustodianAuditLogsPage';
import { CustodianRfidPage } from './pages/custodian/CustodianRfidPage';
import { CustodianLabSettingsPage } from './pages/custodian/CustodianLabSettingsPage';

export default function App() {
  const { currentUser } = useSmartLabStore();

  return (
    <TooltipProvider>
      <BrowserRouter>
        <Routes>
          <Route path="/login" element={<LoginPage />} />
          <Route path="/simulator" element={<SimulatorPage />} />

          {/* Student Mobile PWA Routes */}
          <Route path="/student" element={<StudentMobileLayout />}>
            <Route index element={<StudentSessionPage />} />
            <Route path="scan" element={<StudentScanPage />} />
            <Route path="history" element={<StudentHistoryPage />} />
          </Route>

          {/* Instructor Desktop Dashboard Routes */}
          <Route path="/instructor" element={<InstructorLayout />}>
            <Route index element={<InstructorLiveMapPage />} />
            <Route path="anomalies" element={<InstructorAnomaliesPage />} />
            <Route path="logs" element={<InstructorLogsPage />} />
          </Route>

          {/* Custodian Desktop Dashboard Routes */}
          <Route path="/custodian" element={<CustodianLayout />}>
            <Route index element={<CustodianWorkstationsPage />} />
            <Route path="audit" element={<CustodianAuditLogsPage />} />
            <Route path="rfid" element={<CustodianRfidPage />} />
            <Route path="labs" element={<CustodianLabSettingsPage />} />
          </Route>

          {/* Fallback & Root Navigation */}
          <Route
            path="/"
            element={
              currentUser ? (
                currentUser.role === 'STUDENT' ? (
                  <Navigate to="/student" replace />
                ) : currentUser.role === 'INSTRUCTOR' ? (
                  <Navigate to="/instructor" replace />
                ) : (
                  <Navigate to="/custodian" replace />
                )
              ) : (
                <Navigate to="/login" replace />
              )
            }
          />

          <Route path="*" element={<Navigate to="/login" replace />} />
        </Routes>
      </BrowserRouter>
      <Toaster position="top-right" richColors />
    </TooltipProvider>
  );
}
