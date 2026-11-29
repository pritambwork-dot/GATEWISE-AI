'use client';

import React, { useState, useEffect, useRef } from 'react';
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { motion, AnimatePresence } from 'framer-motion';
import {
  LayoutGrid, Activity, Shield, CheckCircle2, FileText,
  Users, Image as ImageIcon, Plus, UserCheck, Car, BarChart3,
  UserCog, DoorClosed, Bell, Plug, Settings, Search, HelpCircle,
  Menu, X, PanelLeftClose, PanelLeft, LogOut, ExternalLink, ChevronDown,
  Monitor, ChevronRight, Sparkles
} from 'lucide-react';
import { AuthProvider, useAuth } from '@/lib/contexts/auth-context';
import { LanguageProvider, useLanguage, Translations } from '@/lib/contexts/language-context';
import { LogoMark } from '@/components/aura/primitives/LogoMark';

interface NavSubItem {
  href: string;
  label: string;
  paramTab?: string;
  badge?: string;
}

interface NavItem {
  href: string;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  iconColor?: string;
  badge?: string;
  subItems?: NavSubItem[];
}

interface NavGroup {
  title: string;
  items: NavItem[];
}

function getNavGroups(t: Translations, language: 'en' | 'hi' = 'en', isSuperAdmin = false): NavGroup[] {
  const groups: NavGroup[] = [
    {
      title: t.navOperations,
      items: [
        { href: '/admin', label: t.overview, icon: LayoutGrid, iconColor: 'text-[#2F5BFF]' },
        {
          href: '/admin/guards',
          label: t.securityGuards,
          icon: Shield,
          iconColor: 'text-[#6366F1]',
          subItems: [
            { href: '/admin/guards?tab=permissions', label: language === 'hi' ? 'गार्ड अनुमतियाँ' : 'Guard Permissions', paramTab: 'permissions' },
            { href: '/admin/guards?tab=guard_created', label: language === 'hi' ? 'गार्ड-निर्मित रिकॉर्ड' : 'Guard-Created Records', paramTab: 'guard_created' },
            { href: '/admin/guards?tab=analytics', label: t.sessionAnalytics, paramTab: 'analytics' },
          ],
        },
        { href: '/admin/verification', label: t.verificationCentre, icon: CheckCircle2, iconColor: 'text-[#14B8A6]' },
        { href: '/admin/audit', label: t.cryptographicAudit, icon: FileText, iconColor: 'text-[#F59E0B]' },
      ],
    },
    {
      title: t.navIdentity,
      items: [
        { href: '/admin/people', label: t.identityRegistry, icon: Users, iconColor: 'text-[#8B5CF6]' },
        { href: '/admin/repository', label: t.photoLibrary, icon: ImageIcon, iconColor: 'text-[#EC4899]' },
        { href: '/admin/visitors', label: t.visitorPasses, icon: UserCheck, iconColor: 'text-[#10B981]' },
        { href: '/admin/vehicles', label: t.campusVehicles, icon: Car, iconColor: 'text-[#F97316]' },
        { href: '/admin/analytics', label: t.reportsAnalytics, icon: BarChart3, iconColor: 'text-[#3B82F6]' },
      ],
    },
  ];

  if (isSuperAdmin) {
    groups.push({
      title: t.navArchitecture,
      items: [
        { href: '/admin/access', label: t.accessControl, icon: UserCog, iconColor: 'text-[#64748B]' },
        { href: '/admin/gates', label: t.gatesPerimeter, icon: DoorClosed, iconColor: 'text-[#0EA5E9]' },
        { href: '/admin/notifications', label: t.notifications, icon: Bell, iconColor: 'text-[#EAB308]' },
        { href: '/admin/integrations', label: t.edgeIntegrations, icon: Plug, iconColor: 'text-[#A855F7]' },
        {
          href: '/admin/settings',
          label: t.settings,
          icon: Settings,
          iconColor: 'text-[#64748B]',
          subItems: [
            { href: '/admin/settings?tab=states', label: t.systemStates, paramTab: 'states' },
            { href: '/admin/settings?tab=help', label: t.helpSupport, paramTab: 'help' },
          ],
        },
      ],
    });
  }

  return groups;
}

/* ── Apple Spring physics ─────────────────────────────────────── */
const appleSpring = { type: 'spring', stiffness: 500, damping: 35 };
const gentleSpring = { type: 'spring', stiffness: 300, damping: 30 };
const smoothSpring = { type: 'spring', stiffness: 380, damping: 32 };

