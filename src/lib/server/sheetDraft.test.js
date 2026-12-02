// src/lib/server/sheetDraft.test.js
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateExpenseDraft } from './sheetDraft.js';

const CATS = ['식자재', '소모품', '기타'];
const fakeClient = (payload, extra = {}) => {
  const calls = [];
  return {
    calls,
    messages: {
      create: async (req) => {
        calls.push(req);
        return { stop_reason: 'end_turn', model: 'm', content: [{ type: 'text', text: JSON.stringify(payload) }], ...extra };
      },
    },
  };
};

test('generateExpenseDraft: 엑셀 글과 분류 목록을 보내고 결과를 돌려준다', async () => {
  const client = fakeClient({
    title: '11월 식자재 발주', stated_total: 33500, note: '',
    items: [
      { description: '우유 1L 10개', category: '식자재', amount: 25000, vendor: '서울우유' },
      { description: '종이컵', category: '소모품', amount: 8500, vendor: '' },
    ],
  });
  const out = await generateExpenseDraft({ fileName: '발주.xlsx', text: '[시트: A]\n우유\t25000', categories: CATS }, { client });
  assert.equal(out.title, '11월 식자재 발주');
  assert.equal(out.statedTotal, 33500);
  assert.deepEqual(out.items, [
    { description: '우유 1L 10개', category: '식자재', amount: 25000, vendor: '서울우유' },
    { description: '종이컵', category: '소모품', amount: 8500, vendor: '' },
  ]);
  const req = client.calls[0];
  assert.match(req.messages[0].content, /발주\.xlsx/);
  assert.match(req.messages[0].content, /우유\t25000/);
  assert.deepEqual(req.output_config.format.schema.properties.items.items.properties.category.enum, CATS);
});

test('generateExpenseDraft: 금액 없는 줄·이름 없는 줄은 버리고, 모르는 분류는 기타, 금액은 정수 원', async () => {
  const client = fakeClient({
    title: '  제목  ', stated_total: -5, note: ' 2번 시트는 읽지 않았어요 ',
    items: [
      { description: '  설탕 3kg ', category: '없는분류', amount: 5645.4, vendor: ' 쿠팡 ' },
      { description: '합계', category: '기타', amount: 0, vendor: '' },
      { description: '   ', category: '기타', amount: 1000, vendor: '' },
      { description: '환불', category: '기타', amount: -3000, vendor: '' },
    ],
  });
  const out = await generateExpenseDraft({ fileName: 'a.xlsx', text: 'x', categories: CATS }, { client });
  assert.deepEqual(out.items, [{ description: '설탕 3kg', category: '기타', amount: 5645, vendor: '쿠팡' }]);
  assert.equal(out.title, '제목');
  assert.equal(out.statedTotal, 0);
  assert.equal(out.note, '2번 시트는 읽지 않았어요');
});

test('generateExpenseDraft: 거절·잘린 응답은 오류로', async () => {
  await assert.rejects(generateExpenseDraft({ fileName: 'a', text: 'x', categories: CATS }, { client: fakeClient({}, { stop_reason: 'refusal' }) }), /refusal/);
  await assert.rejects(generateExpenseDraft({ fileName: 'a', text: 'x', categories: CATS }, { client: fakeClient({}, { stop_reason: 'max_tokens' }) }), /max_tokens/);
});
