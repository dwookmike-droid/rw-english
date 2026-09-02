/* ===========================================================
 *  notion-archive.mjs — Supabase → 노션 매일 아카이빙 (단방향)
 *
 *  GitHub Actions 가 매일 새벽 1시(KST)에 돌린다. 손으로는:
 *    node --env-file=scripts/.env scripts/notion-archive.mjs
 *
 *  ── 밀 대상 ────────────────────────────────────────────────
 *    notion_page_id is null  OR  notion_synced_at < updated_at
 *  PostgREST 는 컬럼끼리 비교를 못 하므로 필요한 컬럼만 받아 여기서 거른다.
 *  (표가 수천 행이 되면 DB 뷰 notion_pending 으로 옮길 것 — 지금은 수백 행이다.)
 *
 *  ── 멱등 키는 page_id 가 아니라 sb_id 다 ───────────────────
 *  "page_id 없으면 생성"만 하면 생성 직후 저장이 실패했을 때 다음 날 중복
 *  페이지가 생긴다. 그래서 없으면 먼저 노션에서 sb_id 로 찾아보고,
 *  있으면 PATCH(그리고 id 를 캐시), 없을 때만 POST 한다.
 *
 *  ── 실패는 그대로 두면 스스로 낫는다 ───────────────────────
 *  실패한 행은 notion_synced_at 을 안 건드리므로 다음 날 자동으로 다시
 *  대상이 된다. 재시도 큐가 필요 없다. 하나라도 실패하면 exit 1 —
 *  Actions 가 실패로 표시되고 GitHub 이 메일을 보낸다.
 *
 *  ── 노션에서 손으로 고친 값은 덮인다. 그게 맞다 ─────────────
 *  애매하게 두면 두 곳 다 못 믿게 된다. 대신 PATCH 는 notion-map.mjs 에
 *  적힌 속성만 보낸다 — 매핑에 없는 속성은 영원히 안 건드린다.
 *
 *  2026-09-01(005)부터 **수업일지·상담일지도 웹이 원본이다.** 그 전까지
 *  이 둘은 매핑에 없어서 손글씨 자리로 남겨 뒀는데, 결과가 '두 곳을 쓰는 것'
 *  이었다. 이제 노션에서 이 둘을 고쳐도 다음 새벽에 덮인다.
 *  노션에만 남는 자리는 학생 개별 안내사항·전화번호·상담 연락처다.
 * =========================================================== */

import { TABLES_ALL, ROSTER } from "./notion-map.mjs";
import { env, notionFetch, ensureSbIdProp, sbFetch, sbGetAll } from "./_http.mjs";

env("NOTION_TOKEN"); env("SUPABASE_SERVICE_ROLE_KEY");

const RUN_CAP = 300;               // 한 실행 상한 — 표 전체 합산. 나머지는 내일 저절로 온다.
let pushed = 0, failed = 0;

/** 밀 대상인가. roster 는 page id 를 notion_id 컬럼에 들고 있다. */
const pending = (r, pageIdCol = "notion_page_id") =>
  !r[pageIdCol] || !r.notion_synced_at ||
  Date.parse(r.notion_synced_at) < Date.parse(r.updated_at);

/** 성공 장부 — 트리거 가드 덕에 이 PATCH 는 updated_at 을 안 올린다. */
async function markSynced(table, row, pageId, pageIdCol = "notion_page_id") {
  const body = { notion_synced_at: new Date().toISOString() };
  if (pageIdCol === "notion_page_id") body.notion_page_id = pageId;
  await sbFetch(`${table}?id=eq.${row.id}`, { method: "PATCH", body, prefer: "return=minimal" });
}

/** 한 행을 노션에 민다. 반환: 실제로 쓴 page id. */
async function pushRow(cfg, table, row, props) {
  let pageId = row.notion_page_id || (table === "roster" ? row.notion_id : null);
  if (pageId) {
    try {
      await notionFetch(`/pages/${pageId}`, { method: "PATCH", body: { properties: props } });
      return pageId;
    } catch (e) {
      if (!/ 404 /.test(String(e))) throw e;   // 노션에서 지워진 페이지 — sb_id 경로로 폴백
    }
  }
  const found = await notionFetch(`/databases/${cfg.db}/query`, {
    method: "POST",
    body: { page_size: 1, filter: { property: "sb_id", number: { equals: row.id } } },
  });
  if (found.results.length) {
    pageId = found.results[0].id;
    await notionFetch(`/pages/${pageId}`, { method: "PATCH", body: { properties: props } });
    return pageId;
  }
  const created = await notionFetch(`/pages`, {
    method: "POST",
    body: { parent: { database_id: cfg.db }, properties: props },
  });
  return created.id;
}

/* ── roster 먼저 — 학생 relation 이 필요한 표들이 이 맵을 쓴다 ── */
const roster = await sbGetAll("roster", ROSTER.selectCols);
const studentByMember = new Map(roster.map((r) => [r.id, r]));

const summary = [];

{ // roster: sb_id 한 칸만 민다. 학생 DB 페이지는 안내사항·전화번호가 사는 곳이라 안 건드린다.
  const target = roster.filter((r) => pending(r, ROSTER.pageIdCol));
  if (target.length) await ensureSbIdProp(ROSTER.db);
  let ok = 0, err = 0;
  for (const row of target) {
    if (pushed >= RUN_CAP) break;
    if (!row.notion_id) { err++; failed++; console.error(`roster#${row.id} ${row.name}: notion_id 없음`); continue; }
    try {
      await notionFetch(`/pages/${row.notion_id}`, { method: "PATCH", body: { properties: ROSTER.toNotion(row) } });
      await markSynced("roster", row, row.notion_id, ROSTER.pageIdCol);
      ok++; pushed++;
    } catch (e) { err++; failed++; console.error(`roster#${row.id}: ${e.message || e}`); }
  }
  summary.push(`roster: 대상 ${target.length} · 처리 ${ok} · 실패 ${err}`);
}

for (const [table, cfg] of Object.entries(TABLES_ALL)) {
  const rows = await sbGetAll(table, cfg.selectCols);
  const target = rows.filter((r) => pending(r));
  if (target.length) await ensureSbIdProp(cfg.db);   // sb_id 없는 DB에 query 필터를 걸면 400 이 난다
  let ok = 0, err = 0, capped = 0;

  for (const row of target) {
    if (pushed >= RUN_CAP) { capped = target.length - ok - err; break; }
    const stu = studentByMember.get(row.member_id);
    try {
      // 4번째 인자는 수업일지 몫이다 — 참여 학생이 여럿이라 맵째 필요하다.
      // member_id 가 null 인 행(전체 공지·미연결 상담)은 stu 가 undefined 이고,
      // W.relation(null) 이 빈 relation 을 만들어 준다. 그대로 두면 된다.
      const props = cfg.toNotion(row, stu?.notion_id || null, stu?.name || "", studentByMember);
      const pageId = await pushRow(cfg, table, row, props);
      await markSynced(table, row, pageId);
      ok++; pushed++;
    } catch (e) { err++; failed++; console.error(`${table}#${row.id}: ${e.message || e}`); }
  }
  summary.push(`${table}: 대상 ${target.length} · 처리 ${ok} · 실패 ${err}` + (capped ? ` · 상한으로 미룸 ${capped}` : ""));
}

for (const line of summary) console.log(line);
if (pushed >= RUN_CAP) console.log(`상한 ${RUN_CAP}행 도달 — 나머지는 다음 실행이 잇는다.`);
console.log(`합계 처리 ${pushed} · 실패 ${failed}`);
process.exit(failed ? 1 : 0);
