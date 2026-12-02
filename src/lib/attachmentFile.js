// src/lib/attachmentFile.js
// 결재 첨부 파일을 저장소에 올릴 때 쓰는 순수 함수 (형식 보완, 저장 경로용 이름).

const TYPE_BY_EXT = {
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  xls: 'application/vnd.ms-excel',
  pdf: 'application/pdf',
  jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', heic: 'image/heic',
};
const extOf = (name) => (String(name ?? '').match(/\.([A-Za-z0-9]+)$/)?.[1] ?? '').toLowerCase();

// 저장소는 허용된 형식만 받는데, 기기에 따라 엑셀의 형식을 비워 보내거나 octet-stream 으로 보낸다 → 확장자로 보완
export function attachmentContentType(file) {
  const type = file?.type || '';
  if (type && type !== 'application/octet-stream') return type;
  return TYPE_BY_EXT[extOf(file?.name)] ?? 'application/octet-stream';
}

// 저장 경로에는 한글 등을 쓸 수 없다(업로드 거부) → 영문·숫자만 남긴다. 화면에 보이는 이름은 원래 파일명을 따로 저장
export function storageSafeName(name) {
  const ext = extOf(name);
  const stem = String(name ?? '').replace(/\.[A-Za-z0-9]+$/, '').replace(/[^A-Za-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
  return (stem || 'file') + (ext ? `.${ext}` : '');
}
