// src/lib/attachmentFile.test.js
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { attachmentContentType, storageSafeName } from './attachmentFile.js';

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
