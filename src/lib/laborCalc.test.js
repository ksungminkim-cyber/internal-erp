// src/lib/laborCalc.test.js
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { calcLabor, calcLaborBreakdown, laborLeadStartISO, sliceSessionLogs } from './laborCalc.js';

// 2026년 11월 1일은 일요일 → 10/26(월)~11/1(일) 주가 10월과 11월에 걸친다. 11/30(월)~12/6(일) 주는 11월과 12월에 걸친다.
const at = (m, d, h) => new Date(2026, m - 1, d, h, 0, 0).toISOString();
const work = (m, d, from = 12, to = 19) => [
  { event_type: 'clock_in', event_at: at(m, d, from) },
  { event_type: 'clock_out', event_at: at(m, d, to) },
];
const days = (m, list, from, to) => list.flatMap((d) => work(m, d, from, to));
const NOV = { start: new Date(2026, 10, 1).toISOString(), end: new Date(2026, 11, 1).toISOString() };
const DEC = { start: new Date(2026, 11, 1).toISOString(), end: new Date(2027, 0, 1).toISOString() };
const WAGE = 10000;

test('기간을 주지 않으면 예전과 같다: 받은 기록 전부로 기본급·주휴 계산', () => {
  const r = calcLabor(days(11, [2, 3, 4, 5, 6]), WAGE);
  assert.equal(r.baseMinutes, 35 * 60);
  assert.equal(r.weeklyRestMinutes, 7 * 60);          // 35h / 40 × 8h
  assert.equal(r.totalLabor, 350000 + 70000);
});

test('월초에 걸친 주: 기본급은 그 달 근무만, 주휴는 지난달 날짜까지 합친 주 전체로 그 달에 계산', () => {
  const logs = [...days(10, [26, 27, 28, 29]), ...days(11, [2, 3, 4, 5, 6])];
  const r = calcLabor(logs, WAGE, { period: NOV });
  assert.equal(r.baseMinutes, 35 * 60);               // 10월 근무는 11월 기본급에 넣지 않는다
  assert.equal(r.weeklyRestMinutes, 336 + 420);       // 10/26 주 28h → 5.6h, 11/2 주 35h → 7h
  assert.equal(r.baseCost, 350000);
  assert.equal(r.weeklyRestPay, 126000);
});

test('주 15시간 판정도 주 전체로 본다: 10/30·31 + 11/1 = 21h → 11월에 주휴', () => {
  const r = calcLabor([...days(10, [30, 31]), ...work(11, 1)], WAGE, { period: NOV });
  assert.equal(r.baseMinutes, 7 * 60);
  assert.equal(r.weeklyRestMinutes, 252);             // 21h / 40 × 8h = 4.2h
});

test('월말에 걸친 주: 그 주 주휴는 이번 달이 아니라 주가 끝나는 다음 달에 계산', () => {
  const novLogs = [...days(11, [23, 24, 25, 26, 27]), ...work(11, 30)];
  const nov = calcLabor(novLogs, WAGE, { period: NOV });
  assert.equal(nov.baseMinutes, 42 * 60);             // 11/30 근무는 11월 기본급
  assert.equal(nov.weeklyRestMinutes, 420);           // 11/23 주만. 11/30 주는 12월로

  const dec = calcLabor([...work(11, 30), ...days(12, [1, 2, 3, 4])], WAGE, { period: DEC });
  assert.equal(dec.baseMinutes, 28 * 60);
  assert.equal(dec.weeklyRestMinutes, 420);           // 11/30 + 12/1~4 = 35h
});

test('걸친 주의 지난달 날짜에 결근이 있으면 그 주 주휴 제외. 결근 일수는 그 달 것만 센다', () => {
  const logs = [...days(10, [26, 28, 29, 30]), ...days(11, [2, 3, 4, 5, 6])];
  const shifts = [{ start_at: at(10, 27, 12), status: 'scheduled' }];
  const r = calcLabor(logs, WAGE, { shifts, period: NOV });
  assert.equal(r.weeklyRestMinutes, 420);             // 10/26 주는 결근으로 제외
  assert.equal(r.absentDays, 0);                      // 10/27 결근은 10월 것
});

