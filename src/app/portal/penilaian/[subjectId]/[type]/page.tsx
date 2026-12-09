'use client';

import Link from 'next/link';
import { useCallback, useState } from 'react';
import { useParams, useSearchParams } from 'next/navigation';
import { ArrowRight } from 'lucide-react';
import { AssessmentWorkspace } from '@/components/portal/penilaian/assessment-workspace';
import { RaportWorkspace } from '@/components/portal/penilaian/raport-workspace';
import { AkademikLoading } from '@/components/portal/akademik/akademik-ui';
import {
  EmptyState,
  PermissionDeniedState,
  SessionExpiredModal,
} from '@/components/ui/state-views';
import { PERMISSIONS } from '@/lib/auth/rbac';
import {
  clearPortalSessionCache,
  usePortalSession,
} from '@/lib/hooks/use-portal-session';
import type { AssessmentMenuType } from '@/lib/domain/penilaian';

const TYPE_MAP: Record<string, AssessmentMenuType> = {
  formatif: 'FORMATIF',
  sumatif: 'SUMATIF',
  sts: 'STS',
  sas: 'SAS',
  praktik: 'PRAKTIK',
  raport: 'RAPORT',
};

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export default function PenilaianSubjectTypePage() {
  const params = useParams<{ subjectId: string; type: string }>();
  const searchParams = useSearchParams();
  const { user, roles, loading, hasPermission } = usePortalSession();

  const subjectId = params?.subjectId || '';
  const typeKey = (params?.type || '').toLowerCase();
  const assessmentType = TYPE_MAP[typeKey];
  const chapterId = searchParams.get('chapterId');
  const classroomId = searchParams.get('classroomId');
  const isValidSubjectId = UUID_REGEX.test(subjectId);

  const routeKey = `${subjectId}:${typeKey}`;
  const [sessionExpired, setSessionExpired] = useState(false);
  const [accessDeniedState, setAccessDeniedState] = useState<{
    key: string;
    message?: string;
  } | null>(null);

  const accessDenied = accessDeniedState?.key === routeKey;
  const accessDeniedMessage = accessDenied ? accessDeniedState?.message : undefined;

  const handleAuthError = useCallback(
    (status: 401 | 403, message?: string) => {
      if (status === 401) {
        clearPortalSessionCache();
        setSessionExpired(true);
      } else if (status === 403) {
        setAccessDeniedState({ key: routeKey, message });
      }
    },
    [routeKey]
  );

  if (loading) {
    return <AkademikLoading label="Memuat sesi penilaian..." />;
  }

  const returnQuery = searchParams.toString();
  const baseReturnPath = `/portal/penilaian/${encodeURIComponent(subjectId)}/${encodeURIComponent(typeKey)}`;
  const returnPath = returnQuery ? `${baseReturnPath}?${returnQuery}` : baseReturnPath;

  if (!user || sessionExpired) {
    return (
      <div className="max-w-7xl mx-auto py-8">
        <SessionExpiredModal
          open
          loginHref={`/login?next=${encodeURIComponent(returnPath)}`}
        />
      </div>
    );
  }

  if (!assessmentType || !isValidSubjectId) {
    return (
      <div className="max-w-4xl mx-auto py-4">
        <EmptyState
          title="Halaman Penilaian Tidak Ditemukan"
          description="Parameter mata pelajaran atau jenis penilaian tidak valid. Pilih menu penilaian melalui navigasi portal."
          action={
            <Link
              href="/portal"
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold transition"
            >
              <span>Kembali ke Portal</span>
            </Link>
          }
        />
      </div>
    );
  }

  const isSuperadmin = roles.includes('SUPERADMIN');
  const hasTeacherModuleRole = hasPermission(PERMISSIONS.PENILAIAN_TEACHER);
  const canOpenMonitoring = hasPermission(PERMISSIONS.PENILAIAN_ADMIN_READ);
  const taughtSubject = user.teacherAssignments?.taughtSubjects?.find(
    (s) => s.subjectId === subjectId
  );

  if (accessDenied || !hasTeacherModuleRole || (!isSuperadmin && !taughtSubject)) {
    return (
      <div className="max-w-7xl mx-auto py-4">
        <PermissionDeniedState
          title="Akses Penilaian Mata Pelajaran Dibatasi"
          description={
            accessDeniedMessage ||
            'Anda tidak tercatat sebagai guru pengampu untuk mata pelajaran ini pada tahun ajaran aktif.'
          }
          currentRoles={roles}
          backHref={canOpenMonitoring ? '/portal/penilaian/monitoring' : '/portal'}
          backLabel={
            canOpenMonitoring
              ? 'Buka Monitoring Penilaian'
              : 'Kembali ke Dashboard Portal'
          }
        />
      </div>
    );
  }

  const classrooms = taughtSubject?.classrooms || [];

  if (classrooms.length === 0 && isSuperadmin) {
    return (
      <div className="max-w-4xl mx-auto py-4">
        <EmptyState
          title="Tidak Ada Kelas Diampu Secara Langsung"
          description="Sebagai Superadmin, gunakan halaman Monitoring Penilaian untuk memantau dan mengelola nilai seluruh mata pelajaran dan kelas."
          action={
            <Link
              href="/portal/penilaian/monitoring"
              className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold transition"
            >
              <span>Buka Monitoring Penilaian</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </Link>
          }
        />
      </div>
    );
  }

  if (classrooms.length === 0) {
    return (
      <div className="max-w-4xl mx-auto py-4">
        <EmptyState
          title="Belum Ada Kelas Diampu"
          description="Belum ada kelas aktif yang ditugaskan untuk mata pelajaran ini pada tahun ajaran/semester aktif."
          action={
            <Link
              href="/portal"
              className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold transition"
            >
              <span>Kembali ke Portal</span>
            </Link>
          }
        />
      </div>
    );
  }

  if (assessmentType === 'RAPORT') {
    return (
      <RaportWorkspace
        key={`${subjectId}-RAPORT`}
        subjectId={subjectId}
        initialClassroomId={classroomId}
        classrooms={classrooms}
        onAuthError={handleAuthError}
      />
    );
  }

  return (
    <AssessmentWorkspace
      key={`${subjectId}-${assessmentType}`}
      subjectId={subjectId}
      type={assessmentType}
      initialChapterId={chapterId}
      initialClassroomId={classroomId}
      classrooms={classrooms}
      onAuthError={handleAuthError}
      onChaptersChanged={() => {
        if (typeof window !== 'undefined') {
          window.dispatchEvent(new CustomEvent('penilaian-chapters-updated'));
        }
      }}
    />
  );
}
