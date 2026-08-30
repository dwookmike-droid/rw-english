/* ===========================================================
 *  notion-map.mjs — 노션 ↔ Supabase 매핑 한 곳
 *
 *  notion-import.mjs(최초 이관)와 notion-archive.mjs(매일 아카이빙)가
 *  같은 속성 이름·같은 변환을 써야 하므로 여기 한 곳에만 둔다.
 *
 *  ── 이 파일이 곧 안전장치다 ─────────────────────────────────
 *  · 읽기도 화이트리스트다 — `학부모 전화번호`는 매핑에 없으므로
 *    가져오는 코드 경로 자체가 없다(전화번호는 노션에만 둔다, 003:54).
 *  · 쓰기도 화이트리스트다 — PATCH 는 보낸 속성만 바꾸므로,
 *    상담일지·수업일지·학생 개별 안내사항처럼 매핑에 없는 속성은
 *    아카이빙이 영원히 건드리지 않는다. 손으로 쓸 자리는 그리로 남는다.
 *
 *  ── 여기 있는 id 가 공개돼도 되는 이유 ─────────────────────
 *  아래는 DB(컨테이너) id 다. 토큰 없이는 아무것도 못 읽는다.
 *  학생 개별 page id·이름은 여기 안 둔다 — 그건 Supabase roster 에서
 *  실행 시점에 읽는다(공개 저장소에 개인정보를 안 싣는 규칙 그대로).
 * =========================================================== */

export const NOTION_VERSION = "2022-06-28";
export const SUPABASE_URL = "https://abaakjkidxsnfigqfcbx.supabase.co";

/** 노션 [OPS-HUB] 의 database id — /v1/databases/{id}/query 에 쓴다. */
export const DB = {
  students:    "2fbf16f670cb8196b189c355f4ff8743",
  attendance:  "2fbf16f670cb819a96a0fb0d6f344ffd",
  exam_scores: "2fbf16f670cb81fe89f0ed61a86264c5",
  homework:    "2fbf16f670cb81d4a430f7742f4bc356",
  tuition:     "2fbf16f670cb81e1b92ad2a9ac13632e",
};

/** 노션 count 대조용 기준값(2026-06 진단서 시점). 다르면 리포트에 표시만 한다. */
export const EXPECTED = { students: 12, attendance: 252, exam_scores: 216, homework: 174 };

/* ── uuid — 노션은 하이픈을 넣었다 뺐다 한다. 비교는 항상 이걸로 ── */
export const nid = (s) => String(s || "").replace(/-/g, "").toLowerCase();

/* ── 노션 속성 읽기 ─────────────────────────────────────────── */
const rich = (p) => (p?.rich_text || []).map((t) => t.plain_text ?? "").join("").trim();
const titleText = (p) => (p?.title || []).map((t) => t.plain_text ?? "").join("").trim();

export const read = {
  date: (p) => p?.date?.start ? p.date.start.slice(0, 10) : null,
  select: (p) => p?.select?.name ?? null,
  status: (p) => p?.status?.name ?? null,
  number: (p) => (p?.number ?? null),
  text: rich,
  title: titleText,
  checkbox: (p) => !!p?.checkbox,
  relation1: (p) => p?.relation?.[0]?.id ?? null,
  /** 수식 — 납부예상일처럼 계산값으로만 오는 속성 */
  formulaDate: (p) => {
    const f = p?.formula;
    if (!f) return null;
    if (f.type === "date") return f.date?.start ? f.date.start.slice(0, 10) : null;
    if (f.type === "string" && /^\d{4}-\d{2}-\d{2}/.test(f.string || "")) return f.string.slice(0, 10);
    return null;
  },
  /** 이름이 비어 있는 title 속성(시험 DB)도 종류로 찾는다 */
  anyTitle: (props) => {
    for (const k in props) if (props[k]?.type === "title") return titleText(props[k]);
    return "";
  },
  /** 관계 대상의 title 을 끌어오는 롤업 — 시험명롤업이 이 모양이다 */
  rollupTitle: (p) => {
    const r = p?.rollup;
    if (!r || r.type !== "array") return "";
    return r.array.map((a) => (a.type === "title" ? (a.title || []).map((t) => t.plain_text ?? "").join("") : "")).join("").trim();
  },
};

/** ISO 시각 → KST 날짜. created_time 을 날짜로 떨어뜨릴 때 쓴다. */
export const kstDate = (iso) =>
  new Date(new Date(iso).getTime() + 9 * 3600 * 1000).toISOString().slice(0, 10);

/* ── 노션 속성 쓰기 ─────────────────────────────────────────── */
const W = {
  date: (v) => ({ date: v ? { start: String(v).slice(0, 10) } : null }),
  select: (v) => ({ select: v ? { name: v } : null }),
  status: (v) => (v ? { status: { name: v } } : undefined),   // status 는 null 지정이 안 된다
  number: (v) => ({ number: v == null ? null : Number(v) }),
  text: (v) => ({ rich_text: v ? [{ text: { content: String(v).slice(0, 2000) } }] : [] }),
  title: (v) => ({ title: [{ text: { content: String(v || "").slice(0, 2000) } }] }),
  checkbox: (v) => ({ checkbox: !!v }),
  relation: (id) => ({ relation: id ? [{ id }] : [] }),
};

