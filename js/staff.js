// js/staff.js
import { supabase } from './config.js';
import { logoutUser } from './auth.js';

const DEFAULT_STAFF_PASSWORD = 'PhuDuc@123';
const INTERNAL_EMAIL_DOMAIN = 'phuduc.local';

let staffAccounts = [];
let activeStaffProfile = null;
let currentAuthUser = null;
let currentAuthRole = null;

function formatPersonName(rawName) {
  if (!rawName) return '';
  const cleaned = String(rawName).trim().replace(/\s+/g, ' ').toLowerCase();
  if (!cleaned) return '';
  return cleaned
    .split(' ')
    .map(word => word.charAt(0).toLocaleUpperCase('vi-VN') + word.slice(1))
    .join(' ');
}

function normalizeUsername(rawUsername) {
  return String(rawUsername || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._-]/g, '');
}

function usernameToInternalEmail(username) {
  const clean = normalizeUsername(username);
  return `${clean}@${INTERNAL_EMAIL_DOMAIN}`;
}

export function toInternalAuthEmail(username) {
  return usernameToInternalEmail(username);
}

export async function resolveCurrentUserPosition(user, role) {
  currentAuthUser = user || null;
  currentAuthRole = role || null;

  if (!user) {
    return role === 'admin' ? 'HLV Trưởng' : 'HLV Phó';
  }

  const { data: byAuthId } = await supabase
    .from('staff')
    .select('*')
    .eq('auth_user_id', user.id)
    .maybeSingle();

  if (byAuthId) {
    activeStaffProfile = byAuthId;
    return byAuthId.position || 'HLV Phó';
  }

  if (user.email) {
    const { data: byEmail } = await supabase
      .from('staff')
      .select('*')
      .eq('login_email', user.email.toLowerCase())
      .maybeSingle();

    if (byEmail) {
      activeStaffProfile = byEmail;
      return byEmail.position || 'HLV Phó';
    }
  }

  const rawStaffSession = sessionStorage.getItem('phuduc_staff_session');
  if (rawStaffSession) {
    try {
      const st = JSON.parse(rawStaffSession);
      if (st?.position) return st.position;
    } catch (_) {}
  }

  return role === 'admin' ? 'HLV Trưởng' : 'HLV Phó';
}

export async function checkAndEnforcePasswordChange(user, role) {
  currentAuthUser = user || null;
  currentAuthRole = role || null;

  if (!user) return false;

  let profile = null;
  const { data: byAuthId } = await supabase
    .from('staff')
    .select('*')
    .eq('auth_user_id', user.id)
    .maybeSingle();

  if (byAuthId) {
    profile = byAuthId;
  } else if (user.email) {
    const { data: byEmail } = await supabase
      .from('staff')
      .select('*')
      .eq('login_email', user.email.toLowerCase())
      .maybeSingle();
    profile = byEmail || null;
  }

  if (!profile && user.id) {
    const { data: byId } = await supabase
      .from('staff')
      .select('*')
      .eq('id', user.id)
      .maybeSingle();
    profile = byId || null;
  }

  activeStaffProfile = profile;

  const mustChange = Boolean(
    profile?.must_change_password ||
    user.user_metadata?.must_change_password
  );

  if (!mustChange) {
    return false;
  }

  openForceChangePasswordModal(profile);
  return true;
}

