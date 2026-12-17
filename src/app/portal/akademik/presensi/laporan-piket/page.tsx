import { PresensiWorkspace } from '@/components/portal/akademik/presensi-workspace';
import { PiketBukuTamuSummaryCard } from '@/components/layanan/piket-buku-tamu-summary-card';

export default function PresensiLaporanPiketPage() {
  return (
    <div className="space-y-6">
      <PiketBukuTamuSummaryCard />
      <PresensiWorkspace section="laporan-piket" />
    </div>
  );
}
