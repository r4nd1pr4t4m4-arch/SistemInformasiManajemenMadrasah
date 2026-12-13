'use client';

import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { InstitutionLogo } from '@/components/ui/institution-logo';
import { LoadingState, PermissionDeniedState } from '@/components/ui/state-views';
import {
  PortalCommandPalette,
  type CommandPaletteItem,
} from '@/components/layout/portal-command-palette';
import { PortalMobileNav } from '@/components/layout/portal-mobile-nav';
import { useFocusTrap } from '@/lib/hooks/use-focus-trap';
import {
  Building2,
  ChevronDown,
  ChevronRight,
  Download,
  Globe,
  LayoutDashboard,
  Loader2,
  LogOut,
  PanelLeftClose,
  PanelLeftOpen,
  Search,
  X,
} from 'lucide-react';
import type { AppRole } from '@/types/database';
import { PERMISSIONS, canAccessPortalPath, hasRolePermission } from '@/lib/auth/rbac';
import {
  clearPortalSessionCache,
  fetchPortalUser,
  type PortalSessionUser,
} from '@/lib/hooks/use-portal-session';
import { clearApiQueryCache } from '@/lib/hooks/use-api-query';
import { useInstitutionSettings } from '@/lib/hooks/use-institution-settings';
import { resolveFinanceTerminology } from '@/lib/domain/finance-terminology';
import { usePwa } from '@/components/providers/pwa-provider';
import { InstallPwaModal } from '@/components/pwa/install-pwa-modal';
import {
  clearOfflineQueue,
  clearServiceWorkerAuthCaches,
} from '@/lib/pwa/offline-sync';
import { deactivateCurrentDevicePush } from '@/lib/pwa/push-client';
import { NotificationBell } from '@/components/notifications/notification-bell';
import { MandatoryPushModal } from '@/components/notifications/mandatory-push-modal';
import {
  MANDATORY_MOBILE_PWA_ROLES,
  PAGE_TITLES,
  buildVisibleAccordionGroups,
  canAccessNavPathByRules,
  groupAccordionsBySection,
  type AccordionGroup,
  type NavItem,
} from '@/config/portal-navigation';

function PortalSearchParamsSync({
  onSync,
}: {
  onSync: (chapterId: string | null, classroomId: string | null) => void;
}) {
  const searchParams = useSearchParams();
  const chapterId = searchParams.get('chapterId');
  const classroomId = searchParams.get('classroomId');

  useEffect(() => {
    onSync(chapterId, classroomId);
  }, [chapterId, classroomId, onSync]);

  return null;
}