function openForceChangePasswordModal(profile) {
  const modal = document.getElementById('forceChangePasswordModal');
  const form = document.getElementById('forceChangePasswordForm');
  const errorEl = document.getElementById('changePassError');
  const logoutBtn = document.getElementById('forceLogoutBtn');

  if (!modal || !form) return;

  form.reset();
  if (errorEl) {
    errorEl.classList.add('hidden');
    errorEl.textContent = '';
  }

  modal.classList.remove('hidden');

  if (logoutBtn && !logoutBtn.dataset.bound) {
    logoutBtn.dataset.bound = 'true';
    logoutBtn.addEventListener('click', () => logoutUser());
  }

  if (!form.dataset.bound) {
    form.dataset.bound = 'true';
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const newPass = document.getElementById('newPasswordInput')?.value || '';
      const confirmPass = document.getElementById('confirmPasswordInput')?.value || '';
      const submitBtn = document.getElementById('submitNewPasswordBtn');

      if (newPass.length < 6) {
        if (errorEl) {
          errorEl.textContent = 'Mật khẩu mới phải có ít nhất 6 ký tự.';
          errorEl.classList.remove('hidden');
        }
        return;
      }

      if (newPass !== confirmPass) {
        if (errorEl) {
          errorEl.textContent = 'Mật khẩu nhập lại không khớp.';
          errorEl.classList.remove('hidden');
        }
        return;
      }

      if (submitBtn) {
        submitBtn.disabled = true;
        submitBtn.textContent = 'Đang lưu...';
      }

      try {
        const { data: { session } } = await supabase.auth.getSession();
        if (session?.user) {
          const { error: authErr } = await supabase.auth.updateUser({
            password: newPass,
            data: { must_change_password: false }
          });
          if (authErr) {
            throw new Error(authErr.message);
          }
        }

        const targetId = activeStaffProfile?.id || profile?.id || currentAuthUser?.id;
        if (targetId) {
          const { error: dbErr } = await supabase
            .from('staff')
            .update({
              current_password: newPass,
              password: newPass,
              must_change_password: false,
              updated_at: new Date().toISOString()
            })
            .eq('id', targetId);

          if (dbErr) {
            throw new Error(dbErr.message);
          }
        }

        const rawStaffSession = sessionStorage.getItem('phuduc_staff_session');
        if (rawStaffSession) {
          try {
            const st = JSON.parse(rawStaffSession);
            st.must_change_password = false;
            sessionStorage.setItem('phuduc_staff_session', JSON.stringify(st));
          } catch (_) {}
        }

        modal.classList.add('hidden');
        window.location.reload();
      } catch (err) {
        if (errorEl) {
          errorEl.textContent = 'Lỗi đổi mật khẩu: ' + (err.message || err);
          errorEl.classList.remove('hidden');
        }
      } finally {
        if (submitBtn) {
          submitBtn.disabled = false;
          submitBtn.textContent = 'Lưu mật khẩu mới';
        }
      }
    });
  }
}

export async function initStaffManagementModule() {
  setupCreateStaffModal();
  setupEditStaffModal();
  await loadStaffAccounts();
}

async function loadStaffAccounts() {
  const { data, error } = await supabase
    .from('staff')
    .select('*')
    .order('created_at', { ascending: false });

  if (error) {
    alert('Lỗi tải danh sách tài khoản: ' + error.message);
    return;
  }

  staffAccounts = data || [];
  renderStaffAccountsTable();
}

function getDisplayedPassword(acc) {
  return acc.current_password || acc.password || DEFAULT_STAFF_PASSWORD;
}

