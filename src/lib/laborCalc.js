// 근로기준법 기반 인건비 자동 계산 (5인 이상 사업장 가산수당 기준)
// - 야간수당: 22:00 ~ 익일 06:00 근무분에 대해 +50% (제56조③)
// - 연장수당: 1일 8시간 초과분 또는 1주 40시간 초과분(둘 중 큰 쪽, 중복 없음)에 대해 +50% (제50조·제56조①)
//   · 야간과 연장이 겹치는 시간은 가산이 중복 적용됨 (기본 100% + 야간 50% + 연장 50%)
// - 주휴수당: 1주 소정근로 15시간 이상 시 (소정근로 / 40) × 8h × 시급, 주 40h 상한 (제55조, 제18조③)
//   · 소정근로 = 실근로 − 연장근로. 개근은 시프트가 있는 날의 출근 기록으로 판정
// - 주 단위는 월요일 시작. 월 경계에 걸친 주의 주휴는 그 주가 끝나는(일요일이 든) 달에,
//   지난달 날짜의 근무까지 합친 주 전체로 계산한다 (opts.period 를 준 경우).
//   기본급·야간, 그리고 연장 중 1일 8시간 초과분은 그 달에 출근한 근무만 센다.
//   연장 중 1주 40시간 초과분이 그 주의 일 초과분 합보다 크면, 그 차이는 주휴처럼 주가 끝나는 달에 주 전체로 계산한다

const NIGHT_START_HOUR = 22;
const NIGHT_END_HOUR = 6;
const OVERTIME_DAILY_MINUTES = 8 * 60;
const WEEKLY_REST_THRESHOLD_MINUTES = 15 * 60;
const WEEKLY_FULLTIME_CAP_MINUTES = 40 * 60;
const PREMIUM_RATE = 0.5;

// 2026년 최저시급 (시간당, 원) — 시급 검증 경고용
export const MIN_HOURLY_WAGE = 10320;

/**
 * 한 직원의 attendance_logs 를 받아 인건비 상세 산출
 * @param {Array} logs - {event_type, event_at} 시간 순 정렬
 * @param {number} hourlyWage
 * @param {Object} [opts]
 * @param {Array}  [opts.shifts]   - 해당 직원의 이 달 시프트 {start_at, status}. 시프트가 있는 날 출근 기록이 없으면 결근 → 그 주 주휴 제외
 * @param {boolean} [opts.premiums=true] - false면 연장·야간 가산 미적용 (5인 미만 사업장)
 * @param {{start: string, end: string}} [opts.period] - 계산할 달 [start, end). 주면 logs·shifts 에 월 시작 전 6일치(laborLeadStartISO)를
 *   함께 넘겨야 걸친 주의 주휴가 맞는다. 안 주면 받은 기록 전부를 한 기간으로 본다
 * @returns {Object} 상세 내역
 */
