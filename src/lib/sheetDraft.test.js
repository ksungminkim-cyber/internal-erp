// src/lib/sheetDraft.test.js
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { draftFromSheets } from './sheetDraft.js';

const CATEGORIES = ['식자재', '음료/시럽', '주류', '비품', '소모품', '수리/유지', '마케팅', '교육·복리', '전기', '수도', '가스', '통신', '임차료', '보험·세금', '기타'];
const draft = (fileName, sheets) => draftFromSheets({ fileName, sheets, categories: CATEGORIES });
const sum = (d) => d.items.reduce((s, it) => s + it.amount, 0);

test('단순 발주 목록: 줄마다 항목 하나, 합계 줄은 빼고 적힌 합계로 기억한다', () => {
  const d = draft('11월 4주차 발주서.xlsx', [{ sheet: '발주', data: [
    ['품목', '규격', '수량', '단가', '금액', '구매처'],
    ['서울우유', '1L', 24, 2450, 58800, '쿠팡'],
    ['휘핑크림', '1L', 6, 6900, 41400, '쿠팡'],
    ['종이컵 13oz', '1000개', 2, 38000, 76000, '쿠팡'],
    ['테이크아웃 홀더', '500개', 1, 21000, 21000, '쿠팡'],
    ['주방세제', '4L', 1, 9800, 9800, '쿠팡'],
    ['합계', null, null, null, 207000, null],
  ] }]);
  assert.equal(d.title, '11월 4주차 발주서');
  assert.deepEqual(d.items, [
    { description: '서울우유 1L 24개', category: '식자재', amount: 58800, vendor: '쿠팡' },
    { description: '휘핑크림 1L 6개', category: '식자재', amount: 41400, vendor: '쿠팡' },
    { description: '종이컵 13oz 1000개 2개', category: '소모품', amount: 76000, vendor: '쿠팡' },
    { description: '테이크아웃 홀더 500개', category: '소모품', amount: 21000, vendor: '쿠팡' },
    { description: '주방세제 4L', category: '소모품', amount: 9800, vendor: '쿠팡' },
  ]);
  assert.equal(d.statedTotal, 207000);
  assert.equal(sum(d), 207000);
  assert.equal(d.note, '');
  assert.equal(d.truncated, false);
});

test('거래명세서: 머리말을 건너뛰고, 공급가액+세액을 줄마다 더하고, 공급자를 거래처로 쓴다', () => {
  const d = draft('거래명세서_유타커피.xlsx', [{ sheet: 'Sheet1', data: [
    [null, '거 래 명 세 서'],
    ['거래일자', '2026-12-01', null, '공급자', '(주)유타커피로스터스'],
    ['공급받는자', '카페 녹턴', null, '사업자번호', '123-45-67890'],
    [],
    ['No', '품명', '규격', '수량', '단가', '공급가액', '세액'],
    [1, '유타 블렌드 원두', '1kg', 10, 28000, 280000, 28000],
    [2, '디카페인 원두', '1kg', 3, 32000, 96000, 9600],
    [3, '드립백 세트', '10입', 5, 9000, 45000, 4500],
    [null, null, null, null, '소계', 421000, 42100],
    [null, null, null, null, '합계금액', 463100, null],
    ['비고: 12/3 오전 배송 예정'],
  ] }]);
  assert.deepEqual(d.items, [
    { description: '유타 블렌드 원두 1kg 10개', category: '식자재', amount: 308000, vendor: '(주)유타커피로스터스' },
    { description: '디카페인 원두 1kg 3개', category: '식자재', amount: 105600, vendor: '(주)유타커피로스터스' },
    { description: '드립백 세트 10입 5개', category: '식자재', amount: 49500, vendor: '(주)유타커피로스터스' },
  ]);
  assert.equal(d.statedTotal, 463100);
  assert.equal(sum(d), 463100);
});

test('견적서: 아래에 한 번 적힌 부가세는 항목으로 더해 합계를 맞추고, 표가 없는 시트는 무시한다', () => {
  const d = draft('견적서 - 냉장 쇼케이스 수리.xlsx', [
    { sheet: '견적', data: [
      ['견 적 서'],
      ['수신: 나울', null, '공급자: 대한냉동설비'],
      ['품명', '수량', '단가', '금액'],
      ['쇼케이스 컴프레서 교체', 1, 320000, 320000],
      ['냉매 충전 (R134a)', 1, 60000, 60000],
      ['출장비', 1, 40000, 40000],
      [null, null, '공급가액', 420000],
      [null, null, '부가세(10%)', 42000],
      [null, null, '총 견적금액', 462000],
    ] },
    { sheet: '안내', data: [['견적 유효기간은 발행일로부터 14일입니다.']] },
  ]);
  assert.deepEqual(d.items, [
    { description: '쇼케이스 컴프레서 교체', category: '수리/유지', amount: 320000, vendor: '대한냉동설비' },
    { description: '냉매 충전 (R134a)', category: '수리/유지', amount: 60000, vendor: '대한냉동설비' },
    { description: '출장비', category: '수리/유지', amount: 40000, vendor: '대한냉동설비' },
    { description: '부가세', category: '수리/유지', amount: 42000, vendor: '대한냉동설비' },
  ]);
  assert.equal(d.statedTotal, 462000);
  assert.equal(sum(d), 462000);
  assert.equal(d.note, '');
});

