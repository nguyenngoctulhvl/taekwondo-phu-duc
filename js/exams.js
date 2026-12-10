// js/exams.js
import { supabase, BELT_LEVELS, formatDateVN, sortByBeltLevel } from './config.js';

let allStudents = [];
let examsList = [];
let selectedExamId = null;
let currentCandidates = [];
let onBeltPromotedCallback = null;
let isViceCoachAddOnly = false;
let selectedCandidateIds = new Set();

function formatExamTime(rawTime) {
  if (!rawTime) return '';
  const match = String(rawTime).match(/^(\d{1,2}):(\d{2})/);
  if (!match) return String(rawTime);
  return `${String(match[1]).padStart(2, '0')}:${match[2]}`;
}

function formatExamScheduleText(exam) {
  if (!exam) return '--/--/----';
  const datePart = exam.exam_date ? formatDateVN(exam.exam_date) : '--/--/----';
  const timePart = formatExamTime(exam.exam_time);
  return timePart ? `${datePart} • Giờ thi: ${timePart}` : datePart;
}

function getNextBeltLevel(currentBelt) {
  const idx = BELT_LEVELS.indexOf(currentBelt);
  if (idx !== -1 && idx + 1 < BELT_LEVELS.length) {
    return BELT_LEVELS[idx + 1];
  }
  return currentBelt || (BELT_LEVELS[0] || '');
}

export async function initExamsModule(studentsList, onPromoted, viceCoachOnly = false) {
  allStudents = studentsList || [];
  onBeltPromotedCallback = onPromoted;
  isViceCoachAddOnly = Boolean(viceCoachOnly);

  setupExamModals();
  applyViceCoachRestrictions();
  await loadExams();
}

export function refreshExamsStudents(studentsList) {
  allStudents = studentsList || [];
  if (selectedExamId) {
    renderExamCandidatesTable();
  }
}

function applyViceCoachRestrictions() {
  const deleteBtn = document.getElementById('deleteExamBtn');
  const editBtn = document.getElementById('openEditExamModalBtn');

  if (deleteBtn) {
    deleteBtn.classList.toggle('hidden', isViceCoachAddOnly);
  }
  if (editBtn) {
    editBtn.classList.toggle('hidden', isViceCoachAddOnly || !selectedExamId);
  }
}

