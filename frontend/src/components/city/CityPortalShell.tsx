'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import {
  Activity,
  AlertTriangle,
  BarChart3,
  Building2,
  ClipboardList,
  Clock,
  GraduationCap,
  LayoutDashboard,
  LogOut,
  Map as MapIcon,
  Menu,
  RefreshCw,
  Settings,
  Shield,
  ShieldAlert,
  Siren,
  Truck,
  Wifi,
  WifiOff,
  X
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useI18n } from '../../context/I18nContext';
import { CitySocketState, getFallbackRouteForUnauthorizedUser, useCityPortal } from './CityPortalContext';

interface NavItem {
  label: string;
  href: string;
  icon: React.ComponentType<{ className?: string }>;
  matchExact?: boolean;
}

function formatRoleLabel(role?: string | null): string {
  switch (role) {
    case 'city_commander':
      return 'City Commander';
    case 'city_dispatcher':
      return 'City Dispatcher';
    default:
      return role || 'Personnel';
  }
}

function renderSocketPill(
  socketState: CitySocketState,
  cityRoom: string | null,
  labels: { liveLinkActive: string; cloudSession: string; offlineSim: string; reconnecting: string }
) {
  switch (socketState) {
    case 'connected':
      return (
        <span
          title={cityRoom ? `Real-time channel bound to ${cityRoom}` : 'Connected to city real-time channel'}
          className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded border border-emerald-200 bg-emerald-50 text-emerald-800 text-xs font-medium"
        >
          <Wifi className="w-3.5 h-3.5 text-emerald-600" />
          <span>{labels.liveLinkActive}</span>
        </span>
      );
    case 'cloud_mode':
      return (
        <span
          title="Authenticated in cloud mode; local LAN Socket.IO room inactive"
          className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded border border-slate-200 bg-slate-100 text-slate-700 text-xs font-medium"
        >
          <Activity className="w-3.5 h-3.5 text-slate-500" />
          <span>{labels.cloudSession}</span>
        </span>
      );
    case 'forced_offline':
      return (
        <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded border border-amber-200 bg-amber-50 text-amber-800 text-xs font-medium">
          <WifiOff className="w-3.5 h-3.5 text-amber-600" />
          <span>{labels.offlineSim}</span>
        </span>
      );
    default:
      return (
        <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded border border-slate-300 bg-slate-100 text-slate-700 text-xs font-medium">
          <WifiOff className="w-3.5 h-3.5 text-slate-500" />
          <span>{labels.reconnecting}</span>
        </span>
      );
  }
}

