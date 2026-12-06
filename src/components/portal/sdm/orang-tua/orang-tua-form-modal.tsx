'use client';

import { useEffect, useRef, type FormEvent } from 'react';
import { AlertTriangle, Loader2, Trash2, X } from 'lucide-react';
import { useFocusTrap } from '@/lib/hooks/use-focus-trap';
import { AkademikModal } from '@/components/portal/akademik/akademik-ui';
import {
  ActiveAccount,
  GuardianFormState,
  GuardianItem,
  GuardianRelationship,
  StudentRef,
} from './types';

type OrangTuaFormModalProps = {
  open: boolean;
  editingId: string | null;
  form: GuardianFormState;
  onFormChange: (next: GuardianFormState) => void;
  students: StudentRef[];
  accounts: ActiveAccount[];
  saving: boolean;
  modalError: string | null;
  onClose: () => void;
  onSubmit: (e: FormEvent<HTMLFormElement>) => void;
};

export function OrangTuaFormModal({
  open,
  editingId,
  form,
  onFormChange,
  students,
  accounts,
  saving,
  modalError,
  onClose,
  onSubmit,
}: OrangTuaFormModalProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const onCloseRef = useRef(onClose);
  const savingRef = useRef(saving);

  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    savingRef.current = saving;
  }, [saving]);

  useFocusTrap(containerRef, open);

  useEffect(() => {
    if (!open) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    function onKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape' && !savingRef.current) {
        e.preventDefault();
        onCloseRef.current();
      }
    }
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  if (!open) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="ortu-modal-title"
      onClick={(e) => {
        if (e.target === e.currentTarget && !saving) {
          onClose();
        }
      }}
      className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-[1px] flex items-center justify-center p-3 sm:p-4"
    >
      <div
        ref={containerRef}
        className="bg-white rounded-2xl max-w-2xl w-full max-h-[90dvh] flex flex-col overflow-hidden shadow-xl"
      >
        <div className="flex items-center justify-between gap-3 border-b border-slate-200 px-5 py-4 sm:px-6 shrink-0">
          <h2 id="ortu-modal-title" className="text-base sm:text-lg font-bold text-slate-900">
            {editingId ? 'Edit Data Orang Tua / Wali' : 'Tambah Data Orang Tua / Wali'}
          </h2>
          <button
            type="button"
            disabled={saving}
            onClick={onClose}
            aria-label="Tutup modal"
            className="min-w-[36px] min-h-[36px] inline-flex items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-700 disabled:opacity-40 transition cursor-pointer shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={onSubmit} className="flex flex-col flex-1 min-h-0">
          <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-5 py-4 sm:px-6 space-y-4">
            {modalError && (
              <div
                role="alert"
                className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs flex items-start gap-2"
              >
                <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                <span className="break-words">{modalError}</span>
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 sm:gap-4 text-sm">
          <div className="sm:col-span-2">
            <label
              htmlFor="ortu-student"
              className="block text-xs font-semibold text-slate-600 mb-1"
            >
              Siswa Terkait *
            </label>
            <select
              id="ortu-student"
              required
              value={form.student_id}
              onChange={(e) => onFormChange({ ...form, student_id: e.target.value })}
              className="w-full min-w-0 px-3 py-2 rounded-xl border border-slate-200 bg-white focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-500"
            >
              <option value="">-- Pilih Siswa --</option>
              {students.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.full_name} {s.nis ? `(NIS: ${s.nis})` : ''}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label
              htmlFor="ortu-full-name"
              className="block text-xs font-semibold text-slate-600 mb-1"
            >
              Nama Lengkap *
            </label>
            <input
              id="ortu-full-name"
              required
              minLength={2}
              type="text"
              value={form.full_name}
              onChange={(e) => onFormChange({ ...form, full_name: e.target.value })}
              className="w-full min-w-0 px-3 py-2 rounded-xl border border-slate-200 focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-500"
            />
          </div>

          <div>
            <label
              htmlFor="ortu-relationship"
              className="block text-xs font-semibold text-slate-600 mb-1"
            >
              Hubungan
            </label>
            <select
              id="ortu-relationship"
              value={form.relationship}
              onChange={(e) =>
                onFormChange({
                  ...form,
                  relationship: e.target.value as GuardianRelationship,
                })
              }
              className="w-full min-w-0 px-3 py-2 rounded-xl border border-slate-200 bg-white focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-500"
            >
              <option value="AYAH">Ayah</option>
              <option value="IBU">Ibu</option>
              <option value="WALI">Wali</option>
            </select>
          </div>

          <div>
            <label htmlFor="ortu-nik" className="block text-xs font-semibold text-slate-600 mb-1">
              NIK
            </label>
            <input
              id="ortu-nik"
              type="text"
              value={form.nik}
              onChange={(e) => onFormChange({ ...form, nik: e.target.value })}
              className="w-full min-w-0 px-3 py-2 rounded-xl border border-slate-200 focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-500"
            />
          </div>

          <div>
            <label
              htmlFor="ortu-phone"
              className="block text-xs font-semibold text-slate-600 mb-1"
            >
              No. HP / WA
            </label>
            <input
              id="ortu-phone"
              type="text"
              value={form.phone}
              onChange={(e) => onFormChange({ ...form, phone: e.target.value })}
              className="w-full min-w-0 px-3 py-2 rounded-xl border border-slate-200 focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-500"
            />
          </div>

          <div>
            <label
              htmlFor="ortu-email"
              className="block text-xs font-semibold text-slate-600 mb-1"
            >
              Email
            </label>
            <input
              id="ortu-email"
              type="email"
              value={form.email}
              onChange={(e) => onFormChange({ ...form, email: e.target.value })}
              className="w-full min-w-0 px-3 py-2 rounded-xl border border-slate-200 focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-500"
            />
          </div>

          <div>
            <label
              htmlFor="ortu-occupation"
              className="block text-xs font-semibold text-slate-600 mb-1"
            >
              Pekerjaan
            </label>
            <input
              id="ortu-occupation"
              type="text"
              value={form.occupation}
              onChange={(e) => onFormChange({ ...form, occupation: e.target.value })}
              className="w-full min-w-0 px-3 py-2 rounded-xl border border-slate-200 focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-500"
            />
          </div>

          <div className="sm:col-span-2">
            <label
              htmlFor="ortu-profile"
              className="block text-xs font-semibold text-slate-600 mb-1"
            >
              Tautkan Akun Portal Orang Tua
            </label>
            <select
              id="ortu-profile"
              value={form.profile_id}
              onChange={(e) => onFormChange({ ...form, profile_id: e.target.value })}
              className="w-full min-w-0 px-3 py-2 rounded-xl border border-slate-200 bg-white focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-500"
            >
              <option value="">-- Tidak Ditautkan --</option>
              {accounts.map((acc) => (
                <option key={acc.id} value={acc.id}>
                  {acc.full_name} ({acc.email || acc.phone || acc.id.slice(0, 8)})
                </option>
              ))}
            </select>
          </div>

          <div className="sm:col-span-2">
            <label
              htmlFor="ortu-address"
              className="block text-xs font-semibold text-slate-600 mb-1"
            >
              Alamat
            </label>
            <textarea
              id="ortu-address"
              rows={2}
              value={form.address}
              onChange={(e) => onFormChange({ ...form, address: e.target.value })}
              className="w-full min-w-0 px-3 py-2 rounded-xl border border-slate-200 focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-500"
            />
          </div>

          <div className="sm:col-span-2 flex flex-col sm:flex-row gap-3 sm:gap-6">
            <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                checked={form.is_primary}
                onChange={(e) => onFormChange({ ...form, is_primary: e.target.checked })}
                className="rounded border-slate-300 text-emerald-600 focus:ring-emerald-500"
              />
              Jadikan Wali Utama
            </label>
            <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                checked={form.is_active}
                onChange={(e) => onFormChange({ ...form, is_active: e.target.checked })}
                className="rounded border-slate-300 text-emerald-600 focus:ring-emerald-500"
              />
              Status Aktif
            </label>
          </div>

            </div>
          </div>

          <div className="flex items-center justify-end gap-2 px-5 py-3.5 sm:px-6 border-t border-slate-200 bg-slate-50/60 shrink-0">
            <button
              type="button"
              disabled={saving}
              onClick={onClose}
              className="px-4 py-2 min-h-[38px] rounded-xl border border-slate-200 bg-white text-slate-600 text-xs sm:text-sm font-semibold hover:bg-slate-50 disabled:opacity-40 transition cursor-pointer"
            >
              Batal
            </button>
            <button
              type="submit"
              disabled={saving}
              className="inline-flex items-center gap-1.5 px-4 py-2 min-h-[38px] rounded-xl bg-emerald-600 text-white text-xs sm:text-sm font-semibold hover:bg-emerald-700 disabled:opacity-50 transition cursor-pointer"
            >
              {saving && <Loader2 className="w-4 h-4 animate-spin" />}
              {saving ? 'Menyimpan...' : 'Simpan Data'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

type OrangTuaDeleteModalProps = {
  target: GuardianItem | null;
  deleting: boolean;
  error: string | null;
  onClose: () => void;
  onConfirm: () => void;
};

export function OrangTuaDeleteModal({
  target,
  deleting,
  error,
  onClose,
  onConfirm,
}: OrangTuaDeleteModalProps) {
  return (
    <AkademikModal
      open={Boolean(target)}
      onClose={onClose}
      disableClose={deleting}
      title="Hapus Data Orang Tua/Wali?"
    >
      {target && (
        <div className="space-y-4">
          {error && (
            <div
              role="alert"
              className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs flex items-start gap-2"
            >
              <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
              <span className="break-words">{error}</span>
            </div>
          )}

          <div className="flex items-start gap-3">
            <div className="w-10 h-10 rounded-full bg-rose-50 border border-rose-100 flex items-center justify-center shrink-0">
              <Trash2 className="w-5 h-5 text-rose-600" />
            </div>
            <div className="min-w-0 text-sm text-slate-600 leading-relaxed">
              <p>
                Data orang tua/wali{' '}
                <strong className="text-slate-900 break-words">{target.full_name}</strong> akan
                dihapus permanen dari relasi siswa.
              </p>
              <p className="text-xs text-slate-500 mt-1.5">
                Tindakan ini tidak dapat dibatalkan.
              </p>
            </div>
          </div>

          <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-100">
            <button
              type="button"
              disabled={deleting}
              onClick={onClose}
              className="px-4 py-2 min-h-[38px] rounded-xl border border-slate-200 text-slate-600 text-xs sm:text-sm font-semibold hover:bg-slate-50 disabled:opacity-40 transition cursor-pointer"
            >
              Batal
            </button>
            <button
              type="button"
              disabled={deleting}
              onClick={onConfirm}
              className="inline-flex items-center gap-1.5 px-4 py-2 min-h-[38px] rounded-xl bg-rose-600 text-white text-xs sm:text-sm font-semibold hover:bg-rose-700 disabled:opacity-50 transition cursor-pointer"
            >
              {deleting && <Loader2 className="w-4 h-4 animate-spin" />}
              {deleting ? 'Menghapus...' : 'Ya, Hapus Data'}
            </button>
          </div>
        </div>
      )}
    </AkademikModal>
  );
}
