// js/staff.js
import { supabase } from './config.js';

let staffAccountsCache = [];

export async function resolveCurrentUserIdentity(user, role) {
  const defaultPosition = role === 'admin' ? 'HLV Trưởng' : 'HLV Phó';
  const fallbackName =
    user?.user_metadata?.full_name ||
    user?.user_metadata?.name ||
    user?.email?.split('@')[0] ||
    'Tài khoản';

  if (!user?.id) {
    return { position: defaultPosition, fullName: fallbackName };
  }

  try {
    const { data, error } = await supabase
      .from('staff_accounts')
      .select('full_name, position, role')
      .eq('user_id', user.id)
      .maybeSingle();

    if (!error && data) {
      const resolvedPosition =
        data.position ||
        ((data.role || role) === 'admin' ? 'HLV Trưởng' : 'HLV Phó');
      const resolvedName = (data.full_name || '').trim() || fallbackName;
      return {
        position: resolvedPosition,
        fullName: resolvedName
      };
    }
  } catch (_) {
    // Dùng thông tin dự phòng nếu bảng chưa có hoặc không truy vấn được
  }

  return {
    position: defaultPosition,
    fullName: fallbackName
  };
}

export async function checkAndEnforcePasswordChange(user) {
  if (!user?.id) return false;

  try {
    const { data, error } = await supabase
      .from('staff_accounts')
      .select('must_change_password')
      .eq('user_id', user.id)
      .maybeSingle();

    if (!error && data?.must_change_password) {
      const modal = document.getElementById('forceChangePasswordModal');
      if (modal) {
        modal.classList.remove('hidden');
        return true;
      }
    }
  } catch (_) {
    // Bỏ qua nếu chưa bật cờ bắt buộc đổi mật khẩu
  }

  return false;
}

