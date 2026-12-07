'use client';

import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { AlertCircle, CheckCircle2, Loader2, RefreshCw, X } from 'lucide-react';
import { PERMISSIONS } from '@/lib/auth/rbac';
import { usePortalSession } from '@/lib/hooks/use-portal-session';
import { PermissionDeniedState, SessionExpiredModal } from '@/components/ui/state-views';
import type {
  BookFormat,
  BookFormState,
  BookRow,
  DeleteTarget,
  GrantRow,
  LoanRow,
  MemberRow,
  PerpustakaanSection,
  ToastState,
  UserOption,
} from './perpustakaan/types';
import { KatalogSection } from './perpustakaan/katalog-section';
import { AnggotaSection } from './perpustakaan/anggota-section';
import { SirkulasiSection } from './perpustakaan/sirkulasi-section';
import { PerpustakaanModals } from './perpustakaan/perpustakaan-modals';

export type { PerpustakaanSection };

const DEFAULT_EDIT_BOOK_FORM: BookFormState = {
  title: '',
  author: '',
  isbn: '',
  category: '',
  book_format: 'KEDUANYA',
  total_copies: 1,
  ebook_file_url: '',
  cover_url: '',
  description: '',
  is_premium: false,
};

class HttpStatusError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export function PerpustakaanWorkspace({ section }: { section: PerpustakaanSection }) {
  const { hasPermission } = usePortalSession();
  const canManage = hasPermission(PERMISSIONS.PERPUSTAKAAN_MANAGE);
  const canViewAllMembers = hasPermission(PERMISSIONS.PERPUSTAKAAN_ANGGOTA_VIEW);

  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [sessionExpired, setSessionExpired] = useState(false);
  const [permissionDenied, setPermissionDenied] = useState(false);
  const [submittingAction, setSubmittingAction] = useState<string | null>(null);
  const [toast, setToast] = useState<ToastState | null>(null);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const refreshAbortRef = useRef<AbortController | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());

  const [books, setBooks] = useState<BookRow[]>([]);
  const [members, setMembers] = useState<MemberRow[]>([]);
  const [loans, setLoans] = useState<LoanRow[]>([]);
  const [grants, setGrants] = useState<GrantRow[]>([]);
  const [users, setUsers] = useState<UserOption[]>([]);

  const [selectedBookIds, setSelectedBookIds] = useState<string[]>([]);
  const [readingBook, setReadingBook] = useState<BookRow | null>(null);
  const [editingBook, setEditingBook] = useState<BookRow | null>(null);
  const [editBookForm, setEditBookForm] = useState<BookFormState>(DEFAULT_EDIT_BOOK_FORM);
  const [deleteTarget, setDeleteTarget] = useState<DeleteTarget | null>(null);

  const dismissToast = useCallback(() => {
    if (toastTimerRef.current) {
      clearTimeout(toastTimerRef.current);
      toastTimerRef.current = null;
    }
    setToast(null);
  }, []);

  const showToast = useCallback((message: string, type: 'success' | 'error' = 'success') => {
    if (toastTimerRef.current) {
      clearTimeout(toastTimerRef.current);
    }
    setToast({ type, message });
    toastTimerRef.current = setTimeout(() => {
      setToast(null);
    }, 4500);
  }, []);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current) {
        clearTimeout(toastTimerRef.current);
      }
      refreshAbortRef.current?.abort();
    };
  }, []);

  const fetchLibraryData = useCallback(async (signal?: AbortSignal) => {
    const res = await fetch('/api/layanan/perpustakaan', {
      cache: 'no-store',
      signal,
    });
    const data = await res.json().catch(() => null);
    if (res.status === 401) {
      throw new HttpStatusError(401, data?.error || 'Sesi Anda telah berakhir. Silakan masuk kembali.');
    }
    if (res.status === 403) {
      throw new HttpStatusError(403, data?.error || 'Anda tidak memiliki izin mengakses perpustakaan.');
    }
    if (!res.ok || !data) {
      throw new Error(data?.error || 'Gagal memuat data perpustakaan dari server.');
    }
    return {
      books: (data.books || []) as BookRow[],
      members: (data.members || []) as MemberRow[],
      loans: (data.loans || []) as LoanRow[],
      grants: (data.grants || []) as GrantRow[],
      users: (data.users || []) as UserOption[],
    };
  }, []);

  const applyLibraryData = useCallback(
    (data: Awaited<ReturnType<typeof fetchLibraryData>>) => {
      setBooks(data.books);
      setMembers(data.members);
      setLoans(data.loans);
      setGrants(data.grants);
      setUsers(data.users);
      setSelectedBookIds((prev) => {
        const validIds = new Set(data.books.map((b) => b.id));
        return prev.filter((id) => validIds.has(id));
      });
      setNowMs(Date.now());
      setLoadError(null);
      setPermissionDenied(false);
    },
    []
  );

  const loadData = useCallback(
    async (mode: 'initial' | 'refresh' = 'refresh') => {
      refreshAbortRef.current?.abort();
      const controller = new AbortController();
      refreshAbortRef.current = controller;

      if (mode === 'refresh') setRefreshing(true);
      try {
        const data = await fetchLibraryData(controller.signal);
        if (!controller.signal.aborted) {
          applyLibraryData(data);
        }
      } catch (err) {
        if (controller.signal.aborted) return;
        if (err instanceof HttpStatusError) {
          if (err.status === 401) {
            setSessionExpired(true);
            if (mode === 'initial') setLoadError(err.message);
            return;
          }
          if (err.status === 403) {
            setPermissionDenied(true);
            return;
          }
        }
        const message =
          err instanceof Error ? err.message : 'Terjadi kesalahan saat memuat perpustakaan.';
        if (mode === 'initial') {
          setLoadError(message);
        } else {
          showToast(message, 'error');
        }
      } finally {
        if (!controller.signal.aborted) {
          setLoading(false);
          setRefreshing(false);
        }
      }
    },
    [applyLibraryData, fetchLibraryData, showToast]
  );

  useEffect(() => {
    const controller = new AbortController();
    (async () => {
      try {
        const data = await fetchLibraryData(controller.signal);
        if (!controller.signal.aborted) {
          applyLibraryData(data);
        }
      } catch (err) {
        if (controller.signal.aborted) return;
        if (err instanceof HttpStatusError) {
          if (err.status === 401) {
            setSessionExpired(true);
            setLoadError(err.message);
            return;
          }
          if (err.status === 403) {
            setPermissionDenied(true);
            return;
          }
        }
        setLoadError(
          err instanceof Error ? err.message : 'Terjadi kesalahan saat memuat perpustakaan.'
        );
      } finally {
        if (!controller.signal.aborted) {
          setLoading(false);
        }
      }
    })();
    return () => {
      controller.abort();
    };
  }, [applyLibraryData, fetchLibraryData]);

  async function postLib(body: { action?: string; [key: string]: unknown }, msg: string) {
    const actionKey = body.action || 'POST';
    if (submittingAction) return false;
    setSubmittingAction(actionKey);
    try {
      const res = await fetch('/api/layanan/perpustakaan', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const data = await res.json().catch(() => null);
      if (res.status === 401) {
        setSessionExpired(true);
        return false;
      }
      if (!res.ok) {
        showToast(data?.error || 'Terjadi kesalahan saat memproses permintaan.', 'error');
        return false;
      }
      showToast(msg, 'success');
      await loadData('refresh');
      return true;
    } catch {
      showToast('Koneksi ke server terputus. Silakan coba lagi.', 'error');
      return false;
    } finally {
      setSubmittingAction(null);
    }
  }

  function openEditBookModal(book: BookRow) {
    if (!canManage) return;
    setEditingBook(book);
    setEditBookForm({
      title: book.title || '',
      author: book.author || '',
      isbn: book.isbn || '',
      category: book.category || '',
      book_format: (book.book_format === 'FISIK' || book.book_format === 'EBOOK'
        ? book.book_format
        : 'KEDUANYA') as BookFormat,
      total_copies: Math.max(1, Number(book.total_copies || 1)),
      ebook_file_url: book.ebook_file_url || '',
      cover_url: book.cover_url || '',
      description: book.description || '',
      is_premium: Boolean(book.is_premium),
    });
  }

  function closeEditBookModal() {
    setEditingBook(null);
    setEditBookForm(DEFAULT_EDIT_BOOK_FORM);
  }

  function handleSetDeleteTarget(target: DeleteTarget | null) {
    if (target && !canManage) return;
    setDeleteTarget(target);
  }

  async function handleUpdateBook(e: FormEvent) {
    e.preventDefault();
    if (!canManage || !editingBook || submittingAction) return;
    const title = editBookForm.title.trim();
    const author = editBookForm.author.trim();
    if (title.length < 2) {
      showToast('Judul buku minimal 2 karakter.', 'error');
      return;
    }
    if (author.length < 2) {
      showToast('Nama penulis minimal 2 karakter.', 'error');
      return;
    }
    const copies = Number.isFinite(editBookForm.total_copies)
      ? Math.max(1, Math.round(editBookForm.total_copies))
      : 1;

    const ok = await postLib(
      {
        action: 'UPDATE_BOOK',
        book_id: editingBook.id,
        title,
        author,
        isbn: editBookForm.isbn.trim() || null,
        category: editBookForm.category.trim() || null,
        book_format: editBookForm.book_format,
        total_copies: copies,
        ebook_file_url: editBookForm.ebook_file_url.trim() || null,
        cover_url: editBookForm.cover_url.trim() || null,
        description: editBookForm.description.trim() || null,
        is_premium: editBookForm.is_premium,
      },
      'Data koleksi buku berhasil diperbarui.'
    );
    if (ok) {
      closeEditBookModal();
    }
  }

  async function handleConfirmDeleteBook() {
    if (!canManage || !deleteTarget || submittingAction) return;
    if (deleteTarget.mode === 'single') {
      const ok = await postLib(
        { action: 'DELETE_BOOK', book_id: deleteTarget.book.id },
        `Buku "${deleteTarget.book.title}" berhasil dihapus dari katalog.`
      );
      if (ok) {
        setDeleteTarget(null);
      }
      return;
    }

    const ok = await postLib(
      { action: 'DELETE_BOOKS_BATCH', book_ids: deleteTarget.ids },
      `${deleteTarget.ids.length} buku berhasil dihapus dari katalog.`
    );
    if (ok) {
      setSelectedBookIds([]);
      setDeleteTarget(null);
    }
  }

  if (loading) {
    return (
      <div className="max-w-7xl mx-auto glass-card rounded-3xl p-10 text-center text-sm text-slate-500 flex items-center justify-center gap-2">
        <Loader2 className="w-4 h-4 animate-spin text-emerald-600" />
        <span>Memuat perpustakaan digital...</span>
      </div>
    );
  }

  if (permissionDenied) {
    return (
      <div className="max-w-3xl mx-auto">
        <PermissionDeniedState
          title="Akses Perpustakaan Dibatasi"
          description="Peran akun Anda tidak memiliki izin untuk mengakses halaman perpustakaan ini."
        />
      </div>
    );
  }

  if (loadError) {
    return (
      <>
        <div className="max-w-3xl mx-auto glass-card rounded-3xl p-8 text-center space-y-4">
          <div className="w-12 h-12 rounded-2xl bg-rose-50 text-rose-600 flex items-center justify-center mx-auto">
            <AlertCircle className="w-6 h-6" />
          </div>
          <div className="space-y-1">
            <h1 className="text-base font-bold text-slate-900">Gagal Memuat Perpustakaan</h1>
            <p className="text-xs text-slate-500">{loadError}</p>
          </div>
          <button
            type="button"
            onClick={() => void loadData('refresh')}
            disabled={refreshing}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-slate-900 hover:bg-emerald-700 text-white text-xs font-semibold transition disabled:opacity-60"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
            Muat Ulang
          </button>
        </div>
        <SessionExpiredModal
          open={sessionExpired}
          loginHref={`/login?next=/portal/layanan/perpustakaan/${section}`}
        />
      </>
    );
  }

  return (
    <div className="max-w-7xl mx-auto space-y-6">
      {toast && (
        <div
          role={toast.type === 'error' ? 'alert' : 'status'}
          aria-live="polite"
          className={`fixed top-20 right-4 sm:right-6 z-[60] max-w-sm sm:max-w-md w-[calc(100vw-2rem)] p-3.5 sm:p-4 rounded-2xl border text-xs font-medium flex items-start gap-2.5 shadow-xl backdrop-blur-md transition-all ${toast.type === 'error'
            ? 'bg-rose-50/95 border-rose-200 text-rose-950'
            : 'bg-emerald-50/95 border-emerald-200 text-emerald-950'
            }`}
        >
          {toast.type === 'error' ? (
            <AlertCircle className="w-4 h-4 shrink-0 text-rose-600 mt-0.5" />
          ) : (
            <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-600 mt-0.5" />
          )}
          <span className="min-w-0 flex-1 break-words">{toast.message}</span>
          <button
            type="button"
            onClick={dismissToast}
            aria-label="Tutup notifikasi"
            className="shrink-0 p-1 rounded-lg hover:bg-black/5 text-current opacity-70 hover:opacity-100 transition"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {section === 'katalog' && (
        <KatalogSection
          books={books}
          grants={grants}
          users={users}
          nowMs={nowMs}
          canManage={canManage}
          refreshing={refreshing}
          submittingAction={submittingAction}
          selectedBookIds={selectedBookIds}
          setSelectedBookIds={setSelectedBookIds}
          onRefresh={() => void loadData('refresh')}
          postLib={postLib}
          showToast={showToast}
          onOpenEditBook={openEditBookModal}
          onSetDeleteTarget={handleSetDeleteTarget}
          onOpenReader={setReadingBook}
        />
      )}

      {section === 'anggota' && (
        <AnggotaSection
          members={members}
          canManage={canManage}
          canViewAllMembers={canViewAllMembers}
          refreshing={refreshing}
          submittingAction={submittingAction}
          onRefresh={() => void loadData('refresh')}
          postLib={postLib}
          showToast={showToast}
        />
      )}

      {section === 'sirkulasi' && (
        <SirkulasiSection
          books={books}
          members={members}
          loans={loans}
          canManage={canManage}
          refreshing={refreshing}
          submittingAction={submittingAction}
          onRefresh={() => void loadData('refresh')}
          postLib={postLib}
          showToast={showToast}
        />
      )}

      <PerpustakaanModals
        canManage={canManage}
        submittingAction={submittingAction}
        editingBook={editingBook}
        editBookForm={editBookForm}
        setEditBookForm={setEditBookForm}
        onCloseEditBook={closeEditBookModal}
        onUpdateBook={(e) => void handleUpdateBook(e)}
        deleteTarget={deleteTarget}
        onCloseDeleteModal={() => setDeleteTarget(null)}
        onConfirmDeleteBook={() => void handleConfirmDeleteBook()}
        readingBook={readingBook}
        onCloseReader={() => setReadingBook(null)}
      />

      <SessionExpiredModal
        open={sessionExpired}
        loginHref={`/login?next=/portal/layanan/perpustakaan/${section}`}
      />
    </div>
  );
}
