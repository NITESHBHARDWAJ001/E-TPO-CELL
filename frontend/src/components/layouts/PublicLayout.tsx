import { dashboardPath } from '@/lib/dashboard';
import { useState } from 'react';
import { Link, NavLink, Outlet, useLocation } from 'react-router-dom';
import { LuMenu, LuX } from 'react-icons/lu';
import { useEffect } from 'react';
import { Logo } from '@/components/brand/logo';
import { Button } from '@/components/ui/button';
import { useAuth } from '@/lib/auth';
import { cn } from '@/lib/utils';

const nav = [
  { to: '/features', label: 'Platform' },
  { to: '/for-colleges', label: 'Colleges' },
  { to: '/for-students', label: 'Students' },
  { to: '/for-recruiters', label: 'Recruiters' },
  { to: '/alumni-network', label: 'Alumni' },
  { to: '/ai', label: 'AI & automation' },
];

export function PublicLayout() {
  const { status, user } = useAuth();
  const [open, setOpen] = useState(false);
  const { pathname } = useLocation();
  useEffect(() => {
    setOpen(false);
    window.scrollTo(0, 0);
  }, [pathname]);

  return (
    <div className="flex min-h-dvh flex-col bg-background">
      <header className="sticky top-0 z-40 border-b bg-background/85 backdrop-blur supports-[backdrop-filter]:bg-background/70">
        <div className="mx-auto flex h-16 max-w-6xl items-center gap-6 px-5">
          <Link to="/" aria-label="E-TPO home">
            <Logo />
          </Link>
          <nav className="hidden items-center gap-1 lg:flex" aria-label="Primary">
            {nav.map((n) => (
              <NavLink
                key={n.to}
                to={n.to}
                className={({ isActive }) =>
                  cn('rounded-md px-3 py-2 text-sm font-medium text-muted-foreground transition-colors hover:text-foreground', isActive && 'text-foreground')
                }
              >
                {n.label}
              </NavLink>
            ))}
          </nav>
          <div className="ml-auto hidden items-center gap-2 lg:flex">
            {status === 'authenticated' ? (
              <Button asChild>
                <Link to={dashboardPath(user)}>Dashboard</Link>
              </Button>
            ) : (
              <>
                <Button variant="ghost" asChild>
                  <Link to="/login">Sign in</Link>
                </Button>
                <Button asChild>
                  <Link to="/register-organization">Register your college</Link>
                </Button>
              </>
            )}
          </div>
          <button className="ml-auto rounded-md p-2 lg:hidden cursor-pointer" onClick={() => setOpen((o) => !o)} aria-label="Toggle menu" aria-expanded={open}>
            {open ? <LuX className="size-5" /> : <LuMenu className="size-5" />}
          </button>
        </div>
        {open && (
          <div className="border-t bg-background px-5 pb-5 pt-2 lg:hidden">
            <nav className="flex flex-col" aria-label="Mobile">
              {[...nav, { to: '/about', label: 'About' }, { to: '/faq', label: 'FAQ' }, { to: '/contact', label: 'Contact' }].map((n) => (
                <NavLink key={n.to} to={n.to} className="rounded-md px-2 py-2.5 text-[15px] font-medium hover:bg-muted">
                  {n.label}
                </NavLink>
              ))}
            </nav>
            <div className="mt-3 grid grid-cols-2 gap-2">
              <Button variant="outline" asChild>
                <Link to={status === 'authenticated' ? dashboardPath(user) : '/login'}>{status === 'authenticated' ? 'Dashboard' : 'Sign in'}</Link>
              </Button>
              <Button asChild>
                <Link to="/register-organization">Register college</Link>
              </Button>
            </div>
          </div>
        )}
      </header>

      <main className="flex-1">
        <Outlet />
      </main>

      <footer className="border-t bg-[var(--sidebar)] text-[var(--sidebar-foreground)]">
        <div className="mx-auto grid max-w-6xl gap-10 px-5 py-14 md:grid-cols-[1.4fr_1fr_1fr_1fr]">
          <div className="space-y-3">
            <Logo inverted />
            <p className="max-w-xs text-sm text-[var(--sidebar-muted)]">
              Placement management, employer intelligence and career development for colleges — one secure platform, isolated per institution.
            </p>
          </div>
          <FooterCol title="Product" links={[['/features', 'Platform features'], ['/ai', 'AI & automation'], ['/for-colleges', 'For colleges'], ['/for-recruiters', 'For recruiters']]} />
          <FooterCol title="People" links={[['/for-students', 'For students'], ['/alumni-network', 'Alumni network'], ['/register', 'Create an account'], ['/login', 'Sign in']]} />
          <FooterCol title="Company" links={[['/about', 'About'], ['/faq', 'FAQ'], ['/contact', 'Contact'], ['/privacy', 'Privacy notice'], ['/terms', 'Terms of use'], ['/cookies', 'Cookies'], ['/grievance', 'Grievance redressal'], ['/accessibility', 'Accessibility']]} />
        </div>
        <div className="border-t border-white/10">
          <div className="mx-auto flex max-w-6xl flex-col gap-2 px-5 py-5 text-xs text-[var(--sidebar-muted)] sm:flex-row sm:justify-between">
            <span>© {new Date().getFullYear()} E-TPO Platform</span>
            <span>AI feedback on this platform is advisory practice guidance — never a hiring decision.</span>
          </div>
        </div>
      </footer>
    </div>
  );
}

function FooterCol({ title, links }: { title: string; links: [string, string][] }) {
  return (
    <div>
      <div className="mb-3 text-xs font-semibold uppercase tracking-wider text-white/90">{title}</div>
      <ul className="space-y-2">
        {links.map(([to, label]) => (
          <li key={to}>
            <Link to={to} className="text-sm text-[var(--sidebar-muted)] transition-colors hover:text-white">
              {label}
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}
