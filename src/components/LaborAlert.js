'use client';

// 인건비 경고 — 이번 달(또는 근무표가 들어온 다음 달) 인건비가 매출의 상한(40%)을 넘을 것 같으면 홈에서 한 번 띄운다.
// 본사(임원·super_admin 포함)만. 시급·인건비가 드러나므로 매장 직원에게는 조회도 하지 않는다.
// 계산은 인력 배치 진단과 같은 자료(getStaffingData)로 브라우저에서 한다 — src/lib/laborOutlook.js

import { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import Link from 'next/link';
import { AlertTriangle, X, ChevronRight } from 'lucide-react';
import { useApp } from '@/context/AppContext';
import BottomSheet from '@/components/BottomSheet';
import { getStaffingData } from '@/lib/reads';
import { groupRecs } from '@/lib/staffing';
import { buildDiagnosis } from '@/lib/laborOutlook';
import { DOW, DOW_ORDER, pct, man, staffTxt, daysLabel } from '@/lib/staffingText';

const QUIET_KEY = 'counter:laborAlert:quietUntil'; // 이 시각(ms)까지는 조회도, 팝업도 하지 않는다
const LIST_LIMIT = 4;
const DANGER = '#c52f3e', SAVE = '#00876c';

// 오늘의 안내(WelcomeModal — 공지·체크리스트)가 떠 있는지. 떠 있는 동안은 기다렸다가 그 창이 닫힌 뒤에 보인다
function subscribeWelcome(onChange) {
  const mo = new MutationObserver(onChange);
  mo.observe(document.body, { attributes: true, attributeFilter: ['data-welcome-open'] });
  return () => mo.disconnect();
}
const isWelcomeOpen = () => document.body.dataset.welcomeOpen === '1';

// 다음 영업일 시작(06시)
function nextBusinessDay() {
  const d = new Date();
  if (d.getHours() >= 6) d.setDate(d.getDate() + 1);
  d.setHours(6, 0, 0, 0);
  return d.getTime();
}

function Outlook({ store, dx, m }) {
  const groups = groupRecs(m.trims).slice(0, LIST_LIMIT);
  const moreSales = m.labor.total / m.ceiling - m.sales.total; // 상한에 맞추려면 더 나와야 하는 매출
  const dowRows = DOW_ORDER.map((d) => {
    const sales = dx.dowSales[d], labor = dx.r ? dx.r.byDow[d].laborCost : null;
    return { d, sales, labor, ratio: labor != null && sales > 0 ? labor / sales : null };
  });
  const barMax = Math.max(m.ceiling * 1.25, ...dowRows.map((x) => x.ratio ?? 0));
  const w = (v) => `${Math.min(100, (v / barMax) * 100)}%`;
  // 그 묶음 시간대의 평균 주문량과 1명 처리량 — 왜 줄여도 되는지의 근거
  const basis = (g) => {
    const cells = dx.r.slots.filter((s) => g.days.includes(s.dow) && s.hour >= g.fromHour && s.hour < g.toHour);
    if (!cells.length) return null;
    return { items: cells.reduce((t, s) => t + s.avgItems, 0) / cells.length, cap: dx.r.capacity[cells[0].daypart] };
  };

  return (
    <section>
      <div className="text-secondary" style={{ fontSize: 13, fontWeight: 600 }}>{store} · {m.label} 전망</div>

      <div className="stf-flow" style={{ marginTop: 10 }}>
        <div style={{ minWidth: 0 }}>
          <div className="text-secondary" style={{ fontSize: 12, fontWeight: 600 }}>이대로 가면</div>
          <div className="num stf-big" style={{ color: DANGER }}>{pct(m.ratio)}</div>
        </div>
        {m.saving > 0 && (
          <>
            <ChevronRight size={18} className="stf-flow-arrow" aria-hidden="true" />
            <div style={{ minWidth: 0 }}>
              <div className="text-secondary" style={{ fontSize: 12, fontWeight: 600 }}>겹침 줄이면</div>
              <div className="num stf-big" style={{ color: SAVE }}>{pct(m.trimmedRatio)}</div>
            </div>
          </>
        )}
        <div style={{ minWidth: 0 }}>
          <div className="text-secondary" style={{ fontSize: 12, fontWeight: 600 }}>상한</div>
          <div className="num stf-big" style={{ color: 'var(--text-muted)' }}>{pct(m.ceiling)}</div>
        </div>
      </div>

      <ul className="num" style={{ listStyle: 'none', margin: '12px 0 0', padding: '12px 14px', borderRadius: 12, background: 'var(--surface-soft)', fontSize: 13, lineHeight: 1.7 }}>
        <li>예상 매출 <strong>{man(m.sales.total)}</strong>{m.sales.actual > 0 ? ` — 지금까지 ${man(m.sales.actual)} + 남은 ${m.daysLeft}일은 요일 평균` : ' — 요일 평균 기준'}</li>
        <li>예상 인건비 <strong>{man(m.labor.total)}</strong> — 근무표 기준, 주휴{dx.r && dx.loadFactor > 1 ? '·야간' : ''} 포함{m.unscheduledDays > 0 ? ` (근무표 없는 ${m.unscheduledDays}일은 최근 평균)` : ''}</li>
        <li style={{ fontWeight: 700 }}>상한에 맞추려면 인건비 −{man(m.excess)} 또는 매출 +{man(moreSales)}</li>
      </ul>

      <h3 style={{ fontSize: 14, fontWeight: 700, marginTop: 18 }}>남은 근무표에서 줄일 수 있는 시간</h3>
      {groups.length > 0 ? (
        <>
          <ul style={{ listStyle: 'none', margin: '6px 0 0', padding: 0 }}>
            {groups.map((g) => {
              const b = basis(g);
              return (
                <li key={`${g.days.join('')}|${g.fromHour}|${g.to}`} style={{ padding: '9px 0', borderTop: '1px solid var(--border)', fontSize: 13 }}>
                  <div style={{ display: 'flex', alignItems: 'baseline', gap: 8 }}>
                    <strong style={{ minWidth: 44 }}>{daysLabel(g.days)}</strong>
                    <span className="num" style={{ flex: 1 }}>{g.fromHour}~{g.toHour}시 · {g.to}명으로</span>
                    <span className="num" style={{ fontWeight: 700, color: SAVE }}>−{man(-g.weeklyDelta)}</span>
                  </div>
                  {b && <div className="text-muted num" style={{ fontSize: 12, marginTop: 2 }}>이 시간 주문은 시간당 평균 {staffTxt(b.items)}잔 · 1명이 {staffTxt(b.cap)}잔까지 받아요</div>}
                </li>
              );
            })}
          </ul>
          <p className="num" style={{ fontSize: 13, fontWeight: 700, marginTop: 8, color: SAVE }}>
            겹치는 시간을 모두 줄이면 −{man(m.saving)} → 예상 {pct(m.trimmedRatio)}
            {m.trimmedRatio > m.ceiling ? ` (상한까지 ${((m.trimmedRatio - m.ceiling) * 100).toFixed(1)}%p 남음)` : ''}
          </p>
        </>
      ) : (
        <p className="text-secondary" style={{ fontSize: 13, marginTop: 6 }}>
          {dx.insufficient
            ? '근무표가 3주 이상 쌓이면 시간대별로 줄일 곳을 찾아 드려요. 지금은 아래 요일별 매출을 참고해 주세요.'
            : '주문량에 비해 인원이 겹치는 시간은 찾지 못했어요. 아래에서 매출 대비 인건비가 높은 요일의 근무 시간을 살펴봐 주세요.'}
        </p>
      )}

      <h3 style={{ fontSize: 14, fontWeight: 700, marginTop: 18 }}>근거 · 요일별 하루 평균 <span className="text-muted" style={{ fontSize: 12, fontWeight: 500 }}>최근 {dx.cover.weeksTotal}주</span></h3>
      <ul style={{ listStyle: 'none', margin: '10px 0 0', padding: 0, display: 'grid', gap: 9 }}>
        {dowRows.map((x) => {
          const over = x.ratio != null && x.ratio > m.ceiling;
          return (
            <li key={x.d} style={{ display: 'grid', gridTemplateColumns: '18px minmax(0, 1fr) 142px 46px', alignItems: 'center', gap: 10, fontSize: 13 }}>
              <span style={{ fontWeight: 700 }}>{DOW[x.d]}</span>
              <div style={{ position: 'relative', height: 8, borderRadius: 999, background: 'var(--surface-soft)', overflow: 'hidden' }} aria-hidden="true">
                {x.ratio != null && <div style={{ position: 'absolute', inset: '0 auto 0 0', width: w(x.ratio), background: over ? 'var(--danger)' : 'var(--border-strong)' }} />}
                <div style={{ position: 'absolute', top: 0, bottom: 0, left: w(m.ceiling), width: 2, marginLeft: -1, background: 'var(--text)' }} />
              </div>
              <span className="text-muted num" style={{ fontSize: 11, textAlign: 'right', whiteSpace: 'nowrap' }}>매출 {man(x.sales)}{x.labor != null ? ` · 인건비 ${man(x.labor)}` : ''}</span>
              <span className="num" style={{ fontWeight: 800, textAlign: 'right', color: over ? DANGER : 'var(--text)' }}>{pct(x.ratio)}</span>
            </li>
          );
        })}
      </ul>
      <p className="text-muted" style={{ fontSize: 12, marginTop: 6 }}>세로선이 상한 {pct(m.ceiling)}예요.</p>

      {dx.assumedWageUsers > 0 && <p className="text-muted" style={{ fontSize: 12, marginTop: 10 }}>시급이 입력되지 않은 {dx.assumedWageUsers}명은 최저시급으로 계산했어요. 직원관리에서 시급을 넣어 주세요.</p>}
    </section>
  );
}

export default function LaborAlert() {
  const { profile, memberships } = useApp();
  const canView = profile?.is_super_admin === true || profile?.is_executive === true || memberships.some((m) => m.workplaces?.name === '본사');
  const stores = useMemo(() => memberships.filter((m) => m.workplaces?.name && m.workplaces.name !== '본사').map((m) => ({ id: m.workplace_id, name: m.workplaces.name })), [memberships]);
  const [alerts, setAlerts] = useState([]);
  const welcomeOpen = useSyncExternalStore(subscribeWelcome, isWelcomeOpen, () => false);

  useEffect(() => {
    if (!canView || stores.length === 0) return undefined;
    if (Number(window.localStorage.getItem(QUIET_KEY)) > Date.now()) return undefined;
    let alive = true;
    Promise.all(stores.map((s) => getStaffingData({ workplaceId: s.id }).catch(() => null))).then((list) => {
      if (!alive) return;
      const found = [];
      list.forEach((D, i) => {
        if (!D?.ok) return;
        const dx = buildDiagnosis(D);
        // 이번 달, 그리고 근무표가 들어온 다음 달만 (근무표 없는 다음 달은 지난 패턴을 되풀이한 숫자일 뿐이라 알리지 않는다)
        dx.months.forEach((m, idx) => { if (m.ratio != null && m.ratio > m.ceiling && (idx === 0 || m.planned.length > 0)) found.push({ store: stores[i].name, dx, m }); });
      });
      if (found.length > 0) setAlerts(found);
      else if (list.every((D) => D?.ok)) window.localStorage.setItem(QUIET_KEY, String(nextBusinessDay())); // 오늘은 다시 조회하지 않는다
    });
    return () => { alive = false; };
  }, [canView, stores]);

  if (alerts.length === 0 || welcomeOpen) return null;
  const close = (until) => { window.localStorage.setItem(QUIET_KEY, String(until)); setAlerts([]); };
  const closeToday = () => close(nextBusinessDay());

  return (
    <BottomSheet onClose={closeToday} maxWidth={560}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 14 }}>
        <div style={{ width: 32, height: 32, borderRadius: 10, background: 'var(--danger-soft)', color: 'var(--danger)', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
          <AlertTriangle size={18} />
        </div>
        <h2 className="h3" style={{ flex: 1 }}>인건비가 매출의 {pct(alerts[0].m.ceiling).replace('.0', '')}를 넘을 것 같아요</h2>
        <button onClick={closeToday} className="btn btn-ghost btn-icon" aria-label="닫기"><X size={18} /></button>
      </div>

      <div style={{ display: 'grid', gap: 24 }}>
        {alerts.map((a) => <Outlook key={`${a.store}|${a.m.label}`} {...a} />)}
      </div>

      <p className="text-muted" style={{ fontSize: 12, marginTop: 16, lineHeight: 1.6 }}>
        예상이라 실제와 다를 수 있어요. 인건비는 근무표대로 일했을 때의 금액이고, 급여는 출퇴근 기록으로 월 마감에서 확정됩니다.
      </p>
      <div style={{ display: 'grid', gap: 8, marginTop: 14 }}>
        <Link href="/staffing" className="btn btn-primary btn-block" onClick={closeToday}>인력 배치에서 자세히 보기</Link>
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
          <button type="button" className="btn btn-outline" onClick={() => close(Date.now() + 7 * 86400e3)}>7일간 보지 않기</button>
          <button type="button" className="btn btn-outline" onClick={closeToday}>닫기</button>
        </div>
      </div>
    </BottomSheet>
  );
}
