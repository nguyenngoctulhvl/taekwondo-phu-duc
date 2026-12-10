// js/attendance.js
import { supabase, sortByBeltLevel } from './config.js';

const OFF_REASONS = new Set(['rain', 'holiday', 'club_off']);
const ALLOWED_TRAINING_DAYS = new Set([1, 3, 5]); // 1: Thứ 2, 3: Thứ 4, 5: Thứ 6
const TWO_MINUTES_MS = 2 * 60 * 1000;
const TIME_WINDOW_START_MINUTES = 18 * 60; // 18:00
const TIME_WINDOW_END_MINUTES = 20 * 60 + 30; // 20:30
const TIME_RESTRICTED_POSITIONS = new Set(['hlv phó', 'phụ tá']);

function getOffReasonLabel(status) {
  if (status === 'rain') return 'Mưa';
  if (status === 'holiday') return 'Lễ';
  if (status === 'club_off') return 'CLB nghỉ';
  return '';
}

function renderMobileCombinedStudentCells(studentCode, fullName) {
  const codeText = String(studentCode || '').trim() || '-';
  const nameText = String(fullName || '').trim() || '-';
  return `
    <td class="py-3 px-4 whitespace-nowrap sm:hidden">
      <div class="font-mono text-xs font-semibold text-blue-800">${codeText}</div>
      <div class="font-semibold text-slate-900">${nameText}</div>
    </td>
    <td class="hidden sm:table-cell py-3 px-4 font-mono font-semibold text-blue-800 whitespace-nowrap">${codeText}</td>
    <td class="hidden sm:table-cell py-3 px-4 font-semibold text-slate-900 whitespace-nowrap">${nameText}</td>
  `;
}

function normalizePositionName(pos) {
  return String(pos || '').trim().toLowerCase().replace(/\s+/g, ' ');
}

function getCurrentMinutesVN() {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Ho_Chi_Minh',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false
  }).formatToParts(new Date());

  const hour = Number(parts.find(p => p.type === 'hour')?.value ?? -1);
  const minute = Number(parts.find(p => p.type === 'minute')?.value ?? -1);
  if (Number.isNaN(hour) || Number.isNaN(minute) || hour < 0 || minute < 0) {
    return -1;
  }
  return hour * 60 + minute;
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

function formatTimeVN(isoStr) {
  if (!isoStr) return '-';
  const dt = new Date(isoStr);
  if (Number.isNaN(dt.getTime())) return '-';
  return new Intl.DateTimeFormat('vi-VN', {
    timeZone: 'Asia/Ho_Chi_Minh',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false
  }).format(dt);
}

function getWeekdayVN(sessionDate) {
  if (!sessionDate) return -1;
  const match = String(sessionDate).match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!match) return -1;
  const utcDate = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
  return utcDate.getUTCDay(); // 0: CN, 1: T2, 2: T3, 3: T4, 4: T5, 5: T6, 6: T7
}

async function getCurrentMarkerName() {
  const rawStaffSession = sessionStorage.getItem('phuduc_staff_session');
  if (rawStaffSession) {
    try {
      const st = JSON.parse(rawStaffSession);
      if (st?.full_name) return st.full_name;
      if (st?.username) return st.username;
    } catch (_) {}
  }

  const { data: { session } } = await supabase.auth.getSession();
  const user = session?.user;
  if (user) {
    if (user.user_metadata?.full_name) return user.user_metadata.full_name;
    if (user.email) {
      const { data: staffRow } = await supabase
        .from('staff')
        .select('full_name')
        .eq('login_email', user.email.toLowerCase())
        .maybeSingle();
      if (staffRow?.full_name) return staffRow.full_name;
      return user.email.split('@')[0];
    }
  }

  return hasFullAdminAccess ? 'HLV Trưởng' : 'HLV';
}

let hasFullAdminAccess = true;
let currentPositionNormalized = '';
let activeStudents = [];
let attendanceMap = new Map();
let attendanceMetaMap = new Map();
let savedAtMap = new Map();
let activeOffReason = null;

function isWithinAttendanceTimeWindow() {
  if (hasFullAdminAccess) return true;
  if (!TIME_RESTRICTED_POSITIONS.has(currentPositionNormalized)) return true;
  const currentMinutes = getCurrentMinutesVN();
  if (currentMinutes < 0) return false;
  return currentMinutes >= TIME_WINDOW_START_MINUTES && currentMinutes <= TIME_WINDOW_END_MINUTES;
}

function canStaffOperateDate(sessionDate) {
  if (hasFullAdminAccess) return Boolean(sessionDate);
  if (!sessionDate) return false;
  if (!isWithinAttendanceTimeWindow()) return false;
  const todayStr = getTodayVNString();
  if (sessionDate !== todayStr) return false;
  const dayOfWeek = getWeekdayVN(sessionDate);
  return ALLOWED_TRAINING_DAYS.has(dayOfWeek);
}

