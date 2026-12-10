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
import { isValidUuid } from '@/lib/cbt/dashboard-helpers';
import { buildExamLoginRedirectUrl } from '@/lib/cbt/exam-runner-helpers';
import { CbtExamRunnerClient } from '@/components/cbt/cbt-exam-runner-client';

export const metadata: Metadata = {
  title: 'Ruang Ujian CBT',
};

function CbtExamLoadingShell() {
  return (
    <div className="min-h-screen flex flex-col items-center justify-center gap-3 p-6 text-center text-slate-500">
      <Loader2 className="w-7 h-7 animate-spin text-emerald-600" />
      <p className="text-xs font-semibold">Memverifikasi sesi peserta ujian CBT...</p>
    </div>
  );
}

async function CbtExamRunnerGate({
  params,
}: {
  params: Promise<{ examId: string }>;
}) {
  const [{ examId }, cookieStore] = await Promise.all([params, cookies()]);
  const hasRawCookie = Boolean(cookieStore.get(CBT_SESSION_COOKIE)?.value);
  const student = await getCurrentCbtStudent();

  if (!student) {
    const safeNext = isValidUuid(examId) ? `/cbt/ujian/${examId}` : '/cbt';
    redirect(buildExamLoginRedirectUrl(safeNext, hasRawCookie));
  }

  return (
    <CbtExamRunnerClient
      examId={examId}
      initialStudent={toPublicCbtStudent(student)}
    />
  );
}

export default function CbtExamRunnerPage({
  params,
}: {
  params: Promise<{ examId: string }>;
}) {
  return (
    <Suspense fallback={<CbtExamLoadingShell />}>
      <CbtExamRunnerGate params={params} />
    </Suspense>
  );
}
