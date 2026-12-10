// js/students.js
import { supabase, BELT_LEVELS, formatDateVN, sortByBeltLevel } from './config.js';
import { checkAuthAndRole, logoutUser } from './auth.js';
import { initAttendanceModule, refreshAttendanceStudents } from './attendance.js';
import { initTuitionModule, refreshTuitionStudents, refreshTuitionConfirmData } from './tuition.js';
import { initExamsModule, refreshExamsStudents } from './exams.js';
import { initStaffManagementModule, checkAndEnforcePasswordChange, resolveCurrentUserPosition } from './staff.js';

const TWO_MINUTES_MS = 2 * 60 * 1000;
const STATUS_OPTIONS = ['Đang tập', 'Bảo lưu', 'Nghỉ'];
const GENDER_OPTIONS = ['Nam', 'Nữ'];

const EXCEL_HEADERS = [
  'Mã HV',
  'Họ và tên',
  'Ngày sinh',
  'Giới tính',
  'SĐT Học viên',
  'SĐT Phụ huynh',
  'Ngày nhập học',
  'Cấp đai hiện tại',
  'Trạng thái'
];

let currentUserRole = null;
let currentUserPosition = '';
let hasFullAdminAccess = false;
let canAccessExamsTab = false;
let isViceCoachAddOnly = false;
let allStudents = [];

function normalizePositionText(pos) {
  return String(pos || '').trim().toLowerCase().replace(/\s+/g, ' ');
}

function formatPersonName(rawName) {
  if (!rawName) return '';
  const str = String(rawName);
  const hasTrailingSpace = /\s$/.test(str);
  const normalized = str.trim().replace(/\s+/g, ' ').toLocaleLowerCase('vi-VN');
  if (!normalized) return '';
  const formatted = normalized
    .split(' ')
    .map(word => word.charAt(0).toLocaleUpperCase('vi-VN') + word.slice(1))
    .join(' ');
  return hasTrailingSpace ? `${formatted} ` : formatted;
}

function parseOptionalNumber(rawVal) {
  if (rawVal === null || rawVal === undefined) return null;
  const normalized = String(rawVal).trim().replace(',', '.');
  if (!normalized) return null;
  const num = Number(normalized);
  return Number.isFinite(num) && num > 0 ? num : null;
}

async function resolveCurrentUserFullName(user, role) {
  const rawStaffSession = sessionStorage.getItem('phuduc_staff_session');
  if (rawStaffSession) {
    try {
      const st = JSON.parse(rawStaffSession);
      const sessionName = formatPersonName(st?.full_name || st?.name || '').trim();
      if (sessionName) return sessionName;
    } catch (_) {}
  }

  if (user?.user_metadata?.full_name) {
    const metaName = formatPersonName(user.user_metadata.full_name).trim();
    if (metaName) return metaName;
  }

  if (user?.email) {
    const { data: staffByEmail } = await supabase
      .from('staff')
      .select('full_name')
      .eq('login_email', user.email.toLowerCase())
      .maybeSingle();
    if (staffByEmail?.full_name) {
      return formatPersonName(staffByEmail.full_name).trim();
    }
  }

  if (role === 'admin') {
    const { data: adminStaff } = await supabase
      .from('staff')
      .select('full_name')
      .ilike('position', 'hlv trưởng')
      .limit(1)
      .maybeSingle();
    if (adminStaff?.full_name) {
      return formatPersonName(adminStaff.full_name).trim();
    }
  }

  return '';
}

function renderMobileCombinedStudentCells(studentCode, fullName) {
  const codeText = String(studentCode || '').trim() || '-';
  const nameText = String(fullName || '').trim() || '-';
  return `
    <td class="py-3 px-2.5 lg:px-3 whitespace-nowrap sm:hidden">
      <div class="font-semibold text-blue-800">${codeText}</div>
      <div class="font-semibold text-slate-900">${nameText}</div>
    </td>
    <td class="hidden sm:table-cell py-3 px-2.5 lg:px-3 font-semibold text-blue-800 whitespace-nowrap">${codeText}</td>
    <td class="hidden sm:table-cell py-3 px-2.5 lg:px-3 font-semibold text-slate-900 whitespace-nowrap">${nameText}</td>
  `;
}

