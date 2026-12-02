-- ========================================================================
-- 결재 첨부(receipts)에 엑셀 파일 허용
-- 지금까지는 사진(jpg·png·webp·heic)과 PDF만 받아서 엑셀을 올리면 저장소가 거부했다.
-- 용량 한도(10MB)와 접근 권한은 그대로.
-- ========================================================================

update storage.buckets
set allowed_mime_types = array[
  'image/jpeg', 'image/png', 'image/webp', 'image/heic', 'application/pdf',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', -- .xlsx
  'application/vnd.ms-excel'                                           -- .xls
]
where id = 'receipts';

-- 확인용: 허용 형식 목록
select id, file_size_limit, allowed_mime_types from storage.buckets where id = 'receipts';
