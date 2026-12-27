import { Link, Outlet, useLocation } from 'react-router-dom';
import {
  BookOpen,
  Camera,
  Layers,
  LayoutDashboard,
  MessageCircle,
  Moon,
  Search,
  Settings,
  User,
  UtensilsCrossed,
  Wine,
} from 'lucide-react';
import { ToastContainer } from './Toast';
import { useAuth } from '../contexts';
import { APP_NAME } from '../lib/brand';

/**
 * The app shell: dark cellar chrome around pages that mostly still dress
 * themselves.
 *
 * Navigation follows 02-experience-design.md section 4.2. Five destinations,
 * same names and same order everywhere: Tonight, Cellar, Scan, Ask, Notes.
 * Phones and tablets get a bottom bar with Scan raised in the center.
 * At 1024px and up the same five move to a 240px left rail, where Scan
 * reads "Add bottles" because a desktop has no camera moment.
 *
 * Nothing the old app could reach became unreachable. Pages that did not
 * earn a primary slot (the old Dashboard, batch add, the restaurant
 * advisor, search) live as section tabs above the page they belong to,
 * and again in the rail's secondary list on desktop.
 *
 * One deliberate omission: this shell does not set a text color on the
 * page area. Several existing pages still render light cards and inherit
 * the body's dark text, so forcing parchment here would turn that text
 * invisible. Chrome sets its own parchment. New pages (Tonight, Notes)
 * set theirs too. See SHELL-NOTES.md.
 */

interface Destination {
  to: string;
  icon: typeof Wine;
  label: string;
  /** Desktop wording, when it honestly differs from the phone wording. */
  railLabel?: string;
  /** Paths that should light this destination up, matched as prefixes. */
  section: string[];
}

const DESTINATIONS: Destination[] = [
  { to: '/', icon: Moon, label: 'Tonight', section: ['/', '/dashboard'] },
  { to: '/collection', icon: Wine, label: 'Cellar', section: ['/collection', '/wine/', '/search'] },
  { to: '/add', icon: Camera, label: 'Scan', railLabel: 'Add bottles', section: ['/add'] },
  { to: '/sommelier', icon: MessageCircle, label: 'Ask', section: ['/sommelier', '/restaurant'] },
  { to: '/notes', icon: BookOpen, label: 'Notes', section: ['/notes'] },
];

const SECONDARY = [
  { to: '/dashboard', icon: LayoutDashboard, label: 'Overview' },
  { to: '/add/batch', icon: Layers, label: 'Batch add' },
  { to: '/restaurant', icon: UtensilsCrossed, label: 'Restaurant advisor' },
  { to: '/search', icon: Search, label: 'Search' },
  { to: '/settings', icon: Settings, label: 'Settings' },
];

/**
 * Tabs shown above a page when its section holds more than one real page.
 * This is how the Dashboard, batch add, and the restaurant advisor stay
 * one tap away on a phone without crowding the five primary slots.
 */
const SECTION_TABS: Record<string, { to: string; label: string }[]> = {
  tonight: [
    { to: '/', label: 'Tonight' },
    { to: '/dashboard', label: 'Overview' },
  ],
  cellar: [
    { to: '/collection', label: 'All bottles' },
    { to: '/search', label: 'Search' },
  ],
  scan: [
    { to: '/add', label: 'Scan a bottle' },
    { to: '/add/batch', label: 'Batch add' },
  ],
  ask: [
    { to: '/sommelier', label: 'Ask the sommelier' },
    { to: '/restaurant', label: 'Restaurant advisor' },
  ],
};

function inSection(pathname: string, section: string[]): boolean {
  return section.some((path) =>
    path === '/' ? pathname === '/' : pathname === path || pathname.startsWith(path.endsWith('/') ? path : `${path}/`),
  );
}

function tabsFor(pathname: string): { to: string; label: string }[] | null {
  if (pathname === '/' || pathname === '/dashboard') return SECTION_TABS.tonight;
  // Wine detail gets no tabs. You arrived there for one bottle, and the
  // page's own back link is the honest way out.
  if (pathname === '/collection' || pathname === '/search') return SECTION_TABS.cellar;
  if (pathname === '/add' || pathname === '/add/batch') return SECTION_TABS.scan;
  if (pathname === '/sommelier' || pathname === '/restaurant') return SECTION_TABS.ask;
  return null;
}

/**
 * aria-current="page" only when the link really is this page. A section
 * that contains the page but is not the page gets aria-current="true",
 * which is the distinction screen readers are listening for.
 */
function ariaCurrent(pathname: string, to: string, active: boolean) {
  if (pathname === to) return 'page' as const;
  return active ? ('true' as const) : undefined;
}

