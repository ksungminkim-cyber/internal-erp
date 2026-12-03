// src/lib/laborOutlook.test.js
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { LABOR_CEILING, dowAverages, monthOutlook, trimPlan, buildDiagnosis } from './laborOutlook.js';

// 2026년 11월: 1일이 일요일, 30일까지. 일·월은 5번, 화~토는 4번.
const at = (m, d, h) => new Date(2026, m - 1, d, h, 0, 0).toISOString();
const key = (m, d) => `2026-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
const shift = (m, d, from = 12, to = 19, user = 'a') => ({ user_id: user, start_at: at(m, d, from), end_at: at(m, d, to), status: 'scheduled' });
const WEEKDAYS = [2, 3, 4, 5, 6, 9, 10, 11, 12, 13, 16, 17, 18, 19, 20, 23, 24, 25, 26, 27, 30];
const WAGE = 10000;
const wageOf = () => WAGE;
const FLAT = (v) => Array(7).fill(v);
const NOW = new Date(2026, 10, 10, 14, 0, 0); // 11/10(화) 14시

test('dowAverages: 요일별 하루 평균 매출. 기록이 없는 날은 0원으로 센다', () => {
  const dates = Array.from({ length: 14 }, (_, i) => key(11, 2 + i)); // 11/2(월)~11/15(일)
  const avg = dowAverages(dates, { [key(11, 2)]: 100, [key(11, 9)]: 300, [key(11, 3)]: 50 });
  assert.equal(avg[1], 200);   // 월: (100 + 300) / 2
  assert.equal(avg[2], 25);    // 화: (50 + 0) / 2
  assert.equal(avg[0], 0);
});

test('매출 전망: 지난 날은 실제, 오늘은 실제와 요일 평균 중 큰 쪽, 남은 날은 요일 평균', () => {
  const salesByDate = Object.fromEntries([...Array.from({ length: 9 }, (_, i) => [key(11, i + 1), 100]), [key(11, 10), 30]]);
  const o = monthOutlook({ year: 2026, month0: 10, now: NOW, salesByDate, dowSales: FLAT(200), shifts: [], wageOf });
  assert.equal(o.sales.actual, 930);
  assert.equal(o.sales.forecast, 170 + 20 * 200);
  assert.equal(o.sales.total, 5100);
  assert.equal(o.daysLeft, 21);

  const busy = monthOutlook({ year: 2026, month0: 10, now: NOW, salesByDate: { ...salesByDate, [key(11, 10)]: 500 }, dowSales: FLAT(200), shifts: [], wageOf });
  assert.equal(busy.sales.forecast, 20 * 200);   // 오늘 이미 평균을 넘겼으면 더 얹지 않는다
});

test('영업일은 06시에 바뀐다: 새벽 2시는 아직 어제 영업일', () => {
  const salesByDate = { [key(11, 9)]: 150, [key(11, 10)]: 10 };
  const o = monthOutlook({ year: 2026, month0: 10, now: new Date(2026, 10, 10, 2, 0, 0), salesByDate, dowSales: FLAT(200), shifts: [], wageOf });
  assert.equal(o.sales.actual, 150);
  assert.equal(o.sales.forecast, 50 + 21 * 200);
  assert.equal(o.daysLeft, 22);
});

test('인건비 전망: 그 달 근무표 전체로 계산 (주휴 포함). 줄일 수 있는 것은 오늘부터의 근무표', () => {
  const o = monthOutlook({ year: 2026, month0: 10, now: NOW, salesByDate: {}, dowSales: FLAT(200000), shifts: WEEKDAYS.map((d) => shift(11, d)), wageOf });
  assert.equal(o.labor.scheduled, 1470000 + 280000);       // 21일 × 7h + 주휴 4주(11/30 주는 12월)
  assert.equal(o.labor.fallback, 0);
  assert.equal(o.labor.total, 1750000);
  assert.equal(o.planned.length, 15);                      // 오늘(11/10)부터의 근무표
  assert.equal(o.sales.total, 21 * 200000);
  assert.equal(o.ratio, 1750000 / 4200000);
  assert.equal(o.ceiling, LABOR_CEILING);
  assert.equal(o.excess, 1750000 - 0.4 * 4200000);
});

test('취소된 근무표는 세지 않는다', () => {
  const shifts = [shift(11, 10), { ...shift(11, 11), status: 'cancelled' }];
  const o = monthOutlook({ year: 2026, month0: 10, now: NOW, salesByDate: {}, dowSales: FLAT(100), shifts, wageOf });
  assert.equal(o.labor.total, 70000);
  assert.equal(o.planned.length, 1);
});

test('근무표가 없는 날은 요일별 평균 인건비로 채우고, 며칠인지 알려 준다', () => {
  const shifts = [10, 11, 12, 13].map((d) => shift(11, d));
  const o = monthOutlook({ year: 2026, month0: 10, now: NOW, salesByDate: {}, dowSales: FLAT(100), dowLabor: [10, 20, 30, 40, 50, 60, 70], shifts, wageOf });
  assert.equal(o.unscheduledDays, 26);                     // 11/1~9, 11/14~30
  assert.deepEqual(o.unscheduledLeftByDow, [3, 3, 2, 2, 2, 2, 3]);   // 그중 오늘 이후
  assert.equal(o.labor.fallback, 5 * 10 + 5 * 20 + 3 * 30 + 3 * 40 + 3 * 50 + 3 * 60 + 4 * 70);
  assert.equal(o.labor.total, 280000 + 56000 + o.labor.fallback);    // 4일 × 7h = 28h, 주휴는 28h/40×8 = 5.6h
});

test('다음 달: 매출은 전부 예상. 걸친 주(11/30~12/6)의 주휴는 11/30 근무까지 합쳐 12월에', () => {
  const shifts = [shift(11, 30), ...[1, 2, 3, 4].map((d) => shift(12, d))];
  const o = monthOutlook({ year: 2026, month0: 11, now: NOW, salesByDate: { [key(11, 9)]: 999 }, dowSales: FLAT(100), shifts, wageOf });
  assert.equal(o.sales.actual, 0);
  assert.equal(o.sales.total, 31 * 100);
  assert.equal(o.labor.total, 280000 + 70000);             // 12/1~4 기본급 + 35h 주의 주휴
  assert.equal(o.planned.length, 4);                       // 11/30 근무는 11월 것
  assert.equal(o.daysLeft, 31);
});

test('매출 예상이 0이면 비율은 null', () => {
  const o = monthOutlook({ year: 2026, month0: 10, now: NOW, salesByDate: {}, dowSales: FLAT(0), shifts: [], wageOf });
  assert.equal(o.ratio, null);
  assert.equal(o.excess, 0);
});

test('trimPlan: 남은 근무표에서 권장 인원보다 0.5명 이상 많은 시간만, 요일·시간별 절감액으로', () => {
  const k = (d, h) => `2026-11-${d}T${String(h).padStart(2, '0')}:00:00+09:00`;
  const shifts = [10, 17].flatMap((d) => [
    { user_id: 'a', start_at: k(d, 12), end_at: k(d, 19), status: 'scheduled' },
    { user_id: 'b', start_at: k(d, 17), end_at: k(d, 23), status: 'scheduled' },
  ]);
  const slots = [
    { dow: 2, hour: 16, rec: 1, daypart: 'day' },
    { dow: 2, hour: 17, rec: 1, daypart: 'day' },
    { dow: 2, hour: 18, rec: 1, daypart: 'day' },
    { dow: 2, hour: 19, rec: 2, daypart: 'bar' },   // 권장이 더 많은 칸은 줄일 것이 없다
  ];
  const recs = trimPlan({ slots, shifts, wageOf, loadFactor: 1.2 });
  assert.deepEqual(recs, [
    { dow: 2, hour: 17, daypart: 'day', kind: 'over', to: 1, weeklyDelta: -24000 },   // 1명 × 10,000 × 1.2 × 2일
    { dow: 2, hour: 18, daypart: 'day', kind: 'over', to: 1, weeklyDelta: -24000 },
  ]);
});

test('buildDiagnosis: 근무표가 3주 미만이어도 이번 달 전망은 낸다. 시간대 제안은 없다', () => {
  const dates = Array.from({ length: 28 }, (_, i) => new Date(Date.UTC(2026, 9, 12 + i)).toISOString().slice(0, 10)); // 10/12(월)~11/8(일)
  const D = {
    dates, periodFrom: at(10, 12, 0), periodTo: at(11, 9, 0), rules: { targetRatio: 0.3, dayFloor: 1, barFloor: 1, barStartHour: 19, maxSpreadHours: 5 },
    demand: [], premiumExempt: false, wages: { a: WAGE },
    salesDaily: dates.map((d) => [d, 70000]),
    shifts: [10, 11, 12, 13].map((d) => shift(11, d)),
  };
  const dx = buildDiagnosis(D, NOW);
  assert.equal(dx.insufficient, true);
  assert.equal(dx.months.length, 2);
  const nov = dx.months[0];
  assert.equal(nov.label, '11월');
  assert.equal(nov.sales.total, 8 * 70000 + 21 * 70000);   // 11/1~8 실제 + 오늘부터 21일 평균
  assert.equal(nov.labor.total, 280000 + 56000);
  assert.deepEqual(nov.trims, []);
  assert.equal(nov.saving, 0);
  assert.equal(nov.trimmedRatio, nov.ratio);
});

test('buildDiagnosis: 근무표가 충분하면 남은 근무표에서 겹치는 시간을 찾아 절감액과 줄였을 때 비율을 낸다', () => {
  // 10/12(월)~11/8(일) 4주 + 이번 주: 매일 a 12~19시, b 17~23시 (KST). 주문은 17·18시에 1잔뿐 → 그 시간 2명은 과함
  const k = (date, h) => `${date}T${String(h).padStart(2, '0')}:00:00+09:00`;
  const dates = Array.from({ length: 28 }, (_, i) => new Date(Date.UTC(2026, 9, 12 + i)).toISOString().slice(0, 10));
  const future = Array.from({ length: 22 }, (_, i) => key(11, 9 + i));
  const mk = (d) => [
    { user_id: 'a', start_at: k(d, 12), end_at: k(d, 19), status: 'scheduled' },
    { user_id: 'b', start_at: k(d, 17), end_at: k(d, 23), status: 'scheduled' },
  ];
  const D = {
    dates, periodFrom: k(dates[0], 0), periodTo: k('2026-11-09', 0), rules: { targetRatio: 0.3, dayFloor: 1, barFloor: 1, barStartHour: 19, maxSpreadHours: 5 },
    premiumExempt: true, wages: { a: WAGE, b: WAGE },
    demand: dates.flatMap((d) => [12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22].map((h) => [d, h, 20000, 1, h === 13 ? 10 : 1])),
    salesDaily: dates.map((d) => [d, 220000]),
    shifts: [...dates, ...future].flatMap(mk),
  };
  const dx = buildDiagnosis(D, NOW);
  assert.equal(dx.insufficient, false);
  const nov = dx.months[0];
  // 오늘(11/10)~11/30 = 21일, 하루 2시간(17·18시)씩 1명 과함
  assert.deepEqual(nov.trims.map((t) => [t.hour, t.to]).filter(([h]) => h === 17 || h === 18).length, 14);  // 요일 7 × 시간 2
  assert.ok(Math.abs(nov.saving - 21 * 2 * WAGE * dx.loadFactor) <= 21);   // 칸마다 원 단위 반올림
  assert.ok(nov.trimmedRatio < nov.ratio);
});

test('buildDiagnosis: 시급이 입력되지 않은 직원은 최저시급으로 가정하고, 몇 명인지 알려 준다', () => {
  const dates = Array.from({ length: 28 }, (_, i) => new Date(Date.UTC(2026, 9, 12 + i)).toISOString().slice(0, 10));
  const D = {
    dates, periodFrom: at(10, 12, 0), periodTo: at(11, 9, 0), rules: { targetRatio: 0.3, dayFloor: 1, barFloor: 1, barStartHour: 19, maxSpreadHours: 5 },
    demand: [], premiumExempt: false, wages: { a: WAGE, b: 0 }, salesDaily: [],
    shifts: [shift(11, 10), shift(11, 11, 12, 19, 'b')],
  };
  const dx = buildDiagnosis(D, NOW);
  assert.equal(dx.assumedWageUsers, 1);
  assert.equal(dx.months[0].labor.total, 70000 + 7 * 10320);
});
