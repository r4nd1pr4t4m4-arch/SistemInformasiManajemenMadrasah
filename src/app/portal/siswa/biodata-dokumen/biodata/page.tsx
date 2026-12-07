import { redirect } from 'next/navigation';
import { BiodataDokumenWorkspace } from '@/components/portal/siswa/biodata-dokumen-workspace';
import { PERMISSIONS } from '@/lib/auth/rbac';
import { getCurrentUserWithRoles, hasAnyRole } from '@/lib/auth/session';

export default async function SiswaBiodataPage() {
  const session = await getCurrentUserWithRoles();
  if (!session) {
    redirect('/login?next=/portal/siswa/biodata-dokumen/biodata');
  }
  if (!hasAnyRole(session, PERMISSIONS.SISWA_BIODATA_VIEW)) {
    redirect('/portal');
  }

  return <BiodataDokumenWorkspace section="biodata" />;
}