function renderStaffAccountsTable() {
  const tbody = document.getElementById('staffAccountsTableBody');
  if (!tbody) return;

  if (staffAccounts.length === 0) {
    tbody.innerHTML = '<tr><td colspan="6" class="py-6 text-center text-slate-400">Chưa có tài khoản cấp dưới nào.</td></tr>';
    return;
  }

  tbody.innerHTML = staffAccounts.map(acc => {
    const username = acc.username || (acc.login_email ? acc.login_email.split('@')[0] : '-');
    const displayPass = getDisplayedPassword(acc);
    const mustChange = Boolean(acc.must_change_password);

    const statusBadge = mustChange
      ? '<span class="px-2.5 py-1 rounded-full text-xs font-semibold bg-amber-100 text-amber-800">Mật khẩu mặc định</span>'
      : '<span class="px-2.5 py-1 rounded-full text-xs font-semibold bg-emerald-100 text-emerald-800">Đã đổi mật khẩu riêng</span>';

    return `
      <tr class="hover:bg-slate-50">
        <td class="py-3 px-4 font-semibold text-slate-900">${acc.full_name || '-'}</td>
        <td class="py-3 px-4">
          <span class="px-2.5 py-1 rounded-full text-xs font-semibold bg-blue-100 text-blue-800">${acc.position || 'HLV Phó'}</span>
        </td>
        <td class="py-3 px-4 font-mono text-blue-900 font-medium">${username}</td>
        <td class="py-3 px-4 font-mono text-slate-800 font-semibold">${displayPass}</td>
        <td class="py-3 px-4">${statusBadge}</td>
        <td class="py-3 px-4 text-right whitespace-nowrap space-x-2">
          <button
            type="button"
            onclick="window.openEditStaffModal('${acc.id}')"
            class="px-3 py-1 rounded-lg text-xs font-semibold border border-blue-200 bg-blue-50 text-blue-700 hover:bg-blue-100 transition"
          >
            Sửa
          </button>
          <button
            type="button"
            onclick="window.resetStaffPasswordDefault('${acc.id}', '${(acc.full_name || '').replace(/'/g, "\\'")}')"
            class="px-3 py-1 rounded-lg text-xs font-semibold border border-amber-300 bg-amber-50 text-amber-800 hover:bg-amber-100 transition"
          >
            Reset mật khẩu mặc định
          </button>
          <button
            type="button"
            onclick="window.deleteStaffAccount('${acc.id}', '${(acc.full_name || '').replace(/'/g, "\\'")}')"
            class="px-2 py-1 rounded-lg text-xs font-semibold text-red-600 hover:underline"
          >
            Xóa
          </button>
        </td>
      </tr>
    `;
  }).join('');
}

function setupCreateStaffModal() {
  const modal = document.getElementById('createStaffModal');
  const form = document.getElementById('createStaffForm');

  document.getElementById('openCreateStaffModalBtn')?.addEventListener('click', () => {
    form?.reset();
    const passInput = document.getElementById('staffDefaultPassword');
    if (passInput) passInput.value = DEFAULT_STAFF_PASSWORD;
    modal?.classList.remove('hidden');
  });

  const closeModal = () => modal?.classList.add('hidden');
  document.getElementById('closeCreateStaffModalBtn')?.addEventListener('click', closeModal);
  document.getElementById('cancelCreateStaffBtn')?.addEventListener('click', closeModal);

  form?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const fullName = formatPersonName(document.getElementById('staffFullName')?.value);
    const position = document.getElementById('staffPosition')?.value || 'HLV Phó';
    const rawUsername = normalizeUsername(document.getElementById('staffUsername')?.value);
    const defaultPass = (document.getElementById('staffDefaultPassword')?.value || DEFAULT_STAFF_PASSWORD).trim();

    if (!fullName || !rawUsername) {
      alert('Vui lòng nhập đầy đủ Họ và tên và Tên tài khoản riêng.');
      return;
    }

    if (defaultPass.length < 6) {
      alert('Mật khẩu mặc định phải có ít nhất 6 ký tự.');
      return;
    }

    const saveBtn = document.getElementById('saveStaffBtn');
    if (saveBtn) {
      saveBtn.disabled = true;
      saveBtn.textContent = 'Đang tạo...';
    }

    const loginEmail = usernameToInternalEmail(rawUsername);
    const payload = {
      full_name: fullName,
      position,
      username: rawUsername,
      login_email: loginEmail,
      current_password: defaultPass,
      password: defaultPass,
      must_change_password: true,
      role: position === 'HLV Trưởng' ? 'admin' : 'staff'
    };

    const { error } = await supabase.from('staff').insert([payload]);

    if (saveBtn) {
      saveBtn.disabled = false;
      saveBtn.textContent = 'Tạo tài khoản';
    }

    if (error) {
      alert('Lỗi tạo tài khoản: ' + error.message);
      return;
    }

    closeModal();
    await loadStaffAccounts();
    alert(`Đã tạo tài khoản "${rawUsername}" với mật khẩu mặc định "${defaultPass}".`);
  });
}