function setupExamModals() {
  // Modal Tạo kỳ thi mới
  const newExamModal = document.getElementById('newExamModal');
  const newExamForm = document.getElementById('newExamForm');

  document.getElementById('openNewExamModalBtn')?.addEventListener('click', () => {
    newExamForm?.reset();
    const dateInput = document.getElementById('examDateInput');
    if (dateInput) dateInput.valueAsDate = new Date();
    newExamModal?.classList.remove('hidden');
  });

  const closeNewExamModal = () => newExamModal?.classList.add('hidden');
  document.getElementById('closeNewExamModalBtn')?.addEventListener('click', closeNewExamModal);
  document.getElementById('cancelNewExamBtn')?.addEventListener('click', closeNewExamModal);

  newExamForm?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const examName = (document.getElementById('examNameInput')?.value || '').trim();
    const examDate = document.getElementById('examDateInput')?.value || '';
    const rawTime = (document.getElementById('examTimeInput')?.value || '').trim();
    if (!examName || !examDate) return;

    const { data, error } = await supabase
      .from('exams')
      .insert([{
        exam_name: examName,
        exam_date: examDate,
        exam_time: rawTime || null
      }])
      .select()
      .single();

    if (error) {
      alert('Lỗi tạo kỳ thi: ' + error.message);
      return;
    }

    closeNewExamModal();
    await loadExams();
    if (data?.id) {
      await selectExam(data.id);
    }
  });

  // Modal Chỉnh sửa kỳ thi (chỉ Admin)
  const editExamModal = document.getElementById('editExamModal');
  const editExamForm = document.getElementById('editExamForm');

  document.getElementById('openEditExamModalBtn')?.addEventListener('click', () => {
    if (isViceCoachAddOnly || !selectedExamId) return;
    const exam = examsList.find(item => item.id === selectedExamId);
    if (!exam) return;

    document.getElementById('editExamIdInput').value = exam.id;
    document.getElementById('editExamNameInput').value = exam.exam_name || '';
    document.getElementById('editExamDateInput').value = exam.exam_date || '';
    document.getElementById('editExamTimeInput').value = formatExamTime(exam.exam_time);
    editExamModal?.classList.remove('hidden');
  });

  const closeEditExamModal = () => editExamModal?.classList.add('hidden');
  document.getElementById('closeEditExamModalBtn')?.addEventListener('click', closeEditExamModal);
  document.getElementById('cancelEditExamBtn')?.addEventListener('click', closeEditExamModal);

  editExamForm?.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (isViceCoachAddOnly) return;

    const examId = document.getElementById('editExamIdInput')?.value || '';
    const examName = (document.getElementById('editExamNameInput')?.value || '').trim();
    const examDate = document.getElementById('editExamDateInput')?.value || '';
    const rawTime = (document.getElementById('editExamTimeInput')?.value || '').trim();
    if (!examId || !examName || !examDate) return;

    const saveBtn = document.getElementById('saveEditExamBtn');
    if (saveBtn) {
      saveBtn.disabled = true;
      saveBtn.textContent = 'Đang lưu...';
    }

    const { error } = await supabase
      .from('exams')
      .update({
        exam_name: examName,
        exam_date: examDate,
        exam_time: rawTime || null
      })
      .eq('id', examId);

    if (saveBtn) {
      saveBtn.disabled = false;
      saveBtn.textContent = 'Lưu thay đổi';
    }

    if (error) {
      alert('Lỗi cập nhật kỳ thi: ' + error.message);
      return;
    }

    closeEditExamModal();
    await loadExams();
    await selectExam(examId);
  });

  // Xóa kỳ thi (chỉ Admin)
  document.getElementById('deleteExamBtn')?.addEventListener('click', async () => {
    if (isViceCoachAddOnly || !selectedExamId) return;
    const exam = examsList.find(item => item.id === selectedExamId);
    if (!confirm(`Bạn có chắc chắn muốn xóa kỳ thi "${exam?.exam_name || ''}" cùng toàn bộ danh sách thí sinh không?`)) {
      return;
    }

    await supabase.from('exam_results').delete().eq('exam_id', selectedExamId);
    const { error } = await supabase.from('exams').delete().eq('id', selectedExamId);
    if (error) {
      alert('Lỗi xóa kỳ thi: ' + error.message);
      return;
    }

    selectedExamId = null;
    await loadExams();
  });

  // Modal Thêm thí sinh
  const addCandidateModal = document.getElementById('addCandidateModal');
  const candidateDropdownToggle = document.getElementById('candidateDropdownToggle');
  const candidateDropdownMenu = document.getElementById('candidateDropdownMenu');
  const candidateSearchInput = document.getElementById('candidateSearchInput');

  document.getElementById('openAddCandidateBtn')?.addEventListener('click', () => {
    if (!selectedExamId) return;
    selectedCandidateIds.clear();
    if (candidateSearchInput) candidateSearchInput.value = '';
    candidateDropdownMenu?.classList.remove('hidden');
    renderCandidateChecklist();
    addCandidateModal?.classList.remove('hidden');
  });

  const closeCandidateModal = () => addCandidateModal?.classList.add('hidden');
  document.getElementById('closeCandidateModalBtn')?.addEventListener('click', closeCandidateModal);
  document.getElementById('cancelCandidateBtn')?.addEventListener('click', closeCandidateModal);

  candidateDropdownToggle?.addEventListener('click', () => {
    candidateDropdownMenu?.classList.toggle('hidden');
  });

  candidateSearchInput?.addEventListener('input', renderCandidateChecklist);

  document.getElementById('selectAllCandidatesBtn')?.addEventListener('click', () => {
    const eligible = getFilteredEligibleStudents();
    eligible.forEach(s => selectedCandidateIds.add(s.id));
    renderCandidateChecklist();
  });

  document.getElementById('clearAllCandidatesBtn')?.addEventListener('click', () => {
    selectedCandidateIds.clear();
    renderCandidateChecklist();
  });

  document.getElementById('addCandidateForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!selectedExamId || selectedCandidateIds.size === 0) {
      alert('Vui lòng chọn ít nhất một võ sinh dự thi.');
      return;
    }

    const submitBtn = document.getElementById('submitAddCandidatesBtn');
    if (submitBtn) {
      submitBtn.disabled = true;
      submitBtn.textContent = 'Đang thêm...';
    }

    const payload = Array.from(selectedCandidateIds).map(studentId => {
      const st = allStudents.find(item => item.id === studentId);
      return {
        exam_id: selectedExamId,
        student_id: studentId,
        target_belt: getNextBeltLevel(st?.current_belt),
        result: 'Chờ kết quả'
      };
    });

    const { error } = await supabase.from('exam_results').insert(payload);

    if (submitBtn) {
      submitBtn.disabled = false;
      submitBtn.textContent = 'Thêm thí sinh';
    }

    if (error) {
      alert('Lỗi thêm thí sinh: ' + error.message);
      return;
    }

    closeCandidateModal();
    await loadExamCandidates(selectedExamId);
  });
}

