// src/lib/sheetDraft.js
// 엑셀 시트(2차원 배열) → 지출결의서 초안(제목·지출 항목). 정해진 규칙으로만 읽는 순수 함수 (AI·서버 호출 없음).
// 읽는 방법: "품목"·"금액" 같은 제목 줄을 찾고, 그 아래 줄을 한 줄에 항목 하나로 옮긴다.

const MAX_ITEMS = 100;
const HEADER_SCAN_ROWS = 60;

const text = (v) => (v == null || v instanceof Date ? '' : String(v).replace(/\s+/g, ' ').trim());
const clip = (s, n) => text(s).slice(0, n);
// 비교용: 괄호 안·공백·쌍점을 뺀 소문자 ("부가세(10%)" → "부가세", "거 래 처 :" → "거래처")
const norm = (v) => (typeof v === 'string' ? v.replace(/\([^)]*\)/g, '').replace(/[\s:：]/g, '').toLowerCase() : '');
// 금액 칸: 숫자, 또는 "₩58,800" · "58,800원" 같은 글자
function num(v) {
  if (typeof v === 'number') return Number.isFinite(v) ? v : NaN;
  if (typeof v !== 'string') return NaN;
  const s = v.replace(/[₩,\s]|원$/g, '');
  return /^-?\d+(\.\d+)?$/.test(s) ? Number(s) : NaN;
}

// 제목 줄의 칸 이름 → 역할. 위에서부터 먼저 맞는 것을 쓴다 (돈에 관한 열을 품목보다 먼저 본다: "상품금액"은 금액)
const HEADER_ROLES = [
  ['supply', /공급가/],
  ['tax', /세액|부가세|vat/],
  ['total', /합계|총액|결제/],
  ['unitPrice', /단가|가격|판매가/],
  ['amount', /금액/],
  ['qty', /수량/],
  ['unit', /^단위$/],
  ['spec', /^(제품|상품)?(규격|용량|사양|옵션)$/],
  ['vendor', /거래처|구매처|공급자|공급처|판매처|판매자|업체|매입처/],
  ['name', /^(?!.*(코드|번호)).*(품목|품명|상품|제품|내역|내용|항목|적요)/],
];

function findHeader(data) {
  for (let r = 0; r < Math.min(data.length, HEADER_SCAN_ROWS); r++) {
    const cols = {};
    (data[r] ?? []).forEach((cell, c) => {
      const key = norm(cell);
      const role = key && HEADER_ROLES.find(([, re]) => re.test(key))?.[0];
      if (role && cols[role] == null) cols[role] = c;
    });
    if (cols.name != null && (cols.total ?? cols.amount ?? cols.supply ?? cols.unitPrice) != null) return { row: r, cols };
  }
  return null;
}

// 그 줄에서 실제로 지불할 금액: 합계 열 → (금액 또는 공급가액)+세액 → 단가×수량
function rowAmount(cols, row) {
  const n = (role) => (cols[role] == null ? NaN : num(row[cols[role]]));
  if (n('total') > 0) return n('total');
  const base = n('amount') > 0 ? n('amount') : n('supply');
  if (base > 0) return base + (n('tax') > 0 ? n('tax') : 0);
  if (n('unitPrice') > 0) return n('unitPrice') * (n('qty') > 0 ? n('qty') : 1);
  return 0;
}

// 품목이 아닌 줄 (표 아래의 합계·부가세 등)
const ROW_LABELS = [
  ['total', /^(총?합?계(금액)?|총액|총금액|총?(결제|청구|견적|발주|주문|구매)금액|total)$/],
  ['skip', /^(소계|누계|공급가액?(합계)?|과세(금액)?|면세(금액)?)$/],
  ['tax', /^(부가세|부가가치세|세액|vat)(합계)?$/],
  ['ship', /^(배송비|배송료|운송비|택배비|운임)$/],
  ['discount', /^(할인|할인금액|에누리)$/],
];
function rowLabel(row) {
  for (const cell of row) {
    const key = norm(cell);
    const kind = key && ROW_LABELS.find(([, re]) => re.test(key))?.[0];
    if (kind) return kind;
  }
  return null;
}
const lastNumber = (row) => row.map(num).filter((n) => n > 0).pop() ?? 0;

// 품목 이름으로 분류를 어림한다 (위에서부터 먼저 맞는 것). 화면에서 사람이 확인·수정한다
const CATEGORY_HINTS = [
  ['수리/유지', /수리|교체|점검|출장|설치|보수|냉매|정비/],
  ['주류', /와인|맥주|위스키|소주|보드카|리큐르|사케|주류/],
  ['음료/시럽', /시럽|소스|퓨레|퓌레|탄산수|토닉|주스|티백|음료|농축액|에이드/],
  ['소모품', /컵|빨대|스트로우|냅킨|홀더|뚜껑|리드|봉투|캐리어|세제|행주|수세미|장갑|휴지|티슈|호일/],
  ['식자재', /우유|원두|드립백|크림|설탕|소금|파우더|버터|밀가루|계란|달걀|치즈|초콜릿|연유|말차|꿀|얼음|과일|레몬|딸기/],
  ['비품', /그라인더|머신|블렌더|저울|피처|트레이|선반|의자|테이블/],
  ['마케팅', /광고|인쇄|전단|포스터|스티커|현수막|배너/],
];
function guessCategory(name, categories) {
  const hit = CATEGORY_HINTS.find(([cat, re]) => categories.includes(cat) && re.test(name))?.[0];
  return hit ?? (categories.includes('기타') ? '기타' : categories[0]);
}