test('표준 거래명세표 서식: 「품목 및 규격」 열, 「계」 줄, 표 위의 합계금액. 양쪽 상호가 다 있으면 거래처는 비워 둔다', () => {
  const d = draft('거래명세표.xlsx', [{ sheet: 'Sheet1', data: [
    ['거 래 명 세 표 (공급받는자 보관용)'],
    ['공급자', '등록번호', '123-45-67890', null, '공급받는자', '상호', '카페 녹턴'],
    [null, '상호', '(주)우유나라', '성명', '김철수'],
    ['합계금액', null, '일금 사십육만삼천백원정', null, '₩463,100'],
    ['월일', '품목 및 규격', '수량', '단가', '공급가액', '세액', '비고'],
    [new Date(Date.UTC(2026, 11, 1)), '우유 1L', 100, 2000, 200000, 20000, null],
    [new Date(Date.UTC(2026, 11, 1)), '생크림 500ml', 10, 22100, 221000, 22100, null],
    [null, '계', 110, null, 421000, 42100, null],
  ] }]);
  assert.deepEqual(d.items, [
    { description: '우유 1L 100개', category: '식자재', amount: 220000, vendor: '' },
    { description: '생크림 500ml 10개', category: '식자재', amount: 243100, vendor: '' },
  ]);
  assert.equal(d.statedTotal, 463100);
});

test('쇼핑몰 주문 내역: 상품명·옵션·수량·결제금액. 주문번호 같은 열은 품목으로 보지 않는다', () => {
  const d = draft('주문내역.xlsx', [{ sheet: 'orders', data: [
    ['상품주문번호', '주문일', '상품명', '옵션', '수량', '결제금액(원)'],
    ['2026120112345', new Date(Date.UTC(2026, 11, 1)), '친환경 종이빨대', '200개입', '3', '13,500'],
  ] }]);
  assert.deepEqual(d.items, [{ description: '친환경 종이빨대 200개입 3개', category: '소모품', amount: 13500, vendor: '' }]);
});

test('금액 열이 없으면 단가×수량으로, 글자로 적힌 금액(₩·쉼표·원)도 숫자로 읽는다', () => {
  const a = draft('a.xlsx', [{ sheet: 'S', data: [
    ['상품명', '수량', '단가'],
    ['바닐라 시럽 750ml', 3, '12,000원'],
    ['레몬', null, 8000],
  ] }]);
  assert.deepEqual(a.items.map((it) => [it.description, it.category, it.amount]), [
    ['바닐라 시럽 750ml 3개', '음료/시럽', 36000],
    ['레몬', '식자재', 8000],
  ]);
  const b = draft('b.xlsx', [{ sheet: 'S', data: [['품목', '금액'], ['냅킨', '₩ 15,400']] }]);
  assert.equal(b.items[0].amount, 15400);
});

test('세액 열과 합계 열이 같이 있으면 합계 열을 그대로 쓴다 (세액을 두 번 더하지 않는다)', () => {
  const d = draft('c.xlsx', [{ sheet: 'S', data: [
    ['품목', '수량', '단위', '공급가액', '세액', '합계'],
    ['생크림', 2, '박스', 50000, 5000, 55000],
    ['합계', null, null, 50000, 5000, 55000],
  ] }]);
  assert.deepEqual(d.items, [{ description: '생크림 2박스', category: '식자재', amount: 55000, vendor: '' }]);
  assert.equal(d.statedTotal, 55000);
});

test('금액이 없는 줄은 빼고 몇 줄인지 알려 준다. 분류를 모르면 기타', () => {
  const d = draft('d.xlsx', [{ sheet: 'S', data: [
    ['품목', '수량', '금액'],
    ['사은품 머그', 1, null],
    ['알 수 없는 물건', 1, 1000],
    ['※ 금요일까지 배송 부탁드립니다'],
  ] }]);
  assert.deepEqual(d.items, [{ description: '알 수 없는 물건', category: '기타', amount: 1000, vendor: '' }]);
  assert.equal(d.note, '금액이 없는 줄 1개는 뺐어요.');
});

test('표가 있는 시트가 여럿이면 첫 시트만 읽고 알려 준다. 표 아래 배송비는 항목으로, 할인은 참고로', () => {
  const d = draft('h.xlsx', [
    { sheet: '11월', data: [['품목', '금액'], ['원두 1kg', 30000], ['배송비', 3000], ['할인', 1000], ['결제금액', 32000]] },
    { sheet: '10월', data: [['품목', '금액'], ['원두 1kg', 30000]] },
  ]);
  assert.deepEqual(d.items.map((it) => [it.description, it.category, it.amount]), [['원두 1kg', '식자재', 30000], ['배송비', '식자재', 3000]]);
  assert.equal(d.statedTotal, 32000);
  assert.equal(d.note, '할인 1,000원은 항목 금액에 반영하지 않았어요. 다른 시트(10월)는 읽지 않았어요.');
});

test('품목·금액 제목이 있는 표가 없으면 빈 초안', () => {
  const d = draft('e.xlsx', [{ sheet: 'S', data: [['회의록'], ['11월 매출이 좋았다', 12345]] }]);
  assert.deepEqual(d.items, []);
  assert.deepEqual(draft('f.xlsx', []).items, []);
});

test('항목은 100개까지만 담고 넘치면 알려 준다', () => {
  const rows = Array.from({ length: 120 }, (_, i) => [`물건${i + 1}`, 100]);
  const d = draft('g.xlsx', [{ sheet: 'S', data: [['품목', '금액'], ...rows] }]);
  assert.equal(d.items.length, 100);
  assert.equal(d.truncated, true);
});