function attachLiveNameFormatter(inputEl) {
  if (!inputEl || inputEl.dataset.nameFormatterBound === 'true') return;
  inputEl.dataset.nameFormatterBound = 'true';

  inputEl.addEventListener('input', () => {
    const start = inputEl.selectionStart;
    const end = inputEl.selectionEnd;
    const prevLen = inputEl.value.length;
    const nextVal = formatPersonName(inputEl.value);
    if (nextVal !== inputEl.value) {
      inputEl.value = nextVal;
      const diff = nextVal.length - prevLen;
      if (typeof start === 'number' && typeof end === 'number') {
        const nextPos = Math.max(0, Math.min(nextVal.length, start + diff));
        inputEl.setSelectionRange(nextPos, nextPos);
      }
    }
  });

  inputEl.addEventListener('blur', () => {
    inputEl.value = String(inputEl.value || '').trim().replace(/\s+/g, ' ');
    inputEl.value = formatPersonName(inputEl.value);
  });
}

function canStaffEditStudent(student) {
  if (hasFullAdminAccess) return true;
  if (!student || !student.created_at) return false;
  const createdTime = new Date(student.created_at).getTime();
  return Date.now() - createdTime <= TWO_MINUTES_MS;
}

function parseDateToIso(val) {
  if (!val) return null;

  if (val instanceof Date && !Number.isNaN(val.getTime())) {
    const y = val.getFullYear();
    const m = String(val.getMonth() + 1).padStart(2, '0');
    const d = String(val.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }

  if (typeof val === 'object' && val.result !== undefined) {
    return parseDateToIso(val.result);
  }

  const str = String(val).trim();
  if (!str) return null;

  if (/^\d{4}-\d{2}-\d{2}$/.test(str)) {
    return str;
  }

  const dmyMatch = str.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})$/);
  if (dmyMatch) {
    const d = String(dmyMatch[1]).padStart(2, '0');
    const m = String(dmyMatch[2]).padStart(2, '0');
    const y = dmyMatch[3];
    return `${y}-${m}-${d}`;
  }

  const dt = new Date(str);
  if (!Number.isNaN(dt.getTime())) {
    const y = dt.getFullYear();
    const m = String(dt.getMonth() + 1).padStart(2, '0');
    const d = String(dt.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }

  return null;
}

function isoToExcelDate(isoStr) {
  if (!isoStr) return null;
  const match = String(isoStr).match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!match) return null;
  const y = parseInt(match[1], 10);
  const m = parseInt(match[2], 10) - 1;
  const d = parseInt(match[3], 10);
  return new Date(Date.UTC(y, m, d));
}

function normalizePhoneCell(val) {
  if (val === null || val === undefined) return null;
  if (typeof val === 'object' && val.text) {
    val = val.text;
  }
  if (typeof val === 'object' && val.result !== undefined) {
    val = val.result;
  }
  let s = String(val).trim();
  if (!s || s === '-') return null;
  s = s.replace(/\s+/g, '');
  if (/^\d{9}$/.test(s)) {
    s = '0' + s;
  }
  return s;
}

function extractCellDisplayValue(cell) {
  if (!cell) return '';
  const v = cell.value;
  if (v === null || v === undefined) return '';
  if (v instanceof Date) return v;
  if (typeof v === 'object') {
    if (v.result !== undefined) return v.result;
    if (v.text !== undefined) return v.text;
    if (Array.isArray(v.richText)) {
      return v.richText.map(part => part.text || '').join('');
    }
  }
  return v;
}

function triggerDownloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

async function buildWorkbookBase(sheetTitle) {
  const ExcelJS = window.ExcelJS;
  if (!ExcelJS) {
    throw new Error('Thư viện ExcelJS chưa tải xong. Vui lòng kiểm tra kết nối mạng hoặc tải lại trang.');
  }

  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet(sheetTitle, {
    views: [{ state: 'frozen', ySplit: 1 }]
  });

  ws.columns = [
    { header: EXCEL_HEADERS[0], key: 'code', width: 14 },
    { header: EXCEL_HEADERS[1], key: 'name', width: 26 },
    { header: EXCEL_HEADERS[2], key: 'dob', width: 16 },
    { header: EXCEL_HEADERS[3], key: 'gender', width: 13 },
    { header: EXCEL_HEADERS[4], key: 'studentPhone', width: 18 },
    { header: EXCEL_HEADERS[5], key: 'parentPhone', width: 18 },
    { header: EXCEL_HEADERS[6], key: 'joinDate', width: 16 },
    { header: EXCEL_HEADERS[7], key: 'belt', width: 24 },
    { header: EXCEL_HEADERS[8], key: 'status', width: 15 }
  ];

  const headerRow = ws.getRow(1);
  headerRow.font = { bold: true, color: { argb: 'FFFFFFFF' }, size: 11 };
  headerRow.fill = {
    type: 'pattern',
    pattern: 'solid',
    fgColor: { argb: 'FF1E3A8A' }
  };
  headerRow.alignment = { vertical: 'middle', horizontal: 'center' };
  headerRow.height = 26;

  return { wb, ws };
}

