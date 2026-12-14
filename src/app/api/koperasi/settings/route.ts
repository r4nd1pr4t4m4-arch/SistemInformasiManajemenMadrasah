import { NextResponse } from 'next/server';
import { requireKoperasiApiSession } from '@/lib/koperasi/session';
import { getKoperasiConfig, saveKoperasiSettingsBatch } from '@/lib/koperasi/config';
import { createKoperasiSupabaseAdminClient } from '@/lib/supabase/koperasi-admin';
import { createSupabaseAdminClient, isSupabaseAdminConfigured } from '@/lib/supabase/admin';
import {
  deleteKoperasiR2Object,
  isKoperasiR2Configured,
  uploadBufferToKoperasiR2,
} from '@/lib/storage/koperasi-r2';
import { KOPERASI_ALL_PERMISSIONS, KOPERASI_PERMISSION_MATRIX, KOPERASI_STAFF_ROLES } from '@/lib/koperasi/rbac';
import { DEFAULT_WITHDRAWAL_FEE_TIERS } from '@/lib/domain/tabungan-fee';

function jsonNoStore(body: unknown, status = 200) {
  return NextResponse.json(body, {
    status,
    headers: { 'Cache-Control': 'no-store, private' },
  });
}

export async function GET(request: Request) {
  try {
    const { session, errorResponse } = await requireKoperasiApiSession();
    if (errorResponse) {
      errorResponse.headers.set('Cache-Control', 'no-store, private');
      return errorResponse;
    }

    const { searchParams } = new URL(request.url);
    const view = searchParams.get('view') || 'settings';

    // View Manajemen Role (read-only khusus Super_Admin)
    if (view === 'roles') {
      if (!session.permissions.includes('lihat_role')) {
        return jsonNoStore({ error: 'Khusus Super Admin Koperasi.' }, 403);
      }
      const db5 = createKoperasiSupabaseAdminClient();
      const [staffRes, logRes] = await Promise.all([
        db5
          .from('koperasi_members')
          .select('id, member_code, full_name, email, staff_role, custom_permissions, status')
          .not('staff_role', 'is', null)
          .is('deleted_at', null)
          .order('full_name', { ascending: true }),
        db5
          .from('koperasi_activity_logs')
          .select('id, actor_name, action, payload, created_at')
          .in('action', ['UBAH_AKSES_KOPERASI', 'UBAH_KEBIJAKAN_GLOBAL_KOPERASI', 'UBAH_ROLE'])
          .order('created_at', { ascending: false })
          .limit(15),
      ]);

      if (staffRes.error || logRes.error) {
        return jsonNoStore({ error: 'Gagal memuat data role & staff Koperasi.' }, 500);
      }

      return jsonNoStore({
        staff: staffRes.data || [],
        logs: logRes.data || [],
        permissionCatalog: KOPERASI_ALL_PERMISSIONS,
        permissionMatrix: KOPERASI_PERMISSION_MATRIX,
        staffRoles: KOPERASI_STAFF_ROLES,
      });
    }

    if (!session.permissions.includes('kelola_pengaturan')) {
      return jsonNoStore({ error: 'Anda tidak memiliki izin kelola pengaturan.' }, 403);
    }

    const config = await getKoperasiConfig();

    // Baca tier biaya tarik DB-1 (read-only di Koperasi karena menyatu dengan DB-1)
    let db1FeeTiers = DEFAULT_WITHDRAWAL_FEE_TIERS;
    if (isSupabaseAdminConfigured()) {
      try {
        const db1 = createSupabaseAdminClient();
        const { data } = await db1
          .from('savings_withdrawal_fee_tiers')
          .select('*')
          .order('tier_order', { ascending: true });
        if (data && data.length > 0) {
          db1FeeTiers = data as typeof DEFAULT_WITHDRAWAL_FEE_TIERS;
        }
      } catch {
        // fallback default
      }
    }

    return jsonNoStore({
      config,
      db1FeeTiers,
      r2Configured: isKoperasiR2Configured(),
    });
  } catch {
    return jsonNoStore({ error: 'Terjadi kesalahan saat memuat pengaturan Koperasi.' }, 500);
  }
}

