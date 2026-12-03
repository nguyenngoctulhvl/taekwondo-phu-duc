// js/attendance.js
import { supabase, sortByBeltLevel, formatTimeVN } from './config.js';

const OFF_REASONS = new Set(['rain', 'holiday', 'club_off']);
const ALLOWED_TRAINING_DAYS = new Set([1, 3, 5]); // 1: Thứ 2, 3: Thứ 4, 5: Thứ 6
const TWO_MINUTES_MS = 2 * 60 * 1000;

function getOffReasonLabel(status) {
  if (status === 'rain') return 'Mưa';
  if (status === 'holiday') return 'Lễ';
  if (status === 'club_off') return 'CLB nghỉ';
  return '';
}

function getTodayVNString() {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Ho_Chi_Minh',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).formatToParts(new Date());

  const y = parts.find(p => p.type === 'year')?.value;
  const m = parts.find(p => p.type === 'month')?.value;
  const d = parts.find(p => p.type === 'day')?.value;
  return `${y}-${m}-${d}`;
}

function isWithinAttendanceTimeWindowVN() {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Ho_Chi_Minh',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false
  }).formatToParts(new Date());

  const hour = Number(parts.find(p => p.type === 'hour')?.value ?? -1);
  const minute = Number(parts.find(p => p.type === 'minute')?.value ?? -1);
  if (hour < 0 || minute < 0) return false;

  const totalMinutes = hour * 60 + minute;
  const startMinutes = 18 * 60;       // 18:00
  const endMinutes = 20 * 60 + 30;   // 20:30
  return totalMinutes >= startMinutes && totalMinutes <= endMinutes;
}

function getWeekdayVN(sessionDate) {
  if (!sessionDate) return -1;
  const match = String(sessionDate).match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!match) return -1;
  const utcDate = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
  return utcDate.getUTCDay();
}

let hasFullAdminAccess = true;
let activeStudents = [];
let attendanceMap = new Map();
let savedAtMap = new Map();
let activeOffReason = null;

function canStaffOperateDate(sessionDate) {
  if (hasFullAdminAccess) return Boolean(sessionDate);
  if (!sessionDate) return false;
  if (!isWithinAttendanceTimeWindowVN()) return false;
  const todayStr = getTodayVNString();
  if (sessionDate !== todayStr) return false;
  const dayOfWeek = getWeekdayVN(sessionDate);
  return ALLOWED_TRAINING_DAYS.has(dayOfWeek);
}

function renderBoldCrossIcon(strokeColorClass = 'text-white') {
  return `
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3.4" stroke-linecap="round" stroke-linejoin="round" class="w-3.5 h-3.5 ${strokeColorClass}" aria-hidden="true">
      <line x1="5" y1="5" x2="19" y2="19"></line>
      <line x1="19" y1="5" x2="5" y2="19"></line>
    </svg>
  `;
}

