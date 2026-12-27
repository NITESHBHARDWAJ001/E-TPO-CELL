import { useOfflineNotice } from '@/lib/offline';
import { ALL_WORKSPACES, dashboardPath } from '@/lib/dashboard';
import { useCompanyAddon } from '@/modules/company-drive/CompanyPages';
import { useEffect, useMemo, useState, type ComponentType } from 'react';
import { Link, NavLink, Outlet, useLocation, useMatch, useNavigate } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Command } from 'cmdk';
import {
  LuBell, LuBuilding2, LuCalendarRange, LuChevronDown, LuChevronsUpDown, LuClipboardCheck, LuFileClock, LuGauge, LuHistory, LuInbox, LuKeyRound,
  LuLayoutGrid, LuLogOut, LuMail, LuMenu, LuMoon, LuPlus, LuSearch, LuSettings, LuShieldCheck, LuSun, LuUser, LuUsers, LuX,
  LuIdCard, LuGraduationCap, LuUpload, LuUserRound, LuContact, LuHandshake, LuBriefcase, LuCalendarDays,
  LuBug, LuHeartHandshake, LuMapPinned, LuNotebookPen, LuFileSpreadsheet, LuFactory, LuClock, LuChartColumn, LuMegaphone, LuTrophy, LuScale, LuRocket, LuGift, LuBookOpen, LuListChecks, LuCircleHelp, LuMessagesSquare, LuTarget, LuListTodo,
} from 'react-icons/lu';
import { Logo } from '@/components/brand/logo';
import { Button } from '@/components/ui/button';
import { Avatar, Badge } from '@/components/ui/primitives';
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger,
  Popover, PopoverContent, PopoverTrigger,
} from '@/components/ui/overlays';
import { useAuth } from '@/lib/auth';
import { api } from '@/lib/api';
import { cn, timeAgo } from '@/lib/utils';
import { orgMeQuery } from '@/lib/org';
import type { Notification, OrgMe, Paged } from '@/types/api';

interface NavItem {
  to: string;
  label: string;
  icon: ComponentType<{ className?: string }>;
  perms?: string[];
  /** Limit to one membership type (e.g. staff-only views that students could otherwise reach by permission). */
  userType?: 'ORGANIZATION_STAFF' | 'STUDENT_ALUMNI';
  end?: boolean;
  /** Reached from another page and from "Jump to", so it is left out of the side menu. `under` is the menu entry to light up. */
  under?: string;
}
interface NavGroup {
  title?: string;
  /** Closed until opened, or until one of its pages is showing. */
  folded?: boolean;
  items: NavItem[];
}

const platformNav: NavGroup[] = [
  {
    title: 'Platform',
    items: [
      { to: '/app/platform', label: 'Dashboard', icon: LuGauge, end: true },
      { to: '/app/platform/requests', label: 'Registration requests', icon: LuInbox },
      { to: '/app/platform/organizations', label: 'Organizations', icon: LuBuilding2 },
      { to: '/app/platform/users', label: 'Users', icon: LuUsers },
      { to: '/app/platform/audit', label: 'Audit log', icon: LuFileClock },
      { to: '/app/platform/privacy', label: 'Privacy requests', icon: LuShieldCheck },
      { to: '/app/platform/errors', label: 'Errors', icon: LuBug },
    ],
  },
];

