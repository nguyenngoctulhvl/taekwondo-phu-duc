// js/config.js
import { createClient } from 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js/+esm';

export const SUPABASE_URL = 'https://icfhbxlmqghbxqfcpmhu.supabase.co';
export const SUPABASE_ANON_KEY = 'sb_publishable_2mHb1zhM0QxP3JNpMjIUQA_G_j1Pqn8';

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

export function formatDateVN(dateStr) {
  if (!dateStr) return '-';
  const match = String(dateStr).match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (match) {
    return `${match[3]}/${match[2]}/${match[1]}`;
  }
  const dt = new Date(dateStr);
  if (Number.isNaN(dt.getTime())) return String(dateStr);
  return new Intl.DateTimeFormat('vi-VN', {
    timeZone: 'Asia/Ho_Chi_Minh',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric'
  }).format(dt);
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

export function getBeltRankIndex(beltStr) {
  if (!beltStr) return Number.MAX_SAFE_INTEGER;
  const idx = BELT_LEVELS.indexOf(String(beltStr).trim());
  return idx >= 0 ? idx : Number.MAX_SAFE_INTEGER - 1;
}

export function sortByBeltLevel(items, getBeltFn, getNameFn, getGenderFn) {
  const arr = Array.isArray(items) ? [...items] : [];
  return arr.sort((a, b) => {
    const beltA = getBeltFn ? getBeltFn(a) : '';
    const beltB = getBeltFn ? getBeltFn(b) : '';
    const rankA = getBeltRankIndex(beltA);
    const rankB = getBeltRankIndex(beltB);

    if (rankA !== rankB) {
      return rankA - rankB;
    }

    const genderA = String(getGenderFn ? getGenderFn(a) : '').trim().toLowerCase();
    const genderB = String(getGenderFn ? getGenderFn(b) : '').trim().toLowerCase();
    const isMaleA = genderA === 'nam' || genderA === 'male' ? 0 : 1;
    const isMaleB = genderB === 'nam' || genderB === 'male' ? 0 : 1;

    if (isMaleA !== isMaleB) {
      return isMaleA - isMaleB;
    }

    const nameA = String(getNameFn ? getNameFn(a) : '').trim();
    const nameB = String(getNameFn ? getNameFn(b) : '').trim();
    return nameA.localeCompare(nameB, 'vi', { sensitivity: 'base' });
  });
}
