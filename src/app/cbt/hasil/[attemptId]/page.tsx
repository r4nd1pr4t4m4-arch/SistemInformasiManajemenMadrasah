import { Suspense } from 'react';
import type { Metadata } from 'next';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { Loader2 } from 'lucide-react';
import {
  CBT_SESSION_COOKIE,
  getCurrentCbtStudent,
  toPublicCbtStudent,
} from '@/lib/cbt/session';
import { buildResultLoginRedirectUrl } from '@/lib/cbt/student-result-helpers';
import { CbtStudentResultClient } from '@/components/cbt/cbt-student-result-client';

export const metadata: Metadata = {
  title: 'Hasil Ujian CBT',
};

function CbtResultLoadingShell() {
  return (
    <div className="min-h-screen flex flex-col items-center justify-center gap-3 p-6 text-center text-slate-500">
      <Loader2 className="w-7 h-7 animate-spin text-emerald-600" />
      <p className="text-xs font-semibold">Memverifikasi sesi peserta CBT...</p>
    </div>
  );
}

async function CbtStudentResultGate({
  params,
}: {
  params: Promise<{ attemptId: string }>;
}) {
  const [{ attemptId }, cookieStore] = await Promise.all([params, cookies()]);
  const hasRawCookie = Boolean(cookieStore.get(CBT_SESSION_COOKIE)?.value);
  const student = await getCurrentCbtStudent();

  if (!student) {
    redirect(buildResultLoginRedirectUrl(attemptId, hasRawCookie));
  }

  return (
    <CbtStudentResultClient
      attemptId={attemptId}
      initialStudent={toPublicCbtStudent(student)}
    />
  );
}

export default function CbtStudentResultPage({
  params,
}: {
  params: Promise<{ attemptId: string }>;
}) {
  return (
    <Suspense fallback={<CbtResultLoadingShell />}>
      <CbtStudentResultGate params={params} />
    </Suspense>
  );
}
