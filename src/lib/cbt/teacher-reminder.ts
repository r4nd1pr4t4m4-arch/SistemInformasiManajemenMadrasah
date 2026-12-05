import type { SupabaseClient } from '@supabase/supabase-js';
import type { ExamQuotaShortage } from '@/lib/domain/cbt';
import { PERMISSIONS } from '@/lib/auth/rbac';
import { dispatchNotification } from '@/lib/notifications/dispatcher';
import {
  formatWibDateTime,
  isGmailSmtpConfigured,
  sendInstitutionalEmail,
} from '@/lib/email/mailer';

export type CbtTeacherReminderStage = 'H72' | 'H24' | 'ACTIVATION_BLOCKED';

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/**
 * Mengirimkan notifikasi In-App dan Email kepada guru pengampu mapel+rombel terkait
 * (atau fallback ke pembuat jadwal `created_by`) apabila soal belum memenuhi kuota maksimal.
 * Dideduplikasi per `(exam_id, teacher_user_id, reminder_stage)` pada `cbt_teacher_notifications_log`.
 */
export async function notifyTeachersForIncompleteExam(params: {
  cbtDb: SupabaseClient;
  mainDb: SupabaseClient;
  exam: {
    id: string;
    title: string;
    subject_id: string;
    academic_year_id?: string | null;
    classroom_ids?: string[] | null;
    start_at?: string | null;
    created_by?: string | null;
  };
  shortages: ExamQuotaShortage[];
  stage: CbtTeacherReminderStage;
  subjectName?: string | null;
}): Promise<{ notifiedCount: number }> {
  const { cbtDb, mainDb, exam, shortages, stage, subjectName } = params;
  if (shortages.length === 0) return { notifiedCount: 0 };

  const clsIds = Array.isArray(exam.classroom_ids) ? exam.classroom_ids.filter(Boolean) : [];
  const recipientSet = new Set<string>();

  if (exam.subject_id && clsIds.length > 0) {
    let schedQuery = mainDb
      .from('schedules')
      .select('teacher_id, teacher:teachers_staff(profile_id)')
      .eq('subject_id', exam.subject_id)
      .in('classroom_id', clsIds);

    if (exam.academic_year_id) {
      schedQuery = schedQuery.eq('academic_year_id', exam.academic_year_id);
    }

    const { data: schedRows } = await schedQuery;
    for (const row of schedRows || []) {
      const t = Array.isArray(row.teacher) ? row.teacher[0] : row.teacher;
      const pid = (t as { profile_id?: string | null } | null)?.profile_id;
      if (pid && typeof pid === 'string') {
        recipientSet.add(pid.trim());
      }
    }
  }

  if (recipientSet.size === 0 && exam.created_by) {
    const fallbackId = String(exam.created_by).trim();
    if (fallbackId) recipientSet.add(fallbackId);
  }

  // Untuk pengingat berkala H-72 jam & H-24 jam, sertakan juga seluruh Admin CBT aktif
  if (stage === 'H72' || stage === 'H24') {
    const [{ data: adminPrimary }, { data: adminExtra }] = await Promise.all([
      mainDb
        .from('profiles')
        .select('id')
        .eq('is_active', true)
        .in('primary_role', PERMISSIONS.CBT_ADMIN_MANAGE),
      mainDb
        .from('user_roles')
        .select('user_id')
        .in('role', PERMISSIONS.CBT_ADMIN_MANAGE),
    ]);
    for (const r of adminPrimary || []) {
      if (r.id) recipientSet.add(String(r.id).trim());
    }
    for (const r of adminExtra || []) {
      if (r.user_id) recipientSet.add(String(r.user_id).trim());
    }
  }

  const candidateIds = Array.from(recipientSet);
  if (candidateIds.length === 0) return { notifiedCount: 0 };

  const { data: alreadySent } = await cbtDb
    .from('cbt_teacher_notifications_log')
    .select('teacher_user_id')
    .eq('exam_id', exam.id)
    .eq('reminder_stage', stage)
    .in('teacher_user_id', candidateIds);

  const sentSet = new Set(
    (alreadySent || []).map((r) => String(r.teacher_user_id || '').trim()).filter(Boolean)
  );
  const pendingIds = candidateIds.filter((id) => !sentSet.has(id));
  if (pendingIds.length === 0) return { notifiedCount: 0 };

  const { data: profiles } = await mainDb
    .from('profiles')
    .select('id, email, full_name')
    .eq('is_active', true)
    .in('id', pendingIds);

  const profileMap = new Map(
    (profiles || []).map((p) => [
      String(p.id),
      {
        id: String(p.id),
        email: typeof p.email === 'string' ? p.email.trim() : '',
        full_name: (p.full_name as string | null) || 'Bapak/Ibu Guru',
      },
    ])
  );
  const activePendingIds = pendingIds.filter((id) => profileMap.has(id));
  if (activePendingIds.length === 0) return { notifiedCount: 0 };

  const shortageText = shortages
    .map((s) => `${s.label} (${s.actual}/${s.target})`)
    .join(', ');

  const startText = exam.start_at
    ? formatWibDateTime(new Date(exam.start_at))
    : 'Jadwal belum ditentukan';
  const subjectLabel = subjectName ? ` (${subjectName})` : '';

  const titleByStage: Record<CbtTeacherReminderStage, string> = {
    H72: `[Pengingat CBT H-72 Jam] Soal Belum Lengkap: ${exam.title}`,
    H24: `[Pengingat CBT H-24 Jam] Soal Belum Lengkap: ${exam.title}`,
    ACTIVATION_BLOCKED: `[Ujian Gagal Aktif Otomatis] Lengkapi Soal CBT: ${exam.title}`,
  };

  const bodyText =
    stage === 'ACTIVATION_BLOCKED'
      ? `Ujian "${exam.title}"${subjectLabel} gagal diaktifkan otomatis pada jadwal mulai (${startText}) karena kuota tipe soal belum lengkap: ${shortageText}. Segera lengkapi di Bank Soal CBT.`
      : `Ujian "${exam.title}"${subjectLabel} akan dimulai pada ${startText}, namun butir soal belum memenuhi kuota maksimal: ${shortageText}.`;

  let notifiedCount = 0;

  for (const uid of activePendingIds) {
    const prof = profileMap.get(uid);
    if (!prof) continue;
    let delivered = false;

    try {
      await dispatchNotification({
        categoryKey: 'PENGINGAT_TERJADWAL',
        title: titleByStage[stage],
        body: bodyText,
        url: `/portal/cbt/bank-soal?exam_id=${exam.id}`,
        sourceType: 'CRON',
        dedupeKey: `cbt-incomplete-${exam.id}-${stage}-${uid}`,
        dedupeWindowMinutes: 1440,
        target: { userIds: [uid] },
      });
      delivered = true;
    } catch (err) {
      console.error('[notifyTeachersForIncompleteExam] Gagal dispatch in-app notif:', err);
    }

    if (isGmailSmtpConfigured() && prof.email) {
      try {
        const shortageListHtml = shortages
          .map(
            (s) =>
              `<li><strong>${escapeHtml(s.label)}</strong>: ${s.actual} / ${s.target} butir</li>`
          )
          .join('');
        await sendInstitutionalEmail({
          senderLabel: 'SiM-M CBT — Kelengkapan Soal',
          to: prof.email,
          subject: titleByStage[stage],
          html: `<p>Assalamu'alaikum ${escapeHtml(prof.full_name)},</p><p>${escapeHtml(
            stage === 'ACTIVATION_BLOCKED'
              ? `Jadwal ujian CBT "${exam.title}"${subjectLabel} tidak dapat diaktifkan otomatis karena jumlah butir soal belum mencapai kuota maksimal yang ditetapkan:`
              : `Jadwal ujian CBT "${exam.title}"${subjectLabel} (Mulai: ${startText}) belum memenuhi kuota maksimal butir soal:`
          )}</p><ul>${shortageListHtml}</ul><p>Silakan lanjutkan pengisian soal melalui <strong>Portal → CBT → Bank Soal</strong> agar ujian dapat diaktifkan.</p>`,
          text: `Assalamu'alaikum ${prof.full_name},\n\n${bodyText}\n\nKekurangan:\n${shortages
            .map((s) => `- ${s.label}: ${s.actual}/${s.target} butir`)
            .join('\n')}\n\nSilakan lengkapi melalui Portal -> CBT -> Bank Soal.`,
        });
        delivered = true;
      } catch (mailErr) {
        console.error('[notifyTeachersForIncompleteExam] Gagal kirim email guru:', mailErr);
      }
    }

    if (!delivered) continue;

    await cbtDb.from('cbt_teacher_notifications_log').upsert(
      {
        exam_id: exam.id,
        teacher_user_id: uid,
        reminder_stage: stage,
      },
      { onConflict: 'exam_id,teacher_user_id,reminder_stage', ignoreDuplicates: true }
    );

    notifiedCount += 1;
  }

  return { notifiedCount };
}