test('연장수당은 그 달 근무만: 지난달 날짜의 10시간 근무는 이번 달 연장에 넣지 않는다', () => {
  const r = calcLabor([...work(10, 27, 9, 19), ...days(11, [2, 3, 4])], WAGE, { period: NOV });
  assert.equal(r.overtimeMinutes, 0);
  assert.equal(r.baseMinutes, 21 * 60);
});

test('calcLaborBreakdown: 기간을 넘겨 주면 직원별로 같은 규칙. 그 달에 받을 것이 없는 사람은 뺀다', () => {
  const logs = [
    ...[...days(10, [26, 27, 28, 29]), ...days(11, [2, 3, 4, 5, 6])].map((l) => ({ ...l, user_id: 'a' })),
    ...days(10, [29]).map((l) => ({ ...l, user_id: 'b' })),   // 10월에만 7h 근무 → 11월에 받을 것 없음
  ].sort((x, y) => x.event_at.localeCompare(y.event_at));
  const profiles = [{ user_id: 'a', name: '가', hourly_wage: WAGE }, { user_id: 'b', name: '나', hourly_wage: WAGE }];
  const { breakdown, totalLabor } = calcLaborBreakdown(logs, profiles, { period: NOV });
  assert.deepEqual(breakdown.map((b) => [b.name, b.minutes, b.weekly_rest_minutes]), [['가', 2100, 756]]);
  assert.equal(totalLabor, 350000 + 126000);
});

test('laborLeadStartISO: 걸친 주의 월요일까지 닿도록 6일 앞', () => {
  assert.equal(laborLeadStartISO('2026-10-31T15:00:00.000Z'), '2026-10-25T15:00:00.000Z');
});

// ── 검토에서 나온 결함 ──────────────────────────────────────────────
const atm = (m, d, h, min = 0) => new Date(2026, m - 1, d, h, min, 0).toISOString();
const ev = (type, iso, user) => ({ event_type: type, event_at: iso, ...(user ? { user_id: user } : {}) });

test('자정 넘어 휴게를 써도 출근한 날의 근무로 센다: 18시~익일 04시(휴게 00:30~01:00) 9.5h → 연장 1.5h', () => {
  const logs = [ev('clock_in', atm(11, 3, 18)), ev('break_start', atm(11, 4, 0, 30)), ev('break_end', atm(11, 4, 1)), ev('clock_out', atm(11, 4, 4))];
  const r = calcLabor(logs, WAGE);
  assert.equal(r.baseMinutes, 570);
  assert.equal(r.overtimeMinutes, 90);
});

test('자정 넘어 휴게를 쓴 근무가 다음 날 결근을 가리지 않는다', () => {
  const logs = [ev('clock_in', atm(11, 3, 18)), ev('break_start', atm(11, 4, 0, 30)), ev('break_end', atm(11, 4, 1)), ev('clock_out', atm(11, 4, 4))];
  const shifts = [{ start_at: atm(11, 3, 18), status: 'scheduled' }, { start_at: atm(11, 4, 18), status: 'scheduled' }];
  assert.equal(calcLabor(logs, WAGE, { shifts }).absentDays, 1);
});

test('일요일 밤 근무가 자정 넘어 휴게를 써도 그 주의 근무다: 월~목 2.5h + 일 20시~04시(휴게 30분) = 17.5h → 주휴', () => {
  // 2026-11-15 는 일요일
  const logs = [
    ...[9, 10, 11, 12].flatMap((d) => [ev('clock_in', atm(11, d, 12)), ev('clock_out', atm(11, d, 14, 30))]),
    ev('clock_in', atm(11, 15, 20)), ev('break_start', atm(11, 16, 0, 30)), ev('break_end', atm(11, 16, 1)), ev('clock_out', atm(11, 16, 4)),
  ];
  const r = calcLabor(logs, WAGE, { period: NOV });
  assert.equal(r.baseMinutes, 4 * 150 + 450);
  assert.equal(r.weeklyRestMinutes, 210);             // 17.5h / 40 × 8h
});