const orgNav = (base: string): NavGroup[] => [
  {
    items: [{ to: base, label: 'Dashboard', icon: LuLayoutGrid, end: true }],
  },
  {
    title: 'People',
    items: [
      { to: `${base}/members`, label: 'Members', icon: LuUsers, perms: ['membership.read'] },
      { to: `${base}/invitations`, label: 'Invitations', icon: LuMail, perms: ['membership.invite'] },
    ],
  },
  {
    title: 'Students',
    items: [
      { to: `${base}/profile`, label: 'My profile', icon: LuIdCard, perms: ['student.profile.update.own', 'student.profile.read.own'] },
      { to: `${base}/students`, label: 'Students', icon: LuGraduationCap, perms: ['student.profile.read'] },
      { to: `${base}/students/import`, label: 'Bulk import', icon: LuUpload, perms: ['student.create'] },
      { to: `${base}/students/marks`, label: 'Load marks', icon: LuFileSpreadsheet, perms: ['student.update'], userType: 'ORGANIZATION_STAFF' },
    ],
  },
  {
    title: 'Alumni',
    items: [
      { to: `${base}/alumni/me`, label: 'My alumni profile', icon: LuUserRound, perms: ['alumni.profile.update.own'] },
      { to: `${base}/alumni/directory`, label: 'Directory', icon: LuContact, perms: ['alumni.read'] },
      { to: `${base}/alumni/mentorship`, label: 'Mentorship', icon: LuHandshake, perms: ['mentorship.request', 'alumni.mentor'] },
      { to: `${base}/alumni/referrals`, label: 'Referrals', icon: LuBriefcase, perms: ['alumni.read'] },
      { to: `${base}/alumni/events`, label: 'Events', icon: LuCalendarDays, perms: ['alumni.read', 'alumni.event.register', 'alumni.manage'] },
    ],
  },
  {
    title: 'Placements',
    items: [
      { to: `${base}/opportunities`, label: 'Opportunities', icon: LuRocket, perms: ['placement.application.apply'] },
      { to: `${base}/plan`, label: 'My plan', icon: LuMapPinned, perms: ['placement.application.apply'], userType: 'STUDENT_ALUMNI' },
      { to: `${base}/my-offers`, label: 'My offers', icon: LuGift, perms: ['placement.application.apply'] },
      { to: `${base}/placements`, label: 'Overview', icon: LuChartColumn, perms: ['placement.application.read'], userType: 'ORGANIZATION_STAFF', end: true },
      { to: `${base}/drives`, label: 'Drives', icon: LuBriefcase, perms: ['placement.drive.read'], userType: 'ORGANIZATION_STAFF' },
      { to: `${base}/offers`, label: 'Offers', icon: LuTrophy, perms: ['placement.offer.manage', 'placement.application.read'], userType: 'ORGANIZATION_STAFF' },
      // Shown only where the college has the company drive add-on on (see below).
      { to: `${base}/campus-visits`, label: 'Campus visits', icon: LuCalendarRange, perms: ['placement.drive.manage'], userType: 'ORGANIZATION_STAFF' },
      { to: `${base}/placements/check-on`, label: 'Students to check on', icon: LuHeartHandshake, perms: ['student.profile.read'], userType: 'ORGANIZATION_STAFF' },
      { to: `${base}/placements/seasons`, label: 'Seasons', icon: LuCalendarRange, perms: ['placement.application.read'], userType: 'ORGANIZATION_STAFF' },
      { to: `${base}/placements/policy`, label: 'Placement policy', icon: LuScale, perms: ['placement.policy.manage'] },
    ],
  },
  {
    title: 'Skill development',
    items: [
      { to: `${base}/preparation`, label: 'My preparation', icon: LuTarget, perms: ['preparation.task.submit'], userType: 'STUDENT_ALUMNI' },
      { to: `${base}/learning/tasks/mine`, label: 'My tasks', icon: LuListTodo, perms: ['preparation.task.submit'], userType: 'STUDENT_ALUMNI' },
      { to: `${base}/learning`, label: 'Learning', icon: LuBookOpen, perms: ['preparation.program.read', 'preparation.program.create'], end: true },
      { to: `${base}/learning/tasks`, label: 'Tasks', icon: LuClipboardCheck, perms: ['preparation.task.assign', 'preparation.task.review'], userType: 'ORGANIZATION_STAFF', end: true },
      { to: `${base}/assessments`, label: 'Assessments', icon: LuListChecks, perms: ['assessment.manage', 'assessment.results.read', 'assessment.attempt'] },
      { to: `${base}/questions`, label: 'Question bank', icon: LuCircleHelp, perms: ['assessment.manage'] },
      { to: `${base}/interviews`, label: 'Mock interviews', icon: LuMessagesSquare, perms: ['interview.ai.practice', 'interview.ai.manage', 'interview.ai.review'] },
      { to: `${base}/experiences`, label: 'Interview experiences', icon: LuNotebookPen, perms: ['placement.drive.read', 'alumni.read'] },
    ],
  },
  {
    title: 'Employers',
    items: [
      { to: `${base}/companies`, label: 'Companies', icon: LuFactory, perms: ['company.read'] },
      { to: `${base}/follow-ups`, label: 'Follow-ups', icon: LuClock, perms: ['company.read'] },
    ],
  },
  {
    title: 'Communication',
    items: [
      { to: `${base}/announcements`, label: 'Announcements', icon: LuMegaphone },
      { to: `${base}/ask`, label: 'Ask the placement office', icon: LuCircleHelp, perms: ['placement.application.apply'], userType: 'STUDENT_ALUMNI' },
      { to: `${base}/ask`, label: 'Student questions', icon: LuCircleHelp, perms: ['placement.drive.manage'], userType: 'ORGANIZATION_STAFF' },
    ],
  },
  {
    title: 'Insights',
    items: [
      { to: `${base}/analytics`, label: 'Analytics', icon: LuChartColumn, perms: ['analytics.view.organization', 'analytics.view.department'] },
    ],
  },
  {
    title: 'Access control',
    items: [
      { to: `${base}/roles`, label: 'Roles & permissions', icon: LuKeyRound, perms: ['role.read'] },
      { to: `${base}/role-history`, label: 'Assignment history', icon: LuHistory, perms: ['role.read'] },
    ],
  },
  {
    title: 'Institution',
    items: [
      { to: `${base}/academics`, label: 'Academic structure', icon: LuCalendarRange, perms: ['academics.read', 'academics.manage'], userType: 'ORGANIZATION_STAFF' },
      { to: `${base}/settings`, label: 'Settings', icon: LuSettings, perms: ['organization.settings.read', 'organization.settings.manage'] },
      { to: `${base}/audit`, label: 'Audit log', icon: LuClipboardCheck, perms: ['audit.read'] },
    ],
  },
];

