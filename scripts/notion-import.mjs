/* ===========================================================
 *  notion-import.mjs — 노션 → Supabase 최초 이관 (로컬에서 1회)
 *
 *    node --env-file=scripts/.env scripts/notion-import.mjs --dry-run
 *    node --env-file=scripts/.env scripts/notion-import.mjs
 *
 *  Actions 가 아니라 로컬에서 결과를 보면서 돌린다. --dry-run 이 먼저다 —
 *  만들 행·고칠 행·건너뛴 행·충돌을 세어 노션 count(12/252/216/174)와 대조하고,
 *  숫자가 맞을 때만 본 실행을 한다.
 *
 *  ── 순서가 곧 설계다 ───────────────────────────────────────
 *  1) roster(Supabase)를 읽는다 — 여기 있는 학생만 이관한다. 성인·퇴원·테스트 행의
 *     기록은 세어서 보고만 하고 옮기지 않는다(노션이 아카이브로 남으니 잃는 것도 없다).
 *  2) 노션 학생 DB에서 등록일·목표등급·퇴원일을 roster 에 채우고,
 *     학생 page id → roster.id 맵을 만든다. 학생 relation 은 각 업무 행 쪽에서
 *     읽는다 — 학생 페이지의 relation 은 25개까지만 오기 때문이다.
 *  3) 출석부 → 시험 → 과제 → 수강료. 자연키 upsert 라 재실행이 멱등이다.
 *  4) 역방향 씨앗 — Supabase 행에 notion_page_id 를, 노션 페이지에 sb_id 를 심는다.
 *     이걸 빼먹으면 첫 아카이빙이 페이지를 전부 새로 만든다.
 *
 *  insert 페이로드에 notion_synced_at 과 updated_at 을 **같은 시각**으로 넣는다 —
 *  이관 직후 첫 아카이빙이 "밀 대상 0"이어야 정상이기 때문이다.
 *
 *  unique 충돌·검증 오류는 조용히 하나를 버리지 않는다. 리포트하고 멈춘다.
 * =========================================================== */

import { DB, TABLES, EXPECTED, nid, read } from "./notion-map.mjs";
import { env, notionFetch, notionQueryAll, ensureSbIdProp, sbFetch, sbGetAll } from "./_http.mjs";

const DRY = process.argv.includes("--dry-run");
const TS = new Date().toISOString();
const SEP = "\u0001";   // 자연키 이어붙이기용 구분자 — 값 안에 나올 수 없는 글자

env("NOTION_TOKEN"); env("SUPABASE_SERVICE_ROLE_KEY");
console.log(DRY ? "── dry-run — 아무것도 쓰지 않습니다 ──" : "── 본 실행 ──");

/* 1 ── roster 가 이관 대상의 정본이다 */
const roster = await sbGetAll("roster", "id,name,notion_id");
const memberByNid = new Map(roster.map((r) => [nid(r.notion_id), r]));
console.log(`roster ${roster.length}명 (Supabase)`);

/* sb_id 속성 준비 — 본 실행에서만 스키마를 만진다 */
if (!DRY) {
  for (const dbId of Object.values(DB)) {
    if (await ensureSbIdProp(dbId)) console.log(`sb_id 속성 생성: ${dbId}`);
  }
}

/* 2 ── 학생 DB */
const studentPages = await notionQueryAll(DB.students);
const memberByPage = new Map();          // 노션 학생 page id → roster.id
let stExcluded = 0;
const rosterPatches = [];
for (const page of studentPages) {
  const m = memberByNid.get(nid(page.id));
  if (!m) { stExcluded++; continue; }
  memberByPage.set(nid(page.id), m);
  const p = page.properties;
  rosterPatches.push({
    id: m.id,
    patch: {
      enrolled_on: read.date(p["등록일"]),
      goal_grade: read.select(p["목표 등급"]),
      left_on: read.date(p["퇴원날짜"]),
      notion_synced_at: TS, updated_at: TS,
    },
  });
}
const missing = roster.filter((r) => !memberByPage.has(nid(r.notion_id)));
if (missing.length) {
  console.error(`중단: roster 에는 있는데 노션 학생 DB에 없는 학생 — ${missing.map((r) => r.name).join(", ")}`);
  process.exit(1);
}
if (!DRY) {
  for (const { id, patch } of rosterPatches) {
    await sbFetch(`roster?id=eq.${id}`, { method: "PATCH", body: patch, prefer: "return=minimal" });
  }
  for (const page of studentPages) {                       // 학생 페이지에도 sb_id 씨앗
    const m = memberByPage.get(nid(page.id));
    if (!m) continue;
    if (page.properties.sb_id?.number === m.id) continue;
    await notionFetch(`/pages/${page.id}`, { method: "PATCH", body: { properties: { sb_id: { number: m.id } } } });
  }
}
console.log(`학생 DB ${studentPages.length}행 · 이관 ${memberByPage.size} · 제외 ${stExcluded}`);

