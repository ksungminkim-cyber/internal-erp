// src/lib/sheetText.test.js
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sheetsToText, attachmentContentType, storageSafeName } from './sheetText.js';

test('sheetsToText: 빈 행·빈 열을 빼고 탭으로 이어 붙인다', () => {
  const { text, rows, truncated } = sheetsToText([{
    sheet: '발주',
    data: [
      [null, '품목', null, '금액'],
      [null, null, null, null],
      [null, '우유 1L', null, 2500],
      [null, '  원두\n1kg ', null, 31000.5],
    ],
  }]);
  assert.equal(text, '[시트: 발주]\n품목\t금액\n우유 1L\t2500\n원두 1kg\t31000.5');
  assert.equal(rows, 3);
  assert.equal(truncated, false);
});

test('sheetsToText: 날짜는 YYYY-MM-DD, 소수 오차는 정리, 참/거짓은 글자로', () => {
  const { text } = sheetsToText([{ sheet: 'S', data: [[new Date(Date.UTC(2026, 10, 30)), 0.1 + 0.2, true]] }]);
  assert.equal(text, '[시트: S]\n2026-11-30\t0.3\tTRUE');
});

test('sheetsToText: 내용이 없는 시트는 건너뛰고, 전부 비면 빈 글', () => {
  const out = sheetsToText([{ sheet: 'A', data: [[null, ''], []] }, { sheet: 'B', data: [['x']] }]);
  assert.equal(out.text, '[시트: B]\nx');
  assert.deepEqual(sheetsToText([{ sheet: 'A', data: [] }]), { text: '', rows: 0, truncated: false });
});

test('sheetsToText: 행·시트 수가 한도를 넘으면 잘라내고 truncated', () => {
  const many = Array.from({ length: 5 }, (_, i) => [`행${i + 1}`, i]);
  const out = sheetsToText([{ sheet: 'A', data: many }, { sheet: 'B', data: [['b']] }], { sheets: 1, rows: 3, cols: 20, chars: 1000 });
  assert.equal(out.text, '[시트: A]\n행1\t0\n행2\t1\n행3\t2');
  assert.equal(out.rows, 3);
  assert.equal(out.truncated, true);
});

test('sheetsToText: 글자 수 한도를 넘으면 그 행부터 버린다', () => {
  const out = sheetsToText([{ sheet: 'A', data: [['가나다라마'], ['바사아자차'], ['카타파하']] }], { sheets: 3, rows: 100, cols: 20, chars: 22 });
  assert.equal(out.text, '[시트: A]\n가나다라마\n바사아자차');
  assert.equal(out.truncated, true);
});

test('attachmentContentType: 브라우저가 형식을 못 알려주면 확장자로 정한다', () => {
  assert.equal(attachmentContentType({ name: '발주.xlsx', type: '' }), 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  assert.equal(attachmentContentType({ name: 'OLD.XLS', type: '' }), 'application/vnd.ms-excel');
  assert.equal(attachmentContentType({ name: 'a.pdf', type: '' }), 'application/pdf');
  assert.equal(attachmentContentType({ name: 'a.jpg', type: 'image/jpeg' }), 'image/jpeg');
  // 일부 기기는 엑셀을 octet-stream 으로 알려준다 → 확장자를 믿는다
  assert.equal(attachmentContentType({ name: 'a.xlsx', type: 'application/octet-stream' }), 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  assert.equal(attachmentContentType({ name: 'noext', type: '' }), 'application/octet-stream');
});

test('storageSafeName: 저장 경로에는 영문·숫자만 남기고 확장자는 지킨다', () => {
  assert.equal(storageSafeName('11월 4주차 발주서.xlsx'), '11_4.xlsx');
  assert.equal(storageSafeName('영수증.JPG'), 'file.jpg');
  assert.equal(storageSafeName('receipt (1).pdf'), 'receipt_1.pdf');
  assert.equal(storageSafeName('메모'), 'file');
});
