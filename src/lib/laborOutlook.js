// src/lib/laborOutlook.js
// 매출 대비 인건비 전망 — "이대로 가면 이번 달 인건비율이 상한(40%)을 넘는가, 넘는다면 어디를 줄일 수 있는가".
// 날짜·시간은 laborCalc 와 같이 실행 환경의 현지 시각을 쓴다 → 반드시 브라우저(KST)에서 계산할 것.

import { calcLabor, laborLeadStartISO, MIN_HOURLY_WAGE } from './laborCalc.js';
import { staffByDateHour, buildStaffing, shiftsToLogs, coveredDates } from './staffing.js';

export const LABOR_CEILING = 0.4;  // 매출 대비 인건비 상한 (사장님 기준)
export const MIN_WEEKS = 3;        // 근무표가 있는 주가 이보다 적으면 시간대 진단은 하지 않는다
const BUSINESS_DAY_START_HOUR = 6;

const ymd = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const dowOfKey = (key) => new Date(`${key}T00:00:00Z`).getUTCDay();

/** 요일별 하루 평균 매출. dates: 온전한 주 단위의 날짜 목록, 기록이 없는 날은 0원 */
export function dowAverages(dates, salesByDate) {
  const sum = Array(7).fill(0), n = Array(7).fill(0);
  for (const d of dates ?? []) { const w = dowOfKey(d); sum[w] += Number(salesByDate?.[d]) || 0; n[w] += 1; }
  return sum.map((s, w) => (n[w] ? s / n[w] : 0));
}

/**
 * 한 달의 매출 대비 인건비 전망.
 *  - 매출 = 지난 날은 실제 + 오늘은 실제와 요일 평균 중 큰 쪽 + 남은 날은 요일 평균
 *  - 인건비 = 그 달 근무표대로 일했을 때의 금액. 주휴·야간·연장은 월 마감과 같은 calcLabor 로 계산
 *    (출퇴근 기록은 쓰지 않는다 — 퇴근을 안 찍은 날이 섞이면 전망이 낮게 나온다. 실제 급여는 월 마감에서 확정)
 *  - 근무표가 없는 날은 요일별 평균 인건비(dowLabor)로 채운다
 * @param {{ year: number, month0: number, now?: Date, salesByDate: Record<string, number>, dowSales: number[], dowLabor?: number[],
 *   shifts: { user_id, start_at, end_at, status }[], wageOf: (userId: string) => number, premiums?: boolean, ceiling?: number }} p
 *   shifts 는 월 시작 6일 전(laborLeadStartISO)부터 — 월초에 걸친 주의 주휴 계산용
 */
export function monthOutlook({ year, month0, now = new Date(), salesByDate, dowSales, dowLabor = [], shifts, wageOf, premiums = true, ceiling = LABOR_CEILING }) {
  const monthStart = new Date(year, month0, 1), monthEnd = new Date(year, month0 + 1, 1);
  const period = { start: monthStart.toISOString(), end: monthEnd.toISOString() };
  const leadMs = new Date(laborLeadStartISO(period.start)).getTime();
  const cut = new Date(now);   // 오늘 영업일의 시작
  if (cut.getHours() < BUSINESS_DAY_START_HOUR) cut.setDate(cut.getDate() - 1);
  cut.setHours(BUSINESS_DAY_START_HOUR, 0, 0, 0);
  const todayKey = ymd(cut);
  const ms = (iso) => new Date(iso).getTime();

  const live = (shifts ?? []).filter((s) => s?.start_at && s?.end_at && s.status !== 'cancelled' && ms(s.start_at) >= leadMs && ms(s.start_at) < monthEnd.getTime());
  let scheduled = 0;
  for (const u of new Set(live.map((s) => s.user_id))) {
    scheduled += calcLabor(shiftsToLogs(live.filter((s) => s.user_id === u)), wageOf(u), { premiums, period }).totalLabor;
  }

  const shiftDays = new Set(live.map((s) => ymd(new Date(s.start_at))));
  const sales = { actual: 0, forecast: 0 };
  const unscheduledLeftByDow = Array(7).fill(0);
  let daysLeft = 0, unscheduledDays = 0, fallback = 0;
  for (let d = new Date(monthStart); d < monthEnd; d.setDate(d.getDate() + 1)) {
    const key = ymd(d), dow = d.getDay();
    const real = Number(salesByDate?.[key]) || 0, usual = Number(dowSales?.[dow]) || 0;
    if (!shiftDays.has(key)) { unscheduledDays += 1; fallback += Number(dowLabor[dow]) || 0; if (key >= todayKey) unscheduledLeftByDow[dow] += 1; }
    if (key < todayKey) { sales.actual += real; continue; }
    daysLeft += 1;
    if (key === todayKey) { sales.actual += real; sales.forecast += Math.max(0, usual - real); } else sales.forecast += usual;
  }
  sales.total = sales.actual + sales.forecast;

  const total = scheduled + fallback;
  return {
    sales,
    labor: { scheduled, fallback, total },
    ratio: sales.total > 0 ? total / sales.total : null,
    ceiling,
    excess: sales.total > 0 ? Math.max(0, total - ceiling * sales.total) : 0, // 상한에 맞추려면 줄여야 하는 인건비
    daysLeft,
    unscheduledDays,
    unscheduledLeftByDow,
    planned: live.filter((s) => ms(s.start_at) >= Math.max(cut.getTime(), monthStart.getTime())),   // 아직 바꿀 수 있는 그 달의 남은 근무표
  };
}