/* 3 ── 업무 표 넷 */
// 수강료를 먼저 읽어 "수강료 page → 학생 page" 경유 맵을 만든다 —
// 출석부 83행(실측)이 학생 relation 없이 수강료 기간 relation 만 들고 있어서다.
const tuitionPages = await notionQueryAll(TABLES.tuition.db);
const tuitionStudent = new Map();
for (const tp of tuitionPages) {
  const sid = read.relation1(tp.properties[TABLES.tuition.studentProp]);
  if (sid) tuitionStudent.set(nid(tp.id), nid(sid));
}

const report = [];
let hardStop = false;

for (const [name, cfg] of Object.entries(TABLES)) {
  const pages = name === "tuition" ? tuitionPages : await notionQueryAll(cfg.db);
  const rows = [];
  const errors = [], conflicts = [], mismatches = [], skips = [], dups = [], notes = [];
  let skippedExcluded = 0, noRelation = 0, substituted = 0;

  for (const page of pages) {
    let sid = read.relation1(page.properties[cfg.studentProp]);
    let viaTuition = false;
    if (!sid && cfg.studentViaTuitionProp) {
      const tid = read.relation1(page.properties[cfg.studentViaTuitionProp]);
      const s = tid ? tuitionStudent.get(nid(tid)) : null;
      if (s) { sid = s; viaTuition = true; }
    }
    if (!sid) { noRelation++; continue; }
    const m = memberByPage.get(nid(sid));
    if (!m) { skippedExcluded++; continue; }

    const { row, subs } = cfg.fromNotion(page);
    row.member_id = m.id;
    if (viaTuition) subs.push("학생←수강료");
    substituted += subs.length;

    const skipReason = cfg.skipIf ? cfg.skipIf(row) : null;
    if (skipReason) { skips.push(`${skipReason} · ${m.name} ${row.on_date || ""} — ${page.url}`); continue; }

    for (const [field, allowed] of Object.entries(cfg.checks || {})) {
      if (row[field] != null && !allowed.includes(row[field]))
        errors.push(`${page.url} — ${field}='${row[field]}' 는 허용값이 아님`);
    }
    for (const k of cfg.key) {
      if (row[k] == null || row[k] === "") { errors.push(`${page.url} — 키 ${k} 가 비었음`); break; }
    }
    rows.push({ row, page, subs });
  }

  // 배치 안 자연키 충돌 — merge-duplicates 가 조용히 덮기 전에 우리가 먼저 세운다.
  //  · 모든 값이 똑같은 완전 중복(노션에 같은 행이 두 번) → 하나만 남기고 보고
  //  · 수강료: 같은 달·같은 금액이 미납판/완납판으로 두 번 → 완납판을 남긴다
  //    (미납판을 남기면 낸 달에 '미납'이 뜬다 — 계획서가 경고한 바로 그 사고)
  //  · 제목이 폴백(롤업·본문)에서 온 행끼리 겹치면 " (2)" 를 붙여 둘 다 살린다
  //    (같은 날 두 번 본 단어시험 실측 1쌍) — 사람이 직접 쓴 제목이 겹치면 중단
  const byKey = new Map();
  const fallbackTitled = (it) => it.subs.some((s) => s.startsWith("제목"));
  for (const it of rows) {
    let key = cfg.key.map((k) => it.row[k]).join(SEP);
    const prev = byKey.get(key);
    if (prev) {
      if (JSON.stringify(prev.row) === JSON.stringify(it.row)) { dups.push(`완전 중복 — ${it.page.url}`); continue; }
      if (name === "tuition" && prev.row.amount === it.row.amount && !!prev.row.paid_on !== !!it.row.paid_on) {
        const paid = prev.row.paid_on ? prev : it;
        const unpaid = prev.row.paid_on ? it : prev;
        byKey.set(key, paid);
        dups.push(`같은 달 미납판/완납판 — 완납판을 남김, 스킵: ${unpaid.page.url}`);
        continue;
      }
      if (cfg.key.includes("title") && fallbackTitled(it)) {
        const base = it.row.title;
        for (let n = 2; ; n++) {
          it.row.title = `${base} (${n})`;
          key = cfg.key.map((k) => it.row[k]).join(SEP);
          if (!byKey.has(key)) break;
        }
        substituted++;
        notes.push(`제목 겹침 — '${it.row.title}' 로 구분해 둘 다 이관: ${it.page.url}`);
        byKey.set(key, it);
        continue;
      }
      conflicts.push(`${prev.page.url}\n  ↔ ${it.page.url}`);
    } else byKey.set(key, it);
  }

  // 기존 행과 대조 — 만들/고칠 분류 + 다른 노션 페이지가 같은 키를 주장하면 중단.
  const existing = await sbGetAll(name, `id,${cfg.key.join(",")},notion_page_id`);
  const exByKey = new Map(existing.map((e) => [cfg.key.map((k) => e[k]).join(SEP), e]));
  let creates = 0, updates = 0;
  for (const [key, it] of byKey) {
    const ex = exByKey.get(key);
    if (ex) {
      if (ex.notion_page_id && nid(ex.notion_page_id) !== nid(it.page.id))
        mismatches.push(`${name}#${ex.id} 는 이미 다른 노션 페이지와 묶여 있음: ${it.page.url}`);
      updates++;
    } else creates++;
  }

  if (skips.length) {
    console.log(`\n${name} — 넣지 않은 행 (직접 확인 필요):`);
    for (const s of skips) console.log("  · " + s);
  }
  if (dups.length) {
    console.log(`\n${name} — 중복이라 하나만 남긴 행:`);
    for (const d of dups) console.log("  · " + d);
  }
  if (notes.length) {
    console.log(`\n${name} — 참고:`);
    for (const n of notes) console.log("  · " + n);
  }
  if (errors.length || conflicts.length || mismatches.length) {
    console.error(`\n중단 — ${name}`);
    for (const e of [...errors, ...conflicts, ...mismatches]) console.error("  · " + e);
    hardStop = true;
    report.push({ name, fetched: pages.length, creates, updates, skippedExcluded, noRelation, substituted,
                  skipped: skips.length, dups: dups.length,
                  problems: errors.length + conflicts.length + mismatches.length });
    continue;
  }

  if (!DRY) {
    const list = [...byKey.values()];
    for (let i = 0; i < list.length; i += 100) {
      const chunk = list.slice(i, i + 100).map((it) => ({
        ...it.row,
        notion_page_id: it.page.id,
        notion_synced_at: TS,
        updated_at: TS,
      }));
      const saved = await sbFetch(
        `${name}?on_conflict=${cfg.key.join(",")}&select=id,${cfg.key.join(",")}`,
        { method: "POST", body: chunk, prefer: "resolution=merge-duplicates,return=representation" }
      );
      const idByKey = new Map(saved.map((s) => [cfg.key.map((k) => s[k]).join(SEP), s.id]));
      for (const it of list.slice(i, i + 100)) {           // 노션 쪽 씨앗
        const sbId = idByKey.get(cfg.key.map((k) => it.row[k]).join(SEP));
        if (sbId == null) throw new Error(`${name}: upsert 응답에 키가 없음 — ${it.page.url}`);
        if (it.page.properties.sb_id?.number === sbId) continue;
        await notionFetch(`/pages/${it.page.id}`, { method: "PATCH", body: { properties: { sb_id: { number: sbId } } } });
      }
    }
  }

  report.push({ name, fetched: pages.length, creates, updates, skippedExcluded, noRelation, substituted,
                skipped: skips.length, dups: dups.length, problems: 0 });
}

