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
let allStudentsRef = [];
let tuitionMap = new Map();
let pendingConfirmRows = [];
let confirmModuleInitialized = false;

export async function initTuitionModule(studentsList, fullAdmin = true) {
  hasFullAdminAccess = fullAdmin;
  allStudentsRef = studentsList || [];
  activeStudents = sortByBeltLevel(
    allStudentsRef.filter(s => s.status === 'Đang tập'),
    s => s.current_belt
  );

  const monthInput = document.getElementById('tuitionMonthInput');
  monthInput.value = getCurrentMonthVN();

  monthInput.addEventListener('change', () => loadTuitionByMonth(monthInput.value));
  document.getElementById('tuitionFilterStatus').addEventListener('change', renderTuitionTable);
  document.getElementById('tuitionSearchInput').addEventListener('input', renderTuitionTable);

  await loadTuitionByMonth(monthInput.value);

  if (hasFullAdminAccess) {
    await initTuitionConfirmModule();
  }

  setInterval(() => {
    if (!hasFullAdminAccess) {
      renderTuitionTable();
    }
  }, 5000);
}

export async function refreshTuitionStudents(studentsList) {
  allStudentsRef = studentsList || [];
  activeStudents = sortByBeltLevel(
    allStudentsRef.filter(s => s.status === 'Đang tập'),
    s => s.current_belt
  );
  const monthInput = document.getElementById('tuitionMonthInput');
  if (monthInput && monthInput.value) {
    await loadTuitionByMonth(monthInput.value);
  }
  if (hasFullAdminAccess && confirmModuleInitialized) {
    await refreshTuitionConfirmData();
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
    admin_confirmed: false,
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
  if (hasFullAdminAccess && confirmModuleInitialized) {
    await refreshTuitionConfirmData();
  }
};

/* ========================================== */
/* TAB XÁC NHẬN HỌC PHÍ (DÀNH CHO ADMIN)       */
/* ========================================== */

async function initTuitionConfirmModule() {
  if (confirmModuleInitialized) {
    await refreshTuitionConfirmData();
    return;
  }
  confirmModuleInitialized = true;

  document.getElementById('confirmCollectorFilter')?.addEventListener('change', renderTuitionConfirmTable);
  document.getElementById('confirmMonthFilter')?.addEventListener('change', renderTuitionConfirmTable);
  document.getElementById('confirmSearchInput')?.addEventListener('input', renderTuitionConfirmTable);

  await refreshTuitionConfirmData();
}

export async function refreshTuitionConfirmData() {
  if (!hasFullAdminAccess) return;

  const { data, error } = await supabase
    .from('tuition')
    .select('*')
    .eq('is_paid', true)
    .eq('admin_confirmed', false)
    .order('paid_date', { ascending: false });

  if (error) {
    alert('Lỗi tải danh sách xác nhận học phí: ' + error.message);
    return;
  }

  const studentById = new Map();
  allStudentsRef.forEach(s => studentById.set(s.id, s));

  pendingConfirmRows = (data || [])
    .map(row => {
      const st = studentById.get(row.student_id);
      return {
        ...row,
        student_code: st?.student_code || '-',
        full_name: st?.full_name || 'Võ sinh không xác định',
        collector: (row.collected_by || row.marked_by || '-').trim() || '-',
        paidDateFormatted: row.paid_date ? formatDateVN(row.paid_date) : '-'
      };
    })
    .sort((a, b) => {
      const dA = a.paid_date || '';
      const dB = b.paid_date || '';
      if (dB !== dA) return dB.localeCompare(dA);
      return String(a.full_name).localeCompare(String(b.full_name), 'vi');
    });

  populateConfirmFilterOptions();
  renderTuitionConfirmTable();
}

function populateConfirmFilterOptions() {
  const collectorSelect = document.getElementById('confirmCollectorFilter');
  const monthSelect = document.getElementById('confirmMonthFilter');

  if (collectorSelect) {
    const prevCollector = collectorSelect.value || 'ALL';
    const collectors = Array.from(new Set(pendingConfirmRows.map(r => r.collector).filter(Boolean))).sort((a, b) => a.localeCompare(b, 'vi'));
    collectorSelect.innerHTML =
      '<option value="ALL">Tất cả HLV / Người thu</option>' +
      collectors.map(c => `<option value="${c}">${c}</option>`).join('');
    collectorSelect.value = collectors.includes(prevCollector) ? prevCollector : 'ALL';
  }

  if (monthSelect) {
    const prevMonth = monthSelect.value || 'ALL';
    const months = Array.from(new Set(pendingConfirmRows.map(r => r.month_year).filter(Boolean))).sort((a, b) => {
      const [mA, yA] = a.split('/').map(Number);
      const [mB, yB] = b.split('/').map(Number);
      return yB !== yA ? yB - yA : mB - mA;
    });
    monthSelect.innerHTML =
      '<option value="ALL">Tất cả tháng</option>' +
      months.map(m => `<option value="${m}">Tháng ${m}</option>`).join('');
    monthSelect.value = months.includes(prevMonth) ? prevMonth : 'ALL';
  }
}

function renderTuitionConfirmTable() {
  const tbody = document.getElementById('tuitionConfirmTableBody');
  const countEl = document.getElementById('confirmPendingCount');
  if (!tbody) return;

  const collectorFilter = document.getElementById('confirmCollectorFilter')?.value || 'ALL';
  const monthFilter = document.getElementById('confirmMonthFilter')?.value || 'ALL';
  const keyword = (document.getElementById('confirmSearchInput')?.value || '').toLowerCase().trim();

  const filtered = pendingConfirmRows.filter(r => {
    const matchCollector = collectorFilter === 'ALL' || r.collector === collectorFilter;
    const matchMonth = monthFilter === 'ALL' || r.month_year === monthFilter;
    const matchKeyword =
      !keyword ||
      (r.full_name || '').toLowerCase().includes(keyword) ||
      (r.student_code || '').toLowerCase().includes(keyword) ||
      (r.collector || '').toLowerCase().includes(keyword) ||
      (r.month_year || '').toLowerCase().includes(keyword) ||
      (r.paidDateFormatted || '').toLowerCase().includes(keyword);
    return matchCollector && matchMonth && matchKeyword;
  });

  if (countEl) {
    countEl.textContent = filtered.length;
  }

  if (filtered.length === 0) {
    tbody.innerHTML = '<tr><td colspan="6" class="py-6 text-center text-slate-400">Không có khoản học phí nào đang chờ xác nhận.</td></tr>';
    return;
  }

  tbody.innerHTML = filtered.map(r => `
    <tr id="confirm-row-${r.id}" class="hover:bg-slate-50 transition">
      <td class="py-3 px-4 text-center whitespace-nowrap">
        <input
          type="checkbox"
          onchange="window.confirmTuitionPayment('${r.id}', this.checked, this)"
          title="Tích xác nhận đã kiểm tra và chi tiền cho HLV"
          class="w-5 h-5 accent-emerald-600 rounded cursor-pointer"
        >
      </td>
      ${renderMobileCombinedStudentCells(r.student_code, r.full_name)}
      <td class="py-3 px-4 text-slate-700 font-semibold whitespace-nowrap">${r.collector}</td>
      <td class="py-3 px-4 font-medium text-blue-900 whitespace-nowrap">${r.month_year ? `Tháng ${r.month_year}` : '-'}</td>
      <td class="py-3 px-4 text-slate-600 whitespace-nowrap">${r.paidDateFormatted}</td>
    </tr>
  `).join('');
}

window.confirmTuitionPayment = async (tuitionId, isChecked, checkboxEl) => {
  if (!hasFullAdminAccess || !isChecked || !tuitionId) return;

  if (checkboxEl) checkboxEl.disabled = true;

  const { error } = await supabase
    .from('tuition')
    .update({
      admin_confirmed: true,
      updated_at: new Date().toISOString()
    })
    .eq('id', tuitionId);

  if (error) {
    if (checkboxEl) checkboxEl.disabled = false;
    checkboxEl.checked = false;
    alert('Lỗi xác nhận học phí: ' + error.message);
    return;
  }

  pendingConfirmRows = pendingConfirmRows.filter(item => item.id !== tuitionId);
  populateConfirmFilterOptions();
  renderTuitionConfirmTable();
};