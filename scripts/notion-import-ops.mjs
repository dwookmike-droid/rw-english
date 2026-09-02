/* ===========================================================
 *  notion-import-ops.mjs — 수업일지·상담일지 최초 이관 (로컬에서 1회)
 *
 *    node --env-file=scripts/.env scripts/notion-import-ops.mjs --dry-run
 *    node --env-file=scripts/.env scripts/notion-import-ops.mjs
 *
 *  ── 왜 notion-import.mjs 에 안 넣었나 ──────────────────────
 *  저 스크립트의 루프는 "한 행 = 원생 한 명"을 전제로 짜여 있다.
 *  studentProp relation 하나로 주인을 정하고, 없으면 noRelation 으로 버린다.
 *  수업일지는 반 단위 한 줄에 참여 학생이 여럿이고, 상담일지는 학생 relation
 *  자체가 없다(등록 전 상담이 절반이다). 그 루프에 태우려면 루프를 고쳐야 하는데,
 *  그 루프는 이미 본 실행을 마쳤고 멱등을 보장하는 코드다. 손대는 쪽이 더 위험하다.
 *
 *  발송 이력은 여기 없다 — 노션에 0건이라 가져올 것이 없다.
 *  진단서가 4대 원인으로 꼽은 "발송 이력 0건"이 바로 그것이다.
 *  앞으로는 웹이 만들고 아카이빙이 노션으로 민다.
 *
 *  ── 멱등 ────────────────────────────────────────────────────
 *  열쇠는 **노션 page id** 다. 처음엔 `(날짜,제목)`·`(날짜,이름)` 으로 잡았다가
 *  실데이터에서 걷어냈다 — 수업일지 제목은 "수요일"·"금요일" 이고, 상담일지의
 *  `이름` 은 title 이 아니라 학생 relation 이라 12행 전부 비어 있었다(007).
 *  둘 다 노션 페이지 하나가 행 하나다. 재실행하면 같은 행을 고칠 뿐 늘지 않는다.
 *  notion_synced_at 과 updated_at 을 같은 시각으로 넣는다 —
 *  이관 직후 첫 아카이빙이 "밀 대상 0"이어야 정상이다.
 * =========================================================== */

import { DB, DB_OPS, TABLES_OPS, nid, read } from "./notion-map.mjs";
import { env, notionFetch, notionQueryAll, ensureSbIdProp, sbFetch, sbGetAll } from "./_http.mjs";

const DRY = process.argv.includes("--dry-run");
const TS = new Date().toISOString();
const SEP = String.fromCharCode(1);   // 자연키 이어붙이기용 구분자 — 값 안에 나올 수 없는 글자

env("NOTION_TOKEN"); env("SUPABASE_SERVICE_ROLE_KEY");
console.log(DRY ? "── dry-run — 아무것도 쓰지 않습니다 ──" : "── 본 실행 ──");

/* ── DB id 고르기 ────────────────────────────────────────────
 * 상담일지는 OPS-HUB 에 인라인으로 걸린 블록 id 와 데이터소스 id 가 다르다.
 * 어느 쪽이 query 를 받는지 문서로는 안 갈리므로 되는 쪽을 실제로 찾는다. */
async function resolveDb(label, candidates) {
  for (const id of candidates) {
    try {
      await notionFetch(`/databases/${id}/query`, { method: "POST", body: { page_size: 1 } });
      if (candidates.length > 1) console.log(`${label}: DB id ${id} 로 붙었습니다`);
      return id;
    } catch (e) {
      console.log(`${label}: ${id} 안 됨 — ${String(e.message || e).slice(0, 90)}`);
    }
  }
  console.error(`중단: ${label} 의 DB id 를 못 찾았습니다. notion-map.mjs 의 DB_OPS 를 고치세요.`);
  process.exit(1);
}

/* ── ctx — 이관에 필요한 참조표 셋 ─────────────────────────── */
const roster = await sbGetAll("roster", "id,name,notion_id");
const memberByName = new Map(roster.map((r) => [String(r.name || "").trim(), r]));
console.log(`roster ${roster.length}명 (Supabase)`);

const memberByNid = new Map(roster.map((r) => [nid(r.notion_id), r]));
const memberByPage = new Map();
for (const page of await notionQueryAll(DB.students)) {
  const m = memberByNid.get(nid(page.id));
  if (m) memberByPage.set(nid(page.id), m);
}

// 클래스는 이름만 빌린다. 웹에 클래스 표를 세우지 않기로 했으므로(005) 텍스트로 떨어뜨린다.
const classDb = await resolveDb("클래스", DB_OPS.classes);
const className = new Map();
for (const page of await notionQueryAll(classDb)) {
  className.set(nid(page.id), read.anyTitle(page.properties));
}
console.log(`클래스 ${className.size}개 · 학생 페이지 ${memberByPage.size}명 연결`);

const ctx = { memberByPage, memberByName, className };

/* ── 표 둘 ──────────────────────────────────────────────────── */
const report = [];
let hardStop = false;