export async function POST(request: Request) {
  try {
    const { session, errorResponse } = await requireKoperasiApiSession('kelola_pengaturan');
    if (errorResponse) {
      errorResponse.headers.set('Cache-Control', 'no-store, private');
      return errorResponse;
    }

    const contentType = request.headers.get('content-type') || '';

    // Upload Logo atau QRIS ke R2 Koperasi
    if (contentType.includes('multipart/form-data')) {
      if (!isKoperasiR2Configured()) {
        return jsonNoStore({ error: 'R2 Koperasi belum dikonfigurasi.' }, 503);
      }
      const form = await request.formData();
      const kind = String(form.get('kind') || 'logo');
      const file = form.get('file');
      if (!(file instanceof File)) {
        return jsonNoStore({ error: 'File gambar wajib dipilih.' }, 400);
      }
      if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
        return jsonNoStore({ error: 'Format gambar harus JPG, PNG, atau WebP.' }, 400);
      }
      if (file.size > 2 * 1024 * 1024) {
        return jsonNoStore({ error: 'Ukuran gambar maksimal 2 MB.' }, 400);
      }

      const config = await getKoperasiConfig();
      const folder = kind === 'qris' ? 'koperasi-qris' : 'koperasi-logos';
      const settingKey = kind === 'qris' ? 'qris_image_key' : 'logo_key';
      const oldKey = kind === 'qris' ? config.qris_image_key : config.logo_key;

      const uploaded = await uploadBufferToKoperasiR2({
        folder,
        fileName: file.name,
        contentType: file.type,
        body: Buffer.from(await file.arrayBuffer()),
      });

      await saveKoperasiSettingsBatch({ [settingKey]: uploaded.objectKey }, session.userId);
      if (oldKey && oldKey !== uploaded.objectKey) {
        deleteKoperasiR2Object(oldKey).catch(() => {});
      }

      return jsonNoStore({
        ok: true,
        objectKey: uploaded.objectKey,
        proxyUrl: uploaded.proxyUrl,
        message: kind === 'qris' ? 'Gambar QRIS Koperasi berhasil diperbarui.' : 'Logo Koperasi berhasil diperbarui.',
      });
    }

    const body = (await request.json().catch(() => null)) as {
      action?: string;
      entries?: Record<string, string>;
    } | null;

    if (!body) {
      return jsonNoStore({ error: 'Payload tidak valid.' }, 400);
    }

    // Backup Manual JSON ke R2 Koperasi
    if (body.action === 'BACKUP_NOW') {
      if (!session.permissions.includes('backup_data')) {
        return jsonNoStore({ error: 'Izin backup_data diperlukan.' }, 403);
      }
      if (!isKoperasiR2Configured()) {
        return jsonNoStore({ error: 'R2 Koperasi belum dikonfigurasi.' }, 503);
      }

      const db5 = createKoperasiSupabaseAdminClient();
      const [settings, members, categories, products, transactions] = await Promise.all([
        db5.from('koperasi_settings').select('*'),
        db5.from('koperasi_members').select('*'),
        db5.from('koperasi_categories').select('*'),
        db5.from('koperasi_products').select('*'),
        db5.from('koperasi_transactions').select('*').limit(1000),
      ]);

      const snapshot = {
        exportedAt: new Date().toISOString(),
        exportedBy: session.fullName,
        tables: {
          koperasi_settings: settings.data || [],
          koperasi_members: members.data || [],
          koperasi_categories: categories.data || [],
          koperasi_products: products.data || [],
          koperasi_transactions: transactions.data || [],
        },
      };

      const stamp = new Date().toISOString().replace(/[:.]/g, '-');
      const uploaded = await uploadBufferToKoperasiR2({
        folder: 'koperasi-backups',
        fileName: `koperasi-backup-${stamp}.json`,
        contentType: 'application/json',
        body: Buffer.from(JSON.stringify(snapshot, null, 2), 'utf8'),
      });

      return jsonNoStore({
        ok: true,
        objectKey: uploaded.objectKey,
        downloadUrl: uploaded.proxyUrl,
        message: 'Backup data Koperasi berhasil disimpan ke R2 Koperasi.',
      });
    }

    if (!body.entries || typeof body.entries !== 'object') {
      return jsonNoStore({ error: 'Parameter entries diperlukan.' }, 400);
    }

    // Whitelist setting keys yang boleh diubah dari Dashboard Koperasi
    // (global_role_policies sengaja tidak dimasukkan agar tetap terpusat di Portal Utama!)
    const ALLOWED_KEYS = new Set([
      'nama_koperasi',
      'tagline',
      'deskripsi',
      'alamat',
      'no_wa',
      'email_koperasi',
      'email_admin',
      'jam_operasional',
      'tahun_berdiri',
      'jumlah_anggota_display',
      'stok_kritis_threshold',
      'rasio_poin',
      'poin_ultah',
      'pay_enable_tunai',
      'pay_enable_qris',
      'pay_enable_transfer',
      'pay_enable_saldo',
      'qris_max_amount',
      'fee_cash',
      'fee_qris_percent',
      'fee_transfer_flat',
      'bank_accounts_json',
      'logo_key',
      'qris_image_key',
    ]);

    const sanitized: Record<string, string> = {};
    for (const [k, v] of Object.entries(body.entries)) {
      if (ALLOWED_KEYS.has(k)) {
        sanitized[k] = String(v ?? '');
      }
    }

    await saveKoperasiSettingsBatch(sanitized, session.userId);
    return jsonNoStore({ ok: true, message: 'Pengaturan Koperasi berhasil disimpan.' });
  } catch {
    return jsonNoStore({ error: 'Terjadi kesalahan saat menyimpan pengaturan Koperasi.' }, 500);
  }
}