export async function initAttendanceModule(studentsList, fullAdmin = true) {
  hasFullAdminAccess = fullAdmin;
  activeStudents = sortByBeltLevel(
    (studentsList || []).filter(s => s.status === 'Đang tập'),
    s => s.current_belt,
    s => s.full_name,
    s => s.gender
  );

  const saveBtn = document.getElementById('saveAttendanceBtn');
  if (saveBtn) {
    saveBtn.classList.add('hidden');
  }

  const dateInput = document.getElementById('attendanceDate');
  dateInput.value = getTodayVNString();

  dateInput.addEventListener('change', () => loadAttendanceByDate(dateInput.value));
  document.getElementById('attSearchInput')?.addEventListener('input', renderAttendanceTable);
  document.getElementById('attBeltFilter')?.addEventListener('change', renderAttendanceTable);

  document.getElementById('checkAllPresentBtn').addEventListener('click', async () => {
    const sessionDate = document.getElementById('attendanceDate').value;
    if (!canStaffOperateDate(sessionDate)) return;
    const unlockedStudents = activeStudents.filter(s => !isStudentLocked(s.id, sessionDate));
    if (unlockedStudents.length === 0) return;
    activeOffReason = null;
    const nowIso = new Date().toISOString();
    unlockedStudents.forEach(s => attendanceMap.set(s.id, { status: 'present', timeIso: nowIso }));
    renderAttendanceTable();
    await saveStudentsAttendance(unlockedStudents.map(s => s.id), nowIso);
  });

  document.getElementById('clearAllPresentBtn').addEventListener('click', async () => {
    const sessionDate = document.getElementById('attendanceDate').value;
    if (!canStaffOperateDate(sessionDate)) return;
    const unlockedStudents = activeStudents.filter(s => !isStudentLocked(s.id, sessionDate));
    if (unlockedStudents.length === 0) return;
    activeOffReason = null;

    if (hasFullAdminAccess) {
      unlockedStudents.forEach(s => attendanceMap.delete(s.id));
      renderAttendanceTable();
      await deleteStudentsAttendance(unlockedStudents.map(s => s.id));
      return;
    }

    const nowIso = new Date().toISOString();
    unlockedStudents.forEach(s => attendanceMap.set(s.id, { status: 'absent', timeIso: nowIso }));
    renderAttendanceTable();
    await saveStudentsAttendance(unlockedStudents.map(s => s.id), nowIso);
  });

  document.querySelectorAll('.off-reason-btn').forEach(btn => {
    btn.addEventListener('click', async () => {
      const sessionDate = document.getElementById('attendanceDate').value;
      if (!canStaffOperateDate(sessionDate)) return;
      const unlockedStudents = activeStudents.filter(s => !isStudentLocked(s.id, sessionDate));
      if (unlockedStudents.length === 0) return;
      const reason = btn.getAttribute('data-off-reason');
      if (!OFF_REASONS.has(reason)) return;
      activeOffReason = reason;
      const nowIso = new Date().toISOString();
      unlockedStudents.forEach(s => attendanceMap.set(s.id, { status: reason, timeIso: nowIso }));
      renderAttendanceTable();
      await saveStudentsAttendance(unlockedStudents.map(s => s.id), nowIso);
    });
  });

  document.getElementById('cancelClubOffBtn').addEventListener('click', async () => {
    const sessionDate = document.getElementById('attendanceDate').value;
    if (!canStaffOperateDate(sessionDate)) return;
    const unlockedStudents = activeStudents.filter(s => !isStudentLocked(s.id, sessionDate));
    if (unlockedStudents.length === 0) return;
    activeOffReason = null;
    unlockedStudents.forEach(s => attendanceMap.delete(s.id));
    renderAttendanceTable();
    await deleteStudentsAttendance(unlockedStudents.map(s => s.id));
  });

  await loadAttendanceByDate(dateInput.value);

  setInterval(() => {
    if (!hasFullAdminAccess) {
      renderAttendanceTable();
    }
  }, 2000);
}

export async function refreshAttendanceStudents(studentsList) {
  activeStudents = sortByBeltLevel(
    (studentsList || []).filter(s => s.status === 'Đang tập'),
    s => s.current_belt,
    s => s.full_name,
    s => s.gender
  );
  const dateInput = document.getElementById('attendanceDate');
  if (dateInput && dateInput.value) {
    await loadAttendanceByDate(dateInput.value);
  }
}

function isStudentLocked(studentId, sessionDate) {
  if (hasFullAdminAccess) return false;
  if (!canStaffOperateDate(sessionDate)) return true;
  const savedMs = savedAtMap.get(studentId);
  if (!savedMs) return false;
  return Date.now() - savedMs >= TWO_MINUTES_MS;
}

async function loadAttendanceByDate(sessionDate) {
  if (!sessionDate) return;

  const { data, error } = await supabase
    .from('attendance')
    .select('student_id, is_present, status, created_at, updated_at')
    .eq('session_date', sessionDate);

  if (error) {
    alert('Lỗi tải dữ liệu điểm danh: ' + error.message);
    return;
  }

  attendanceMap.clear();
  savedAtMap.clear();
  activeOffReason = null;

  if (data && data.length > 0) {
    data.forEach(row => {
      const st = row.status || (row.is_present ? 'present' : 'absent');
      const timeIso = row.updated_at || row.created_at || null;
      attendanceMap.set(row.student_id, { status: st, timeIso });
      if (row.created_at) {
        savedAtMap.set(row.student_id, new Date(row.created_at).getTime());
      }
    });

    const firstStatus = data[0].status;
    if (OFF_REASONS.has(firstStatus) && data.every(row => row.status === firstStatus)) {
      activeOffReason = firstStatus;
    }
  }

  renderAttendanceTable();
}