export function calcLabor(logs, hourlyWage, { shifts = [], premiums = true, period = null } = {}) {
  const sessions = parseSessions(logs);
  const periodStart = period ? new Date(period.start).getTime() : -Infinity;
  const periodEnd = period ? new Date(period.end).getTime() : Infinity;
  const inPeriod = (d) => d.getTime() >= periodStart && d.getTime() < periodEnd;
  // 주휴를 이 기간에 계산할 주인가: 그 주의 일요일이 기간 안
  const weekEndsInPeriod = (wKey) => {
    const sunday = new Date(`${wKey}T00:00:00`);
    sunday.setDate(sunday.getDate() + 6);
    return inPeriod(sunday);
  };

  // 개근 판정: 취소되지 않은 시프트 날짜에 출근(세션 시작)이 없으면 결근 → 해당 주 주휴 제외
  // 아직 시작하지 않은(미래) 시프트는 결근이 아님 — 진행 중인 달을 조회할 때 남은 시프트가 결근으로 잡히지 않도록
  // 날짜·주는 출근 시각으로 정한다 — 자정 넘어 휴게를 써도 뒤 구간이 다음 날 근무로 넘어가지 않게
  const attendedDays = new Set(sessions.map((s) => ymd(s.clockIn)));
  const absentWeeks = new Set();
  let absentDays = 0;
  const nowMs = Date.now();
  for (const sh of shifts) {
    if (!sh?.start_at || sh.status === 'cancelled') continue;
    const d = new Date(sh.start_at);
    if (d.getTime() > nowMs) continue;
    if (!attendedDays.has(ymd(d))) { if (inPeriod(d)) absentDays += 1; absentWeeks.add(weekKey(d)); }
  }

  let baseMins = 0;
  let nightMins = 0;
  const dailyMins = {}; // 'YYYY-MM-DD' → 분 (이 기간에 출근한 근무)
  const wholeDailyMins = {}; // 주휴 판정용 — 기간 앞의 날짜까지 포함
  const wholeWeeklyMins = {};

  for (const s of sessions) {
    const mins = Math.max(0, Math.floor((s.end - s.start) / 60000));
    const dKey = ymd(s.clockIn);
    const wKey = weekKey(s.clockIn);
    wholeDailyMins[dKey] = (wholeDailyMins[dKey] ?? 0) + mins;
    wholeWeeklyMins[wKey] = (wholeWeeklyMins[wKey] ?? 0) + mins;
    if (!inPeriod(s.clockIn)) continue; // 기본급·야간·일 연장은 이 기간에 출근한 근무만
    baseMins += mins;
    nightMins += nightMinutesIn(s.start, s.end);

    dailyMins[dKey] = (dailyMins[dKey] ?? 0) + mins;
  }

  // 연장: 주별로 (일 8h 초과분 합계) vs (주 40h 초과분) 중 큰 쪽 — 같은 시간을 두 번 세지 않음
  // 일 초과분은 그 날이 든 달에, 주 40h 초과가 그보다 크면 그 차이는 주가 끝나는 달에 (걸친 주도 어느 달엔가 한 번은 잡히도록)
  const dailyOt = (m) => Math.max(0, m - OVERTIME_DAILY_MINUTES);
  const wholeDailyOtByWeek = {};
  for (const [day, m] of Object.entries(wholeDailyMins)) {
    const wKey = weekKey(new Date(`${day}T00:00:00`));
    wholeDailyOtByWeek[wKey] = (wholeDailyOtByWeek[wKey] ?? 0) + dailyOt(m);
  }
  const wholeOt = (wKey) => Math.max(wholeDailyOtByWeek[wKey] ?? 0, (wholeWeeklyMins[wKey] ?? 0) - WEEKLY_FULLTIME_CAP_MINUTES, 0);

  let overtimeMins = 0;
  for (const m of Object.values(dailyMins)) overtimeMins += dailyOt(m);
  for (const wKey of Object.keys(wholeWeeklyMins)) {
    if (weekEndsInPeriod(wKey)) overtimeMins += wholeOt(wKey) - (wholeDailyOtByWeek[wKey] ?? 0);
  }

  // 주휴: 이 기간에 끝나는 주마다, 주 전체의 소정근로(실근로 − 연장)가 15h 이상 + 개근이면 (소정근로 / 40) × 8h, 40h 상한
  let weeklyRestMins = 0;
  for (const [wKey, m] of Object.entries(wholeWeeklyMins)) {
    if (!weekEndsInPeriod(wKey)) continue;
    const regularMins = Math.min(m - wholeOt(wKey), WEEKLY_FULLTIME_CAP_MINUTES);
    if (regularMins >= WEEKLY_REST_THRESHOLD_MINUTES && !absentWeeks.has(wKey)) {
      weeklyRestMins += Math.round((regularMins / 40) * 8);
    }
  }

  const w = Number(hourlyWage) || 0;
  const rate = premiums ? PREMIUM_RATE : 0; // 5인 미만 사업장: 가산 없음 (근무시간 자체는 기본급에 포함)
  const baseCost       = Math.round((baseMins        / 60) * w);
  const nightPremium   = Math.round((nightMins       / 60) * w * rate);
  const overtimePremium = Math.round((overtimeMins   / 60) * w * rate);
  const weeklyRestPay  = Math.round((weeklyRestMins  / 60) * w);
  const totalLabor = baseCost + nightPremium + overtimePremium + weeklyRestPay;

  return {
    baseMinutes: baseMins,
    nightMinutes: nightMins,
    overtimeMinutes: overtimeMins,
    weeklyRestMinutes: weeklyRestMins,
    absentDays,
    baseCost, nightPremium, overtimePremium, weeklyRestPay,
    totalLabor,
  };
}

