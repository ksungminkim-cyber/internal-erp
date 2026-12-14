// src/lib/posLiquorLinks.js
// 토스 등록 주류(위스키·스피리츠) → 재고 품목 + 소요량 연결 계획. 순수 함수 (DB·네트워크 없음).
// 토스는 싱글·더블·바틀을 옵션이 아니라 별도 상품으로 둔다: "X" / "X 더블" / "X 바틀".
// 기준은 토스 등록 품목 — 없는 재고 품목은 만들고, 이미 있는 연결은 건드리지 않는다.

export const SINGLE_ML = 30;
export const DOUBLE_ML = 60;
export const DEFAULT_BOTTLE_ML = 700;

const tidy = (s) => String(s).replace(/\s+/g, ' ').trim();
const squash = (s) => String(s).replace(/\s+/g, '');

/**
 * 주류 상품명 → { base(술 이름), kind('single'|'double'|'bottle') }.
 * 병 하나에서 나가는 상품이 아니면 null (다른 카테고리, 킵차지, 테이스팅 세트).
 */
export function parseLiquorTitle(title, category) {
  const cat = tidy(category ?? '');
  if (!/^(위스키|스피리츠)/.test(cat)) return null;
  const t = tidy(title ?? '');
  if (!t || /킵\s*차지/.test(t)) return null;
  if (/\(할인\)$/.test(t)) return { base: tidy(t.replace(/\(할인\)$/, '')), kind: 'single' };
  if (/테이스팅/.test(cat)) return null;   // 여러 병에서 나가는 세트 — 사람이 직접 연결
  if (/더블$/.test(t)) return { base: tidy(t.replace(/더블$/, '')), kind: 'double' };
  if (/바틀$/.test(t)) return { base: tidy(t.replace(/바틀$/, '')), kind: 'bottle' };
  return { base: t, kind: 'single' };
}

/**
 * 아직 연결이 없는 주류 상품만 골라 술(병)별로 묶는다.
 * @param {{ catalog: {title, category}[], items: {id, name, category, archived, usage_unit, usage_per_unit}[],
 *           links: {item_title, inventory_item_id}[] }} p  items·links 는 그 매장 전체
 * @returns {{ itemId: string|null, name: string, links: {item_title, qty_per_unit}[] }[]}
 *          itemId 가 null 이면 name 으로 품목을 새로 만든다. qty_per_unit 은 세는 단위(병) 기준.
 */
export function planLiquorLinks({ catalog, items, links }) {
  const linkedTo = new Map((links ?? []).map((l) => [l.item_title, l.inventory_item_id]));
  const itemById = new Map((items ?? []).map((i) => [i.id, i]));
  const itemByName = new Map();
  for (const i of items ?? []) {
    if (!i.archived && i.category === '주류' && !itemByName.has(squash(i.name))) itemByName.set(squash(i.name), i);
  }

  const groups = new Map();   // squash(base) → { name, itemId, fresh: [{title, kind}] }
  const seen = new Set();
  for (const c of catalog ?? []) {
    const parsed = parseLiquorTitle(c.title, c.category);
    if (!parsed || seen.has(c.title)) continue;
    seen.add(c.title);
    const key = squash(parsed.base);
    if (!groups.has(key)) groups.set(key, { name: parsed.base, itemId: null, fresh: [] });
    const g = groups.get(key);
    if (parsed.kind === 'single' && !/\(할인\)$/.test(tidy(c.title))) g.name = parsed.base;   // 품목 이름은 싱글 상품명 그대로
    if (linkedTo.has(c.title)) g.itemId = g.itemId ?? linkedTo.get(c.title);
    else g.fresh.push({ title: c.title, kind: parsed.kind });
  }

  const plan = [];
  for (const [key, g] of groups) {
    if (!g.fresh.length) continue;
    const itemId = g.itemId ?? itemByName.get(key)?.id ?? null;
    const item = itemById.get(itemId);
    const bottleMl = item?.usage_unit === 'ml' && Number(item.usage_per_unit) > 0 ? Number(item.usage_per_unit) : DEFAULT_BOTTLE_ML;
    const ml = { single: SINGLE_ML, double: DOUBLE_ML, bottle: bottleMl };
    plan.push({
      itemId,
      name: g.name,
      links: g.fresh.map((f) => ({ item_title: f.title, qty_per_unit: Math.round((ml[f.kind] / bottleMl) * 1e6) / 1e6 })),
    });
  }
  return plan;
}