function canClearStudentAttendance(studentId, sessionDate) {
  if (!sessionDate || activeOffReason || isStudentLocked(studentId, sessionDate)) {
    return false;
  }
  if (hasFullAdminAccess) return true;
  // HLV Phó được bỏ chọn điểm danh trong vòng 2 phút khi nhấn nhầm (trong khung giờ quy định)
  return currentPositionNormalized === 'hlv phó';
}

function renderBoldCrossIcon(strokeColorClass = 'text-white') {
  return `
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3.4" stroke-linecap="round" stroke-linejoin="round" class="w-3.5 h-3.5 ${strokeColorClass}" aria-hidden="true">
      <line x1="5" y1="5" x2="19" y2="19"></line>
      <line x1="19" y1="5" x2="5" y2="19"></line>
    </svg>
  `;
}

export async function initAttendanceModule(studentsList, fullAdmin = true, userPosition = '') {
  hasFullAdminAccess = fullAdmin;
  currentPositionNormalized = normalizePositionName(userPosition);
  activeStudents = sortByBeltLevel(
    (studentsList || []).filter(s => s.status === 'Đang tập'),
    s => s.current_belt
  );

  const saveBtn = document.getElementById('saveAttendanceBtn');
  if (saveBtn) {
    saveBtn.classList.add('hidden');
  }

  const dateInput = document.getElementById('attendanceDate');
  if (dateInput) {
    dateInput.value = getTodayVNString();
    dateInput.addEventListener('change', () => loadAttendanceByDate(dateInput.value));
  }

  document.getElementById('attSearchInput')?.addEventListener('input', renderAttendanceTable);

  document.querySelectorAll('.off-reason-btn').forEach(btn => {
    btn.addEventListener('click', async () => {
      const sessionDate = document.getElementById('attendanceDate')?.value || '';
      if (!canStaffOperateDate(sessionDate)) return;
      const unlockedStudents = activeStudents.filter(s => !isStudentLocked(s.id, sessionDate));
      if (unlockedStudents.length === 0) return;
      const reason = btn.getAttribute('data-off-reason');
      if (!OFF_REASONS.has(reason)) return;
      activeOffReason = reason;
      unlockedStudents.forEach(s => attendanceMap.set(s.id, reason));
      renderAttendanceTable();
      await saveStudentsAttendance(unlockedStudents.map(s => s.id));
    });
  });

  document.getElementById('cancelClubOffBtn')?.addEventListener('click', async () => {
    const sessionDate = document.getElementById('attendanceDate')?.value || '';
    if (!canStaffOperateDate(sessionDate)) return;
    const unlockedStudents = activeStudents.filter(s => !isStudentLocked(s.id, sessionDate));
    if (unlockedStudents.length === 0) return;
    activeOffReason = null;
    unlockedStudents.forEach(s => {
      attendanceMap.delete(s.id);
      attendanceMetaMap.delete(s.id);
    });
    renderAttendanceTable();
    await deleteStudentsAttendance(unlockedStudents.map(s => s.id));
  });

  if (dateInput?.value) {
    await loadAttendanceByDate(dateInput.value);
  }

  setInterval(() => {
    if (!hasFullAdminAccess) {
      renderAttendanceTable();
    }
  }, 2000);
}

