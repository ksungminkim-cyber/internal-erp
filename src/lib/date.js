/**
 * 날짜 키 유틸 — 시간대(UTC vs KST) 버그 방지용 공용 함수.
 *
 * 문제: `new Date().toISOString().slice(0, 10)` 은 UTC 기준이라
 * 한국(UTC+9)에서 자정~오전 9시 사이엔 "전날" 날짜가 나와
 * '오늘' 판정·날짜 그룹핑이 하루씩 밀리는 버그가 반복됐음.
 */

// 로컬(브라우저) 기준 YYYY-MM-DD. 한국 사용자는 브라우저가 KST이므로 KST 날짜.
export function ymd(d = new Date()) {
  const x = d instanceof Date ? d : new Date(d);
  return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`;
}

// 오늘(로컬 기준) YYYY-MM-DD
export function todayKey() {
  return ymd(new Date());
}

/**
 * 서버(UTC 런타임)에서 한국시간 기준 날짜 키.
 * 서버 액션/SSR에서 '오늘'을 계산할 때 사용 (서버는 UTC라 로컬=UTC가 됨).
 */
export function kstDateKey(date = new Date()) {
  const d = date instanceof Date ? date : new Date(date);
  // en-CA 로케일은 YYYY-MM-DD 포맷
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Seoul' }).format(d);
}

/**
 * 'YYYY-MM-DD' 키에 일수를 더한 키. 시간대와 무관한 순수 연산 —
 * 서버(UTC)에서 KST 날짜 키의 "어제"를 구할 때 Date 자정 계산을 쓰면 틀린다.
 */
export function addDaysKey(key, n) {
  const [y, m, d] = String(key).split('-').map(Number);
  const t = new Date(Date.UTC(y, m - 1, d + n));
  return `${t.getUTCFullYear()}-${String(t.getUTCMonth() + 1).padStart(2, '0')}-${String(t.getUTCDate()).padStart(2, '0')}`;
}

/**
 * 영업일 시작(한국시간 06:00)의 ISO 시각. 자정~06시는 전날 영업일로 본다 (야간 근무자).
 * 서버는 UTC라 `new Date().setHours(6)` 로 계산하면 한국시간 15:00이 되어,
 * 낮 근무자의 출근 기록이 오후에 「오늘」에서 빠졌다 → 시간대와 무관하게 계산.
 */
export function kstBusinessDayStartISO(now = new Date(), startHour = 6) {
  const KST_MS = 9 * 3600000;
  const kst = new Date(new Date(now).getTime() + KST_MS); // 한국 벽시계를 UTC 필드에 담는다
  if (kst.getUTCHours() < startHour) kst.setUTCDate(kst.getUTCDate() - 1);
  kst.setUTCHours(startHour, 0, 0, 0);
  return new Date(kst.getTime() - KST_MS).toISOString();
}