// 표 위 머리말에서 공급자 이름 찾기: "공급자: ○○" 한 칸, 또는 "공급자" 옆 칸
const VENDOR_LABEL = '공급자|공급처|공급업체|판매자|판매처|거래처|업체명?|상호명?';
const VENDOR_INLINE = new RegExp(`^(?:${VENDOR_LABEL})\\s*[:：]\\s*(.+)$`);
const VENDOR_CELL = new RegExp(`^(?:${VENDOR_LABEL})$`);
const NOT_A_NAME = /등록번호|사업자|성명|대표|주소|업태|종목|전화|담당/;
function findVendor(rows) {
  // 양쪽 회사가 다 적힌 서식에서는 "상호"가 어느 쪽인지 알 수 없다 → 그때는 "상호"를 쓰지 않는다
  const twoParties = rows.some((row) => row.some((c) => /공급받는자/.test(norm(c))));
  for (const row of rows) {
    for (let c = 0; c < row.length; c++) {
      const raw = text(row[c]);
      if (twoParties && /^상호/.test(raw)) continue;
      const inline = raw.match(VENDOR_INLINE)?.[1];
      if (inline) return inline;
      if (!VENDOR_CELL.test(norm(row[c]))) continue;
      const next = row.slice(c + 1).map(text).find(Boolean);
      if (next && !NOT_A_NAME.test(next)) return next;
    }
  }
  return '';
}

function describe(cols, row) {
  const parts = [text(row[cols.name])];
  if (cols.spec != null) parts.push(text(row[cols.spec]));
  const rawQty = cols.qty == null ? null : row[cols.qty];
  const unit = cols.unit == null ? '' : text(row[cols.unit]);
  const qty = num(rawQty);
  if (qty > 0) { if (qty !== 1 || unit) parts.push(`${qty}${unit || '개'}`); }
  else parts.push(text(rawQty));   // "2박스"처럼 글자로 적힌 수량
  return parts.filter(Boolean).join(' ');
}

/**
 * @param {{ fileName: string, sheets: { sheet: string, data: any[][] }[], categories: string[] }} input sheets = read-excel-file 의 결과
 * @returns {{ title: string, items: { description: string, category: string, amount: number, vendor: string }[], statedTotal: number, note: string, truncated: boolean }}
 *   statedTotal = 엑셀에 적힌 최종 합계(없으면 0), truncated = 항목이 많아 일부만 담았는지. 표를 찾지 못하면 items 가 빈 배열.
 */
export function draftFromSheets({ fileName, sheets, categories }) {
  const title = clip(String(fileName ?? '').replace(/\.[A-Za-z0-9]+$/, ''), 60);
  const tables = (sheets ?? [])
    .map((s) => ({ name: s.sheet, data: (s.data ?? []).map((r) => r ?? []) }))
    .map((s) => ({ ...s, header: findHeader(s.data) }))
    .filter((s) => s.header);
  if (tables.length === 0) return { title, items: [], statedTotal: 0, note: '', truncated: false };

  const [{ data, header: { row: headerRow, cols } }, ...otherTables] = tables;
  const docVendor = findVendor(data.slice(0, headerRow));
  const items = [];
  const extras = [];      // 표 아래에 한 번만 적힌 부가세·배송비 → 항목으로 더해 합계를 맞춘다
  const notes = [];
  let statedTotal = 0;
  let noAmount = 0;
  let truncated = false;

  // 표 위에 적힌 합계 ("합계금액 | 462,000")
  for (const row of data.slice(0, headerRow)) {
    row.forEach((cell, c) => {
      if (ROW_LABELS[0][1].test(norm(cell))) statedTotal = Math.max(statedTotal, row.slice(c + 1).map(num).find((n) => n > 0) ?? 0);
    });
  }

  for (const row of data.slice(headerRow + 1)) {
    const label = rowLabel(row);
    const amount = Math.round(rowAmount(cols, row));
    if (label) {
      const value = amount || Math.round(lastNumber(row));
      if (label === 'total') statedTotal = Math.max(statedTotal, value);
      else if (label === 'ship' && value > 0) extras.push({ description: '배송비', amount: value });
      else if (label === 'tax' && cols.tax == null && value > 0) extras.push({ description: '부가세', amount: value });
      else if (label === 'discount' && value > 0) notes.push(`할인 ${value.toLocaleString('ko-KR')}원은 항목 금액에 반영하지 않았어요.`);
      continue;
    }
    const name = text(row[cols.name]);
    if (!name) continue;
    if (!(amount > 0)) { if (row.filter((c) => text(c)).length > 1) noAmount += 1; continue; }
    if (items.length >= MAX_ITEMS) { truncated = true; continue; }
    items.push({
      description: clip(describe(cols, row), 120),
      category: guessCategory(name, categories),
      amount,
      vendor: clip((cols.vendor != null && text(row[cols.vendor])) || docVendor, 60),
    });
  }

  if (items.length > 0) {
    const biggest = items.reduce((a, b) => (b.amount > a.amount ? b : a));
    for (const x of extras) items.push({ ...x, category: biggest.category, vendor: clip(docVendor, 60) });
    // 합계 줄에서 엉뚱한 숫자(수량 합 등)를 집었으면 버린다
    if (statedTotal < biggest.amount) statedTotal = 0;
  }
  if (noAmount > 0) notes.push(`금액이 없는 줄 ${noAmount}개는 뺐어요.`);
  if (otherTables.length > 0) notes.push(`다른 시트(${otherTables.map((t) => t.name).join(', ')})는 읽지 않았어요.`);

  return { title, items, statedTotal, note: notes.join(' '), truncated };
}
