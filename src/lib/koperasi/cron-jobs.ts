import crypto from 'node:crypto';
import { createKoperasiSupabaseAdminClient, isKoperasiSupabaseConfigured } from '@/lib/supabase/koperasi-admin';
import { getKoperasiConfig } from './config';
import { isKoperasiR2Configured, uploadBufferToKoperasiR2 } from '@/lib/storage/koperasi-r2';
import { isGmailSmtpConfigured, sendInstitutionalEmail } from '@/lib/email/mailer';

export interface CronJobResult {
  job: string;
  status: 'RAN' | 'SKIPPED' | 'ERROR';
  detail: string;
}

export function getWibDateParts(now = new Date()): {
  isoDate: string;
  year: number;
  month: number; // 1..12
  day: number; // 1..31
  dayOfWeek: number; // 0=Sun, 1=Mon
  mmdd: string;
  monthKey: string;
} {
  const wib = new Date(now.getTime() + 7 * 60 * 60 * 1000);
  const year = wib.getUTCFullYear();
  const month = wib.getUTCMonth() + 1;
  const day = wib.getUTCDate();
  const pad = (n: number) => String(n).padStart(2, '0');
  return {
    isoDate: `${year}-${pad(month)}-${pad(day)}`,
    year,
    month,
    day,
    dayOfWeek: wib.getUTCDay(),
    mmdd: `${pad(month)}-${pad(day)}`,
    monthKey: `${year}-${pad(month)}`,
  };
}

/**
 * Menghitung hadiah poin simpanan sukarela bulanan berdasarkan peringkat saldo:
 * #1: 15, #2: 10, #3: 5, #4+ (saldo > 0): 1.25 poin.
 */
export function computeMonthlySavingsRankBonus(rankIndexZeroBased: number, saldoSukarela: number): number {
  if (saldoSukarela <= 0) return 0;
  if (rankIndexZeroBased === 0) return 15;
  if (rankIndexZeroBased === 1) return 10;
  if (rankIndexZeroBased === 2) return 5;
  return 1.25;
}

async function hasCronRun(jobName: string, periodKey: string): Promise<boolean> {
  const db5 = createKoperasiSupabaseAdminClient();
  const { data } = await db5
    .from('koperasi_cron_runs')
    .select('job_name')
    .eq('job_name', jobName)
    .eq('run_period_key', periodKey)
    .maybeSingle();
  return Boolean(data);
}

async function markCronRun(jobName: string, periodKey: string, summary: Record<string, unknown>) {
  const db5 = createKoperasiSupabaseAdminClient();
  await db5.from('koperasi_cron_runs').upsert(
    {
      job_name: jobName,
      run_period_key: periodKey,
      status: 'SUCCESS',
      summary,
      ran_at: new Date().toISOString(),
    },
    { onConflict: 'job_name,run_period_key' }
  );
}

export async function runResetPoinTahunan(force = false): Promise<CronJobResult> {
  const wib = getWibDateParts();
  if (!force && !(wib.month === 1 && wib.day === 1)) {
    return { job: 'resetPoinTahunan', status: 'SKIPPED', detail: 'Bukan tanggal 1 Januari.' };
  }
  const periodKey = force ? `manual-${wib.isoDate}` : `${wib.year}-01-01`;
  if (await hasCronRun('resetPoinTahunan', periodKey)) {
    return { job: 'resetPoinTahunan', status: 'SKIPPED', detail: `Sudah dijalankan (${periodKey}).` };
  }

  const db5 = createKoperasiSupabaseAdminClient();
  const { data: members } = await db5
    .from('koperasi_members')
    .select('id, poin_balance')
    .gt('poin_balance', 0)
    .is('deleted_at', null);

  let resetCount = 0;
  for (const m of members || []) {
    const prev = Number(m.poin_balance || 0);
    await db5
      .from('koperasi_members')
      .update({ poin_balance: 0, updated_at: new Date().toISOString() })
      .eq('id', m.id);
    await db5.from('koperasi_point_ledger').insert({
      member_id: m.id,
      direction: 'OUT',
      points: prev,
      multiplier: 1,
      balance_after: 0,
      source_type: 'RESET_TAHUNAN',
      ref_id: periodKey,
      notes: `Reset poin tahunan (${periodKey})`,
    });
    resetCount++;
  }

  await markCronRun('resetPoinTahunan', periodKey, { resetCount });
  return { job: 'resetPoinTahunan', status: 'RAN', detail: `${resetCount} akun direset ke 0 poin.` };
}