function updateOffReasonButtonsStyle(sessionDate) {
  const dateAllowed = canStaffOperateDate(sessionDate);
  const allLocked = !hasFullAdminAccess && (
    !dateAllowed ||
    (activeStudents.length > 0 && activeStudents.every(s => isStudentLocked(s.id, sessionDate)))
  );

  document.querySelectorAll('.off-reason-btn').forEach(btn => {
    const reason = btn.getAttribute('data-off-reason');
    btn.disabled = allLocked;
    btn.classList.toggle('opacity-50', allLocked);
    btn.classList.toggle('cursor-not-allowed', allLocked);

    if (activeOffReason === reason) {
      btn.classList.remove('bg-amber-50', 'text-amber-700', 'border-amber-300');
      btn.classList.add('bg-amber-500', 'text-white', 'border-amber-600');
    } else {
      btn.classList.remove('bg-amber-500', 'text-white', 'border-amber-600');
      btn.classList.add('bg-amber-50', 'text-amber-700', 'border-amber-300');
    }
  });

  ['checkAllPresentBtn', 'clearAllPresentBtn', 'cancelClubOffBtn'].forEach(id => {
    const el = document.getElementById(id);
    if (el) {
      el.disabled = allLocked;
      el.classList.toggle('opacity-50', allLocked);
      el.classList.toggle('cursor-not-allowed', allLocked);
    }
  });

  const lockNotice = document.getElementById('attendanceLockNotice');
  if (lockNotice) {
    if (!hasFullAdminAccess && !dateAllowed) {
      if (!isWithinAttendanceTimeWindowVN()) {
        lockNotice.textContent = 'Thời gian điểm danh dành cho tài khoản cấp dưới là từ 18:00 đến 20:30 hằng ngày (Thứ 2, Thứ 4, Thứ 6).';
      } else {
        const dayOfWeek = getWeekdayVN(sessionDate);
        const isTrainingDay = ALLOWED_TRAINING_DAYS.has(dayOfWeek);
        lockNotice.textContent = isTrainingDay
          ? 'Tài khoản cấp dưới chỉ được điểm danh vào đúng ngày hôm nay (Thứ 2, Thứ 4, Thứ 6) trong khung 18:00 - 20:30.'
          : 'Hôm nay không phải lịch tập Thứ 2, Thứ 4, Thứ 6 — tài khoản cấp dưới đang ở chế độ chỉ xem.';
      }
      lockNotice.classList.remove('hidden');
    } else {
      lockNotice.classList.add('hidden');
    }
  }
}

