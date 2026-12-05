export interface GroupableCbtExam {
  id: string;
  title: string;
  schedule_name?: string | null;
  grade_level?: string | null;
}

export interface GroupedCbtExamSection<T extends GroupableCbtExam> {
  groupLabel: string;
  items: T[];
}

/**
 * Mengelompokkan daftar item ujian CBT berdasarkan Jadwal Ujian Induk (`schedule_name`)
 * untuk dipakai pada dropdown `<optgroup>` di Bank Soal, Monitoring, Nilai, dan Analisis.
 */
export function groupExamsBySchedule<T extends GroupableCbtExam>(
  exams: T[]
): GroupedCbtExamSection<T>[] {
  const map = new Map<string, T[]>();
  const order: string[] = [];

  for (const ex of exams) {
    const label = (ex.schedule_name || '').trim() || 'Jadwal Ujian Lainnya';
    let list = map.get(label);
    if (!list) {
      list = [];
      map.set(label, list);
      order.push(label);
    }
    list.push(ex);
  }

  return order.map((groupLabel) => ({
    groupLabel,
    items: map.get(groupLabel) || [],
  }));
}