function applyRowFormattingAndValidation(ws, startRow, endRow) {
  const beltFormula = `"${BELT_LEVELS.join(',')}"`;
  const statusFormula = `"${STATUS_OPTIONS.join(',')}"`;
  const genderFormula = `"${GENDER_OPTIONS.join(',')}"`;

  for (let r = startRow; r <= endRow; r++) {
    const row = ws.getRow(r);
    row.height = 22;
    row.alignment = { vertical: 'middle' };

    row.getCell(1).alignment = { vertical: 'middle', horizontal: 'center' };
    row.getCell(4).alignment = { vertical: 'middle', horizontal: 'center' };
    row.getCell(9).alignment = { vertical: 'middle', horizontal: 'center' };

    row.getCell(3).numFmt = 'dd/mm/yyyy';
    row.getCell(3).alignment = { vertical: 'middle', horizontal: 'center' };

    row.getCell(7).numFmt = 'dd/mm/yyyy';
    row.getCell(7).alignment = { vertical: 'middle', horizontal: 'center' };

    row.getCell(5).numFmt = '@';
    row.getCell(5).alignment = { vertical: 'middle', horizontal: 'center' };

    row.getCell(6).numFmt = '@';
    row.getCell(6).alignment = { vertical: 'middle', horizontal: 'center' };

    row.getCell(4).dataValidation = {
      type: 'list',
      allowBlank: false,
      formulae: [genderFormula],
      showErrorMessage: true,
      errorTitle: 'Giới tính không hợp lệ',
      error: 'Vui lòng chọn Nam hoặc Nữ từ danh sách sổ xuống.'
    };

    row.getCell(8).dataValidation = {
      type: 'list',
      allowBlank: false,
      formulae: [beltFormula],
      showErrorMessage: true,
      errorTitle: 'Cấp đai không hợp lệ',
      error: 'Vui lòng chọn cấp đai từ danh sách sổ xuống.'
    };

    row.getCell(9).dataValidation = {
      type: 'list',
      allowBlank: false,
      formulae: [statusFormula],
      showErrorMessage: true,
      errorTitle: 'Trạng thái không hợp lệ',
      error: 'Vui lòng chọn Đang tập, Bảo lưu hoặc Nghỉ.'
    };
  }
}

async function exportTemplateExcel() {
  try {
    const { wb, ws } = await buildWorkbookBase('Mau_Vo_Sinh');

    const sampleRows = [
      {
        code: 'PD001',
        name: 'Nguyễn Văn An',
        dob: isoToExcelDate('2015-05-20'),
        gender: 'Nam',
        studentPhone: '0901234567',
        parentPhone: '0912345678',
        joinDate: isoToExcelDate('2025-09-01'),
        belt: BELT_LEVELS[0] || 'Cấp 10 - Đai Trắng',
        status: 'Đang tập'
      }
    ];

    sampleRows.forEach(item => ws.addRow(item));
    applyRowFormattingAndValidation(ws, 2, 200);

    const buffer = await wb.xlsx.writeBuffer();
    const blob = new Blob([buffer], {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    });
    triggerDownloadBlob(blob, 'Mau_Nhap_Vo_Sinh_Phu_Duc.xlsx');
  } catch (err) {
    alert('Lỗi xuất file mẫu: ' + (err.message || err));
  }
}

async function exportCurrentStudentsExcel() {
  try {
    const { wb, ws } = await buildWorkbookBase('Danh_Sach_Vo_Sinh');

    sortByBeltLevel(allStudents, s => s.current_belt).forEach(s => {
      ws.addRow({
        code: s.student_code || '',
        name: s.full_name || '',
        dob: isoToExcelDate(s.dob),
        gender: s.gender || 'Nam',
        studentPhone: s.student_phone || '',
        parentPhone: s.parent_phone || '',
        joinDate: isoToExcelDate(s.join_date),
        belt: s.current_belt || (BELT_LEVELS[0] || ''),
        status: s.status || 'Đang tập'
      });
    });

    const lastRow = Math.max(2, allStudents.length + 1);
    applyRowFormattingAndValidation(ws, 2, lastRow);

    const buffer = await wb.xlsx.writeBuffer();
    const blob = new Blob([buffer], {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    });
    const todayStr = new Date().toISOString().slice(0, 10);
    triggerDownloadBlob(blob, `Danh_Sach_Vo_Sinh_Phu_Duc_${todayStr}.xlsx`);
  } catch (err) {
    alert('Lỗi xuất danh sách Excel: ' + (err.message || err));
  }
}

