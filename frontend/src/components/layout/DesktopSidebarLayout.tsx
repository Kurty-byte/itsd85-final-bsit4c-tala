import React from 'react';
import { NavLink, Outlet, useNavigate } from 'react-router';
import { useSmartLabStore } from '../../store/useSmartLabStore';
import {
  LogOut,
  Radio,
  Monitor,
  ShieldAlert,
  FileSpreadsheet,
  Layers,
  Users,
  BookOpen,
  Settings,
  CalendarDays,
  ExternalLink,
} from 'lucide-react';
import { cn } from '../../lib/utils';
import { Badge } from '@/components/ui/badge';
import { Avatar, AvatarFallback } from '@/components/ui/avatar';
import { Button } from '@/components/ui/button';
import { Separator } from '@/components/ui/separator';
import { isActive } from '../../lib/admin';
import {
  Tooltip,
  TooltipTrigger,
  TooltipContent,
} from '@/components/ui/tooltip';
import {
  Select,
  SelectTrigger,
  SelectValue,
  SelectContent,
  SelectGroup,
  SelectItem,
} from '@/components/ui/select';

export interface NavItem {
  to: string;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  badgeCount?: number;
  badgeVariant?: 'amber' | 'red' | 'blue';
}

export interface DesktopSidebarLayoutProps {
  role: 'INSTRUCTOR' | 'CUSTODIAN';
  navItems: NavItem[];
}

export const DesktopSidebarLayout: React.FC<DesktopSidebarLayoutProps> = ({
  role,
  navItems,
}) => {
  const {
    currentUser,
    setCurrentUser,
    state,
    currentLab,
    setSelectedLabId,
  } = useSmartLabStore();
  const navigate = useNavigate();

  const handleLogout = () => {
    setCurrentUser(null);
    navigate('/login');
  };

  return (
    <div className="min-h-screen bg-canvas flex font-sans antialiased text-ink">
      {/* Left Persistent Navigation Rail (240px width per DESIGN.md) */}
      <aside className="sticky top-0 h-screen w-60 bg-surface border-r border-hairline flex flex-col shrink-0 select-none shadow-xs z-30">
        {/* Brand Header */}
        <div className="h-16 px-5 border-b border-hairline flex items-center gap-3 bg-surface-low/30">
          <img src="/logo.png" alt="SmartLab logo" className="size-9 rounded-xl object-contain shadow-xs" />
          <div className="leading-tight">
            <div className="font-display font-bold text-sm text-ink tracking-tight flex items-center gap-1.5">
              <span>SmartLab</span>
            </div>
            <p className="text-xs text-ink-muted">Laboratory Platform</p>
          </div>
        </div>

        {/* Role Section */}
        <div className="px-5 py-3 border-b border-hairline flex items-center justify-center bg-surface">
          <span
            className={cn(
              'font-display text-sm font-bold uppercase tracking-widest',
              role === 'INSTRUCTOR' ? 'text-status-amber-text' : 'text-status-teal-text',
            )}
          >
            {role}
          </span>
        </div>

        {/* Navigation Items */}
        <div className="flex-1 py-4 px-3 space-y-1 overflow-y-auto">
          <div className="px-3 pb-2 text-xs font-mono font-semibold uppercase tracking-wider text-ink-muted">
            Workspace Views
          </div>
          {navItems.map((item) => (
            <NavLink
              key={item.to}
              to={item.to}
              end={item.to === '/instructor' || item.to === '/custodian'}
              className={({ isActive }) =>
                cn(
                  'group flex items-center justify-between px-3 py-2 text-xs font-medium rounded-lg transition-all duration-150 relative cursor-pointer',
                  isActive
                    ? 'bg-navy-tint text-navy font-semibold shadow-xs'
                    : 'text-ink-secondary hover:bg-surface-low hover:text-ink',
                )
              }
            >
              {({ isActive }) => (
                <>
                  {/* 3px vertical navy accent bar along left edge per DESIGN.md */}
                  {isActive && (
                    <span className="absolute left-0 top-1.5 bottom-1.5 w-1 bg-navy rounded-r" />
                  )}
                  <div className="flex items-center gap-2.5">
                    <item.icon
                      className={cn(
                        'size-4 transition-colors',
                        isActive ? 'text-action' : 'text-ink-muted group-hover:text-ink',
                      )}
                    />
                    <span>{item.label}</span>
                  </div>

                  {typeof item.badgeCount === 'number' && item.badgeCount > 0 && (
                    <Badge
                      variant="outline"
                      className={cn(
                        'px-1.5 py-0 h-4 font-mono text-xs font-semibold tabular-nums',
                        item.badgeVariant === 'amber'
                          ? 'bg-status-amber-bg text-status-amber-text border-status-amber-dot/30'
                          : item.badgeVariant === 'red'
                          ? 'bg-status-red-bg text-status-red-text border-status-red-dot/30 animate-pulse'
                          : 'bg-status-blue-bg text-status-blue-text border-status-blue-dot/30',
                      )}
                    >
                      {item.badgeCount}
                    </Badge>
                  )}
                </>
              )}
            </NavLink>
          ))}
        </div>

        {/* Simulator & Live Telemetry Link */}
        <div className="p-3 border-t border-hairline bg-surface-low/30 space-y-2">
          <a
            href="/simulator"
            target="_blank"
            rel="noopener noreferrer"
            className="w-full flex items-center justify-between p-2 rounded-lg bg-surface border border-outline hover:border-action text-xs font-mono text-ink-secondary hover:text-action transition-all shadow-xs group"
          >
            <span className="flex items-center gap-1.5">
              <Radio className="size-3.5 text-action group-hover:animate-pulse" />
              Hardware Simulator
            </span>
            <ExternalLink className="size-3 text-ink-muted group-hover:text-action" />
          </a>
        </div>

        {/* User Profile Bar */}
        <div className="p-3 border-t border-hairline bg-surface flex items-center justify-between">
          <div className="flex items-center gap-2.5 truncate">
            <Avatar className="size-8">
              <AvatarFallback className="bg-navy text-white font-bold text-xs uppercase shadow-xs">
                {currentUser?.full_name ? currentUser.full_name.charAt(0) : 'U'}
              </AvatarFallback>
            </Avatar>
            <div className="truncate text-left leading-tight">
              <div className="text-xs font-semibold text-ink truncate">
                {currentUser?.full_name}
              </div>
              <div className="text-xs text-ink-muted font-mono truncate">
                {currentUser?.email}
              </div>
            </div>
          </div>
          <Tooltip>
            <TooltipTrigger
              render={
                <Button
                  variant="ghost"
                  size="icon-sm"
                  onClick={handleLogout}
                  className="text-ink-muted hover:text-ink hover:bg-surface-low rounded-lg"
                />
              }
            >
              <LogOut className="size-4" />
            </TooltipTrigger>
            <TooltipContent>Sign out</TooltipContent>
          </Tooltip>
        </div>
      </aside>

      {/* Main Workspace Frame */}
      <div className="flex-1 flex flex-col min-w-0 overflow-hidden">
        {/* Top Control Bar */}
        <header className="h-16 bg-surface border-b border-hairline px-6 flex items-center justify-between shrink-0 shadow-xs z-20">
          {/* Room Selector */}
          <div className="flex items-center gap-3">
            <Select
              value={currentLab.id}
              items={state.labs.filter(isActive).map((lab) => ({ value: lab.id, label: lab.room_name }))}
              onValueChange={(val) => {
                if (val) setSelectedLabId(val);
              }}
            >
              <SelectTrigger className="h-9 min-w-[200px] bg-surface-low border-outline hover:border-ink-muted text-xs font-semibold text-ink">
                <SelectValue placeholder="Select Laboratory" />
              </SelectTrigger>
              <SelectContent>
                <SelectGroup>
                  {state.labs.filter(isActive).map((lab) => (
                    <SelectItem key={lab.id} value={lab.id}>
                      {lab.room_name} ({lab.kiosk_id})
                    </SelectItem>
                  ))}
                </SelectGroup>
              </SelectContent>
            </Select>

            <Separator orientation="vertical" className="h-5 bg-hairline hidden xl:block" />

            <div className="hidden xl:flex items-center gap-2 text-xs font-mono text-ink-muted whitespace-nowrap">
              <span>Geofence:</span>
              <span className="font-semibold text-ink">{currentLab.geofence_radius_m}m</span>
              <span>• Coordinates:</span>
              <span className="text-ink">
                {currentLab.location_lat.toFixed(4)}, {currentLab.location_lng.toFixed(4)}
              </span>
            </div>
          </div>

          {/* Real-time Status Badges */}
          <div className="flex items-center gap-3 shrink-0">
            <Badge
              variant="outline"
              className="flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-status-teal-bg text-status-teal-text border-status-teal-dot/30 text-xs font-mono"
            >
              <span className="size-2 rounded-full bg-status-teal-dot animate-pulse" />
              <span>WS CONNECTED • &lt;20ms</span>
            </Badge>
          </div>
        </header>

        {/* Dynamic Workspace Canvas */}
        <main className="flex-1 overflow-y-auto p-6 bg-canvas">
          <Outlet />
        </main>
      </div>
    </div>
  );
};

