// src/lib/staffingText.js
// 인력 배치 진단·인건비 경고 화면이 같이 쓰는 표시용 글자 만들기

import { formatCurrency } from '@/lib/format';

export const DOW = ['일', '월', '화', '수', '목', '금', '토'];
export const DOW_ORDER = [1, 2, 3, 4, 5, 6, 0]; // 월 → 일

export const pct = (r) => (r == null ? '—' : `${(r * 100).toFixed(1)}%`);
export const man = (n) => `${formatCurrency(Math.round(n / 10000))}만원`;
export const staffTxt = (n) => { const v = Math.round(n * 10) / 10; return Number.isInteger(v) ? String(v) : v.toFixed(1); };

// 요일 묶음을 짧게: 매일·평일·주말, 사흘 이상 이어지면 "월~목"
export function daysLabel(days) {
  const pos = DOW_ORDER.map((d, i) => (days.includes(d) ? i : -1)).filter((i) => i >= 0);
  const k = pos.join('');
  if (k === '0123456') return '매일';
  if (k === '01234') return '평일';
  if (k === '56') return '주말';
  const name = (i) => DOW[DOW_ORDER[i]];
  const runs = [];
  for (const i of pos) { const last = runs[runs.length - 1]; if (last && last[1] === i - 1) last[1] = i; else runs.push([i, i]); }
  return runs.map(([a, b]) => (a === b ? name(a) : b - a >= 2 ? `${name(a)}~${name(b)}` : `${name(a)}·${name(b)}`)).join('·');
}