async function handleImportExcelFile(file) {
  if (!file) return;

  try {
    const ExcelJS = window.ExcelJS;
    if (!ExcelJS) {
      throw new Error('Thư viện ExcelJS chưa tải xong.');
    }

    const arrayBuffer = await file.arrayBuffer();
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(arrayBuffer);

    const ws = wb.worksheets[0];
    if (!ws || ws.rowCount < 2) {
      alert('File Excel không có dữ liệu võ sinh để nhập.');
      return;
    }

    const existingByCode = new Map();
    allStudents.forEach(s => {
      const c = (s.student_code || '').trim().toUpperCase();
      if (c) existingByCode.set(c, s);
    });

    const seenCodesInFile = new Map();
    const rowsToInsert = [];
    const duplicateCodeDetails = [];
    const skippedRows = [];

    for (let r = 2; r <= ws.rowCount; r++) {
      const row = ws.getRow(r);
      const rawCode = String(extractCellDisplayValue(row.getCell(1)) || '').trim().toUpperCase();
      const rawName = String(extractCellDisplayValue(row.getCell(2)) || '').trim();
      const fullName = formatPersonName(rawName).trim();
      const dobRaw = extractCellDisplayValue(row.getCell(3));
      const genderRaw = String(extractCellDisplayValue(row.getCell(4)) || 'Nam').trim();
      const studentPhoneRaw = extractCellDisplayValue(row.getCell(5));
      const parentPhoneRaw = extractCellDisplayValue(row.getCell(6));
      const joinDateRaw = extractCellDisplayValue(row.getCell(7));
      const beltRaw = String(extractCellDisplayValue(row.getCell(8)) || '').trim();
      const statusRaw = String(extractCellDisplayValue(row.getCell(9)) || 'Đang tập').trim();

      const hasAnyValue = rawCode || fullName || dobRaw || studentPhoneRaw || parentPhoneRaw || beltRaw;
      if (!hasAnyValue) continue;

      const dobIso = parseDateToIso(dobRaw);
      const joinDateIso = parseDateToIso(joinDateRaw) || new Date().toISOString().slice(0, 10);
      const gender = GENDER_OPTIONS.includes(genderRaw) ? genderRaw : 'Nam';
      const status = STATUS_OPTIONS.includes(statusRaw) ? statusRaw : 'Đang tập';
      const currentBelt = BELT_LEVELS.includes(beltRaw)
        ? beltRaw
        : (beltRaw || BELT_LEVELS[0] || 'Cấp 10 - Đai Trắng');

      if (!fullName || !dobIso) {
        skippedRows.push(`Dòng ${r} (thiếu Họ tên hoặc Ngày sinh)`);
        continue;
      }

      if (rawCode && existingByCode.has(rawCode)) {
        const ex = existingByCode.get(rawCode);
        duplicateCodeDetails.push(
          `• Dòng ${r} (${fullName} - Mã HV "${rawCode}"): trùng Mã HV với võ sinh "${formatPersonName(ex.full_name).trim()}" trên hệ thống.`
        );
        continue;
      }

      if (rawCode && seenCodesInFile.has(rawCode)) {
        duplicateCodeDetails.push(
          `• Dòng ${r} (${fullName} - Mã HV "${rawCode}"): trùng Mã HV với dòng ${seenCodesInFile.get(rawCode)} trong file.`
        );
        continue;
      }

      if (rawCode) {
        seenCodesInFile.set(rawCode, r);
      }

      rowsToInsert.push({
        student_code: rawCode || null,
        full_name: fullName,
        dob: dobIso,
        gender,
        student_phone: normalizePhoneCell(studentPhoneRaw),
        parent_phone: normalizePhoneCell(parentPhoneRaw),
        join_date: joinDateIso,
        current_belt: currentBelt,
        status
      });
    }

    if (rowsToInsert.length > 0) {
      const { error: insertError } = await supabase.from('students').insert(rowsToInsert);
      if (insertError) {
        alert('Lỗi nhập dữ liệu từ Excel: ' + insertError.message);
        return;
      }
      await loadStudents();
    }

    const messages = [];
    if (rowsToInsert.length > 0) {
      messages.push(`Đã nhập thành công ${rowsToInsert.length} võ sinh lên hệ thống.`);
    } else {
      messages.push('Không có dòng nào được thêm mới lên hệ thống.');
    }

    if (duplicateCodeDetails.length > 0) {
      messages.push(
        `\nMÃ HV BỊ TRÙNG CẦN HLV CHỈNH SỬA (${duplicateCodeDetails.length} dòng bỏ qua):\n` +
        duplicateCodeDetails.join('\n')
      );
    }

    if (skippedRows.length > 0) {
      messages.push(`\nDÒNG THIẾU THÔNG TIN BẮT BUỘC:\n• ${skippedRows.join('\n• ')}`);
    }

    alert(messages.join('\n'));
  } catch (err) {
    alert('Lỗi đọc file Excel: ' + (err.message || err));
  }
}

