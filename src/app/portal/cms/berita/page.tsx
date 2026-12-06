'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import {
  AlertCircle,
  Archive,
  Building2,
  Calendar,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  Eye,
  FileEdit,
  Globe,
  Image as ImageIcon,
  Loader2,
  Newspaper,
  Pencil,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  Trash2,
  User,
  UserPlus,
  Wrench,
  X,
} from 'lucide-react';
import type { PostItem, PostWorkflowStatus } from '@/types/database';
import {
  canCancelSubmissionWithinWindow,
  getRemainingCancelSeconds,
  PRESET_CMS_TAGS,
  STUDENT_ALLOWED_POST_CATEGORIES,
} from '@/lib/cms/journalism-shared';
import { usePortalSession } from '@/lib/hooks/use-portal-session';
import { useFocusTrap } from '@/lib/hooks/use-focus-trap';
import { PERMISSIONS } from '@/lib/auth/rbac';
import { RichTextEditor } from '@/components/cms/rich-text-editor';
import { normalizeSafeImageUrl } from '@/lib/storage/r2-url-helper';
import { validateMediaUrlLive } from '@/lib/cbt/media-url';
import {
  DriveUrlStatusBadge,
  type DriveUrlValidationState,
} from '@/components/shared/drive-url-status-badge';
import {
  prepareRichTextHtmlForRender,
  stripHtmlToPlainText,
} from '@/lib/security/rich-text';

interface ToastState {
  type: 'success' | 'error';
  message: string;
}

type PostStatus = PostWorkflowStatus;

interface JournalismAccessState {
  userId?: string | null;
  isHumasOrAdmin: boolean;
  isCmsViewer: boolean;
  isJournalismCoach: boolean;
  isJournalismStudent: boolean;
  canAccessCmsBerita: boolean;
  studentId: string | null;
  studentName: string | null;
}

interface JournalismMemberOption {
  id: string;
  full_name: string;
  nis: string | null;
}

interface JournalismTeamOption {
  id: string;
  name: string;
  extracurricular_id: string;
  leader_student_id: string | null;
  members: Array<{ student_id: string; role: 'LEADER' | 'MEMBER'; full_name: string }>;
}

interface ApprovedAlumniOption {
  id: string;
  full_name: string;
  graduation_year: number;
  institution_or_company: string | null;
}

interface PostFormState {
  title: string;
  category: PostItem['category'];
  status: PostStatus;
  excerpt: string;
  content: string;
  author_display_name: string;
  cover_image_url: string;
  team_mode: 'INDIVIDU' | 'TIM_TETAP' | 'TIM_KUSTOM';
  team_id: string;
  collaborator_student_ids: string[];
  featured_alumni_id: string;
  scheduled_publish_at: string;
  is_featured: boolean;
  tags: string[];
}

const INITIAL_FORM_STATE: PostFormState = {
  title: '',
  category: 'BERITA',
  status: 'DRAFT',
  excerpt: '',
  content: '',
  author_display_name: 'Tim Redaksi',
  cover_image_url: '',
  team_mode: 'INDIVIDU',
  team_id: '',
  collaborator_student_ids: [],
  featured_alumni_id: '',
  scheduled_publish_at: '',
  is_featured: false,
  tags: [],
};

const ITEMS_PER_PAGE = 8;

const INPUT_CLASS =
  'w-full min-h-[42px] rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-sm text-slate-900 placeholder:text-slate-400 transition focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-600 disabled:bg-slate-50 disabled:opacity-60';

const CMS_QUICK_LINKS = [
  { href: '/portal/cms/profil', label: 'Identitas & Profil', icon: Building2, active: false },
  { href: '/portal/cms/berita', label: 'Berita & Artikel', icon: Newspaper, active: true },
  { href: '/portal/cms/ppdb', label: 'PPDB Online', icon: UserPlus, active: false },
  { href: '/portal/cms/sarana-prasarana', label: 'Sarana Prasarana', icon: Wrench, active: false },
];

const CATEGORY_OPTIONS: Array<{ value: PostItem['category']; label: string }> = [
  { value: 'BERITA', label: 'Berita' },
  { value: 'ARTIKEL', label: 'Artikel' },
  { value: 'PENGUMUMAN', label: 'Pengumuman' },
  { value: 'KARYA_GURU', label: 'Karya Tulis Guru' },
  { value: 'KARYA_SISWA', label: 'Karya Tulis Siswa' },
];

const STATUS_META: Record<PostStatus, { label: string; badgeClass: string }> = {
  PUBLISHED: {
    label: 'Terbit',
    badgeClass: 'bg-sky-50 text-sky-700 border border-sky-200/70',
  },
  DRAFT: {
    label: 'Draft',
    badgeClass: 'bg-amber-50 text-amber-700 border border-amber-200/70',
  },
  PENDING_COACH_REVIEW: {
    label: 'Kurasi Pembina',
    badgeClass: 'bg-indigo-50 text-indigo-700 border border-indigo-200/70',
  },
  PENDING_HUMAS_REVIEW: {
    label: 'Menunggu Humas',
    badgeClass: 'bg-violet-50 text-violet-700 border border-violet-200/70',
  },
  REVISION_REQUESTED: {
    label: 'Perlu Revisi',
    badgeClass: 'bg-rose-50 text-rose-700 border border-rose-200/70',
  },
  SCHEDULED: {
    label: 'Terjadwal',
    badgeClass: 'bg-teal-50 text-teal-700 border border-teal-200/70',
  },
  PENDING_COACH_ARCHIVE: {
    label: 'Ajuan Arsip (Pembina)',
    badgeClass: 'bg-orange-50 text-orange-700 border border-orange-200/70',
  },
  PENDING_HUMAS_ARCHIVE: {
    label: 'Ajuan Arsip (Humas)',
    badgeClass: 'bg-orange-100 text-orange-800 border border-orange-300/70',
  },
  ARCHIVED: {
    label: 'Arsip',
    badgeClass: 'bg-slate-100 text-slate-600 border border-slate-200/80',
  },
};

function formatCategory(cat: string | null | undefined): string {
  if (!cat) return 'UMUM';
  return cat.replace(/_/g, ' ');
}

function getCategoryBadgeClass(cat: string | null | undefined): string {
  const norm = (cat || '').toUpperCase();
  if (norm.includes('PENGUMUMAN')) {
    return 'bg-amber-50 text-amber-800 border-amber-200/70';
  }
  if (norm.includes('ARTIKEL')) {
    return 'bg-sky-50 text-sky-800 border-sky-200/70';
  }
  if (norm.includes('KARYA')) {
    return 'bg-violet-50 text-violet-800 border-violet-200/70';
  }
  return 'bg-emerald-50 text-emerald-700 border-emerald-200/70';
}

