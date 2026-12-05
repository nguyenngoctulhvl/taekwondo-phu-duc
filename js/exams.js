// js/exams.js
import { supabase, BELT_LEVELS, formatDateVN, sortByBeltLevel } from './config.js';

const RESULT_OPTIONS = ['Chờ kết quả', 'Đạt', 'Không đạt'];
const EXAM_EXCEL_HEADERS = [
  'Mã HV',
  'Họ và tên',
  'Cấp đai hiện tại',
  'Kết quả'
];

let activeStudents = [];
let examsList = [];
let selectedExamId = null;
let currentCandidates = [];
let onStudentsPromotedCallback = null;
let availableCandidatesForModal = [];
let selectedCandidateIds = new Set();
let isAddCandidatesOnly = false;

function formatPersonName(rawName) {
  if (!rawName) return '';
  const cleaned = String(rawName).trim().replace(/\s+/g, ' ').toLowerCase();
  if (!cleaned) return '';
  return cleaned
    .split(' ')
    .map(word => word.charAt(0).toLocaleUpperCase('vi-VN') + word.slice(1))
    .join(' ');
}

function getNextBeltSuggestion(currentBelt) {
  const idx = BELT_LEVELS.indexOf(currentBelt);
  if (idx >= 0 && idx + 1 < BELT_LEVELS.length) {
    return BELT_LEVELS[idx + 1];
  }
  return currentBelt || BELT_LEVELS[0] || '';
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

function normalizeResultValue(rawVal) {
  const s = String(rawVal || '').trim().toLowerCase();
  if (!s) return 'Chờ kết quả';
  if (s === 'đạt' || s === 'dat' || s === 'pass') return 'Đạt';
  if (s === 'không đạt' || s === 'khong dat' || s === 'rớt' || s === 'rot' || s === 'fail') return 'Không đạt';
  return 'Chờ kết quả';
}

function applyExamPermissionsUI() {
  const hiddenForAddOnlyIds = [
    'openNewExamModalBtn',
    'importExamExcelBtn',
    'exportExamTemplateBtn',
    'deleteExamBtn'
  ];

  hiddenForAddOnlyIds.forEach(id => {
    const el = document.getElementById(id);
    if (!el) return;
    if (isAddCandidatesOnly) {
      el.classList.add('hidden');
    } else {
      el.classList.remove('hidden');
    }
  });
}

export async function initExamsModule(studentsList, onPromoted, addOnly = false) {
  activeStudents = sortByBeltLevel(
    (studentsList || []).filter(s => s.status === 'Đang tập'),
    s => s.current_belt
  );
  onStudentsPromotedCallback = onPromoted || null;
  isAddCandidatesOnly = Boolean(addOnly);

  applyExamPermissionsUI();
  setupExamModals();
  setupExamExcelEvents();
  await loadExamsList();
}

export async function refreshExamsStudents(studentsList) {
  activeStudents = sortByBeltLevel(
    (studentsList || []).filter(s => s.status === 'Đang tập'),
    s => s.current_belt
  );
  if (selectedExamId) {
    await loadExamCandidates(selectedExamId);
  }
}

function setupExamExcelEvents() {
  if (isAddCandidatesOnly) return;

  document.getElementById('exportExamTemplateBtn')?.addEventListener('click', exportExamTemplateExcel);

  const fileInput = document.getElementById('importExamExcelInput');
  document.getElementById('importExamExcelBtn')?.addEventListener('click', () => {
    if (!selectedExamId) {
      alert('Vui lòng chọn một kỳ thi trước khi nhập file Excel.');
      return;
    }
    if (fileInput) {
      fileInput.value = '';
      fileInput.click();
    }
  });

  fileInput?.addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (file) {
      await handleImportExamExcel(file);
    }
  });
}