function renderAttendanceTable() {
  const sessionDate = document.getElementById('attendanceDate')?.value || '';
  const keyword = (document.getElementById('attSearchInput')?.value || '').toLowerCase().trim();
  const beltFilter = document.getElementById('attBeltFilter')?.value || 'ALL';
  const tbody = document.getElementById('attendanceTableBody');
  const clubOffBanner = document.getElementById('clubOffBanner');
  const clubOffReasonText = document.getElementById('clubOffReasonText');

  updateOffReasonButtonsStyle(sessionDate);

  if (activeOffReason) {
    clubOffReasonText.textContent = getOffReasonLabel(activeOffReason);
    clubOffBanner.classList.remove('hidden');
  } else {
    clubOffBanner.classList.add('hidden');
  }

  let presentCount = 0;
  let absentCount = 0;
  activeStudents.forEach(s => {
    const st = attendanceMap.get(s.id)?.status;
    if (st === 'present') presentCount++;
    else if (st === 'absent') absentCount++;
  });
  document.getElementById('attPresentCount').textContent = presentCount;
  document.getElementById('attAbsentCount').textContent = absentCount;

  const filtered = activeStudents.filter(s => {
    const matchKw =
      (s.full_name || '').toLowerCase().includes(keyword) ||
      (s.student_code || '').toLowerCase().includes(keyword);
    const matchBelt = beltFilter === 'ALL' || s.current_belt === beltFilter;
    return matchKw && matchBelt;
  });

  if (filtered.length === 0) {
    tbody.innerHTML = '<tr><td colspan="6" class="py-6 text-center text-slate-400">Không có võ sinh đang tập nào phù hợp.</td></tr>';
    return;
  }

  tbody.innerHTML = filtered.map(s => {
    const entry = attendanceMap.get(s.id);
    const st = entry?.status || null;
    const timeBadge = entry?.timeIso
      ? `<span class="ml-1.5 text-[11px] font-mono text-slate-500">(${formatTimeVN(entry.timeIso)})</span>`
      : '';

    const isPresent = st === 'present';
    const isAbsent = st === 'absent';
    const rowLocked = Boolean(activeOffReason) || isStudentLocked(s.id, sessionDate);

    let statusBadge = '<span class="text-slate-400 font-medium">Chưa điểm danh</span>';
    if (isPresent) {
      statusBadge = `<span class="text-emerald-600 font-bold">✓ Có mặt</span>${timeBadge}`;
    } else if (isAbsent) {
      statusBadge = `<span class="text-red-600 font-semibold">✕ Vắng mặt</span>${timeBadge}`;
    } else if (OFF_REASONS.has(st)) {
      const reasonLabel = getOffReasonLabel(st);
      statusBadge = `<span class="text-amber-700 font-semibold bg-amber-50 px-2.5 py-1 rounded-md border border-amber-300">${reasonLabel}</span>${timeBadge}`;
    }

    let absentCellButton = '';
    if (rowLocked) {
      absentCellButton = isAbsent
        ? `<button
             type="button"
             disabled
             class="w-5 h-5 inline-flex items-center justify-center rounded border border-slate-300 bg-slate-200 text-slate-400 opacity-60 cursor-not-allowed"
           >${renderBoldCrossIcon('text-slate-400')}</button>`
        : `<button
             type="button"
             disabled
             class="w-5 h-5 inline-flex items-center justify-center rounded border border-slate-200 bg-slate-100 text-transparent opacity-60 cursor-not-allowed"
           >${renderBoldCrossIcon('text-transparent')}</button>`;
    } else if (isAbsent) {
      absentCellButton = `<button
           type="button"
           onclick="window.setAttendanceStatus('${s.id}', 'absent')"
           title="${hasFullAdminAccess ? 'Nhấn lần nữa để bỏ chọn Vắng' : 'Đang đánh dấu Vắng'}"
           class="w-5 h-5 inline-flex items-center justify-center rounded border border-red-600 bg-red-600 text-white hover:bg-red-700 cursor-pointer"
         >${renderBoldCrossIcon('text-white')}</button>`;
    } else {
      absentCellButton = `<button
           type="button"
           onclick="window.setAttendanceStatus('${s.id}', 'absent')"
           title="Đánh dấu Vắng"
           class="w-5 h-5 inline-flex items-center justify-center rounded border border-slate-300 bg-white text-transparent hover:border-red-500 cursor-pointer"
         >${renderBoldCrossIcon('text-transparent')}</button>`;
    }

    const presentChangeHandler = hasFullAdminAccess
      ? `window.setAttendanceStatus('${s.id}', 'present')`
      : `window.setAttendanceStatus('${s.id}', this.checked ? 'present' : 'absent')`;

    return `
      <tr class="hover:bg-slate-50 ${rowLocked ? '' : 'cursor-pointer'}" onclick="window.toggleAttendanceRow('${s.id}')">
        <td class="py-3 px-4 text-center" onclick="event.stopPropagation()">
          <input 
            type="checkbox" 
            ${isPresent ? 'checked' : ''} 
            ${rowLocked ? 'disabled' : ''}
            onchange="${presentChangeHandler}"
            title="${hasFullAdminAccess && isPresent ? 'Nhấn lần nữa để bỏ chọn Có mặt' : 'Đánh dấu Có mặt'}"
            class="w-5 h-5 accent-emerald-600 rounded cursor-pointer ${rowLocked ? 'opacity-60 cursor-not-allowed' : ''}"
          >
        </td>
        <td class="py-3 px-4 text-center" onclick="event.stopPropagation()">
          ${absentCellButton}
        </td>
        <td class="py-3 px-4 font-mono font-semibold text-blue-800">${s.student_code || '-'}</td>
        <td class="py-3 px-4 font-semibold text-slate-900">${s.full_name}</td>
        <td class="py-3 px-4 text-slate-600">${s.current_belt}</td>
        <td class="py-3 px-4">${statusBadge}</td>
      </tr>
    `;
  }).join('');
}

