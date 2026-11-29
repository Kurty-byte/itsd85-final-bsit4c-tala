import React, { useState } from 'react';
import { Tip } from '@/components/app/tip';
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router';
import { useAuth } from '../../lib/auth';
import { useLab } from '../../lib/lab';
import { LiveProvider, useLiveSocket } from '../../lib/live';
import { useLabs, useLiveClasses, useRoomUseRequests, useSessions, useSystemStatus } from '../../lib/queries';
import {
  LogOut,
  Monitor,
  ShieldAlert,
  FileSpreadsheet,
  Building2,
  ClipboardList,
  History,
  Users,
  BookOpen,
  CalendarDays,
  CreditCard,
  Map as MapIcon,
  Menu,
  PanelLeftClose,
  PanelLeftOpen,
  FileText,
  Activity,
  ScrollText,
  UserCog,
  CalendarRange,
  DatabaseBackup,
} from 'lucide-react';
import { cn } from '../../lib/utils';
import { AccountSecurityModal } from '@/components/app/account-security-modal';
import { Badge } from '@/components/ui/badge';
import { Avatar, AvatarFallback } from '@/components/ui/avatar';
import { Button } from '@/components/ui/button';
import { Separator } from '@/components/ui/separator';
import {
  Sheet,
  SheetContent,
  SheetTitle,
  SheetDescription,
} from '@/components/ui/sheet';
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

const SIDEBAR_STORAGE_KEY = 'tala.sidebarCollapsed';

function readCollapsedPreference(): boolean {
  try {
    return window.localStorage.getItem(SIDEBAR_STORAGE_KEY) === 'true';
  } catch {
    return false;
  }
}

export interface NavItem {
  to: string;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  badgeCount?: number;
  badgeVariant?: 'amber' | 'red' | 'blue' | 'teal';
}

export interface NavGroup {
  label?: string;
  items: NavItem[];
}

export interface DesktopSidebarLayoutProps {
  role: 'INSTRUCTOR' | 'CUSTODIAN' | 'ADMIN';
  live?: boolean;
  navItems?: NavItem[];
  navGroups?: NavGroup[];
  sidebarSlot?: React.ReactNode;
  footerSlot?: React.ReactNode;
}

interface SidebarContentProps {
  role: 'INSTRUCTOR' | 'CUSTODIAN' | 'ADMIN';
  groups: NavGroup[];
  collapsed: boolean;
  sidebarSlot?: React.ReactNode;
  footerSlot?: React.ReactNode;
  currentUser: { full_name?: string; email?: string } | null;
  onOpenAccount: () => void;
  onLogout: () => void;
  onNavigate?: () => void;
  /** Desktop rail only: when collapsed, the logo doubles as the expand button. */
  onExpand?: () => void;
}