function getFilteredEligibleStudents() {
  const existingIds = new Set(currentCandidates.map(c => c.student_id));
  const keyword = (document.getElementById('candidateSearchInput')?.value || '').toLowerCase().trim();

  return sortByBeltLevel(
    allStudents.filter(s => s.status === 'Đang tập' && !existingIds.has(s.id)),
    s => s.current_belt
  ).filter(s =>
    !keyword ||
    (s.full_name || '').toLowerCase().includes(keyword) ||
    (s.student_code || '').toLowerCase().includes(keyword) ||
    (s.current_belt || '').toLowerCase().includes(keyword)
  );
}

function renderCandidateChecklist() {
  const container = document.getElementById('candidateChecklistContainer');
  const summaryEl = document.getElementById('candidateSelectedSummary');
  if (!container) return;

  if (summaryEl) {
    summaryEl.textContent = selectedCandidateIds.size > 0
      ? `Đã chọn ${selectedCandidateIds.size} võ sinh`
      : 'Bấm để chọn võ sinh đang tập...';
  }

  const eligible = getFilteredEligibleStudents();
  if (eligible.length === 0) {
    container.innerHTML = '<div class="p-3 text-xs text-slate-400 text-center">Không có võ sinh phù hợp hoặc tất cả đã có trong danh sách thi.</div>';
    return;
  }

  container.innerHTML = eligible.map(s => {
    const checked = selectedCandidateIds.has(s.id) ? 'checked' : '';
    return `
      <label class="flex items-center gap-2.5 px-2.5 py-2 hover:bg-slate-50 rounded-lg cursor-pointer text-xs">
        <input
          type="checkbox"
          ${checked}
          onchange="window.toggleCandidateCheckbox('${s.id}', this.checked)"
          class="w-4 h-4 accent-blue-700 rounded"
        >
        <div class="flex-grow">
          <div class="font-semibold text-slate-900">${s.student_code ? `[${s.student_code}] ` : ''}${s.full_name}</div>
          <div class="text-slate-500">${s.current_belt || '-'} → Dự thi: <strong class="text-blue-800">${getNextBeltLevel(s.current_belt)}</strong></div>
        </div>
      </label>
    `;
  }).join('');
}

window.toggleCandidateCheckbox = (studentId, isChecked) => {
  if (isChecked) selectedCandidateIds.add(studentId);
  else selectedCandidateIds.delete(studentId);
  const summaryEl = document.getElementById('candidateSelectedSummary');
  if (summaryEl) {
    summaryEl.textContent = selectedCandidateIds.size > 0
      ? `Đã chọn ${selectedCandidateIds.size} võ sinh`
      : 'Bấm để chọn võ sinh đang tập...';
  }
};

async function loadExams() {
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

  if (examsList.length === 0) {
    selectedExamId = null;
    document.getElementById('noExamSelected')?.classList.remove('hidden');
    document.getElementById('examDetailContainer')?.classList.add('hidden');
    return;
  }

  if (!selectedExamId || !examsList.some(e => e.id === selectedExamId)) {
    await selectExam(examsList[0].id);
  }
}

function renderExamsList() {
  const container = document.getElementById('examsListContainer');
  if (!container) return;

  if (examsList.length === 0) {
    container.innerHTML = '<p class="text-sm text-slate-400 text-center py-4">Chưa có kỳ thi nào.</p>';
    return;
  }

  container.innerHTML = examsList.map(ex => {
    const isActive = ex.id === selectedExamId;
    const cardClass = isActive
      ? 'bg-blue-900 text-white border-blue-900 shadow-sm'
      : 'bg-slate-50 hover:bg-blue-50/70 text-slate-800 border-slate-200';
    const subClass = isActive ? 'text-blue-200' : 'text-slate-500';

    return `
      <button
        type="button"
        onclick="window.selectExamItem('${ex.id}')"
        class="w-full text-left p-3 rounded-xl border transition ${cardClass}"
      >
        <div class="font-bold text-sm">${ex.exam_name}</div>
        <div class="text-xs mt-0.5 ${subClass}">Ngày thi: ${formatExamScheduleText(ex)}</div>
      </button>
    `;
  }).join('');
}

window.selectExamItem = async (examId) => {
  await selectExam(examId);
};

async function selectExam(examId) {
  selectedExamId = examId;
  renderExamsList();

  const exam = examsList.find(e => e.id === examId);
  if (!exam) return;

  document.getElementById('noExamSelected')?.classList.add('hidden');
  document.getElementById('examDetailContainer')?.classList.remove('hidden');
  document.getElementById('selectedExamTitle').textContent = exam.exam_name;
  document.getElementById('selectedExamDate').textContent = `Ngày thi: ${formatExamScheduleText(exam)}`;

  applyViceCoachRestrictions();
  await loadExamCandidates(examId);
}