test('sliceSessionLogs: 여러 직원 기록이 섞여 있어도 직원별로 자른다 (월말 밤 근무의 퇴근이 다른 직원의 다음 달 출근에 밀려 빠지지 않는다)', () => {
  const logs = [
    ev('clock_in', atm(11, 30, 20), 'a'),
    ev('clock_in', atm(12, 1, 0, 30), 'b'),           // 다음 달 출근 — 잘라낸다
    ev('clock_out', atm(12, 1, 2), 'a'),
    ev('clock_out', atm(12, 1, 6), 'b'),
  ];
  const kept = sliceSessionLogs(logs, NOV.start, NOV.end);
  assert.deepEqual(kept.map((l) => [l.user_id, l.event_type]), [['a', 'clock_in'], ['a', 'clock_out']]);
});

test('calcLaborBreakdown: 지난달에 출근해 이 달 새벽에 퇴근한 기록만 있는 사람은 0원 행으로 남기지 않는다', () => {
  const logs = [ev('clock_in', atm(10, 31, 22), 'a'), ev('clock_out', atm(11, 1, 2), 'a')];
  const { breakdown } = calcLaborBreakdown(logs, [{ user_id: 'a', name: '가', hourly_wage: WAGE }], { period: NOV });
  assert.deepEqual(breakdown, []);
});

// ── 월에 걸친 주의 주 40시간 초과 연장 ─────────────────────────────────
// 2026-09-28 은 월요일 → 9/28(월)~10/4(일) 주가 9월과 10월에 걸친다
const SEP = { start: new Date(2026, 8, 1).toISOString(), end: new Date(2026, 9, 1).toISOString() };
const OCT = { start: new Date(2026, 9, 1).toISOString(), end: new Date(2026, 10, 1).toISOString() };

test('걸친 주의 주 40시간 초과분은 주가 끝나는 달에 주 전체로 계산: 9/28~10/3 8h×6 → 9월 0, 10월 8h', () => {
  const logs = [...days(9, [28, 29, 30], 9, 17), ...days(10, [1, 2, 3], 9, 17)];
  assert.equal(calcLabor(logs, WAGE).overtimeMinutes, 480);
  assert.equal(calcLabor(logs, WAGE, { period: SEP }).overtimeMinutes, 0);
  assert.equal(calcLabor(logs, WAGE, { period: OCT }).overtimeMinutes, 480);
});

test('일 8시간 초과분은 그 날이 든 달에, 주 초과분 중 나머지만 주가 끝나는 달에 (두 번 세지 않는다)', () => {
  // 9/28 10h + 9/29·30 8h + 10/1·2·3 8h = 50h → 연장 10h = 일 초과 2h(9월) + 나머지 8h(10월)
  const logs = [...work(9, 28, 9, 19), ...days(9, [29, 30], 9, 17), ...days(10, [1, 2, 3], 9, 17)];
  assert.equal(calcLabor(logs, WAGE).overtimeMinutes, 600);
  assert.equal(calcLabor(logs, WAGE, { period: SEP }).overtimeMinutes, 120);
  assert.equal(calcLabor(logs, WAGE, { period: OCT }).overtimeMinutes, 480);
});

test('달 안에서 6일 일해 40시간을 넘겨도, 그 주가 다음 달에 끝나면 주 초과분은 다음 달에 한 번만', () => {
  // 11/30(월) 8h + 12/1~5 8h×5 = 48h. 11월 연장 0, 12월 8h
  const logs = [...work(11, 30, 9, 17), ...days(12, [1, 2, 3, 4, 5], 9, 17)];
  assert.equal(calcLabor(logs, WAGE, { period: NOV }).overtimeMinutes, 0);
  assert.equal(calcLabor(logs, WAGE, { period: DEC }).overtimeMinutes, 480);
});
