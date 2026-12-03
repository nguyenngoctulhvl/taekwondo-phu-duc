// js/config.js
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const SUPABASE_URL = 'https://icfhbxlmqghbxqfcpmhu.supabase.co';
const SUPABASE_ANON_KEY = 'sb_publishable_2mHb1zhM0QxP3JNpMjIUQA_G_j1Pqn8';

export const supabase = createClient(SUPABASE_URL, SUPABASE_ANON_KEY);

export const BELT_LEVELS = [
  'Cấp 10 - Đai Trắng',
  'Cấp 9 - Đai Trắng 1 vạch',
  'Cấp 8 - Đai Trắng 2 vạch',
  'Cấp 7 - Đai Vàng',
  'Cấp 6 - Đai Xanh lá',
  'Cấp 5 - Đai Xanh dương',
  'Cấp 4 - Đai Đỏ',
  'Cấp 3 - Đai Đỏ 1 vạch',
  'Cấp 2 - Đai Đỏ 2 vạch',
  'Cấp 1 - Đai Đỏ 3 vạch',
  '1 Đẳng',
  '2 Đẳng',
  '3 Đẳng',
  '4 Đẳng',
  '5 Đẳng',
  '6 Đẳng',
  '7 Đẳng',
  '8 Đẳng',
  '9 Đẳng'
];

export function getBeltRankIndex(beltName) {
  if (!beltName) return 999;
  const normalized = String(beltName).trim().toLowerCase();

  const exactIdx = BELT_LEVELS.findIndex(b => b.toLowerCase() === normalized);
  if (exactIdx !== -1) return exactIdx;

  const capMatch = normalized.match(/c[aấ]p\s*(\d+)/);
  if (capMatch) {
    const capNum = parseInt(capMatch[1], 10);
    if (capNum >= 1 && capNum <= 10) {
      return 10 - capNum;
    }
  }

  const dangMatch = normalized.match(/(\d+)\s*[đd][aă]ng/);
  if (dangMatch) {
    const dangNum = parseInt(dangMatch[1], 10);
    if (dangNum >= 1 && dangNum <= 9) {
      return 9 + dangNum;
    }
  }

  return 999;
}

export function getGenderRank(gender) {
  const val = String(gender || '').trim().toLowerCase();
  if (val === 'nam' || val === 'male' || val === 'm') return 0;
  if (val === 'nữ' || val === 'nu' || val === 'female' || val === 'f') return 1;
  return 2;
}

export function sortByBeltLevel(
  list,
  beltSelector = item => item.current_belt,
  nameSelector = item => item.full_name,
  genderSelector = item => item.gender
) {
  return [...(list || [])].sort((a, b) => {
    const rankA = getBeltRankIndex(beltSelector(a));
    const rankB = getBeltRankIndex(beltSelector(b));
    if (rankA !== rankB) return rankA - rankB;

    const genderA = getGenderRank(genderSelector(a));
    const genderB = getGenderRank(genderSelector(b));
    if (genderA !== genderB) return genderA - genderB;

    return String(nameSelector(a) || '').localeCompare(String(nameSelector(b) || ''), 'vi');
  });
}

export function formatTimeVN(isoStr) {
  if (!isoStr) return '';
  const dt = new Date(isoStr);
  if (Number.isNaN(dt.getTime())) return '';
  return new Intl.DateTimeFormat('vi-VN', {
    timeZone: 'Asia/Ho_Chi_Minh',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false
  }).format(dt);
}

export function formatDateVN(dateStr) {
  if (!dateStr) return '-';
  const match = String(dateStr).match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (match) {
    return `${match[3]}/${match[2]}/${match[1]}`;
  }
  const dt = new Date(dateStr);
  if (Number.isNaN(dt.getTime())) return '-';
  const d = String(dt.getDate()).padStart(2, '0');
  const m = String(dt.getMonth() + 1).padStart(2, '0');
  const y = dt.getFullYear();
  return `${d}/${m}/${y}`;
}

export function formatTimeVN(isoStr) {
  if (!isoStr) return '';
  const dt = new Date(isoStr);
  if (Number.isNaN(dt.getTime())) return '';
  return new Intl.DateTimeFormat('vi-VN', {
    timeZone: 'Asia/Ho_Chi_Minh',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false
  }).format(dt);
}