for (const [name, cfg] of Object.entries(TABLES_OPS)) {
  if (cfg.importable === false) {
    report.push({ name, fetched: 0, creates: 0, updates: 0, dups: 0, substituted: 0,
                  problems: 0, note: "노션 0건 — 가져올 것 없음" });
    continue;
  }

  const dbId = await resolveDb(name, [cfg.db, ...(cfg.dbAlt || [])]);
  if (!DRY && await ensureSbIdProp(dbId)) console.log(`sb_id 속성 생성: ${dbId}`);

  const pages = await notionQueryAll(dbId);
  const items = [];
  const errors = [], conflicts = [], mismatches = [], dups = [];
  let substituted = 0;

  for (const page of pages) {
    const { row, subs } = cfg.fromNotion(page, ctx);
    // 열쇠가 notion_page_id 인 표가 있으므로 검사 전에 넣는다.
    row.notion_page_id = page.id;
    substituted += subs.length;

    for (const [field, allowed] of Object.entries(cfg.checks || {})) {
      if (row[field] != null && !allowed.includes(row[field]))
        errors.push(`${page.url} — ${field}='${row[field]}' 는 허용값이 아님`);
    }
    for (const k of cfg.key) {
      if (row[k] == null || row[k] === "") { errors.push(`${page.url} — 키 ${k} 가 비었음`); break; }
    }
    items.push({ row, page, subs });
  }

  // 배치 안 자연키 충돌. 완전 중복은 하나만 남기고, 폴백으로 채운 제목·이름끼리 겹치면
  // 번호를 붙여 둘 다 살린다. 사람이 직접 쓴 값이 같은 날 겹치면 중단한다 —
  // 지어내서 합칠 일이 아니다.
  const byKey = new Map();
  for (const it of items) {
    let key = cfg.key.map((k) => it.row[k]).join(SEP);
    const prev = byKey.get(key);
    if (!prev) { byKey.set(key, it); continue; }
    if (JSON.stringify(prev.row) === JSON.stringify(it.row)) { dups.push(`완전 중복 — ${it.page.url}`); continue; }
    if (cfg.key.length > 1 && it.subs.some((s) => s.startsWith("제목") || s.startsWith("이름"))) {
      const base = it.row[cfg.key[1]];
      for (let n = 2; ; n++) {
        it.row[cfg.key[1]] = `${base} (${n})`;
        key = cfg.key.map((k) => it.row[k]).join(SEP);
        if (!byKey.has(key)) break;
      }
      substituted++;
      dups.push(`겹쳐서 '${it.row[cfg.key[1]]}' 로 구분 — ${it.page.url}`);
      byKey.set(key, it);
      continue;
    }
    conflicts.push(`${prev.page.url}\n  ↔ ${it.page.url}`);
  }

  const cols = [...new Set(["id", ...cfg.key, "notion_page_id"])].join(",");
  const existing = await sbGetAll(name, cols);
  const exByKey = new Map(existing.map((e) => [cfg.key.map((k) => e[k]).join(SEP), e]));
  let creates = 0, updates = 0;
  for (const [key, it] of byKey) {
    const ex = exByKey.get(key);
    if (!ex) { creates++; continue; }
    if (ex.notion_page_id && nid(ex.notion_page_id) !== nid(it.page.id))
      mismatches.push(`${name}#${ex.id} 는 이미 다른 노션 페이지와 묶여 있음: ${it.page.url}`);
    updates++;
  }

  if (dups.length) {
    console.log(`\n${name} — 겹친 행:`);
    for (const d of dups) console.log("  · " + d);
  }
  if (errors.length || conflicts.length || mismatches.length) {
    console.error(`\n중단 — ${name}`);
    for (const e of [...errors, ...conflicts, ...mismatches]) console.error("  · " + e);
    hardStop = true;
    report.push({ name, fetched: pages.length, creates, updates, dups: dups.length, substituted,
                  problems: errors.length + conflicts.length + mismatches.length });
    continue;
  }

  if (!DRY) {
    const list = [...byKey.values()];
    for (let i = 0; i < list.length; i += 100) {
      const chunk = list.slice(i, i + 100).map((it) => ({
        ...it.row, notion_page_id: it.page.id, notion_synced_at: TS, updated_at: TS,
      }));
      const saved = await sbFetch(
        `${name}?on_conflict=${cfg.key.join(",")}&select=${["id", ...cfg.key].join(",")}`,
        { method: "POST", body: chunk, prefer: "resolution=merge-duplicates,return=representation" }
      );
      const idByKey = new Map(saved.map((s) => [cfg.key.map((k) => s[k]).join(SEP), s.id]));
      for (const it of list.slice(i, i + 100)) {
        const sbId = idByKey.get(cfg.key.map((k) => it.row[k]).join(SEP));
        if (sbId == null) throw new Error(`${name}: upsert 응답에 키가 없음 — ${it.page.url}`);
        if (it.page.properties.sb_id?.number === sbId) continue;
        await notionFetch(`/pages/${it.page.id}`, { method: "PATCH", body: { properties: { sb_id: { number: sbId } } } });
      }
    }
  }

  report.push({ name, fetched: pages.length, creates, updates, dups: dups.length, substituted, problems: 0 });
}

/* ── 리포트 ─────────────────────────────────────────────────── */
console.log("\n표            노션   만들   고칠   중복   대체   문제");
for (const r of report) {
  console.log(
    r.name.padEnd(12) + String(r.fetched).padStart(6) + String(r.creates).padStart(7) +
    String(r.updates).padStart(7) + String(r.dups).padStart(7) +
    String(r.substituted).padStart(7) + String(r.problems).padStart(7) +
    (r.note ? `   ${r.note}` : "")
  );
  const covered = r.creates + r.updates + r.dups;
  if (!r.problems && !r.note && covered !== r.fetched)
    console.log(`  ⚠ ${r.name}: ${r.fetched}행 중 ${covered}행만 설명됨 — 어딘가에서 조용히 샜다`);
}

if (hardStop) { console.error("\n문제를 고치고 다시 돌리세요. 재실행은 멱등입니다."); process.exit(1); }
console.log(DRY ? "\ndry-run 끝. 숫자가 맞으면 --dry-run 을 빼고 본 실행." : "\n이관 끝.");
