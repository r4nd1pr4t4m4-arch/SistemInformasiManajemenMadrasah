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
import { CbtStudentGradesClient } from '@/components/cbt/cbt-student-grades-client';

export const metadata: Metadata = {
  title: 'Daftar Nilai CBT',
};

function CbtGradesLoadingShell() {
  return (
    <div className="min-h-screen flex flex-col items-center justify-center gap-3 p-6 text-center">
      <Loader2 className="w-7 h-7 animate-spin text-emerald-600" />
      <p className="text-xs font-semibold text-slate-500">
        Memverifikasi sesi peserta CBT...
      </p>
    </div>
  );
}

async function CbtStudentGradesGate() {
  const cookieStore = await cookies();
  const hasRawCookie = Boolean(cookieStore.get(CBT_SESSION_COOKIE)?.value);
  const student = await getCurrentCbtStudent();

  if (!student) {
    redirect(
      hasRawCookie
        ? '/cbt/login?reason=expired&next=%2Fcbt%2Fnilai'
        : '/cbt/login?next=%2Fcbt%2Fnilai'
    );
  }

  return (
    <CbtStudentGradesClient initialStudent={toPublicCbtStudent(student)} />
  );
}

export default function CbtStudentGradesPage() {
  return (
    <Suspense fallback={<CbtGradesLoadingShell />}>
      <CbtStudentGradesGate />
    </Suspense>
  );
}
