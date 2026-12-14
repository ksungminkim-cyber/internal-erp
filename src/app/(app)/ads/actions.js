'use server';

import { getServiceClient, getActor } from '@/lib/server/guard';
import { fetchAdsLive, invalidateAdsLive } from '@/lib/server/adsLive';
import { runAdOp } from '@/lib/server/adsOps';
import { karrotRebase } from '@/lib/adsInsights';

// 대표 전용: 어느 매장이든 role='owner' 이거나 super_admin / 임원. 본사 일반 직원·매니저는 제외.
async function isOwner(svc, userId) {
  const [{ data: prof }, { data: mems }] = await Promise.all([
    svc.from('profiles').select('is_super_admin, is_executive').eq('user_id', userId).maybeSingle(),
    svc.from('memberships').select('role').eq('user_id', userId).eq('active', true),
  ]);
  return prof?.is_super_admin === true || prof?.is_executive === true || (mems ?? []).some((m) => m.role === 'owner');
}

export async function getAdDashboard() {
  const user = await getActor();
  if (!user) return { ok: false, error: '로그인이 필요합니다.' };
  const svc = getServiceClient();
  if (!(await isOwner(svc, user.id))) return { ok: false, error: '권한이 없습니다.', forbidden: true };
  const { data, error } = await svc.from('ad_dashboard')
    .select('data, closed_date, built_at, updated_at')
    .eq('id', 'nocturne')
    .maybeSingle();
  if (error) return { ok: false, error: error.message };
  if (!data?.data) return { ok: true, data: null };
  return { ok: true, data: data.data, closed: data.closed_date, built: data.built_at, updated: data.updated_at };
}

// 오늘 실시간: 네이버·구글·메타 광고 API를 직접 조회 (5분 캐시). 당근은 오늘 수치 없음.
// force: 새로고침 버튼 — 캐시를 건너뛰고 지금 수치를 다시 받는다
export async function getAdLive({ force = false } = {}) {
  const user = await getActor();
  if (!user) return { ok: false, error: '로그인이 필요합니다.' };
  const svc = getServiceClient();
  if (!(await isOwner(svc, user.id))) return { ok: false, error: '권한이 없습니다.', forbidden: true };
  try {
    return { ok: true, live: await fetchAdsLive({ force: force === true }) };
  } catch (e) {
    return { ok: false, error: e.message };
  }
}

// 해석 카드의 버튼: 광고 설정을 실제로 바꾼다 (대표 전용). 결과는 ad_actions 에 남긴다 (표가 없으면 기록만 건너뜀).
export async function runAdAction({ ch, kind, label, args }) {
  const user = await getActor();
  if (!user) return { ok: false, error: '로그인이 필요합니다.' };
  const svc = getServiceClient();
  if (!(await isOwner(svc, user.id))) return { ok: false, error: '권한이 없습니다.', forbidden: true };
  let ok = true, result;
  try { result = await runAdOp(kind, args || {}); invalidateAdsLive(); } catch (e) { ok = false; result = e.message; }
  await svc.from('ad_actions').insert({ user_id: user.id, ch, kind, label, args: args || {}, ok, result }).then(() => {}, () => {});
  return ok ? { ok: true, result } : { ok: false, error: result };
}

// 당근 충전 후 잔액 입력 (대표 전용): 당근은 잔액 조회 API가 없어, 광고 화면에서 본 실제 잔액을 넣으면 그 값을 기준으로 다시 추정한다
export async function setKarrotBalance({ balance }) {
  const user = await getActor();
  if (!user) return { ok: false, error: '로그인이 필요합니다.' };
  const svc = getServiceClient();
  if (!(await isOwner(svc, user.id))) return { ok: false, error: '권한이 없습니다.', forbidden: true };
  const real = Number(balance);
  if (!Number.isInteger(real) || real < 0 || real > 100000000) return { ok: false, error: '잔액을 원 단위 숫자로 넣어 주세요.' };
  let live;
  try { live = await fetchAdsLive({ force: true }); } catch (e) { return { ok: false, error: e.message }; }
  if (!live.karrot) return { ok: false, error: `당근 오늘 지출을 읽지 못했습니다: ${live.errors?.karrot || '알 수 없음'}` };
  const { data: row, error } = await svc.from('ad_dashboard').select('data').eq('id', 'nocturne').maybeSingle();
  if (error || !row?.data) return { ok: false, error: error?.message || '마감 데이터가 없습니다.' };
  const D = row.data;
  const kf = (D.funding || []).find((x) => x.ch === 'karrot');
  if (!kf) return { ok: false, error: '당근 잔액 항목이 없습니다.' };
  const { base, asOf } = karrotRebase(real, live.karrot.cost, live.d);
  Object.assign(kf, { base, asOf, balance: base, checked: live.d, daysLeft: kf.avg > 0 ? +(base / kf.avg).toFixed(1) : null });
  const { error: e2 } = await svc.from('ad_dashboard').update({ data: D, updated_at: new Date().toISOString() }).eq('id', 'nocturne');
  const ok = !e2, result = ok ? `당근 잔액을 ${real.toLocaleString('ko-KR')}원으로 맞췄습니다.` : e2.message;
  await svc.from('ad_actions').insert({ user_id: user.id, ch: '당근', kind: 'karrot.balance', label: '충전 후 잔액 입력', args: { balance: real }, ok, result }).then(() => {}, () => {});
  return ok ? { ok: true, result } : { ok: false, error: result };
}

// 광고 → 매출: 녹턴 POS 일매출(낮=19시 전, 바=19시 이후). 10분 캐시. 클라이언트가 adsSales 로 광고비와 맞춰 본다.
let salesCache = null;
export async function getAdSales() {
  const user = await getActor();
  if (!user) return { ok: false, error: '로그인이 필요합니다.' };
  const svc = getServiceClient();
  if (!(await isOwner(svc, user.id))) return { ok: false, error: '권한이 없습니다.', forbidden: true };
  if (salesCache && Date.now() - salesCache.at < 10 * 60 * 1000) return { ok: true, rev: salesCache.rev };
  const { data: wp } = await svc.from('workplaces').select('id').eq('name', '녹턴').maybeSingle();
  if (!wp) return { ok: false, error: '녹턴 매장을 찾지 못했습니다.' };
  const rev = {};
  for (let i = 0; ; i += 1000) {
    const { data, error } = await svc.from('pos_orders').select('completed_at, charge_total').eq('workplace_id', wp.id).eq('order_state', 'COMPLETED').not('completed_at', 'is', null).order('completed_at').range(i, i + 999);
    if (error) return { ok: false, error: error.message };
    for (const o of data) { const k = new Date(new Date(o.completed_at).getTime() + 9 * 3600e3); const d = k.toISOString().slice(0, 10); const r = (rev[d] ||= { day: 0, bar: 0 }); if (k.getUTCHours() >= 19) r.bar += +o.charge_total; else r.day += +o.charge_total; }
    if (data.length < 1000) break;
  }
  salesCache = { at: Date.now(), rev };
  return { ok: true, rev };
}

export async function getAdActions() {
  const user = await getActor();
  if (!user) return { ok: false, error: '로그인이 필요합니다.' };
  const svc = getServiceClient();
  if (!(await isOwner(svc, user.id))) return { ok: false, error: '권한이 없습니다.', forbidden: true };
  const { data, error } = await svc.from('ad_actions').select('id, at, ch, kind, label, ok, result').order('at', { ascending: false }).limit(10);
  if (error) return { ok: true, actions: [] }; // 표가 아직 없으면 빈 목록
  return { ok: true, actions: data || [] };
}