export async function runKirimLaporanEksekutif(force = false): Promise<CronJobResult> {
  const wib = getWibDateParts();
  if (!force && wib.day !== 1) {
    return { job: 'kirimLaporanEksekutif', status: 'SKIPPED', detail: 'Bukan tanggal 1.' };
  }
  const periodKey = force ? `manual-${wib.isoDate}-${Date.now()}` : wib.monthKey;
  if (!force && (await hasCronRun('kirimLaporanEksekutif', periodKey))) {
    return { job: 'kirimLaporanEksekutif', status: 'SKIPPED', detail: 'Sudah dikirim bulan ini.' };
  }

  const config = await getKoperasiConfig();
  const targetEmail = config.laporan_eksekutif_email || config.email_admin;
  if (!targetEmail || !isGmailSmtpConfigured()) {
    return { job: 'kirimLaporanEksekutif', status: 'SKIPPED', detail: 'Email penerima atau SMTP belum siap.' };
  }

  const db5 = createKoperasiSupabaseAdminClient();
  const [{ count: activeMembers }, { data: trxRows }, { data: members }] = await Promise.all([
    db5.from('koperasi_members').select('id', { count: 'exact', head: true }).eq('status', 'Aktif').is('deleted_at', null),
    db5.from('koperasi_transactions').select('grand_total').eq('status', 'Selesai'),
    db5.from('koperasi_members').select('simpanan_pokok, simpanan_wajib, simpanan_sukarela').is('deleted_at', null),
  ]);

  const omzet = (trxRows || []).reduce((s, t) => s + Number(t.grand_total || 0), 0);
  const totalSimpanan = (members || []).reduce(
    (s, m) => s + Number(m.simpanan_pokok || 0) + Number(m.simpanan_wajib || 0) + Number(m.simpanan_sukarela || 0),
    0
  );

  await sendInstitutionalEmail({
    senderLabel: config.nama_koperasi,
    to: targetEmail,
    subject: `Laporan Eksekutif Bulanan — ${config.nama_koperasi} (${wib.monthKey})`,
    text: `Ringkasan ${config.nama_koperasi}: Anggota Aktif ${activeMembers || 0}, Total Omzet Selesai Rp ${omzet.toLocaleString('id-ID')}, Total Simpanan Rp ${totalSimpanan.toLocaleString('id-ID')}.`,
    html: `<div style="font-family:sans-serif;max-width:560px;padding:20px;border:1px solid #e2e8f0;border-radius:12px;">
      <h2 style="margin:0 0 12px;color:#065f46;">Laporan Eksekutif ${config.nama_koperasi}</h2>
      <p style="font-size:13px;color:#475569;">Periode: <b>${wib.monthKey}</b></p>
      <ul style="font-size:14px;color:#0f172a;line-height:1.8;">
        <li>Anggota Aktif: <b>${activeMembers || 0}</b></li>
        <li>Transaksi Selesai: <b>${(trxRows || []).length}</b></li>
        <li>Total Omzet: <b>Rp ${omzet.toLocaleString('id-ID')}</b></li>
        <li>Akumulasi Simpanan: <b>Rp ${totalSimpanan.toLocaleString('id-ID')}</b></li>
      </ul>
    </div>`,
  });

  if (!force) await markCronRun('kirimLaporanEksekutif', periodKey, { targetEmail, omzet });
  return { job: 'kirimLaporanEksekutif', status: 'RAN', detail: `Terkirim ke ${targetEmail}.` };
}

/**
 * Dispatcher tunggal untuk SELURUH 9 tugas terjadwal Koperasi (dipanggil oleh /api/koperasi/cron).
 */