window.setAttendanceStatus = async (studentId, nextStatus) => {
  const sessionDate = document.getElementById('attendanceDate').value;
  if (activeOffReason || isStudentLocked(studentId, sessionDate)) return;

  const currentStatus = attendanceMap.get(studentId)?.status || null;

  // Admin có quyền bỏ chọn điểm danh khi nhấn lại ô đang chọn
  if (hasFullAdminAccess && currentStatus === nextStatus) {
    attendanceMap.delete(studentId);
    renderAttendanceTable();
    await deleteStudentsAttendance([studentId]);
    return;
  }

  const nowIso = new Date().toISOString();
  attendanceMap.set(studentId, { status: nextStatus, timeIso: nowIso });
  renderAttendanceTable();
  await saveStudentsAttendance([studentId], nowIso);
};

window.toggleAttendanceRow = async (studentId) => {
  const sessionDate = document.getElementById('attendanceDate').value;
  if (activeOffReason || isStudentLocked(studentId, sessionDate)) return;
  const current = attendanceMap.get(studentId)?.status;
  if (hasFullAdminAccess) {
    if (!current) {
      await window.setAttendanceStatus(studentId, 'present');
    } else if (current === 'present') {
      await window.setAttendanceStatus(studentId, 'absent');
    } else {
      await window.setAttendanceStatus(studentId, current);
    }
    return;
  }
  const nextStatus = current === 'present' ? 'absent' : 'present';
  await window.setAttendanceStatus(studentId, nextStatus);
};

async function saveStudentsAttendance(studentIds, overrideIso = null) {
  const sessionDate = document.getElementById('attendanceDate').value;
  if (!sessionDate || !canStaffOperateDate(sessionDate) || !studentIds || studentIds.length === 0) return;

  const validIds = studentIds.filter(id => !isStudentLocked(id, sessionDate));
  if (validIds.length === 0) return;

  const nowMs = Date.now();
  const nowIso = overrideIso || new Date(nowMs).toISOString();
  const payload = validIds.map(id => {
    const st = activeOffReason ? activeOffReason : (attendanceMap.get(id)?.status || 'absent');
    const existingSavedMs = savedAtMap.get(id);
    return {
      student_id: id,
      session_date: sessionDate,
      is_present: st === 'present',
      status: st,
      created_at: existingSavedMs ? new Date(existingSavedMs).toISOString() : new Date(nowMs).toISOString(),
      updated_at: nowIso
    };
  });

  const { error } = await supabase
    .from('attendance')
    .upsert(payload, { onConflict: 'student_id,session_date' });

  if (error) {
    alert('Lỗi tự động lưu điểm danh: ' + error.message);
    return;
  }

  validIds.forEach(id => {
    if (!savedAtMap.has(id)) {
      savedAtMap.set(id, nowMs);
    }
    const prev = attendanceMap.get(id);
    if (prev) {
      attendanceMap.set(id, { ...prev, timeIso: nowIso });
    }
  });

  renderAttendanceTable();
}

async function deleteStudentsAttendance(studentIds) {
  const sessionDate = document.getElementById('attendanceDate').value;
  if (!sessionDate || !canStaffOperateDate(sessionDate) || !studentIds || studentIds.length === 0) return;

  const validIds = studentIds.filter(id => !isStudentLocked(id, sessionDate));
  if (validIds.length === 0) return;

  const { error } = await supabase
    .from('attendance')
    .delete()
    .eq('session_date', sessionDate)
    .in('student_id', validIds);

  if (error) {
    alert('Lỗi hủy trạng thái điểm danh: ' + error.message);
    return;
  }

  validIds.forEach(id => savedAtMap.delete(id));
  renderAttendanceTable();
}