/* ── Desktop-only gate (No Mobile Phone Access, No Bypass) ──── */
function DesktopOnlyGate({ children }: { children: React.ReactNode }) {
  const [isMobileBlocked, setIsMobileBlocked] = useState(false);
  const [mounted, setMounted] = useState(false);
  const { t } = useLanguage();

  useEffect(() => {
    try {
      sessionStorage.removeItem('gatewise_desktop_override');
    } catch {}

    const check = () => {
      const ua = navigator.userAgent || '';
      const isPhoneUA =
        /Android.*Mobile|webOS|iPhone|iPod|BlackBerry|IEMobile|Opera Mini/i.test(ua) ||
        Boolean((navigator as any).userAgentData?.mobile);
      const isSmallViewport = window.innerWidth < 768;
      setIsMobileBlocked(isSmallViewport || isPhoneUA);
    };
    check();
    setMounted(true);
    window.addEventListener('resize', check);
    return () => window.removeEventListener('resize', check);
  }, []);

  if (!mounted) {
    return <div className="min-h-screen bg-[#F8FAFC]" aria-busy="true" />;
  }

  if (isMobileBlocked) {
    return (
      <motion.div
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        className="fixed inset-0 z-[9999] flex flex-col items-center justify-center text-center px-8 bg-[#F8FAFC]"
      >
        <motion.div
          initial={{ opacity: 0, y: 24, scale: 0.95 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          transition={{ ...gentleSpring, delay: 0.1 }}
          className="relative z-10 flex flex-col items-center gap-5 max-w-sm p-8 rounded-3xl bg-white border border-slate-200/90 shadow-xl"
        >
          <div className="w-16 h-16 rounded-2xl bg-[#2F5BFF] flex items-center justify-center shadow-[0_4px_20px_rgba(47,91,255,0.25)]">
            <LogoMark className="w-10 h-10" />
          </div>
          <div className="w-12 h-12 rounded-2xl flex items-center justify-center bg-slate-100 border border-slate-200 text-[#2F5BFF]">
            <Monitor className="w-6 h-6" />
          </div>
          <div className="space-y-2">
            <h1 className="text-xl font-extrabold text-slate-900 tracking-tight">
              {t.desktopGateTitle}
            </h1>
            <p className="text-xs text-slate-500 leading-relaxed">
              {t.desktopGateDesc}
            </p>
          </div>
          <Link
            href="/"
            className="w-full py-2.5 px-4 rounded-xl bg-[#2F5BFF] text-white font-bold text-xs hover:bg-[#2549D3] transition-all shadow-md text-center"
          >
            Return to Home
          </Link>
        </motion.div>
      </motion.div>
    );
  }

  return <>{children}</>;
}

/* ── Apple-Style Nav Item Row (Light Theme) ───────────────────── */
function AppleNavItemRow({
  item,
  collapsed,
  pathname,
  currentTab,
}: {
  item: NavItem;
  collapsed: boolean;
  pathname: string;
  currentTab: string;
}) {
  const Icon = item.icon;
  const isExact = pathname === item.href && (!item.subItems || !currentTab);
  const isParentActive = pathname.startsWith(item.href) && (item.href !== '/admin' || pathname === '/admin');
  const isActive = isExact || (isParentActive && !currentTab);

  return (
    <div className="space-y-0.5">
      <Link
        href={item.href}
        title={collapsed ? item.label : undefined}
        className="relative group flex items-center gap-3 px-3 py-2 rounded-xl text-xs transition-colors cursor-pointer select-none"
      >
        {/* Active Pill with Spring */}
        {isActive && (
          <motion.div
            layoutId="apple-active-sidebar-pill"
            transition={appleSpring}
            className="absolute inset-0 rounded-xl bg-[#EBF0FF] border border-[#2F5BFF]/15 shadow-2xs"
          />
        )}

        {/* Hover Highlight when not active */}
        {!isActive && (
          <div className="absolute inset-0 rounded-xl bg-slate-100/0 group-hover:bg-slate-100/80 transition-colors pointer-events-none" />
        )}

        {/* Icon */}
        <div
          className={`relative z-10 w-6 h-6 rounded-lg flex items-center justify-center shrink-0 transition-transform group-hover:scale-105 ${
            isActive ? 'text-[#2F5BFF]' : 'text-slate-500 group-hover:text-slate-900'
          }`}
        >
          <Icon className="w-4 h-4" />
        </div>

        {/* Label */}
        {!collapsed && (
          <span
            className={`relative z-10 truncate text-xs transition-colors ${
              isActive ? 'font-bold text-[#2F5BFF]' : 'font-medium text-slate-700 group-hover:text-slate-950'
            }`}
          >
            {item.label}
          </span>
        )}

        {/* Optional Badge */}
        {!collapsed && item.badge && (
          <span className="relative z-10 ml-auto px-1.5 py-0.5 rounded-full text-[9px] font-mono font-bold bg-emerald-50 text-emerald-700 border border-emerald-200">
            {item.badge}
          </span>
        )}
      </Link>

      {/* Sub-items */}
      {!collapsed && item.subItems && isParentActive && (
        <div className="pl-8 pr-2 py-0.5 space-y-0.5">
          {item.subItems.map((sub) => {
            const isSubActive =
              currentTab === sub.paramTab || pathname.includes(sub.paramTab || '---');
            return (
              <Link
                key={sub.href}
                href={sub.href}
                className={`flex items-center justify-between px-2.5 py-1.5 rounded-lg text-[11px] transition-colors ${
                  isSubActive
                    ? 'bg-[#EBF0FF] text-[#2F5BFF] font-bold shadow-2xs'
                    : 'text-slate-600 hover:text-slate-950 hover:bg-slate-100 font-medium'
                }`}
              >
                <span className="truncate">{sub.label}</span>
                {sub.badge && (
                  <span className="text-[9px] font-mono px-1 rounded bg-slate-100 text-slate-600">
                    {sub.badge}
                  </span>
                )}
              </Link>
            );
          })}
        </div>
      )}
    </div>
  );
}

/* ── Main Layout Component ───────────────────────────────────── */
function AdminLayoutContent({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const currentTab = searchParams.get('tab') || '';
  const router = useRouter();
  const { user, isLoading: authLoading, logout } = useAuth();
  const { language, setLanguage, t } = useLanguage();
  const isSuperAdmin =
    user?.role === 'SUPER_ADMIN' || user?.employee_id?.toLowerCase() === 'pritam';
  const navGroups = getNavGroups(t, language, isSuperAdmin);

  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [userOpen, setUserOpen] = useState(false);
  const [notifOpen, setNotifOpen] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const userRef = useRef<HTMLDivElement>(null);
  const notifRef = useRef<HTMLDivElement>(null);
  const moreRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setUserOpen(false);
    setNotifOpen(false);
    setMoreOpen(false);
    setMobileMenuOpen(false);
  }, [pathname, currentTab]);

  useEffect(() => {
    const handler = (e: MouseEvent) => {
      if (userRef.current && !userRef.current.contains(e.target as Node)) setUserOpen(false);
      if (notifRef.current && !notifRef.current.contains(e.target as Node)) setNotifOpen(false);
      if (moreRef.current && !moreRef.current.contains(e.target as Node)) setMoreOpen(false);
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, []);

  useEffect(() => {
    if (pathname !== '/admin/login' && !authLoading && !user) {
      const hasGuardSess =
        typeof window !== 'undefined' &&
        sessionStorage.getItem('gatewise_guard_auth') === 'true' &&
        !localStorage.getItem('gatewise_admin_token');
      if (!hasGuardSess) {
        router.replace('/admin/login');
      }
    }
  }, [pathname, authLoading, user, router]);

  if (pathname === '/admin/login') {
    return <DesktopOnlyGate>{children}</DesktopOnlyGate>;
  }

  if (authLoading || !user) {
    return (
      <DesktopOnlyGate>
        <div className="min-h-screen bg-[#FAF9F6] flex items-center justify-center p-6">
          <div className="w-6 h-6 border-2 border-[#2F5BFF] border-t-transparent rounded-full animate-spin" />
        </div>
      </DesktopOnlyGate>
    );
  }

  // STRICT RBAC ISOLATION: Guards must NEVER have access to admin dashboard
  const isGuardSession =
    user?.role === 'SECURITY_GUARD' ||
    (user?.role as string) === 'GUARD' ||
    (typeof window !== 'undefined' &&
      sessionStorage.getItem('gatewise_guard_auth') === 'true' &&
      !localStorage.getItem('gatewise_admin_token'));

  if (isGuardSession) {
    return (
      <DesktopOnlyGate>
        <div className="min-h-screen bg-[#FAF9F6] text-[#0A0E1A] border-[6px] border-[#2F5BFF] flex flex-col items-center justify-center p-6 text-center select-none paper-grid">
          <div className="w-16 h-16 bg-[#C93338]/10 border border-[#C93338]/30 flex items-center justify-center text-[#C93338] mb-4">
            <Shield className="w-8 h-8" />
          </div>
          <div className="inline-flex items-center gap-1.5 px-3 py-1 bg-[#C93338]/10 border border-[#C93338]/30 font-mono text-[10px] font-bold text-[#C93338] uppercase tracking-wider mb-2">
            <span>Role-Based Access Control</span>
          </div>
          <h1 className="font-display text-3xl uppercase font-bold tracking-tight text-[#0A0E1A]">Access Restricted: Administrative Clearance Required</h1>
          <p className="text-xs text-[#475569] max-w-md mt-2 leading-relaxed">
            Security guards are strictly restricted to the mobile scanning terminal. Administrative dashboards, people registries, and system configurations require authorized institutional administrator credentials.
          </p>
          <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
            <Link href="/guard" className="px-5 py-2.5 bg-[#2F5BFF] text-white font-mono uppercase tracking-[0.08em] text-xs font-bold hover:bg-[#1E44E0] transition-all">
              Return to Guard Terminal
            </Link>
            <Link href="/admin/login" className="px-4 py-2.5 border border-[#0A0E1A] bg-white hover:bg-[#F2F4F8] text-[#0A0E1A] font-mono uppercase tracking-[0.08em] text-xs font-semibold transition-all">
              Sign In as Administrator
            </Link>
          </div>
        </div>
      </DesktopOnlyGate>
    );
  }

  const getBreadcrumbs = () => {
    if (pathname === '/admin') return { section: t.commandCentre, page: t.overviewDesk };
    if (pathname.startsWith('/admin/activity')) return { section: t.navOperations, page: t.liveOperations };
    if (pathname.startsWith('/admin/guards'))
      return { section: t.navOperations, page: currentTab === 'analytics' ? t.sessionAnalytics : t.securityGuards };
    if (pathname.startsWith('/admin/verification')) return { section: t.navOperations, page: t.verificationCentre };
    if (pathname.startsWith('/admin/audit')) return { section: t.navOperations, page: t.cryptographicAudit };
    if (pathname.startsWith('/admin/people')) return { section: t.navIdentity, page: t.identityRegistry };
    if (pathname.startsWith('/admin/repository')) return { section: t.navIdentity, page: t.photoLibrary };
    if (pathname.startsWith('/admin/enrollment'))
      return {
        section: t.navIdentity,
        page:
          currentTab === 'bulk'
            ? t.bulkImport
            : currentTab === 'approvals'
            ? t.approvalQueue
            : currentTab === 'model'
            ? t.modelEnrollment
            : t.registrations,
      };
    if (pathname.startsWith('/admin/visitors')) return { section: t.navIdentity, page: t.visitorPasses };
    if (pathname.startsWith('/admin/vehicles')) return { section: t.navIdentity, page: t.campusVehicles };
    if (pathname.startsWith('/admin/analytics')) return { section: t.navIdentity, page: t.reportsAnalytics };
    if (pathname.startsWith('/admin/notifications')) return { section: t.navArchitecture, page: t.notifications };
    if (pathname.startsWith('/admin/access')) return { section: t.navArchitecture, page: t.accessControl };
    if (pathname.startsWith('/admin/gates')) return { section: t.navArchitecture, page: t.gatesPerimeter };
    if (pathname.startsWith('/admin/integrations')) return { section: t.navArchitecture, page: t.edgeIntegrations };
    if (pathname.startsWith('/admin/settings'))
      return {
        section: t.navArchitecture,
        page: currentTab === 'help' ? t.helpSupport : currentTab === 'states' ? t.systemStates : t.settings,
      };
    return { section: t.commandCentre, page: t.overviewDesk };
  };

  const bc = getBreadcrumbs();

  const primaryNavItems = [
    { href: '/admin', label: t.overview, exact: true },
    { href: '/admin/verification', label: language === 'hi' ? 'सत्यापन' : 'Verification' },
    { href: '/admin/guards', label: language === 'hi' ? 'गार्ड्स' : 'Guards' },
    { href: '/admin/people', label: language === 'hi' ? 'रजिस्ट्री' : 'Registry' },
    { href: '/admin/visitors', label: language === 'hi' ? 'आगंतुक' : 'Visitors' },
    isSuperAdmin
      ? { href: '/admin/gates', label: language === 'hi' ? 'गेट्स' : 'Gates' }
      : { href: '/admin/audit', label: language === 'hi' ? 'ऑडिट' : 'Audit' },
  ];

  const isPrimaryActive = primaryNavItems.some((item) =>
    item.exact ? pathname === item.href : pathname.startsWith(item.href)
  );

  return (
    <DesktopOnlyGate>
      <div className="min-h-screen flex flex-col font-sans antialiased bg-[#F6F5FB] text-[#17182B] selection:bg-[#6750E8]/20">

        {/* ════════════════════════════════════════════════════════
            FINNOVA-INSPIRED FLOATING LIGHT TOP HEADER & PILL NAV
        ════════════════════════════════════════════════════════ */}
        <header className="sticky top-0 z-30 bg-[#F6F5FB]/85 backdrop-blur-xl border-b border-[#ECEAF6]/70">
          <div className="max-w-[1440px] mx-auto px-4 sm:px-8 h-20 flex items-center justify-between gap-4">
            {/* Left: Mobile Drawer Trigger + Brand */}
            <div className="flex items-center gap-3 min-w-0 shrink-0">
              <button
                type="button"
                onClick={() => setMobileMenuOpen(true)}
                className="p-2.5 rounded-full bg-white border border-[#ECEAF6] text-[#17182B] hover:border-[#6750E8]/30 lg:hidden cursor-pointer shadow-xs"
                aria-label="Open menu"
              >
                <Menu className="w-4 h-4" />
              </button>

              <Link href="/admin" className="flex items-center gap-3 group min-w-0">
                <motion.div
                  whileHover={{ rotate: 4, scale: 1.05 }}
                  transition={{ type: 'spring', stiffness: 420, damping: 28 }}
                  className="w-10 h-10 rounded-2xl bg-gradient-to-br from-[#6750E8] to-[#8875F5] flex items-center justify-center shadow-[0_8px_20px_rgba(103,80,232,0.28)] shrink-0"
                >
                  <LogoMark className="w-5 h-5 text-white" />
                </motion.div>

                <div className="flex flex-col min-w-0">
                  <div className="flex items-center gap-1.5">
                    <span className="text-[15px] font-extrabold text-[#17182B] tracking-tight leading-none">
                      GATEWISE
                    </span>
                    <span className="text-[10px] font-black uppercase tracking-wider px-1.5 py-0.5 rounded-md bg-[#6750E8]/10 text-[#6750E8] leading-none">
                      AI
                    </span>
                  </div>
                  <span className="text-[11px] font-medium text-[#74758A] truncate mt-0.5">
                    {t.consoleTitle}
                  </span>
                </div>
              </Link>
            </div>

            {/* Center: FINNOVA Dark Navy Floating Pill Navigation */}
            <nav
              aria-label="Primary navigation"
              className="hidden lg:flex items-center gap-1 bg-[#191A2E] rounded-full p-1.5 shadow-[0_14px_34px_rgba(25,26,46,0.16)]"
            >
              {primaryNavItems.map((item) => {
                const active = item.exact
                  ? pathname === item.href
                  : pathname.startsWith(item.href);

                return (
                  <Link
                    key={item.href}
                    href={item.href}
                    className={`relative px-4 py-2 rounded-full text-xs font-semibold transition-colors whitespace-nowrap ${
                      active ? 'text-white' : 'text-slate-300 hover:text-white'
                    }`}
                  >
                    {active && (
                      <motion.span
                        layoutId="finnova-nav-pill"
                        transition={{ type: 'spring', stiffness: 420, damping: 32 }}
                        className="absolute inset-0 rounded-full bg-gradient-to-r from-[#6750E8] to-[#8875F5] shadow-[0_6px_18px_rgba(103,80,232,0.42)]"
                      />
                    )}
                    <span className="relative z-10">{item.label}</span>
                  </Link>
                );
              })}

              {/* More Modules Dropdown Pill */}
              <div className="relative" ref={moreRef}>
                <button
                  type="button"
                  onClick={() => setMoreOpen(!moreOpen)}
                  className={`relative flex items-center gap-1.5 px-4 py-2 rounded-full text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                    !isPrimaryActive ? 'text-white' : 'text-slate-300 hover:text-white'
                  }`}
                >
                  {!isPrimaryActive && (
                    <motion.span
                      layoutId="finnova-nav-pill"
                      transition={{ type: 'spring', stiffness: 420, damping: 32 }}
                      className="absolute inset-0 rounded-full bg-gradient-to-r from-[#6750E8] to-[#8875F5] shadow-[0_6px_18px_rgba(103,80,232,0.42)]"
                    />
                  )}
                  <span className="relative z-10">
                    {!isPrimaryActive ? bc.page : language === 'hi' ? 'अन्य' : 'Modules'}
                  </span>
                  <ChevronDown
                    className={`relative z-10 w-3.5 h-3.5 transition-transform duration-200 ${
                      moreOpen ? 'rotate-180' : ''
                    }`}
                  />
                </button>

                <AnimatePresence>
                  {moreOpen && (
                    <motion.div
                      initial={{ opacity: 0, y: 8, scale: 0.98 }}
                      animate={{ opacity: 1, y: 0, scale: 1 }}
                      exit={{ opacity: 0, y: 6, scale: 0.98 }}
                      transition={{ duration: 0.16 }}
                      className="absolute right-0 mt-3 w-72 bg-white rounded-[24px] border border-[#ECEAF6] shadow-[0_24px_60px_rgba(25,26,46,0.14)] p-3 z-50 space-y-3"
                    >
                      {navGroups.map((group) => (
                        <div key={group.title}>
                          <div className="px-2.5 pb-1 text-[10px] font-bold uppercase tracking-[0.1em] text-[#74758A]">
                            {group.title}
                          </div>
                          <div className="space-y-0.5">
                            {group.items.map((item) => {
                              const ItemIcon = item.icon;
                              const active =
                                item.href === '/admin'
                                  ? pathname === '/admin'
                                  : pathname.startsWith(item.href);

                              return (
                                <Link
                                  key={item.href}
                                  href={item.href}
                                  className={`flex items-center gap-2.5 px-3 py-2 rounded-2xl text-xs font-semibold transition-all ${
                                    active
                                      ? 'bg-gradient-to-r from-[#6750E8] to-[#8875F5] text-white shadow-sm'
                                      : 'text-[#17182B] hover:bg-[#F6F5FB]'
                                  }`}
                                >
                                  <ItemIcon
                                    className={`w-4 h-4 shrink-0 ${
                                      active ? 'text-white' : 'text-[#6750E8]'
                                    }`}
                                  />
                                  <span className="truncate">{item.label}</span>
                                </Link>
                              );
                            })}
                          </div>
                        </div>
                      ))}
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>
            </nav>

            {/* Right: EN | हिंदी Switcher + Notifications + Settings + Profile */}
            <div className="flex items-center gap-2.5 shrink-0">
              {/* Language Switcher Pill */}
              <div className="flex items-center p-1 rounded-full bg-white border border-[#ECEAF6] shadow-xs">
                <button
                  type="button"
                  onClick={() => setLanguage('en')}
                  className={`px-3 py-1.5 rounded-full text-[11px] font-bold transition-all cursor-pointer ${
                    language === 'en'
                      ? 'bg-[#191A2E] text-white shadow-xs'
                      : 'text-[#74758A] hover:text-[#17182B]'
                  }`}
                >
                  EN
                </button>
                <button
                  type="button"
                  onClick={() => setLanguage('hi')}
                  className={`px-3 py-1.5 rounded-full text-[11px] font-bold transition-all cursor-pointer ${
                    language === 'hi'
                      ? 'bg-gradient-to-r from-[#6750E8] to-[#8875F5] text-white shadow-xs'
                      : 'text-[#74758A] hover:text-[#17182B]'
                  }`}
                >
                  हिंदी
                </button>
              </div>

              {/* Notifications Bell */}
              <div className="relative" ref={notifRef}>
                <button
                  type="button"
                  onClick={() => setNotifOpen(!notifOpen)}
                  className="relative w-10 h-10 rounded-full bg-white border border-[#ECEAF6] hover:border-[#6750E8]/35 flex items-center justify-center text-[#17182B] transition-all cursor-pointer shadow-xs"
                  title={t.notifications}
                >
                  <Bell className="w-4 h-4" />
                  <span className="absolute top-2.5 right-2.5 w-2 h-2 rounded-full bg-[#6750E8] ring-2 ring-white" />
                </button>

                <AnimatePresence>
                  {notifOpen && (
                    <motion.div
                      initial={{ opacity: 0, y: 8, scale: 0.98 }}
                      animate={{ opacity: 1, y: 0, scale: 1 }}
                      exit={{ opacity: 0, y: 6, scale: 0.98 }}
                      transition={{ duration: 0.16 }}
                      className="absolute right-0 mt-3 w-80 bg-white rounded-[24px] border border-[#ECEAF6] shadow-[0_24px_60px_rgba(25,26,46,0.14)] p-4 z-50 space-y-3"
                    >
                      <div className="flex items-center justify-between pb-2.5 border-b border-[#ECEAF6]">
                        <span className="text-xs font-bold text-[#17182B]">
                          {language === 'hi' ? 'सूचनाएँ एवं अलर्ट' : 'Notifications & Alerts'}
                        </span>
                        {isSuperAdmin && (
                          <Link
                            href="/admin/notifications"
                            className="text-[11px] text-[#6750E8] font-semibold hover:underline"
                          >
                            {language === 'hi' ? 'सभी देखें' : 'View all'}
                          </Link>
                        )}
                      </div>
                      <div className="p-4 rounded-2xl bg-[#F6F5FB] border border-[#ECEAF6] text-xs text-[#74758A] text-center">
                        <div className="font-semibold text-[#17182B] mb-0.5">
                          {language === 'hi' ? 'कोई नई सूचना नहीं' : 'No unread notifications'}
                        </div>
                        <p className="text-[11px] text-[#74758A]">
                          {language === 'hi'
                            ? 'गार्ड अलर्ट और गेट सत्यापन सूचनाएँ यहाँ दिखेंगी।'
                            : 'Real-time guard referrals and perimeter alerts will appear here.'}
                        </p>
                      </div>
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>

              {/* Super Admin Settings Quick Button */}
              {isSuperAdmin && (
                <Link
                  href="/admin/settings"
                  className="hidden sm:flex w-10 h-10 rounded-full bg-white border border-[#ECEAF6] hover:border-[#6750E8]/35 items-center justify-center text-[#17182B] transition-all cursor-pointer shadow-xs"
                  title={t.settings}
                >
                  <Settings className="w-4 h-4" />
                </Link>
              )}

              {/* User Avatar Pill */}
              <div className="relative" ref={userRef}>
                <button
                  type="button"
                  onClick={() => setUserOpen(!userOpen)}
                  className="flex items-center gap-2.5 pl-1.5 pr-3 py-1.5 rounded-full bg-white border border-[#ECEAF6] hover:border-[#6750E8]/35 transition-all cursor-pointer shadow-xs"
                >
                  <span className="w-7 h-7 rounded-full bg-gradient-to-br from-[#6750E8] to-[#8875F5] text-white font-bold text-xs flex items-center justify-center shadow-xs">
                    {user?.full_name ? user.full_name.charAt(0) : 'A'}
                  </span>
                  <div className="hidden sm:flex flex-col text-left leading-tight">
                    <span className="text-xs font-bold text-[#17182B] truncate max-w-[115px]">
                      {user?.full_name || 'Dr. Rajesh Iyer'}
                    </span>
                    <span className="text-[10px] text-[#74758A] font-medium">
                      {isSuperAdmin ? 'Super Admin' : t.profileRole}
                    </span>
                  </div>
                  <ChevronDown className="w-3.5 h-3.5 text-[#74758A]" />
                </button>

                <AnimatePresence>
                  {userOpen && (
                    <motion.div
                      initial={{ opacity: 0, y: 8, scale: 0.98 }}
                      animate={{ opacity: 1, y: 0, scale: 1 }}
                      exit={{ opacity: 0, y: 6, scale: 0.98 }}
                      transition={{ duration: 0.16 }}
                      className="absolute right-0 mt-3 w-64 bg-white rounded-[24px] border border-[#ECEAF6] shadow-[0_24px_60px_rgba(25,26,46,0.14)] p-2.5 z-50"
                    >
                      <div className="p-3 border-b border-[#ECEAF6]">
                        <div className="text-xs font-bold text-[#17182B]">{user?.full_name || 'Dr. Rajesh Iyer'}</div>
                        <div className="text-[11px] text-[#74758A] truncate mt-0.5">{user?.email || 'admin.security@iimsambalpur.ac.in'}</div>
                        <span className="inline-block mt-1.5 text-[10px] font-semibold px-2.5 py-0.5 rounded-full bg-[#6750E8]/10 text-[#6750E8]">
                          {t.profileDesk}
                        </span>
                      </div>

                      <div className="py-1.5 space-y-0.5">
                        {isSuperAdmin && (
                          <Link
                            href="/admin/settings"
                            className="w-full flex items-center gap-2.5 px-3 py-2 rounded-2xl text-xs font-semibold text-[#17182B] hover:bg-[#F6F5FB] transition-colors"
                          >
                            <Settings className="w-3.5 h-3.5 text-[#6750E8]" />
                            <span>{t.systemPreferences}</span>
                          </Link>
                        )}
                        <Link
                          href="/"
                          target="_blank"
                          className="w-full flex items-center gap-2.5 px-3 py-2 rounded-2xl text-xs font-semibold text-[#17182B] hover:bg-[#F6F5FB] transition-colors"
                        >
                          <ExternalLink className="w-3.5 h-3.5 text-[#6750E8]" />
                          <span>{t.publicPortal}</span>
                        </Link>
                      </div>

                      <div className="pt-1 border-t border-[#ECEAF6]">
                        <button
                          type="button"
                          onClick={() => {
                            logout();
                            router.push('/admin/login');
                          }}
                          className="w-full flex items-center gap-2.5 px-3 py-2 rounded-2xl text-xs font-semibold text-rose-600 hover:bg-rose-50 transition-colors cursor-pointer"
                        >
                          <LogOut className="w-3.5 h-3.5" />
                          <span>{t.signOut}</span>
                        </button>
                      </div>
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>
            </div>
          </div>
        </header>

        {/* Mobile / Tablet Slide-Over Drawer */}
        <AnimatePresence>
          {mobileMenuOpen && (
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              className="fixed inset-0 z-50 lg:hidden bg-[#191A2E]/40 backdrop-blur-sm flex"
            >
              <motion.div
                initial={{ x: -280 }}
                animate={{ x: 0 }}
                exit={{ x: -280 }}
                transition={{ type: 'spring', stiffness: 360, damping: 32 }}
                className="w-72 bg-white h-full p-5 flex flex-col justify-between overflow-y-auto shadow-2xl"
              >
                <div className="space-y-6">
                  <div className="flex items-center justify-between">
                    <span className="text-sm font-extrabold text-[#17182B]">GATEWISE AI</span>
                    <button
                      type="button"
                      onClick={() => setMobileMenuOpen(false)}
                      className="p-2 rounded-full hover:bg-[#F6F5FB] text-[#74758A]"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>

                  {navGroups.map((group) => (
                    <div key={group.title} className="space-y-1">
                      <div className="px-2 text-[10px] font-bold uppercase tracking-[0.12em] text-[#74758A]">
                        {group.title}
                      </div>
                      {group.items.map((item) => {
                        const ItemIcon = item.icon;
                        const active =
                          item.href === '/admin'
                            ? pathname === '/admin'
                            : pathname.startsWith(item.href);

                        return (
                          <Link
                            key={item.href}
                            href={item.href}
                            className={`flex items-center gap-3 px-3 py-2.5 rounded-2xl text-xs font-semibold transition-all ${
                              active
                                ? 'bg-gradient-to-r from-[#6750E8] to-[#8875F5] text-white'
                                : 'text-[#17182B] hover:bg-[#F6F5FB]'
                            }`}
                          >
                            <ItemIcon className="w-4 h-4 shrink-0" />
                            <span>{item.label}</span>
                          </Link>
                        );
                      })}
                    </div>
                  ))}
                </div>
              </motion.div>
              <div className="flex-1" onClick={() => setMobileMenuOpen(false)} />
            </motion.div>
          )}
        </AnimatePresence>

        {/* Main Workspace Canvas */}
        <motion.main
          key={pathname}
          initial={{ opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.22, ease: 'easeOut' }}
          className="flex-1 w-full max-w-[1440px] mx-auto px-4 sm:px-8 py-6 sm:py-8"
        >
          {children}
        </motion.main>
      </div>
    </DesktopOnlyGate>
  );
}

export default function AdminLayout({ children }: { children: React.ReactNode }) {
  return (
    <AuthProvider>
      <LanguageProvider>
        <React.Suspense fallback={<div className="min-h-screen bg-[#F8FAFC]" />}>
          <AdminLayoutContent>{children}</AdminLayoutContent>
        </React.Suspense>
      </LanguageProvider>
    </AuthProvider>
  );
}
