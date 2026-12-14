// src/app/api/pos/toss/sync/route.js
import { NextResponse } from 'next/server';
import crypto from 'crypto';
import { createClient } from '@supabase/supabase-js';
import { fetchOrders, fetchCatalogItems } from '@/lib/server/tossPlace';
import { mapOrder } from '@/lib/posOrderMap';
import { groupByItemCount } from '@/lib/posSyncHelpers';
import { planLiquorLinks, DEFAULT_BOTTLE_ML } from '@/lib/posLiquorLinks';

// ─────────────────────────────────────────────────────────────────────────
// 토스 POS 주문 폴링 — Supabase pg_cron 이 10분마다(최근 90분) / 매일 04:00 KST(최근 48h) 호출.
// 백필은 from/to 를 직접 넣어 수동 호출.
// 창이 24시간 이상이면(매일 호출·백필) 토스 등록 주류를 재고 품목·소요량 연결에 맞춘다.
//   POST { merchantId?, from?, to?, hours? }   헤더 x-sync-secret: POS_SYNC_SECRET
// ─────────────────────────────────────────────────────────────────────────

const DEFAULT_HOURS = 1.5;
const CHUNK = 100; // .in(ids) URL 길이(~4KB) 여유
const CATALOG_MIN_WINDOW_MS = 24 * 3600_000;

function getServiceClient() {
  return createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL,
    process.env.SUPABASE_SERVICE_ROLE_KEY,
    { auth: { autoRefreshToken: false, persistSession: false } }
  );
}

// 한국시간 기준 'YYYY-MM-DD'
function kstDate(d) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Seoul' }).format(d);
}

// 길이가 달라도 상수 시간에 비교
function secretMatches(given, expected) {
  if (typeof given !== 'string') return false;
  const a = crypto.createHash('sha256').update(given).digest();
  const b = crypto.createHash('sha256').update(expected).digest();
  return crypto.timingSafeEqual(a, b);
}

function resolveWindow({ from, to, hours }) {
  const toD = to ? new Date(to) : new Date();
  const fromD = from ? new Date(from) : new Date(toD.getTime() - (Number(hours) || DEFAULT_HOURS) * 3600_000);
  if (Number.isNaN(fromD.getTime()) || Number.isNaN(toD.getTime()) || fromD >= toD) {
    throw new Error('invalid window');
  }
  return { from: fromD, to: toD };
}

// 같은 주문이 여러 페이지에 걸쳐 두 번 오면 updatedAt 이 늦은 것만 남긴다
function dedupe(orders) {
  const m = new Map();
  for (const o of orders) {
    const prev = m.get(String(o.id));
    if (!prev || new Date(o.updatedAt ?? 0) >= new Date(prev.updatedAt ?? 0)) m.set(String(o.id), o);
  }
  return [...m.values()];
}

// PostgREST 1000행 제한을 넘어 끝까지 읽는다
async function selectAll(build) {
  const all = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await build().range(from, from + 999);
    if (error) throw new Error(error.message);
    all.push(...data);
    if (data.length < 1000) return all;
  }
}

// 토스에 등록된 위스키·스피리츠 중 아직 연결이 없는 상품을 재고 품목에 연결 (없는 품목은 0병으로 생성).
// 이미 있는 연결·품목은 건드리지 않는다.
async function alignLiquor(svc, wp) {
  const catalog = (await fetchCatalogItems({ merchantId: wp.pos_store_code }))
    .map((c) => ({ title: c.title, category: c.category?.title ?? null }));
  const [items, links] = await Promise.all([
    selectAll(() => svc.from('inventory_items').select('id, name, category, archived, usage_unit, usage_per_unit').eq('workplace_id', wp.id).order('id')),
    selectAll(() => svc.from('pos_product_usage').select('item_title, inventory_item_id').eq('workplace_id', wp.id).order('id')),
  ]);
  let created = 0, linked = 0;
  for (const g of planLiquorLinks({ catalog, items, links })) {
    let itemId = g.itemId;
    if (!itemId) {
      const { data, error } = await svc.from('inventory_items').insert({
        workplace_id: wp.id, name: g.name, category: '주류', unit: '병', current_qty: 0, min_qty: 0,
        usage_unit: 'ml', usage_per_unit: DEFAULT_BOTTLE_ML, supply_type: 'purchase',
        notes: '토스 등록 품목 기준으로 생성 — 남은 양 실사 필요',
      }).select('id').single();
      if (error) throw new Error(`inventory_items insert: ${error.message}`);
      itemId = data.id;
      created++;
    }
    const { error } = await svc.from('pos_product_usage')
      .upsert(g.links.map((l) => ({ ...l, workplace_id: wp.id, inventory_item_id: itemId })), { onConflict: 'inventory_item_id,item_title', ignoreDuplicates: true });
    if (error) throw new Error(`pos_product_usage insert: ${error.message}`);
    linked += g.links.length;
  }
  return { created, linked };
}

