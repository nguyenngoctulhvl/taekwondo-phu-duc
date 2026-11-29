// js/attendance_view.js
import { formatDateVN } from './config.js';

/**
 * Chuẩn hóa trạng thái điểm danh:
 * - 'rain'     -> 'Mưa' (màu vàng)
 * - 'holiday'  -> 'Lễ' (màu vàng)
 * - 'club_off' -> 'CLB nghỉ' (màu vàng)
 * - 'present'  -> 'present' (✓ xanh)
 * - 'absent'   -> 'absent' (✕ đỏ)
 */
function normalizeAttendanceStatus(record) {
  if (record.status === 'rain') return 'rain';
  if (record.status === 'holiday') return 'holiday';
  if (record.status === 'club_off') return 'club_off';
  if (record.status === 'present' || record.is_present === true) return 'present';
  return 'absent';
}

function getOffReasonDisplayText(status) {
  if (status === 'rain') return 'Mưa';
  if (status === 'holiday') return 'Lễ';
  if (status === 'club_off') return 'CLB nghỉ';
  return '';
}

export function groupAttendanceByMonth(attendanceList = []) {
  if (!Array.isArray(attendanceList) || attendanceList.length === 0) {
    return [];
  }

  const monthMap = new Map();

  attendanceList.forEach(item => {
    if (!item.session_date) return;
    const [year, month] = item.session_date.split('-');
    const monthKey = `${month}/${year}`;

    if (!monthMap.has(monthKey)) {
      monthMap.set(monthKey, {
        monthKey,
        sortValue: Number(`${year}${month}`),
        days: []
      });
    }

    monthMap.get(monthKey).days.push({
      session_date: item.session_date,
      normalizedStatus: normalizeAttendanceStatus(item)
    });
  });

  return Array.from(monthMap.values())
    .sort((a, b) => b.sortValue - a.sortValue)
    .map(group => {
      group.days.sort((d1, d2) => d1.session_date.localeCompare(d2.session_date));
      return group;
    });
}

export function renderAttendanceByMonthHTML(attendanceList = []) {
  const monthGroups = groupAttendanceByMonth(attendanceList);

  if (monthGroups.length === 0) {
    return '<p class="text-sm text-slate-400">Chưa có dữ liệu điểm danh.</p>';
  }

  return `
    <div class="space-y-4">
      ${monthGroups.map(group => {
        const presentCount = group.days.filter(d => d.normalizedStatus === 'present').length;
        const absentCount = group.days.filter(d => d.normalizedStatus === 'absent').length;
        const offCount = group.days.filter(d =>
          ['rain', 'holiday', 'club_off'].includes(d.normalizedStatus)
        ).length;

        const daysHTML = group.days.map(day => {
          const shortDate = formatDateVN(day.session_date).slice(0, 5);
          const fullDate = formatDateVN(day.session_date);

          if (day.normalizedStatus === 'present') {
            return `
              <div title="${fullDate}: Có mặt" class="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-emerald-200 bg-emerald-50 text-xs">
                <span class="text-slate-700 font-medium">${shortDate}</span>
                <span class="text-emerald-600 font-bold text-sm leading-none">✓</span>
              </div>
            `;
          }

          const offLabel = getOffReasonDisplayText(day.normalizedStatus);
          if (offLabel) {
            return `
              <div title="${fullDate}: ${offLabel}" class="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-amber-300 bg-amber-50 text-xs">
                <span class="text-slate-700 font-medium">${shortDate}</span>
                <span class="text-amber-600 font-semibold">${offLabel}</span>
              </div>
            `;
          }

          return `
            <div title="${fullDate}: Vắng mặt" class="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-red-200 bg-red-50 text-xs">
              <span class="text-slate-700 font-medium">${shortDate}</span>
              <span class="text-red-600 font-bold text-sm leading-none">✕</span>
            </div>
          `;
        }).join('');

        return `
          <div class="border border-slate-200 rounded-xl p-3.5 bg-slate-50/70">
            <div class="flex flex-wrap items-center justify-between gap-2 mb-2.5">
              <span class="font-bold text-sm text-blue-900">Tháng ${group.monthKey}</span>
              <div class="flex flex-wrap items-center gap-3 text-xs">
                <span class="text-emerald-600 font-semibold">Có mặt: ${presentCount}</span>
                <span class="text-red-600 font-semibold">Vắng: ${absentCount}</span>
                <span class="text-amber-600 font-semibold">Nghỉ: ${offCount}</span>
              </div>
            </div>
            <div class="flex flex-wrap gap-2">
              ${daysHTML}
            </div>
          </div>
        `;
      }).join('')}
    </div>
  `;
}