/* ===========================================================
 *  표별 정의
 *  fromNotion(page) → { row, subs } : Supabase 컬럼 화이트리스트만 담는다.
 *    (exam_scores.pct 는 generated 라 여기 없는 것이 곧 안전이다)
 *  toNotion(row, studentPageId, name) → 아카이빙 PATCH/POST 속성.
 *  key: 자연키(dedup). studentProp: 학생 relation 속성 이름.
 * =========================================================== */
export const TABLES = {
  attendance: {
    db: DB.attendance,
    key: ["member_id", "on_date"],
    studentProp: "학생",
    // 학생 relation 이 빈 행이 83건인데 대부분 수강료 기간 relation 은 걸려 있다 —
    // 수강료 페이지의 학생을 빌려 복구한다(import 가 이 속성으로 경유 맵을 만든다).
    studentViaTuitionProp: "수강료 기간",
    checks: { status: ["출석", "결석", "지각", "보강", "휴강"] },
    // 출석여부가 빈 행(9건 실측)은 넣을 수 없다 — status 는 not null 이고 지어낼 값이 아니다.
    skipIf: (row) => (!row.status ? "출석여부없음" : null),
    fromNotion(page) {
      const p = page.properties;
      return {
        row: { on_date: read.date(p["날짜"]), status: read.select(p["출석여부"]) },
        subs: [],
      };
    },
    selectCols: "id,member_id,on_date,status,notion_page_id,notion_synced_at,updated_at",
    toNotion(row, studentPageId, name) {
      return {
        "이름": W.title(name),
        "날짜": W.date(row.on_date),
        "출석여부": W.select(row.status),
        "학생": W.relation(studentPageId),
        "sb_id": W.number(row.id),
      };
    },
  },

  exam_scores: {
    db: DB.exam_scores,
    key: ["member_id", "taken_on", "title"],
    studentProp: "이름",
    checks: { category: ["모의고사", "내신", "단어", "문법", "듣기", "기타"] },
    fromNotion(page) {
      const p = page.properties;
      const subs = [];
      let taken_on = read.date(p["날짜 1"]);
      if (!taken_on) { taken_on = kstDate(page.created_time); subs.push("날짜없음→작성일"); }
      // 이름 없는 시험이 137건(실측) — 이름은 시험 카테고리 relation 에 있고
      // 시험명롤업이 그걸 이 행까지 끌어다 준다. 유형도 롤업 앞머리("단어 - …")에서 얻는다.
      const rolled = read.rollupTitle(p["시험명롤업"]);
      let title = read.text(p["시험명텍스트"]) || read.anyTitle(p);
      if (!title && rolled) { title = rolled; subs.push("제목←롤업"); }
      let category = read.select(p["시험유형"]);
      if (!category) {
        const m = /^(모의고사|내신|단어|문법|듣기)/.exec(rolled);
        if (m) { category = m[1]; subs.push("유형←롤업"); }
        else category = "기타";
      }
      if (!title) { title = category; subs.push("제목없음→유형"); }   // 실측 1건 — 유일키를 지키는 최후 폴백
      const sub = {};
      for (const [k, prop] of [["듣기", p["듣기점수"]], ["독해", p["독해점수"]],
                               ["어휘", p["어휘점수"]], ["어법", p["어법점수"]]]) {
        const v = read.number(prop);
        if (v != null) sub[k] = v;
      }
      return {
        row: {
          taken_on, title,
          category,
          score: read.number(p["점수"]),
          total: read.number(p["총점"]),
          raw_score: read.number(p["원점수"]),
          grade_band: read.select(p["등급"]),
          wrong_nos: read.text(p["오답번호"]) || null,
          status: read.status(p["상태"]),
          sub,
        },
        subs,
      };
    },
    selectCols: "id,member_id,taken_on,title,category,score,total,raw_score,grade_band,wrong_nos,status,sub,notion_page_id,notion_synced_at,updated_at",
    toNotion(row, studentPageId) {
      const sub = row.sub || {};
      return {
        // 시험 DB 의 title 속성은 이름이 빈 문자열이라 API 로 못 짚는다. 시험명텍스트가 이름을 진다.
        "날짜 1": W.date(row.taken_on),
        "시험명텍스트": W.text(row.title),
        "시험유형": W.select(row.category === "기타" ? null : row.category),
        "점수": W.number(row.score),
        "총점": W.number(row.total),
        "원점수": W.number(row.raw_score),
        "등급": W.select(row.grade_band),
        "오답번호": W.text(row.wrong_nos),
        ...(row.status ? { "상태": W.status(row.status) } : {}),
        "듣기점수": W.number(sub["듣기"]), "독해점수": W.number(sub["독해"]),
        "어휘점수": W.number(sub["어휘"]), "어법점수": W.number(sub["어법"]),
        "이름": W.relation(studentPageId),
        "sb_id": W.number(row.id),
      };
    },
  },

  homework: {
    db: DB.homework,
    key: ["member_id", "assigned_on", "title"],
    studentProp: "이름",
    checks: { status: ["우수", "완료", "미완료", "안 함"] },
    fromNotion(page) {
      const p = page.properties;
      const subs = [];
      // assigned_on 은 유일키의 일부다. NULL 이면 NULL 끼리 중복으로 안 잡혀
      // 재실행마다 행이 불어난다 — 작성일로 채우고 몇 건인지 센다.
      let assigned_on = read.date(p["날짜"]);
      if (!assigned_on) { assigned_on = kstDate(page.created_time); subs.push("날짜없음→작성일"); }
      // 과제명이 빈 행이 127건(실측) — 내용은 과제(본문)에 있다. 첫 줄을 이름으로 빌린다.
      let title = read.title(p["과제명"]);
      const body = read.text(p["과제"]) || null;
      if (!title && body) { title = body.split("\n")[0].slice(0, 80); subs.push("제목←본문"); }
      if (!title) { title = "과제"; subs.push("제목없음"); }
      return {
        row: {
          assigned_on,
          title,
          due_on: read.date(p["제출기한"]),
          submitted_on: read.date(p["제출일"]),
          status: read.select(p["상태"]),
          body,
          comment: read.text(p["특이사항 & 코멘트"]) || null,
        },
        subs,
      };
    },
    selectCols: "id,member_id,assigned_on,title,due_on,submitted_on,status,body,comment,notion_page_id,notion_synced_at,updated_at",
    toNotion(row, studentPageId) {
      return {
        "과제명": W.title(row.title),
        "날짜": W.date(row.assigned_on),
        "제출기한": W.date(row.due_on),
        "제출일": W.date(row.submitted_on),
        "상태": W.select(row.status),
        "과제": W.text(row.body),
        "특이사항 & 코멘트": W.text(row.comment),
        "이름": W.relation(studentPageId),
        "sb_id": W.number(row.id),
      };
    },
  },

  tuition: {
    db: DB.tuition,
    key: ["member_id", "period_label"],
    studentProp: "학생 DB",
    checks: { method: ["현금", "카드", "계좌이체", "기타"] },
    fromNotion(page) {
      const p = page.properties;
      const subs = [];
      const name = read.title(p["수강료명"]);
      const paid_on = read.date(p["수납일"]);
      // 회차 라벨 — '2026-03'. 수강료명에서 연·월을 찾고, 연도가 없으면 수납일→작성일 순으로 빌린다.
      let period_label = null;
      let m = /(\d{4})\s*[-.\/년]\s*(\d{1,2})\s*월?/.exec(name);
      if (m) period_label = `${m[1]}-${String(+m[2]).padStart(2, "0")}`;
      else if ((m = /(\d{1,2})\s*월/.exec(name))) {
        const y = (paid_on || kstDate(page.created_time)).slice(0, 4);
        period_label = `${y}-${String(+m[1]).padStart(2, "0")}`;
        subs.push("연도추정");
      } else if (name) { period_label = name; subs.push("라벨원문"); }
      else {   // 제목까지 빈 행(실측 1건) — 수납일의 달을 빌린다. 이름은 웹앱에서 고치면 된다.
        period_label = (paid_on || read.formulaDate(p["납부예상일"]) || kstDate(page.created_time)).slice(0, 7);
        subs.push("라벨←수납월");
      }
      // due_on 은 NOT NULL. 납부예상일(수식)이 정본이고, 비면 수납일→작성일로 메운다.
      let due_on = read.formulaDate(p["납부예상일"]);
      if (!due_on) { due_on = paid_on || kstDate(page.created_time); subs.push("예상일없음"); }
      return {
        row: {
          period_label,
          amount: read.number(p["금액"]),
          due_on, paid_on,
          method: read.select(p["수납방법"]),
        },
        subs,
      };
    },
    selectCols: "id,member_id,period_label,amount,due_on,paid_on,method,notion_page_id,notion_synced_at,updated_at",
    toNotion(row, studentPageId) {
      return {
        "수강료명": W.title(row.period_label),
        "금액": W.number(row.amount),
        "수납일": W.date(row.paid_on),
        "수납방법": W.select(row.method),
        "수납완료": W.checkbox(!!row.paid_on),
        "학생 DB": W.relation(studentPageId),
        "sb_id": W.number(row.id),
        // 납부예상일은 수식이라 못 쓴다. due_on 의 정본은 Supabase 다.
      };
    },
  },
};

/* roster 는 방향이 다르다 — 학생 DB 페이지는 사실상 안 건드린다(안내사항·전화번호가
 * 사는 곳이다). 아카이빙은 sb_id 한 칸만 밀고, page id 는 roster.notion_id 를 쓴다. */
export const ROSTER = {
  db: DB.students,
  pageIdCol: "notion_id",
  selectCols: "id,name,notion_id,notion_synced_at,updated_at",
  toNotion(row) { return { "sb_id": W.number(row.id) }; },
};