const SidebarBody: React.FC<SidebarContentProps> = ({
  role,
  groups,
  collapsed,
  sidebarSlot,
  footerSlot,
  currentUser,
  onOpenAccount,
  onLogout,
  onNavigate,
  onExpand,
}) => (
  <>
    {/* Brand Header */}
    <div
      className={cn(
        'h-16 border-b border-hairline flex items-center bg-surface-low/30 shrink-0',
        collapsed ? 'justify-center px-2' : 'px-5 gap-3',
      )}
    >
      {collapsed && onExpand ? (
        <Tooltip>
          <TooltipTrigger
            render={
              <button
                type="button"
                onClick={onExpand}
                aria-label="Expand sidebar"
                className="group relative size-9 shrink-0 rounded-xl cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-action/40"
              />
            }
          >
            <img
              src="/logo.png"
              alt=""
              className="size-9 rounded-xl object-contain shadow-xs transition-opacity duration-150 group-hover:opacity-0 group-focus-visible:opacity-0"
            />
            <span className="absolute inset-0 flex items-center justify-center rounded-xl border border-hairline bg-surface-low text-ink opacity-0 transition-opacity duration-150 group-hover:opacity-100 group-focus-visible:opacity-100">
              <PanelLeftOpen className="size-4" />
            </span>
          </TooltipTrigger>
          <TooltipContent side="right">Expand sidebar</TooltipContent>
        </Tooltip>
      ) : (
        <img src="/logo.png" alt="Tala logo" className="size-9 rounded-xl object-contain shadow-xs shrink-0" />
      )}
      {!collapsed && (
        <div className="leading-tight min-w-0">
          <div className="font-display font-bold text-sm text-ink tracking-tight flex items-center gap-1.5">
            <span>Tala</span>
          </div>
          <p className="text-xs text-ink-muted truncate">Laboratory Platform</p>
        </div>
      )}
    </div>

    {/* Role Section */}
    {!collapsed && (
      <div className="px-5 py-2.5 border-b border-hairline flex items-center justify-center bg-surface shrink-0">
        <span
          className={cn(
            'font-display text-xs font-bold uppercase tracking-widest',
            role === 'ADMIN'
              ? 'text-navy'
              : role === 'INSTRUCTOR'
              ? 'text-status-amber-text'
              : 'text-status-teal-text',
          )}
        >
          {role} PORTAL
        </span>
      </div>
    )}

    {/* Sidebar Context Slot (e.g. Active Class Widget) */}
    {!collapsed && sidebarSlot}

    {/* Navigation Items */}
    <nav
      aria-label={`${role.toLowerCase()} navigation`}
      className={cn(
        'flex-1 py-3 space-y-4 overflow-y-auto',
        collapsed ? 'px-2' : 'px-3',
      )}
    >
      {groups.map((group, gIdx) => (
        <div key={group.label ?? gIdx} className="space-y-1">
          {group.label && !collapsed && (
            <div className="px-3 pt-1 pb-1 text-[10px] font-mono font-bold uppercase tracking-wider text-ink-muted select-none">
              {group.label}
            </div>
          )}
          {group.label && collapsed && gIdx > 0 && (
            <Separator className="my-2 bg-hairline" />
          )}
          {group.items.map((item) => {
            const link = (
              <NavLink
                key={item.to}
                to={item.to}
                end={item.to === '/instructor' || item.to === '/custodian' || item.to === '/admin'}
                onClick={onNavigate}
                aria-label={collapsed ? item.label : undefined}
                className={({ isActive }) =>
                  cn(
                    'group flex items-center text-[13px] font-medium rounded-lg transition-all duration-150 relative cursor-pointer',
                    collapsed ? 'justify-center h-10 w-full px-0' : 'justify-between px-3 py-2',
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
                    <div className={cn('flex items-center truncate', collapsed ? 'justify-center' : 'gap-2.5')}>
                      <item.icon
                        className={cn(
                          'size-4 shrink-0 transition-colors',
                          isActive ? 'text-action' : 'text-ink-muted group-hover:text-ink',
                        )}
                      />
                      {!collapsed && <span className="truncate">{item.label}</span>}
                    </div>

                    {typeof item.badgeCount === 'number' && item.badgeCount > 0 && (
                      collapsed ? (
                        <span
                          aria-hidden="true"
                          className={cn(
                            'absolute top-1.5 right-1.5 size-2 rounded-full',
                            item.badgeVariant === 'amber'
                              ? 'bg-status-amber-dot'
                              : item.badgeVariant === 'red'
                              ? 'bg-status-red-dot animate-pulse'
                              : item.badgeVariant === 'teal'
                              ? 'bg-status-teal-dot'
                              : 'bg-status-blue-dot',
                          )}
                        />
                      ) : (
                        <Badge
                          variant="outline"
                          className={cn(
                            'px-1.5 py-0 h-4 font-mono text-[10px] font-semibold tabular-nums shrink-0',
                            item.badgeVariant === 'amber'
                              ? 'bg-status-amber-bg text-status-amber-text border-status-amber-dot/30'
                              : item.badgeVariant === 'red'
                              ? 'bg-status-red-bg text-status-red-text border-status-red-dot/30 animate-pulse'
                              : item.badgeVariant === 'teal'
                              ? 'bg-status-teal-bg text-status-teal-text border-status-teal-dot/30'
                              : 'bg-status-blue-bg text-status-blue-text border-status-blue-dot/30',
                          )}
                        >
                          {item.badgeCount}
                        </Badge>
                      )
                    )}
                  </>
                )}
              </NavLink>
            );

            if (!collapsed) return link;

            return (
              <Tooltip key={item.to}>
                <TooltipTrigger render={link} />
                <TooltipContent side="right" className="text-xs flex items-center gap-2">
                  <span>{item.label}</span>
                  {typeof item.badgeCount === 'number' && item.badgeCount > 0 && (
                    <span className="font-mono font-semibold">({item.badgeCount})</span>
                  )}
                </TooltipContent>
              </Tooltip>
            );
          })}
        </div>
      ))}

      {!collapsed && footerSlot}
    </nav>

    {/* User Profile Bar */}
    <div
      className={cn(
        'p-3 border-t border-hairline bg-surface shrink-0',
        collapsed ? 'flex flex-col items-center gap-2' : 'flex items-center justify-between gap-2',
      )}
    >
      <Tooltip>
        <TooltipTrigger
          render={
            <button
              type="button"
              onClick={onOpenAccount}
              aria-label="Account and security settings"
              className={cn(
                'flex items-center min-w-0 rounded-lg p-1 -m-1 transition-colors hover:bg-surface-low focus-visible:outline-2 focus-visible:outline-action cursor-pointer text-left',
                collapsed ? 'justify-center' : 'gap-2.5 flex-1',
              )}
            />
          }
        >
          <Avatar className="size-8 shrink-0">
            <AvatarFallback className="bg-navy text-white font-bold text-xs uppercase shadow-xs">
              {currentUser?.full_name ? currentUser.full_name.charAt(0) : 'U'}
            </AvatarFallback>
          </Avatar>
          {!collapsed && (
            <div className="truncate text-left leading-tight min-w-0">
              <div className="text-xs font-semibold text-ink truncate">
                {currentUser?.full_name}
              </div>
              <div className="text-xs text-ink-muted font-mono truncate">
                {currentUser?.email}
              </div>
            </div>
          )}
        </TooltipTrigger>
        <TooltipContent side={collapsed ? 'right' : 'top'}>Account &amp; Security</TooltipContent>
      </Tooltip>
      <Tooltip>
        <TooltipTrigger
          render={
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label="Sign out"
              onClick={onLogout}
              className="text-ink-muted hover:text-ink hover:bg-surface-low rounded-lg shrink-0"
            />
          }
        >
          <LogOut className="size-4" />
        </TooltipTrigger>
        <TooltipContent side={collapsed ? 'right' : 'top'}>Sign out</TooltipContent>
      </Tooltip>
    </div>
  </>
);

