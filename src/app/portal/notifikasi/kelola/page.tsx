'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  AlertTriangle,
  BarChart3,
  Loader2,
  Lock,
  Play,
  RefreshCw,
  Send,
  ShieldAlert,
  Sparkles,
  Unlock,
} from 'lucide-react';
import { PermissionDeniedState } from '@/components/ui/state-views';
import { Modal } from '@/components/ui/primitives';
import { useToast } from '@/components/providers/toast-provider';
import { clearPortalSessionCache } from '@/lib/hooks/use-portal-session';
import type { AppRole } from '@/types/database';
import {
  AdminPushAnalyticsTab,
  AdminPushBroadcastTab,
  AdminPushPolicyTab,
  CAMPAIGN_PAGE_SIZE,
  formatTargetModeSummary,
  type AllowedCategory,
  type AnalyticsData,
  type CampaignRow,
  type TargetMode,
} from '@/components/notifications/admin-push-dashboard-tabs';

export default function ManagePushNotificationsDashboardPage() {
  const router = useRouter();
  const toast = useToast();
  const [activeTab, setActiveTab] = useState<'analytics' | 'broadcast' | 'policy'>('analytics');

  const [analyticsDays, setAnalyticsDays] = useState<number>(30);
  const [analytics, setAnalytics] = useState<AnalyticsData | null>(null);
  const [allowedCategories, setAllowedCategories] = useState<AllowedCategory[]>([]);
  const [policyCategories, setPolicyCategories] = useState<AllowedCategory[]>([]);
  const [campaigns, setCampaigns] = useState<CampaignRow[]>([]);
  const [classrooms, setClassrooms] = useState<
    Array<{ id: string; name: string; grade_level: string }>
  >([]);
  const [isFullAdmin, setIsFullAdmin] = useState(false);
  const [accessDenied, setAccessDenied] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const loadReqIdRef = useRef(0);
  const isMountedRef = useRef(true);
  const redirectingRef = useRef(false);

  // Broadcast Form state
  const [categoryKey, setCategoryKey] = useState('');
  const [targetMode, setTargetMode] = useState<TargetMode>('ALL_USERS');
  const [selectedRoles, setSelectedRoles] = useState<AppRole[]>([]);
  const [selectedClassrooms, setSelectedClassrooms] = useState<string[]>([]);
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [url, setUrl] = useState('/portal');
  const [confirmBroadcastOpen, setConfirmBroadcastOpen] = useState(false);
  const [sendingBroadcast, setSendingBroadcast] = useState(false);

  // Campaign History Filter & Pagination state
  const [campaignSearch, setCampaignSearch] = useState('');
  const [campaignStatusFilter, setCampaignStatusFilter] = useState('');
  const [campaignPage, setCampaignPage] = useState(1);

  // Policy Filter & Confirmation Modal state
  const [policySearch, setPolicySearch] = useState('');
  const [confirmPolicyTarget, setConfirmPolicyTarget] = useState<AllowedCategory | null>(null);

  // Queue Batch Processor state (Anti-Timeout Vercel Hobby)
  const [processingQueue, setProcessingQueue] = useState(false);
  const [queueProgressText, setQueueProgressText] = useState<string | null>(null);
  const queueTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [updatingPolicyKey, setUpdatingPolicyKey] = useState<string | null>(null);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      if (queueTimerRef.current) clearTimeout(queueTimerRef.current);
    };
  }, []);

  const handleSessionExpired = useCallback(() => {
    if (redirectingRef.current) return;
    redirectingRef.current = true;
    clearPortalSessionCache();
    toast.error('Sesi login Anda telah berakhir. Mengalihkan ke halaman login...', {
      persistOnNavigate: true,
    });
    router.replace('/login?next=/portal/notifikasi/kelola');
  }, [router, toast]);

  const loadAll = useCallback(
    async (silent = false) => {
      const reqId = ++loadReqIdRef.current;
      if (!silent) {
        setLoading(true);
        setLoadError(null);
      }
      try {
        const [anaRes, bcRes, polRes] = await Promise.all([
          fetch(`/api/admin/notifikasi/analytics?days=${analyticsDays}`, {
            cache: 'no-store',
          }),
          fetch('/api/admin/notifikasi/broadcast', { cache: 'no-store' }),
          fetch('/api/admin/notifikasi/kebijakan', { cache: 'no-store' }),
        ]);

        if (!isMountedRef.current || reqId !== loadReqIdRef.current) return;

        if (anaRes.status === 401 || bcRes.status === 401 || polRes.status === 401) {
          handleSessionExpired();
          return;
        }

        if (anaRes.status === 403 || bcRes.status === 403 || polRes.status === 403) {
          setAccessDenied(true);
          return;
        }

        if (!anaRes.ok || !bcRes.ok || !polRes.ok) {
          if (!silent && isMountedRef.current) {
            setLoadError('Gagal memuat sebagian data dashboard notifikasi dari server.');
          }
          return;
        }

        const [anaData, bcData, polData] = await Promise.all([
          anaRes.json() as Promise<AnalyticsData>,
          bcRes.json(),
          polRes.json(),
        ]);

        if (!isMountedRef.current || reqId !== loadReqIdRef.current) return;

        const cats = (bcData.allowedCategories || []) as AllowedCategory[];
        if (cats.length === 0) {
          setAccessDenied(true);
          return;
        }

        setAccessDenied(false);
        setAnalytics(anaData);
        setIsFullAdmin(Boolean(anaData.isFullAdmin));
        setAllowedCategories(cats);
        setCampaigns(Array.isArray(bcData.campaigns) ? bcData.campaigns : []);
        setClassrooms(Array.isArray(bcData.classrooms) ? bcData.classrooms : []);
        setPolicyCategories(
          Array.isArray(polData.categories) ? polData.categories : []
        );

        setCategoryKey((prev) =>
          prev && cats.some((c) => c.key === prev) ? prev : cats[0]?.key || ''
        );
        setLoadError(null);
      } catch {
        if (isMountedRef.current && reqId === loadReqIdRef.current && !silent) {
          setLoadError('Tidak dapat terhubung ke server. Periksa koneksi internet Anda.');
        }
      } finally {
        if (isMountedRef.current && reqId === loadReqIdRef.current && !silent) {
          setLoading(false);
        }
      }
    },
    [analyticsDays, handleSessionExpired]
  );

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadAll(false);
    }, 0);
    return () => window.clearTimeout(timer);
  }, [loadAll]);

  const selectedCategoryObj = useMemo(
    () => allowedCategories.find((c) => c.key === categoryKey) ?? null,
    [allowedCategories, categoryKey]
  );

  const categoryLabelMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const c of allowedCategories) {
      map.set(c.key, c.label);
    }
    return map;
  }, [allowedCategories]);

  function handleCategoryChange(nextKey: string) {
    setCategoryKey(nextKey);
    const nextCat = allowedCategories.find((c) => c.key === nextKey);
    if (
      nextCat &&
      !nextCat.is_public_eligible &&
      (targetMode === 'ALL_AND_PUBLIC' || targetMode === 'PUBLIC_ONLY')
    ) {
      setTargetMode('ALL_USERS');
    }
  }

  const drainQueueBatches = useCallback(
    async (campaignId?: string) => {
      if (processingQueue) return;
      setProcessingQueue(true);
      setQueueProgressText('Memulai pemrosesan batch antrean...');
      let totalSentSession = 0;
      let loops = 0;

      try {
        while (loops < 15 && isMountedRef.current) {
          loops += 1;
          const res = await fetch('/api/admin/notifikasi/process-queue', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ campaignId, batchSize: 40 }),
          });
          if (!isMountedRef.current) break;
          if (res.status === 401) {
            handleSessionExpired();
            return;
          }
          if (!res.ok) {
            const errData = await res.json().catch(() => ({}));
            toast.error(errData.error || 'Pemrosesan batch antrean terhenti karena kesalahan server.');
            break;
          }
          const data = await res.json();
          if (!isMountedRef.current) break;
          totalSentSession += Number(data.sent || 0);
          const rem = Number(data.remaining || 0);
          setQueueProgressText(
            `Batch #${loops}: Terkirim ${totalSentSession} perangkat • Sisa antrean: ${rem}`
          );
          if (rem <= 0 || Number(data.processed || 0) === 0) {
            break;
          }
        }
      } catch {
        if (isMountedRef.current) {
          toast.error('Terjadi gangguan jaringan saat memproses antrean push.');
        }
      } finally {
        if (isMountedRef.current) {
          setProcessingQueue(false);
          await loadAll(true);
          if (queueTimerRef.current) clearTimeout(queueTimerRef.current);
          queueTimerRef.current = setTimeout(() => {
            if (isMountedRef.current) {
              setQueueProgressText(null);
            }
            queueTimerRef.current = null;
          }, 4000);
        }
      }
    },
    [processingQueue, loadAll, toast, handleSessionExpired]
  );

  function handlePreValidateBroadcast(e: React.FormEvent) {
    e.preventDefault();
    if (sendingBroadcast || processingQueue) return;

    const cleanTitle = title.trim();
    const cleanBody = body.trim();
    const cleanUrl = url.trim() || '/portal';

    if (!categoryKey) {
      toast.error('Pilih kategori notifikasi terlebih dahulu.');
      return;
    }
    if (cleanTitle.length < 3) {
      toast.error('Judul notifikasi minimal 3 karakter.');
      return;
    }
    if (cleanBody.length < 5) {
      toast.error('Isi pesan notifikasi minimal 5 karakter.');
      return;
    }
    if (!cleanUrl.startsWith('/') || cleanUrl.startsWith('//')) {
      toast.error(
        'Tautan tujuan (Deep Link) harus berupa path internal yang diawali "/" (contoh: /portal).'
      );
      return;
    }
    if (targetMode === 'ROLES' && selectedRoles.length === 0) {
      toast.error('Pilih minimal satu peran penerima.');
      return;
    }
    if (targetMode === 'CLASSROOMS' && selectedClassrooms.length === 0) {
      toast.error('Pilih minimal satu kelas / rombel penerima.');
      return;
    }

    setConfirmBroadcastOpen(true);
  }

  async function handleConfirmSendBroadcast() {
    if (sendingBroadcast) return;
    setSendingBroadcast(true);
    try {
      const res = await fetch('/api/admin/notifikasi/broadcast', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          categoryKey,
          title: title.trim(),
          body: body.trim(),
          url: url.trim() || '/portal',
          targetMode,
          roles: targetMode === 'ROLES' ? selectedRoles : undefined,
          classroomIds: targetMode === 'CLASSROOMS' ? selectedClassrooms : undefined,
        }),
      });
      if (!isMountedRef.current) return;
      if (res.status === 401) {
        setConfirmBroadcastOpen(false);
        handleSessionExpired();
        return;
      }
      const data = await res.json().catch(() => ({}));
      if (!isMountedRef.current) return;
      if (!res.ok) {
        toast.error(data.error || 'Gagal mengirim broadcast notifikasi.');
        return;
      }

      setConfirmBroadcastOpen(false);
      setTitle('');
      setBody('');
      setUrl('/portal');
      toast.success(
        `Broadcast berhasil dibuat: ${data.inAppCount || 0} notifikasi in-app & ${
          data.pushQueuedCount || 0
        } perangkat dalam antrean Web Push.`
      );

      if (Number(data.pushQueuedCount || 0) > 0 && data.campaignId) {
        await drainQueueBatches(data.campaignId);
      } else {
        await loadAll(true);
      }
    } catch {
      if (isMountedRef.current) {
        toast.error('Gagal terhubung ke server saat mengirim broadcast.');
      }
    } finally {
      if (isMountedRef.current) {
        setSendingBroadcast(false);
      }
    }
  }

  async function handleConfirmTogglePolicyLock() {
    if (!confirmPolicyTarget || updatingPolicyKey) return;
    const cat = confirmPolicyTarget;
    setUpdatingPolicyKey(cat.key);
    try {
      const nextAllowOptOut = !cat.allow_user_opt_out;
      const res = await fetch('/api/admin/notifikasi/kebijakan', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          categoryKey: cat.key,
          allowUserOptOut: nextAllowOptOut,
        }),
      });
      if (!isMountedRef.current) return;
      if (res.status === 401) {
        setConfirmPolicyTarget(null);
        handleSessionExpired();
        return;
      }
      const data = await res.json().catch(() => ({}));
      if (!isMountedRef.current) return;
      if (res.ok) {
        setPolicyCategories((prev) =>
          prev.map((c) =>
            c.key === cat.key ? { ...c, allow_user_opt_out: nextAllowOptOut } : c
          )
        );
        setAllowedCategories((prev) =>
          prev.map((c) =>
            c.key === cat.key ? { ...c, allow_user_opt_out: nextAllowOptOut } : c
          )
        );
        setConfirmPolicyTarget(null);
        toast.success(
          `Kebijakan "${cat.label}" diubah menjadi: ${
            nextAllowOptOut
              ? 'Opsional (Boleh Dinonaktifkan Pengguna)'
              : 'Wajib (Dikunci Admin)'
          }.`
        );
      } else {
        toast.error(data.error || 'Gagal mengubah kebijakan kategori.');
      }
    } catch {
      if (isMountedRef.current) {
        toast.error('Terjadi kesalahan jaringan saat memperbarui kebijakan.');
      }
    } finally {
      if (isMountedRef.current) {
        setUpdatingPolicyKey(null);
      }
    }
  }

  function toggleRoleSelection(role: AppRole) {
    setSelectedRoles((prev) =>
      prev.includes(role) ? prev.filter((r) => r !== role) : [...prev, role]
    );
  }

  function toggleClassroomSelection(cid: string) {
    setSelectedClassrooms((prev) =>
      prev.includes(cid) ? prev.filter((c) => c !== cid) : [...prev, cid]
    );
  }

  const filteredCampaigns = useMemo(() => {
    const q = campaignSearch.trim().toLowerCase();
    return campaigns.filter((c) => {
      if (campaignStatusFilter && c.status !== campaignStatusFilter) return false;
      if (!q) return true;
      const catLabel = (
        categoryLabelMap.get(c.category_key) || c.category_key
      ).toLowerCase();
      return (
        c.title.toLowerCase().includes(q) ||
        c.body.toLowerCase().includes(q) ||
        catLabel.includes(q) ||
        c.source_type.toLowerCase().includes(q)
      );
    });
  }, [campaigns, campaignSearch, campaignStatusFilter, categoryLabelMap]);

  const totalCampaignPages = Math.max(
    1,
    Math.ceil(filteredCampaigns.length / CAMPAIGN_PAGE_SIZE)
  );
  const safeCampaignPage = Math.min(campaignPage, totalCampaignPages);
  const paginatedCampaigns = useMemo(() => {
    const start = (safeCampaignPage - 1) * CAMPAIGN_PAGE_SIZE;
    return filteredCampaigns.slice(start, start + CAMPAIGN_PAGE_SIZE);
  }, [filteredCampaigns, safeCampaignPage]);

  const filteredPolicyCategories = useMemo(() => {
    const q = policySearch.trim().toLowerCase();
    if (!q) return policyCategories;
    return policyCategories.filter(
      (c) =>
        c.label.toLowerCase().includes(q) ||
        c.description.toLowerCase().includes(q) ||
        c.key.toLowerCase().includes(q)
    );
  }, [policyCategories, policySearch]);

  const summary = analytics?.summary;

  if (!loading && accessDenied) {
    return (
      <div className="max-w-4xl mx-auto mt-6">
        <PermissionDeniedState />
      </div>
    );
  }

  return (
    <div className="max-w-7xl mx-auto w-full min-w-0 space-y-5 sm:space-y-6 pb-4">
      {/* Top Hero Header */}
      <div className="rounded-3xl bg-gradient-to-br from-slate-900 via-emerald-950 to-teal-900 text-white p-5 sm:p-6 shadow-lg overflow-hidden">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="flex items-start gap-3.5 sm:gap-4 min-w-0">
            <div className="w-11 h-11 sm:w-12 sm:h-12 rounded-2xl bg-emerald-500/20 border border-emerald-400/30 flex items-center justify-center shrink-0">
              <Sparkles className="w-5 h-5 sm:w-6 sm:h-6 text-emerald-300" />
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="text-base sm:text-xl font-bold leading-snug break-words">
                  Dashboard Broadcast, Antrean &amp; Analitik Web Push
                </h1>
                <span className="px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-emerald-400/20 text-emerald-200 border border-emerald-400/30">
                  {isFullAdmin
                    ? 'Akses Penuh Admin (Semua Kategori)'
                    : `Akses Peran & Tugas (${allowedCategories.length} Kategori)`}
                </span>
              </div>
              <p className="text-xs sm:text-sm text-slate-300 mt-1 leading-relaxed">
                Pantau Delivery Rate &amp; Click Rate (CTR), kirim broadcast bertarget dengan sistem
                antrean batch anti-timeout, dan kelola kebijakan kategori wajib.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {(summary?.pendingQueueCount ?? 0) > 0 && (
              <button
                type="button"
                onClick={() => void drainQueueBatches()}
                disabled={processingQueue}
                aria-busy={processingQueue}
                className="min-h-[42px] inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-600 text-slate-950 text-xs font-bold shadow-sm transition disabled:opacity-60"
              >
                {processingQueue ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                ) : (
                  <Play className="w-3.5 h-3.5 shrink-0" />
                )}
                <span>Proses Antrean ({summary?.pendingQueueCount})</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => void loadAll(false)}
              disabled={loading}
              aria-busy={loading}
              className="min-h-[42px] inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-xl bg-white/10 hover:bg-white/20 border border-white/20 text-xs font-semibold text-white transition disabled:opacity-60"
            >
              <RefreshCw
                className={`w-3.5 h-3.5 shrink-0 ${loading ? 'animate-spin' : ''}`}
              />
              <span>Muat Ulang</span>
            </button>
          </div>
        </div>

        {queueProgressText && (
          <div className="mt-4 rounded-2xl bg-emerald-950/90 border border-emerald-400/30 px-4 py-2.5 text-xs text-emerald-200 flex items-center gap-2">
            <Loader2 className="w-4 h-4 animate-spin text-emerald-400 shrink-0" />
            <span className="break-words">{queueProgressText}</span>
          </div>
        )}
      </div>

      {/* Peringatan VAPID */}
      {analytics && !analytics.vapidConfigured && (
        <div className="rounded-2xl bg-amber-50 border border-amber-200 p-4 text-xs text-amber-900 flex items-start gap-3">
          <ShieldAlert className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
          <div className="min-w-0">
            <p className="font-bold">Layanan Web Push Belum Dikonfigurasi</p>
            <p className="mt-0.5 leading-relaxed break-words">
              {isFullAdmin ? (
                <>
                  Jalankan perintah <code>npm run push:vapid</code> di terminal untuk menghasilkan{' '}
                  <code>NEXT_PUBLIC_VAPID_PUBLIC_KEY</code> dan <code>VAPID_PRIVATE_KEY</code>, lalu
                  tambahkan ke environment variables server.
                </>
              ) : (
                'Pengiriman Web Push perangkat belum aktif. Hubungi Superadmin atau Operator Madrasah untuk menyelesaikan konfigurasi layanan push.'
              )}
            </p>
          </div>
        </div>
      )}

      {/* Error State Global */}
      {loadError && (
        <div className="bg-white rounded-3xl border border-rose-200 p-6 text-center space-y-3">
          <AlertTriangle className="w-9 h-9 text-rose-500 mx-auto" />
          <div>
            <p className="text-sm font-bold text-slate-900">Gagal Memuat Data Dashboard</p>
            <p className="text-xs text-slate-500 mt-0.5 break-words">{loadError}</p>
          </div>
          <button
            type="button"
            onClick={() => void loadAll(false)}
            className="min-h-[40px] inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold transition"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>Coba Lagi</span>
          </button>
        </div>
      )}

      {/* Navigation Tabs */}
      <div
        role="tablist"
        aria-label="Navigasi Pengelolaan Notifikasi"
        className="grid grid-cols-1 sm:grid-cols-3 gap-2 border-b border-slate-200 pb-3"
      >
        <button
          id="admin-notif-tab-analytics"
          type="button"
          role="tab"
          aria-selected={activeTab === 'analytics'}
          aria-controls="admin-notif-panel-analytics"
          onClick={() => setActiveTab('analytics')}
          className={`inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl text-xs font-bold transition min-h-[42px] ${
            activeTab === 'analytics'
              ? 'bg-emerald-600 text-white shadow-sm'
              : 'bg-white text-slate-700 hover:bg-slate-100 border border-slate-200/80'
          }`}
        >
          <BarChart3 className="w-3.5 h-3.5 shrink-0" />
          <span className="truncate">Analitik Delivery &amp; Click Rate</span>
        </button>

        <button
          id="admin-notif-tab-broadcast"
          type="button"
          role="tab"
          aria-selected={activeTab === 'broadcast'}
          aria-controls="admin-notif-panel-broadcast"
          onClick={() => setActiveTab('broadcast')}
          className={`inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl text-xs font-bold transition min-h-[42px] ${
            activeTab === 'broadcast'
              ? 'bg-emerald-600 text-white shadow-sm'
              : 'bg-white text-slate-700 hover:bg-slate-100 border border-slate-200/80'
          }`}
        >
          <Send className="w-3.5 h-3.5 shrink-0" />
          <span className="truncate">Kirim Broadcast &amp; Antrean</span>
          {(summary?.pendingQueueCount ?? 0) > 0 && (
            <span
              className={`px-1.5 py-0.5 rounded-full text-[10px] font-bold shrink-0 tabular-nums ${
                activeTab === 'broadcast'
                  ? 'bg-white text-emerald-800'
                  : 'bg-amber-500 text-slate-950'
              }`}
            >
              {summary?.pendingQueueCount}
            </span>
          )}
        </button>

        <button
          id="admin-notif-tab-policy"
          type="button"
          role="tab"
          aria-selected={activeTab === 'policy'}
          aria-controls="admin-notif-panel-policy"
          onClick={() => setActiveTab('policy')}
          className={`inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl text-xs font-bold transition min-h-[42px] ${
            activeTab === 'policy'
              ? 'bg-emerald-600 text-white shadow-sm'
              : 'bg-white text-slate-700 hover:bg-slate-100 border border-slate-200/80'
          }`}
        >
          <Lock className="w-3.5 h-3.5 shrink-0" />
          <span className="truncate">Kebijakan Kategori ({policyCategories.length})</span>
        </button>
      </div>

      {activeTab === 'analytics' && (
        <AdminPushAnalyticsTab
          analyticsDays={analyticsDays}
          setAnalyticsDays={setAnalyticsDays}
          analytics={analytics}
          loading={loading}
        />
      )}

      {activeTab === 'broadcast' && (
        <AdminPushBroadcastTab
          allowedCategories={allowedCategories}
          categoryKey={categoryKey}
          onCategoryChange={handleCategoryChange}
          selectedCategoryObj={selectedCategoryObj}
          targetMode={targetMode}
          setTargetMode={setTargetMode}
          selectedRoles={selectedRoles}
          setSelectedRoles={setSelectedRoles}
          toggleRoleSelection={toggleRoleSelection}
          classrooms={classrooms}
          selectedClassrooms={selectedClassrooms}
          setSelectedClassrooms={setSelectedClassrooms}
          toggleClassroomSelection={toggleClassroomSelection}
          title={title}
          setTitle={setTitle}
          body={body}
          setBody={setBody}
          url={url}
          setUrl={setUrl}
          sendingBroadcast={sendingBroadcast}
          processingQueue={processingQueue}
          onPreValidateBroadcast={handlePreValidateBroadcast}
          campaignSearch={campaignSearch}
          setCampaignSearch={setCampaignSearch}
          campaignStatusFilter={campaignStatusFilter}
          setCampaignStatusFilter={setCampaignStatusFilter}
          setCampaignPage={setCampaignPage}
          filteredCampaigns={filteredCampaigns}
          paginatedCampaigns={paginatedCampaigns}
          safeCampaignPage={safeCampaignPage}
          totalCampaignPages={totalCampaignPages}
          categoryLabelMap={categoryLabelMap}
          onDrainQueueBatches={(cid) => void drainQueueBatches(cid)}
        />
      )}

      {activeTab === 'policy' && (
        <AdminPushPolicyTab
          policySearch={policySearch}
          setPolicySearch={setPolicySearch}
          filteredPolicyCategories={filteredPolicyCategories}
          updatingPolicyKey={updatingPolicyKey}
          onTogglePolicyLock={(cat) => setConfirmPolicyTarget(cat)}
        />
      )}

      {/* Modal Konfirmasi Kirim Broadcast */}
      <Modal
        open={confirmBroadcastOpen}
        onClose={() => setConfirmBroadcastOpen(false)}
        disableClose={sendingBroadcast}
        title="Konfirmasi Pengiriman Broadcast"
        description="Pastikan rincian pesan dan target penerima sudah sesuai sebelum dikirim."
        maxWidthClass="max-w-lg"
      >
        <div className="space-y-4">
          <div className="rounded-2xl bg-slate-50 border border-slate-200/80 p-4 space-y-2.5 text-xs">
            <div className="flex items-start justify-between gap-2">
              <span className="text-slate-500 shrink-0">Kategori</span>
              <span className="font-bold text-slate-900 text-right break-words">
                {selectedCategoryObj?.label || categoryKey}
              </span>
            </div>
            <div className="flex items-start justify-between gap-2">
              <span className="text-slate-500 shrink-0">Target Penerima</span>
              <span className="font-semibold text-emerald-800 text-right break-words">
                {formatTargetModeSummary(
                  targetMode,
                  selectedRoles.length,
                  selectedClassrooms.length
                )}
              </span>
            </div>
            <div className="flex items-start justify-between gap-2">
              <span className="text-slate-500 shrink-0">Tautan Tujuan</span>
              <span className="font-mono text-[11px] text-slate-700 text-right break-all">
                {url.trim() || '/portal'}
              </span>
            </div>
            <div className="pt-2 border-t border-slate-200/80 space-y-1">
              <p className="font-bold text-slate-900 break-words">{title.trim()}</p>
              <p className="text-slate-600 leading-relaxed break-words">{body.trim()}</p>
            </div>
          </div>

          <div className="flex flex-col-reverse sm:flex-row sm:items-center sm:justify-end gap-2 pt-1">
            <button
              type="button"
              disabled={sendingBroadcast}
              onClick={() => setConfirmBroadcastOpen(false)}
              className="w-full sm:w-auto min-h-[42px] px-4 py-2.5 rounded-xl border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-50 transition"
            >
              Periksa Kembali
            </button>
            <button
              type="button"
              disabled={sendingBroadcast}
              aria-busy={sendingBroadcast}
              onClick={() => void handleConfirmSendBroadcast()}
              className="w-full sm:w-auto min-h-[42px] inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold shadow-sm transition disabled:opacity-60"
            >
              {sendingBroadcast ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Send className="w-3.5 h-3.5" />
              )}
              <span>{sendingBroadcast ? 'Mengirim...' : 'Ya, Kirim Broadcast Sekarang'}</span>
            </button>
          </div>
        </div>
      </Modal>

      {/* Modal Konfirmasi Ubah Kebijakan Kategori */}
      <Modal
        open={Boolean(confirmPolicyTarget)}
        onClose={() => setConfirmPolicyTarget(null)}
        disableClose={Boolean(updatingPolicyKey)}
        title={
          confirmPolicyTarget?.allow_user_opt_out
            ? 'Kunci Kategori sebagai Wajib?'
            : 'Buka Kunci Kategori Notifikasi?'
        }
        description={confirmPolicyTarget?.label}
        maxWidthClass="max-w-md"
      >
        {confirmPolicyTarget && (
          <div className="space-y-4">
            <p className="text-xs text-slate-600 leading-relaxed break-words">
              {confirmPolicyTarget.allow_user_opt_out ? (
                <>
                  Kategori <strong>{confirmPolicyTarget.label}</strong> akan dikunci sebagai{' '}
                  <strong>Wajib</strong> untuk seluruh pengguna. Pengguna tidak dapat mematikan
                  notifikasi kategori ini dan tetap menerimanya meskipun Jam Tenang aktif.
                </>
              ) : (
                <>
                  Kategori <strong>{confirmPolicyTarget.label}</strong> akan diubah menjadi{' '}
                  <strong>Opsional</strong>, sehingga pengguna dapat mengatur atau menonaktifkannya
                  melalui halaman Preferensi Notifikasi.
                </>
              )}
            </p>

            <div className="flex flex-col-reverse sm:flex-row sm:items-center sm:justify-end gap-2 pt-1">
              <button
                type="button"
                disabled={Boolean(updatingPolicyKey)}
                onClick={() => setConfirmPolicyTarget(null)}
                className="w-full sm:w-auto min-h-[42px] px-4 py-2.5 rounded-xl border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-50 transition"
              >
                Batal
              </button>
              <button
                type="button"
                disabled={Boolean(updatingPolicyKey)}
                aria-busy={Boolean(updatingPolicyKey)}
                onClick={() => void handleConfirmTogglePolicyLock()}
                className={`w-full sm:w-auto min-h-[42px] inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-xl text-xs font-bold text-white transition disabled:opacity-60 ${
                  confirmPolicyTarget.allow_user_opt_out
                    ? 'bg-amber-600 hover:bg-amber-700'
                    : 'bg-emerald-600 hover:bg-emerald-700'
                }`}
              >
                {updatingPolicyKey ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : confirmPolicyTarget.allow_user_opt_out ? (
                  <Lock className="w-3.5 h-3.5" />
                ) : (
                  <Unlock className="w-3.5 h-3.5" />
                )}
                <span>
                  {updatingPolicyKey
                    ? 'Menyimpan...'
                    : confirmPolicyTarget.allow_user_opt_out
                      ? 'Ya, Kunci Kategori'
                      : 'Ya, Buka Kunci'}
                </span>
              </button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