/** Students who can apply get a shorter menu, in the order they use it. */
const studentNav = (base: string): NavGroup[] => [
  {
    items: [
      { to: base, label: 'Home', icon: LuLayoutGrid, end: true },
      { to: `${base}/profile`, label: 'My profile', icon: LuIdCard, perms: ['student.profile.update.own', 'student.profile.read.own'] },
      { to: `${base}/announcements`, label: 'Announcements', icon: LuMegaphone },
    ],
  },
  {
    title: 'Placements',
    items: [
      { to: `${base}/opportunities`, label: 'Drives', icon: LuRocket },
      { to: `${base}/my-offers`, label: 'My offers', icon: LuGift },
      { to: `${base}/plan`, label: 'My plan', icon: LuMapPinned },
      { to: `${base}/ask`, label: 'Ask the placement office', icon: LuCircleHelp },
    ],
  },
  {
    title: 'Preparation',
    items: [
      { to: `${base}/preparation`, label: 'My preparation', icon: LuTarget, perms: ['preparation.task.submit'] },
      { to: `${base}/learning/tasks/mine`, label: 'My tasks', icon: LuListTodo, perms: ['preparation.task.submit'], under: `${base}/preparation` },
      { to: `${base}/learning`, label: 'Learning programmes', icon: LuBookOpen, perms: ['preparation.program.read'], under: `${base}/preparation` },
      { to: `${base}/assessments`, label: 'Practice tests', icon: LuListChecks, perms: ['assessment.attempt'] },
      { to: `${base}/interviews`, label: 'Mock interviews', icon: LuMessagesSquare, perms: ['interview.ai.practice'] },
      { to: `${base}/experiences`, label: 'Interview experiences', icon: LuNotebookPen, perms: ['placement.drive.read', 'alumni.read'] },
    ],
  },
  {
    title: 'Alumni and events',
    folded: true,
    items: [
      { to: `${base}/alumni/me`, label: 'My alumni profile', icon: LuUserRound, perms: ['alumni.profile.update.own'] },
      { to: `${base}/alumni/directory`, label: 'Directory', icon: LuContact, perms: ['alumni.read'] },
      { to: `${base}/alumni/mentorship`, label: 'Mentorship', icon: LuHandshake, perms: ['mentorship.request', 'alumni.mentor'] },
      { to: `${base}/alumni/referrals`, label: 'Referrals', icon: LuBriefcase, perms: ['alumni.read'] },
      { to: `${base}/alumni/events`, label: 'Events', icon: LuCalendarDays, perms: ['alumni.read', 'alumni.event.register'] },
    ],
  },
];

function useTheme() {
  const [dark, setDark] = useState(() => localStorage.getItem('etpo-theme') === 'dark');
  useEffect(() => {
    document.documentElement.classList.toggle('dark', dark);
    localStorage.setItem('etpo-theme', dark ? 'dark' : 'light');
  }, [dark]);
  return { dark, toggle: () => setDark((d) => !d) };
}

function OfflineBanner() {
  const at = useOfflineNotice();
  if (!at) return null;
  return <div role="status" className="border-b border-warning/35 bg-warning/10 px-4 py-2 text-center text-sm">You are offline. Showing the copy saved on this device at {new Date(at).toLocaleString()}. Applying, saving and other actions need a connection.</div>;
}

