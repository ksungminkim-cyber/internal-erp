// src/app/api/approvals/sheet-draft/route.js
import { NextResponse } from 'next/server';
import { getActor } from '@/lib/server/guard';
import { generateExpenseDraft } from '@/lib/server/sheetDraft';
import { SHEET_LIMITS } from '@/lib/sheetText';

// ─────────────────────────────────────────────────────────────────────────
// 새 기안 「엑셀로 채우기」 — 브라우저가 엑셀을 글로 바꿔 보내면 지출 항목 초안을 돌려준다.
//   POST { fileName, text, categories }  (로그인 필요. 저장은 하지 않음 — 화면의 입력칸만 채운다)
// ─────────────────────────────────────────────────────────────────────────

export const maxDuration = 60;

export async function POST(request) {
  const user = await getActor();
  if (!user) return NextResponse.json({ error: '로그인이 필요합니다.' }, { status: 401 });

  if (!process.env.ANTHROPIC_API_KEY) return NextResponse.json({ error: '엑셀 읽기 기능이 아직 켜지지 않았어요 (AI 키 미설정). 관리자에게 알려 주세요.' }, { status: 503 });

  let body = {};
  try { body = await request.json(); } catch { body = {}; }
  const text = typeof body.text === 'string' ? body.text : '';
  const fileName = String(body.fileName ?? '').slice(0, 200);
  const categories = Array.isArray(body.categories)
    ? body.categories.filter((c) => typeof c === 'string' && c.length > 0 && c.length <= 20).slice(0, 30)
    : [];
  if (!text.trim() || categories.length === 0) return NextResponse.json({ error: '엑셀 내용이 비어 있어요.' }, { status: 400 });
  if (text.length > SHEET_LIMITS.chars + 1000) return NextResponse.json({ error: '엑셀 내용이 너무 길어요.' }, { status: 413 });

  try {
    const draft = await generateExpenseDraft({ fileName, text, categories });
    return NextResponse.json({ data: draft });
  } catch (e) {
    console.error('sheet-draft failed', e);
    return NextResponse.json({ error: '엑셀 내용을 정리하지 못했어요. 잠시 후 다시 시도해 주세요.' }, { status: 502 });
  }
}