const LiveStatusBadge: React.FC = () => {
  const { connected } = useLiveSocket();
  return (
    <div className="flex items-center gap-3 shrink-0">
      <Tip label={connected ? 'Receiving live updates' : 'Connection lost. The seat map may be out of date until it reconnects.'} side="bottom">
        <Badge
          variant="outline"
          role="status"
          aria-live="polite"
          className={cn(
            'flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-mono',
            connected
              ? 'bg-status-teal-bg text-status-teal-text border-status-teal-dot/30'
              : 'bg-status-amber-bg text-status-amber-text border-status-amber-dot/30',
          )}
        >
          <span className={cn('size-2 rounded-full', connected ? 'bg-status-teal-dot animate-pulse' : 'bg-status-amber-dot')} />
          <span>{connected ? 'LIVE' : 'RECONNECTING'}</span>
        </Badge>
      </Tip>
    </div>
  );
};

const SidebarShell: React.FC<DesktopSidebarLayoutProps> = ({
  role,
  live = true,
  navItems,
  navGroups,
  sidebarSlot,
  footerSlot,
}) => {
  const { user: currentUser, logout } = useAuth();
  const { labs, currentLab, setSelectedLabId } = useLab();
  const liveClass = useLiveClasses('current', role === 'INSTRUCTOR').data?.items.at(-1);
  const navigate = useNavigate();
  const location = useLocation();
  const [collapsed, setCollapsed] = useState<boolean>(readCollapsedPreference);
  const [accountOpen, setAccountOpen] = useState(false);
  const [mobileOpenPath, setMobileOpenPath] = useState<string | null>(null);
  const mobileOpen = mobileOpenPath === location.pathname;
  const setMobileOpen = (open: boolean) => setMobileOpenPath(open ? location.pathname : null);

  const toggleCollapsed = () => {
    setCollapsed((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem(SIDEBAR_STORAGE_KEY, String(next));
      } catch {
        // Ignore storage errors (private browsing / restricted storage).
      }
      return next;
    });
  };

  const handleLogout = () => {
    logout();
    navigate('/login');
  };

  const groups: NavGroup[] = navGroups ?? (navItems ? [{ items: navItems }] : []);
  const allItems = groups.flatMap((g) => g.items);
  const activeNav = allItems.find((item) =>
    item.to === '/instructor' || item.to === '/custodian' || item.to === '/admin'
      ? location.pathname === item.to
      : location.pathname.startsWith(item.to),
  );

  return (
    <div className="fixed inset-0 overflow-clip bg-canvas flex font-sans antialiased text-ink">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-50 focus:rounded-lg focus:bg-navy focus:px-3 focus:py-2 focus:text-xs focus:font-semibold focus:text-white focus:shadow-md"
      >
        Skip to main content
      </a>

      {/* Desktop Collapsible Left Navigation Rail (240px expanded / 64px collapsed) */}
      <aside
        className={cn(
          'hidden lg:flex h-full bg-surface border-r border-hairline flex-col shrink-0 select-none shadow-xs z-30 transition-[width] duration-200 ease-out',
          collapsed ? 'w-16' : 'w-60',
        )}
      >
        <SidebarBody
          role={role}
          groups={groups}
          collapsed={collapsed}
          sidebarSlot={sidebarSlot}
          footerSlot={footerSlot}
          currentUser={currentUser}
          onOpenAccount={() => setAccountOpen(true)}
          onLogout={handleLogout}
          onExpand={toggleCollapsed}
        />
      </aside>

      {/* Mobile / Tablet Navigation Drawer (< lg) */}
      <Sheet open={mobileOpen} onOpenChange={setMobileOpen}>
        <SheetContent
          side="left"
          showCloseButton={false}
          className="w-64 max-w-[85vw] p-0 gap-0 bg-surface border-r border-hairline flex flex-col select-none"
        >
          <SheetTitle className="sr-only">Navigation menu</SheetTitle>
          <SheetDescription className="sr-only">
            Switch between {role.toLowerCase()} portal sections
          </SheetDescription>
          <SidebarBody
            role={role}
            groups={groups}
            collapsed={false}
            sidebarSlot={sidebarSlot}
            footerSlot={footerSlot}
            currentUser={currentUser}
            onOpenAccount={() => {
              setMobileOpen(false);
              setAccountOpen(true);
            }}
            onLogout={handleLogout}
            onNavigate={() => setMobileOpen(false)}
          />
        </SheetContent>
      </Sheet>

      {/* Main Workspace Frame */}
      <div className="flex-1 flex flex-col min-w-0 min-h-0 h-full overflow-clip">
        {/* Pinned Top Control Bar */}
        <header className="h-16 bg-surface border-b border-hairline px-3 sm:px-6 flex items-center justify-between gap-2 sm:gap-3 shrink-0 shadow-xs z-20">
          <div className="flex items-center gap-2.5 sm:gap-3 min-w-0">
            {/* Mobile Drawer Trigger */}
            <Button
              type="button"
              variant="ghost"
              size="icon"
              aria-label="Open navigation menu"
              onClick={() => setMobileOpen(true)}
              className="lg:hidden size-9 text-ink-secondary hover:text-ink hover:bg-surface-low rounded-lg shrink-0"
            >
              <Menu className="size-5" />
            </Button>

            {/* Desktop Sidebar Collapse Toggle: only while expanded; collapsed, the rail's logo expands it */}
            {!collapsed && (
              <Tooltip>
                <TooltipTrigger
                  render={
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-sm"
                      aria-label="Collapse sidebar"
                      onClick={toggleCollapsed}
                      className="hidden lg:inline-flex text-ink-muted hover:text-ink hover:bg-surface-low rounded-lg shrink-0"
                    />
                  }
                >
                  <PanelLeftClose className="size-4" />
                </TooltipTrigger>
                <TooltipContent side="bottom">Collapse sidebar</TooltipContent>
              </Tooltip>
            )}

            <Separator orientation="vertical" className={cn('h-5 bg-hairline hidden sm:block', collapsed && 'lg:hidden')} />

            {/* Role-specific Header Context */}
            {role === 'CUSTODIAN' ? (
              <>
                <Select
                  value={currentLab?.id ?? null}
                  items={labs.map((lab) => ({ value: lab.id, label: lab.room_name }))}
                  onValueChange={(val) => {
                    if (val) setSelectedLabId(val);
                  }}
                >
                  <SelectTrigger className="h-9 min-w-0 w-32 sm:w-52 bg-surface-low border-outline hover:border-ink-muted text-xs font-semibold text-ink">
                    <SelectValue placeholder="Select Laboratory" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectGroup>
                      {labs.map((lab) => (
                        <SelectItem key={lab.id} value={lab.id}>
                          {lab.room_name}
                        </SelectItem>
                      ))}
                    </SelectGroup>
                  </SelectContent>
                </Select>

                <Separator orientation="vertical" className="h-5 bg-hairline hidden xl:block" />

                {currentLab && (
                  <div className="hidden xl:flex items-center gap-2 text-xs font-mono text-ink-muted whitespace-nowrap">
                    <span>Geofence:</span>
                    <span className="font-semibold text-ink tabular-nums">{currentLab.geofence_radius_m}m</span>
                    <span>• Coordinates:</span>
                    <span className="text-ink tabular-nums">
                      {currentLab.location_lat.toFixed(4)}, {currentLab.location_lng.toFixed(4)}
                    </span>
                  </div>
                )}
              </>
            ) : (
              <div className="flex items-center gap-2.5 min-w-0">
                <span className="font-display font-semibold text-sm text-ink truncate">
                  {activeNav?.label ?? (role === 'ADMIN' ? 'Admin Portal' : 'Instructor Portal')}
                </span>
                {liveClass && (
                  <Badge
                    variant="secondary"
                    className="hidden sm:inline-flex items-center gap-1 bg-surface-low text-ink-secondary border border-hairline font-mono text-xs shrink-0"
                  >
                    <Building2 className="size-3 text-action" />
                    {liveClass.room_name}
                  </Badge>
                )}
              </div>
            )}
          </div>

          {/* Real-time Status Badge (omitted when live={false}, e.g. ADMIN) */}
          {live && <LiveStatusBadge />}
        </header>

        {/* Single Scrollable Workspace Canvas */}
        <main id="main-content" tabIndex={-1} className="flex-1 overflow-y-auto p-4 sm:p-6 bg-canvas focus:outline-none">
          <Outlet />
        </main>
      </div>

      <AccountSecurityModal open={accountOpen} onClose={() => setAccountOpen(false)} />
    </div>
  );
};

