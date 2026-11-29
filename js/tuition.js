// js/tuition.js
import { supabase, formatDateVN, sortByBeltLevel } from './config.js';

const TWO_MINUTES_MS = 2 * 60 * 1000;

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

  if (filtered.length === 0) {
    tbody.innerHTML = '<tr><td colspan="7" class="py-6 text-center text-slate-400">Không có võ sinh nào phù hợp với bộ lọc.</td></tr>';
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

    let actionCell = '';
    if (locked) {
      actionCell = `<td class="py-3 px-4 text-right whitespace-nowrap"></td>`;
    } else if (isPaid) {
      actionCell = `
        <td class="py-3 px-4 text-right whitespace-nowrap">
          <button
            onclick="window.toggleTuitionStatus('${s.id}', false)"
            class="px-3 py-1.5 rounded-lg text-xs font-semibold bg-slate-100 hover:bg-red-100 text-slate-700 hover:text-red-700 transition"
          >
            Hủy đóng
          </button>
        </td>
      `;
    } else {
      actionCell = `
        <td class="py-3 px-4 text-right whitespace-nowrap">
          <button
            onclick="window.toggleTuitionStatus('${s.id}', true)"
            class="px-3 py-1.5 rounded-lg text-xs font-semibold bg-emerald-600 hover:bg-emerald-700 text-white transition"
          >
            Đánh dấu Đã đóng
          </button>
        </td>
      `;
    }

    return `
      <tr class="hover:bg-slate-50">
        <td class="py-3 px-4 font-mono font-semibold text-blue-800">${s.student_code || '-'}</td>
        <td class="py-3 px-4 font-semibold text-slate-900">${s.full_name}</td>
        <td class="py-3 px-4 text-slate-600">${formatDateVN(s.dob)}</td>
        <td class="py-3 px-4 font-medium text-blue-900">${s.current_belt || '-'}</td>
        <td class="py-3 px-4">${statusBadge}</td>
        <td class="py-3 px-4 text-slate-600">${paidDateText}</td>
        ${actionCell}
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

  const payload = {
    student_id: studentId,
    month_year: monthYearLabel,
    is_paid: markAsPaid,
    paid_date: markAsPaid ? todayStr : null,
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