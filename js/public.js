// js/public.js
import { supabase, formatDateVN, getBeltAndDanInfo } from './config.js';
import { renderAttendanceByMonthHTML } from './attendance_view.js';

const searchForm = document.getElementById('searchForm');
const searchInput = document.getElementById('searchInput');
const statusMessage = document.getElementById('statusMessage');
const resultsContainer = document.getElementById('resultsContainer');

searchForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  const keyword = searchInput.value.trim();
  if (!keyword) return;

  resultsContainer.innerHTML = '';
  statusMessage.classList.remove('hidden');
  statusMessage.innerHTML = '<span class="text-blue-700 font-medium">Đang tìm kiếm dữ liệu võ sinh...</span>';

  try {
    const { data: students, error } = await supabase
      .from('students')
      .select('*')
      .or(`student_code.ilike.%${keyword}%,full_name.ilike.%${keyword}%,student_phone.ilike.%${keyword}%,parent_phone.ilike.%${keyword}%`)
      .order('full_name', { ascending: true });

    if (error) throw error;

    if (!students || students.length === 0) {
      statusMessage.innerHTML = `
        <div class="bg-amber-50 text-amber-800 p-4 rounded-xl border border-amber-200 inline-block">
          Không tìm thấy võ sinh nào khớp với từ khóa "<strong>${keyword}</strong>". Vui lòng kiểm tra lại Mã HV, họ tên hoặc số điện thoại.
        </div>`;
      return;
    }

    const studentIds = students.map(s => s.id);

    const [attRes, tuiRes, examRes] = await Promise.all([
      supabase.from('attendance').select('student_id, session_date, is_present, status').in('student_id', studentIds),
      supabase.from('tuition').select('student_id, month_year, is_paid').in('student_id', studentIds),
      supabase.from('exam_results').select('student_id, score, result, target_belt, belt_exams ( exam_name, exam_date )').in('student_id', studentIds)
    ]);

    const enrichedStudents = students.map(stu => ({
      ...stu,
      attendance: (attRes.data || []).filter(a => a.student_id === stu.id),
      tuition: (tuiRes.data || []).filter(t => t.student_id === stu.id),
      exam_results: (examRes.data || []).filter(ex => ex.student_id === stu.id)
    }));

    statusMessage.classList.add('hidden');
    renderResults(enrichedStudents);

  } catch (err) {
    console.error('Lỗi tra cứu:', err);
    statusMessage.innerHTML = `<span class="text-red-600">Đã xảy ra lỗi tra cứu: ${err.message || 'Vui lòng thử lại sau.'}</span>`;
  }
});

window.toggleStudentDetail = (cardId) => {
  const detailEl = document.getElementById(`detail-${cardId}`);
  const arrowEl = document.getElementById(`arrow-${cardId}`);
  if (!detailEl) return;

  const isHidden = detailEl.classList.contains('hidden');
  if (isHidden) {
    detailEl.classList.remove('hidden');
    if (arrowEl) arrowEl.classList.add('rotate-180');
  } else {
    detailEl.classList.add('hidden');
    if (arrowEl) arrowEl.classList.remove('rotate-180');
  }
};