async function initAdminPage() {
  const authInfo = await checkAuthAndRole();
  if (!authInfo) return;

  currentUserRole = authInfo.role;

  const mustChange = await checkAndEnforcePasswordChange(authInfo.user, currentUserRole);
  if (mustChange) return;

  currentUserPosition = await resolveCurrentUserPosition(authInfo.user, currentUserRole);
  const currentFullName = await resolveCurrentUserFullName(authInfo.user, currentUserRole);
  const normPos = normalizePositionText(currentUserPosition);

  hasFullAdminAccess = currentUserRole === 'admin' || normPos === 'hlv trưởng';
  isViceCoachAddOnly = !hasFullAdminAccess && normPos === 'hlv phó';
  canAccessExamsTab = hasFullAdminAccess || isViceCoachAddOnly;

  const positionLabel = currentUserPosition || (isViceCoachAddOnly ? 'HLV Phó' : 'HLV');
  const roleBadge = document.getElementById('roleBadge');
  if (roleBadge) {
    roleBadge.textContent = currentFullName
      ? `${positionLabel} • ${currentFullName}`
      : positionLabel;
  }

  document.querySelectorAll('.admin-only').forEach(el => {
    const insideExamsTab = Boolean(el.closest('#tab-exams'));
    const isExamsTabBtn = el.matches('.tab-btn[data-tab="exams"]');
    const allowForViceCoach = isViceCoachAddOnly && (insideExamsTab || isExamsTabBtn);

    if (hasFullAdminAccess || allowForViceCoach) {
      el.classList.remove('hidden');
    } else {
      el.classList.add('hidden');
    }
  });

  const beltSelect = document.getElementById('currentBelt');
  beltSelect.innerHTML = BELT_LEVELS.map(belt => `<option value="${belt}">${belt}</option>`).join('');

  attachLiveNameFormatter(document.getElementById('fullName'));
  attachLiveNameFormatter(document.getElementById('staffFullName'));
  attachLiveNameFormatter(document.getElementById('editStaffFullName'));

  setupTabs();
  setupModalEvents();
  setupExcelEvents();
  await loadStudents();

  await initAttendanceModule(allStudents, hasFullAdminAccess, currentUserPosition);
  await initTuitionModule(allStudents, hasFullAdminAccess);

  if (canAccessExamsTab) {
    await initExamsModule(allStudents, async () => {
      await loadStudents();
    }, isViceCoachAddOnly);
  }

  if (hasFullAdminAccess) {
    await initStaffManagementModule();
  }

  setInterval(() => {
    if (!hasFullAdminAccess) {
      renderStudentsTable();
    }
  }, 5000);
}

function setupExcelEvents() {
  document.getElementById('exportTemplateBtn')?.addEventListener('click', exportTemplateExcel);
  document.getElementById('exportExcelBtn')?.addEventListener('click', exportCurrentStudentsExcel);

  const fileInput = document.getElementById('importExcelInput');
  document.getElementById('importExcelBtn')?.addEventListener('click', () => {
    if (fileInput) {
      fileInput.value = '';
      fileInput.click();
    }
  });

  fileInput?.addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (file) {
      await handleImportExcelFile(file);
    }
  });
}