// 출퇴근 로그를 work session 으로 변환 (휴게 제외)
function parseSessions(logs) {
  const sessions = [];
  let clockIn = null;
  let breakStart = null;
  let currentBreaks = [];

  for (const l of logs) {
    const t = new Date(l.event_at);
    if (l.event_type === 'clock_in') {
      clockIn = t;
      currentBreaks = [];
      breakStart = null;
    } else if (l.event_type === 'break_start' && clockIn) {
      breakStart = t;
    } else if (l.event_type === 'break_end' && breakStart) {
      currentBreaks.push({ start: breakStart, end: t });
      breakStart = null;
    } else if (l.event_type === 'clock_out' && clockIn) {
      const subs = subtractRanges(clockIn, t, currentBreaks);
      sessions.push(...subs.map((seg) => ({ ...seg, clockIn }))); // 어느 달 근무인지는 출근 시각으로 정한다
      clockIn = null;
      currentBreaks = [];
      breakStart = null;
    }
  }
  return sessions;
}

// [start, end] 에서 ranges([{start,end}, ...]) 를 빼고 남는 구간
function subtractRanges(start, end, ranges) {
  const sorted = ranges.slice().sort((a, b) => a.start - b.start);
  const result = [];
  let cur = new Date(start);
  for (const r of sorted) {
    if (r.start > cur) {
      const segEnd = r.start < end ? new Date(r.start) : new Date(end);
      result.push({ start: new Date(cur), end: segEnd });
    }
    if (r.end > cur) cur = new Date(r.end);
    if (cur >= end) break;
  }
  if (cur < end) result.push({ start: new Date(cur), end: new Date(end) });
  return result.filter((r) => r.end > r.start);
}

// [start, end] 안에서 야간 시간대(22:00~익일 06:00) 와 겹치는 분
function nightMinutesIn(start, end) {
  let mins = 0;
  // 시작일의 00:00 ~ 종료일의 다음날 00:00 사이 매일 두 구간 검사
  const cursor = new Date(start);
  cursor.setHours(0, 0, 0, 0);
  const lastDay = new Date(end);
  lastDay.setHours(0, 0, 0, 0);
  while (cursor.getTime() <= lastDay.getTime()) {
    // 새벽: 00:00 ~ 06:00
    const m1 = new Date(cursor);
    const m2 = new Date(cursor); m2.setHours(NIGHT_END_HOUR, 0, 0, 0);
    mins += overlap(start, end, m1, m2);
    // 저녁: 22:00 ~ 다음날 00:00
    const e1 = new Date(cursor); e1.setHours(NIGHT_START_HOUR, 0, 0, 0);
    const e2 = new Date(cursor); e2.setDate(e2.getDate() + 1); e2.setHours(0, 0, 0, 0);
    mins += overlap(start, end, e1, e2);
    cursor.setDate(cursor.getDate() + 1);
  }
  return mins;
}

function overlap(a1, a2, b1, b2) {
  const s = Math.max(a1.getTime(), b1.getTime());
  const e = Math.min(a2.getTime(), b2.getTime());
  return Math.max(0, Math.floor((e - s) / 60000));
}

function ymd(d) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

// 월요일 시작 주의 식별자
function weekKey(d) {
  const date = new Date(d);
  date.setHours(0, 0, 0, 0);
  const day = date.getDay() === 0 ? 7 : date.getDay(); // 일=7
  date.setDate(date.getDate() - day + 1); // 월요일로
  return ymd(date);
}

