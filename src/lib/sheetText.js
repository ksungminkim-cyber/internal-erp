// src/lib/sheetText.js
// 엑셀 시트(2차원 배열)를 AI 에 넘길 간결한 글로 바꾸는 순수 함수 + 첨부 파일 보조. 브라우저·서버 공용.

export const SHEET_LIMITS = { sheets: 3, rows: 200, cols: 20, chars: 40000 };

function cellText(v) {
  if (v == null) return '';
  if (v instanceof Date) return Number.isNaN(v.getTime()) ? '' : v.toISOString().slice(0, 10);
  if (typeof v === 'number') return Number.isInteger(v) ? String(v) : String(Math.round(v * 1e6) / 1e6);
  if (typeof v === 'boolean') return v ? 'TRUE' : 'FALSE';
  return String(v).replace(/\s+/g, ' ').trim();
}

/**
 * @param {{ sheet: string, data: any[][] }[]} sheets read-excel-file 의 결과
 * @returns {{ text: string, rows: number, truncated: boolean }} rows = 담긴 행 수, truncated = 한도 때문에 일부를 뺐는지
 */
export function sheetsToText(sheets, limits = SHEET_LIMITS) {
  const parts = [];
  let rows = 0;
  let chars = 0;
  let truncated = false;
  const filled = (sheets ?? [])
    .map((s) => ({ name: s.sheet, data: (s.data ?? []).map((r) => (r ?? []).map(cellText)).filter((r) => r.some(Boolean)) }))
    .filter((s) => s.data.length > 0);
  if (filled.length > limits.sheets) truncated = true;

  for (const s of filled.slice(0, limits.sheets)) {
    const width = Math.max(...s.data.map((r) => r.length));
    let cols = [];
    for (let c = 0; c < width; c++) if (s.data.some((r) => r[c])) cols.push(c);
    if (cols.length > limits.cols) { cols = cols.slice(0, limits.cols); truncated = true; }

    const lines = [`[시트: ${s.name}]`];
    let size = lines[0].length;
    for (const r of s.data) {
      const line = cols.map((c) => r[c] ?? '').join('\t');
      if (rows >= limits.rows || chars + size + 1 + line.length > limits.chars) { truncated = true; break; }
      lines.push(line);
      size += 1 + line.length;
      rows += 1;
    }
    if (lines.length > 1) { parts.push(lines.join('\n')); chars += size + 2; }
  }
  return { text: parts.join('\n\n'), rows, truncated };
}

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
