// js/tuition.js
import { supabase, formatDateVN, sortByBeltLevel } from './config.js';

const TWO_MINUTES_MS = 2 * 60 * 1000;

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

function getCurrentMonthVN() {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Ho_Chi_Minh',
    year: 'numeric',
    month: '2-digit'
  }).formatToParts(new Date());

  const y = parts.find(p => p.type === 'year')?.value;
  const m = parts.find(p => p.type === 'month')?.value;
  return `${y}-${m}`;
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

async function getCurrentCollectorName() {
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
let activeStudents = [];
let tuitionMap = new Map();

export async function initTuitionModule(studentsList, fullAdmin = true) {
  hasFullAdminAccess = fullAdmin;
  activeStudents = sortByBeltLevel(
    (studentsList || []).filter(s => s.status === 'Đang tập'),
    s => s.current_belt
  );

  const monthInput = document.getElementById('tuitionMonthInput');
  monthInput.value = getCurrentMonthVN();

  monthInput.addEventListener('change', () => loadTuitionByMonth(monthInput.value));
  document.getElementById('tuitionFilterStatus').addEventListener('change', renderTuitionTable);
  document.getElementById('tuitionSearchInput').addEventListener('input', renderTuitionTable);

  await loadTuitionByMonth(monthInput.value);

  setInterval(() => {
    if (!hasFullAdminAccess) {
      renderTuitionTable();
    }
  }, 5000);
}

export async function refreshTuitionStudents(studentsList) {
  activeStudents = sortByBeltLevel(
    (studentsList || []).filter(s => s.status === 'Đang tập'),
    s => s.current_belt
  );
  const monthInput = document.getElementById('tuitionMonthInput');
  if (monthInput && monthInput.value) {
    await loadTuitionByMonth(monthInput.value);
  }
}

function isTuitionRecordLocked(record) {
  if (hasFullAdminAccess) return false;
  if (!record || !record.is_paid) return false;
  const refTimeStr = record.updated_at || record.created_at;
  if (!refTimeStr) return false;
  const savedMs = new Date(refTimeStr).getTime();
  return Date.now() - savedMs >= TWO_MINUTES_MS;
}

async function loadTuitionByMonth(yyyyMm) {
  if (!yyyyMm) return;
  const [year, month] = yyyyMm.split('-');
  const monthYearLabel = `${month}/${year}`;

  const { data, error } = await supabase
    .from('tuition')
    .select('*')
    .eq('month_year', monthYearLabel);

  if (error) {
    alert('Lỗi tải dữ liệu học phí: ' + error.message);
    return;
  }

  tuitionMap.clear();
  (data || []).forEach(row => {
    tuitionMap.set(row.student_id, row);
  });

  renderTuitionTable();
}

function renderTuitionTable() {
  const statusFilter = document.getElementById('tuitionFilterStatus').value;
  const keyword = document.getElementById('tuitionSearchInput').value.toLowerCase().trim();
  const tbody = document.getElementById('tuitionTableBody');

  let paidCount = 0;
  let unpaidCount = 0;
  activeStudents.forEach(s => {
    const rec = tuitionMap.get(s.id);
    if (rec && rec.is_paid) paidCount++;
    else unpaidCount++;
  });

  document.getElementById('tuiTotalCount').textContent = activeStudents.length;
  document.getElementById('tuiPaidCount').textContent = paidCount;
  document.getElementById('tuiUnpaidCount').textContent = unpaidCount;

  const filtered = activeStudents.filter(s => {
    const rec = tuitionMap.get(s.id);
    const isPaid = Boolean(rec && rec.is_paid);

    const matchStatus =
      statusFilter === 'ALL' ||
      (statusFilter === 'PAID' && isPaid) ||
      (statusFilter === 'UNPAID' && !isPaid);

    const matchKeyword =
      (s.full_name || '').toLowerCase().includes(keyword) ||
      (s.student_code || '').toLowerCase().includes(keyword);

    return matchStatus && matchKeyword;
  });

  const colSpanCount = hasFullAdminAccess ? 8 : 7;
  if (filtered.length === 0) {
    tbody.innerHTML = `<tr><td colspan="${colSpanCount}" class="py-6 text-center text-slate-400">Không có võ sinh nào phù hợp với bộ lọc.</td></tr>`;
    return;
  }

  tbody.innerHTML = filtered.map(s => {
    const rec = tuitionMap.get(s.id);
    const isPaid = Boolean(rec && rec.is_paid);
    const locked = isTuitionRecordLocked(rec);

    const statusBadge = isPaid
      ? '<span class="px-2.5 py-1 rounded-full text-xs font-semibold bg-emerald-100 text-emerald-800">Đã đóng</span>'
      : '<span class="px-2.5 py-1 rounded-full text-xs font-semibold bg-red-100 text-red-700">Chưa đóng</span>';

    const paidDateText = isPaid && rec.paid_date ? formatDateVN(rec.paid_date) : '-';
    const collectorName = isPaid
      ? (rec?.collected_by || rec?.marked_by || '-')
      : '-';

    const adminCollectorCell = hasFullAdminAccess
      ? `<td class="py-3 px-4 text-slate-700 font-medium whitespace-nowrap">${collectorName}</td>`
      : '';

    const checkboxCell = `
      <td class="py-3 px-4 text-center whitespace-nowrap">
        <input
          type="checkbox"
          ${isPaid ? 'checked' : ''}
          ${locked ? 'disabled' : ''}
          onchange="window.toggleTuitionStatus('${s.id}', this.checked)"
          title="${isPaid ? 'Bỏ tích để hủy đóng học phí' : 'Tích để đánh dấu Đã đóng học phí'}"
          class="w-5 h-5 accent-emerald-600 rounded cursor-pointer ${locked ? 'opacity-60 cursor-not-allowed' : ''}"
        >
      </td>
    `;

    return `
      <tr class="hover:bg-slate-50">
        ${checkboxCell}
        ${renderMobileCombinedStudentCells(s.student_code, s.full_name)}
        <td class="py-3 px-4 text-slate-600 whitespace-nowrap">${formatDateVN(s.dob)}</td>
        <td class="py-3 px-4 font-medium text-blue-900 whitespace-nowrap">${s.current_belt || '-'}</td>
        <td class="py-3 px-4 whitespace-nowrap">${statusBadge}</td>
        <td class="py-3 px-4 text-slate-600 whitespace-nowrap">${paidDateText}</td>
        ${adminCollectorCell}
      </tr>
    `;
  }).join('');
}

window.toggleTuitionStatus = async (studentId, markAsPaid) => {
  const yyyyMm = document.getElementById('tuitionMonthInput').value;
  if (!yyyyMm) return;

  const existing = tuitionMap.get(studentId);
  if (isTuitionRecordLocked(existing)) {
    renderTuitionTable();
    return;
  }

  const [year, month] = yyyyMm.split('-');
  const monthYearLabel = `${month}/${year}`;
  const todayStr = getTodayVNString();
  const nowIso = new Date().toISOString();
  const collectorName = markAsPaid ? await getCurrentCollectorName() : null;

  const payload = {
    student_id: studentId,
    month_year: monthYearLabel,
    is_paid: markAsPaid,
    paid_date: markAsPaid ? todayStr : null,
    collected_by: collectorName,
    created_at: existing?.created_at || nowIso,
    updated_at: nowIso
  };

  const { error } = await supabase
    .from('tuition')
    .upsert(payload, { onConflict: 'student_id,month_year' });

  if (error) {
    alert('Lỗi cập nhật học phí: ' + error.message);
    return;
  }

  await loadTuitionByMonth(yyyyMm);
};