export async function initStaffManagementModule() {
  const tbody = document.getElementById('staffTableBody');
  const openCreateBtn = document.getElementById('openCreateStaffModalBtn');
  const createModal = document.getElementById('createStaffModal');
  const createForm = document.getElementById('createStaffForm');
  const closeCreateBtn = document.getElementById('closeCreateStaffModalBtn');
  const cancelCreateBtn = document.getElementById('cancelCreateStaffModalBtn');

  const editModal = document.getElementById('editStaffModal');
  const editForm = document.getElementById('editStaffForm');
  const closeEditBtn = document.getElementById('closeEditStaffModalBtn');
  const cancelEditBtn = document.getElementById('cancelEditStaffModalBtn');

  const loadStaffAccounts = async () => {
    if (!tbody) return;

    const { data, error } = await supabase
      .from('staff_accounts')
      .select('*')
      .order('created_at', { ascending: false });

    if (error) {
      tbody.innerHTML = `<tr><td colspan="5" class="py-6 text-center text-red-500">Lỗi tải danh sách tài khoản: ${error.message}</td></tr>`;
      return;
    }

    staffAccountsCache = data || [];
    if (staffAccountsCache.length === 0) {
      tbody.innerHTML = '<tr><td colspan="5" class="py-6 text-center text-slate-400">Chưa có tài khoản cấp dưới nào.</td></tr>';
      return;
    }

    tbody.innerHTML = staffAccountsCache.map(acc => {
      const isActive = acc.is_active !== false;
      const statusBadge = isActive
        ? '<span class="px-2.5 py-1 rounded-full text-xs font-semibold bg-emerald-100 text-emerald-800">Hoạt động</span>'
        : '<span class="px-2.5 py-1 rounded-full text-xs font-semibold bg-slate-200 text-slate-700">Tạm khóa</span>';

      return `
        <tr class="hover:bg-slate-50">
          <td class="py-3 px-4 font-semibold text-slate-900 whitespace-nowrap">${acc.full_name || '-'}</td>
          <td class="py-3 px-4 text-slate-600 whitespace-nowrap">${acc.email || '-'}</td>
          <td class="py-3 px-4 font-medium text-blue-900 whitespace-nowrap">${acc.position || 'HLV Phó'}</td>
          <td class="py-3 px-4 whitespace-nowrap">${statusBadge}</td>
          <td class="py-3 px-4 text-right whitespace-nowrap space-x-2">
            <button type="button" onclick="window.openEditStaffModal('${acc.id}')" class="text-blue-700 hover:underline font-medium">Sửa</button>
            <button type="button" onclick="window.toggleStaffActive('${acc.id}', ${!isActive})" class="text-amber-700 hover:underline font-medium">${isActive ? 'Khóa' : 'Mở khóa'}</button>
          </td>
        </tr>
      `;
    }).join('');
  };

  window.openEditStaffModal = (id) => {
    const acc = staffAccountsCache.find(item => String(item.id) === String(id));
    if (!acc || !editModal) return;

    const idEl = document.getElementById('editStaffId');
    const nameEl = document.getElementById('editStaffName');
    const posEl = document.getElementById('editStaffPosition');
    if (idEl) idEl.value = acc.id;
    if (nameEl) nameEl.value = acc.full_name || '';
    if (posEl) posEl.value = acc.position || 'HLV Phó';

    editModal.classList.remove('hidden');
  };

  window.toggleStaffActive = async (id, nextActive) => {
    const { error } = await supabase
      .from('staff_accounts')
      .update({ is_active: nextActive })
      .eq('id', id);

    if (error) {
      alert('Lỗi cập nhật trạng thái tài khoản: ' + error.message);
      return;
    }
    await loadStaffAccounts();
  };

  openCreateBtn?.addEventListener('click', () => {
    createForm?.reset();
    createModal?.classList.remove('hidden');
  });

  closeCreateBtn?.addEventListener('click', () => createModal?.classList.add('hidden'));
  cancelCreateBtn?.addEventListener('click', () => createModal?.classList.add('hidden'));

  closeEditBtn?.addEventListener('click', () => editModal?.classList.add('hidden'));
  cancelEditBtn?.addEventListener('click', () => editModal?.classList.add('hidden'));

  createForm?.addEventListener('submit', async (e) => {
    e.preventDefault();

    const nameInput =
      document.getElementById('createStaffName') ||
      document.getElementById('staffFullName') ||
      document.getElementById('newStaffName') ||
      createForm.querySelector('input[name="full_name"], input[type="text"]');

    const emailInput =
      document.getElementById('createStaffEmail') ||
      document.getElementById('staffEmail') ||
      document.getElementById('newStaffEmail') ||
      createForm.querySelector('input[name="email"], input[type="email"]');

    const positionInput =
      document.getElementById('createStaffPosition') ||
      document.getElementById('staffPosition') ||
      createForm.querySelector('select');

    const fullName = (nameInput?.value || '').trim();
    const email = (emailInput?.value || '').trim();
    const position = (positionInput?.value || 'HLV Phó').trim();

    if (!fullName && !email) {
      alert('Vui lòng nhập họ tên và email tài khoản.');
      return;
    }
    if (!fullName) {
      alert('Vui lòng nhập họ tên tài khoản.');
      nameInput?.focus();
      return;
    }
    if (!email) {
      alert('Vui lòng nhập email tài khoản.');
      emailInput?.focus();
      return;
    }

    const { error } = await supabase
      .from('staff_accounts')
      .insert([{
        full_name: fullName,
        email,
        position,
        role: position === 'HLV Trưởng' ? 'admin' : 'staff',
        is_active: true
      }]);

    if (error) {
      alert('Lỗi tạo tài khoản cấp dưới: ' + error.message);
      return;
    }

    createModal?.classList.add('hidden');
    await loadStaffAccounts();
  });

  editForm?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const id = document.getElementById('editStaffId')?.value;
    const fullName = document.getElementById('editStaffName')?.value.trim() || '';
    const position = document.getElementById('editStaffPosition')?.value || 'HLV Phó';

    if (!id || !fullName) return;

    const { error } = await supabase
      .from('staff_accounts')
      .update({
        full_name: fullName,
        position,
        role: position === 'HLV Trưởng' ? 'admin' : 'staff'
      })
      .eq('id', id);

    if (error) {
      alert('Lỗi cập nhật tài khoản: ' + error.message);
      return;
    }

    editModal?.classList.add('hidden');
    await loadStaffAccounts();
  });

  await loadStaffAccounts();
}