export function AppLayout() {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const orgMatch = useMatch('/app/org/:orgId/*');
  const orgId = orgMatch?.params.orgId;
  const isPlatform = pathname.startsWith('/app/platform');
  const recruiterId = useMatch('/app/recruiter/:rid/*')?.params.rid;
  const recruiterAccount = user?.recruiterAccounts?.find((r) => r.id === recruiterId);
  const companyAddon = Boolean(useCompanyAddon(recruiterId).data?.enabled);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const theme = useTheme();
  // Shares the cache entry with OrgGate, so this never issues a second request.
  const { data: orgMeData } = useQuery({ ...orgMeQuery(orgId ?? ''), enabled: Boolean(orgId), retry: false });
  const orgMe: OrgMe | null = orgId ? (orgMeData ?? null) : null;

  const managesVisits = Boolean(orgMe?.userType === 'ORGANIZATION_STAFF' && orgMe.permissions['placement.drive.manage']?.organization);
  const visitsOn = Boolean(useQuery({ queryKey: ['org', orgId, 'company-drive', 'settings'], queryFn: () => api.get<{ enabled: boolean }>(`/orgs/${orgId}/company-drive/settings`), enabled: managesVisits, retry: false }).data?.enabled) && managesVisits;

  useEffect(() => setMobileOpen(false), [pathname]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setPaletteOpen((o) => !o);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const groups = useMemo<NavGroup[]>(() => {
    if (isPlatform) return platformNav;
    if (recruiterId) {
      const r = `/app/recruiter/${recruiterId}`;
      return [{ title: 'Recruiter portal', items: [{ to: r, label: 'Dashboard', icon: LuLayoutGrid, end: true }, ...(companyAddon ? [{ to: `${r}/console`, label: 'Drive console', icon: LuGauge }, { to: `${r}/visits`, label: 'Campus visits', icon: LuCalendarRange }] : []), { to: `${r}/drives/new`, label: 'Propose a drive', icon: LuPlus }, { to: `${r}/offers`, label: 'Offers', icon: LuTrophy }] }, { items: [{ to: '/app', label: 'All workspaces', icon: LuBuilding2, end: true }] }];
    }
    if (orgId && orgMe) {
      const can = (p: string) => Boolean(orgMe.permissions[p]);
      const nav = orgMe.userType === 'STUDENT_ALUMNI' && can('placement.application.apply') ? studentNav : orgNav;
      return nav(`/app/org/${orgId}`)
        .map((g) => ({ ...g, items: g.items.filter((i) => (!i.perms || i.perms.some(can)) && (!i.userType || i.userType === orgMe.userType) && (visitsOn || !i.to.endsWith('/campus-visits'))) }))
        .filter((g) => g.items.length);
    }
    return [{ items: [{ to: ALL_WORKSPACES, label: 'My workspaces', icon: LuLayoutGrid, end: true }, { to: '/app/join', label: 'Join an organization', icon: LuPlus }] }];
  }, [isPlatform, orgId, orgMe, recruiterId, companyAddon, visitsOn]);

  // The dashboard of whatever workspace is open; outside one, the person's own.
  const dashboard = isPlatform ? '/app/platform' : orgId ? `/app/org/${orgId}` : recruiterId ? `/app/recruiter/${recruiterId}` : dashboardPath(user);

  const activeMemberships = user?.memberships.filter((m) => m.status === 'ACTIVE' && m.organization.status === 'ACTIVE') ?? [];
  const contextLabel = isPlatform ? 'Platform console' : orgMe ? orgMe.organization.name : recruiterAccount ? recruiterAccount.company.name : 'Personal';

  // The longest matching address wins, so "Load marks" doesn't also light up "Students".
  const current = groups.flatMap((g) => g.items).filter((i) => pathname === i.to || (!i.end && pathname.startsWith(`${i.to}/`))).sort((a, b) => b.to.length - a.to.length)[0];
  const here = current?.under ?? current?.to;
  const [unfolded, setUnfolded] = useState(false);

  const shown = (g: NavGroup) => !g.folded || unfolded || g.items.some((i) => i.to === here);

  const sidebar = (
    <div className="flex h-full flex-col bg-sidebar text-sidebar-foreground">
      <div className="flex h-14 items-center px-4">
        <Link to="/app" aria-label="Workspace home">
          <Logo inverted />
        </Link>
      </div>
      {/* Context switcher */}
      <div className="px-3 pb-3">
        <DropdownMenu>
          <DropdownMenuTrigger className="flex w-full items-center gap-2.5 rounded-lg border border-white/10 bg-white/5 px-2.5 py-2 text-left transition-colors hover:bg-white/10 cursor-pointer">
            <span className="flex size-7 items-center justify-center rounded-md bg-teal/20 text-teal">
              {isPlatform ? <LuShieldCheck className="size-4" /> : <LuBuilding2 className="size-4" />}
            </span>
            <span className="min-w-0 flex-1">
              <span className="block truncate text-[13px] font-semibold text-white">{contextLabel}</span>
              <span className="block truncate text-[11px] text-sidebar-muted">{isPlatform ? 'Super admin' : orgMe ? orgMe.roles.map((r) => r.replace(/_/g, ' ').toLowerCase()).join(', ') || 'Member' : recruiterAccount ? `Recruiter · ${recruiterAccount.organization.name}` : 'No workspace selected'}</span>
            </span>
            <LuChevronsUpDown className="size-4 text-sidebar-muted" />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="w-64">
            {user?.isPlatformAdmin && (
              <>
                <DropdownMenuLabel>Platform</DropdownMenuLabel>
                <DropdownMenuItem onSelect={() => navigate('/app/platform')}>
                  <LuShieldCheck /> Platform console
                </DropdownMenuItem>
                <DropdownMenuSeparator />
              </>
            )}
            <DropdownMenuLabel>Organizations</DropdownMenuLabel>
            {activeMemberships.length === 0 && <div className="px-2 py-1.5 text-sm text-muted-foreground">No active memberships</div>}
            {activeMemberships.map((m) => (
              <DropdownMenuItem key={m.id} onSelect={() => navigate(`/app/org/${m.organization.id}`)}>
                <LuBuilding2 /> <span className="truncate">{m.organization.name}</span>
              </DropdownMenuItem>
            ))}
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={() => navigate(ALL_WORKSPACES)}>
              <LuLayoutGrid /> All workspaces
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => navigate('/app/join')}>
              <LuPlus /> Join an organization
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      <nav className="flex-1 space-y-5 overflow-y-auto px-3 py-2" aria-label="Workspace">
        {groups.map((g, gi) => (
          <div key={g.title ?? gi}>
            {g.folded ? (
              <button type="button" aria-expanded={shown(g)} onClick={() => setUnfolded((v) => !v)} className="mb-1.5 flex w-full cursor-pointer items-center justify-between rounded px-2.5 py-1 text-[10.5px] font-semibold uppercase tracking-[0.08em] text-sidebar-muted hover:text-white">
                {g.title}<LuChevronDown className={cn('size-3.5 transition-transform', shown(g) && 'rotate-180')} />
              </button>
            ) : g.title && <div className="mb-1.5 px-2.5 text-[10.5px] font-semibold uppercase tracking-[0.08em] text-sidebar-muted">{g.title}</div>}
            <ul className="space-y-0.5" hidden={!shown(g)}>
              {g.items.filter((i) => !i.under).map((i) => (
                <li key={i.to}>
                  <NavLink
                    to={i.to}
                    end={i.end}
                    className={() =>
                      cn(
                        'flex items-center gap-2.5 rounded-md px-2.5 py-1.5 text-[13.5px] font-medium transition-colors',
                        i.to === here ? 'bg-sidebar-active text-white' : 'text-sidebar-foreground/85 hover:bg-white/5 hover:text-white',
                      )
                    }
                  >
                    {() => (
                      <>
                        <i.icon className={cn('size-4', i.to === here ? 'text-teal' : 'text-sidebar-muted')} />
                        {i.label}
                      </>
                    )}
                  </NavLink>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </nav>
      <div className="border-t border-white/10 p-3 text-[11px] text-sidebar-muted">
        Press <kbd className="rounded border border-white/15 px-1 py-px font-sans">Ctrl</kbd> <kbd className="rounded border border-white/15 px-1 py-px font-sans">K</kbd> to jump anywhere
      </div>
    </div>
  );

  return (
    <div className="flex min-h-dvh bg-background">
      <aside className="sticky top-0 hidden h-dvh w-64 shrink-0 lg:block">{sidebar}</aside>
      {mobileOpen && (
        <div className="fixed inset-0 z-50 lg:hidden">
          <div className="absolute inset-0 bg-black/40" onClick={() => setMobileOpen(false)} />
          <div className="absolute inset-y-0 left-0 w-72 shadow-xl">{sidebar}</div>
          <button className="absolute left-[18.5rem] top-3 rounded-md bg-card p-2 cursor-pointer" onClick={() => setMobileOpen(false)} aria-label="Close menu">
            <LuX className="size-5" />
          </button>
        </div>
      )}

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 flex h-14 items-center gap-3 border-b bg-background/90 px-4 backdrop-blur sm:px-6">
          <button className="rounded-md p-1.5 lg:hidden cursor-pointer" onClick={() => setMobileOpen(true)} aria-label="Open menu">
            <LuMenu className="size-5" />
          </button>
          <Button variant="ghost" size="sm" asChild>
            <NavLink to={dashboard} end aria-label="Dashboard" className={({ isActive }) => (isActive ? 'bg-muted' : '')}>
              <LuLayoutGrid /> <span className="hidden sm:inline">Dashboard</span>
            </NavLink>
          </Button>
          <Breadcrumbs orgName={orgMe?.organization.name} recruiterCompany={recruiterAccount?.company.name} />
          <div className="ml-auto flex items-center gap-1.5">
            <button
              onClick={() => setPaletteOpen(true)}
              className="hidden h-8 items-center gap-2 rounded-md border bg-card px-2.5 text-[13px] text-muted-foreground hover:bg-muted sm:flex cursor-pointer"
            >
              <LuSearch className="size-3.5" /> Jump to…
              <kbd className="ml-4 rounded border px-1 text-[10px]">Ctrl K</kbd>
            </button>
            <Button variant="ghost" size="icon-sm" onClick={theme.toggle} aria-label="Toggle dark mode">
              {theme.dark ? <LuSun /> : <LuMoon />}
            </Button>
            <NotificationBell />
            <DropdownMenu>
              <DropdownMenuTrigger className="rounded-full cursor-pointer" aria-label="Account menu">
                <Avatar name={user?.fullName ?? '?'} />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-60">
                <div className="px-2 py-2">
                  <div className="truncate text-sm font-semibold">{user?.fullName}</div>
                  <div className="truncate text-xs text-muted-foreground">{user?.email}</div>
                </div>
                <DropdownMenuSeparator />
                <DropdownMenuItem onSelect={() => navigate('/app/account')}>
                  <LuUser /> Account & security
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={() => navigate('/app/notifications')}>
                  <LuBell /> Notifications
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem onSelect={() => logout().then(() => navigate('/login'))}>
                  <LuLogOut /> Sign out
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </header>
        {user && !user.emailVerified && <VerifyEmailBanner />}
        <OfflineBanner />
        <main className="mx-auto w-full max-w-7xl flex-1 px-4 py-6 sm:px-6 lg:px-8">
          <Outlet />
        </main>
      </div>
      <CommandPalette open={paletteOpen} onOpenChange={setPaletteOpen} groups={groups} />
    </div>
  );
}

const SEGMENT_LABELS: Record<string, string> = {
  platform: 'Platform', requests: 'Registration requests', organizations: 'Organizations', users: 'Users', audit: 'Audit log', privacy: 'Privacy requests',
  members: 'Members', invitations: 'Invitations', roles: 'Roles', 'role-history': 'Assignment history', academics: 'Academic structure',
  errors: 'Errors', seasons: 'Seasons', 'check-on': 'Students to check on', day: 'Drive day', marks: 'Load marks', plan: 'My plan', experiences: 'Interview experiences', ask: 'Questions',
  settings: 'Settings', notifications: 'Notifications', account: 'Account', join: 'Join an organization', new: 'New',
  students: 'Students', profile: 'My profile', import: 'Bulk import', alumni: 'Alumni', directory: 'Directory', mentorship: 'Mentorship',
  referrals: 'Referrals', events: 'Events', me: 'My alumni profile',
  companies: 'Companies', analytics: 'Analytics', announcements: 'Announcements', discover: 'Discover', 'follow-ups': 'Follow-ups', drives: 'Drives', edit: 'Edit', placements: 'Placements', policy: 'Placement policy', offers: 'Offers',
  opportunities: 'Drives', preparation: 'My preparation', learning: 'Learning', tasks: 'Tasks', mine: 'My tasks', reviews: 'Review queue', groups: 'Student groups', questions: 'Question bank', interviews: 'Mock interviews', assessments: 'Assessments', results: 'Results', attempts: 'Attempt', 'my-offers': 'My offers', attend: 'Attendance', recruiter: 'Recruiter portal', 'campus-visits': 'Campus visits', visits: 'Campus visits', 'company-network': 'All colleges',
};

function Breadcrumbs({ orgName, recruiterCompany }: { orgName?: string; recruiterCompany?: string }) {
  const { pathname } = useLocation();
  const parts = pathname.split('/').filter(Boolean).slice(1); // drop "app"
  const crumbs: { label: string; to: string }[] = [];
  let acc = '/app';
  for (let i = 0; i < parts.length; i++) {
    const p = parts[i]!;
    acc += `/${p}`;
    if (p === 'org') continue;
    if (parts[i - 1] === 'org') {
      crumbs.push({ label: orgName ?? 'Organization', to: acc });
      continue;
    }
    if (parts[0] === 'recruiter' && i === 1) {
      crumbs.push({ label: recruiterCompany ?? 'Company', to: acc });
      continue;
    }
    // Path segments with no page of their own (e.g. /recruiter/:rid/drives, /org/:id/attend) are skipped.
    if ((parts[0] === 'recruiter' && p === 'drives') || p === 'attend') continue;
    // /assessments/:id/attempts and /results have no list page; students' "tasks" segment is followed by "mine".
    if (p === 'attempts' || p === 'results' || (p === 'tasks' && parts[i + 1] === 'mine')) continue;
    if (parts[i - 1] === 'attempts' || parts[i - 1] === 'results') {
      crumbs.push({ label: parts[i - 1] === 'attempts' ? 'Attempt' : 'Result', to: acc });
      continue;
    }
    crumbs.push({ label: SEGMENT_LABELS[p] ?? 'Details', to: acc });
  }
  if (!crumbs.length) crumbs.push({ label: 'Workspaces', to: ALL_WORKSPACES });
  return (
    <nav aria-label="Breadcrumb" className="min-w-0">
      <ol className="flex items-center gap-1.5 truncate text-[13px]">
        {crumbs.map((c, i) => (
          <li key={c.to} className={cn('min-w-0 items-center gap-1.5', i === crumbs.length - 1 ? 'flex' : 'hidden sm:flex')}>
            {i > 0 && <span className="hidden text-muted-foreground/60 sm:inline">/</span>}
            {i === crumbs.length - 1 ? (
              <span className="truncate font-medium text-foreground">{c.label}</span>
            ) : (
              <Link to={c.to} className="truncate text-muted-foreground hover:text-foreground">
                {c.label}
              </Link>
            )}
          </li>
        ))}
      </ol>
    </nav>
  );
}

function NotificationBell() {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const { data } = useQuery({
    queryKey: ['notifications', 'bell'],
    queryFn: () => api.get<Paged<Notification> & { unread: number }>('/notifications', { pageSize: 8 }),
    refetchInterval: 60_000,
  });
  const readAll = useMutation({
    mutationFn: () => api.post('/notifications/read-all'),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['notifications'] }),
  });
  const markRead = useMutation({
    mutationFn: (id: string) => api.post(`/notifications/${id}/read`),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['notifications'] }),
  });
  const unread = data?.unread ?? 0;
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button variant="ghost" size="icon-sm" className="relative" aria-label={`Notifications${unread ? `, ${unread} unread` : ''}`}>
          <LuBell />
          {unread > 0 && <span className="absolute right-1 top-1 size-2 rounded-full bg-teal ring-2 ring-background" />}
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-[22rem] p-0">
        <div className="flex items-center justify-between border-b px-4 py-2.5">
          <span className="text-sm font-semibold">Notifications</span>
          {unread > 0 && (
            <button className="text-xs font-medium text-primary hover:underline cursor-pointer" onClick={() => readAll.mutate()}>
              Mark all read
            </button>
          )}
        </div>
        <div className="max-h-96 overflow-y-auto">
          {!data?.items.length ? (
            <div className="px-4 py-10 text-center text-sm text-muted-foreground">You’re all caught up.</div>
          ) : (
            data.items.map((n) => (
              <button
                key={n.id}
                className={cn('block w-full border-b px-4 py-3 text-left last:border-0 hover:bg-muted/50 cursor-pointer', !n.readAt && 'bg-accent/30')}
                onClick={() => {
                  if (!n.readAt) markRead.mutate(n.id);
                  if (n.link) navigate(n.link);
                }}
              >
                <div className="flex items-start gap-2">
                  {!n.readAt && <span className="mt-1.5 size-1.5 shrink-0 rounded-full bg-teal" />}
                  <div className="min-w-0">
                    <div className="text-[13px] font-medium leading-snug">{n.title}</div>
                    {n.body && <div className="mt-0.5 line-clamp-2 text-xs text-muted-foreground">{n.body}</div>}
                    <div className="mt-1 text-[11px] text-muted-foreground">{timeAgo(n.createdAt)}</div>
                  </div>
                </div>
              </button>
            ))
          )}
        </div>
        <Link to="/app/notifications" className="block border-t px-4 py-2 text-center text-xs font-medium text-primary hover:bg-muted/50">
          View all
        </Link>
      </PopoverContent>
    </Popover>
  );
}

function VerifyEmailBanner() {
  const [sent, setSent] = useState(false);
  const resend = useMutation({ mutationFn: () => api.post('/auth/resend-verification'), onSuccess: () => setSent(true) });
  return (
    <div className="border-b border-warning/30 bg-warning/10 px-6 py-2 text-[13px]">
      Verify your email address to unlock domain-based membership verification.{' '}
      {sent ? (
        <span className="font-medium">Verification email sent — check your inbox.</span>
      ) : (
        <button className="font-medium text-primary underline-offset-2 hover:underline cursor-pointer" onClick={() => resend.mutate()} disabled={resend.isPending}>
          Resend verification email
        </button>
      )}
    </div>
  );
}

function CommandPalette({ open, onOpenChange, groups }: { open: boolean; onOpenChange: (o: boolean) => void; groups: NavGroup[] }) {
  const navigate = useNavigate();
  const { user } = useAuth();
  if (!open) return null;
  const go = (to: string) => {
    onOpenChange(false);
    navigate(to);
  };
  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center bg-black/35 px-4 pt-[15vh]" onClick={() => onOpenChange(false)}>
      <Command
        label="Jump to"
        className="w-full max-w-lg overflow-hidden rounded-xl border bg-popover shadow-2xl"
        onClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => e.key === 'Escape' && onOpenChange(false)}
      >
        <div className="flex items-center gap-2 border-b px-3">
          <LuSearch className="size-4 text-muted-foreground" />
          <Command.Input autoFocus placeholder="Search pages and workspaces…" className="h-11 flex-1 bg-transparent text-sm outline-none placeholder:text-muted-foreground" />
        </div>
        <Command.List className="max-h-80 overflow-y-auto p-1.5">
          <Command.Empty className="px-3 py-6 text-center text-sm text-muted-foreground">No matches.</Command.Empty>
          {groups.map((g, gi) => (
            <Command.Group key={g.title ?? gi} heading={g.title ?? 'Pages'} className="[&_[cmdk-group-heading]]:px-2 [&_[cmdk-group-heading]]:py-1.5 [&_[cmdk-group-heading]]:text-[11px] [&_[cmdk-group-heading]]:font-medium [&_[cmdk-group-heading]]:text-muted-foreground">
              {g.items.map((i) => (
                <Command.Item key={i.to} value={`${g.title ?? ''} ${i.label}`} onSelect={() => go(i.to)} className="flex cursor-pointer items-center gap-2 rounded-md px-2 py-2 text-sm data-[selected=true]:bg-muted">
                  <i.icon className="size-4 text-muted-foreground" /> {i.label}
                </Command.Item>
              ))}
            </Command.Group>
          ))}
          <Command.Group heading="Workspaces" className="[&_[cmdk-group-heading]]:px-2 [&_[cmdk-group-heading]]:py-1.5 [&_[cmdk-group-heading]]:text-[11px] [&_[cmdk-group-heading]]:font-medium [&_[cmdk-group-heading]]:text-muted-foreground">
            {user?.isPlatformAdmin && (
              <Command.Item value="platform console" onSelect={() => go('/app/platform')} className="flex cursor-pointer items-center gap-2 rounded-md px-2 py-2 text-sm data-[selected=true]:bg-muted">
                <LuShieldCheck className="size-4 text-muted-foreground" /> Platform console
              </Command.Item>
            )}
            {user?.memberships
              .filter((m) => m.status === 'ACTIVE')
              .map((m) => (
                <Command.Item key={m.id} value={`org ${m.organization.name}`} onSelect={() => go(`/app/org/${m.organization.id}`)} className="flex cursor-pointer items-center gap-2 rounded-md px-2 py-2 text-sm data-[selected=true]:bg-muted">
                  <LuBuilding2 className="size-4 text-muted-foreground" /> {m.organization.name}
                  <Badge className="ml-auto">{m.userType === 'ORGANIZATION_STAFF' ? 'Staff' : 'Student'}</Badge>
                </Command.Item>
              ))}
            <Command.Item value="account security settings" onSelect={() => go('/app/account')} className="flex cursor-pointer items-center gap-2 rounded-md px-2 py-2 text-sm data-[selected=true]:bg-muted">
              <LuUser className="size-4 text-muted-foreground" /> Account & security
            </Command.Item>
          </Command.Group>
        </Command.List>
      </Command>
    </div>
  );
}