function setActiveTab(targetTab) {
  const tabBtns = document.querySelectorAll('.tab-btn');
  tabBtns.forEach(b => {
    const isSelected = b.getAttribute('data-tab') === targetTab;
    b.classList.remove('bg-white', 'text-blue-950', 'text-blue-900', 'font-bold', 'shadow-md', 'ring-2', 'ring-amber-400', 'text-blue-200');
    b.classList.add('bg-blue-900', 'text-white', 'border', 'border-blue-700', 'font-semibold');

    if (isSelected) {
      b.classList.remove('bg-blue-900', 'text-white', 'border', 'border-blue-700', 'font-semibold');
      b.classList.add('bg-white', 'text-blue-950', 'border-white', 'font-bold', 'shadow-md');
      b.style.backgroundColor = '#ffffff';
      b.style.color = '#172554';
    } else {
      b.style.backgroundColor = '#1e3a8a';
      b.style.color = '#ffffff';
    }
  });

  ['students', 'attendance', 'tuition', 'tuition-confirm', 'exams', 'staff'].forEach(tabName => {
    const section = document.getElementById(`tab-${tabName}`);
    if (!section) return;
    if (tabName === targetTab) {
      section.classList.remove('hidden');
    } else {
      section.classList.add('hidden');
    }
  });

  if (targetTab === 'tuition-confirm' && hasFullAdminAccess) {
    refreshTuitionConfirmData();
  }
}

function setupTabs() {
  const tabBtns = document.querySelectorAll('.tab-btn');
  tabBtns.forEach(btn => {
    btn.addEventListener('click', (e) => {
      e.preventDefault();
      const targetTab = btn.getAttribute('data-tab');
      if (targetTab) {
        setActiveTab(targetTab);
      }
    });
  });

  setActiveTab('students');
  document.getElementById('logoutBtn')?.addEventListener('click', logoutUser);
}

export async function loadStudents() {
  const { data, error } = await supabase
    .from('students')
    .select('*')
    .order('created_at', { ascending: false });

  if (error) {
    alert('Lỗi tải danh sách võ sinh: ' + error.message);
    return;
  }

  allStudents = sortByBeltLevel(data || [], s => s.current_belt);
  updateStatistics();
  renderStudentsTable();

  refreshAttendanceStudents(allStudents);
  refreshTuitionStudents(allStudents);
  if (hasFullAdminAccess) {
    await refreshTuitionConfirmData();
  }
  if (canAccessExamsTab) {
    refreshExamsStudents(allStudents);
  }
}

function updateStatistics() {
  document.getElementById('statTotal').textContent = allStudents.length;
  document.getElementById('statActive').textContent = allStudents.filter(s => s.status === 'Đang tập').length;
  document.getElementById('statPaused').textContent = allStudents.filter(s => s.status === 'Bảo lưu').length;
  document.getElementById('statInactive').textContent = allStudents.filter(s => s.status === 'Nghỉ').length;
}