async function syncWorkplace(svc, wp, window) {
  const { data: log, error: logErr } = await svc.from('pos_sync_log')
    .insert({ workplace_id: wp.id, window_from: window.from.toISOString(), window_to: window.to.toISOString() })
    .select('id').single();
  if (logErr || !log) {
    const message = `pos_sync_log insert: ${logErr?.message ?? 'no row'}`;
    console.error('toss sync error', wp.pos_store_code, message);
    return { merchantId: wp.pos_store_code, workplaceId: wp.id, fetched: 0, upserted: 0, error: message };
  }

  let fetched = 0, upserted = 0, filledDays = 0, deducted = 0, liquor = null;
  try {
    const orders = dedupe(await fetchOrders({ merchantId: wp.pos_store_code, from: window.from, to: window.to }));
    fetched = orders.length;
    const mapped = orders.map((o) => mapOrder(o, { workplaceId: wp.id, merchantId: wp.pos_store_code }));
    const syncedAt = new Date().toISOString();

    for (let i = 0; i < mapped.length; i += CHUNK) {
      const chunk = mapped.slice(i, i + CHUNK);
      const { data: rows, error: e1 } = await svc.from('pos_orders')
        .upsert(chunk.map((m) => ({ ...m.order, synced_at: syncedAt })), { onConflict: 'workplace_id,external_id' })
        .select('id, external_id');
      if (e1) throw new Error(`pos_orders upsert: ${e1.message}`);
      const idByExt = new Map(rows.map((r) => [r.external_id, r.id]));

      // 라인아이템 교체: (order_id, line_no) upsert 후 줄어든 꼬리만 삭제.
      // delete→insert 와 달리 겹치는 실행·중단 시에도 아이템이 비는 구간이 없다.
      const items = chunk.flatMap((m) => m.items.map((it) => ({ ...it, order_id: idByExt.get(m.order.external_id) })));
      if (items.length) {
        const { error: e2 } = await svc.from('pos_order_items').upsert(items, { onConflict: 'order_id,line_no' });
        if (e2) throw new Error(`pos_order_items upsert: ${e2.message}`);
      }
      const groups = groupByItemCount(chunk.map((m) => ({ orderId: idByExt.get(m.order.external_id), count: m.items.length })));
      for (const g of groups) {
        const { error: e3 } = await svc.from('pos_order_items').delete().in('order_id', g.orderIds).gte('line_no', g.count);
        if (e3) throw new Error(`pos_order_items tail delete: ${e3.message}`);
      }
      upserted += rows.length;
    }

    // 창에 걸친 날짜의 일 매출(sales_daily)을 다시 채움 — 수기 입력·마감 월은 함수가 건너뜀
    const { data: filled, error: e4 } = await svc.rpc('pos_fill_sales_daily', {
      p_workplace_id: wp.id,
      p_from: kstDate(new Date(window.from.getTime() - 86400_000)),
      p_to: kstDate(window.to),
    });
    if (e4) throw new Error(`pos_fill_sales_daily: ${e4.message}`);
    filledDays = Number(filled) || 0;

    // 새로 등록된 술을 차감 전에 연결 — 실패해도 주문 동기화·차감은 계속한다
    if (window.to - window.from >= CATALOG_MIN_WINDOW_MS) {
      try {
        liquor = await alignLiquor(svc, wp);
      } catch (err) {
        liquor = { error: String(err?.message ?? err).slice(0, 300) };
        console.error('toss liquor align error', wp.pos_store_code, liquor.error);
      }
    }

    // 판매량 × 소요량 → 재고 자동 차감 (workplaces.pos_deduct_from 이후 날짜만, 차액만 반영)
    const { data: ded, error: e5 } = await svc.rpc('pos_apply_usage_deductions', {
      p_workplace_id: wp.id,
      p_from: kstDate(new Date(window.from.getTime() - 86400_000)),
      p_to: kstDate(window.to),
    });
    if (e5) throw new Error(`pos_apply_usage_deductions: ${e5.message}`);
    deducted = Number(ded) || 0;

    await svc.from('pos_sync_log').update({ finished_at: new Date().toISOString(), fetched_count: fetched, upserted_count: upserted }).eq('id', log.id);
    return { merchantId: wp.pos_store_code, workplaceId: wp.id, fetched, upserted, filledDays, deducted, liquor, error: null };
  } catch (err) {
    const message = String(err?.message ?? err).slice(0, 500);
    console.error('toss sync error', wp.pos_store_code, message);
    await svc.from('pos_sync_log').update({ finished_at: new Date().toISOString(), fetched_count: fetched, upserted_count: upserted, error: message }).eq('id', log.id);
    return { merchantId: wp.pos_store_code, workplaceId: wp.id, fetched, upserted, filledDays, deducted, liquor, error: message };
  }
}

export async function POST(request) {
  const secret = process.env.POS_SYNC_SECRET;
  if (!secret || !secretMatches(request.headers.get('x-sync-secret'), secret)) {
    return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  }
  if (!process.env.NEXT_PUBLIC_SUPABASE_URL || !process.env.SUPABASE_SERVICE_ROLE_KEY) {
    return NextResponse.json({ error: 'server_misconfigured' }, { status: 500 });
  }

  let body = {};
  try { body = await request.json(); } catch { body = {}; }

  let window;
  try { window = resolveWindow(body); } catch { return NextResponse.json({ error: 'invalid_window' }, { status: 400 }); }

  const svc = getServiceClient();
  let q = svc.from('workplaces').select('id, pos_store_code').eq('pos_provider', 'toss').not('pos_store_code', 'is', null);
  if (body.merchantId) q = q.eq('pos_store_code', String(body.merchantId));
  const { data: wps, error } = await q;
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  if (!wps?.length) return NextResponse.json({ ok: true, results: [], note: 'no toss workplaces' });

  const results = [];
  for (const wp of wps) results.push(await syncWorkplace(svc, wp, window));

  return NextResponse.json({ ok: results.every((r) => !r.error), window: { from: window.from, to: window.to }, results });
}
