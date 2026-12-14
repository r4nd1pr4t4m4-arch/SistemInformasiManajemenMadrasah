import crypto from 'node:crypto';
import { NextResponse } from 'next/server';
import { requireKoperasiApiSession } from '@/lib/koperasi/session';
import { createKoperasiSupabaseAdminClient } from '@/lib/supabase/koperasi-admin';
import { getKoperasiConfig, saveKoperasiSettingsBatch } from '@/lib/koperasi/config';
import { sendKoperasiWaMessage } from '@/lib/koperasi/wa-gateway';
import {
  runAllKoperasiCronJobs,
  runKirimLaporanEksekutif,
  runResetPoinTahunan,
} from '@/lib/koperasi/cron-jobs';

function jsonNoStore(body: unknown, status = 200) {
  return NextResponse.json(body, {
    status,
    headers: { 'Cache-Control': 'no-store, private' },
  });
}

function toWibDate(iso: string): Date | null {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  return new Date(d.getTime() + 7 * 60 * 60 * 1000);
}

export async function GET(request: Request) {
  try {
    const { session, errorResponse } = await requireKoperasiApiSession();
    if (errorResponse) {
      errorResponse.headers.set('Cache-Control', 'no-store, private');
      return errorResponse;
    }

    const { searchParams } = new URL(request.url);
    const view = searchParams.get('view') || 'laporan';
    const db5 = createKoperasiSupabaseAdminClient();

    if (view === 'wa-ekspor') {
      if (!session.permissions.includes('kirim_wa') && !session.permissions.includes('export_data')) {
        return jsonNoStore({ error: 'Akses ditolak.' }, 403);
      }
      const [config, { data: waLogs }] = await Promise.all([
        getKoperasiConfig(),
        db5.from('koperasi_wa_logs').select('*').order('created_at', { ascending: false }).limit(20),
      ]);
      return jsonNoStore({
        waProvider: config.wa_provider,
        waAdminNo: config.wa_admin_no,
        apiKeyPublik: config.api_key_publik,
        laporanEksekutifEmail: config.laporan_eksekutif_email,
        waLogs: waLogs || [],
      });
    }

    if (view === 'quick-export') {
      if (!session.permissions.includes('export_data')) {
        return jsonNoStore({ error: 'Izin export_data diperlukan.' }, 403);
      }
      const dataset = searchParams.get('dataset') || 'transaksi';
      if (dataset === 'anggota') {
        const { data } = await db5
          .from('koperasi_members')
          .select('member_code, full_name, email, phone, member_category, class_or_position, status, poin_balance, simpanan_pokok, simpanan_wajib, simpanan_sukarela, joined_at')
          .is('deleted_at', null);
        return jsonNoStore({ rows: data || [] });
      }
      if (dataset === 'produk') {
        const { data } = await db5
          .from('koperasi_products')
          .select('sku, name, price, stock, is_installment_allowed, is_active, created_at');
        return jsonNoStore({ rows: data || [] });
      }
      if (dataset === 'simpanan') {
        const { data } = await db5
          .from('koperasi_savings_ledger')
          .select('savings_type, direction, amount, fee_amount, net_amount, balance_after, source, notes, created_at')
          .order('created_at', { ascending: false })
          .limit(1000);
        return jsonNoStore({ rows: data || [] });
      }
      if (dataset === 'poin') {
        const { data } = await db5
          .from('koperasi_point_ledger')
          .select('direction, points, multiplier, balance_after, source_type, notes, created_at')
          .order('created_at', { ascending: false })
          .limit(1000);
        return jsonNoStore({ rows: data || [] });
      }
      const { data } = await db5
        .from('koperasi_transactions')
        .select('trx_code, subtotal, discount_amount, service_fee, grand_total, payment_method, status, created_at')
        .order('created_at', { ascending: false })
        .limit(1000);
      return jsonNoStore({ rows: data || [] });
    }

    if (view === 'analitik') {
      if (!session.permissions.includes('lihat_analitik')) {
        return jsonNoStore({ error: 'Izin lihat_analitik diperlukan.' }, 403);
      }

    const [{ data: trxRows }, { data: trxItems }, { data: products }, { data: members }] =
      await Promise.all([
        db5
          .from('koperasi_transactions')
          .select('id, member_id, grand_total, status, created_at')
          .eq('status', 'Selesai'),
        db5
          .from('koperasi_transaction_items')
          .select('product_id, product_name_snapshot, qty'),
        db5
          .from('koperasi_products')
          .select('id, sku, name, stock, is_active')
          .eq('is_active', true),
        db5
          .from('koperasi_members')
          .select('id, joined_at, simpanan_pokok, simpanan_wajib, simpanan_sukarela')
          .is('deleted_at', null),
      ]);

    const now = new Date();
    const thisMonthKey = now.toISOString().slice(0, 7);
    const prevMonthDate = new Date(now.getFullYear(), now.getMonth() - 1, 1);
    const prevMonthKey = prevMonthDate.toISOString().slice(0, 7);

    let thisOmzet = 0;
    let prevOmzet = 0;
    let thisTrx = 0;
    let prevTrx = 0;

    // Heatmap 7 hari (0=Min..6=Sab) × 24 jam
    const heatmap: number[][] = Array.from({ length: 7 }, () => Array(24).fill(0));

    for (const t of trxRows || []) {
      const dt = new Date(t.created_at);
      const wib = new Date(dt.getTime() + 7 * 60 * 60 * 1000);
      heatmap[wib.getUTCDay()][wib.getUTCHours()] += 1;

      const mk = String(t.created_at).slice(0, 7);
      if (mk === thisMonthKey) {
        thisOmzet += Number(t.grand_total || 0);
        thisTrx++;
      } else if (mk === prevMonthKey) {
        prevOmzet += Number(t.grand_total || 0);
        prevTrx++;
      }
    }

    // Forecasting stok berdasarkan rata-rata penjualan 90 hari
    const soldMap = new Map<string, number>();
    for (const it of trxItems || []) {
      if (!it.product_id) continue;
      soldMap.set(String(it.product_id), (soldMap.get(String(it.product_id)) || 0) + Number(it.qty || 0));
    }

    const forecasting = (products || []).map((p) => {
      const totalSold90 = soldMap.get(String(p.id)) || 0;
      const avgDaily = totalSold90 / 90;
      const daysLeft = avgDaily > 0 ? Math.round(Number(p.stock) / avgDaily) : 999;
      const status = daysLeft <= 14 ? 'kritis' : daysLeft <= 30 ? 'waspada' : 'aman';
      return {
        id: p.id,
        name: p.name,
        stock: Number(p.stock),
        sold90Days: totalSold90,
        daysLeft,
        status,
      };
    });

    // Cohort retensi 6 bulan terakhir
    const cohortMap = new Map<string, { joined: Set<string>; activeByMonth: Record<number, Set<string>> }>();
    const memberJoinMonth = new Map<string, string>();
    for (const m of members || []) {
      const mk = String(m.joined_at || '').slice(0, 7);
      if (!mk) continue;
      memberJoinMonth.set(String(m.id), mk);
      if (!cohortMap.has(mk)) {
        cohortMap.set(mk, { joined: new Set(), activeByMonth: { 0: new Set(), 1: new Set(), 2: new Set(), 3: new Set(), 4: new Set(), 5: new Set() } });
      }
      cohortMap.get(mk)!.joined.add(String(m.id));
    }

    for (const t of trxRows || []) {
      const joinMk = memberJoinMonth.get(String(t.member_id));
      if (!joinMk || !cohortMap.has(joinMk)) continue;
      const [jy, jm] = joinMk.split('-').map(Number);
      const trxDate = new Date(t.created_at);
      const diffMonths = (trxDate.getFullYear() - jy) * 12 + (trxDate.getMonth() + 1 - jm);
      if (diffMonths >= 0 && diffMonths <= 5) {
        cohortMap.get(joinMk)!.activeByMonth[diffMonths].add(String(t.member_id));
      }
    }

    const cohorts = Array.from(cohortMap.entries())
      .sort(([a], [b]) => b.localeCompare(a))
      .slice(0, 6)
      .map(([month, info]) => {
        const size = info.joined.size;
        return {
          month,
          size,
          retentionPct: [0, 1, 2, 3, 4, 5].map((idx) =>
            size > 0 ? Math.round((info.activeByMonth[idx].size / size) * 100) : 0
          ),
        };
      });

    const totalSimpanan = (members || []).reduce(
      (s, m) => s + Number(m.simpanan_pokok || 0) + Number(m.simpanan_wajib || 0) + Number(m.simpanan_sukarela || 0),
      0
    );

    return jsonNoStore({
      executive: {
        thisOmzet,
        omzetDeltaPct: prevOmzet > 0 ? Math.round(((thisOmzet - prevOmzet) / prevOmzet) * 100) : 0,
        thisTrx,
        trxDeltaPct: prevTrx > 0 ? Math.round(((thisTrx - prevTrx) / prevTrx) * 100) : 0,
        totalSimpanan,
      },
      heatmap,
      forecasting: forecasting.sort((a, b) => a.daysLeft - b.daysLeft).slice(0, 30),
      cohorts,
    });
  }

  // Default: view=laporan
  if (!session.permissions.includes('lihat_laporan')) {
    return jsonNoStore({ error: 'Izin lihat_laporan diperlukan.' }, 403);
  }

  const currentYear = new Date().getFullYear();
  const parsedYear = Math.round(Number(searchParams.get('year') || currentYear));
  const year = Number.isFinite(parsedYear) && parsedYear >= 2000 && parsedYear <= 2100 ? parsedYear : currentYear;
  const parsedMonth = Math.round(Number(searchParams.get('month') || 0));
  const month = Number.isFinite(parsedMonth) && parsedMonth >= 0 && parsedMonth <= 12 ? parsedMonth : 0;

  const [
    { data: trxRows },
    { data: trxItems },
    { data: instRows },
    { data: schedRows },
    { data: savRows },
    { data: members },
    { data: products },
  ] = await Promise.all([
    db5.from('koperasi_transactions').select('*').order('created_at', { ascending: false }),
    db5.from('koperasi_transaction_items').select('product_name_snapshot, qty, line_total'),
    db5.from('koperasi_installments').select('*'),
    db5.from('koperasi_installment_schedules').select('grand_total, status, paid_at'),
    db5.from('koperasi_savings_ledger').select('*').order('created_at', { ascending: false }),
    db5.from('koperasi_members').select('status, simpanan_pokok, simpanan_wajib, simpanan_sukarela').is('deleted_at', null),
    db5.from('koperasi_products').select('id, name, stock, is_active').eq('is_active', true),
  ]);

  const inPeriod = (iso: string | null | undefined) => {
    if (!iso) return false;
    const d = toWibDate(iso);
    if (!d) return false;
    if (d.getUTCFullYear() !== year) return false;
    if (month > 0 && d.getUTCMonth() + 1 !== month) return false;
    return true;
  };

  const periodTrx = (trxRows || []).filter((t) => inPeriod(t.created_at));
  const selesaiTrx = periodTrx.filter((t) => t.status === 'Selesai');
  const totalOmzet = selesaiTrx.reduce((s, t) => s + Number(t.grand_total || 0), 0);

  const periodSavIn = (savRows || [])
    .filter((s) => s.direction === 'IN' && inPeriod(s.created_at))
    .reduce((acc, s) => acc + Number(s.amount || 0), 0);

  const totalSimpananKumulatif = (members || []).reduce(
    (s, m) => s + Number(m.simpanan_pokok || 0) + Number(m.simpanan_wajib || 0) + Number(m.simpanan_sukarela || 0),
    0
  );

  const periodAngsuran = (schedRows || [])
    .filter((s) => s.status === 'Lunas' && inPeriod(s.paid_at))
    .reduce((acc, s) => acc + Number(s.grand_total || 0), 0);

  // Omzet 12 bulan pada tahun terpilih (WIB)
  const monthlyOmzet = Array(12).fill(0);
  for (const t of trxRows || []) {
    if (t.status !== 'Selesai') continue;
    const d = toWibDate(t.created_at);
    if (d && d.getUTCFullYear() === year) {
      monthlyOmzet[d.getUTCMonth()] += Number(t.grand_total || 0);
    }
  }

  // Status cicilan
  const instStatusCount: Record<string, number> = { Pending: 0, Berjalan: 0, Lunas: 0, Ditolak: 0, Dibatalkan: 0 };
  for (const i of instRows || []) {
    instStatusCount[i.status] = (instStatusCount[i.status] || 0) + 1;
  }

  // Top 5 Produk
  const prodTotals = new Map<string, { name: string; qty: number; revenue: number }>();
  for (const it of trxItems || []) {
    const key = String(it.product_name_snapshot);
    const cur = prodTotals.get(key) || { name: key, qty: 0, revenue: 0 };
    cur.qty += Number(it.qty || 0);
    cur.revenue += Number(it.line_total || 0);
    prodTotals.set(key, cur);
  }
  const topProducts = Array.from(prodTotals.values())
    .sort((a, b) => b.qty - a.qty)
    .slice(0, 5);

  const lowStockProducts = (products || [])
    .filter((p) => Number(p.stock) < 10)
    .sort((a, b) => Number(a.stock) - Number(b.stock))
    .slice(0, 10);

  return jsonNoStore({
    kpi: {
      totalTransaksi: periodTrx.length,
      totalOmzet,
      cicilanBerjalan: instStatusCount.Berjalan,
      anggotaAktif: (members || []).filter((m) => m.status === 'Aktif').length,
      simpananMasukPeriode: periodSavIn,
      totalSimpananKumulatif,
      angsuranDiterimaPeriode: periodAngsuran,
    },
    charts: {
      monthlyOmzet,
      instStatusCount,
      incomeComposition: {
        Belanja: totalOmzet,
        Simpanan: periodSavIn,
        Angsuran: periodAngsuran,
      },
    },
    topProducts,
    lowStockProducts,
    exportData: {
      transactions: periodTrx.slice(0, 500),
      savings: (savRows || []).filter((s) => inPeriod(s.created_at)).slice(0, 500),
      installments: (instRows || []).slice(0, 500),
    },
  });
  } catch {
    return jsonNoStore({ error: 'Terjadi kesalahan saat memuat laporan koperasi.' }, 500);
  }
}