function renderStudentsTable() {
  const keyword = document.getElementById('filterSearch').value.toLowerCase().trim();
  const statusFilter = document.getElementById('filterStatus').value;

  const filtered = allStudents.filter(s => {
    const codeMatch = (s.student_code || '').toLowerCase().includes(keyword);
    const nameMatch = (s.full_name || '').toLowerCase().includes(keyword);
    const idNumberMatch = (s.id_number || '').toLowerCase().includes(keyword);
    const eduMatch = (s.education_level || '').toLowerCase().includes(keyword);
    const parentPhoneMatch = (s.parent_phone || '').includes(keyword);
    const studentPhoneMatch = (s.student_phone || '').includes(keyword);
    const addressMatch = (s.address || '').toLowerCase().includes(keyword);
    const matchKeyword =
      codeMatch ||
      nameMatch ||
      idNumberMatch ||
      eduMatch ||
      parentPhoneMatch ||
      studentPhoneMatch ||
      addressMatch;
    const matchStatus = statusFilter === 'ALL' || s.status === statusFilter;
    return matchKeyword && matchStatus;
  });

  const sortedFiltered = sortByBeltLevel(filtered, s => s.current_belt);

  const tbody = document.getElementById('studentsTableBody');
  if (sortedFiltered.length === 0) {
    tbody.innerHTML = '<tr><td colspan="13" class="py-6 text-center text-slate-400">Không có võ sinh nào phù hợp với điều kiện lọc.</td></tr>';
    return;
  }

  tbody.innerHTML = sortedFiltered.map(s => {
    let statusClass = 'bg-emerald-100 text-emerald-800';
    if (s.status === 'Bảo lưu') statusClass = 'bg-amber-100 text-amber-800';
    if (s.status === 'Nghỉ') statusClass = 'bg-slate-200 text-slate-700';

    const phoneLines = [
      s.parent_phone ? `<div><span class="font-semibold text-slate-700">PH:</span> ${s.parent_phone}</div>` : '',
      s.student_phone ? `<div><span class="font-semibold text-slate-700">HV:</span> ${s.student_phone}</div>` : ''
    ].filter(Boolean).join('') || '-';

    const heightVal = s.height_cm !== null && s.height_cm !== undefined && s.height_cm !== '' ? `${s.height_cm} cm` : '';
    const weightVal = s.weight_kg !== null && s.weight_kg !== undefined && s.weight_kg !== '' ? `${s.weight_kg} kg` : '';
    const metricsText = [heightVal, weightVal].filter(Boolean).join(' • ') || '-';

    const idNumberText = (s.id_number || '').trim() || '-';
    const educationText = (s.education_level || '').trim() || '-';
    const addressText = (s.address || '').trim() || '-';

    let actionButtons = '';
    if (hasFullAdminAccess) {
      actionButtons = `
        <td class="py-3 px-2.5 lg:px-3 text-right whitespace-nowrap space-x-2">
          <button onclick="window.editStudent('${s.id}')" class="text-blue-700 hover:underline font-medium">Sửa</button>
          <button onclick="window.deleteStudent('${s.id}', '${s.full_name}')" class="text-red-600 hover:underline font-medium">Xóa</button>
        </td>
      `;
    } else if (canStaffEditStudent(s)) {
      actionButtons = `
        <td class="py-3 px-2.5 lg:px-3 text-right whitespace-nowrap">
          <button onclick="window.editStudent('${s.id}')" class="text-blue-700 hover:underline font-medium">Sửa</button>
        </td>
      `;
    } else {
      actionButtons = `<td class="py-3 px-2.5 lg:px-3 text-right whitespace-nowrap"></td>`;
    }

    return `
      <tr class="hover:bg-slate-50">
        ${renderMobileCombinedStudentCells(s.student_code, s.full_name)}
        <td class="py-3 px-2.5 lg:px-3 text-slate-600 whitespace-nowrap">${formatDateVN(s.dob)}</td>
        <td class="py-3 px-2.5 lg:px-3 text-slate-600 whitespace-nowrap">${s.gender || '-'}</td>
        <td class="py-3 px-2.5 lg:px-3 text-slate-600 whitespace-nowrap">${idNumberText}</td>
        <td class="py-3 px-2.5 lg:px-3 text-slate-600 whitespace-nowrap">${educationText}</td>
        <td class="py-3 px-2.5 lg:px-3 text-slate-600 whitespace-nowrap">${metricsText}</td>
        <td class="py-3 px-2.5 lg:px-3 text-slate-600 whitespace-nowrap leading-snug">${phoneLines}</td>
        <td class="py-3 px-2.5 lg:px-3 text-slate-600 max-w-[220px] xl:max-w-[300px] truncate" title="${addressText !== '-' ? addressText : ''}">${addressText}</td>
        <td class="py-3 px-2.5 lg:px-3 font-medium text-blue-900 whitespace-nowrap">${s.current_belt}</td>
        <td class="py-3 px-2.5 lg:px-3 text-slate-600 whitespace-nowrap">${formatDateVN(s.join_date)}</td>
        <td class="py-3 px-2.5 lg:px-3 whitespace-nowrap">
          <span class="px-2.5 py-1 rounded-full text-xs font-semibold ${statusClass}">${s.status}</span>
        </td>
        ${actionButtons}
      </tr>
    `;
  }).join('');
}

document.getElementById('filterSearch').addEventListener('input', renderStudentsTable);
document.getElementById('filterStatus').addEventListener('change', renderStudentsTable);

function setStudentStatusFieldVisible(visible) {
  const statusGroup = document.getElementById('statusFieldGroup');
  if (!statusGroup) return;
  if (visible) {
    statusGroup.classList.remove('hidden');
  } else {
    statusGroup.classList.add('hidden');
  }
}

