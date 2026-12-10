import { Suspense } from 'react';
import type { Metadata } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { ArrowLeft, Loader2, ShieldAlert } from 'lucide-react';
import { getCurrentUserWithRoles, hasAnyRole } from '@/lib/auth/session';
import { PERMISSIONS } from '@/lib/auth/rbac';
import { buildPreviewPortalLoginRedirectUrl } from '@/lib/cbt/exam-preview-helpers';
import { CbtExamPreviewClient } from '@/components/cbt/cbt-exam-preview-client';

export const metadata: Metadata = {
  title: 'Pratinjau Ujian CBT',
};

function CbtPreviewLoadingShell() {
  return (
    <div className="min-h-screen flex flex-col items-center justify-center gap-3 p-6 text-center text-slate-500">
      <Loader2 className="w-7 h-7 animate-spin text-emerald-600" />
      <p className="text-xs font-semibold">Memverifikasi hak akses pratinjau ujian CBT...</p>
    </div>
  );
}

async function CbtExamPreviewGate({
  params,
}: {
  params: Promise<{ examId: string }>;
}) {
  const [{ examId }, session] = await Promise.all([params, getCurrentUserWithRoles()]);

  if (!session) {
    redirect(buildPreviewPortalLoginRedirectUrl(examId));
  }

  if (!hasAnyRole(session, PERMISSIONS.CBT_TEACHER_MANAGE)) {
    return (
      <div className="min-h-screen flex items-center justify-center p-4 sm:p-6 bg-slate-50">
        <div
          role="alert"
          className="bg-white rounded-3xl border border-rose-200 shadow-sm max-w-md w-full p-6 text-center space-y-4"
        >
          <div className="w-12 h-12 rounded-2xl bg-rose-50 text-rose-600 flex items-center justify-center mx-auto">
            <ShieldAlert className="w-6 h-6" />
          </div>
          <div className="space-y-1.5">
            <h1 className="text-base font-extrabold text-slate-900">Akses Pratinjau Ditolak</h1>
            <p className="text-xs text-slate-600 leading-relaxed">
              Halaman pratinjau ujian CBT hanya tersedia untuk Guru, Wali Kelas, Operator, dan
              Administrator yang berwenang.
            </p>
          </div>
          <Link
            href="/portal"
            className="min-h-[40px] px-4 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold inline-flex items-center gap-1.5"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>Kembali ke Portal</span>
          </Link>
        </div>
      </div>
    );
  }

  return (
    <CbtExamPreviewClient
      examId={examId}
      viewerName={session.fullName}
      viewerRoleLabel={session.primaryRole}
    />
  );
}

export default function CbtExamPreviewPage({
  params,
}: {
  params: Promise<{ examId: string }>;
}) {
  return (
    <Suspense fallback={<CbtPreviewLoadingShell />}>
      <CbtExamPreviewGate params={params} />
    </Suspense>
  );
}