// Staff only: the live socket (students and admins cannot connect) is mounted here when live is true.
export const DesktopSidebarLayout: React.FC<DesktopSidebarLayoutProps> = ({ live = true, ...props }) =>
  live ? (
    <LiveProvider>
      <SidebarShell {...props} live={true} />
    </LiveProvider>
  ) : (
    <SidebarShell {...props} live={false} />
  );

// Convenience Layout wrapper for Instructor
export const InstructorLayout: React.FC = () => {
  const pendingAnomaliesCount = useSessions({ review_status: 'PENDING_REVIEW', limit: 1 }).data?.total ?? 0;
  const pendingEndorsementsCount = useRoomUseRequests({ status: ['PENDING_ENDORSEMENT'], limit: 1 }, true, 30_000).data?.total ?? 0;
  const activeSessionsQuery = useSessions({ active: true, limit: 200 });
  const activeSessions = activeSessionsQuery.data?.items ?? [];
  const occupiedCount = activeSessions.filter((s) => s.status === 'OCCUPIED').length;
  const unseatedCount = activeSessions.filter((s) => s.status === 'PENDING_SEAT' || s.status === 'AWAITING_TIMEOUT').length;

  const navGroups: NavGroup[] = [
    {
      label: 'Live Supervision',
      items: [
        {
          to: '/instructor',
          label: 'Live Seat Map',
          icon: Monitor,
          badgeCount: occupiedCount > 0 ? occupiedCount : undefined,
          badgeVariant: 'teal',
        },
        {
          to: '/instructor/anomalies',
          label: 'Anomaly Review Queue',
          icon: ShieldAlert,
          badgeCount: pendingAnomaliesCount,
          badgeVariant: pendingAnomaliesCount > 0 ? 'red' : undefined,
        },
      ],
    },
    {
      label: 'Academics & Records',
      items: [
        {
          to: '/instructor/classes',
          label: 'My Classes & Rosters',
          icon: BookOpen,
        },
        {
          to: '/instructor/logs',
          label: 'Attendance & Reports',
          icon: FileSpreadsheet,
        },
        {
          to: '/instructor/requests',
          label: 'Room Requests',
          icon: FileText,
          badgeCount: pendingEndorsementsCount,
          badgeVariant: pendingEndorsementsCount > 0 ? 'amber' : undefined,
        },
      ],
    },
  ];

  const footerSummary = (occupiedCount > 0 || unseatedCount > 0) ? (
    <div className="pt-2">
      <div className="p-2.5 rounded-xl bg-surface-low/80 border border-hairline text-xs space-y-1.5 shadow-2xs">
        <div className="flex items-center justify-between text-[10px] font-mono font-bold uppercase tracking-wider text-ink-muted">
          <span>Active Students</span>
          <span className="flex items-center gap-1 text-status-teal-text">
            <span className="size-1.5 rounded-full bg-status-teal-dot" />
            Live
          </span>
        </div>
        <div className="flex items-center justify-between text-xs">
          <span className="text-ink-secondary">Seated:</span>
          <span className="font-mono font-semibold text-ink tabular-nums">{occupiedCount}</span>
        </div>
        {unseatedCount > 0 && (
          <div className="flex items-center justify-between text-xs">
            <span className="text-ink-secondary">Door Queue:</span>
            <span className="font-mono font-semibold text-status-amber-text tabular-nums">{unseatedCount}</span>
          </div>
        )}
      </div>
    </div>
  ) : null;

  return (
    <DesktopSidebarLayout
      role="INSTRUCTOR"
      navGroups={navGroups}
      footerSlot={footerSummary}
    />
  );
};