export const CityPortalShell: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const pathname = usePathname();
  const router = useRouter();
  const { logout } = useAuth();
  const { t } = useI18n();
  const ct = t.portals.city;
  const cityNavItems: NavItem[] = [
    { label: ct.nav.dashboard, href: '/city', icon: LayoutDashboard, matchExact: true },
    { label: ct.nav.sos, href: '/city/sos', icon: Siren },
    { label: ct.nav.incidents, href: '/city/incidents', icon: ClipboardList },
    { label: ct.nav.dispatch, href: '/city/dispatch', icon: Truck },
    { label: ct.nav.escalations, href: '/city/escalations', icon: ShieldAlert },
    { label: ct.nav.history, href: '/city/history', icon: Clock },
    { label: ct.nav.analytics, href: '/city/analytics', icon: BarChart3 },
    { label: ct.nav.map, href: '/city/map', icon: MapIcon },
    { label: ct.nav.settings, href: '/city/settings', icon: Settings }
  ];
  const {
    status,
    errorMessage,
    authoritativeUser,
    city,
    socketState,
    subscribedCityRoom,
    refreshContext
  } = useCityPortal();

  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [signingOut, setSigningOut] = useState(false);

  const handleSignOut = async () => {
    setSigningOut(true);
    try {
      await logout();
      router.replace('/login');
    } finally {
      setSigningOut(false);
    }
  };

  if (status === 'initializing' || status === 'unauthenticated') {
    return (
      <div className="min-h-screen bg-slate-50 flex flex-col items-center justify-center p-6">
        <div className="bg-white border border-slate-200 rounded-lg px-6 py-5 shadow-xs flex items-center gap-3">
          <span className="w-5 h-5 rounded-full border-2 border-sky-200 border-t-sky-700 animate-spin" />
          <div>
            <p className="text-sm font-semibold text-slate-900">Verifying City Jurisdiction Session</p>
            <p className="text-xs text-slate-500">Loading authoritative scope and operational context...</p>
          </div>
        </div>
      </div>
    );
  }

  if (status === 'forbidden_role') {
    const returnHref = getFallbackRouteForUnauthorizedUser(authoritativeUser?.role);
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-6">
        <div className="max-w-md w-full bg-white border border-red-200 rounded-lg p-6 shadow-xs space-y-4">
          <div className="flex items-start gap-3">
            <div className="p-2 rounded-md bg-red-50 border border-red-200 text-red-700">
              <ShieldAlert className="w-5 h-5" />
            </div>
            <div>
              <h1 className="text-base font-semibold text-slate-900">Access Restricted — City Portal</h1>
              <p className="text-sm text-slate-600 mt-1">
                {errorMessage || 'Only authorized City Commanders and City Dispatchers may enter this portal.'}
              </p>
            </div>
          </div>
          <div className="flex flex-wrap gap-2 pt-2">
            <button
              type="button"
              onClick={() => router.replace(returnHref)}
              className="px-4 py-2 rounded-md bg-slate-900 text-white text-sm font-medium hover:bg-slate-800 transition-colors cursor-pointer"
            >
              Return to My Portal
            </button>
            <button
              type="button"
              onClick={handleSignOut}
              disabled={signingOut}
              className="px-4 py-2 rounded-md border border-slate-300 bg-white text-slate-700 text-sm font-medium hover:bg-slate-50 transition-colors cursor-pointer"
            >
              Sign Out
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (status === 'missing_jurisdiction' || status === 'inactive_jurisdiction' || status === 'error') {
    const isInactive = status === 'inactive_jurisdiction';
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-6">
        <div className="max-w-lg w-full bg-white border border-amber-200 rounded-lg p-6 shadow-xs space-y-4">
          <div className="flex items-start gap-3">
            <div className="p-2 rounded-md bg-amber-50 border border-amber-200 text-amber-700">
              <AlertTriangle className="w-5 h-5" />
            </div>
            <div>
              <h1 className="text-base font-semibold text-slate-900">
                {status === 'missing_jurisdiction'
                  ? 'No Operational Jurisdiction Assigned'
                  : isInactive
                    ? 'Jurisdiction Temporarily Inactive'
                    : 'Unable to Load City Context'}
              </h1>
              <p className="text-sm text-slate-600 mt-1">{errorMessage}</p>
              {authoritativeUser && (
                <p className="text-xs font-mono text-slate-500 mt-2">
                  Account: {authoritativeUser.badgeNumber} • Role: {authoritativeUser.role} • District:{' '}
                  {authoritativeUser.districtId || 'Unassigned'}
                </p>
              )}
            </div>
          </div>
          <div className="flex flex-wrap gap-2 pt-2">
            <button
              type="button"
              onClick={() => void refreshContext()}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-md bg-sky-700 text-white text-sm font-medium hover:bg-sky-800 transition-colors cursor-pointer"
            >
              <RefreshCw className="w-4 h-4" />
              Retry Verification
            </button>
            <button
              type="button"
              onClick={handleSignOut}
              disabled={signingOut}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-md border border-slate-300 bg-white text-slate-700 text-sm font-medium hover:bg-slate-50 transition-colors cursor-pointer"
            >
              <LogOut className="w-4 h-4" />
              Sign Out
            </button>
          </div>
        </div>
      </div>
    );
  }

  const isCampus = city?.jurisdictionType === 'campus';

  const isActivePath = (item: NavItem) => {
    if (item.matchExact) return pathname === item.href;
    return pathname === item.href || pathname.startsWith(`${item.href}/`);
  };

  return (
    <div className="min-h-screen flex flex-col bg-slate-50 text-slate-900">
      {/* Top Command Header */}
      <header className="sticky top-0 z-30 bg-white border-b border-slate-200">
        <div className="px-4 lg:px-6 h-16 flex items-center justify-between gap-4">
          {/* Left: Mobile menu + HERO & Jurisdiction Context */}
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileNavOpen(prev => !prev)}
              aria-label="Toggle city navigation"
              className="lg:hidden p-2 rounded-md border border-slate-200 text-slate-700 hover:bg-slate-100 cursor-pointer"
            >
              {mobileNavOpen ? <X className="w-4 h-4" /> : <Menu className="w-4 h-4" />}
            </button>

            <div className="flex items-center gap-2.5 min-w-0">
              <div className="w-9 h-9 rounded-md bg-slate-900 text-white flex items-center justify-center shrink-0">
                <Shield className="w-5 h-5 text-sky-400" />
              </div>
              <div className="min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                    {ct.operationsTitle}
                  </span>
                  <span className="text-slate-300">/</span>
                  <span className="text-sm font-bold text-slate-900 truncate">
                    {city?.name || authoritativeUser?.cityName || 'City Jurisdiction'}
                  </span>
                  <span
                    className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-semibold uppercase tracking-wide border ${
                      isCampus
                        ? 'border-indigo-200 bg-indigo-50 text-indigo-800'
                        : 'border-sky-200 bg-sky-50 text-sky-800'
                    }`}
                  >
                    {isCampus ? (
                      <>
                        <GraduationCap className="w-3 h-3" />
                        Campus Jurisdiction
                      </>
                    ) : (
                      <>
                        <Building2 className="w-3 h-3" />
                        City Jurisdiction
                      </>
                    )}
                  </span>
                </div>
                <p className="text-xs text-slate-500 truncate">
                  District:{' '}
                  <span className="font-medium text-slate-700">
                    {city?.districtName || authoritativeUser?.districtName || authoritativeUser?.districtId}
                  </span>
                  {city?.code && (
                    <>
                      {' '}
                      • Code: <span className="font-mono text-slate-700">{city.code}</span>
                    </>
                  )}
                </p>
              </div>
            </div>
          </div>

          {/* Right: Connection Status + User Session Controls */}
          <div className="flex items-center gap-3 shrink-0">
            <div className="hidden md:block">{renderSocketPill(socketState, subscribedCityRoom, ct)}</div>

            <div className="hidden sm:flex flex-col items-end text-right leading-tight">
              <span className="text-xs font-semibold text-slate-900">{authoritativeUser?.name}</span>
              <span className="text-[11px] text-slate-500">
                {formatRoleLabel(authoritativeUser?.role)} •{' '}
                <span className="font-mono">{authoritativeUser?.badgeNumber}</span>
              </span>
            </div>

            <button
              type="button"
              onClick={() => void refreshContext()}
              title="Refresh authoritative city context"
              aria-label="Refresh city context"
              className="p-2 rounded-md border border-slate-200 bg-white text-slate-600 hover:bg-slate-100 hover:text-slate-900 transition-colors cursor-pointer"
            >
              <RefreshCw className="w-4 h-4" />
            </button>

            <button
              type="button"
              onClick={handleSignOut}
              disabled={signingOut}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-slate-300 bg-white text-slate-700 text-xs font-semibold hover:bg-slate-100 transition-colors cursor-pointer disabled:opacity-50"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">{signingOut ? ct.signingOut : ct.signOut}</span>
            </button>
          </div>
        </div>

        {/* Campus Clarification Bar for Aditya University or non-municipal campus jurisdictions */}
        {isCampus && (
          <div className="px-4 lg:px-6 py-1.5 bg-indigo-50 border-t border-indigo-200 text-xs text-indigo-900 flex items-center justify-between gap-2">
            <span>
              <strong className="font-semibold">Campus Operational Jurisdiction:</strong> Operating in scoped campus command mode under{' '}
              {city?.districtName || authoritativeUser?.districtId}. Any linked campus workspace is non-statutory test/response coordination.
            </span>
          </div>
        )}
      </header>

      <div className="flex-1 flex relative">
        {/* Desktop Sidebar */}
        <aside className="hidden lg:flex w-64 shrink-0 flex-col bg-white border-r border-slate-200">
          <div className="p-3 border-b border-slate-100">
            <p className="px-3 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
              {ct.navigationTitle}
            </p>
          </div>
          <nav aria-label="City Portal Primary Navigation" className="flex-1 p-3 space-y-1">
            {cityNavItems.map(item => {
              const Icon = item.icon;
              const active = isActivePath(item);
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  aria-current={active ? 'page' : undefined}
                  className={`flex items-center gap-2.5 px-3 py-2 rounded-md text-sm font-medium transition-colors ${
                    active
                      ? 'bg-sky-50 text-sky-900 border border-sky-200'
                      : 'text-slate-700 hover:bg-slate-100 border border-transparent'
                  }`}
                >
                  <Icon className={`w-4 h-4 shrink-0 ${active ? 'text-sky-700' : 'text-slate-500'}`} />
                  <span className="truncate">{item.label}</span>
                </Link>
              );
            })}
          </nav>
          <div className="p-4 border-t border-slate-200 bg-slate-50 text-xs text-slate-500 space-y-1">
            <div className="font-semibold text-slate-700">Authoritative Scope</div>
            <div className="font-mono text-[11px] truncate">
              room: {subscribedCityRoom || 'pending'}
            </div>
            <div className="text-[11px]">No district-wide or statewide access.</div>
          </div>
        </aside>

        {/* Mobile / Tablet Navigation Drawer */}
        {mobileNavOpen && (
          <div
            className="lg:hidden fixed inset-0 z-40 flex"
            onKeyDown={(e) => {
              if (e.key === 'Escape') setMobileNavOpen(false);
            }}
          >
            <div
              className="fixed inset-0 bg-slate-900/30"
              onClick={() => setMobileNavOpen(false)}
              aria-hidden="true"
            />
            <aside
              role="dialog"
              aria-modal="true"
              aria-label="City Navigation Menu"
              className="relative z-50 w-72 max-w-[85vw] bg-white border-r border-slate-200 flex flex-col"
            >
              <div className="h-14 px-4 border-b border-slate-200 flex items-center justify-between">
                <span className="text-sm font-semibold text-slate-900">City Navigation</span>
                <button
                  type="button"
                  onClick={() => setMobileNavOpen(false)}
                  aria-label="Close navigation menu"
                  className="p-1.5 rounded-md text-slate-500 hover:bg-slate-100 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <nav aria-label="Mobile City Navigation" className="flex-1 p-3 space-y-1 overflow-y-auto">
                {cityNavItems.map(item => {
                  const Icon = item.icon;
                  const active = isActivePath(item);
                  return (
                    <Link
                      key={item.href}
                      href={item.href}
                      aria-current={active ? 'page' : undefined}
                      onClick={() => setMobileNavOpen(false)}
                      className={`flex items-center gap-2.5 px-3 py-2.5 rounded-md text-sm font-medium ${
                        active
                          ? 'bg-sky-50 text-sky-900 border border-sky-200'
                          : 'text-slate-700 hover:bg-slate-100 border border-transparent'
                      }`}
                    >
                      <Icon className={`w-4 h-4 shrink-0 ${active ? 'text-sky-700' : 'text-slate-500'}`} />
                      <span>{item.label}</span>
                    </Link>
                  );
                })}
              </nav>
              <div className="p-4 border-t border-slate-200">
                {renderSocketPill(socketState, subscribedCityRoom, ct)}
              </div>
            </aside>
          </div>
        )}

        {/* Main Content Surface */}
        <main className="flex-1 min-w-0 p-4 lg:p-6">
          <div className="max-w-7xl mx-auto">{children}</div>
        </main>
      </div>
    </div>
  );
};