// Convenience Layout wrapper for Instructor
export const InstructorLayout: React.FC = () => {
  const { state } = useSmartLabStore();

  const pendingAnomaliesCount = state.sessions.filter(
    (s) => s.is_flagged && s.review_status === 'PENDING_REVIEW',
  ).length;

  const navItems: NavItem[] = [
    {
      to: '/instructor',
      label: 'Live Seat Map',
      icon: Monitor,
    },
    {
      to: '/instructor/anomalies',
      label: 'Anomaly Review Queue',
      icon: ShieldAlert,
      badgeCount: pendingAnomaliesCount,
      badgeVariant: pendingAnomaliesCount > 0 ? 'red' : undefined,
    },
    {
      to: '/instructor/logs',
      label: 'Attendance & CSV Export',
      icon: FileSpreadsheet,
    },
    {
      to: '/instructor/classes',
      label: 'My Classes',
      icon: BookOpen,
    },
  ];

  return <DesktopSidebarLayout role="INSTRUCTOR" navItems={navItems} />;
};

// Convenience Layout wrapper for Custodian
export const CustodianLayout: React.FC = () => {
  const navItems: NavItem[] = [
    {
      to: '/custodian',
      label: 'Workstations & QR',
      icon: Layers,
    },
    {
      to: '/custodian/audit',
      label: 'Equipment Accountability',
      icon: FileSpreadsheet,
    },
    {
      to: '/custodian/people',
      label: 'People & RFID Cards',
      icon: Users,
    },
    {
      to: '/custodian/labs',
      label: 'Rooms & Geofence Map',
      icon: Settings,
    },
    {
      to: '/custodian/schedules',
      label: 'Class Schedules',
      icon: CalendarDays,
    },
  ];

  return <DesktopSidebarLayout role="CUSTODIAN" navItems={navItems} />;
};