async function exportExamTemplateExcel() {
  if (isAddCandidatesOnly) return;
  try {
    if (!selectedExamId) {
      alert('Vui lòng chọn một kỳ thi trước khi xuất file mẫu.');
      return;
    }
    const ExcelJS = window.ExcelJS;
    if (!ExcelJS) {
      throw new Error('Thư viện ExcelJS chưa tải xong. Vui lòng tải lại trang.');
    }

    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('Danh_Sach_Thi', {
      views: [{ state: 'frozen', ySplit: 1 }]
    });

    ws.columns = [
      { header: EXAM_EXCEL_HEADERS[0], key: 'code', width: 14 },
      { header: EXAM_EXCEL_HEADERS[1], key: 'name', width: 28 },
      { header: EXAM_EXCEL_HEADERS[2], key: 'currentBelt', width: 28 },
      { header: EXAM_EXCEL_HEADERS[3], key: 'result', width: 18 }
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

    if (currentCandidates.length > 0) {
      currentCandidates.forEach(c => {
        const st = c.students || {};
        ws.addRow({
          code: st.student_code || '',
          name: st.full_name || '',
          currentBelt: st.current_belt || '',
          result: c.result || 'Chờ kết quả'
        });
      });
    } else {
      const sampleSt = activeStudents[0];
      ws.addRow({
        code: sampleSt?.student_code || 'PD001',
        name: sampleSt?.full_name || 'Nguyễn Văn An',
        currentBelt: sampleSt?.current_belt || (BELT_LEVELS[0] || 'Cấp 10 - Đai Trắng'),
        result: 'Chờ kết quả'
      });
    }

    const beltFormula = `"${BELT_LEVELS.join(',')}"`;
    const resultFormula = `"${RESULT_OPTIONS.join(',')}"`;
    const endRow = Math.max(200, currentCandidates.length + 20);

    for (let r = 2; r <= endRow; r++) {
      const row = ws.getRow(r);
      row.height = 22;
      row.alignment = { vertical: 'middle' };
      row.getCell(1).alignment = { vertical: 'middle', horizontal: 'center' };
      row.getCell(4).alignment = { vertical: 'middle', horizontal: 'center' };

      row.getCell(3).dataValidation = {
        type: 'list',
        allowBlank: false,
        formulae: [beltFormula],
        showErrorMessage: true,
        errorTitle: 'Cấp đai không hợp lệ',
        error: 'Vui lòng chọn cấp đai hiện tại từ danh sách sổ xuống.'
      };

      row.getCell(4).dataValidation = {
        type: 'list',
        allowBlank: false,
        formulae: [resultFormula],
        showErrorMessage: true,
        errorTitle: 'Kết quả không hợp lệ',
        error: 'Vui lòng chọn Chờ kết quả, Đạt hoặc Không đạt.'
      };
    }

    const buffer = await wb.xlsx.writeBuffer();
    const blob = new Blob([buffer], {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    });
    const exam = examsList.find(e => e.id === selectedExamId);
    const safeName = (exam?.exam_name || 'Ky_Thi').replace(/[^\w\u00C0-\u024F\u1E00-\u1EFF]+/g, '_');
    triggerDownloadBlob(blob, `Mau_Thi_Thang_Cap_${safeName}.xlsx`);
  } catch (err) {
    alert('Lỗi xuất file mẫu kỳ thi: ' + (err.message || err));
  }
}

async function handleImportExamExcel(file) {
  if (isAddCandidatesOnly) return;
  try {
    if (!selectedExamId) {
      alert('Vui lòng chọn một kỳ thi trước khi nhập file Excel.');
      return;
    }

    const ExcelJS = window.ExcelJS;
    if (!ExcelJS) {
      throw new Error('Thư viện ExcelJS chưa tải xong.');
    }

    const arrayBuffer = await file.arrayBuffer();
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(arrayBuffer);

    const ws = wb.worksheets[0];
    if (!ws || ws.rowCount < 2) {
      alert('File Excel không có dữ liệu thí sinh.');
      return;
    }

    const { data: allDbStudents, error: stErr } = await supabase
      .from('students')
      .select('id, student_code, full_name, current_belt');

    if (stErr) {
      alert('Lỗi đọc danh sách võ sinh: ' + stErr.message);
      return;
    }

    const byCode = new Map();
    const byName = new Map();
    (allDbStudents || []).forEach(s => {
      const code = String(s.student_code || '').trim().toUpperCase();
      if (code) byCode.set(code, s);
      const normName = formatPersonName(s.full_name).toLowerCase();
      if (normName && !byName.has(normName)) {
        byName.set(normName, s);
      }
    });

    let savedCount = 0;
    let promotedCount = 0;
    const notFoundRows = [];

    for (let r = 2; r <= ws.rowCount; r++) {
      const row = ws.getRow(r);
      const code = String(extractCellDisplayValue(row.getCell(1)) || '').trim().toUpperCase();
      const rawName = String(extractCellDisplayValue(row.getCell(2)) || '').trim();
      const fullName = formatPersonName(rawName);
      const currentBeltCell = String(extractCellDisplayValue(row.getCell(3)) || '').trim();
      const resultCell = normalizeResultValue(extractCellDisplayValue(row.getCell(4)));

      if (!code && !fullName && !currentBeltCell) continue;

      const matchedStudent = (code && byCode.get(code)) || (fullName && byName.get(fullName.toLowerCase()));
      if (!matchedStudent) {
        notFoundRows.push(`Dòng ${r} (${fullName || code || 'Không rõ'})`);
        continue;
      }

      const finalCurrentBelt = currentBeltCell || matchedStudent.current_belt;
      const finalTargetBelt = getNextBeltSuggestion(finalCurrentBelt);

      if (finalCurrentBelt && finalCurrentBelt !== matchedStudent.current_belt) {
        await supabase
          .from('students')
          .update({ current_belt: finalCurrentBelt })
          .eq('id', matchedStudent.id);
      }

      const { error: upsertErr } = await supabase
        .from('exam_results')
        .upsert(
          [{
            exam_id: selectedExamId,
            student_id: matchedStudent.id,
            target_belt: finalTargetBelt,
            result: resultCell
          }],
          { onConflict: 'exam_id,student_id' }
        );

      if (upsertErr) {
        notFoundRows.push(`Dòng ${r} (${matchedStudent.full_name}: ${upsertErr.message})`);
        continue;
      }

      savedCount += 1;

      if (resultCell === 'Đạt' && finalTargetBelt) {
        const { error: beltErr } = await supabase
          .from('students')
          .update({ current_belt: finalTargetBelt })
          .eq('id', matchedStudent.id);

        if (!beltErr) {
          promotedCount += 1;
        }
      }
    }

    if ((savedCount > 0 || promotedCount > 0) && typeof onStudentsPromotedCallback === 'function') {
      await onStudentsPromotedCallback();
    } else {
      await loadExamCandidates(selectedExamId);
    }

    const parts = [`Đã tự động cập nhật ${savedCount} thí sinh & tự động tính cấp đai dự thi.`];
    if (promotedCount > 0) {
      parts.push(`Đã tự động nâng cấp đai cho ${promotedCount} thí sinh Đạt.`);
    }
    if (notFoundRows.length > 0) {
      parts.push(`\nKhông tìm thấy / bỏ qua:\n• ${notFoundRows.join('\n• ')}`);
    }
    alert(parts.join('\n'));
  } catch (err) {
    alert('Lỗi nhập file Excel kỳ thi: ' + (err.message || err));
  }
}

async function loadExamsList() {
  const { data, error } = await supabase
    .from('exams')
    .select('*')
    .order('exam_date', { ascending: false });

  if (error) {
    alert('Lỗi tải danh sách kỳ thi: ' + error.message);
    return;
  }

  examsList = data || [];
  renderExamsList();
}

function renderExamsList() {
  const container = document.getElementById('examsListContainer');
  if (!container) return;

  if (examsList.length === 0) {
    container.innerHTML = '<p class="text-sm text-slate-400 text-center py-4">Chưa có kỳ thi nào.</p>';
    return;
  }

  container.innerHTML = examsList.map(ex => {
    const isSelected = ex.id === selectedExamId;
    return `
      <button
        type="button"
        onclick="window.selectExam('${ex.id}')"
        class="w-full text-left p-3 rounded-xl border transition ${
          isSelected
            ? 'bg-blue-50 border-blue-600 text-blue-950'
            : 'bg-white border-slate-200 hover:bg-slate-50 text-slate-800'
        }"
      >
        <div class="font-bold text-sm">${ex.exam_name}</div>
        <div class="text-xs text-slate-500 mt-0.5">Ngày thi: ${formatDateVN(ex.exam_date)}</div>
      </button>
    `;
  }).join('');
}

window.selectExam = async (examId) => {
  selectedExamId = examId;
  renderExamsList();

  const exam = examsList.find(e => e.id === examId);
  if (!exam) return;

  document.getElementById('noExamSelected').classList.add('hidden');
  document.getElementById('examDetailContainer').classList.remove('hidden');
  document.getElementById('selectedExamTitle').textContent = exam.exam_name;
  document.getElementById('selectedExamDate').textContent = `Ngày thi: ${formatDateVN(exam.exam_date)}`;
  applyExamPermissionsUI();

  await loadExamCandidates(examId);
};

async function loadExamCandidates(examId) {
  const { data, error } = await supabase
    .from('exam_results')
    .select('*, students(id, student_code, full_name, current_belt)')
    .eq('exam_id', examId);

  if (error) {
    alert('Lỗi tải danh sách thí sinh: ' + error.message);
    return;
  }

  currentCandidates = sortByBeltLevel(
    data || [],
    item => item.students?.current_belt || item.target_belt,
    item => item.students?.full_name || ''
  );
  renderExamCandidates();
}

function renderExamCandidates() {
  const tbody = document.getElementById('examCandidatesBody');
  const countEl = document.getElementById('examCandidatesCount');
  if (countEl) {
    countEl.textContent = currentCandidates.length;
  }
  if (!tbody) return;

  if (currentCandidates.length === 0) {
    tbody.innerHTML = '<tr><td colspan="5" class="py-6 text-center text-slate-400">Chưa có thí sinh nào trong kỳ thi này.</td></tr>';
    return;
  }

  tbody.innerHTML = currentCandidates.map(c => {
    const st = c.students || {};
    const currentResult = c.result || 'Chờ kết quả';
    const computedTargetBelt = getNextBeltSuggestion(st.current_belt) || c.target_belt || '-';

    const resultSelectHtml = isAddCandidatesOnly
      ? `
        <span class="inline-block px-2.5 py-1 rounded-lg text-xs font-semibold bg-slate-100 text-slate-700 border border-slate-200">
          ${currentResult}
        </span>
      `
      : `
        <select
          onchange="window.onCandidateResultChange('${c.id}', '${c.student_id}', '${computedTargetBelt}', this.value)"
          class="w-full px-2 py-1 border border-slate-300 rounded-lg text-sm bg-white"
        >
          <option value="Chờ kết quả" ${currentResult === 'Chờ kết quả' ? 'selected' : ''}>Chờ kết quả</option>
          <option value="Đạt" ${currentResult === 'Đạt' ? 'selected' : ''}>Đạt</option>
          <option value="Không đạt" ${currentResult === 'Không đạt' ? 'selected' : ''}>Không đạt</option>
        </select>
      `;

    const deleteActionHtml = isAddCandidatesOnly
      ? ''
      : `
        <button
          type="button"
          onclick="window.removeCandidate('${c.id}')"
          class="text-xs font-semibold text-red-600 hover:underline"
        >
          Xóa
        </button>
      `;

    return `
      <tr>
        <td class="py-2.5 px-3 whitespace-nowrap">
          <div class="font-mono text-xs font-bold text-blue-800">${st.student_code || '-'}</div>
          <div class="font-semibold text-slate-900">${st.full_name || '-'}</div>
        </td>
        <td class="py-2.5 px-3 text-slate-600 whitespace-nowrap">${st.current_belt || '-'}</td>
        <td class="py-2.5 px-3 font-semibold text-blue-900 whitespace-nowrap">${computedTargetBelt}</td>
        <td class="py-2.5 px-3 whitespace-nowrap min-w-[140px]">
          ${resultSelectHtml}
        </td>
        <td class="py-2.5 px-3 text-right whitespace-nowrap">
          ${deleteActionHtml}
        </td>
      </tr>
    `;
  }).join('');
}

window.onCandidateResultChange = async (candidateId, studentId, targetBelt, nextResult) => {
  if (isAddCandidatesOnly) return;
  const resultVal = nextResult || 'Chờ kết quả';

  const { error } = await supabase
    .from('exam_results')
    .update({
      target_belt: targetBelt,
      result: resultVal
    })
    .eq('id', candidateId);

  if (error) {
    alert('Lỗi tự động cập nhật kết quả thi: ' + error.message);
    return;
  }

  if (resultVal === 'Đạt' && studentId && targetBelt) {
    const { error: beltErr } = await supabase
      .from('students')
      .update({ current_belt: targetBelt })
      .eq('id', studentId);

    if (beltErr) {
      alert('Đã cập nhật kết quả nhưng lỗi tự động nâng đai: ' + beltErr.message);
    } else if (typeof onStudentsPromotedCallback === 'function') {
      await onStudentsPromotedCallback();
    }
  }

  await loadExamCandidates(selectedExamId);
};

window.removeCandidate = async (candidateId) => {
  if (isAddCandidatesOnly) return;
  if (!confirm('Xóa thí sinh này khỏi kỳ thi?')) return;
  const { error } = await supabase.from('exam_results').delete().eq('id', candidateId);
  if (error) {
    alert('Lỗi xóa thí sinh: ' + error.message);
    return;
  }
  await loadExamCandidates(selectedExamId);
};

function updateCandidateSelectionSummary() {
  const summaryEl = document.getElementById('candidateSelectedSummary');
  const submitBtn = document.getElementById('submitAddCandidatesBtn');
  const count = selectedCandidateIds.size;

  if (summaryEl) {
    if (count === 0) {
      summaryEl.textContent = 'Bấm để chọn võ sinh đang tập...';
      summaryEl.classList.remove('font-semibold', 'text-blue-900');
      summaryEl.classList.add('text-slate-700');
    } else {
      summaryEl.textContent = `Đã chọn ${count} võ sinh dự thi`;
      summaryEl.classList.remove('text-slate-700');
      summaryEl.classList.add('font-semibold', 'text-blue-900');
    }
  }

  if (submitBtn) {
    submitBtn.textContent = count > 0 ? `Thêm thí sinh (${count})` : 'Thêm thí sinh';
  }
}

function renderCandidateChecklist() {
  const container = document.getElementById('candidateChecklistContainer');
  if (!container) return;

  const keyword = (document.getElementById('candidateSearchInput')?.value || '').toLowerCase().trim();
  const filtered = availableCandidatesForModal.filter(s =>
    (s.full_name || '').toLowerCase().includes(keyword) ||
    (s.student_code || '').toLowerCase().includes(keyword) ||
    (s.current_belt || '').toLowerCase().includes(keyword)
  );

  if (filtered.length === 0) {
    container.innerHTML = '<p class="text-xs text-slate-400 text-center py-4">Không tìm thấy võ sinh phù hợp.</p>';
    return;
  }

  container.innerHTML = filtered.map(s => {
    const isChecked = selectedCandidateIds.has(s.id);
    const nextBelt = getNextBeltSuggestion(s.current_belt);
    return `
      <label class="flex items-start gap-2.5 p-2.5 hover:bg-blue-50/70 rounded-lg cursor-pointer transition select-none">
        <input
          type="checkbox"
          value="${s.id}"
          ${isChecked ? 'checked' : ''}
          onchange="window.toggleCandidateCheckbox('${s.id}', this.checked)"
          class="mt-0.5 w-4 h-4 accent-emerald-600 rounded cursor-pointer shrink-0"
        >
        <div class="min-w-0 flex-1 text-xs">
          <div class="font-semibold text-slate-900 truncate">
            ${s.student_code ? `<span class="font-mono text-blue-800">[${s.student_code}]</span> ` : ''}${s.full_name}
          </div>
          <div class="text-slate-500 mt-0.5 truncate">
            ${s.current_belt || '-'} → <span class="text-blue-800 font-medium">${nextBelt || '-'}</span>
          </div>
        </div>
      </label>
    `;
  }).join('');
}

window.toggleCandidateCheckbox = (studentId, checked) => {
  if (!studentId) return;
  if (checked) {
    selectedCandidateIds.add(studentId);
  } else {
    selectedCandidateIds.delete(studentId);
  }
  updateCandidateSelectionSummary();
};

function setupExamModals() {
  const newExamModal = document.getElementById('newExamModal');
  const newExamForm = document.getElementById('newExamForm');

  if (!isAddCandidatesOnly) {
    document.getElementById('openNewExamModalBtn')?.addEventListener('click', () => {
      newExamForm.reset();
      document.getElementById('examDateInput').valueAsDate = new Date();
      newExamModal.classList.remove('hidden');
    });

    const closeNewExam = () => newExamModal.classList.add('hidden');
    document.getElementById('closeNewExamModalBtn')?.addEventListener('click', closeNewExam);
    document.getElementById('cancelNewExamBtn')?.addEventListener('click', closeNewExam);

    newExamForm?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const examName = document.getElementById('examNameInput').value.trim();
      const examDate = document.getElementById('examDateInput').value;
      if (!examName || !examDate) return;

      const { data, error } = await supabase
        .from('exams')
        .insert([{ exam_name: examName, exam_date: examDate }])
        .select()
        .single();

      if (error) {
        alert('Lỗi tạo kỳ thi: ' + error.message);
        return;
      }

      closeNewExam();
      await loadExamsList();
      if (data?.id) {
        await window.selectExam(data.id);
      }
    });

    document.getElementById('deleteExamBtn')?.addEventListener('click', async () => {
      if (!selectedExamId) return;
      if (!confirm('Bạn có chắc chắn muốn xóa kỳ thi này và toàn bộ danh sách thí sinh bên trong?')) return;

      const { error } = await supabase.from('exams').delete().eq('id', selectedExamId);
      if (error) {
        alert('Lỗi xóa kỳ thi: ' + error.message);
        return;
      }

      selectedExamId = null;
      document.getElementById('examDetailContainer').classList.add('hidden');
      document.getElementById('noExamSelected').classList.remove('hidden');
      await loadExamsList();
    });
  }

  const addCandidateModal = document.getElementById('addCandidateModal');
  const addCandidateForm = document.getElementById('addCandidateForm');
  const dropdownToggle = document.getElementById('candidateDropdownToggle');
  const dropdownMenu = document.getElementById('candidateDropdownMenu');
  const searchInput = document.getElementById('candidateSearchInput');

  dropdownToggle?.addEventListener('click', () => {
    dropdownMenu?.classList.toggle('hidden');
    if (dropdownMenu && !dropdownMenu.classList.contains('hidden')) {
      searchInput?.focus();
    }
  });

  searchInput?.addEventListener('input', renderCandidateChecklist);

  document.getElementById('selectAllCandidatesBtn')?.addEventListener('click', () => {
    const keyword = (searchInput?.value || '').toLowerCase().trim();
    availableCandidatesForModal.forEach(s => {
      const match =
        (s.full_name || '').toLowerCase().includes(keyword) ||
        (s.student_code || '').toLowerCase().includes(keyword) ||
        (s.current_belt || '').toLowerCase().includes(keyword);
      if (match) {
        selectedCandidateIds.add(s.id);
      }
    });
    renderCandidateChecklist();
    updateCandidateSelectionSummary();
  });

  document.getElementById('clearAllCandidatesBtn')?.addEventListener('click', () => {
    selectedCandidateIds.clear();
    renderCandidateChecklist();
    updateCandidateSelectionSummary();
  });

  document.getElementById('openAddCandidateBtn')?.addEventListener('click', () => {
    if (!selectedExamId) return;
    const existingIds = new Set(currentCandidates.map(c => c.student_id));
    availableCandidatesForModal = sortByBeltLevel(
      activeStudents.filter(s => !existingIds.has(s.id)),
      s => s.current_belt
    );

    if (availableCandidatesForModal.length === 0) {
      alert('Tất cả võ sinh đang tập đã có trong kỳ thi này.');
      return;
    }

    selectedCandidateIds.clear();
    if (searchInput) searchInput.value = '';
    dropdownMenu?.classList.remove('hidden');
    renderCandidateChecklist();
    updateCandidateSelectionSummary();
    addCandidateModal.classList.remove('hidden');
  });

  const closeCandidateModal = () => addCandidateModal.classList.add('hidden');
  document.getElementById('closeCandidateModalBtn')?.addEventListener('click', closeCandidateModal);
  document.getElementById('cancelCandidateBtn')?.addEventListener('click', closeCandidateModal);

  addCandidateForm?.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!selectedExamId) return;

    if (selectedCandidateIds.size === 0) {
      alert('Vui lòng chọn ít nhất 1 võ sinh đang tập để thêm vào kỳ thi.');
      return;
    }

    const submitBtn = document.getElementById('submitAddCandidatesBtn');
    if (submitBtn) {
      submitBtn.disabled = true;
      submitBtn.textContent = 'Đang thêm...';
    }

    const rowsToInsert = [];
    selectedCandidateIds.forEach(studentId => {
      const st = activeStudents.find(s => s.id === studentId);
      if (!st) return;
      const autoTargetBelt = getNextBeltSuggestion(st.current_belt);
      if (!autoTargetBelt) return;

      rowsToInsert.push({
        exam_id: selectedExamId,
        student_id: studentId,
        target_belt: autoTargetBelt,
        result: 'Chờ kết quả'
      });
    });

    const { error } = await supabase
      .from('exam_results')
      .insert(rowsToInsert);

    if (submitBtn) {
      submitBtn.disabled = false;
      submitBtn.textContent = 'Thêm thí sinh';
    }

    if (error) {
      alert('Lỗi thêm thí sinh: ' + error.message);
      return;
    }

    closeCandidateModal();
    if (typeof onStudentsPromotedCallback === 'function') {
      await onStudentsPromotedCallback();
    } else {
      await loadExamCandidates(selectedExamId);
    }
  });
}