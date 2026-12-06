import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { createSupabaseAdminClient, isSupabaseAdminConfigured } from '@/lib/supabase/admin';
import { requireApiRoles } from '@/lib/auth/api-guard';
import { sanitizeApiError } from '@/lib/security/api-error';
import { ALUMNI_DOC_MANAGER_ROLES } from '@/lib/alumni/graduation-documents';

const AccessUpdateSchema = z.discriminatedUnion('mode', [
  z.object({
    mode: z.literal('SINGLE'),
    student_id: z.string().uuid(),
    allowed: z.boolean(),
  }),
  z.object({
    mode: z.literal('BULK_IDS'),
    student_ids: z.array(z.string().uuid()).min(1).max(500),
    allowed: z.boolean(),
  }),
  z.object({
    mode: z.literal('BY_YEAR'),
    graduation_year: z.number().int().min(1980).max(2100),
    allowed: z.boolean(),
  }),
]);

/**
 * PATCH /api/sdm/alumni/documents/access
 * Mengatur izin lihat & unduh dokumen kelulusan alumni (`can_access_graduation_docs`)
 * secara satuan, massal berdasarkan ID terpilih, maupun massal per Tahun Lulus (Angkatan).
 */
export async function PATCH(request: NextRequest) {
  const guard = await requireApiRoles([...ALUMNI_DOC_MANAGER_ROLES]);
  if (guard.errorResponse) return guard.errorResponse;

  if (!isSupabaseAdminConfigured()) {
    return NextResponse.json({ error: 'Supabase belum dikonfigurasi.' }, { status: 503 });
  }

  try {
    const body = await request.json();
    const parsed = AccessUpdateSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || 'Payload pengaturan akses dokumen tidak valid.' },
        { status: 400 }
      );
    }

    const data = parsed.data;
    const supabase = createSupabaseAdminClient();
    const nowIso = new Date().toISOString();

    let query = supabase
      .from('students')
      .update({
        can_access_graduation_docs: data.allowed,
        updated_at: nowIso,
      })
      .eq('status', 'LULUS');

    if (data.mode === 'SINGLE') {
      query = query.eq('id', data.student_id);
    } else if (data.mode === 'BULK_IDS') {
      query = query.in('id', data.student_ids);
    } else if (data.mode === 'BY_YEAR') {
      query = query.eq('graduation_year', data.graduation_year);
    }

    const { data: updatedRows, error } = await query.select('id');
    if (error) {
      return NextResponse.json({ error: sanitizeApiError(error) }, { status: 500 });
    }

    const updatedCount = updatedRows?.length ?? 0;
    const actionLabel = data.allowed ? 'dibuka' : 'dikunci';

    return NextResponse.json({
      ok: true,
      allowed: data.allowed,
      updatedCount,
      message:
        updatedCount > 0
          ? `Akses dokumen kelulusan berhasil ${actionLabel} untuk ${updatedCount} alumni.`
          : 'Tidak ada data alumni (status LULUS) yang cocok untuk diperbarui.',
    });
  } catch (err) {
    return NextResponse.json(
      { error: sanitizeApiError(err, 'Gagal memperbarui izin akses dokumen alumni.') },
      { status: 500 }
    );
  }
}