export function PortalShell({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  const [queryParams, setQueryParams] = useState<{
    chapterId: string | null;
    classroomId: string | null;
  }>({ chapterId: null, classroomId: null });

  const handleSyncQueryParams = useCallback(
    (nextChapterId: string | null, nextClassroomId: string | null) => {
      setQueryParams((prev) =>
        prev.chapterId === nextChapterId && prev.classroomId === nextClassroomId
          ? prev
          : { chapterId: nextChapterId, classroomId: nextClassroomId }
      );
    },
    []
  );
  const school = useInstitutionSettings();
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [desktopSidebarHidden, setDesktopSidebarHidden] = useState(false);
  const [desktopSidebarAnimReady, setDesktopSidebarAnimReady] = useState(false);
  const [user, setUser] = useState<PortalSessionUser | null>(null);

  useEffect(() => {
    let raf1 = 0;
    let raf2 = 0;
    try {
      const saved = window.localStorage.getItem('simms_desktop_sidebar_hidden');
      if (saved === '1') {
        raf1 = requestAnimationFrame(() => {
          setDesktopSidebarHidden(true);
          raf2 = requestAnimationFrame(() => setDesktopSidebarAnimReady(true));
        });
      } else {
        raf1 = requestAnimationFrame(() => setDesktopSidebarAnimReady(true));
      }
    } catch {
      raf1 = requestAnimationFrame(() => setDesktopSidebarAnimReady(true));
    }
    return () => {
      if (raf1) cancelAnimationFrame(raf1);
      if (raf2) cancelAnimationFrame(raf2);
    };
  }, []);

  const toggleDesktopSidebar = useCallback(() => {
    setDesktopSidebarHidden((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem('simms_desktop_sidebar_hidden', next ? '1' : '0');
      } catch {
        // Abaikan
      }
      return next;
    });
  }, []);
  const [authLoaded, setAuthLoaded] = useState(false);
  const [logoutModalOpen, setLogoutModalOpen] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);
  const [menuSearch, setMenuSearch] = useState('');
  const [commandOpen, setCommandOpen] = useState(false);
  const [brokenAvatarUrl, setBrokenAvatarUrl] = useState<string | null>(null);
  const [pwaExitModalOpen, setPwaExitModalOpen] = useState(false);
  const desktopSidebarRef = useRef<HTMLElement>(null);
  const mobileSidebarRef = useRef<HTMLElement>(null);
  const logoutDialogRef = useRef<HTMLDivElement>(null);
  const pwaExitDialogRef = useRef<HTMLDivElement>(null);
  const pwaExitGuardArmedRef = useRef(false);
  const exitingPwaRef = useRef(false);
  useFocusTrap(logoutDialogRef, logoutModalOpen);
  useFocusTrap(pwaExitDialogRef, pwaExitModalOpen);

  // Pintasan keyboard global Ctrl+K / Cmd+K untuk Command Palette
  useEffect(() => {
    const onShortcut = (e: KeyboardEvent) => {
      if (document.documentElement.dataset.surveySessionActive === 'true') {
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setCommandOpen((prev) => !prev);
      }
    };
    window.addEventListener('keydown', onShortcut);
    return () => window.removeEventListener('keydown', onShortcut);
  }, []);

  const [openGroups, setOpenGroups] = useState<Record<string, boolean>>({});

  useEffect(() => {
    let active = true;
    const loadMe = () => {
      fetchPortalUser()
        .then((u) => {
          if (active && u) setUser(u);
        })
        .finally(() => {
          if (active) setAuthLoaded(true);
        });
    };
    loadMe();

    const onChaptersUpdated = () => {
      clearPortalSessionCache();
      loadMe();
    };
    window.addEventListener('penilaian-chapters-updated', onChaptersUpdated);
    return () => {
      active = false;
      window.removeEventListener('penilaian-chapters-updated', onChaptersUpdated);
    };
  }, []);

  // Close mobile drawer / logout modal / PWA exit modal on Escape
  useEffect(() => {
    if (!sidebarOpen && !logoutModalOpen && !pwaExitModalOpen) return;

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (pwaExitModalOpen) {
          setPwaExitModalOpen(false);
          if (typeof window !== 'undefined') {
            window.history.pushState({ __simmsPwaExitGuard: true }, '', window.location.href);
          }
        } else if (logoutModalOpen && !loggingOut) {
          setLogoutModalOpen(false);
        } else if (sidebarOpen) {
          setSidebarOpen(false);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [sidebarOpen, logoutModalOpen, loggingOut, pwaExitModalOpen]);

  // Kunci scroll body saat modal konfirmasi terbuka
  useEffect(() => {
    if (!logoutModalOpen && !pwaExitModalOpen) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prevOverflow;
    };
  }, [logoutModalOpen, pwaExitModalOpen]);

  async function handleLogout() {
    if (loggingOut) return;
    setLoggingOut(true);
    try {
      clearPortalSessionCache();
      clearApiQueryCache();
      await Promise.all([
        clearOfflineQueue(),
        clearServiceWorkerAuthCaches(),
        deactivateCurrentDevicePush('LOGOUT'),
      ]);
      await fetch('/api/auth/logout', { method: 'POST' });
    } finally {
      router.replace('/login');
      router.refresh();
    }
  }

  function toggleGroup(groupId: string) {
    setOpenGroups((prev) => ({
      ...prev,
      [groupId]: !prev[groupId],
    }));
  }

  const userRoles = useMemo<AppRole[]>(
    () =>
      user
        ? user.roles && user.roles.length > 0
          ? user.roles
          : [user.primaryRole]
        : [],
    [user]
  );

  const pwa = usePwa();
  const [installGuideOpen, setInstallGuideOpen] = useState(false);

  // Auto-scroll viewport sidebar ke menu aktif saat sidebar dibuka (mobile & desktop) atau saat berpindah halaman
  useEffect(() => {
    if (!authLoaded) return;
    const targetContainer = sidebarOpen
      ? mobileSidebarRef.current
      : !desktopSidebarHidden
      ? desktopSidebarRef.current
      : null;
    if (!targetContainer) return;

    const timer = window.setTimeout(() => {
      const activeEl = targetContainer.querySelector<HTMLElement>('[data-sidebar-active="true"]');
      if (activeEl) {
        activeEl.scrollIntoView({ behavior: 'smooth', block: 'center', inline: 'nearest' });
      }
    }, 90);
    return () => window.clearTimeout(timer);
  }, [sidebarOpen, desktopSidebarHidden, pathname, queryParams.chapterId, queryParams.classroomId, authLoaded]);

  // Interceptor tombol Back Android pada mode PWA Standalone: tampilkan modal konfirmasi sebelum menutup aplikasi
  useEffect(() => {
    if (typeof window === 'undefined') return;
    if (!pwa.ready || !pwa.isStandalone || !pwa.isMobileDevice) return;

    if (!pwaExitGuardArmedRef.current) {
      window.history.pushState({ __simmsPwaExitGuard: true }, '', window.location.href);
      pwaExitGuardArmedRef.current = true;
    }

    const onPopState = () => {
      if (exitingPwaRef.current) return;
      if (document.documentElement.dataset.surveySessionActive === 'true') return;
      if (sidebarOpen) {
        setSidebarOpen(false);
        window.history.pushState({ __simmsPwaExitGuard: true }, '', window.location.href);
        return;
      }
      if (commandOpen) {
        setCommandOpen(false);
        window.history.pushState({ __simmsPwaExitGuard: true }, '', window.location.href);
        return;
      }
      if (logoutModalOpen) {
        setLogoutModalOpen(false);
        window.history.pushState({ __simmsPwaExitGuard: true }, '', window.location.href);
        return;
      }
      // Hanya tampilkan modal konfirmasi keluar saat di halaman utama /portal atau batas tumpukan guard
      if (window.location.pathname.replace(/\/$/, '') === '/portal' || window.history.length <= 2) {
        setPwaExitModalOpen(true);
      }
    };

    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, [pwa.ready, pwa.isStandalone, pwa.isMobileDevice, sidebarOpen, commandOpen, logoutModalOpen]);

  function handleCancelPwaExit() {
    setPwaExitModalOpen(false);
    if (typeof window !== 'undefined' && pwa.isStandalone) {
      window.history.pushState({ __simmsPwaExitGuard: true }, '', window.location.href);
    }
  }

  function handleConfirmPwaExit() {
    exitingPwaRef.current = true;
    setPwaExitModalOpen(false);
    if (typeof window !== 'undefined') {
      window.close();
      // Fallback Android Chrome PWA standalone: mundur melewati guard stack agar aplikasi tertutup bersih
      window.setTimeout(() => {
        window.history.back();
      }, 60);
    }
  }

  const needsMandatoryMobilePwa =
    authLoaded &&
    pwa.ready &&
    Boolean(user) &&
    pwa.isMobileDevice &&
    !pwa.isStandalone &&
    userRoles.some((role) => MANDATORY_MOBILE_PWA_ROLES.includes(role));

  async function handleDesktopFooterInstall() {
    if (pwa.canInstallPrompt) {
      const outcome = await pwa.triggerInstallPrompt();
      if (outcome !== 'unavailable') return;
    }
    setInstallGuideOpen(true);
  }

  const canAccessCurrentView = useCallback(
    (targetPath: string): boolean => {
      if (!authLoaded || userRoles.length === 0) return false;
      const ta = user?.teacherAssignments;
      const taughtSubjectIds = Array.from(
        new Set([
          ...(ta?.taughtSubjectIds || []),
          ...(ta?.taughtSubjects || []).map((s) => s.subjectId),
        ])
      );
      if (
        !canAccessPortalPath(targetPath, userRoles, {
          isPicketTeacher: Boolean(ta?.isPicketTeacher),
          isExamSupervisor: Boolean(ta?.isExamSupervisor),
          isExamCommittee: Boolean(ta?.isExamCommittee),
          hasEvotingAssignment: Boolean(user?.hasEvotingAssignment),
          taughtSubjectIds,
        })
      ) {
        return false;
      }
      return canAccessNavPathByRules(targetPath, userRoles, ta);
    },
    [authLoaded, user?.hasEvotingAssignment, user?.teacherAssignments, userRoles]
  );

  function isItemActive(item: NavItem): boolean {
    if (item.path && (pathname === item.path || pathname.startsWith(`${item.path}/`))) {
      return true;
    }
    if (item.children) {
      return item.children.some((child) => isItemActive(child));
    }
    return false;
  }

  const canAccessMenuHref = useCallback(
    (href?: string): boolean => {
      if (!authLoaded || !user || userRoles.length === 0 || !href) return false;
      const cleanPath = href.split('?')[0].replace(/\/$/, '') || '/portal';
      return canAccessCurrentView(cleanPath);
    },
    [authLoaded, user, userRoles.length, canAccessCurrentView]
  );

  const financeTerm = useMemo(
    () => resolveFinanceTerminology(school.institution_type, school.education_level),
    [school.institution_type, school.education_level]
  );

  const visibleGroups = useMemo(() => {
    if (!authLoaded || !user) return [];
    const baseGroups = buildVisibleAccordionGroups({
      userRoles,
      teacherAssignments: user.teacherAssignments,
      canAccessHref: canAccessMenuHref,
    });
    return baseGroups.map((group) => {
      if (group.id !== 'keuangan') return group;
      return {
        ...group,
        items: group.items.map((item) =>
          item.href === '/portal/keuangan/kas-rkas'
            ? { ...item, label: financeTerm.moduleNavLabel }
            : item
        ),
      };
    });
  }, [authLoaded, user, userRoles, canAccessMenuHref, financeTerm.moduleNavLabel]);

  const commandItems: CommandPaletteItem[] = (() => {
    if (!authLoaded || !user || userRoles.length === 0) return [];
    const seen = new Set<string>();
    const raw: CommandPaletteItem[] = [
      {
        href: '/portal',
        label: 'Dashboard Portal',
        group: 'Utama',
        keywords: 'beranda home ringkasan',
      },
      ...visibleGroups.flatMap((grp) =>
        grp.items.flatMap((it) => {
          if (it.children && it.children.length > 0) {
            return it.children
              .filter((ch) => Boolean(ch.href) && canAccessMenuHref(ch.href))
              .map((ch) => ({
                href: ch.href!,
                label: ch.label,
                group: `${grp.label} • ${it.label}`,
                keywords: `${grp.label} ${it.label} ${ch.label}`,
              }));
          }
          return it.href && canAccessMenuHref(it.href)
            ? [
              {
                href: it.href,
                label: it.label,
                group: grp.label,
                keywords: `${grp.label} ${it.label}`,
              },
            ]
            : [];
        })
      ),
    ];

    return raw.filter((item) => {
      if (seen.has(item.href)) return false;
      seen.add(item.href);
      return true;
    });
  })();

  const normalizedSearch = menuSearch.trim().toLowerCase();
  const filteredVisibleGroups = useMemo(() => {
    if (!normalizedSearch) return visibleGroups;
    return visibleGroups
      .map((group) => {
        const groupMatches = group.label.toLowerCase().includes(normalizedSearch);
        if (groupMatches) return group;
        const matchedItems = group.items
          .map((item) => {
            const itemMatches = item.label.toLowerCase().includes(normalizedSearch);
            if (itemMatches) return item;
            if (item.children) {
              const matchedChildren = item.children.filter((ch) =>
                ch.label.toLowerCase().includes(normalizedSearch)
              );
              if (matchedChildren.length > 0) {
                return { ...item, children: matchedChildren };
              }
            }
            return null;
          })
          .filter((item): item is NavItem => item !== null);
        return matchedItems.length > 0 ? { ...group, items: matchedItems } : null;
      })
      .filter((g): g is AccordionGroup => g !== null);
  }, [visibleGroups, normalizedSearch]);

  const filteredVisibleSections = useMemo(
    () => groupAccordionsBySection(filteredVisibleGroups),
    [filteredVisibleGroups]
  );

  const currentChapterId = queryParams.chapterId;
  const currentClassroomId = queryParams.classroomId;
  const normalizedPath = pathname.replace(/\/$/, '') || '/portal';
  const pageTitle =
    normalizedPath === '/portal/keuangan/kas-rkas'
      ? financeTerm.modulePageTitle
      : PAGE_TITLES[normalizedPath] ||
        (normalizedPath.startsWith('/portal/penilaian/') ? 'Penilaian Mata Pelajaran' : 'Portal Terpadu');
  const [currentYear, setCurrentYear] = useState(2026);

  useEffect(() => {
    const id = requestAnimationFrame(() => {
      setCurrentYear(new Date().getFullYear());
    });
    return () => cancelAnimationFrame(id);
  }, []);

  const SidebarContent = (
    <div className="flex flex-col h-full">
      <div className="px-4 py-4 border-b border-slate-200/70 flex items-center justify-between gap-2">
        <Link href="/portal" onClick={() => setSidebarOpen(false)} className="flex items-center gap-2.5 min-w-0">
          <InstitutionLogo
            logoUrl={school.logo_url}
            alt={school.name || 'Logo Lembaga'}
            className="w-9 h-9 rounded-xl object-contain bg-white border border-slate-200/80 p-0.5 shadow-sm shrink-0"
            fallback={
              <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-emerald-600 to-teal-700 text-white flex items-center justify-center font-bold shadow-sm shrink-0">
                <Building2 className="w-5 h-5" />
              </div>
            }
          />
          <div className="min-w-0">
            <p className="font-bold text-slate-900 text-sm leading-tight truncate">
              {school.short_name || school.name || 'SiM-M Portal'}
            </p>
            <p className="text-[11px] text-slate-500 truncate">Sistem Informasi Terpadu</p>
          </div>
        </Link>
        <button
          type="button"
          onClick={() => setSidebarOpen(false)}
          aria-label="Tutup Menu Sidebar"
          className="lg:hidden p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 shrink-0"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* Quick Menu Search */}
      <div className="px-3 pt-3 pb-1">
        <div className="relative">
          <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={menuSearch}
            onChange={(e) => setMenuSearch(e.target.value)}
            placeholder="Cari menu cepat..."
            aria-label="Cari menu portal"
            className="w-full pl-8 pr-7 py-2 rounded-xl border border-slate-200/80 bg-white/85 text-sm lg:text-xs text-slate-800 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-emerald-500"
          />
          {menuSearch && (
            <button
              type="button"
              onClick={() => setMenuSearch('')}
              aria-label="Hapus pencarian menu"
              className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>

      <div className="flex-1 overflow-y-auto px-3 py-3 space-y-2">
        {/* Dashboard Link */}
        {(!normalizedSearch || 'dashboard'.includes(normalizedSearch)) && (
          <Link
            href="/portal"
            data-sidebar-active={pathname === '/portal' ? 'true' : undefined}
            onClick={() => setSidebarOpen(false)}
            className={`flex items-start gap-2.5 px-3 py-2.5 rounded-xl text-xs font-semibold text-left transition ${pathname === '/portal'
              ? 'bg-emerald-600 text-white shadow-sm'
              : 'text-slate-700 hover:bg-white/80 hover:text-emerald-700'
              }`}
          >
            <LayoutDashboard className="w-4 h-4 shrink-0 mt-0.5" />
            <span className="min-w-0 text-left leading-snug whitespace-normal break-words">Dashboard</span>
          </Link>
        )}

        {/* Accordion Menu Groups (Grouped by Functional & Role Sections) */}
        <div className="pt-1 space-y-3">
          {filteredVisibleSections.length === 0 ? (
            <p className="px-3 py-4 text-center text-[11px] text-slate-400">
              Menu tidak ditemukan.
            </p>
          ) : (
            filteredVisibleSections.map((section, sectionIndex) => (
              <div
                key={section.id}
                className={sectionIndex > 0 ? 'pt-2 border-t border-slate-200/70 space-y-1.5' : 'space-y-1.5'}
              >
                <p className="px-3 pb-0.5 text-[10px] font-bold uppercase tracking-wider text-slate-400 text-left whitespace-normal break-words leading-snug">
                  {section.label}
                </p>
                {section.groups.map((group) => {
                  const hasActiveChild = group.items.some((item) => isItemActive(item));
                  const isOpen = normalizedSearch
                    ? true
                    : openGroups[group.id] ?? hasActiveChild;

                  return (
                    <div key={group.id} className="rounded-xl overflow-hidden">
                      <button
                        type="button"
                        onClick={() => toggleGroup(group.id)}
                        aria-expanded={isOpen}
                        className={`w-full flex items-start justify-between gap-2 px-3 py-2.5 rounded-xl text-xs font-semibold text-left transition ${hasActiveChild
                          ? 'bg-emerald-50/90 text-emerald-800'
                          : 'text-slate-700 hover:bg-white/80 hover:text-emerald-700'
                          }`}
                      >
                        <span className="flex items-start gap-2.5 min-w-0 text-left">
                          <span className="shrink-0 mt-0.5">{group.icon}</span>
                          <span className="min-w-0 text-left leading-snug whitespace-normal break-words">
                            {group.label}
                          </span>
                        </span>
                        <span className="flex items-center gap-1.5 shrink-0 mt-0.5">
                          {group.badge && (
                            <span
                              className={`px-1.5 py-0.5 rounded-md text-[9px] font-bold uppercase tracking-wide ${
                                hasActiveChild
                                  ? 'bg-emerald-100 text-emerald-800'
                                  : 'bg-slate-100 text-slate-500'
                              }`}
                            >
                              {group.badge}
                            </span>
                          )}
                          {isOpen ? (
                            <ChevronDown className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                          ) : (
                            <ChevronRight className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                          )}
                        </span>
                      </button>

                      {isOpen && (
                        <div className="mt-1 ml-3 pl-3 border-l border-slate-200/80 space-y-1">
                          {group.items.map((item) => {
                            if (item.children && item.children.length > 0) {
                              const subId = item.id || item.label;
                              const hasActiveSubChild = item.children.some((c) => isItemActive(c));
                              const isSubOpen = normalizedSearch
                                ? true
                                : openGroups[subId] ?? hasActiveSubChild;

                              return (
                                <div key={subId} className="rounded-lg overflow-hidden">
                                  <button
                                    type="button"
                                    onClick={() => toggleGroup(subId)}
                                    className={`w-full flex items-start justify-between gap-2 px-2.5 py-2 rounded-lg text-xs font-medium text-left transition ${hasActiveSubChild
                                      ? 'bg-emerald-50 text-emerald-800 font-semibold'
                                      : 'text-slate-600 hover:bg-white/80 hover:text-emerald-700'
                                      }`}
                                  >
                                    <span className="flex items-start gap-2 min-w-0 text-left">
                                      <span className="shrink-0 mt-0.5">{item.icon}</span>
                                      <span className="min-w-0 text-left leading-snug whitespace-normal break-words">
                                        {item.label}
                                      </span>
                                    </span>
                                    {isSubOpen ? (
                                      <ChevronDown className="w-3 h-3 text-slate-400 shrink-0 mt-1" />
                                    ) : (
                                      <ChevronRight className="w-3 h-3 text-slate-400 shrink-0 mt-1" />
                                    )}
                                  </button>

                                  {isSubOpen && (
                                    <div className="mt-1 ml-2.5 pl-2.5 border-l border-slate-200/80 space-y-0.5">
                                      {item.children.map((subItem) => {
                                        const subParams = subItem.href?.includes('?')
                                          ? new URLSearchParams(subItem.href.split('?')[1])
                                          : null;
                                        const subHrefChapter = subParams?.get('chapterId') ?? null;
                                        const subHrefClassroom = subParams?.get('classroomId') ?? null;
                                        const isSubActive = subHrefChapter
                                          ? pathname === subItem.path &&
                                          currentChapterId === subHrefChapter &&
                                          (!subHrefClassroom ||
                                            !currentClassroomId ||
                                            currentClassroomId === subHrefClassroom)
                                          : pathname === subItem.path;
                                        return (
                                          <Link
                                            key={subItem.href}
                                            href={subItem.href || '#'}
                                            data-sidebar-active={isSubActive ? 'true' : undefined}
                                            onClick={() => setSidebarOpen(false)}
                                            className={`flex items-start gap-2 px-2 py-1.5 rounded-lg text-[11px] font-medium text-left transition ${isSubActive
                                              ? 'bg-emerald-600 text-white shadow-xs font-semibold'
                                              : 'text-slate-600 hover:bg-white/80 hover:text-emerald-700'
                                              }`}
                                          >
                                            <span className="shrink-0 mt-0.5">{subItem.icon}</span>
                                            <span className="min-w-0 text-left leading-snug whitespace-normal break-words">
                                              {subItem.label}
                                            </span>
                                          </Link>
                                        );
                                      })}
                                    </div>
                                  )}
                                </div>
                              );
                            }

                            const isActive = pathname === item.path;
                            return (
                              <Link
                                key={item.href}
                                href={item.href || '#'}
                                data-sidebar-active={isActive ? 'true' : undefined}
                                onClick={() => setSidebarOpen(false)}
                                className={`flex items-start gap-2 px-2.5 py-2 rounded-lg text-xs font-medium text-left transition ${isActive
                                  ? 'bg-emerald-600 text-white shadow-xs font-semibold'
                                  : 'text-slate-600 hover:bg-white/80 hover:text-emerald-700'
                                  }`}
                              >
                                <span className="shrink-0 mt-0.5">{item.icon}</span>
                                <span className="min-w-0 text-left leading-snug whitespace-normal break-words">
                                  {item.label}
                                </span>
                              </Link>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            ))
          )}
        </div>
      </div>

      <div className="p-3 border-t border-slate-200/70 space-y-1.5">
        {user && (
          <Link
            href="/portal/akun/profil"
            onClick={() => setSidebarOpen(false)}
            className="lg:hidden flex items-center gap-2.5 px-3 py-2 rounded-xl bg-slate-50 border border-slate-200/70 text-xs"
          >
            <div className="w-7 h-7 rounded-full bg-emerald-100 text-emerald-800 flex items-center justify-center text-[11px] font-bold shrink-0">
              {(user.fullName || 'U').slice(0, 2).toUpperCase()}
            </div>
            <div className="min-w-0">
              <p className="font-bold text-slate-800 truncate">{user.fullName}</p>
              <p className="text-[10px] font-semibold text-emerald-700 truncate">
                {user.primaryRole}
              </p>
            </div>
          </Link>
        )}
        <Link
          href="/"
          onClick={() => setSidebarOpen(false)}
          className="flex items-center gap-2 px-3 py-2 rounded-xl text-xs font-semibold text-slate-600 hover:bg-white/80 hover:text-emerald-700 transition"
        >
          <Globe className="w-4 h-4 shrink-0" />
          <span>Lihat Website Resmi</span>
        </Link>
      </div>
    </div>
  );

  if (needsMandatoryMobilePwa) {
    return (
      <div className="min-h-screen simms-ambient">
        <InstallPwaModal
          open
          mode="mandatory"
          platform={pwa.platform}
          canInstallPrompt={pwa.canInstallPrompt}
          institutionName="SiM-M"
          onTriggerInstall={pwa.triggerInstallPrompt}
          onLogout={() => void handleLogout()}
        />
      </div>
    );
  }

  const isPortalReady = authLoaded && pwa.ready;
  const isAuthorizedView = isPortalReady && canAccessCurrentView(normalizedPath);

  return (
    <div className="min-h-screen simms-ambient flex">
      <Suspense fallback={null}>
        <PortalSearchParamsSync onSync={handleSyncQueryParams} />
      </Suspense>
      {/* Desktop Sticky Sidebar (Animasi buka/tutup mulus khusus desktop) */}
      <aside
        ref={desktopSidebarRef}
        aria-hidden={desktopSidebarHidden || undefined}
        inert={desktopSidebarHidden || undefined}
        className={`hidden lg:block shrink-0 sticky top-0 h-screen overflow-hidden bg-white/75 backdrop-blur-xl ${
          desktopSidebarAnimReady
            ? 'transition-[width,opacity,border-color] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none'
            : ''
        } ${
          desktopSidebarHidden
            ? 'w-0 opacity-0 border-r-0 border-transparent pointer-events-none'
            : 'w-64 opacity-100 border-r border-slate-200/80'
        }`}
      >
        <div
          className={`w-64 h-full ${
            desktopSidebarAnimReady
              ? 'transition-transform duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none'
              : ''
          } ${desktopSidebarHidden ? '-translate-x-4' : 'translate-x-0'}`}
        >
          {SidebarContent}
        </div>
      </aside>

      {/* Mobile Drawer Sidebar */}
      {sidebarOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-slate-900/40 backdrop-blur-xs"
            onClick={() => setSidebarOpen(false)}
          />
          <aside
            ref={mobileSidebarRef}
            className="relative w-72 max-w-[85vw] bg-white/95 backdrop-blur-xl h-full shadow-xl z-10"
          >
            {SidebarContent}
          </aside>
        </div>
      )}

      {/* Main Column */}
      <div className="flex-1 flex flex-col min-w-0">
        <a
          href="#main-content"
          className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-50 focus:px-4 focus:py-2 focus:rounded-xl focus:bg-emerald-700 focus:text-white focus:text-xs focus:font-semibold focus:shadow-lg"
        >
          Lewati ke konten utama
        </a>
        {/* Top Portal Navbar */}
        <header className="sticky top-0 z-30 glass-nav h-16 px-4 sm:px-6 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={toggleDesktopSidebar}
              aria-label={
                desktopSidebarHidden ? 'Tampilkan panel sidebar' : 'Sembunyikan panel sidebar'
              }
              aria-expanded={!desktopSidebarHidden}
              title={desktopSidebarHidden ? 'Tampilkan Sidebar' : 'Sembunyikan Sidebar'}
              className="hidden lg:inline-flex items-center justify-center w-9 h-9 rounded-xl bg-white/85 hover:bg-emerald-50 hover:text-emerald-700 border border-slate-200/80 text-slate-600 transition-all duration-200 active:scale-95 shrink-0"
            >
              {desktopSidebarHidden ? (
                <PanelLeftOpen className="w-4 h-4" />
              ) : (
                <PanelLeftClose className="w-4 h-4" />
              )}
            </button>
            <div className="truncate">
              <p className="font-bold text-slate-900 text-sm sm:text-base truncate">
                {pageTitle}
              </p>
              <p className="text-[11px] text-slate-500 hidden sm:block">
                Portal Administrasi, Akademik &amp; Layanan Lembaga
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setCommandOpen(true)}
              aria-label="Buka pencarian cepat menu (Ctrl+K)"
              title="Pencarian Cepat Menu (Ctrl+K)"
              className="hidden md:inline-flex items-center gap-2 px-3 py-2 rounded-xl bg-white/85 hover:bg-white border border-slate-200/80 text-xs font-medium text-slate-600 transition"
            >
              <Search className="w-3.5 h-3.5 text-slate-500" />
              <span>Cari menu...</span>
              <kbd className="px-1.5 py-0.5 rounded-md bg-slate-100 border border-slate-200 text-[10px] font-bold text-slate-500">
                Ctrl K
              </kbd>
            </button>
            {user && (
              <NotificationBell
                userId={user.userId}
                canManageDashboard={hasRolePermission(
                  userRoles,
                  PERMISSIONS.NOTIFIKASI_DASHBOARD
                )}
              />
            )}
            {user && (
              <Link
                href="/portal/akun/profil"
                aria-label="Profil Akun"
                className="flex items-center gap-2.5 bg-white/85 hover:bg-white border border-slate-200/80 rounded-xl p-1.5 sm:px-3 sm:py-1.5 transition"
              >
                {user.avatarUrl &&
                brokenAvatarUrl !== user.avatarUrl &&
                /^(https?:\/\/|\/|data:image\/)/i.test(user.avatarUrl.trim()) ? (
                  /* eslint-disable-next-line @next/next/no-img-element */
                  <img
                    src={user.avatarUrl.trim()}
                    alt={user.fullName}
                    width={28}
                    height={28}
                    onError={() => setBrokenAvatarUrl(user.avatarUrl || null)}
                    className="w-7 h-7 rounded-full object-cover border border-emerald-200 shrink-0"
                  />
                ) : (
                  <div className="w-7 h-7 rounded-full bg-emerald-100 text-emerald-800 flex items-center justify-center text-[11px] font-bold shrink-0">
                    {(user.fullName || 'U').slice(0, 2).toUpperCase()}
                  </div>
                )}
                <div className="hidden sm:block text-left">
                  <p className="text-xs font-bold text-slate-800 leading-tight max-w-[160px] truncate">
                    {user.fullName}
                  </p>
                  <p className="text-[10px] font-semibold text-emerald-700">
                    {user.primaryRole}
                  </p>
                </div>
              </Link>
            )}
            <button
              type="button"
              onClick={() => setLogoutModalOpen(true)}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-white/85 hover:bg-rose-50 hover:text-rose-700 border border-slate-200/80 text-xs font-semibold text-slate-700 transition"
              title="Keluar dari Portal"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Keluar</span>
            </button>
          </div>
        </header>

        {/* Page Content */}
        <main id="main-content" className="flex-1 p-4 sm:p-6">
          {!isPortalReady && (
            <LoadingState
              variant="page"
              title="Memverifikasi Hak Akses..."
              description="Sistem sedang memeriksa sesi dan izin peran akun Anda."
            />
          )}
          {isPortalReady && !canAccessCurrentView(normalizedPath) && (
            <div className="mt-6">
              <PermissionDeniedState currentRoles={userRoles} />
            </div>
          )}
          {isAuthorizedView && user && (
            <MandatoryPushModal
              audienceType="USER"
              institutionName={school.short_name || school.name || 'SiM-M'}
              onLogout={() => void handleLogout()}
            />
          )}
          {isAuthorizedView && <div className="min-w-0">{children}</div>}
        </main>

        {/* Portal Footer */}
        <footer className="border-t border-slate-200/70 bg-white/70 backdrop-blur px-4 sm:px-6 pt-4 pb-20 lg:pb-4 text-[11px] text-slate-500 flex flex-col sm:flex-row items-center justify-between gap-2 text-center sm:text-left">
          <span>© {currentYear} SiM-M — Sistem Informasi Manajemen Madrasah &amp; Sekolah</span>
          <div className="flex flex-wrap items-center justify-center gap-x-4 gap-y-1 font-medium">
            <Link href="/" className="hover:text-emerald-700 transition">
              Website Resmi
            </Link>
            <Link href="/verifikasi" className="hover:text-emerald-700 transition">
              Verifikasi QR
            </Link>
            <Link href="/portal/akun/profil" className="hover:text-emerald-700 transition">
              Profil Akun
            </Link>
            {!pwa.isStandalone && (
              <button
                type="button"
                onClick={() => void handleDesktopFooterInstall()}
                className="hidden lg:inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-emerald-50 hover:bg-emerald-100 text-emerald-700 border border-emerald-200/80 font-semibold transition"
              >
                <Download className="w-3 h-3" />
                <span>Install Aplikasi</span>
              </button>
            )}
          </div>
        </footer>
      </div>

      {/* Command Palette (Ctrl+K / Cmd+K) */}
      <PortalCommandPalette
        open={commandOpen && authLoaded && Boolean(user)}
        onClose={() => setCommandOpen(false)}
        items={commandItems}
      />

      {/* Mobile Bottom Navigation Bar */}
      {authLoaded && (
        <PortalMobileNav
          pathname={normalizedPath}
          userRoles={userRoles}
          isPicketToday={Boolean(user?.teacherAssignments?.isPicketToday)}
          hasActiveExamPeriodToday={Boolean(user?.teacherAssignments?.hasActiveExamPeriodToday)}
          onOpenMenu={() => setSidebarOpen(true)}
        />
      )}

      {/* Modal Panduan Install PWA Desktop */}
      <InstallPwaModal
        open={installGuideOpen}
        mode="guide"
        platform={pwa.platform}
        canInstallPrompt={pwa.canInstallPrompt}
        institutionName="SiM-M"
        onTriggerInstall={pwa.triggerInstallPrompt}
        onClose={() => setInstallGuideOpen(false)}
      />

      {/* Modal Konfirmasi Tutup Aplikasi PWA (Android Standalone Back Guard) */}
      {pwaExitModalOpen && (
        <div
          className="fixed inset-0 z-60 bg-slate-900/55 backdrop-blur-xs flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="pwa-exit-modal-title"
          onClick={handleCancelPwaExit}
        >
          <div
            ref={pwaExitDialogRef}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-sm rounded-2xl bg-white border border-slate-200 shadow-2xl overflow-hidden animate-in fade-in zoom-in-95 duration-150"
          >
            <div className="h-1.5 w-full bg-emerald-600" />
            <div className="p-5 space-y-4">
              <div className="flex items-start gap-3">
                <div className="w-10 h-10 rounded-xl bg-emerald-50 ring-4 ring-emerald-50/70 text-emerald-700 flex items-center justify-center shrink-0">
                  <LogOut className="w-5 h-5" />
                </div>
                <div className="min-w-0 space-y-1">
                  <h3 id="pwa-exit-modal-title" className="text-sm font-extrabold text-slate-900">
                    Tutup Aplikasi {school.short_name || 'SiM-M'}?
                  </h3>
                  <p className="text-xs text-slate-600 leading-relaxed">
                    Anda menekan tombol kembali pada layar utama. Sesi login Anda tetap aman dan Anda dapat membuka aplikasi kembali kapan saja.
                  </p>
                </div>
              </div>
              <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
                <button
                  type="button"
                  onClick={handleCancelPwaExit}
                  className="min-h-[42px] px-3.5 py-2 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-xs font-bold text-slate-700 transition"
                >
                  Tetap di Aplikasi
                </button>
                <button
                  type="button"
                  onClick={handleConfirmPwaExit}
                  className="min-h-[42px] px-4 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-extrabold transition shadow-xs"
                >
                  Ya, Tutup Aplikasi
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Modal Konfirmasi Logout */}
      {logoutModalOpen && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="logout-modal-title"
          onClick={() => {
            if (!loggingOut) setLogoutModalOpen(false);
          }}
        >
          <div
            ref={logoutDialogRef}
            onClick={(e) => e.stopPropagation()}
            className="bg-white rounded-3xl max-w-md w-full p-5 sm:p-6 shadow-2xl border border-slate-200 space-y-5 max-h-[90dvh] overflow-y-auto"
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-3">
                <div className="w-11 h-11 rounded-2xl bg-rose-50 border border-rose-100 text-rose-600 flex items-center justify-center shrink-0">
                  <LogOut className="w-5 h-5" />
                </div>
                <div>
                  <h2 id="logout-modal-title" className="text-base font-bold text-slate-900">
                    Konfirmasi Keluar dari Portal
                  </h2>
                  <p className="text-xs text-slate-500">
                    Anda akan mengakhiri sesi login aktif saat ini.
                  </p>
                </div>
              </div>
              <button
                type="button"
                disabled={loggingOut}
                onClick={() => setLogoutModalOpen(false)}
                className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl text-slate-400 hover:bg-slate-100 hover:text-slate-700 disabled:opacity-50 shrink-0"
                aria-label="Tutup modal konfirmasi keluar"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="rounded-2xl bg-slate-50 border border-slate-200/80 p-4 space-y-2 text-xs">
              <div className="flex items-center justify-between gap-2">
                <span className="text-slate-500">Pengguna</span>
                <span className="font-semibold text-slate-900 text-right">
                  {user?.fullName || 'Pengguna Portal'}
                </span>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-slate-500">Email</span>
                <span className="font-medium text-slate-700 text-right truncate max-w-[220px]">
                  {user?.email || '-'}
                </span>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-slate-500">Peran Aktif</span>
                <span className="px-2 py-0.5 rounded-md bg-emerald-100 text-emerald-800 font-semibold text-[11px]">
                  {user?.primaryRole || '-'}
                  {userRoles.length > 1 ? ` (+${userRoles.length - 1})` : ''}
                </span>
              </div>
              <div className="flex items-center justify-between gap-2 pt-1 border-t border-slate-200/70">
                <span className="text-slate-500">Halaman Aktif</span>
                <span className="font-medium text-slate-700 text-right truncate max-w-[220px]">
                  {pageTitle}
                </span>
              </div>
            </div>

            <div className="rounded-2xl bg-amber-50 border border-amber-200/80 p-3.5 text-xs text-amber-900 space-y-1">
              <p className="font-semibold">Perhatian sebelum keluar:</p>
              <p className="text-amber-800 leading-relaxed">
                Pastikan seluruh data atau formulir yang sedang Anda kerjakan sudah disimpan.
                Setelah keluar, Anda harus masuk kembali menggunakan email dan kata sandi akun
                Anda untuk mengakses portal.
              </p>
            </div>

            <div className="flex items-center justify-end gap-2.5 pt-1">
              <button
                type="button"
                disabled={loggingOut}
                onClick={() => setLogoutModalOpen(false)}
                className="min-h-[42px] px-4 py-2.5 rounded-xl border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
              >
                Batal
              </button>
              <button
                type="button"
                aria-busy={loggingOut || undefined}
                disabled={loggingOut}
                onClick={handleLogout}
                className="min-h-[42px] inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-rose-600 text-white text-xs font-semibold hover:bg-rose-700 disabled:opacity-60 transition"
              >
                {loggingOut ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                ) : (
                  <LogOut className="w-3.5 h-3.5 shrink-0" />
                )}
                <span>{loggingOut ? 'Mengakhiri Sesi...' : 'Ya, Keluar Sekarang'}</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
