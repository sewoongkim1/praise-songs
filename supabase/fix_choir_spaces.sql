-- 찬양대 이름의 공백 정리 (2026-10-25 · 친구 「공백 없이」)
--   「실로암 찬양대」「실로암  찬양대」「가브리엘찬양대 」가 「실로암찬양대」와 따로 뜨던 것을 한 이름으로.
--   ① 앞뒤 공백 제거 ② 「한글 + 공백 + 찬양대」 꼴은 공백 없앰 ③ 순서(choir_ordering)가 비던 줄은 같은 이름의 순서를 따라감.
-- 실행 순서: 개발(ktpwthwqzgcqcrmsafdo) → 운영(xnomlgydifiqiybervtf). 화면(app.js)은 이미 같은 정리를 한다 — 순서 무관.
-- 다시 돌려도 안전하다(이미 정리된 줄은 조건에 안 걸린다). 되돌리는 법: 없음(원래 공백 값은 11곡 · 아래 주석).
--   원래 값 — 「실로암 찬양대」 9 · 「실로암  찬양대」 1 · 「가브리엘찬양대 」 1 (곡 id 는 운영 songs 에서 choir_ordering is null 이던 줄)
begin;
set local lock_timeout = '5s';

update public.songs
   set choir = regexp_replace(regexp_replace(choir, '^\s+|\s+$', '', 'g'), '^([가-힣]+)\s+찬양대$', '\1찬양대')
 where choir ~ '^\s|\s$' or choir ~ '^[가-힣]+\s+찬양대$';

update public.songs s
   set choir_ordering = c.o
  from (select choir, min(choir_ordering) as o from public.songs where choir_ordering is not null group by choir) c
 where s.choir = c.choir and s.choir_ordering is null;

commit;