function setupEditStaffModal() {
  const modal = document.getElementById('editStaffModal');
  const form = document.getElementById('editStaffForm');

  const closeModal = () => modal?.classList.add('hidden');
  document.getElementById('closeEditStaffModalBtn')?.addEventListener('click', closeModal);
  document.getElementById('cancelEditStaffBtn')?.addEventListener('click', closeModal);

  form?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const id = document.getElementById('editStaffId')?.value;
    const fullName = formatPersonName(document.getElementById('editStaffFullName')?.value);
    const position = document.getElementById('editStaffPosition')?.value || 'HLV Phó';
    const rawUsername = normalizeUsername(document.getElementById('editStaffUsername')?.value);
    const newPass = (document.getElementById('editStaffPassword')?.value || '').trim();
    const mustChange = Boolean(document.getElementById('editStaffMustChange')?.checked);

    if (!id || !fullName || !rawUsername) return;
    if (newPass.length < 6) {
      alert('Mật khẩu phải có ít nhất 6 ký tự.');
      return;
    }

    const updateBtn = document.getElementById('updateStaffBtn');
    if (updateBtn) {
      updateBtn.disabled = true;
      updateBtn.textContent = 'Đang lưu...';
    }

    const { error } = await supabase
      .from('staff')
      .update({
        full_name: fullName,
        position,
        username: rawUsername,
        login_email: usernameToInternalEmail(rawUsername),
        current_password: newPass,
        password: newPass,
        must_change_password: mustChange,
        role: position === 'HLV Trưởng' ? 'admin' : 'staff',
        updated_at: new Date().toISOString()
      })
      .eq('id', id);

    if (updateBtn) {
      updateBtn.disabled = false;
      updateBtn.textContent = 'Lưu thay đổi';
    }

    if (error) {
      alert('Lỗi cập nhật tài khoản: ' + error.message);
      return;
    }

    closeModal();
    await loadStaffAccounts();
  });
}

window.openEditStaffModal = (id) => {
  const acc = staffAccounts.find(item => item.id === id);
  if (!acc) return;

  const username = acc.username || (acc.login_email ? acc.login_email.split('@')[0] : '');
  document.getElementById('editStaffId').value = acc.id;
  document.getElementById('editStaffFullName').value = acc.full_name || '';
  document.getElementById('editStaffPosition').value = acc.position || 'HLV Phó';
  document.getElementById('editStaffUsername').value = username;
  document.getElementById('editStaffPassword').value = getDisplayedPassword(acc);
  document.getElementById('editStaffMustChange').checked = Boolean(acc.must_change_password);

  document.getElementById('editStaffModal')?.classList.remove('hidden');
};

window.resetStaffPasswordDefault = async (id, fullName) => {
  const acc = staffAccounts.find(item => item.id === id);
  if (!acc) return;

  if (!confirm(`Reset mật khẩu của "${fullName || acc.username}" về mật khẩu mặc định "${DEFAULT_STAFF_PASSWORD}"?`)) {
    return;
  }

  const { error } = await supabase
    .from('staff')
    .update({
      current_password: DEFAULT_STAFF_PASSWORD,
      password: DEFAULT_STAFF_PASSWORD,
      must_change_password: true,
      updated_at: new Date().toISOString()
    })
    .eq('id', id);

  if (error) {
    alert('Lỗi reset mật khẩu: ' + error.message);
    return;
  }

  await loadStaffAccounts();
  alert(`Đã reset mật khẩu của "${fullName || acc.username}" về "${DEFAULT_STAFF_PASSWORD}".`);
};

window.deleteStaffAccount = async (id, fullName) => {
  if (!confirm(`Bạn có chắc chắn muốn xóa tài khoản "${fullName}" không?`)) {
    return;
  }

  const { error } = await supabase.from('staff').delete().eq('id', id);
  if (error) {
    alert('Lỗi xóa tài khoản: ' + error.message);
    return;
  }

  await loadStaffAccounts();
};