/**
 * 남은 근무표에서 권장 인원(buildStaffing 의 slots)보다 0.5명 이상 많이 세운 시간 → 줄이면 아끼는 금액.
 * groupRecs 에 그대로 넣을 수 있는 모양으로 돌려준다. 여기서 weeklyDelta 는 "남은 기간 전체" 합계(음수 = 절감).
 */
export function trimPlan({ slots, shifts, wageOf, loadFactor = 1 }) {
  const slotOf = new Map((slots ?? []).map((s) => [`${s.dow}|${s.hour}`, s]));
  const acc = new Map();
  for (const [k, st] of staffByDateHour(shifts, wageOf)) {
    const [date, hour] = k.split('|');
    const id = `${dowOfKey(date)}|${hour}`;
    const slot = slotOf.get(id);
    if (!slot || st.staff - slot.rec < 0.5) continue;
    const cur = acc.get(id) ?? { dow: slot.dow, hour: slot.hour, daypart: slot.daypart, kind: 'over', to: slot.rec, weeklyDelta: 0 };
    cur.weeklyDelta -= Math.round((st.staff - slot.rec) * (st.cost / st.staff) * loadFactor);
    acc.set(id, cur);
  }
  return [...acc.values()];
}

/**
 * getStaffingData 의 응답 → 시간대 진단(최근 8주) + 이번 달·다음 달 전망.
 * 근무표가 MIN_WEEKS 주 미만이면 시간대 진단(r)은 없고 전망만 낸다.
 * 근무표에 있는데 시급이 입력되지 않은 직원은 최저시급으로 가정한다 (0원으로 두면 전망이 낮게 나온다) → assumedWageUsers 명
 */
export function buildDiagnosis(D, now = new Date()) {
  const wageOf = (u) => D.wages[u] || MIN_HOURLY_WAGE;
  const premiums = !D.premiumExempt;
  const assumedWageUsers = new Set(D.shifts.filter((s) => s.status !== 'cancelled' && !D.wages[s.user_id]).map((s) => s.user_id)).size;
  const allPeriodShifts = D.shifts.filter((s) => s.start_at >= D.periodFrom && s.start_at < D.periodTo && s.status !== 'cancelled');
  // 근무표가 들어 있는 주만 분석 (빈 주가 섞이면 "0명 배치"로 평균돼 왜곡됨)
  const cover = coveredDates(D.dates, allPeriodShifts);
  let r = null, loadFactor = 1;
  if (cover.weeksCovered >= MIN_WEEKS) {
    const used = new Set(cover.dates);
    const kstKey = (iso) => new Date(new Date(iso).getTime() + 9 * 3600e3).toISOString().slice(0, 10);
    const periodShifts = allPeriodShifts.filter((s) => used.has(kstKey(s.start_at)));
    // 한 사람의 시프트 묶음 → 주휴·야간·연장 포함 인건비. 기본급 대비 배수를 구한다
    let total = 0, base = 0;
    for (const u of new Set(periodShifts.map((s) => s.user_id))) {
      const c = calcLabor(shiftsToLogs(periodShifts.filter((s) => s.user_id === u)), wageOf(u), { premiums });
      total += c.totalLabor; base += c.baseCost;
    }
    loadFactor = base > 0 ? total / base : 1;
    const demand = new Map(D.demand.map(([d, h, sales, orders, items]) => [`${d}|${h}`, { sales, orders, items }]));
    r = buildStaffing({ demand, staff: staffByDateHour(periodShifts, wageOf), dates: cover.dates, rules: D.rules, loadFactor });
  }

  const salesByDate = Object.fromEntries(D.salesDaily ?? []);
  const dowSales = dowAverages(D.dates, salesByDate);
  const dowLabor = r ? r.byDow.map((x) => x.laborCost) : [];
  // 근무표가 없는 날은 최근 패턴대로 간다고 보고, 그 요일에 줄일 수 있던 금액도 같은 패턴으로 잡는다
  const patternTrims = (r?.recs ?? []).filter((x) => x.kind === 'over');
  const months = [0, 1].map((off) => {
    const first = new Date(now.getFullYear(), now.getMonth() + off, 1);
    const o = monthOutlook({ year: first.getFullYear(), month0: first.getMonth(), now, salesByDate, dowSales, dowLabor, shifts: D.shifts, wageOf, premiums });
    const trims = [
      ...(r ? trimPlan({ slots: r.slots, shifts: o.planned, wageOf, loadFactor }) : []),
      ...patternTrims.filter((x) => o.unscheduledLeftByDow[x.dow] > 0).map((x) => ({ ...x, weeklyDelta: Math.round(x.weeklyDelta * o.unscheduledLeftByDow[x.dow]) })),
    ];
    const saving = trims.reduce((s, x) => s - x.weeklyDelta, 0);
    return { label: `${first.getMonth() + 1}월`, ...o, trims, saving, trimmedRatio: o.sales.total > 0 ? (o.labor.total - saving) / o.sales.total : null };
  });
  return { insufficient: !r, cover, r, loadFactor, months, dowSales, assumedWageUsers };
}
