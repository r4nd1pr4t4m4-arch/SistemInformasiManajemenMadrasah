'use client';

import { useMemo, useState } from 'react';
import { Calendar, ChevronLeft, ChevronRight, Download } from 'lucide-react';
import { getWibTodayDateString } from '@/lib/domain/jtm-late-penalty';

export interface VisualCalendarEvent {
  id: string;
  event_date: string;
  title: string;
  category: string;
  description?: string | null;
}

function addOneDayIso(dateStr: string): string {
  const d = new Date(`${dateStr}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return dateStr.replace(/-/g, '');
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10).replace(/-/g, '');
}

function getCategoryPillClass(category: string): string {
  if (category === 'LIBUR_BERBAYAR') return 'bg-emerald-100 text-emerald-800 hover:bg-emerald-200';
  if (category === 'LIBUR_TIDAK_BERBAYAR') return 'bg-rose-100 text-rose-800 hover:bg-rose-200';
  if (category === 'AGENDA_KHUSUS') return 'bg-amber-100 text-amber-800 hover:bg-amber-200';
  return 'bg-sky-100 text-sky-800 hover:bg-sky-200';
}

export function exportCalendarToIcs(
  events: VisualCalendarEvent[],
  calendarName = 'Kalender Pendidikan SiM-M'
) {
  if (events.length === 0) return;
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//SiM-M//Kalender Pendidikan//ID',
    `X-WR-CALNAME:${calendarName}`,
  ];
  for (const ev of events) {
    const dtStart = ev.event_date.replace(/-/g, '');
    const dtEnd = addOneDayIso(ev.event_date);
    lines.push(
      'BEGIN:VEVENT',
      `UID:${ev.id}@simms.local`,
      `DTSTART;VALUE=DATE:${dtStart}`,
      `DTEND;VALUE=DATE:${dtEnd}`,
      `SUMMARY:${ev.title.replace(/[\r\n,;]/g, ' ')}`,
      `DESCRIPTION:${(ev.description || ev.category).replace(/[\r\n,;]/g, ' ')}`,
      'END:VEVENT'
    );
  }
  lines.push('END:VCALENDAR');
  const blob = new Blob([lines.join('\r\n')], { type: 'text/calendar;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `Kalender_Pendidikan_${getWibTodayDateString()}.ics`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function KalenderVisualGrid({
  events,
  todayDate,
  onSelectEvent,
}: {
  events: VisualCalendarEvent[];
  todayDate?: string;
  onSelectEvent?: (ev: VisualCalendarEvent) => void;
}) {
  const effectiveToday = todayDate || getWibTodayDateString();

  const [cursor, setCursor] = useState(() => {
    const [y, m] = effectiveToday.split('-').map(Number);
    if (y && m) return new Date(y, m - 1, 1);
    const now = new Date();
    return new Date(now.getFullYear(), now.getMonth(), 1);
  });

  const year = cursor.getFullYear();
  const month = cursor.getMonth();
  const monthLabel = cursor.toLocaleDateString('id-ID', { month: 'long', year: 'numeric' });

  const eventByDate = useMemo(() => {
    const map = new Map<string, VisualCalendarEvent[]>();
    for (const ev of events) {
      const list = map.get(ev.event_date) || [];
      list.push(ev);
      map.set(ev.event_date, list);
    }
    return map;
  }, [events]);

  const cells = useMemo(() => {
    const firstDay = new Date(year, month, 1).getDay();
    const daysInMonth = new Date(year, month + 1, 0).getDate();
    const out: Array<{ dateStr: string | null; dayNum: number | null }> = [];
    for (let i = 0; i < firstDay; i++) out.push({ dateStr: null, dayNum: null });
    for (let d = 1; d <= daysInMonth; d++) {
      const dateStr = `${year}-${String(month + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
      out.push({ dateStr, dayNum: d });
    }
    return out;
  }, [year, month]);

  const handleGoToday = () => {
    const [y, m] = effectiveToday.split('-').map(Number);
    if (y && m) setCursor(new Date(y, m - 1, 1));
  };

  return (
    <div className="glass-card rounded-3xl p-4 sm:p-6 space-y-4 min-w-0">
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex items-center gap-2 min-w-0">
          <Calendar className="w-5 h-5 text-emerald-700 shrink-0" />
          <h2 className="text-sm sm:text-base font-bold text-slate-900 capitalize truncate">
            {monthLabel}
          </h2>
        </div>
        <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
          <button
            type="button"
            onClick={handleGoToday}
            className="min-h-[36px] px-3 py-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 transition cursor-pointer"
          >
            Hari Ini
          </button>
          <button
            type="button"
            onClick={() => setCursor(new Date(year, month - 1, 1))}
            className="min-w-[36px] min-h-[36px] inline-flex items-center justify-center rounded-xl border border-slate-200 bg-white hover:bg-slate-50 transition cursor-pointer"
            aria-label="Bulan sebelumnya"
          >
            <ChevronLeft className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={() => setCursor(new Date(year, month + 1, 1))}
            className="min-w-[36px] min-h-[36px] inline-flex items-center justify-center rounded-xl border border-slate-200 bg-white hover:bg-slate-50 transition cursor-pointer"
            aria-label="Bulan berikutnya"
          >
            <ChevronRight className="w-4 h-4" />
          </button>
          <button
            type="button"
            disabled={events.length === 0}
            onClick={() => exportCalendarToIcs(events)}
            className="min-h-[36px] inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-slate-900 hover:bg-emerald-700 disabled:opacity-40 text-white text-xs font-semibold transition cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" /> Ekspor .ics
          </button>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2 text-[10px] font-semibold text-slate-600">
        <span className="inline-flex items-center gap-1">
          <span className="w-2.5 h-2.5 rounded-full bg-emerald-500" /> Libur Berbayar
        </span>
        <span className="inline-flex items-center gap-1">
          <span className="w-2.5 h-2.5 rounded-full bg-rose-500" /> Libur Tdk Berbayar
        </span>
        <span className="inline-flex items-center gap-1">
          <span className="w-2.5 h-2.5 rounded-full bg-sky-500" /> Hari Efektif
        </span>
        <span className="inline-flex items-center gap-1">
          <span className="w-2.5 h-2.5 rounded-full bg-amber-500" /> Agenda Khusus
        </span>
      </div>

      <div className="grid grid-cols-7 gap-1 sm:gap-1.5 text-center text-[10px] sm:text-[11px] font-bold text-slate-500">
        {['Min', 'Sen', 'Sel', 'Rab', 'Kam', 'Jum', 'Sab'].map((d) => (
          <div key={d} className="py-1">
            {d}
          </div>
        ))}
      </div>

      <div className="grid grid-cols-7 gap-1 sm:gap-1.5">
        {cells.map((cell, idx) => {
          const dayEvents = cell.dateStr ? eventByDate.get(cell.dateStr) || [] : [];
          const isToday = cell.dateStr === effectiveToday;
          return (
            <div
              key={idx}
              className={`min-h-[60px] sm:min-h-[76px] min-w-0 rounded-xl border p-1 sm:p-1.5 text-left transition ${
                cell.dayNum
                  ? isToday
                    ? 'bg-emerald-50/60 border-emerald-400 ring-1 ring-emerald-400/40'
                    : 'bg-white border-slate-200/80'
                  : 'bg-slate-50/40 border-transparent'
              }`}
            >
              {cell.dayNum && (
                <>
                  <p
                    className={`text-[10px] sm:text-[11px] font-bold tabular-nums ${
                      isToday ? 'text-emerald-800' : 'text-slate-700'
                    }`}
                  >
                    {cell.dayNum}
                  </p>
                  <div className="space-y-1 mt-1">
                    {dayEvents.map((ev) => (
                      <button
                        key={ev.id}
                        type="button"
                        onClick={() => onSelectEvent?.(ev)}
                        title={`${ev.title} (${ev.category})`}
                        className={`w-full text-left px-1 sm:px-1.5 py-0.5 rounded text-[9px] font-bold truncate transition cursor-pointer ${getCategoryPillClass(
                          ev.category
                        )}`}
                      >
                        {ev.title}
                      </button>
                    ))}
                  </div>
                </>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
