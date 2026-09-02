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

/** 005 에서 웹으로 들여온 세 표의 노션 쪽 DB id.
 *  상담일지는 OPS-HUB 에 인라인으로 걸린 블록 id 와 데이터소스 id 가 다르다.
 *  어느 쪽이 /databases/{id}/query 를 받는지는 워크스페이스마다 달라서
 *  후보를 둘 다 적어 두고 실행 시점에 되는 쪽을 고른다(notion-import-ops.mjs). */
export const DB_OPS = {
  classes:     ["2fbf16f670cb81529a4ce320dacdc879"],   // 이름만 빌린다. 웹에 클래스 표는 없다
  messages:    ["ed6525790df3472084a41767c191ceab"],
  lesson_logs: ["110fc8f0aed04df791f24fbaeaff3ec0", "3fade5fce02640b38dd1a883a366f475"],
  // 주의: OPS-HUB 에 인라인으로 보이는 "상담일지 보기"(2fbf…925)는 **링크된 뷰**라
  // /databases/{id}/query 가 400 을 낸다. 진짜 DB 는 아래 것이다(관리자 영역 목록에 있다).
  counseling:  ["2fbf16f670cb81928b32f4ce78645dc1"],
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
  relationAll: (p) => (p?.relation || []).map((r) => r.id),
  multi: (p) => (p?.multi_select || []).map((o) => o.name),
  phone: (p) => p?.phone_number ?? null,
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
  relationMany: (ids) => ({ relation: (ids || []).filter(Boolean).map((id) => ({ id })) }),
  multi: (names) => ({ multi_select: (names || []).filter(Boolean).map((name) => ({ name })) }),
  datetime: (v) => ({ date: v ? { start: new Date(v).toISOString() } : null }),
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

/* ===========================================================
 *  TABLES_OPS — 005 에서 들여온 세 표
 *
 *  위의 TABLES 와 **모양이 다르다.** 저기는 한 행이 원생 한 명의 것이라
 *  `studentProp` relation 하나로 주인이 정해진다. 여기는 그렇지 않다.
 *
 *      messages     원생이 없을 수 있다 (전체 공지)
 *      lesson_logs  원생이 여럿이다 (반 단위 한 줄 + 참여 학생 배열)
 *      counseling   원생이 아직 아닐 수 있다 (등록 전 상담이 이 표의 절반)
 *
 *  그래서 notion-import.mjs 의 루프에 못 태운다. 그 루프는 이미 한 번
 *  본 실행을 마쳤고 멱등을 보장하는 코드라 손대는 쪽이 더 위험하다.
 *  이 셋은 notion-import-ops.mjs 가 따로 가져온다.
 *  아카이빙(push)은 같은 루프를 쓴다 — 거기서 원생에 기대는 건 한 줄뿐이다.
 *
 *  fromNotion(page, ctx) 의 ctx: { memberByPage, memberByName, className }
 * =========================================================== */
export const TABLES_OPS = {
  // 노션 발송 이력은 0건이다(진단서가 지적한 그 0건). 가져올 것이 없으므로 push 전용.
  messages: {
    db: DB_OPS.messages[0],
    dbAlt: DB_OPS.messages.slice(1),
    importable: false,
    selectCols: "id,member_id,sent_at,kind,channel,status,title,body,notion_page_id,notion_synced_at,updated_at",
    toNotion(row, studentPageId, name) {
      return {
        "제목": W.title(row.title || `${row.kind} · ${name || ""}`.trim()),
        "발송일시": W.datetime(row.sent_at),
        "발송채널": W.select(row.channel),
        // '학부모링크' 는 노션 select 에 없는 이름이다. 노션은 없는 옵션을 받으면 만든다.
        "발송 종류": W.select(row.kind),
        "발송상태": W.select(row.status),
        "발송내용": W.text(row.body),
        "학생": W.relation(studentPageId),
        "sb_id": W.number(row.id),
      };
    },
  },

  lesson_logs: {
    db: DB_OPS.lesson_logs[0],
    dbAlt: DB_OPS.lesson_logs.slice(1),
    // 열쇠는 **노션 페이지**다. `(날짜, 제목)` 이 아니다 —
    // 제목이 "수요일"·"금요일" 이라 같은 날 여러 반이 같은 제목을 갖는다(007).
    key: ["notion_page_id"],
    // 노션 '대분류' 와 종류별 내용 칸의 짝. detail jsonb 의 키가 곧 이 왼쪽 값이다.
    kinds: ["문법", "독해", "회화", "단어", "듣기", "쓰기", "토익LC", "토익RC", "내신"],
    fromNotion(page, ctx) {
      const p = page.properties;
      const subs = [];
      let on_date = read.date(p["날짜"]);
      if (!on_date) { on_date = kstDate(page.created_time); subs.push("날짜없음→작성일"); }

      // 클래스는 relation 이다. 웹에는 클래스 표가 없으므로 **이름만** 빌려 텍스트로 둔다.
      const classIds = read.relationAll(p["클래스"]);
      const class_label = classIds.map((id) => ctx.className.get(nid(id))).filter(Boolean).join(", ") || null;

      let title = read.title(p["Name"]);
      if (!title) { title = class_label || "수업"; subs.push("제목←클래스"); }

      const detail = {};
      for (const k of TABLES_OPS.lesson_logs.kinds) {
        const v = read.text(p[`${k}내용`]);
        if (v) detail[k] = v;
      }
      // 참여 학생 — 명단에 없는 사람(성인·퇴원)은 조용히 빠진다. 행 자체는 남는다.
      const member_ids = [];
      for (const id of read.relationAll(p["참여 학생"])) {
        const m = ctx.memberByPage.get(nid(id));
        if (m) member_ids.push(m.id); else subs.push("참여학생제외");
      }
      return {
        row: {
          on_date, title, class_label,
          tags: read.multi(p["대분류"]),
          body: read.text(p["수업내용"]) || null,
          detail, member_ids,
        },
        subs,
      };
    },
    selectCols: "id,on_date,title,class_label,tags,body,detail,member_ids,notion_page_id,notion_synced_at,updated_at",
    toNotion(row, _studentPageId, _name, studentByMember) {
      const props = {
        "Name": W.title(row.title),
        "날짜": W.date(row.on_date),
        "대분류": W.multi(row.tags),
        "수업내용": W.text(row.body),
        "참여 학생": W.relationMany((row.member_ids || []).map((id) => studentByMember?.get(id)?.notion_id)),
        "sb_id": W.number(row.id),
        // '클래스' 는 relation 이라 이름만으로 못 건다. class_label 의 정본은 Supabase 다.
      };
      for (const k of TABLES_OPS.lesson_logs.kinds) props[`${k}내용`] = W.text((row.detail || {})[k]);
      return props;
    },
  },

  counseling: {
    db: DB_OPS.counseling[0],
    dbAlt: DB_OPS.counseling.slice(1),
    key: ["notion_page_id"],
    /* 노션 상담일지의 실제 속성은 넷뿐이다 — 날짜(date) · 클래스(rollup) ·
     * 상담내용(rich_text) · 이름(**relation**, 학생 DB). title 속성은 이름이
     * 비어 있고 값도 12행 전부 비어 있다.
     *
     * 상담유형·학년·후속조치·다음 상담일·등록완료는 **노션에 칸이 없다.**
     * 웹에서만 산다. 보내면 400 이 나므로 toNotion 에도 넣지 않는다. */
    fromNotion(page, ctx) {
      const p = page.properties;
      const subs = [];
      let on_date = read.date(p["날짜"]);
      if (!on_date) { on_date = kstDate(page.created_time); subs.push("날짜없음→작성일"); }

      // 이름은 학생 relation 에서 온다. 등록 전 상담은 그 relation 이 비어 있고,
      // 그때는 이름을 지어내지 않는다 — 웹에서 사람이 채운다.
      const sid = read.relation1(p["이름"]);
      const m = sid ? ctx.memberByPage.get(nid(sid)) : null;
      if (m) subs.push("원생연결"); else subs.push("이름없음");

      return {
        row: {
          on_date,
          name: m ? m.name : "무명",
          member_id: m ? m.id : null,
          body: read.text(p["상담내용"]) || null,
        },
        subs,
      };
    },
    selectCols: "id,member_id,on_date,name,kind,school_label,grade,body,follow_up,next_on,enrolled,notion_page_id,notion_synced_at,updated_at",
    toNotion(row, studentPageId) {
      return {
        "날짜": W.date(row.on_date),
        "상담내용": W.text(row.body),
        "이름": W.relation(studentPageId),
        "sb_id": W.number(row.id),
      };
    },
  },
};

/** 아카이빙은 일곱 표를 한 바퀴에 민다. */
export const TABLES_ALL = { ...TABLES, ...TABLES_OPS };
