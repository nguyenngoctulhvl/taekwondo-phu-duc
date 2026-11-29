// js/auth.js
import { supabase } from './config.js';

export async function checkAuthAndRole() {
  const { data: { session } } = await supabase.auth.getSession();

  if (session?.user) {
    const role = session.user.app_metadata?.role || session.user.user_metadata?.role || 'admin';
    return { user: session.user, role };
  }

  const rawStaffSession = sessionStorage.getItem('phuduc_staff_session');
  if (rawStaffSession) {
    try {
      const st = JSON.parse(rawStaffSession);
      if (st && st.username) {
        return {
          user: {
            id: st.id,
            email: st.login_email || `${st.username}@phuduc.local`,
            user_metadata: {
              full_name: st.full_name,
              position: st.position,
              must_change_password: st.must_change_password
            }
          },
          role: st.role || 'staff'
        };
      }
    } catch (_) {
      sessionStorage.removeItem('phuduc_staff_session');
    }
  }

  window.location.href = 'login.html';
  return null;
}

export async function logoutUser() {
  sessionStorage.removeItem('phuduc_staff_session');
  await supabase.auth.signOut();
  window.location.href = 'login.html';
}