async function loadExamCandidates(examId) {
  const { data, error } = await supabase
    .from('exam_results')
    .select('*')
    .eq('exam_id', examId);

  if (error) {
    alert('Lỗi tải danh sách thí sinh: ' + error.message);
    return;
  }

  currentCandidates = data || [];
  renderExamCandidatesTable();
}

function renderExamCandidatesTable() {
  const tbody = document.getElementById('examCandidatesBody');
  const countEl = document.getElementById('examCandidatesCount');
  if (countEl) countEl.textContent = currentCandidates.length;
  if (!tbody) return;

  if (currentCandidates.length === 0) {
    tbody.innerHTML = '<tr><td colspan="5" class="py-6 text-center text-slate-400">Chưa có thí sinh nào trong kỳ thi này.</td></tr>';
    return;
  }

  const studentMap = new Map(allStudents.map(s => [s.id, s]));
  const sorted = sortByBeltLevel(currentCandidates, c => studentMap.get(c.student_id)?.current_belt || '');

  tbody.innerHTML = sorted.map(row => {
    const st = studentMap.get(row.student_id);
    const codeText = st?.student_code || '-';
    const nameText = st?.full_name || 'Võ sinh';
    const currentBeltText = st?.current_belt || '-';

    const beltOptions = BELT_LEVELS.map(b =>
      `<option value="${b}" ${row.target_belt === b ? 'selected' : ''}>${b}</option>`
    ).join('');

    const resultOptions = ['Chờ kết quả', 'Đạt', 'Không đạt'].map(res =>
      `<option value="${res}" ${(row.result || 'Chờ kết quả') === res ? 'selected' : ''}>${res}</option>`
    ).join('');

    return `
      <tr class="hover:bg-slate-50">
        <td class="py-2.5 px-3 whitespace-nowrap">
          <div class="font-mono text-xs font-semibold text-blue-800">${codeText}</div>
          <div class="font-semibold text-slate-900">${nameText}</div>
        </td>
        <td class="py-2.5 px-3 text-slate-600 whitespace-nowrap">${currentBeltText}</td>
        <td class="py-2.5 px-3 whitespace-nowrap">
          <select
            ${isViceCoachAddOnly ? 'disabled' : ''}
            onchange="window.updateCandidateTargetBelt('${row.id}', this.value)"
            class="px-2.5 py-1.5 border border-slate-300 rounded-lg text-xs bg-white font-medium text-blue-900"
          >${beltOptions}</select>
        </td>
        <td class="py-2.5 px-3 whitespace-nowrap">
          <select
            ${isViceCoachAddOnly ? 'disabled' : ''}
            onchange="window.updateCandidateResult('${row.id}', '${row.student_id}', '${row.target_belt}', this.value)"
            class="px-2.5 py-1.5 border border-slate-300 rounded-lg text-xs bg-white font-semibold"
          >${resultOptions}</select>
        </td>
        <td class="py-2.5 px-3 text-right whitespace-nowrap">
          ${isViceCoachAddOnly ? '' : `<button type="button" onclick="window.removeCandidate('${row.id}')" class="text-red-600 hover:underline text-xs font-medium">Xóa</button>`}
        </td>
      </tr>
    `;
  }).join('');
}

window.updateCandidateTargetBelt = async (resultId, newTargetBelt) => {
  if (isViceCoachAddOnly) return;
  const { error } = await supabase
    .from('exam_results')
    .update({ target_belt: newTargetBelt })
    .eq('id', resultId);

  if (error) {
    alert('Lỗi cập nhật cấp đai dự thi: ' + error.message);
    return;
  }
  await loadExamCandidates(selectedExamId);
};

window.updateCandidateResult = async (resultId, studentId, targetBelt, newResult) => {
  if (isViceCoachAddOnly) return;
  const { error } = await supabase
    .from('exam_results')
    .update({ result: newResult })
    .eq('id', resultId);

  if (error) {
    alert('Lỗi cập nhật kết quả thi: ' + error.message);
    return;
  }

  if (newResult === 'Đạt' && studentId && targetBelt) {
    await supabase
      .from('students')
      .update({ current_belt: targetBelt })
      .eq('id', studentId);

    if (typeof onBeltPromotedCallback === 'function') {
      await onBeltPromotedCallback();
    }
  }

  await loadExamCandidates(selectedExamId);
};

window.removeCandidate = async (resultId) => {
  if (isViceCoachAddOnly) return;
  const { error } = await supabase
    .from('exam_results')
    .delete()
    .eq('id', resultId);

  if (error) {
    alert('Lỗi xóa thí sinh khỏi kỳ thi: ' + error.message);
    return;
  }
  await loadExamCandidates(selectedExamId);
};