function formatDateId(dateStr: string | null | undefined): string {
  if (!dateStr) return '';
  const d = new Date(dateStr);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleDateString('id-ID', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
}

function getSafeCoverUrl(rawUrl: string | null | undefined): string | null {
  return normalizeSafeImageUrl(rawUrl, 1200);
}

function toLocalDateTimeInputValue(iso: string | null | undefined): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(
    d.getHours()
  )}:${pad(d.getMinutes())}`;
}

export default function CmsBeritaPage() {
  const { hasPermission } = usePortalSession();
  const canManageFallback = hasPermission(PERMISSIONS.CMS_MANAGE);

  const [access, setAccess] = useState<JournalismAccessState | null>(null);
  const [journalismMembers, setJournalismMembers] = useState<JournalismMemberOption[]>([]);
  const [journalismTeams, setJournalismTeams] = useState<JournalismTeamOption[]>([]);
  const [approvedAlumni, setApprovedAlumni] = useState<ApprovedAlumniOption[]>([]);
  const [workflowModal, setWorkflowModal] = useState<{
    post: PostItem;
    action:
      | 'COACH_REQUEST_REVISION'
      | 'HUMAS_REQUEST_REVISION'
      | 'REQUEST_ARCHIVE'
      | 'COACH_REJECT_ARCHIVE'
      | 'HUMAS_REJECT_ARCHIVE';
    title: string;
    placeholder: string;
  } | null>(null);
  const [workflowNote, setWorkflowNote] = useState('');
  const [workflowBusyId, setWorkflowBusyId] = useState<string | null>(null);
  const [tagInput, setTagInput] = useState('');
  const [scheduleModalPost, setScheduleModalPost] = useState<PostItem | null>(null);
  const [scheduleDateTime, setScheduleDateTime] = useState('');
  const [nowMs, setNowMs] = useState(() => Date.now());

  const isHumasOrAdmin = access ? access.isHumasOrAdmin : canManageFallback;
  const isJournalismCoach = Boolean(access?.isJournalismCoach);
  const isJournalismStudent = Boolean(access?.isJournalismStudent);
  const studentOnly = isJournalismStudent && !isJournalismCoach && !isHumasOrAdmin;
  const canManage = isHumasOrAdmin || isJournalismCoach || isJournalismStudent;

  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [isUnauthorized, setIsUnauthorized] = useState(false);
  const [retryTick, setRetryTick] = useState(0);
  const [saving, setSaving] = useState(false);
  const [coverUrlState, setCoverUrlState] = useState<DriveUrlValidationState>({
    active: false,
    checking: false,
    valid: true,
    result: null,
  });
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [confirmDeletePost, setConfirmDeletePost] = useState<PostItem | null>(null);
  const [previewPost, setPreviewPost] = useState<PostItem | null>(null);
  const [editingPostId, setEditingPostId] = useState<string | null>(null);
  const [brokenCoverMap, setBrokenCoverMap] = useState<Record<string, boolean>>({});

  const [toast, setToast] = useState<ToastState | null>(null);
  const [posts, setPosts] = useState<PostItem[]>([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<string>('ALL');
  const [statusFilter, setStatusFilter] = useState<'ALL' | PostStatus>('ALL');
  const [currentPage, setCurrentPage] = useState(1);

  const [newPost, setNewPost] = useState<PostFormState>(INITIAL_FORM_STATE);

  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const formRef = useRef<HTMLFormElement | null>(null);
  const previewModalRef = useRef<HTMLDivElement | null>(null);
  const deleteModalRef = useRef<HTMLDivElement | null>(null);
  const scheduleModalRef = useRef<HTMLDivElement | null>(null);
  const workflowModalRef = useRef<HTMLDivElement | null>(null);

  useFocusTrap(previewModalRef, Boolean(previewPost));
  useFocusTrap(deleteModalRef, Boolean(confirmDeletePost));
  useFocusTrap(scheduleModalRef, Boolean(scheduleModalPost));
  useFocusTrap(workflowModalRef, Boolean(workflowModal));

  useEffect(() => {
    const controller = new AbortController();

    fetch('/api/cms/posts', { cache: 'no-store', signal: controller.signal })
      .then(async (res) => {
        const data = await res.json().catch(() => ({}));
        if (res.status === 401) {
          setIsUnauthorized(true);
          throw new Error(data?.error || 'Sesi Anda telah berakhir. Silakan login kembali.');
        }
        if (!res.ok) {
          setIsUnauthorized(false);
          throw new Error(data?.error || 'Gagal memuat daftar artikel.');
        }
        setIsUnauthorized(false);
        return data;
      })
      .then((data) => {
        setPosts(Array.isArray(data?.posts) ? data.posts : []);
        if (data?.access) setAccess(data.access);
        setJournalismMembers(Array.isArray(data?.journalismMembers) ? data.journalismMembers : []);
        setJournalismTeams(Array.isArray(data?.journalismTeams) ? data.journalismTeams : []);
        setApprovedAlumni(Array.isArray(data?.approvedAlumni) ? data.approvedAlumni : []);
        setLoadError(null);
      })
      .catch((err) => {
        if ((err as { name?: string })?.name === 'AbortError') return;
        setLoadError((err as Error)?.message || 'Tidak dapat terhubung ke server.');
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });

    return () => controller.abort();
  }, [retryTick]);

  const hasPendingCoachReview = useMemo(
    () => posts.some((p) => p.status === 'PENDING_COACH_REVIEW'),
    [posts]
  );

  useEffect(() => {
    if (!hasPendingCoachReview) return;
    const timer = setInterval(() => setNowMs(Date.now()), 15000);
    return () => clearInterval(timer);
  }, [hasPendingCoachReview]);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    };
  }, []);

  const anyModalOpen = Boolean(
    previewPost || confirmDeletePost || scheduleModalPost || workflowModal
  );

  useEffect(() => {
    if (!anyModalOpen) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (workflowModal) {
        if (!workflowBusyId) {
          setWorkflowModal(null);
          setWorkflowNote('');
        }
        return;
      }
      if (scheduleModalPost) {
        if (!workflowBusyId) {
          setScheduleModalPost(null);
          setScheduleDateTime('');
        }
        return;
      }
      if (confirmDeletePost) {
        if (!deletingId) setConfirmDeletePost(null);
        return;
      }
      if (previewPost) {
        setPreviewPost(null);
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [anyModalOpen, previewPost, confirmDeletePost, scheduleModalPost, workflowModal, deletingId, workflowBusyId]);

  function showToast(type: ToastState['type'], message: string) {
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    setToast({ type, message });
    toastTimerRef.current = setTimeout(() => setToast(null), 4500);
  }

  function resetForm() {
    setEditingPostId(null);
    setTagInput('');
    setNewPost(INITIAL_FORM_STATE);
  }

  function startEditPost(post: PostItem) {
    if (saving || deletingId) return;
    setPreviewPost(null);
    setEditingPostId(post.id);
    const memberIds = (post.collaborators || [])
      .filter((c) => c.role !== 'LEADER' && c.student_id)
      .map((c) => c.student_id as string);
    setNewPost({
      title: post.title || '',
      category: post.category,
      status: (post.status as PostStatus) || 'DRAFT',
      excerpt: post.excerpt || '',
      content: post.content || '',
      author_display_name: post.author_display_name || 'Tim Redaksi',
      cover_image_url: post.cover_image_url || '',
      team_mode: post.team_id ? 'TIM_TETAP' : memberIds.length > 0 ? 'TIM_KUSTOM' : 'INDIVIDU',
      team_id: post.team_id || '',
      collaborator_student_ids: memberIds,
      featured_alumni_id: post.featured_alumni_id || '',
      scheduled_publish_at: toLocalDateTimeInputValue(post.scheduled_publish_at),
      is_featured: Boolean(post.is_featured),
      tags: Array.isArray(post.tags) ? post.tags : [],
    });
    requestAnimationFrame(() => {
      formRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
  }

  async function runWorkflowAction(
    postId: string,
    action: string,
    extra: Record<string, unknown> = {},
    successMsg = 'Status artikel berhasil diperbarui.'
  ): Promise<boolean> {
    if (workflowBusyId) return false;
    setWorkflowBusyId(postId);
    try {
      const res = await fetch('/api/cms/posts', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: postId, action, ...extra }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data?.post) {
        setRetryTick((t) => t + 1);
        setWorkflowModal(null);
        setWorkflowNote('');
        showToast('success', successMsg);
        return true;
      } else {
        showToast('error', data?.error || 'Gagal memperbarui status artikel.');
        return false;
      }
    } catch {
      showToast('error', 'Terjadi kesalahan koneksi.');
      return false;
    } finally {
      setWorkflowBusyId(null);
    }
  }

  async function handleCreatePost(e: React.FormEvent) {
    e.preventDefault();
    if (!canManage || saving) return;

    const trimmedTitle = newPost.title.trim();
    const trimmedContent = newPost.content.trim();
    const trimmedExcerpt = newPost.excerpt.trim();
    const trimmedAuthor = newPost.author_display_name.trim() || 'Humas Lembaga';
    const trimmedCover = newPost.cover_image_url.trim();

    if (stripHtmlToPlainText(trimmedTitle).length < 4) {
      showToast('error', 'Judul artikel minimal 4 karakter teks.');
      return;
    }
    if (stripHtmlToPlainText(trimmedContent).length < 10) {
      showToast('error', 'Isi konten artikel minimal 10 karakter teks.');
      return;
    }
    if (trimmedCover) {
      const check = await validateMediaUrlLive(trimmedCover, 'CMS_IMAGE');
      if (!check.valid) {
        showToast('error', `Gambar Sampul: ${check.message}`);
        return;
      }
    }

    let scheduledPublishIso: string | null = null;
    if (isHumasOrAdmin && newPost.status === 'SCHEDULED') {
      const parsedSchedule = newPost.scheduled_publish_at
        ? new Date(newPost.scheduled_publish_at)
        : null;
      if (!parsedSchedule || Number.isNaN(parsedSchedule.getTime())) {
        showToast('error', 'Tanggal & jam jadwal terbit wajib diisi dengan format valid.');
        return;
      }
      scheduledPublishIso = parsedSchedule.toISOString();
    }

    const activeEditId = editingPostId;
    setSaving(true);
    try {
      const res = await fetch('/api/cms/posts', {
        method: activeEditId ? 'PATCH' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...(activeEditId
            ? {
                id: activeEditId,
                action: isHumasOrAdmin ? 'ADMIN_UPDATE' : 'SAVE_DRAFT',
              }
            : {}),
          title: trimmedTitle,
          category: newPost.category,
          excerpt: trimmedExcerpt,
          content: trimmedContent,
          author_display_name: trimmedAuthor,
          cover_image_url: trimmedCover || null,
          status: studentOnly
            ? activeEditId
              ? undefined
              : newPost.status === 'PENDING_COACH_REVIEW'
              ? 'PENDING_COACH_REVIEW'
              : 'DRAFT'
            : newPost.status,
          team_id: newPost.team_mode === 'TIM_TETAP' && newPost.team_id ? newPost.team_id : null,
          collaborator_student_ids:
            newPost.team_mode === 'TIM_KUSTOM' ? newPost.collaborator_student_ids : [],
          featured_alumni_id: newPost.featured_alumni_id || null,
          scheduled_publish_at: scheduledPublishIso,
          is_featured: isHumasOrAdmin ? newPost.is_featured : false,
          tags: newPost.tags,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data?.post) {
        setRetryTick((t) => t + 1);
        showToast(
          'success',
          activeEditId ? 'Perubahan artikel berhasil disimpan.' : 'Artikel berhasil disimpan.'
        );
        resetForm();
      } else {
        showToast('error', data?.error || 'Gagal menyimpan artikel.');
      }
    } catch {
      showToast('error', 'Terjadi kesalahan koneksi saat menerbitkan artikel.');
    } finally {
      setSaving(false);
    }
  }

  async function handleDeletePost(id: string) {
    if (deletingId) return;
    setDeletingId(id);
    try {
      const res = await fetch(`/api/cms/posts?id=${encodeURIComponent(id)}`, {
        method: 'DELETE',
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        setPosts((prev) => prev.filter((p) => p.id !== id));
        setConfirmDeletePost(null);
        setPreviewPost((prev) => (prev?.id === id ? null : prev));
        if (editingPostId === id) {
          resetForm();
        }
        showToast('success', 'Artikel berhasil dihapus.');
      } else {
        showToast('error', data?.error || 'Gagal menghapus artikel.');
      }
    } catch {
      showToast('error', 'Terjadi kesalahan koneksi saat menghapus artikel.');
    } finally {
      setDeletingId(null);
    }
  }

  const statusCounts = useMemo(() => {
    let published = 0;
    let draft = 0;
    let archived = 0;
    for (const p of posts) {
      if (p.status === 'PUBLISHED') published += 1;
      else if (p.status === 'DRAFT') draft += 1;
      else if (p.status === 'ARCHIVED') archived += 1;
    }
    return { total: posts.length, published, draft, archived };
  }, [posts]);

  const filteredPosts = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return posts.filter((p) => {
      if (categoryFilter !== 'ALL' && p.category !== categoryFilter) return false;
      if (statusFilter !== 'ALL' && p.status !== statusFilter) return false;
      if (!q) return true;
      return (
        stripHtmlToPlainText(p.title).toLowerCase().includes(q) ||
        stripHtmlToPlainText(p.excerpt).toLowerCase().includes(q) ||
        stripHtmlToPlainText(p.content).toLowerCase().includes(q) ||
        (p.author_display_name || '').toLowerCase().includes(q)
      );
    });
  }, [posts, searchQuery, categoryFilter, statusFilter]);

  const totalPages = Math.max(1, Math.ceil(filteredPosts.length / ITEMS_PER_PAGE));
  const safePage = Math.min(currentPage, totalPages);
  const paginatedPosts = useMemo(() => {
    const start = (safePage - 1) * ITEMS_PER_PAGE;
    return filteredPosts.slice(start, start + ITEMS_PER_PAGE);
  }, [filteredPosts, safePage]);

  const hasActiveFilter =
    searchQuery.trim().length > 0 || categoryFilter !== 'ALL' || statusFilter !== 'ALL';

  const formCoverPreviewUrl = getSafeCoverUrl(newPost.cover_image_url);
  const showFormCoverPreview =
    Boolean(formCoverPreviewUrl) && !brokenCoverMap[`form:${formCoverPreviewUrl}`];

  const previewCoverUrl = previewPost ? getSafeCoverUrl(previewPost.cover_image_url) : null;
  const showPreviewCover =
    Boolean(previewCoverUrl) && !brokenCoverMap[`preview:${previewPost?.id}`];

  const editingPostTitle = useMemo(() => {
    if (!editingPostId) return '';
    const found = posts.find((p) => p.id === editingPostId);
    return found ? stripHtmlToPlainText(found.title) : '';
  }, [editingPostId, posts]);

  const workflowMinNoteChars = workflowModal?.action === 'REQUEST_ARCHIVE' ? 5 : 3;

  if (loading) {
    return (
      <div className="max-w-6xl mx-auto space-y-5 animate-pulse" aria-busy="true">
        <div className="flex gap-2 overflow-hidden">
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="h-9 w-36 rounded-xl bg-white/80 border border-slate-200" />
          ))}
        </div>
        <div className="glass-card rounded-3xl p-8 sm:p-10 text-center text-sm text-slate-500 flex items-center justify-center gap-2">
          <Loader2 className="w-4 h-4 animate-spin text-emerald-600" />
          <span>Memuat daftar berita &amp; artikel...</span>
        </div>
      </div>
    );
  }

  if (loadError && posts.length === 0) {
    return (
      <div className="max-w-6xl mx-auto glass-card rounded-3xl p-8 sm:p-10 text-center space-y-3 border border-rose-200">
        <AlertCircle className="w-9 h-9 text-rose-500 mx-auto" />
        <h1 className="text-base sm:text-lg font-bold text-slate-900">
          {isUnauthorized ? 'Sesi Login Berakhir' : 'Gagal Memuat Berita & Artikel'}
        </h1>
        <p className="text-xs sm:text-sm text-slate-600 max-w-md mx-auto">{loadError}</p>
        <div className="flex flex-wrap items-center justify-center gap-2.5 pt-1">
          {isUnauthorized ? (
            <Link
              href="/login?redirect=/portal/cms/berita"
              className="inline-flex items-center gap-2 min-h-[42px] px-4 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold transition"
            >
              Masuk Kembali
            </Link>
          ) : (
            <button
              type="button"
              onClick={() => {
                setLoading(true);
                setLoadError(null);
                setRetryTick((t) => t + 1);
              }}
              className="inline-flex items-center gap-2 min-h-[42px] px-4 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold transition"
            >
              <RefreshCw className="w-3.5 h-3.5" /> Coba Lagi
            </button>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="max-w-6xl mx-auto space-y-5 sm:space-y-6 min-w-0 overflow-x-clip">
      {/* Quick CMS Sub-navigation (khusus staf CMS) */}
      {(isHumasOrAdmin || access?.isCmsViewer) && (
        <nav
          aria-label="Navigasi Modul CMS"
          className="flex items-center gap-2 overflow-x-auto pb-1 no-scrollbar"
        >
          {CMS_QUICK_LINKS.map((item) => {
            const Icon = item.icon;
            return (
              <Link
                key={item.href}
                href={item.href}
                className={`min-h-[40px] inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold whitespace-nowrap border transition shrink-0 ${
                  item.active
                    ? 'bg-emerald-700 text-white border-emerald-700 shadow-xs'
                    : 'bg-white/90 text-slate-600 border-slate-200 hover:border-emerald-300 hover:text-emerald-700'
                }`}
              >
                <Icon className="w-3.5 h-3.5 shrink-0" />
                <span>{item.label}</span>
              </Link>
            );
          })}
        </nav>
      )}

      {access && !access.canAccessCmsBerita && (
        <div className="p-4 rounded-2xl bg-amber-50 border border-amber-200 text-amber-900 text-xs flex items-start gap-2.5">
          <AlertCircle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
          <span>
            Ruang redaksi penulisan CMS Berita &amp; Artikel hanya aktif bagi Tim CMS, Pembina, dan
            Siswa anggota Ekstrakurikuler Jurnalistik pada Tahun Pelajaran &amp; Semester aktif.
          </span>
        </div>
      )}

      {/* Header Ringkasan Statistik CMS Berita */}
      <div className="glass-card rounded-3xl p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4 min-w-0">
        <div className="space-y-1 min-w-0">
          <div className="flex items-center gap-2">
            <div className="w-8 h-8 rounded-xl bg-emerald-50 border border-emerald-100 text-emerald-700 flex items-center justify-center shrink-0">
              <Newspaper className="w-4 h-4" />
            </div>
            <h1 className="text-base sm:text-lg font-extrabold text-slate-900 tracking-tight truncate">
              Manajemen Berita &amp; Artikel
            </h1>
          </div>
          <p className="text-xs text-slate-500 leading-relaxed">
            Kelola berita, pengumuman, artikel, dan karya tulis lembaga dengan Rich Text Editor.
          </p>
        </div>

        <div className="grid grid-cols-3 gap-2 sm:gap-2.5 shrink-0">
          <button
            type="button"
            onClick={() => {
              setStatusFilter(statusFilter === 'PUBLISHED' ? 'ALL' : 'PUBLISHED');
              setCurrentPage(1);
            }}
            className={`px-3 py-2 rounded-2xl border text-left transition min-w-[78px] ${
              statusFilter === 'PUBLISHED'
                ? 'bg-sky-600 text-white border-sky-600 shadow-xs'
                : 'bg-white/85 border-slate-200/80 hover:border-sky-300'
            }`}
          >
            <div className="flex items-center gap-1 text-[10px] font-semibold uppercase opacity-80">
              <Globe className="w-3 h-3 shrink-0" />
              <span>Terbit</span>
            </div>
            <p className="text-base font-extrabold tabular-nums mt-0.5">
              {statusCounts.published}
            </p>
          </button>

          <button
            type="button"
            onClick={() => {
              setStatusFilter(statusFilter === 'DRAFT' ? 'ALL' : 'DRAFT');
              setCurrentPage(1);
            }}
            className={`px-3 py-2 rounded-2xl border text-left transition min-w-[78px] ${
              statusFilter === 'DRAFT'
                ? 'bg-amber-500 text-white border-amber-500 shadow-xs'
                : 'bg-white/85 border-slate-200/80 hover:border-amber-300'
            }`}
          >
            <div className="flex items-center gap-1 text-[10px] font-semibold uppercase opacity-80">
              <FileEdit className="w-3 h-3 shrink-0" />
              <span>Draft</span>
            </div>
            <p className="text-base font-extrabold tabular-nums mt-0.5">{statusCounts.draft}</p>
          </button>

          <button
            type="button"
            onClick={() => {
              setStatusFilter(statusFilter === 'ARCHIVED' ? 'ALL' : 'ARCHIVED');
              setCurrentPage(1);
            }}
            className={`px-3 py-2 rounded-2xl border text-left transition min-w-[78px] ${
              statusFilter === 'ARCHIVED'
                ? 'bg-slate-700 text-white border-slate-700 shadow-xs'
                : 'bg-white/85 border-slate-200/80 hover:border-slate-400'
            }`}
          >
            <div className="flex items-center gap-1 text-[10px] font-semibold uppercase opacity-80">
              <Archive className="w-3 h-3 shrink-0" />
              <span>Arsip</span>
            </div>
            <p className="text-base font-extrabold tabular-nums mt-0.5">{statusCounts.archived}</p>
          </button>
        </div>
      </div>

      {/* Toast Notification */}
      {toast && (
        <div
          role={toast.type === 'error' ? 'alert' : 'status'}
          aria-live="polite"
          className={`fixed top-20 left-3 right-3 sm:left-auto sm:right-6 z-[60] sm:max-w-md p-3.5 sm:p-4 rounded-2xl border text-xs font-medium flex items-start justify-between gap-3 shadow-xl backdrop-blur-md transition-all ${
            toast.type === 'error'
              ? 'bg-rose-50/95 border-rose-200 text-rose-950'
              : 'bg-emerald-50/95 border-emerald-200 text-emerald-950'
          }`}
        >
          <div className="flex items-start gap-2 min-w-0">
            {toast.type === 'error' ? (
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
            ) : (
              <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
            )}
            <span className="break-words leading-relaxed">{toast.message}</span>
          </div>
          <button
            type="button"
            onClick={() => setToast(null)}
            aria-label="Tutup notifikasi"
            className="min-w-[36px] min-h-[36px] inline-flex items-center justify-center rounded-lg hover:bg-black/5 shrink-0 -mr-1.5 -mt-1"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Form Publikasi / Edit Artikel */}
        {canManage && (
          <form
            ref={formRef}
            onSubmit={handleCreatePost}
            className="lg:col-span-6 glass-card rounded-3xl p-4 sm:p-6 space-y-4 min-w-0 scroll-mt-20"
          >
            <div className="flex items-center justify-between gap-2 pb-2 border-b border-slate-100">
              <h2 className="text-sm sm:text-base font-bold text-slate-900 flex items-center gap-2 min-w-0">
                {editingPostId ? (
                  <Pencil className="w-4 h-4 text-emerald-700 shrink-0" />
                ) : (
                  <Plus className="w-4 h-4 text-emerald-700 shrink-0" />
                )}
                <span className="truncate">
                  {editingPostId ? 'Edit Artikel' : 'Publikasi Konten Baru'}
                </span>
              </h2>
              {editingPostId && (
                <button
                  type="button"
                  onClick={resetForm}
                  disabled={saving}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-semibold text-slate-600 bg-slate-100 hover:bg-slate-200/80 transition shrink-0"
                >
                  <X className="w-3 h-3" />
                  <span>Batal Edit</span>
                </button>
              )}
            </div>

            {editingPostId && editingPostTitle && (
              <div className="flex items-center gap-2 px-3 py-2 rounded-xl bg-amber-50/90 border border-amber-200/80 text-xs text-amber-900">
                <Pencil className="w-3.5 h-3.5 text-amber-700 shrink-0" />
                <span className="truncate">
                  Mode Edit: <strong>{editingPostTitle}</strong>
                </span>
              </div>
            )}

            <div className="min-w-0">
              <label
                htmlFor="cms-berita-title"
                className="block text-xs font-semibold text-slate-700 mb-1.5"
              >
                Judul <span className="text-rose-600">*</span>
              </label>
              <RichTextEditor
                id="cms-berita-title"
                variant="title"
                value={newPost.title}
                onChange={(html) => setNewPost((prev) => ({ ...prev, title: html }))}
                placeholder="Tuliskan judul artikel (minimal 4 karakter)..."
                ariaLabel="Judul artikel"
                minChars={4}
                disabled={saving}
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              <div className="min-w-0">
                <label
                  htmlFor="cms-berita-category"
                  className="block text-xs font-semibold text-slate-700 mb-1.5"
                >
                  Kategori <span className="text-rose-600">*</span>
                </label>
                <select
                  id="cms-berita-category"
                  value={newPost.category}
                  disabled={saving}
                  onChange={(e) =>
                    setNewPost((prev) => ({
                      ...prev,
                      category: e.target.value as PostItem['category'],
                    }))
                  }
                  className={INPUT_CLASS}
                >
                  {CATEGORY_OPTIONS.filter(
                    (opt) =>
                      !studentOnly ||
                      STUDENT_ALLOWED_POST_CATEGORIES.includes(
                        opt.value as (typeof STUDENT_ALLOWED_POST_CATEGORIES)[number]
                      )
                  ).map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>

              <div className="min-w-0">
                <label
                  htmlFor="cms-berita-author"
                  className="block text-xs font-semibold text-slate-700 mb-1.5"
                >
                  Nama Penulis / Redaksi
                </label>
                <input
                  id="cms-berita-author"
                  type="text"
                  value={newPost.author_display_name}
                  disabled={saving}
                  onChange={(e) =>
                    setNewPost((prev) => ({ ...prev, author_display_name: e.target.value }))
                  }
                  placeholder="Humas Lembaga"
                  className={INPUT_CLASS}
                />
              </div>
            </div>

            <div className="min-w-0">
              <label
                htmlFor="cms-berita-excerpt"
                className="block text-xs font-semibold text-slate-700 mb-1.5"
              >
                Ringkasan (Opsional)
              </label>
              <RichTextEditor
                id="cms-berita-excerpt"
                variant="summary"
                value={newPost.excerpt}
                onChange={(html) => setNewPost((prev) => ({ ...prev, excerpt: html }))}
                placeholder="Ringkasan singkat untuk tampilan kartu berita..."
                ariaLabel="Ringkasan artikel"
                disabled={saving}
              />
            </div>

            <div className="min-w-0 space-y-2">
              <label
                htmlFor="cms-berita-cover"
                className="block text-xs font-semibold text-slate-700"
              >
                URL Gambar Sampul (Opsional)
              </label>
              <input
                id="cms-berita-cover"
                type="text"
                inputMode="url"
                value={newPost.cover_image_url}
                disabled={saving}
                onChange={(e) =>
                  setNewPost((prev) => ({ ...prev, cover_image_url: e.target.value }))
                }
                placeholder="https://drive.google.com/file/d/... atau /api/public/media?..."
                className={INPUT_CLASS}
              />
              <DriveUrlStatusBadge
                url={newPost.cover_image_url}
                profile="CMS_IMAGE"
                onStatusChange={setCoverUrlState}
              />
              {showFormCoverPreview && formCoverPreviewUrl && (
                <div className="relative rounded-xl overflow-hidden border border-slate-200 bg-slate-100 aspect-[16/7]">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={formCoverPreviewUrl}
                    alt="Pratinjau gambar sampul"
                    loading="lazy"
                    onError={() =>
                      setBrokenCoverMap((prev) => ({
                        ...prev,
                        [`form:${formCoverPreviewUrl}`]: true,
                      }))
                    }
                    className="w-full h-full object-cover"
                  />
                  <span className="absolute bottom-2 left-2 inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-slate-900/70 text-white text-[10px] font-medium backdrop-blur-xs">
                    <ImageIcon className="w-3 h-3" /> Pratinjau Sampul
                  </span>
                </div>
              )}
            </div>

            <div className="min-w-0">
              <label
                htmlFor="cms-berita-content"
                className="block text-xs font-semibold text-slate-700 mb-1.5"
              >
                Isi Konten <span className="text-rose-600">*</span>
              </label>
              <RichTextEditor
                id="cms-berita-content"
                variant="content"
                value={newPost.content}
                onChange={(html) => setNewPost((prev) => ({ ...prev, content: html }))}
                placeholder="Tuliskan isi berita, pengumuman, atau artikel (minimal 10 karakter)..."
                ariaLabel="Isi konten artikel"
                minChars={10}
                disabled={saving}
              />
            </div>

            {/* Mode Tim Penulis & Tautan Sosok Alumni */}
            {(studentOnly || isJournalismCoach || journalismTeams.length > 0 || journalismMembers.length > 0) && (
              <div className="p-3.5 rounded-2xl bg-sky-50/70 border border-sky-200/80 space-y-3">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      Mode Penulisan
                    </label>
                    <select
                      value={newPost.team_mode}
                      disabled={saving}
                      onChange={(e) =>
                        setNewPost((prev) => ({
                          ...prev,
                          team_mode: e.target.value as PostFormState['team_mode'],
                        }))
                      }
                      className={INPUT_CLASS}
                    >
                      <option value="INDIVIDU">Individu (Penulis Tunggal)</option>
                      {journalismTeams.length > 0 && (
                        <option value="TIM_TETAP">Tim Tetap Redaksi</option>
                      )}
                      {journalismMembers.length > 0 && (
                        <option value="TIM_KUSTOM">Tim Kustom Per-Artikel</option>
                      )}
                    </select>
                  </div>

                  {newPost.team_mode === 'TIM_TETAP' && (
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1">
                        Pilih Tim Tetap
                      </label>
                      <select
                        value={newPost.team_id}
                        disabled={saving}
                        onChange={(e) =>
                          setNewPost((prev) => ({ ...prev, team_id: e.target.value }))
                        }
                        className={INPUT_CLASS}
                      >
                        <option value="">-- Pilih Tim Redaksi --</option>
                        {journalismTeams.map((tm) => (
                          <option key={tm.id} value={tm.id}>
                            {tm.name} ({tm.members.length} anggota)
                          </option>
                        ))}
                      </select>
                    </div>
                  )}
                </div>

                {newPost.team_mode === 'TIM_KUSTOM' && journalismMembers.length > 0 && (
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                      Anggota Tim (Anda otomatis menjadi Ketua Tim)
                    </label>
                    <div className="flex flex-wrap gap-2">
                      {journalismMembers
                        .filter((m) => m.id !== access?.studentId)
                        .map((m) => {
                          const checked = newPost.collaborator_student_ids.includes(m.id);
                          return (
                            <label
                              key={m.id}
                              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-white border border-slate-200 text-xs cursor-pointer"
                            >
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={(e) => {
                                  const next = e.target.checked
                                    ? [...newPost.collaborator_student_ids, m.id]
                                    : newPost.collaborator_student_ids.filter((id) => id !== m.id);
                                  setNewPost((prev) => ({
                                    ...prev,
                                    collaborator_student_ids: next,
                                  }));
                                }}
                              />
                              <span>{m.full_name}</span>
                            </label>
                          );
                        })}
                    </div>
                  </div>
                )}
              </div>
            )}

            {approvedAlumni.length > 0 && (
              <div className="min-w-0">
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                  Tautkan Sosok Alumni Inspiratif (Opsional)
                </label>
                <select
                  value={newPost.featured_alumni_id}
                  disabled={saving}
                  onChange={(e) =>
                    setNewPost((prev) => ({ ...prev, featured_alumni_id: e.target.value }))
                  }
                  className={INPUT_CLASS}
                >
                  <option value="">-- Tidak ada tautan alumni --</option>
                  {approvedAlumni.map((al) => (
                    <option key={al.id} value={al.id}>
                      {al.full_name} (Lulus {al.graduation_year}
                      {al.institution_or_company ? ` · ${al.institution_or_company}` : ''})
                    </option>
                  ))}
                </select>
              </div>
            )}

            {/* Tag / Rubrik */}
            <div className="min-w-0 space-y-2">
              <label className="block text-xs font-semibold text-slate-700">
                Tag / Rubrik (Maks. 5)
              </label>
              <div className="flex flex-wrap gap-1.5">
                {PRESET_CMS_TAGS.map((tag) => {
                  const active = newPost.tags.some(
                    (t) => t.toLowerCase() === tag.toLowerCase()
                  );
                  return (
                    <button
                      key={tag}
                      type="button"
                      disabled={saving}
                      onClick={() => {
                        setNewPost((prev) => {
                          if (active) {
                            return {
                              ...prev,
                              tags: prev.tags.filter(
                                (t) => t.toLowerCase() !== tag.toLowerCase()
                              ),
                            };
                          }
                          if (prev.tags.length >= 5) return prev;
                          return { ...prev, tags: [...prev.tags, tag] };
                        });
                      }}
                      className={`px-2.5 py-1 rounded-full text-[11px] font-semibold border transition ${
                        active
                          ? 'bg-emerald-600 text-white border-emerald-600'
                          : 'bg-white text-slate-600 border-slate-200 hover:border-emerald-300'
                      }`}
                    >
                      #{tag}
                    </button>
                  );
                })}
              </div>
              <div className="flex gap-2">
                <input
                  type="text"
                  value={tagInput}
                  disabled={saving || newPost.tags.length >= 5}
                  onChange={(e) => setTagInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      const clean = tagInput.replace(/^#+/, '').trim().slice(0, 32);
                      if (
                        clean &&
                        newPost.tags.length < 5 &&
                        !newPost.tags.some((t) => t.toLowerCase() === clean.toLowerCase())
                      ) {
                        setNewPost((prev) => ({ ...prev, tags: [...prev.tags, clean] }));
                        setTagInput('');
                      }
                    }
                  }}
                  placeholder="Tambah tag bebas lalu tekan Enter..."
                  className={INPUT_CLASS}
                />
                <button
                  type="button"
                  disabled={saving || newPost.tags.length >= 5 || !tagInput.trim()}
                  onClick={() => {
                    const clean = tagInput.replace(/^#+/, '').trim().slice(0, 32);
                    if (
                      clean &&
                      newPost.tags.length < 5 &&
                      !newPost.tags.some((t) => t.toLowerCase() === clean.toLowerCase())
                    ) {
                      setNewPost((prev) => ({ ...prev, tags: [...prev.tags, clean] }));
                      setTagInput('');
                    }
                  }}
                  className="min-h-[42px] px-3.5 rounded-xl border border-slate-300 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-40 shrink-0"
                >
                  Tambah
                </button>
              </div>
              {newPost.tags.length > 0 && (
                <div className="flex flex-wrap gap-1.5 pt-0.5">
                  {newPost.tags.map((t) => (
                    <span
                      key={t}
                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-slate-100 text-slate-700 text-[11px] font-semibold"
                    >
                      #{t}
                      <button
                        type="button"
                        onClick={() =>
                          setNewPost((prev) => ({
                            ...prev,
                            tags: prev.tags.filter((x) => x !== t),
                          }))
                        }
                        className="text-slate-400 hover:text-rose-600"
                      >
                        <X className="w-3 h-3" />
                      </button>
                    </span>
                  ))}
                </div>
              )}
            </div>

            {isHumasOrAdmin && (
              <label className="flex items-center gap-2.5 text-xs text-slate-700 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={newPost.is_featured}
                  disabled={saving}
                  onChange={(e) =>
                    setNewPost((prev) => ({ ...prev, is_featured: e.target.checked }))
                  }
                  className="w-4 h-4 rounded border-slate-300 text-emerald-600 focus:ring-emerald-500"
                />
                <span>
                  <strong>Jadikan Berita Utama (Headline)</strong> — tampil di sorotan atas halaman publik (maks. 3 terbaru).
                </span>
              </label>
            )}

            <div className="min-w-0">
              <label
                htmlFor="cms-berita-status"
                className="block text-xs font-semibold text-slate-700 mb-1.5"
              >
                Status Publikasi
              </label>
              <select
                id="cms-berita-status"
                value={newPost.status}
                disabled={saving || Boolean(editingPostId && studentOnly)}
                onChange={(e) =>
                  setNewPost((prev) => ({
                    ...prev,
                    status: e.target.value as PostStatus,
                  }))
                }
                className={INPUT_CLASS}
              >
                {isHumasOrAdmin ? (
                  <>
                    <option value="PUBLISHED">Terbit Sekarang (Publik)</option>
                    <option value="SCHEDULED">Jadwalkan Terbit Otomatis</option>
                    <option value="DRAFT">Draft (Disimpan Saja)</option>
                    <option value="ARCHIVED">Arsip (Disembunyikan)</option>
                  </>
                ) : isJournalismCoach ? (
                  <>
                    <option value="DRAFT">Draft (Disimpan Saja)</option>
                    <option value="PENDING_HUMAS_REVIEW">Ajukan ke Waka Humas / Admin</option>
                  </>
                ) : (
                  <>
                    <option value="DRAFT">Draft (Disimpan Saja)</option>
                    <option value="PENDING_COACH_REVIEW">Ajukan Kurasi ke Pembina</option>
                  </>
                )}
              </select>
            </div>

            {isHumasOrAdmin && newPost.status === 'SCHEDULED' && (
              <div className="min-w-0">
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                  Jadwal Tanggal &amp; Jam Terbit <span className="text-rose-600">*</span>
                </label>
                <input
                  type="datetime-local"
                  required
                  value={newPost.scheduled_publish_at}
                  disabled={saving}
                  onChange={(e) =>
                    setNewPost((prev) => ({ ...prev, scheduled_publish_at: e.target.value }))
                  }
                  className={INPUT_CLASS}
                />
              </div>
            )}

            <div className="flex flex-col sm:flex-row gap-2 pt-1">
              <button
                type="submit"
                disabled={
                  saving ||
                  (Boolean(newPost.cover_image_url.trim()) &&
                    (coverUrlState.checking || !coverUrlState.valid))
                }
                aria-busy={saving}
                className="flex-1 min-h-[44px] inline-flex items-center justify-center gap-2 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 disabled:cursor-not-allowed text-white font-semibold py-2.5 px-4 rounded-2xl text-sm transition shadow-xs"
              >
                {saving && <Loader2 className="w-4 h-4 animate-spin" />}
                <span>
                  {saving
                    ? 'Menyimpan...'
                    : editingPostId
                    ? 'Simpan Perubahan'
                    : newPost.status === 'DRAFT'
                    ? 'Simpan sebagai Draft'
                    : 'Terbitkan Konten'}
                </span>
              </button>
              {editingPostId && (
                <button
                  type="button"
                  disabled={saving}
                  onClick={resetForm}
                  className="min-h-[44px] px-4 py-2.5 rounded-2xl border border-slate-200 bg-white text-slate-700 text-xs font-semibold hover:bg-slate-50 transition"
                >
                  Batal
                </button>
              )}
            </div>
          </form>
        )}

        {/* Daftar Artikel */}
        <div className={`${canManage ? 'lg:col-span-6' : 'lg:col-span-12'} space-y-4 min-w-0`}>
          {/* Toolbar Pencarian & Filter */}
          <div className="glass-card rounded-2xl p-3.5 sm:p-4 space-y-3">
            <div className="relative min-w-0">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => {
                  setSearchQuery(e.target.value);
                  setCurrentPage(1);
                }}
                placeholder="Cari judul, ringkasan, isi, atau penulis..."
                aria-label="Cari artikel"
                className="w-full min-h-[42px] rounded-xl border border-slate-300/90 bg-white pl-9 pr-9 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-600"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => {
                    setSearchQuery('');
                    setCurrentPage(1);
                  }}
                  aria-label="Hapus pencarian"
                  className="absolute right-2 top-1/2 -translate-y-1/2 min-w-[32px] min-h-[32px] flex items-center justify-center rounded-lg text-slate-400 hover:text-slate-600 hover:bg-slate-100"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <select
                value={categoryFilter}
                onChange={(e) => {
                  setCategoryFilter(e.target.value);
                  setCurrentPage(1);
                }}
                aria-label="Filter kategori artikel"
                className="w-full min-h-[40px] rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700"
              >
                <option value="ALL">Semua Kategori ({posts.length})</option>
                {CATEGORY_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>

              <select
                value={statusFilter}
                onChange={(e) => {
                  setStatusFilter(e.target.value as 'ALL' | PostStatus);
                  setCurrentPage(1);
                }}
                aria-label="Filter status publikasi"
                className="w-full min-h-[40px] rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700"
              >
                <option value="ALL">Semua Status ({statusCounts.total})</option>
                <option value="PUBLISHED">Terbit ({statusCounts.published})</option>
                <option value="DRAFT">Draft ({statusCounts.draft})</option>
                <option value="PENDING_COACH_REVIEW">Kurasi Pembina</option>
                <option value="PENDING_HUMAS_REVIEW">Menunggu Humas</option>
                <option value="REVISION_REQUESTED">Perlu Revisi</option>
                <option value="SCHEDULED">Terjadwal</option>
                <option value="PENDING_COACH_ARCHIVE">Ajuan Arsip (Pembina)</option>
                <option value="PENDING_HUMAS_ARCHIVE">Ajuan Arsip (Humas)</option>
                <option value="ARCHIVED">Arsip ({statusCounts.archived})</option>
              </select>
            </div>

            <div className="flex items-center justify-between gap-2 text-[11px] text-slate-500 pt-0.5">
              <span className="tabular-nums">
                Menampilkan <strong>{paginatedPosts.length}</strong> dari{' '}
                <strong>{filteredPosts.length}</strong> artikel
              </span>
              {hasActiveFilter && (
                <button
                  type="button"
                  onClick={() => {
                    setSearchQuery('');
                    setCategoryFilter('ALL');
                    setStatusFilter('ALL');
                    setCurrentPage(1);
                  }}
                  className="inline-flex items-center gap-1 text-emerald-700 hover:text-emerald-800 font-semibold"
                >
                  <RotateCcw className="w-3 h-3" /> Reset Filter
                </button>
              )}
            </div>
          </div>

          {posts.length === 0 ? (
            <div className="glass-card rounded-3xl p-8 text-center space-y-2.5">
              <div className="w-11 h-11 rounded-2xl bg-emerald-50 border border-emerald-100 text-emerald-600 flex items-center justify-center mx-auto">
                <Newspaper className="w-5 h-5" />
              </div>
              <p className="text-sm font-bold text-slate-800">Belum Ada Artikel</p>
              <p className="text-xs text-slate-500 max-w-sm mx-auto leading-relaxed">
                Mulai tulis berita, pengumuman, atau artikel pendidikan melalui formulir di samping.
              </p>
            </div>
          ) : filteredPosts.length === 0 ? (
            <div className="glass-card rounded-3xl p-8 text-center space-y-3">
              <p className="text-sm font-semibold text-slate-700">
                Tidak ada artikel yang cocok dengan pencarian atau filter tersebut.
              </p>
              {hasActiveFilter && (
                <button
                  type="button"
                  onClick={() => {
                    setSearchQuery('');
                    setCategoryFilter('ALL');
                    setStatusFilter('ALL');
                    setCurrentPage(1);
                  }}
                  className="inline-flex items-center gap-1.5 min-h-[40px] px-4 py-2 rounded-xl bg-emerald-50 border border-emerald-200 text-xs font-semibold text-emerald-800 hover:bg-emerald-100 transition"
                >
                  <RotateCcw className="w-3.5 h-3.5" /> Reset Filter
                </button>
              )}
            </div>
          ) : (
            <>
              <div className="space-y-3">
                {paginatedPosts.map((p) => {
                  const dateLabel = formatDateId(p.published_at || p.created_at);
                  const plainTitle = stripHtmlToPlainText(p.title);
                  const snippetText = stripHtmlToPlainText(p.excerpt || p.content);
                  const statusInfo =
                    STATUS_META[(p.status as PostStatus) || 'PUBLISHED'] || STATUS_META.PUBLISHED;
                  const isBeingEdited = editingPostId === p.id;
                  const cardCoverUrl = getSafeCoverUrl(p.cover_image_url);
                  const showCardThumb =
                    Boolean(cardCoverUrl) && !brokenCoverMap[`card:${p.id}`];

                  return (
                    <article
                      key={p.id}
                      className={`modular-card rounded-2xl p-4 sm:p-5 flex flex-col sm:flex-row sm:items-start justify-between gap-3 sm:gap-4 min-w-0 ${
                        isBeingEdited ? 'ring-2 ring-emerald-500/60 border-emerald-400' : ''
                      }`}
                    >
                      <div className="flex items-start gap-3 min-w-0 flex-1">
                        {showCardThumb && cardCoverUrl && (
                          <div className="hidden sm:block w-16 h-16 rounded-xl overflow-hidden bg-slate-100 border border-slate-200/80 shrink-0 mt-0.5">
                            {/* eslint-disable-next-line @next/next/no-img-element */}
                            <img
                              src={cardCoverUrl}
                              alt={plainTitle || 'Sampul'}
                              loading="lazy"
                              onError={() =>
                                setBrokenCoverMap((prev) => ({ ...prev, [`card:${p.id}`]: true }))
                              }
                              className="w-full h-full object-cover"
                            />
                          </div>
                        )}

                        <div className="min-w-0 flex-1 space-y-1.5">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span
                              className={`text-[10px] font-bold uppercase px-2.5 py-0.5 rounded-full border ${getCategoryBadgeClass(
                                p.category
                              )}`}
                            >
                              {formatCategory(p.category)}
                            </span>
                            <span
                              className={`text-[10px] font-bold uppercase px-2 py-0.5 rounded-full ${statusInfo.badgeClass}`}
                            >
                              {statusInfo.label}
                            </span>
                            {isBeingEdited && (
                              <span className="text-[10px] font-bold uppercase px-2 py-0.5 rounded-full bg-emerald-600 text-white">
                                Sedang Diedit
                              </span>
                            )}
                            {dateLabel && (
                              <span className="inline-flex items-center gap-1 text-[11px] text-slate-400">
                                <Calendar className="w-3 h-3 shrink-0" /> {dateLabel}
                              </span>
                            )}
                          </div>

                          <h3
                            className="font-bold text-slate-900 text-sm leading-snug [overflow-wrap:anywhere] rich-text-inline"
                            dangerouslySetInnerHTML={{
                              __html: prepareRichTextHtmlForRender(p.title, 'inline-single'),
                            }}
                          />

                          {snippetText && (
                            <p className="text-xs text-slate-500 line-clamp-2 [overflow-wrap:anywhere] leading-relaxed">
                              {snippetText}
                            </p>
                          )}

                          <p className="text-[11px] text-slate-400 flex flex-wrap items-center gap-1.5 pt-0.5">
                            <User className="w-3 h-3 shrink-0" />
                            <span className="truncate">
                              {p.collaborators && p.collaborators.length > 0
                                ? p.collaborators
                                    .map((c) =>
                                      c.role === 'LEADER'
                                        ? `${c.display_name || 'Ketua'} (Ketua Tim)`
                                        : c.display_name || 'Anggota'
                                    )
                                    .join(', ')
                                : p.author_display_name || 'Admin CMS'}
                            </span>
                            {(p.coach_reviewer_name || p.humas_reviewer_name) && (
                              <span className="text-[10px] text-emerald-700 bg-emerald-50 px-1.5 py-0.5 rounded">
                                Kurator:{' '}
                                {[p.coach_reviewer_name, p.humas_reviewer_name]
                                  .filter(Boolean)
                                  .join(' & ')}
                              </span>
                            )}
                          </p>
                          {p.review_notes && (
                            <p className="text-[11px] text-rose-700 bg-rose-50/80 border border-rose-200/70 rounded-lg px-2.5 py-1.5 mt-1">
                              <strong>Catatan Redaksi:</strong> {p.review_notes}
                            </p>
                          )}
                          {p.archive_reason &&
                            (p.status === 'PENDING_COACH_ARCHIVE' ||
                              p.status === 'PENDING_HUMAS_ARCHIVE') && (
                              <p className="text-[11px] text-orange-800 bg-orange-50/80 border border-orange-200/70 rounded-lg px-2.5 py-1.5 mt-1">
                                <strong>Alasan Pengajuan Arsip:</strong> {p.archive_reason}
                              </p>
                            )}
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center justify-end gap-1.5 pt-2 sm:pt-0 border-t sm:border-t-0 border-slate-100 shrink-0">
                        {(() => {
                          const collabs = p.collaborators || [];
                          const isLeader =
                            collabs.some(
                              (c) =>
                                c.role === 'LEADER' &&
                                ((access?.userId && c.user_id === access.userId) ||
                                  (access?.studentId && c.student_id === access.studentId))
                            ) ||
                            (collabs.length === 0 &&
                              Boolean(access?.userId && p.author_user_id === access.userId));
                          const isEditable =
                            isHumasOrAdmin ||
                            isJournalismCoach ||
                            ((p.status === 'DRAFT' || p.status === 'REVISION_REQUESTED') &&
                              studentOnly);
                          const canCancel =
                            p.status === 'PENDING_COACH_REVIEW' &&
                            canCancelSubmissionWithinWindow(p.submitted_at, nowMs);
                          const remSecs = getRemainingCancelSeconds(p.submitted_at, nowMs);
                          const busy = workflowBusyId === p.id;

                          return (
                            <>
                              {/* Ajukan Kurasi (Ketua Tim / Penulis Tunggal) */}
                              {(p.status === 'DRAFT' || p.status === 'REVISION_REQUESTED') &&
                                (isLeader || isJournalismCoach || isHumasOrAdmin) && (
                                  <button
                                    type="button"
                                    disabled={busy}
                                    onClick={() =>
                                      runWorkflowAction(
                                        p.id,
                                        'SUBMIT_FOR_REVIEW',
                                        {},
                                        'Artikel berhasil diajukan ke Pembina Jurnalistik.'
                                      )
                                    }
                                    className="px-2.5 py-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-[11px] font-semibold disabled:opacity-50"
                                  >
                                    Ajukan Kurasi
                                  </button>
                                )}

                              {/* Batalkan Ajuan (< 15 menit) */}
                              {p.status === 'PENDING_COACH_REVIEW' &&
                                (isLeader || isHumasOrAdmin) && (
                                  <button
                                    type="button"
                                    disabled={busy || !canCancel}
                                    onClick={() =>
                                      runWorkflowAction(
                                        p.id,
                                        'CANCEL_SUBMISSION',
                                        {},
                                        'Ajuan kurasi dibatalkan dan dikembalikan ke Draft.'
                                      )
                                    }
                                    title={
                                      canCancel
                                        ? 'Batalkan ajuan kurasi (tersedia < 15 menit)'
                                        : 'Batas waktu 15 menit telah berakhir'
                                    }
                                    className="px-2.5 py-1.5 rounded-xl border border-amber-300 bg-amber-50 text-amber-800 text-[11px] font-semibold disabled:opacity-40 disabled:cursor-not-allowed"
                                  >
                                    {canCancel
                                      ? `Batalkan (${Math.ceil(remSecs / 60)}m)`
                                      : 'Ajuan Terkunci (>15m)'}
                                  </button>
                                )}

                              {/* Aksi Pembina Jurnalistik */}
                              {p.status === 'PENDING_COACH_REVIEW' &&
                                (isJournalismCoach || isHumasOrAdmin) && (
                                  <>
                                    <button
                                      type="button"
                                      disabled={busy}
                                      onClick={() =>
                                        runWorkflowAction(
                                          p.id,
                                          'COACH_APPROVE',
                                          {},
                                          'Naskah disetujui Pembina dan diteruskan ke Waka Humas.'
                                        )
                                      }
                                      className="px-2.5 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-semibold disabled:opacity-50"
                                    >
                                      Setujui → Humas
                                    </button>
                                    <button
                                      type="button"
                                      disabled={busy}
                                      onClick={() => {
                                        setWorkflowNote('');
                                        setWorkflowModal({
                                          post: p,
                                          action: 'COACH_REQUEST_REVISION',
                                          title: 'Minta Revisi (Pembina)',
                                          placeholder: 'Tuliskan catatan perbaikan untuk tim penulis...',
                                        });
                                      }}
                                      className="px-2.5 py-1.5 rounded-xl border border-rose-200 bg-rose-50 text-rose-700 text-[11px] font-semibold"
                                    >
                                      Minta Revisi
                                    </button>
                                  </>
                                )}

                              {/* Aksi Waka Humas / Admin */}
                              {p.status === 'PENDING_HUMAS_REVIEW' && isHumasOrAdmin && (
                                <>
                                  <button
                                    type="button"
                                    disabled={busy}
                                    onClick={() =>
                                      runWorkflowAction(
                                        p.id,
                                        'HUMAS_PUBLISH',
                                        {},
                                        'Artikel resmi diterbitkan ke halaman publik!'
                                      )
                                    }
                                    className="px-2.5 py-1.5 rounded-xl bg-sky-600 hover:bg-sky-700 text-white text-[11px] font-semibold disabled:opacity-50"
                                  >
                                    Terbitkan
                                  </button>
                                  <button
                                    type="button"
                                    disabled={busy}
                                    onClick={() => {
                                      setScheduleDateTime('');
                                      setScheduleModalPost(p);
                                    }}
                                    className="px-2.5 py-1.5 rounded-xl bg-teal-600 hover:bg-teal-700 text-white text-[11px] font-semibold disabled:opacity-50"
                                  >
                                    Jadwalkan
                                  </button>
                                  <button
                                    type="button"
                                    disabled={busy}
                                    onClick={() => {
                                      setWorkflowNote('');
                                      setWorkflowModal({
                                        post: p,
                                        action: 'HUMAS_REQUEST_REVISION',
                                        title: 'Minta Revisi (Waka Humas/Admin)',
                                        placeholder:
                                          'Catatan revisi langsung dikirim ke tim penulis & dipantau Pembina...',
                                      });
                                    }}
                                    className="px-2.5 py-1.5 rounded-xl border border-rose-200 bg-rose-50 text-rose-700 text-[11px] font-semibold"
                                  >
                                    Minta Revisi
                                  </button>
                                </>
                              )}

                              {/* Ajukan Arsip Pasca-Terbit */}
                              {p.status === 'PUBLISHED' && studentOnly && isLeader && (
                                <button
                                  type="button"
                                  disabled={busy}
                                  onClick={() => {
                                    setWorkflowNote('');
                                    setWorkflowModal({
                                      post: p,
                                      action: 'REQUEST_ARCHIVE',
                                      title: 'Ajukan Pengarsipan Artikel',
                                      placeholder: 'Jelaskan alasan pengarsipan artikel ini...',
                                    });
                                  }}
                                  className="px-2.5 py-1.5 rounded-xl border border-slate-300 bg-white text-slate-700 text-[11px] font-semibold hover:bg-slate-50"
                                >
                                  Ajukan Arsip
                                </button>
                              )}

                              {/* Persetujuan Arsip Pembina */}
                              {p.status === 'PENDING_COACH_ARCHIVE' &&
                                (isJournalismCoach || isHumasOrAdmin) && (
                                  <>
                                    <button
                                      type="button"
                                      disabled={busy}
                                      onClick={() =>
                                        runWorkflowAction(
                                          p.id,
                                          'COACH_APPROVE_ARCHIVE',
                                          {},
                                          'Pengajuan arsip disetujui Pembina, menunggu persetujuan Admin/Humas.'
                                        )
                                      }
                                      className="px-2.5 py-1.5 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-[11px] font-semibold"
                                    >
                                      Setujui Arsip → Admin
                                    </button>
                                    <button
                                      type="button"
                                      disabled={busy}
                                      onClick={() => {
                                        setWorkflowNote('');
                                        setWorkflowModal({
                                          post: p,
                                          action: 'COACH_REJECT_ARCHIVE',
                                          title: 'Tolak Pengajuan Arsip',
                                          placeholder: 'Alasan penolakan arsip...',
                                        });
                                      }}
                                      className="px-2.5 py-1.5 rounded-xl border border-rose-200 bg-rose-50 text-rose-700 text-[11px] font-semibold"
                                    >
                                      Tolak
                                    </button>
                                  </>
                                )}

                              {/* Persetujuan Arsip Final Admin/Humas */}
                              {p.status === 'PENDING_HUMAS_ARCHIVE' && isHumasOrAdmin && (
                                <>
                                  <button
                                    type="button"
                                    disabled={busy}
                                    onClick={() =>
                                      runWorkflowAction(
                                        p.id,
                                        'HUMAS_APPROVE_ARCHIVE',
                                        {},
                                        'Artikel resmi diarsipkan.'
                                      )
                                    }
                                    className="px-2.5 py-1.5 rounded-xl bg-slate-700 hover:bg-slate-800 text-white text-[11px] font-semibold"
                                  >
                                    Arsipkan Final
                                  </button>
                                  <button
                                    type="button"
                                    disabled={busy}
                                    onClick={() => {
                                      setWorkflowNote('');
                                      setWorkflowModal({
                                        post: p,
                                        action: 'HUMAS_REJECT_ARCHIVE',
                                        title: 'Tolak Pengajuan Arsip',
                                        placeholder: 'Alasan penolakan pengarsipan...',
                                      });
                                    }}
                                    className="px-2.5 py-1.5 rounded-xl border border-rose-200 bg-rose-50 text-rose-700 text-[11px] font-semibold"
                                  >
                                    Tolak
                                  </button>
                                </>
                              )}

                              {isEditable && (
                                <button
                                  type="button"
                                  disabled={saving || Boolean(deletingId)}
                                  onClick={() => startEditPost(p)}
                                  aria-label={`Edit ${plainTitle}`}
                                  title="Edit artikel"
                                  className="min-w-[36px] min-h-[36px] inline-flex items-center justify-center rounded-xl text-slate-500 hover:bg-emerald-50 hover:text-emerald-700 disabled:opacity-40 transition"
                                >
                                  <Pencil className="w-4 h-4" />
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => setPreviewPost(p)}
                                className="min-w-[36px] min-h-[36px] inline-flex items-center justify-center rounded-xl text-slate-500 hover:text-emerald-700 hover:bg-emerald-50 transition"
                                title="Pratinjau Artikel"
                                aria-label={`Pratinjau artikel ${plainTitle}`}
                              >
                                <Eye className="w-4 h-4" />
                              </button>
                              {(isHumasOrAdmin ||
                                (studentOnly &&
                                  isLeader &&
                                  (p.status === 'DRAFT' || p.status === 'REVISION_REQUESTED'))) && (
                                <button
                                  type="button"
                                  onClick={() => setConfirmDeletePost(p)}
                                  disabled={saving || deletingId === p.id}
                                  className="min-w-[36px] min-h-[36px] inline-flex items-center justify-center rounded-xl text-rose-600 hover:bg-rose-50 disabled:opacity-40 transition"
                                  title="Hapus Artikel"
                                  aria-label={`Hapus artikel ${plainTitle}`}
                                >
                                  {deletingId === p.id ? (
                                    <Loader2 className="w-4 h-4 animate-spin" />
                                  ) : (
                                    <Trash2 className="w-4 h-4" />
                                  )}
                                </button>
                              )}
                            </>
                          );
                        })()}
                      </div>
                    </article>
                  );
                })}
              </div>

              {/* Pagination */}
              {totalPages > 1 && (
                <div className="glass-card rounded-2xl px-4 py-3 flex items-center justify-between gap-3">
                  <button
                    type="button"
                    disabled={safePage <= 1}
                    onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                    className="min-h-[38px] inline-flex items-center gap-1 px-3 py-1.5 rounded-xl border border-slate-200 bg-white text-xs font-semibold text-slate-700 hover:border-emerald-300 hover:text-emerald-700 disabled:opacity-40 transition"
                  >
                    <ChevronLeft className="w-3.5 h-3.5" />
                    <span>Sebelumnya</span>
                  </button>
                  <span className="text-xs font-semibold text-slate-600 tabular-nums">
                    Hal. {safePage} / {totalPages}
                  </span>
                  <button
                    type="button"
                    disabled={safePage >= totalPages}
                    onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
                    className="min-h-[38px] inline-flex items-center gap-1 px-3 py-1.5 rounded-xl border border-slate-200 bg-white text-xs font-semibold text-slate-700 hover:border-emerald-300 hover:text-emerald-700 disabled:opacity-40 transition"
                  >
                    <span>Berikutnya</span>
                    <ChevronRight className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}
            </>
          )}
        </div>
      </div>

      {/* Modal Pratinjau Artikel (Sticky Header & Footer) */}
      {previewPost && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="cms-preview-title"
          onClick={() => setPreviewPost(null)}
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/55 backdrop-blur-xs p-3 sm:p-5"
        >
          <div
            ref={previewModalRef}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-2xl max-h-[90dvh] flex flex-col rounded-3xl bg-white shadow-2xl border border-slate-200 overflow-hidden"
          >
            {/* Header Modal Sticky */}
            <div className="flex items-center justify-between gap-3 px-5 sm:px-7 py-3.5 border-b border-slate-100 bg-white/95 backdrop-blur shrink-0">
              <div className="flex flex-wrap items-center gap-2 min-w-0">
                <span
                  className={`text-[11px] font-bold uppercase px-3 py-1 rounded-full border ${getCategoryBadgeClass(
                    previewPost.category
                  )}`}
                >
                  {formatCategory(previewPost.category)}
                </span>
                <span
                  className={`text-[10px] font-bold uppercase px-2.5 py-0.5 rounded-full ${
                    (STATUS_META[(previewPost.status as PostStatus) || 'PUBLISHED'] ||
                      STATUS_META.PUBLISHED
                    ).badgeClass
                  }`}
                >
                  {
                    (STATUS_META[(previewPost.status as PostStatus) || 'PUBLISHED'] ||
                      STATUS_META.PUBLISHED
                    ).label
                  }
                </span>
              </div>
              <button
                type="button"
                onClick={() => setPreviewPost(null)}
                aria-label="Tutup pratinjau"
                className="min-w-[38px] min-h-[38px] inline-flex items-center justify-center rounded-xl text-slate-400 hover:bg-slate-100 hover:text-slate-700 transition shrink-0"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Body Modal Scrollable */}
            <div className="overflow-y-auto overscroll-contain flex-1">
              {showPreviewCover && previewCoverUrl && (
                <div className="aspect-video w-full bg-slate-100 overflow-hidden border-b border-slate-100">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={previewCoverUrl}
                    alt={stripHtmlToPlainText(previewPost.title) || 'Sampul Artikel'}
                    onError={() =>
                      setBrokenCoverMap((prev) => ({
                        ...prev,
                        [`preview:${previewPost.id}`]: true,
                      }))
                    }
                    className="w-full h-full object-cover"
                  />
                </div>
              )}

              <div className="p-5 sm:p-7 space-y-4">
                <h2
                  id="cms-preview-title"
                  className="text-lg sm:text-xl font-extrabold text-slate-900 leading-snug [overflow-wrap:anywhere] rich-text-inline"
                  dangerouslySetInnerHTML={{
                    __html: prepareRichTextHtmlForRender(previewPost.title, 'inline-single'),
                  }}
                />
                <p className="text-xs text-slate-500 pb-3 border-b border-slate-100">
                  Penulis: {previewPost.author_display_name || 'Admin CMS'}
                  {formatDateId(previewPost.published_at || previewPost.created_at)
                    ? ` • ${formatDateId(previewPost.published_at || previewPost.created_at)}`
                    : ''}
                </p>
                {stripHtmlToPlainText(previewPost.excerpt) && (
                  <div
                    className="text-sm font-medium text-slate-700 bg-emerald-50/50 border-l-4 border-emerald-500 px-4 py-3 rounded-r-xl leading-relaxed rich-text-inline"
                    dangerouslySetInnerHTML={{
                      __html: prepareRichTextHtmlForRender(previewPost.excerpt, 'inline'),
                    }}
                  />
                )}
                <div
                  className="text-sm text-slate-700 leading-relaxed rich-text-content"
                  dangerouslySetInnerHTML={{
                    __html: prepareRichTextHtmlForRender(previewPost.content, 'block'),
                  }}
                />
              </div>
            </div>

            {/* Footer Modal Sticky */}
            <div className="px-5 sm:px-7 py-3.5 border-t border-slate-100 bg-slate-50/80 flex flex-col-reverse sm:flex-row sm:items-center sm:justify-between gap-2.5 shrink-0">
              <div className="flex flex-wrap items-center gap-2">
                {previewPost.status === 'PUBLISHED' && previewPost.slug?.trim() && (
                  <Link
                    href={`/berita/${encodeURIComponent(previewPost.slug.trim())}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="min-h-[40px] inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-200 bg-white hover:border-emerald-300 hover:text-emerald-800 text-slate-700 text-xs font-semibold transition"
                  >
                    <span>Buka Publik</span>
                    <ExternalLink className="w-3.5 h-3.5 shrink-0" />
                  </Link>
                )}
                {(isHumasOrAdmin ||
                  isJournalismCoach ||
                  (studentOnly &&
                    (previewPost.status === 'DRAFT' ||
                      previewPost.status === 'REVISION_REQUESTED'))) && (
                  <button
                    type="button"
                    disabled={saving || Boolean(deletingId)}
                    onClick={() => startEditPost(previewPost)}
                    className="min-h-[40px] inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 hover:bg-emerald-100 text-xs font-semibold transition"
                  >
                    <Pencil className="w-3.5 h-3.5 shrink-0" />
                    <span>Edit Artikel</span>
                  </button>
                )}
              </div>
              <button
                type="button"
                onClick={() => setPreviewPost(null)}
                className="w-full sm:w-auto min-h-[40px] px-5 py-2 rounded-xl bg-slate-900 hover:bg-emerald-700 text-white text-xs font-semibold transition"
              >
                Tutup
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal Konfirmasi Hapus Artikel */}
      {confirmDeletePost && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="cms-delete-title"
          onClick={() => {
            if (!deletingId) setConfirmDeletePost(null);
          }}
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/55 backdrop-blur-xs p-4"
        >
          <div
            ref={deleteModalRef}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md max-h-[90dvh] overflow-y-auto rounded-3xl bg-white p-5 sm:p-6 shadow-2xl border border-slate-200 space-y-4"
          >
            <h2 id="cms-delete-title" className="text-base font-bold text-slate-900">
              Hapus Artikel Ini?
            </h2>
            <p className="text-xs sm:text-sm text-slate-600 leading-relaxed [overflow-wrap:anywhere]">
              Artikel{' '}
              <strong>&ldquo;{stripHtmlToPlainText(confirmDeletePost.title)}&rdquo;</strong> akan
              dihapus permanen dari portal publik.
            </p>
            <div className="flex flex-col-reverse sm:flex-row justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setConfirmDeletePost(null)}
                disabled={deletingId === confirmDeletePost.id}
                className="min-h-[42px] px-4 py-2 rounded-xl border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-50 transition"
              >
                Batal
              </button>
              <button
                type="button"
                onClick={() => handleDeletePost(confirmDeletePost.id)}
                disabled={deletingId === confirmDeletePost.id}
                aria-busy={deletingId === confirmDeletePost.id}
                className="min-h-[42px] inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 disabled:opacity-60 text-white text-xs font-semibold transition"
              >
                {deletingId === confirmDeletePost.id && (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                )}
                <span>Ya, Hapus</span>
              </button>
            </div>
          </div>
        </div>
      )}
      {scheduleModalPost && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="cms-schedule-title"
          onClick={() => {
            if (!workflowBusyId) {
              setScheduleModalPost(null);
              setScheduleDateTime('');
            }
          }}
          className="fixed inset-0 z-[75] bg-slate-950/60 backdrop-blur-xs p-3 sm:p-6 flex items-center justify-center"
        >
          <div
            ref={scheduleModalRef}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md max-h-[90dvh] overflow-y-auto rounded-3xl bg-white p-5 sm:p-6 shadow-2xl border border-slate-200 space-y-4"
          >
            <h2 id="cms-schedule-title" className="text-base font-bold text-slate-900">
              Jadwalkan Terbit Otomatis
            </h2>
            <p className="text-xs text-slate-600 [overflow-wrap:anywhere]">
              Artikel:{' '}
              <strong>&ldquo;{stripHtmlToPlainText(scheduleModalPost.title)}&rdquo;</strong>
            </p>
            <input
              type="datetime-local"
              aria-label="Tanggal dan jam terbit otomatis"
              value={scheduleDateTime}
              disabled={Boolean(workflowBusyId)}
              onChange={(e) => setScheduleDateTime(e.target.value)}
              className={INPUT_CLASS}
            />
            <div className="flex flex-col-reverse sm:flex-row justify-end gap-2">
              <button
                type="button"
                disabled={Boolean(workflowBusyId)}
                onClick={() => {
                  setScheduleModalPost(null);
                  setScheduleDateTime('');
                }}
                className="min-h-[42px] px-4 py-2 rounded-xl border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                Batal
              </button>
              <button
                type="button"
                disabled={Boolean(workflowBusyId) || !scheduleDateTime}
                aria-busy={Boolean(workflowBusyId)}
                onClick={async () => {
                  const parsed = new Date(scheduleDateTime);
                  if (Number.isNaN(parsed.getTime())) {
                    showToast('error', 'Format tanggal dan jam penjadwalan tidak valid.');
                    return;
                  }
                  const ok = await runWorkflowAction(
                    scheduleModalPost.id,
                    'HUMAS_SCHEDULE',
                    { scheduled_publish_at: parsed.toISOString() },
                    'Artikel berhasil dijadwalkan untuk terbit otomatis.'
                  );
                  if (ok) {
                    setScheduleModalPost(null);
                    setScheduleDateTime('');
                  }
                }}
                className="min-h-[42px] inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl bg-teal-600 hover:bg-teal-700 disabled:opacity-50 text-white text-xs font-semibold"
              >
                {workflowBusyId === scheduleModalPost.id && (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                )}
                <span>Simpan Jadwal</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {workflowModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="cms-workflow-title"
          onClick={() => {
            if (!workflowBusyId) {
              setWorkflowModal(null);
              setWorkflowNote('');
            }
          }}
          className="fixed inset-0 z-[75] bg-slate-950/60 backdrop-blur-xs p-3 sm:p-6 flex items-center justify-center"
        >
          <div
            ref={workflowModalRef}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md max-h-[90dvh] overflow-y-auto rounded-3xl bg-white p-5 sm:p-6 shadow-2xl border border-slate-200 space-y-4"
          >
            <h2 id="cms-workflow-title" className="text-base font-bold text-slate-900">
              {workflowModal.title}
            </h2>
            <p className="text-xs text-slate-600 [overflow-wrap:anywhere]">
              Artikel:{' '}
              <strong>&ldquo;{stripHtmlToPlainText(workflowModal.post.title)}&rdquo;</strong>
            </p>
            <div className="space-y-1">
              <textarea
                rows={3}
                maxLength={2000}
                value={workflowNote}
                disabled={Boolean(workflowBusyId)}
                onChange={(e) => setWorkflowNote(e.target.value)}
                placeholder={workflowModal.placeholder}
                className={INPUT_CLASS}
              />
              <p className="text-[11px] text-slate-400">
                Minimal {workflowMinNoteChars} karakter ({workflowNote.trim().length}/
                {workflowMinNoteChars})
              </p>
            </div>
            <div className="flex flex-col-reverse sm:flex-row justify-end gap-2">
              <button
                type="button"
                disabled={Boolean(workflowBusyId)}
                onClick={() => {
                  setWorkflowModal(null);
                  setWorkflowNote('');
                }}
                className="min-h-[42px] px-4 py-2 rounded-xl border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                Batal
              </button>
              <button
                type="button"
                disabled={Boolean(workflowBusyId) || workflowNote.trim().length < workflowMinNoteChars}
                aria-busy={Boolean(workflowBusyId)}
                onClick={() => {
                  const payload =
                    workflowModal.action === 'REQUEST_ARCHIVE'
                      ? { archive_reason: workflowNote.trim() }
                      : { review_notes: workflowNote.trim() };
                  void runWorkflowAction(
                    workflowModal.post.id,
                    workflowModal.action,
                    payload,
                    'Status artikel berhasil diperbarui.'
                  );
                }}
                className="min-h-[42px] inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-xs font-semibold"
              >
                {workflowBusyId === workflowModal.post.id && (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                )}
                <span>Kirim</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