// 분 → "Xh Ym"
export function formatMinutes(mins) {
  if (!mins) return '0h 0m';
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return `${h}h ${m}m`;
}

/**
 * 조회 기간 [startISO, endISO) 안에 출근(clock_in)한 세션의 로그만 남긴다.
 * 월 경계를 넘는 야간 근무(31일 22시 출근 → 1일 02시 퇴근)가 출근한 달에
 * 온전히 귀속되도록, 앞뒤로 넓게 조회한 로그를 여기서 잘라낸다.
 * 여러 직원의 기록이 섞여 있어도 되도록 직원(user_id)별로 판단한다.
 */
export function sliceSessionLogs(logs, startISO, endISO) {
  const s = new Date(startISO).getTime();
  const e = new Date(endISO).getTime();
  const keep = new Map();
  return (logs ?? []).filter((l) => {
    if (l.event_type === 'clock_in') {
      const t = new Date(l.event_at).getTime();
      keep.set(l.user_id, t >= s && t < e);
    }
    return keep.get(l.user_id) === true;
  });
}

/**
 * 사업장 전체 attendance_logs(시간순) + profiles(user_id, name, hourly_wage)
 * → 직원별 인건비 내역. 월 마감과 월별 리포트가 같은 기준으로 계산하도록 공용화.
 */
export function calcLaborBreakdown(logs, profiles, { shifts = [], premiums = true, period = null } = {}) {
  const wageMap = new Map();
  (profiles ?? []).forEach((p) => {
    wageMap.set(p.user_id, { name: p.name, hourly_wage: Number(p.hourly_wage || 0) });
  });
  const logsByUser = {};
  (logs ?? []).forEach((l) => {
    if (!logsByUser[l.user_id]) logsByUser[l.user_id] = [];
    logsByUser[l.user_id].push(l);
  });
  const shiftsByUser = {};
  (shifts ?? []).forEach((s) => {
    if (!shiftsByUser[s.user_id]) shiftsByUser[s.user_id] = [];
    shiftsByUser[s.user_id].push(s);
  });
  const breakdown = [];
  let totalLabor = 0;
  for (const [uid, userLogs] of Object.entries(logsByUser)) {
    const wage = wageMap.get(uid)?.hourly_wage ?? 0;
    const name = wageMap.get(uid)?.name ?? '—';
    const calc = calcLabor(userLogs, wage, { shifts: shiftsByUser[uid] ?? [], premiums, period });
    // 월 시작 전 기록만 있고 이 달에 받을 것이 없는 사람은 목록에서 뺀다
    if (period && calc.totalLabor === 0 && !userLogs.some((l) => l.event_type === 'clock_in' && new Date(l.event_at) >= new Date(period.start))) continue;
    totalLabor += calc.totalLabor;
    breakdown.push({
      user_id: uid,
      name,
      hourly_wage: wage,
      minutes: calc.baseMinutes,
      night_minutes: calc.nightMinutes,
      overtime_minutes: calc.overtimeMinutes,
      weekly_rest_minutes: calc.weeklyRestMinutes,
      absent_days: calc.absentDays,
      base_cost: calc.baseCost,
      night_premium: calc.nightPremium,
      overtime_premium: calc.overtimePremium,
      weekly_rest_pay: calc.weeklyRestPay,
      labor: calc.totalLabor,
    });
  }
  breakdown.sort((a, b) => b.labor - a.labor);
  return { breakdown, totalLabor };
}

/**
 * 인건비 계산용 조회 시작 시각 — 월 시작보다 6일 앞.
 * 월초에 걸친 주(월~일)의 주휴를 주 전체로 계산하려면 그 주 월요일부터의 기록이 필요하다.
 */
export function laborLeadStartISO(startISO) {
  return new Date(new Date(startISO).getTime() - 6 * 24 * 60 * 60 * 1000).toISOString();
}