export async function refreshAttendanceStudents(studentsList) {
  activeStudents = sortByBeltLevel(
    (studentsList || []).filter(s => s.status === 'Đang tập'),
    s => s.current_belt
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
    .select('student_id, is_present, status, created_at, marked_by, marked_at')
    .eq('session_date', sessionDate);

  if (error) {
    alert('Lỗi tải dữ liệu điểm danh: ' + error.message);
    return;
  }

  attendanceMap.clear();
  attendanceMetaMap.clear();
  savedAtMap.clear();
  activeOffReason = null;

  if (data && data.length > 0) {
    data.forEach(row => {
      const st = row.status || (row.is_present ? 'present' : 'absent');
      attendanceMap.set(row.student_id, st);
      attendanceMetaMap.set(row.student_id, {
        markedBy: row.marked_by || '',
        markedAt: row.marked_at || row.created_at || ''
      });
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

  const cancelBtn = document.getElementById('cancelClubOffBtn');
  if (cancelBtn) {
    cancelBtn.disabled = allLocked;
    cancelBtn.classList.toggle('opacity-50', allLocked);
    cancelBtn.classList.toggle('cursor-not-allowed', allLocked);
  }

  const lockNotice = document.getElementById('attendanceLockNotice');
  if (lockNotice) {
    if (!hasFullAdminAccess && !dateAllowed) {
      const inTimeWindow = isWithinAttendanceTimeWindow();
      const dayOfWeek = getWeekdayVN(sessionDate);
      const isTrainingDay = ALLOWED_TRAINING_DAYS.has(dayOfWeek);

      if (TIME_RESTRICTED_POSITIONS.has(currentPositionNormalized) && !inTimeWindow) {
        lockNotice.textContent = 'Tài khoản của bạn chỉ được điểm danh trong thời gian tập luyện (hiện đang ngoài khung giờ - chế độ chỉ xem)';
      } else if (isTrainingDay) {
        lockNotice.textContent = 'Tài khoản cấp dưới chỉ được điểm danh vào đúng ngày hôm nay (Thứ 2, Thứ 4, Thứ 6).';
      } else {
        lockNotice.textContent = 'Hôm nay không phải lịch tập Thứ 2, Thứ 4, Thứ 6 — tài khoản cấp dưới đang ở chế độ chỉ xem.';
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
  const tbody = document.getElementById('attendanceTableBody');
  const clubOffBanner = document.getElementById('clubOffBanner');
  const clubOffReasonText = document.getElementById('clubOffReasonText');

  if (!tbody) return;

  updateOffReasonButtonsStyle(sessionDate);

  if (clubOffBanner && clubOffReasonText) {
    if (activeOffReason) {
      clubOffReasonText.textContent = getOffReasonLabel(activeOffReason);
      clubOffBanner.classList.remove('hidden');
    } else {
      clubOffBanner.classList.add('hidden');
    }
  }

  let presentCount = 0;
  let absentCount = 0;
  activeStudents.forEach(s => {
    const st = attendanceMap.get(s.id);
    if (st === 'present') presentCount++;
    else if (st === 'absent') absentCount++;
  });

  const presentEl = document.getElementById('attPresentCount');
  const absentEl = document.getElementById('attAbsentCount');
  if (presentEl) presentEl.textContent = presentCount;
  if (absentEl) absentEl.textContent = absentCount;

  const filtered = activeStudents.filter(s =>
    (s.full_name || '').toLowerCase().includes(keyword) ||
    (s.student_code || '').toLowerCase().includes(keyword)
  );

  const colSpanCount = hasFullAdminAccess ? 8 : 6;
  if (filtered.length === 0) {
    tbody.innerHTML = `<tr><td colspan="${colSpanCount}" class="py-6 text-center text-slate-400">Không có võ sinh đang tập nào phù hợp.</td></tr>`;
    return;
  }

  tbody.innerHTML = filtered.map(s => {
    const st = attendanceMap.get(s.id);
    const meta = attendanceMetaMap.get(s.id);
    const isPresent = st === 'present';
    const isAbsent = st === 'absent';
    const rowLocked = Boolean(activeOffReason) || isStudentLocked(s.id, sessionDate);
    const allowClear = canClearStudentAttendance(s.id, sessionDate);

    let statusBadge = '<span class="text-slate-400 font-medium">Chưa điểm danh</span>';
    if (isPresent) {
      statusBadge = '<span class="text-emerald-600 font-bold">✓ Có mặt</span>';
    } else if (isAbsent) {
      statusBadge = '<span class="text-red-600 font-semibold">✕ Vắng mặt</span>';
    } else if (OFF_REASONS.has(st)) {
      const reasonLabel = getOffReasonLabel(st);
      statusBadge = `<span class="text-amber-700 font-semibold bg-amber-50 px-2.5 py-1 rounded-md border border-amber-300">${reasonLabel}</span>`;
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
           onclick="window.onAbsentButtonClick('${s.id}', true)"
           title="${allowClear ? 'Bỏ đánh dấu Vắng (về Chưa điểm danh)' : 'Đang đánh dấu Vắng'}"
           class="w-5 h-5 inline-flex items-center justify-center rounded border border-red-600 bg-red-600 text-white hover:bg-red-700 cursor-pointer"
         >${renderBoldCrossIcon('text-white')}</button>`;
    } else {
      absentCellButton = `<button
           type="button"
           onclick="window.onAbsentButtonClick('${s.id}', false)"
           title="Đánh dấu Vắng"
           class="w-5 h-5 inline-flex items-center justify-center rounded border border-slate-300 bg-white text-transparent hover:border-red-500 cursor-pointer"
         >${renderBoldCrossIcon('text-transparent')}</button>`;
    }

    const adminAuditCells = hasFullAdminAccess
      ? `
        <td class="py-3 px-4 text-slate-700 font-medium whitespace-nowrap">${st && meta?.markedBy ? meta.markedBy : '-'}</td>
        <td class="py-3 px-4 font-mono text-xs text-slate-600 whitespace-nowrap">${st && meta?.markedAt ? formatTimeVN(meta.markedAt) : '-'}</td>
      `
      : '';

    return `
      <tr class="hover:bg-slate-50 ${rowLocked ? '' : 'cursor-pointer'}" onclick="window.toggleAttendanceRow('${s.id}')">
        <td class="py-3 px-4 text-center whitespace-nowrap" onclick="event.stopPropagation()">
          <input 
            type="checkbox" 
            ${isPresent ? 'checked' : ''} 
            ${rowLocked ? 'disabled' : ''}
            onchange="window.onPresentCheckboxChange('${s.id}', this.checked)"
            title="${isPresent && allowClear ? 'Bỏ tích để hủy điểm danh (về Chưa điểm danh)' : 'Đánh dấu Có mặt'}"
            class="w-5 h-5 accent-emerald-600 rounded cursor-pointer ${rowLocked ? 'opacity-60 cursor-not-allowed' : ''}"
          >
        </td>
        <td class="py-3 px-4 text-center whitespace-nowrap" onclick="event.stopPropagation()">
          ${absentCellButton}
        </td>
        ${renderMobileCombinedStudentCells(s.student_code, s.full_name)}
        <td class="py-3 px-4 text-slate-600 whitespace-nowrap">${s.current_belt}</td>
        <td class="py-3 px-4 whitespace-nowrap">${statusBadge}</td>
        ${adminAuditCells}
      </tr>
    `;
  }).join('');
}

window.clearStudentAttendance = async (studentId) => {
  const sessionDate = document.getElementById('attendanceDate')?.value;
  if (!canClearStudentAttendance(studentId, sessionDate)) {
    return;
  }
  attendanceMap.delete(studentId);
  attendanceMetaMap.delete(studentId);
  renderAttendanceTable();
  await deleteStudentsAttendance([studentId]);
};

window.onPresentCheckboxChange = async (studentId, isChecked) => {
  const sessionDate = document.getElementById('attendanceDate')?.value || '';
  if (!isChecked && canClearStudentAttendance(studentId, sessionDate)) {
    await window.clearStudentAttendance(studentId);
    return;
  }
  await window.setAttendanceStatus(studentId, isChecked ? 'present' : 'absent');
};

window.onAbsentButtonClick = async (studentId, currentlyAbsent) => {
  const sessionDate = document.getElementById('attendanceDate')?.value || '';
  if (currentlyAbsent && canClearStudentAttendance(studentId, sessionDate)) {
    await window.clearStudentAttendance(studentId);
    return;
  }
  await window.setAttendanceStatus(studentId, 'absent');
};

window.setAttendanceStatus = async (studentId, nextStatus) => {
  const sessionDate = document.getElementById('attendanceDate')?.value || '';
  if (activeOffReason || isStudentLocked(studentId, sessionDate)) return;
  attendanceMap.set(studentId, nextStatus);
  renderAttendanceTable();
  await saveStudentsAttendance([studentId]);
};

window.toggleAttendanceRow = async (studentId) => {
  const sessionDate = document.getElementById('attendanceDate')?.value || '';
  if (activeOffReason || isStudentLocked(studentId, sessionDate)) return;
  const current = attendanceMap.get(studentId);
  if (!current) {
    await window.setAttendanceStatus(studentId, 'present');
  } else if (current === 'present') {
    await window.setAttendanceStatus(studentId, 'absent');
  } else if (current === 'absent' && canClearStudentAttendance(studentId, sessionDate)) {
    await window.clearStudentAttendance(studentId);
  } else {
    await window.setAttendanceStatus(studentId, 'present');
  }
};

async function saveStudentsAttendance(studentIds) {
  const sessionDate = document.getElementById('attendanceDate')?.value || '';
  if (!sessionDate || !canStaffOperateDate(sessionDate) || !studentIds || studentIds.length === 0) return;

  const validIds = studentIds.filter(id => !isStudentLocked(id, sessionDate));
  if (validIds.length === 0) return;

  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const markerName = await getCurrentMarkerName();

  const payload = validIds.map(id => {
    const st = activeOffReason ? activeOffReason : (attendanceMap.get(id) || 'absent');
    const existingSavedMs = savedAtMap.get(id);
    return {
      student_id: id,
      session_date: sessionDate,
      is_present: st === 'present',
      status: st,
      marked_by: markerName,
      marked_at: nowIso,
      created_at: existingSavedMs ? new Date(existingSavedMs).toISOString() : nowIso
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
    attendanceMetaMap.set(id, {
      markedBy: markerName,
      markedAt: nowIso
    });
  });

  renderAttendanceTable();
}

async function deleteStudentsAttendance(studentIds) {
  const sessionDate = document.getElementById('attendanceDate')?.value || '';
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

  validIds.forEach(id => {
    savedAtMap.delete(id);
    attendanceMetaMap.delete(id);
  });
  renderAttendanceTable();
}