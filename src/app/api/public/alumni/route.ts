import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { createSupabaseAdminClient, isSupabaseAdminConfigured } from '@/lib/supabase/admin';
import { verifyCaptchaToken } from '@/lib/security/captcha-server';
import type { CaptchaPayload } from '@/lib/security/captcha-types';
import { sanitizeApiError } from '@/lib/security/api-error';
import { enforceProxyRateLimit } from '@/lib/storage/safe-file-proxy';
import {
  ALL_ALUMNI_ACTIVITIES,
  ALL_ENTRY_PATHWAYS,
  getEducationStageGroup,
  isContinuingStudyActivity,
} from '@/lib/alumni/education-level';
import { notifyPublicAlumniSubmitted } from '@/lib/notifications/event-hooks';

const PublicTracerSchema = z.object({
  full_name: z.string().trim().min(2).max(150),
  nisn: z
    .string()
    .trim()
    .refine((v) => v === '' || /^\d{10}$/.test(v), 'NISN harus berupa 10 digit angka.')
    .optional()
    .default(''),
  graduation_year: z.number().int().min(1980).max(2100),
  current_activity: z.enum(ALL_ALUMNI_ACTIVITIES),
  institution_or_company: z.string().trim().max(180).optional().default(''),
  major_or_position: z.string().trim().max(180).optional().default(''),
  entry_pathway: z.enum(ALL_ENTRY_PATHWAYS).optional().nullable(),
  city: z.string().trim().max(120).optional().default(''),
  testimonial: z.string().trim().max(1500).optional().default(''),
  is_public_consent: z.boolean().optional().default(true),
  feedback_rating: z.number().int().min(1).max(5).optional().nullable(),
  feedback_notes: z.string().trim().max(1000).optional().default(''),
  captcha: z.custom<CaptchaPayload>().optional(),
});

export async function GET() {
  if (!isSupabaseAdminConfigured()) {
    return NextResponse.json({
      educationLevel: 'MA',
      stageGroup: 'MENENGAH_ATAS',
      stats: {
        total: 0,
        continuingCount: 0,
        continuingRate: 0,
        byActivity: {},
        kuliah: 0,
        bekerja: 0,
        wirausaha: 0,
        pesantren: 0,
        lainnya: 0,
      },
      byYear: [],
      topDestinations: [],
      alumni: [],
      boardPosts: [],
    });
  }

  const supabase = createSupabaseAdminClient();
  const [settingsRes, alumniRes, postsRes, boardRes] = await Promise.all([
    supabase.from('institution_settings').select('education_level').limit(1).maybeSingle(),
    supabase
      .from('alumni_tracers')
      .select(
        'id, full_name, graduation_year, current_activity, institution_or_company, major_or_position, entry_pathway, city, testimonial'
      )
      .eq('verification_status', 'APPROVED')
      .eq('is_public_consent', true)
      .order('graduation_year', { ascending: false })
      .limit(300),
    supabase
      .from('posts')
      .select('slug, title, featured_alumni_id')
      .eq('status', 'PUBLISHED')
      .not('featured_alumni_id', 'is', null),
    supabase
      .from('alumni_board_posts')
      .select('id, title, category, content, event_date, location_or_url, target_audience, submitted_by_name, created_at')
      .eq('status', 'PUBLISHED')
      .order('created_at', { ascending: false })
      .limit(30),
  ]);

  if (alumniRes.error) {
    return NextResponse.json({ error: sanitizeApiError(alumniRes.error) }, { status: 500 });
  }

  const educationLevel = (settingsRes.data?.education_level as string) || 'MA';
  const stageGroup = getEducationStageGroup(educationLevel);
  const rows = alumniRes.data || [];

  const byActivity: Record<string, number> = {};
  let continuingCount = 0;
  const destinationMap = new Map<string, number>();

  for (const r of rows) {
    const act = String(r.current_activity || 'LAINNYA');
    byActivity[act] = (byActivity[act] || 0) + 1;
    if (isContinuingStudyActivity(act)) {
      continuingCount += 1;
    }
    const inst = String(r.institution_or_company || '').trim();
    if (inst) {
      destinationMap.set(inst, (destinationMap.get(inst) || 0) + 1);
    }
  }

  const stats = {
    total: rows.length,
    continuingCount,
    continuingRate: rows.length > 0 ? Math.round((continuingCount / rows.length) * 100) : 0,
    byActivity,
    kuliah: byActivity.KULIAH || 0,
    bekerja: byActivity.BEKERJA || 0,
    wirausaha: byActivity.WIRAUSAHA || 0,
    pesantren: byActivity.PESANTREN || 0,
    lainnya: byActivity.LAINNYA || 0,
  };

  const yearMap = new Map<number, number>();
  for (const r of rows) {
    const y = Number(r.graduation_year || 0);
    if (y > 0) yearMap.set(y, (yearMap.get(y) || 0) + 1);
  }
  const byYear = Array.from(yearMap.entries())
    .map(([year, count]) => ({ year, count }))
    .sort((a, b) => b.year - a.year)
    .slice(0, 8);

  const topDestinations = Array.from(destinationMap.entries())
    .map(([name, count]) => ({ name, count }))
    .sort((a, b) => b.count - a.count)
    .slice(0, 10);

  const featuredPostMap = new Map<string, { slug: string; title: string }>();
  for (const p of postsRes.data || []) {
    if (p.featured_alumni_id) {
      featuredPostMap.set(String(p.featured_alumni_id), {
        slug: String(p.slug),
        title: String(p.title),
      });
    }
  }

  const alumni = rows.slice(0, 60).map((row) => {
    const post = featuredPostMap.get(String(row.id));
    return {
      ...row,
      featured_post_slug: post?.slug || null,
      featured_post_title: post?.title || null,
    };
  });

  return NextResponse.json({
    educationLevel,
    stageGroup,
    stats,
    byYear,
    topDestinations,
    alumni,
    boardPosts: boardRes.error ? [] : boardRes.data || [],
  });
}