function setupModalEvents() {
  const modal = document.getElementById('studentModal');
  const form = document.getElementById('studentForm');

  document.getElementById('openAddModalBtn').addEventListener('click', () => {
    form.reset();
    document.getElementById('studentId').value = '';
    document.getElementById('studentCode').value = '';
    document.getElementById('idNumber').value = '';
    document.getElementById('educationLevel').value = '';
    document.getElementById('heightCm').value = '';
    document.getElementById('weightKg').value = '';
    document.getElementById('address').value = '';
    document.getElementById('status').value = 'Đang tập';
    setStudentStatusFieldVisible(false);
    document.getElementById('modalTitle').textContent = 'Thêm Võ Sinh Mới';
    document.getElementById('joinDate').valueAsDate = new Date();
    modal.classList.remove('hidden');
  });

  const closeModal = () => modal.classList.add('hidden');
  document.getElementById('closeModalBtn').addEventListener('click', closeModal);
  document.getElementById('cancelModalBtn').addEventListener('click', closeModal);

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const id = document.getElementById('studentId').value;
    const rawCode = document.getElementById('studentCode').value.trim().toUpperCase();
    const rawIdNumber = document.getElementById('idNumber').value.trim();
    const rawEducation = document.getElementById('educationLevel').value.trim();
    const heightVal = parseOptionalNumber(document.getElementById('heightCm').value);
    const weightVal = parseOptionalNumber(document.getElementById('weightKg').value);
    const rawStudentPhone = document.getElementById('studentPhone').value.trim();
    const rawParentPhone = document.getElementById('parentPhone').value.trim();
    const rawAddress = document.getElementById('address').value.trim();
    const statusValue = id ? document.getElementById('status').value : 'Đang tập';

    const studentData = {
      student_code: rawCode ? rawCode : null,
      full_name: formatPersonName(document.getElementById('fullName').value).trim(),
      dob: document.getElementById('dob').value,
      gender: document.getElementById('gender').value,
      id_number: rawIdNumber ? rawIdNumber : null,
      education_level: rawEducation ? rawEducation : null,
      height_cm: heightVal,
      weight_kg: weightVal,
      student_phone: rawStudentPhone ? rawStudentPhone : null,
      parent_phone: rawParentPhone ? rawParentPhone : null,
      address: rawAddress ? rawAddress : null,
      join_date: document.getElementById('joinDate').value,
      current_belt: document.getElementById('currentBelt').value,
      status: statusValue
    };

    if (id && !hasFullAdminAccess) {
      const existing = allStudents.find(item => item.id === id);
      if (!canStaffEditStudent(existing)) {
        closeModal();
        renderStudentsTable();
        return;
      }
    }

    const saveBtn = document.getElementById('saveStudentBtn');
    saveBtn.disabled = true;
    saveBtn.textContent = 'Đang lưu...';

    let error;
    if (id) {
      const res = await supabase.from('students').update(studentData).eq('id', id);
      error = res.error;
    } else {
      const res = await supabase.from('students').insert([studentData]);
      error = res.error;
    }

    saveBtn.disabled = false;
    saveBtn.textContent = 'Lưu hồ sơ';

    if (error) {
      alert('Lỗi khi lưu hồ sơ: ' + error.message);
    } else {
      closeModal();
      await loadStudents();
    }
  });
}

window.editStudent = (id) => {
  const s = allStudents.find(item => item.id === id);
  if (!s) return;

  if (!canStaffEditStudent(s)) {
    renderStudentsTable();
    return;
  }

  document.getElementById('studentId').value = s.id;
  document.getElementById('studentCode').value = s.student_code || '';
  document.getElementById('fullName').value = s.full_name;
  document.getElementById('dob').value = s.dob;
  document.getElementById('gender').value = s.gender;
  document.getElementById('idNumber').value = s.id_number || '';
  document.getElementById('educationLevel').value = s.education_level || '';
  document.getElementById('heightCm').value = s.height_cm ?? '';
  document.getElementById('weightKg').value = s.weight_kg ?? '';
  document.getElementById('studentPhone').value = s.student_phone || '';
  document.getElementById('parentPhone').value = s.parent_phone || '';
  document.getElementById('address').value = s.address || '';
  document.getElementById('joinDate').value = s.join_date;
  document.getElementById('currentBelt').value = s.current_belt;
  document.getElementById('status').value = s.status || 'Đang tập';

  setStudentStatusFieldVisible(true);
  document.getElementById('modalTitle').textContent = 'Cập Nhật Hồ Sơ Võ Sinh';
  document.getElementById('studentModal').classList.remove('hidden');
};

window.deleteStudent = async (id, name) => {
  if (!hasFullAdminAccess) return;
  if (!confirm(`Bạn có chắc chắn muốn xóa toàn bộ hồ sơ của võ sinh "${name}" không? Hành động này không thể hoàn tác.`)) {
    return;
  }
  const { error } = await supabase.from('students').delete().eq('id', id);
  if (error) {
    alert('Lỗi khi xóa: ' + error.message);
  } else {
    await loadStudents();
  }
};

initAdminPage();