const FOCUS =
  'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brass focus-visible:ring-offset-2 focus-visible:ring-offset-cellar-ink';

function Brand({ compact = false }: { compact?: boolean }) {
  return (
    <Link
      to="/"
      className={`flex min-h-[48px] items-center gap-3 rounded-control pr-2 text-parchment ${FOCUS}`}
      aria-label={`${APP_NAME}, go to Tonight`}
    >
      {/* Bordeaux is a fill here, never text on ink. Parchment sits on it. */}
      <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-control bg-bordeaux">
        <Wine className="h-5 w-5 text-parchment" aria-hidden="true" />
      </span>
      <span className={compact ? 'text-lg font-semibold tracking-tight' : 'font-display text-xl font-semibold tracking-tight'}>
        {APP_NAME}
      </span>
    </Link>
  );
}

export function Layout() {
  const { profile } = useAuth();
  const { pathname } = useLocation();
  const tabs = tabsFor(pathname);

  return (
    <div className="min-h-screen bg-cellar-ink lg:flex">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:absolute focus:left-4 focus:top-4 focus:z-50 focus:rounded-control focus:bg-cellar-raised focus:px-4 focus:py-3 focus:text-parchment"
      >
        Skip to content
      </a>

      {/* Desktop left rail, 1024px and up */}
      <aside className="sticky top-0 hidden h-screen w-60 shrink-0 flex-col border-r border-cellar-line bg-cellar-surface px-4 py-5 text-parchment lg:flex">
        <Brand />

        <nav aria-label="Primary" className="mt-8">
          <ul className="space-y-1">
            {DESTINATIONS.map(({ to, icon: Icon, label, railLabel, section }) => {
              const active = inSection(pathname, section);
              const isScan = to === '/add';
              return (
                <li key={to}>
                  <Link
                    to={to}
                    aria-current={ariaCurrent(pathname, to, active)}
                    className={`flex min-h-[48px] items-center gap-3 rounded-control px-3 text-[15px] font-medium transition duration-150 ${FOCUS} ${
                      isScan
                        ? 'bg-bordeaux text-parchment hover:brightness-110'
                        : active
                          ? 'bg-cellar-raised text-parchment'
                          : 'text-parchment-soft hover:bg-cellar-raised hover:text-parchment'
                    }`}
                  >
                    <Icon
                      className={`h-5 w-5 shrink-0 ${active && !isScan ? 'text-bordeaux-text' : ''}`}
                      aria-hidden="true"
                    />
                    {railLabel ?? label}
                    {active && !isScan && <span className="ml-auto h-1.5 w-1.5 rounded-full bg-brass" aria-hidden="true" />}
                  </Link>
                </li>
              );
            })}
          </ul>
        </nav>

        <nav aria-label="More of your cellar" className="mt-8 border-t border-cellar-line pt-4">
          <p className="px-3 pb-2 text-[11.5px] font-semibold uppercase tracking-[0.08em] text-parchment-muted">
            More
          </p>
          <ul className="space-y-1">
            {SECONDARY.map(({ to, icon: Icon, label }) => {
              const active = pathname === to;
              return (
                <li key={to}>
                  <Link
                    to={to}
                    aria-current={active ? 'page' : undefined}
                    className={`flex min-h-[48px] items-center gap-3 rounded-control px-3 text-sm transition-colors duration-150 ${FOCUS} ${
                      active ? 'bg-cellar-raised text-parchment' : 'text-parchment-soft hover:bg-cellar-raised hover:text-parchment'
                    }`}
                  >
                    <Icon className="h-[18px] w-[18px] shrink-0" aria-hidden="true" />
                    {label}
                  </Link>
                </li>
              );
            })}
          </ul>
        </nav>

        <div className="mt-auto border-t border-cellar-line pt-4">
          <Link
            to="/settings"
            className={`flex min-h-[48px] items-center gap-3 rounded-control px-3 text-sm text-parchment-soft transition-colors duration-150 hover:bg-cellar-raised hover:text-parchment ${FOCUS}`}
            aria-label={`Account and settings${profile?.full_name ? `, ${profile.full_name}` : ''}`}
          >
            <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-cellar-raised">
              <User className="h-4 w-4 text-brass" aria-hidden="true" />
            </span>
            <span className="truncate">{profile?.full_name || 'Account'}</span>
          </Link>
        </div>
      </aside>

      <div className="min-w-0 flex-1">
        {/* Phone and tablet top bar. The rail replaces it on desktop. */}
        <header className="sticky top-0 z-40 border-b border-cellar-line bg-cellar-ink/90 text-parchment backdrop-blur-[16px] lg:hidden">
          <div className="mx-auto flex h-16 max-w-7xl items-center justify-between gap-2 px-4 sm:px-6">
            <Brand compact />
            <div className="flex items-center gap-1">
              <Link
                to="/search"
                aria-label="Search your cellar"
                aria-current={pathname === '/search' ? 'page' : undefined}
                className={`flex h-12 w-12 items-center justify-center rounded-control text-parchment-soft transition-colors duration-150 hover:bg-cellar-raised hover:text-parchment ${FOCUS}`}
              >
                <Search className="h-5 w-5" aria-hidden="true" />
              </Link>
              <Link
                to="/settings"
                aria-label={`Account and settings${profile?.full_name ? `, ${profile.full_name}` : ''}`}
                aria-current={pathname === '/settings' ? 'page' : undefined}
                className={`flex h-12 w-12 items-center justify-center rounded-control transition-colors duration-150 hover:bg-cellar-raised ${FOCUS}`}
              >
                <span className="flex h-8 w-8 items-center justify-center rounded-full bg-cellar-raised">
                  <User className="h-4 w-4 text-brass" aria-hidden="true" />
                </span>
              </Link>
            </div>
          </div>
        </header>

        <main id="main-content" className="mx-auto max-w-7xl px-4 pb-32 pt-4 sm:px-6 sm:pt-6 lg:px-8 lg:pb-12 lg:pt-8">
          {tabs && (
            <nav aria-label="In this section" className="mb-5 text-parchment">
              <ul className="-mx-1 flex gap-1 overflow-x-auto px-1 pb-1">
                {tabs.map(({ to, label }) => {
                  const active = pathname === to;
                  return (
                    <li key={to} className="shrink-0">
                      <Link
                        to={to}
                        aria-current={active ? 'page' : undefined}
                        className={`flex min-h-[48px] items-center rounded-full border px-4 text-sm font-medium transition-colors duration-150 ${FOCUS} ${
                          active
                            ? 'border-cellar-line bg-cellar-raised text-parchment'
                            : 'border-transparent text-parchment-soft hover:bg-cellar-surface hover:text-parchment'
                        }`}
                      >
                        {label}
                      </Link>
                    </li>
                  );
                })}
              </ul>
            </nav>
          )}

          <Outlet />
        </main>
      </div>

      {/* Bottom bar: five slots, Scan raised and bordeaux-filled in the middle.
          Labels stay visible at every size, because an icon alone is a guess. */}
      <nav
        aria-label="Primary"
        className="safe-area-bottom fixed inset-x-0 bottom-0 z-40 border-t border-cellar-line bg-cellar-surface/90 text-parchment backdrop-blur-[16px] lg:hidden"
      >
        <ul className="mx-auto grid max-w-xl grid-cols-5 items-end px-2">
          {DESTINATIONS.map(({ to, icon: Icon, label, section }) => {
            const active = inSection(pathname, section);

            if (to === '/add') {
              return (
                <li key={to} className="flex justify-center">
                  <Link
                    to={to}
                    aria-current={ariaCurrent(pathname, to, active)}
                    aria-label="Scan a bottle"
                    className={`flex flex-col items-center gap-1 rounded-control px-2 pb-2 text-xs font-medium ${FOCUS} ${
                      active ? 'text-parchment' : 'text-parchment-soft'
                    }`}
                  >
                    <span
                      className={`-mt-5 flex h-[60px] w-[60px] items-center justify-center rounded-full border-4 border-cellar-ink bg-bordeaux text-parchment transition duration-150 ${
                        active ? 'ring-2 ring-brass ring-offset-2 ring-offset-cellar-surface' : ''
                      }`}
                    >
                      <Icon className="h-6 w-6" aria-hidden="true" />
                    </span>
                    {label}
                  </Link>
                </li>
              );
            }

            return (
              <li key={to}>
                <Link
                  to={to}
                  aria-current={ariaCurrent(pathname, to, active)}
                  className={`relative flex min-h-[64px] flex-col items-center justify-center gap-1 rounded-control px-1 py-2 text-xs font-medium transition-colors duration-150 ${FOCUS} ${
                    active ? 'text-parchment' : 'text-parchment-soft'
                  }`}
                >
                  <Icon className={`h-6 w-6 ${active ? 'text-bordeaux-text' : ''}`} aria-hidden="true" />
                  {label}
                  {active && (
                    <span className="absolute bottom-1 h-1 w-1 rounded-full bg-brass" aria-hidden="true" />
                  )}
                </Link>
              </li>
            );
          })}
        </ul>
      </nav>

      <ToastContainer />
    </div>
  );
}