export async function POST(request: NextRequest) {
  const rateLimitRes = await enforceProxyRateLimit(request, 'pub-alumni-tracer', {
    ttlSeconds: 300,
    maxRequests: 10,
    lockoutMs: 300_000,
  });
  if (rateLimitRes) return rateLimitRes;

  if (!isSupabaseAdminConfigured()) {
    return NextResponse.json({ error: 'Supabase belum dikonfigurasi.' }, { status: 503 });
  }

  try {
    const body = await request.json();
    const parsed = PublicTracerSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        {
          error:
            parsed.error.issues[0]?.message ||
            'Data tracer study alumni belum lengkap atau tidak valid.',
        },
        { status: 400 }
      );
    }

    const captchaCheck = await verifyCaptchaToken(parsed.data.captcha, request, {
      action: 'alumni',
    });
    if (!captchaCheck.success) {
      return NextResponse.json(
        {
          error: captchaCheck.error || 'Verifikasi CAPTCHA gagal.',
          turnstileUnavailable: Boolean(captchaCheck.turnstileUnavailable),
        },
        { status: 403 }
      );
    }

    const supabase = createSupabaseAdminClient();
    const {
      full_name,
      nisn,
      graduation_year,
      current_activity,
      institution_or_company,
      major_or_position,
      entry_pathway,
      city,
      testimonial,
      is_public_consent,
      feedback_rating,
      feedback_notes,
    } = parsed.data;

    let studentId: string | null = null;
    if (nisn) {
      const { data: studentMatch } = await supabase
        .from('students')
        .select('id')
        .eq('nisn', nisn)
        .maybeSingle();
      if (studentMatch?.id) {
        studentId = String(studentMatch.id);
      }
    }

    const { data, error } = await supabase
      .from('alumni_tracers')
      .insert({
        student_id: studentId,
        full_name,
        nisn: nisn || null,
        graduation_year,
        current_activity,
        institution_or_company: institution_or_company || null,
        major_or_position: major_or_position || null,
        entry_pathway: entry_pathway || null,
        city: city || null,
        testimonial: testimonial || null,
        is_public_consent,
        feedback_rating: feedback_rating ?? null,
        feedback_notes: feedback_notes || null,
        verification_status: 'PENDING_VERIFICATION',
      })
      .select('id, full_name, graduation_year, verification_status')
      .single();

    if (error || !data) {
      return NextResponse.json({ error: sanitizeApiError(error) }, { status: 500 });
    }

    await notifyPublicAlumniSubmitted({
      tracerId: String(data.id),
      fullName: String(data.full_name),
      graduationYear: Number(data.graduation_year),
    });

    return NextResponse.json({
      alumni: data,
      message:
        'Terima kasih! Data tracer study Anda telah diterima dan sedang menunggu verifikasi Operator/Humas/BK sebelum tampil di direktori publik.',
    });
  } catch {
    return NextResponse.json({ error: 'Gagal mengirim data tracer alumni.' }, { status: 500 });
  }
}
