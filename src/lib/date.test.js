// src/lib/date.test.js
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addDaysKey, kstBusinessDayStartISO } from './date.js';

test('addDaysKey: 날짜 키에 일수 가감 (시간대 무관, 순수 문자열 연산)', () => {
  assert.equal(addDaysKey('2026-10-15', -1), '2026-10-14');
  assert.equal(addDaysKey('2026-10-01', -1), '2026-09-30');
  assert.equal(addDaysKey('2026-01-01', -1), '2025-12-31');
  assert.equal(addDaysKey('2026-02-28', 1), '2026-03-01');
  assert.equal(addDaysKey('2026-10-15', 0), '2026-10-15');
});

test('kstBusinessDayStartISO: 영업일은 한국시간 06:00에 시작 — 서버 시간대와 무관', () => {
  // 한국 11/18 19:00 → 같은 날 06:00 (낮 12시 출근 기록이 「오늘」에 들어와야 한다)
  assert.equal(kstBusinessDayStartISO(new Date('2026-11-18T10:00:00Z')), '2026-11-17T21:00:00.000Z');
  // 한국 11/19 03:30 (야간 근무 중) → 아직 11/18 영업일
  assert.equal(kstBusinessDayStartISO(new Date('2026-11-18T18:30:00Z')), '2026-11-17T21:00:00.000Z');
  // 한국 11/19 06:00 정각 → 새 영업일
  assert.equal(kstBusinessDayStartISO(new Date('2026-11-18T21:00:00Z')), '2026-11-18T21:00:00.000Z');
  // 한국 12/1 00:10 → 11/30 영업일 (월이 바뀌어도)
  assert.equal(kstBusinessDayStartISO(new Date('2026-11-30T15:10:00Z')), '2026-11-29T21:00:00.000Z');
});