export async function POST(request: Request) {
  try {
    const { session, errorResponse } = await requireKoperasiApiSession();
    if (errorResponse) {
      errorResponse.headers.set('Cache-Control', 'no-store, private');
      return errorResponse;
    }

    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
    const action = String(body?.action || '');

    if (action === 'SAVE_WA') {
      if (!session.permissions.includes('kirim_wa')) {
        return jsonNoStore({ error: 'Izin kirim_wa diperlukan.' }, 403);
      }
      const entries: Record<string, string> = {
        wa_provider: body?.provider === 'wablas' ? 'wablas' : 'fonnte',
        wa_admin_no: String(body?.adminNo || '').trim(),
      };
      if (body?.apiToken && String(body.apiToken).trim()) {
        entries.wa_api_token = String(body.apiToken).trim();
      }
      await saveKoperasiSettingsBatch(entries, session.userId);
      return jsonNoStore({ ok: true, message: 'Konfigurasi WhatsApp Gateway disimpan.' });
    }

    if (action === 'TEST_WA') {
      if (!session.permissions.includes('kirim_wa')) {
        return jsonNoStore({ error: 'Izin kirim_wa diperlukan.' }, 403);
      }
      const db5 = createKoperasiSupabaseAdminClient();
      const { data: tokRow } = await db5
        .from('koperasi_settings')
        .select('value')
        .eq('key', 'wa_api_token')
        .maybeSingle();
      const config = await getKoperasiConfig();
      const token = String(body?.apiToken || tokRow?.value || '').trim();
      const phone = String(body?.adminNo || config.wa_admin_no || '').trim();

      const res = await sendKoperasiWaMessage({
        provider: config.wa_provider,
        apiToken: token,
        phone,
        message: `[Test Koneksi] Notifikasi WhatsApp ${config.nama_koperasi} terhubung!`,
      });
      return jsonNoStore({
        ok: res.ok,
        message: res.ok ? 'Pesan test WA berhasil dikirim!' : `Gagal kirim WA: ${res.statusText}`,
      });
    }

    if (action === 'SAVE_API_KEY') {
      if (!session.permissions.includes('export_data')) {
        return jsonNoStore({ error: 'Izin export_data diperlukan.' }, 403);
      }
      const key =
        String(body?.apiKey || '').trim() || `kop_${crypto.randomBytes(16).toString('hex')}`;
      await saveKoperasiSettingsBatch({ api_key_publik: key }, session.userId);
      return jsonNoStore({ ok: true, apiKey: key, message: 'API Key Publik disimpan.' });
    }

    if (action === 'SAVE_EXEC_EMAIL') {
      if (!session.permissions.includes('lihat_laporan')) {
        return jsonNoStore({ error: 'Akses ditolak.' }, 403);
      }
      await saveKoperasiSettingsBatch(
        { laporan_eksekutif_email: String(body?.email || '').trim() },
        session.userId
      );
      return jsonNoStore({ ok: true, message: 'Email penerima laporan eksekutif disimpan.' });
    }

    if (action === 'SEND_EXEC_NOW') {
      if (!session.permissions.includes('lihat_laporan')) {
        return jsonNoStore({ error: 'Akses ditolak.' }, 403);
      }
      const res = await runKirimLaporanEksekutif(true);
      return jsonNoStore({ ok: res.status === 'RAN', message: res.detail });
    }

    if (action === 'RUN_CRON_MANUAL') {
      if (!session.permissions.includes('kelola_pengaturan')) {
        return jsonNoStore({ error: 'Izin kelola_pengaturan diperlukan.' }, 403);
      }
      const results = await runAllKoperasiCronJobs();
      return jsonNoStore({ ok: true, results, message: 'Seluruh 9 job cron telah dieksekusi.' });
    }

    if (action === 'RESET_POIN_MANUAL') {
      if (!session.permissions.includes('kelola_pengaturan')) {
        return jsonNoStore({ error: 'Izin kelola_pengaturan diperlukan.' }, 403);
      }
      const res = await runResetPoinTahunan(true);
      return jsonNoStore({ ok: res.status === 'RAN', message: res.detail });
    }

    return jsonNoStore({ error: 'Aksi tidak dikenali.' }, 400);
  } catch {
    return jsonNoStore({ error: 'Terjadi kesalahan saat memproses aksi laporan.' }, 500);
  }
}