function renderResults(students) {
  // Nếu chỉ có 1 kết quả thì tự động mở rộng luôn, nếu từ 2 kết quả trở lên thì thu gọn như hình
  const autoExpandSingle = students.length === 1;

  resultsContainer.innerHTML = students.map((student, index) => {
    const cardId = student.id || `stu-${index}`;

    let statusBadge = '<span class="bg-emerald-100 text-emerald-800 px-3 py-1 rounded-full text-xs font-semibold">Đang tập</span>';
    if (student.status === 'Bảo lưu') {
      statusBadge = '<span class="bg-amber-100 text-amber-800 px-3 py-1 rounded-full text-xs font-semibold">Bảo lưu</span>';
    } else if (student.status === 'Nghỉ') {
      statusBadge = '<span class="bg-slate-200 text-slate-700 px-3 py-1 rounded-full text-xs font-semibold">Đã nghỉ</span>';
    }

    const beltInfo = getBeltAndDanInfo(student.current_belt);
    const beltBoxClass = beltInfo.isDan
      ? 'bg-slate-900 text-amber-300 border border-amber-400/50'
      : 'bg-blue-900 text-white';
    const beltLabelClass = beltInfo.isDan ? 'text-slate-300' : 'text-blue-200';

    const examsHTML = (student.exam_results && student.exam_results.length > 0)
      ? student.exam_results.map(ex => `
          <tr class="border-b border-slate-100">
            <td class="py-2.5 text-sm">${ex.belt_exams?.exam_name || 'Kỳ thi'}</td>
            <td class="py-2.5 text-sm text-slate-500">${formatDateVN(ex.belt_exams?.exam_date)}</td>
            <td class="py-2.5 text-sm font-medium">${ex.target_belt}</td>
            <td class="py-2.5 text-sm">
              ${ex.result === 'Đạt'
                ? '<span class="text-emerald-600 font-bold">Đạt</span>'
                : '<span class="text-red-600 font-semibold">Không đạt</span>'}
            </td>
          </tr>
        `).join('')
      : '<tr><td colspan="4" class="py-3 text-sm text-slate-400 text-center">Chưa có dữ liệu thi thăng cấp đai</td></tr>';

    const tuitionHTML = (student.tuition && student.tuition.length > 0)
      ? student.tuition.slice(0, 6).map(t => `
          <span class="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium border ${
            t.is_paid
              ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
              : 'bg-red-50 text-red-700 border-red-200'
          }">
            Tháng ${t.month_year}: ${t.is_paid ? 'Đã đóng' : 'Chưa đóng'}
          </span>
        `).join('')
      : '<span class="text-sm text-slate-400">Chưa có dữ liệu học phí</span>';

    const attendanceByMonthHTML = renderAttendanceByMonthHTML(student.attendance || []);

    return `
      <div class="bg-white rounded-2xl shadow-sm border border-slate-200 overflow-hidden transition">
        <!-- Phần tóm tắt gọn gàng (bấm vào để mở/thu gọn toàn bộ thông tin còn lại) -->
        <div 
          onclick="window.toggleStudentDetail('${cardId}')" 
          role="button"
          tabindex="0"
          onkeydown="if(event.key==='Enter'||event.key===' '){event.preventDefault();window.toggleStudentDetail('${cardId}');}"
          class="p-6 flex flex-col sm:flex-row sm:justify-between sm:items-center gap-4 bg-white hover:bg-slate-50/80 cursor-pointer select-none transition"
        >
          <div>
            <div class="flex flex-wrap items-center gap-2.5 mb-1">
              <span class="font-mono text-xs font-bold bg-blue-100 text-blue-900 px-2.5 py-1 rounded-md">
                Mã HV: ${student.student_code || '-'}
              </span>
              <h3 class="text-xl font-bold text-slate-900">${student.full_name}</h3>
              ${statusBadge}
            </div>
            <p class="text-sm text-slate-500">
              Ngày sinh: <strong class="text-slate-700">${formatDateVN(student.dob)}</strong> •
              Giới tính: <strong class="text-slate-700">${student.gender}</strong>
            </p>
          </div>

          <div class="flex items-center gap-3 self-end sm:self-center">
            <div class="${beltBoxClass} px-4 py-2.5 rounded-xl text-center sm:text-right shrink-0">
              <div class="text-[11px] ${beltLabelClass} uppercase">Cấp Đai/Đẳng hiện tại</div>
              <div class="font-bold text-sm sm:text-base">${beltInfo.beltLabel}</div>
            </div>
            <span 
              id="arrow-${cardId}" 
              class="text-slate-400 text-sm transition-transform duration-200 ${autoExpandSingle ? 'rotate-180' : ''}"
              aria-hidden="true"
            >▼</span>
          </div>
        </div>

        <!-- Phần chi tiết ẩn mặc định (xổ ra khi bấm vào thẻ) -->
        <div id="detail-${cardId}" class="${autoExpandSingle ? '' : 'hidden'} border-t border-slate-100 bg-slate-50/30">
          <!-- Tình trạng học phí -->
          <div class="p-6 border-b border-slate-100 bg-white">
            <h4 class="text-xs font-bold uppercase text-slate-400 tracking-wider mb-2">Tình trạng học phí</h4>
            <div class="flex flex-wrap gap-2">
              ${tuitionHTML}
            </div>
          </div>

          <!-- Điểm danh theo từng tháng & từng ngày -->
          <div class="p-6 border-b border-slate-100 bg-white">
            <div class="flex flex-wrap items-center justify-between gap-2 mb-3">
              <h4 class="text-xs font-bold uppercase text-slate-400 tracking-wider">Chi tiết điểm danh theo tháng & ngày</h4>
              <div class="flex flex-wrap items-center gap-3 text-xs">
                <span><strong class="text-emerald-600">✓</strong> Có mặt</span>
                <span><strong class="text-red-600">✕</strong> Vắng</span>
                <span class="text-amber-600 font-semibold">Mưa; Lễ; CLB nghỉ</span>
              </div>
            </div>
            ${attendanceByMonthHTML}
          </div>

          <!-- Lịch sử thi thăng cấp đai -->
          <div class="p-6 bg-white">
            <h4 class="text-xs font-bold uppercase text-slate-400 tracking-wider mb-3">Lịch sử thi thăng cấp đai</h4>
            <div class="overflow-x-auto">
              <table class="w-full text-left border-collapse">
                <thead>
                  <tr class="border-b border-slate-200 text-xs text-slate-500 uppercase">
                    <th class="py-2">Kỳ thi</th>
                    <th class="py-2">Ngày thi</th>
                    <th class="py-2">Cấp đai dự thi</th>
                    <th class="py-2">Kết quả</th>
                  </tr>
                </thead>
                <tbody>
                  ${examsHTML}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      </div>
    `;
  }).join('');
}