export async function runAllKoperasiCronJobs(): Promise<CronJobResult[]> {
  if (!isKoperasiSupabaseConfigured()) {
    return [{ job: 'all', status: 'SKIPPED', detail: 'DB-5 belum dikonfigurasi.' }];
  }

  const db5 = createKoperasiSupabaseAdminClient();
  const config = await getKoperasiConfig();
  const wib = getWibDateParts();
  const results: CronJobResult[] = [];

  // 1. sinkronkanStatusProgramSelesai (harian)
  try {
    const { data: expiredProgs } = await db5
      .from('koperasi_voucher_programs')
      .update({ status: 'Selesai', updated_at: new Date().toISOString() })
      .eq('status', 'Aktif')
      .lt('end_date', wib.isoDate)
      .select('id');
    results.push({
      job: 'sinkronkanStatusProgramSelesai',
      status: 'RAN',
      detail: `${(expiredProgs || []).length} program ditutup.`,
    });
  } catch (e) {
    results.push({ job: 'sinkronkanStatusProgramSelesai', status: 'ERROR', detail: String(e) });
  }

  // 2. resetPoinTahunan (1 Januari)
  results.push(await runResetPoinTahunan(false));

  // 3. hadiahPoinSimpananBulanan (tgl 1, skip Jan & Jul)
  try {
    if (wib.day === 1 && wib.month !== 1 && wib.month !== 7 && !(await hasCronRun('hadiahPoinSimpananBulanan', wib.monthKey))) {
      const { data: savMembers } = await db5
        .from('koperasi_members')
        .select('id, poin_balance, simpanan_sukarela')
        .eq('status', 'Aktif')
        .gt('simpanan_sukarela', 0)
        .is('deleted_at', null)
        .order('simpanan_sukarela', { ascending: false });

      let awarded = 0;
      for (let i = 0; i < (savMembers || []).length; i++) {
        const m = savMembers![i];
        const bonus = computeMonthlySavingsRankBonus(i, Number(m.simpanan_sukarela || 0));
        if (bonus <= 0) continue;
        const nextPts = Math.round((Number(m.poin_balance || 0) + bonus) * 100) / 100;
        await db5.from('koperasi_members').update({ poin_balance: nextPts }).eq('id', m.id);
        await db5.from('koperasi_point_ledger').insert({
          member_id: m.id,
          direction: 'IN',
          points: bonus,
          multiplier: 1,
          balance_after: nextPts,
          source_type: 'HADIAH_BULANAN',
          ref_id: wib.monthKey,
          notes: `Hadiah poin simpanan bulanan peringkat #${i + 1}`,
        });
        awarded++;
      }
      await markCronRun('hadiahPoinSimpananBulanan', wib.monthKey, { awarded });
      results.push({ job: 'hadiahPoinSimpananBulanan', status: 'RAN', detail: `${awarded} anggota diberi bonus.` });
    } else {
      results.push({ job: 'hadiahPoinSimpananBulanan', status: 'SKIPPED', detail: 'Bukan jadwal atau sudah jalan.' });
    }
  } catch (e) {
    results.push({ job: 'hadiahPoinSimpananBulanan', status: 'ERROR', detail: String(e) });
  }

  // 4. backupOtomatisR2 (Mingguan setiap Senin)
  try {
    const weekKey = `${wib.isoDate}`;
    if (wib.dayOfWeek === 1 && isKoperasiR2Configured() && !(await hasCronRun('backupOtomatisR2', weekKey))) {
      const [settings, members, products] = await Promise.all([
        db5.from('koperasi_settings').select('*'),
        db5.from('koperasi_members').select('*'),
        db5.from('koperasi_products').select('*'),
      ]);
      const body = Buffer.from(
        JSON.stringify(
          { exportedAt: new Date().toISOString(), settings: settings.data, members: members.data, products: products.data },
          null,
          2
        ),
        'utf8'
      );
      await uploadBufferToKoperasiR2({
        folder: 'koperasi-backups',
        fileName: `auto-backup-${weekKey}.json`,
        contentType: 'application/json',
        body,
      });
      await markCronRun('backupOtomatisR2', weekKey, { size: body.length });
      results.push({ job: 'backupOtomatisR2', status: 'RAN', detail: 'Backup mingguan tersimpan ke R2.' });
    } else {
      results.push({ job: 'backupOtomatisR2', status: 'SKIPPED', detail: 'Bukan hari Senin / R2 belum aktif.' });
    }
  } catch (e) {
    results.push({ job: 'backupOtomatisR2', status: 'ERROR', detail: String(e) });
  }

  // 5. kirimLaporanEksekutif (tgl 1 tiap bulan)
  results.push(await runKirimLaporanEksekutif(false));

  // 6 & 7. cekPoinUlangTahun + cekUlangTahunVoucher (harian)
  try {
    const { data: activeMembers } = await db5
      .from('koperasi_members')
      .select('id, full_name, birth_date, poin_balance')
      .eq('status', 'Aktif')
      .not('birth_date', 'is', null)
      .is('deleted_at', null);

    const birthdayMembers = (activeMembers || []).filter(
      (m) => String(m.birth_date || '').slice(5, 10) === wib.mmdd
    );

    if (birthdayMembers.length > 0 && !(await hasCronRun('cekPoinUlangTahun', wib.isoDate))) {
      for (const m of birthdayMembers) {
        if (config.poin_ultah > 0) {
          const nextPts = Math.round((Number(m.poin_balance || 0) + config.poin_ultah) * 100) / 100;
          await db5.from('koperasi_members').update({ poin_balance: nextPts }).eq('id', m.id);
          await db5.from('koperasi_point_ledger').insert({
            member_id: m.id,
            direction: 'IN',
            points: config.poin_ultah,
            multiplier: 1,
            balance_after: nextPts,
            source_type: 'ULTAH',
            ref_id: wib.isoDate,
            notes: `Bonus poin ulang tahun (${wib.isoDate})`,
          });
        }
        await db5.from('koperasi_notifications').insert({
          member_id: m.id,
          title: 'Selamat Ulang Tahun!',
          message: `Selamat ulang tahun ${m.full_name}! Anda memperoleh bonus +${config.poin_ultah} poin loyalitas.`,
          type: 'success',
        });
      }
      await markCronRun('cekPoinUlangTahun', wib.isoDate, { count: birthdayMembers.length });
    }
    results.push({
      job: 'cekPoinUlangTahun',
      status: birthdayMembers.length > 0 ? 'RAN' : 'SKIPPED',
      detail: `${birthdayMembers.length} anggota berulang tahun hari ini.`,
    });

    // Voucher ulang tahun dari program EVENT_OTOMATIS
    let bdayVouchers = 0;
    if (birthdayMembers.length > 0 && !(await hasCronRun('cekUlangTahunVoucher', wib.isoDate))) {
      const { data: bdayProgs } = await db5
        .from('koperasi_voucher_programs')
        .select('*')
        .eq('status', 'Aktif')
        .eq('mechanism', 'EVENT_OTOMATIS')
        .eq('event_trigger', 'ULANG_TAHUN_ANGGOTA');
      for (const prog of bdayProgs || []) {
        for (const m of birthdayMembers) {
          await db5.from('koperasi_vouchers').insert({
            code: `BDAY-${crypto.randomBytes(3).toString('hex').toUpperCase()}`,
            scope: 'PERSONAL',
            member_id: m.id,
            voucher_type: prog.voucher_type,
            value: Number(prog.voucher_value),
            min_purchase: Number(prog.min_purchase || 0),
            source: 'PROGRAM',
            program_id: prog.id,
            status: 'Aktif',
            expires_at: new Date(Date.now() + Number(prog.validity_days || 14) * 86400000).toISOString(),
          });
          bdayVouchers++;
        }
      }
      await markCronRun('cekUlangTahunVoucher', wib.isoDate, { bdayVouchers });
    }
    results.push({ job: 'cekUlangTahunVoucher', status: 'RAN', detail: `${bdayVouchers} voucher ultah diterbitkan.` });
  } catch (e) {
    results.push({ job: 'cekPoinDanVoucherUltah', status: 'ERROR', detail: String(e) });
  }

  // 8. cekJatuhTempoHarian (pengingat H-3 s/d H-0)
  try {
    const h3 = new Date(Date.now() + 3 * 86400000).toISOString().slice(0, 10);
    const { data: dueScheds } = await db5
      .from('koperasi_installment_schedules')
      .select('id, installment_id, installment_number, due_date, base_amount')
      .eq('status', 'Belum Lunas')
      .lte('due_date', h3)
      .limit(100);
    results.push({
      job: 'cekJatuhTempoHarian',
      status: 'RAN',
      detail: `${(dueScheds || []).length} jadwal angsuran mendekati/melewati jatuh tempo.`,
    });
  } catch (e) {
    results.push({ job: 'cekJatuhTempoHarian', status: 'ERROR', detail: String(e) });
  }

  // 9. cekStokKritis (harian)
  try {
    const { data: lowStock } = await db5
      .from('koperasi_products')
      .select('name, stock')
      .eq('is_active', true)
      .lt('stock', config.stok_kritis_threshold);

    if ((lowStock || []).length > 0 && config.email_admin && isGmailSmtpConfigured() && !(await hasCronRun('cekStokKritis', wib.isoDate))) {
      const listHtml = (lowStock || []).map((p) => `<li>${p.name} (sisa ${p.stock})</li>`).join('');
      await sendInstitutionalEmail({
        senderLabel: config.nama_koperasi,
        to: config.email_admin,
        subject: `[Stok Kritis] ${(lowStock || []).length} Produk Perlu Restock — ${config.nama_koperasi}`,
        text: `Terdapat ${(lowStock || []).length} produk dengan stok di bawah batas kritis.`,
        html: `<p>Berikut daftar produk dengan stok kritis (&lt; ${config.stok_kritis_threshold}):</p><ul>${listHtml}</ul>`,
      });
      await markCronRun('cekStokKritis', wib.isoDate, { count: (lowStock || []).length });
    }
    results.push({
      job: 'cekStokKritis',
      status: 'RAN',
      detail: `${(lowStock || []).length} produk stok kritis.`,
    });
  } catch (e) {
    results.push({ job: 'cekStokKritis', status: 'ERROR', detail: String(e) });
  }

  return results;
}
