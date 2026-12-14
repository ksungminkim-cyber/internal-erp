// src/lib/posLiquorLinks.test.js
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseLiquorTitle, planLiquorLinks } from './posLiquorLinks.js';

const MALT = '위스키 (싱글몰트)';
const TASTING = '위스키(테이스팅 및  위크)';
const item = (id, name, extra = {}) => ({ id, name, category: '주류', archived: false, usage_unit: 'ml', usage_per_unit: 700, ...extra });

test('상품명: 싱글·더블·바틀', () => {
  assert.deepEqual(parseLiquorTitle('맥켈란 12년', MALT), { base: '맥켈란 12년', kind: 'single' });
  assert.deepEqual(parseLiquorTitle('맥켈란 12년 더블', MALT), { base: '맥켈란 12년', kind: 'double' });
  assert.deepEqual(parseLiquorTitle('맥켈란 12년 바틀', MALT), { base: '맥켈란 12년', kind: 'bottle' });
});

test('상품명: 띄어쓰기 없는 접미어, 이름 안의 더블', () => {
  assert.deepEqual(parseLiquorTitle('헤네시vsop더블', '스피리츠'), { base: '헤네시vsop', kind: 'double' });
  assert.deepEqual(parseLiquorTitle('몽키47바틀', '스피리츠'), { base: '몽키47', kind: 'bottle' });
  assert.deepEqual(parseLiquorTitle('조니워커 더블블랙', '위스키 (블렌디드)'), { base: '조니워커 더블블랙', kind: 'single' });
  assert.deepEqual(parseLiquorTitle('조니워커 더블블랙 더블', '위스키 (블렌디드)'), { base: '조니워커 더블블랙', kind: 'double' });
});

test('상품명: (할인) 은 싱글 한 잔', () => {
  assert.deepEqual(parseLiquorTitle('맥켈란 15년(할인)', TASTING), { base: '맥켈란 15년', kind: 'single' });
});

test('상품명: 주류가 아니거나 병 하나에서 나가지 않는 상품은 대상 아님', () => {
  assert.equal(parseLiquorTitle('모히또', '칵테일'), null);
  assert.equal(parseLiquorTitle('아메리카노 ICE', '커피'), null);
  assert.equal(parseLiquorTitle('킵차지', MALT), null);
  assert.equal(parseLiquorTitle('발베니 테이스팅', TASTING), null);
  assert.equal(parseLiquorTitle('밍글', TASTING), null);
  assert.equal(parseLiquorTitle('맥켈란 12년', null), null);
});

test('새 술: 품목을 만들고 싱글 30ml·더블 60ml·바틀 한 병으로 연결', () => {
  const plan = planLiquorLinks({
    catalog: [
      { title: '오반 14년', category: MALT },
      { title: '오반 14년 더블', category: MALT },
      { title: '오반 14년 바틀', category: MALT },
    ],
    items: [], links: [],
  });
  assert.deepEqual(plan, [{
    itemId: null, name: '오반 14년',
    links: [
      { item_title: '오반 14년', qty_per_unit: 0.042857 },
      { item_title: '오반 14년 더블', qty_per_unit: 0.085714 },
      { item_title: '오반 14년 바틀', qty_per_unit: 1 },
    ],
  }]);
});

test('이미 전부 연결된 술은 건드리지 않는다', () => {
  const plan = planLiquorLinks({
    catalog: [{ title: '오반 14년', category: MALT }, { title: '오반 14년 더블', category: MALT }],
    items: [item('i1', '오반 14년')],
    links: [{ item_title: '오반 14년', inventory_item_id: 'i1' }, { item_title: '오반 14년 더블', inventory_item_id: 'i1' }],
  });
  assert.deepEqual(plan, []);
});

test('이름이 다른 기존 품목: 같은 술의 기존 연결을 따라간다', () => {
  const plan = planLiquorLinks({
    catalog: [{ title: '맥켈란 12년', category: MALT }, { title: '맥켈란 12년 더블', category: MALT }],
    items: [item('i1', '맥켈란 셰리 오크 12년')],
    links: [{ item_title: '맥켈란 12년', inventory_item_id: 'i1' }],
  });
  assert.deepEqual(plan, [{ itemId: 'i1', name: '맥켈란 12년', links: [{ item_title: '맥켈란 12년 더블', qty_per_unit: 0.085714 }] }]);
});

test('연결은 없지만 이름이 같은 주류 품목이 있으면 그 품목에 연결 (띄어쓰기 무시)', () => {
  const plan = planLiquorLinks({
    catalog: [{ title: '글렌모렌지  인피니타 더블', category: MALT }],
    items: [item('i1', '글렌모렌지 인피니타'), item('x', '글렌모렌지 인피니타', { category: '식자재' })],
    links: [],
  });
  assert.deepEqual(plan, [{ itemId: 'i1', name: '글렌모렌지 인피니타', links: [{ item_title: '글렌모렌지  인피니타 더블', qty_per_unit: 0.085714 }] }]);
});

test('보관(숨김) 처리한 품목은 이름으로 찾지 않는다', () => {
  const plan = planLiquorLinks({
    catalog: [{ title: '오반 14년', category: MALT }],
    items: [item('old', '오반 14년', { archived: true })],
    links: [],
  });
  assert.equal(plan[0].itemId, null);
});

test('병 용량이 다른 품목은 그 용량으로 환산', () => {
  const plan = planLiquorLinks({
    catalog: [{ title: '메이커스 마크', category: '위스키 (버번)' }, { title: '메이커스 마크 바틀', category: '위스키 (버번)' }],
    items: [item('i1', '메이커스 마크', { usage_per_unit: 750 })],
    links: [],
  });
  assert.deepEqual(plan[0].links, [
    { item_title: '메이커스 마크', qty_per_unit: 0.04 },
    { item_title: '메이커스 마크 바틀', qty_per_unit: 1 },
  ]);
});

test('(할인) 상품은 같은 술 품목에 싱글로 연결', () => {
  const plan = planLiquorLinks({
    catalog: [{ title: '벤로막15년(할인)', category: TASTING }, { title: '벤로막 15년', category: MALT }],
    items: [item('i1', '벤로막 15년')],
    links: [{ item_title: '벤로막 15년', inventory_item_id: 'i1' }],
  });
  assert.deepEqual(plan, [{ itemId: 'i1', name: '벤로막 15년', links: [{ item_title: '벤로막15년(할인)', qty_per_unit: 0.042857 }] }]);
});

test('새 품목 이름은 (할인) 이 아니라 싱글 상품명에서 가져온다', () => {
  const plan = planLiquorLinks({
    catalog: [{ title: '달위니15년(할인)', category: TASTING }, { title: '달위니 15년 더블', category: MALT }, { title: '달위니 15년', category: MALT }],
    items: [], links: [],
  });
  assert.equal(plan.length, 1);
  assert.equal(plan[0].name, '달위니 15년');
  assert.equal(plan[0].links.length, 3);
});

test('다른 품목에 이미 연결된 상품명은 다시 연결하지 않는다', () => {
  const plan = planLiquorLinks({
    catalog: [{ title: '데낄라', category: '스피리츠' }],
    items: [item('i1', '실버 테킬라')],
    links: [{ item_title: '데낄라', inventory_item_id: 'i1' }],
  });
  assert.deepEqual(plan, []);
});

test('같은 상품명이 카탈로그에 두 번 있어도 연결은 한 번', () => {
  const plan = planLiquorLinks({
    catalog: [{ title: '오반 14년', category: MALT }, { title: '오반 14년', category: MALT }],
    items: [], links: [],
  });
  assert.equal(plan[0].links.length, 1);
});