/* 4 ── 리포트 */
console.log("\n표            노션   만들   고칠   제외   관계없음  대체   스킵   중복   문제");
for (const r of report) {
  console.log(
    r.name.padEnd(12) + String(r.fetched).padStart(6) + String(r.creates).padStart(7) +
    String(r.updates).padStart(7) + String(r.skippedExcluded).padStart(7) +
    String(r.noRelation).padStart(9) + String(r.substituted).padStart(7) +
    String(r.skipped).padStart(7) + String(r.dups).padStart(7) + String(r.problems).padStart(7)
  );
  const covered = r.creates + r.updates + r.skippedExcluded + r.noRelation + r.skipped + r.dups;
  if (!r.problems && covered !== r.fetched)
    console.log(`  ⚠ ${r.name}: ${r.fetched}행 중 ${covered}행만 설명됨 — 어딘가에서 조용히 샜다`);
}
console.log(`학생 DB: 노션 ${studentPages.length} (기준 ${EXPECTED.students}) · 이관 ${memberByPage.size}`);
for (const [k, v] of Object.entries(EXPECTED)) {
  if (k === "students") continue;
  const r = report.find((x) => x.name === k);
  if (r && r.fetched !== v) console.log(`참고: ${k} 노션 ${r.fetched}행 — 진단서 시점 기준값은 ${v}`);
}

if (hardStop) { console.error("\n문제를 고치고 다시 돌리세요. 재실행은 멱등입니다."); process.exit(1); }
console.log(DRY ? "\ndry-run 끝. 숫자가 맞으면 --dry-run 을 빼고 본 실행." : "\n이관 끝.");