// Convenience Layout wrapper for Custodian
export const CustodianLayout: React.FC = () => {
  const pendingAnomaliesCount = useSessions({ review_status: 'PENDING_REVIEW', limit: 1 }).data?.total ?? 0;
  const labs = useLabs().data ?? [];
  const offlineKiosksCount = labs.filter((l) => l.is_active && Boolean(l.kiosk_id) && !l.kiosk_online).length;
  const pendingApprovalsCount = useRoomUseRequests({ status: ['PENDING_CUSTODIAN_APPROVAL'], limit: 1 }, true, 30_000).data?.total ?? 0;

  const navGroups: NavGroup[] = [
    {
      label: 'Live Operations',
      items: [
        {
          to: '/custodian/live-map',
          label: 'Live Map',
          icon: MapIcon,
          badgeCount: pendingAnomaliesCount,
          badgeVariant: pendingAnomaliesCount > 0 ? 'red' : undefined,
        },
        {
          to: '/custodian/lab-attendance',
          label: 'Lab Attendance',
          icon: ClipboardList,
        },
        {
          to: '/custodian/audit',
          label: 'PC Usage History',
          icon: History,
        },
      ],
    },
    {
      label: 'Facilities & Hardware',
      items: [
        {
          to: '/custodian',
          label: 'Laboratories',
          icon: Building2,
          badgeCount: offlineKiosksCount,
          badgeVariant: offlineKiosksCount > 0 ? 'amber' : undefined,
        },
        {
          to: '/custodian/workstations',
          label: 'Workstations',
          icon: Monitor,
        },
      ],
    },
    {
      label: 'People & Academics',
      items: [
        {
          to: '/custodian/people',
          label: 'People',
          icon: Users,
        },
        {
          to: '/custodian/enrollment',
          label: 'Bulk Enrollment',
          icon: CreditCard,
        },
        {
          to: '/custodian/schedules',
          label: 'Schedules',
          icon: CalendarDays,
        },
        {
          to: '/custodian/requests',
          label: 'Room Requests',
          icon: FileText,
          badgeCount: pendingApprovalsCount,
          badgeVariant: pendingApprovalsCount > 0 ? 'amber' : undefined,
        },
      ],
    },
  ];

  return <DesktopSidebarLayout role="CUSTODIAN" navGroups={navGroups} />;
};

