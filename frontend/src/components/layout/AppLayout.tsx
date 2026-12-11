import { useState } from 'react';
import {
  Compass,
  History,
  Menu,
  Plus,
  Radio,
  ShieldCheck,
  X,
} from 'lucide-react';
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { APP_CONFIG } from '../../config/appConfig';
import { useHealthCheck } from '../../hooks/useHealthCheck';

const NAV_ITEMS = [
  { label: 'Route Dashboard', to: '/dashboard', icon: Compass },
  { label: 'Live Monitor', to: '/monitor', icon: Radio },
  { label: 'Risk Rules', to: '/risk-rules', icon: ShieldCheck },
  { label: 'Recent Trips', to: '/trips', icon: History },
] as const;

function getPageTitle(pathname: string): string {
  if (pathname.startsWith('/dashboard')) return 'Route Dashboard';
  if (pathname.startsWith('/monitor')) return 'Live Fleet Monitor';
  if (pathname.startsWith('/risk-rules')) return 'Weather Risk & Load Rules';
  if (pathname.startsWith('/trips')) return 'Recent Trips';
  return 'RouteWise';
}

export function AppLayout() {
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const navigate = useNavigate();
  const location = useLocation();
  const { error: apiError, refresh: retryHealth } = useHealthCheck();

  const handlePlanNewTrip = () => {
    setSidebarOpen(false);
    navigate('/dashboard', { state: { resetTrip: Date.now() } });
  };

  const pageTitle = getPageTitle(location.pathname);

  return (
    <div className="min-h-screen flex bg-slate-50 text-navy-900">
      {/* Desktop Sidebar */}
      <aside
        aria-label="Primary sidebar"
        className="hidden lg:flex lg:flex-col lg:w-64 lg:fixed lg:inset-y-0 bg-navy-950 text-slate-200 border-r border-navy-800"
      >
        <div className="px-5 py-4 flex items-center gap-3 border-b border-navy-800/80">
          <Link
            to="/"
            className="flex items-center gap-3 min-w-0 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-teal-400 rounded-lg"
          >
            <div className="w-10 h-10 rounded-lg bg-white p-1 flex items-center justify-center shrink-0 ring-1 ring-white/20">
              <img
                src={APP_CONFIG.logoUrl}
                alt={`${APP_CONFIG.appName} logo`}
                className="w-full h-full object-contain"
              />
            </div>
            <div className="min-w-0">
              <span className="block font-display text-lg font-bold tracking-tight text-white leading-tight truncate">
                {APP_CONFIG.appName}
              </span>
              <span className="block text-[11px] font-medium text-teal-400/90 leading-tight mt-0.5 truncate">
                {APP_CONFIG.appTagline}
              </span>
            </div>
          </Link>
        </div>

        <nav aria-label="Workspace navigation" className="flex-1 px-3 py-5 space-y-1">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            return (
              <NavLink
                key={item.to}
                to={item.to}
                end={item.to === '/dashboard'}
                className={({ isActive }) =>
                  `flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-medium transition-colors whitespace-nowrap ${
                    isActive
                      ? 'bg-navy-800 text-white'
                      : 'text-slate-300 hover:bg-navy-900 hover:text-white'
                  }`
                }
              >
                {({ isActive }) => (
                  <>
                    <Icon
                      className={`w-4 h-4 shrink-0 ${
                        isActive ? 'text-teal-400' : 'text-slate-400'
                      }`}
                    />
                    <span>{item.label}</span>
                  </>
                )}
              </NavLink>
            );
          })}
        </nav>

        <div className="px-5 py-4 border-t border-navy-800/80 text-xs text-slate-400 space-y-1">
          <p className="font-medium text-slate-200">{APP_CONFIG.appCategory}</p>
          <p className="leading-relaxed">{APP_CONFIG.appSubtitle}</p>
        </div>
      </aside>

      {/* Mobile Drawer */}
      {sidebarOpen && (
        <div className="lg:hidden fixed inset-0 z-50 flex">
          <div
            className="fixed inset-0 bg-navy-950/60"
            aria-hidden="true"
            onClick={() => setSidebarOpen(false)}
          />
          <aside
            aria-label="Mobile navigation"
            className="relative w-72 max-w-[82vw] bg-navy-950 text-slate-200 flex flex-col shadow-xl"
          >
            <div className="px-5 py-4 flex items-center justify-between border-b border-navy-800">
              <Link
                to="/"
                onClick={() => setSidebarOpen(false)}
                className="flex items-center gap-3 min-w-0"
              >
                <div className="w-9 h-9 rounded-lg bg-white p-1 flex items-center justify-center shrink-0">
                  <img
                    src={APP_CONFIG.logoUrl}
                    alt={`${APP_CONFIG.appName} logo`}
                    className="w-full h-full object-contain"
                  />
                </div>
                <div className="min-w-0">
                  <span className="block font-display text-base font-bold tracking-tight text-white leading-tight truncate">
                    {APP_CONFIG.appName}
                  </span>
                  <span className="block text-[11px] font-medium text-teal-400/90 leading-tight mt-0.5 truncate">
                    {APP_CONFIG.appTagline}
                  </span>
                </div>
              </Link>
              <button
                type="button"
                aria-label="Close navigation menu"
                onClick={() => setSidebarOpen(false)}
                className="w-10 h-10 inline-flex items-center justify-center rounded-lg text-slate-300 hover:bg-navy-800 transition-colors"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <nav className="flex-1 px-3 py-5 space-y-1">
              {NAV_ITEMS.map((item) => {
                const Icon = item.icon;
                return (
                  <NavLink
                    key={item.to}
                    to={item.to}
                    end={item.to === '/dashboard'}
                    onClick={() => setSidebarOpen(false)}
                    className={({ isActive }) =>
                      `flex items-center gap-3 px-3 py-3 rounded-lg text-sm font-medium transition-colors ${
                        isActive
                          ? 'bg-navy-800 text-white'
                          : 'text-slate-300 hover:bg-navy-900 hover:text-white'
                      }`
                    }
                  >
                    <Icon className="w-4 h-4 shrink-0 text-teal-400" />
                    <span>{item.label}</span>
                  </NavLink>
                );
              })}
            </nav>

            <div className="p-4 border-t border-navy-800">
              <button
                type="button"
                onClick={handlePlanNewTrip}
                className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-medium text-white bg-teal-700 rounded-lg hover:bg-teal-600 transition-colors"
              >
                <Plus className="w-4 h-4" />
                <span>New Trip Plan</span>
              </button>
            </div>
          </aside>
        </div>
      )}

      {/* Main Workspace Column */}
      <div className="flex-1 flex flex-col min-w-0 lg:pl-64">
        <header className="sticky top-0 z-30 h-16 bg-white border-b border-slate-200 px-4 sm:px-6 lg:px-8 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              aria-label="Open navigation menu"
              onClick={() => setSidebarOpen(true)}
              className="lg:hidden inline-flex items-center justify-center w-10 h-10 -ml-2 rounded-lg text-slate-700 hover:bg-slate-100 transition-colors shrink-0"
            >
              <Menu className="w-5 h-5" />
            </button>

            <div className="flex items-center gap-2 text-sm min-w-0">
              <span className="hidden sm:inline text-slate-400 whitespace-nowrap">Dispatch</span>
              <span className="hidden sm:inline text-slate-300" aria-hidden="true">
                /
              </span>
              <span className="font-display font-semibold text-navy-900 truncate">
                {pageTitle}
              </span>
            </div>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            <button
              type="button"
              onClick={handlePlanNewTrip}
              className="inline-flex items-center justify-center gap-1.5 px-4 py-2 text-sm font-medium text-white bg-navy-900 rounded-lg hover:bg-navy-800 transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal-700"
            >
              <Plus className="w-4 h-4" />
              <span>New Trip</span>
            </button>
          </div>
        </header>

        {apiError && (
          <div
            role="alert"
            className="bg-rose-50 border-b border-rose-200 px-4 sm:px-6 lg:px-8 py-3"
          >
            <div className="max-w-[1360px] mx-auto flex flex-wrap items-center justify-between gap-3 text-sm text-rose-900">
              <p>{apiError.message}</p>
              <button
                type="button"
                onClick={retryHealth}
                className="px-3 py-1.5 text-xs font-medium bg-white border border-rose-300 text-rose-900 rounded-md hover:bg-rose-100 transition-colors whitespace-nowrap shrink-0"
              >
                Retry Connection
              </button>
            </div>
          </div>
        )}

        <main className="flex-1 w-full max-w-[1360px] mx-auto px-4 sm:px-6 lg:px-8 py-6">
          <Outlet />
        </main>

        <footer className="border-t border-slate-200 bg-white">
          <div className="max-w-[1360px] mx-auto px-4 sm:px-6 lg:px-8 py-3.5 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-2 text-xs text-slate-500">
            <span className="font-medium text-navy-900">
              {APP_CONFIG.appName} · <span className="font-normal text-slate-500">{APP_CONFIG.appTagline}</span>
            </span>
            <span>{APP_CONFIG.appCategory}</span>
          </div>
        </footer>
      </div>
    </div>
  );
}