// Convenience Layout wrapper for Admin (never connects to the live WebSocket)
export const AdminLayout: React.FC = () => {
  const systemStatus = useSystemStatus().data;
  const degradedHealthCount = systemStatus
    ? (systemStatus.db.up ? 0 : 1) + (systemStatus.mqtt.connected ? 0 : 1) + (systemStatus.ticker.stale ? 1 : 0)
    : 0;
  const backupAlertCount =
    systemStatus?.backup?.enabled && (systemStatus.backup.last_attempt_ok === false || systemStatus.backup.stale) ? 1 : 0;

  const navGroups: NavGroup[] = [
    {
      label: 'System',
      items: [
        {
          to: '/admin',
          label: 'System Health',
          icon: Activity,
          badgeCount: degradedHealthCount,
          badgeVariant: degradedHealthCount > 0 ? 'red' : undefined,
        },
        { to: '/admin/audit', label: 'Audit Log', icon: ScrollText },
      ],
    },
    {
      label: 'Administration',
      items: [
        { to: '/admin/accounts', label: 'Accounts', icon: UserCog },
        { to: '/admin/semesters', label: 'Semesters', icon: CalendarRange },
        {
          to: '/admin/backups',
          label: 'Backups',
          icon: DatabaseBackup,
          badgeCount: backupAlertCount,
          badgeVariant: backupAlertCount > 0 ? 'red' : undefined,
        },
      ],
    },
  ];

  return <DesktopSidebarLayout role="ADMIN" live={false} navGroups={navGroups} />;
};
