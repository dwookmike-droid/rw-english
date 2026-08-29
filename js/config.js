/* ===========================================================
 *  설정 파일 — 배포 시 여기만 수정하면 됩니다.
 *  2026 2학기 중간고사 · 동대전고 2학년 · 데일리 과제
 * =========================================================== */
window.CONFIG = {
  // Google Apps Script 웹앱 배포 URL.
  // 비워두면 '로컬 전용 모드' — 진도와 점수가 기기에만 남고
  // 선생님 대시보드로는 안 올라갑니다.
  //
  // ⚠ 아래 주소는 1학기 기말 때 쓰던 것입니다. 2학기용으로 새로 배포하고
  //   여기를 바꿔야 1학기 기록과 섞이지 않습니다. SETUP.md B절 참고.
  APPS_SCRIPT_URL: "",

  // ── 저장소 고르기 ──────────────────────────────────────────
  //   "sheets"    Apps Script + 스프레드시트 (지금까지 쓰던 것)
  //   "supabase"  Postgres + RLS — 시험을 넘어 기록을 쌓는다
  // 아래 SUPABASE_* 를 채우고 이 값을 바꾸면 그 자리에서 갈아탄다.
  BACKEND: "supabase",

  SUPABASE_URL: "https://abaakjkidxsnfigqfcbx.supabase.co",
  SUPABASE_ANON_KEY: "sb_publishable_v1VeCcFo-iQzeP4tpug0ew_AIkyzaSI",

  // 이 시험의 식별자. 파트 점수는 여기에 묶이고, 단어 기억은 안 묶인다.
  // 다음 시험에는 이 값만 새로 준다 — 지난 기록은 그대로 남는다.
  TERM_ID: "ddj-2026-2-mid",

  // PIN 4자리를 Supabase 비밀번호로 쓸 때 붙이는 꼬리(최소 6자 정책).
  PIN_SUFFIX: "-ddj",

  // 카카오 JavaScript 키 (학생용 '결과 공유하기' 버튼에만 사용 — 선택).
  KAKAO_JS_KEY: "",

  // 시험 첫날 (D-day 카운트다운)
  EXAM_DATE: "2026-10-12",

  APP_TITLE: "동대전고2 2학기 중간고사",
  APP_SUBTITLE: "데일리 과제 · 영어II 1과·2과",

  CLASSES: ["S반", "A반"],

  // 통과 기준(%) — 이 점수 미만이면 그날 안에 재시험
  PASS_PCT: 80,

  // 1학기 기말 때 쓰던 도구들(유형별 훈련·실전 모의고사·스피드 퀴즈·본문 빈칸·독해 모음).
  // 그 문항들은 **올림포스 1학기 자료**(data/bank.json·reading.json)라 이번 시험범위가 아니다.
  // 켜 두면 학생이 범위 밖 문제를 풀고 그 점수가 선생님 시트에 쌓인다.
  // 2학기 콘텐츠를 채우기 전까지는 꺼 둔다.
  LEGACY_TOOLS: false,

  // ── 데일리 과제 ────────────────────────────────────────────
  // 과제가 도는 기간. 이 안에서 오늘이 며칠째인지 계산합니다.
  COURSE_START: "2026-08-27",
  COURSE_END: "2026-10-11",

  // 하루 네 블록. 순서대로 이어집니다. 학생은 고르지 않습니다.
  // minutes 는 화면에 뜨는 목표 시간입니다. 넘겨도 막지 않습니다.
  BLOCKS: [
    { id: "vocab",   label: "단어",         minutes: 12 },
    { id: "grammar", label: "문법",         minutes: 12 },
    { id: "reading", label: "지문내용",     minutes: 20 },
    { id: "mock",    label: "실전내신테스트", minutes: 16 }
  ],

  // 하루 분량. 날짜별로 미리 정해 두어 학생이 범위를 고르지 않게 합니다.
  DAILY: {
    vocabCards: 20,      // 넘겨 볼 카드 수 상한 (12분을 지키려는 값)
    vocabQuiz: 15,       // 단어 확인시험 문항 수
    grammarOX: 8,        // 참거짓
    grammarUnderline: 2, // 밑줄 어법
    // 하루에 다룰 지문 수. 고정이 아니다.
    //
    // 수업에서 올림포스를 한 번에 3~4지문 나가기 때문에, 하루 1지문으로는
    // 다음 수업 전에 못 따라잡고 계속 밀린다. 그래서 **아직 회독을 못 한
    // 지문이 쌓인 만큼 자동으로 늘린다.** 다 따라잡으면 다시 1개로 돌아온다.
    readingMin: 1,
    readingMax: 3,
    mockQuestions: 5
  },

  // 회독 간격 — 수업에서 배운 뒤 며칠째에 무엇으로 다시 만날지.
  // 간격을 두고 다시 봐야 남습니다. 붙여서 세 번 보면 카드 위치를 외웁니다.
  REVIEW: {
    // 2회독: 배운 다음 날부터 나흘째까지. 3회독: 닷새째부터.
    secondFrom: 1, secondTo: 4,
    thirdFrom: 5,
    // 회독마다 묻는 방식을 바꿉니다. 뜻만 세 번 보면 단어를 안 외웁니다.
    ask: { 1: "meaning", 2: "cloze", 3: "synant" }
  },

  // 밀린 날 처리 — 못 한 분량은 회독에만 얹고 새 지문은 안 밀어 넣습니다.
  // 이틀 밀렸다고 120분이 되면 그날로 포기합니다.
  // 밀린 날 처리 + 못 외운 단어 끌어오기.
  //   weakWords  매일 지문 밖에서 데려올 '자꾸 틀리는 단어' 수
  //   maxExtraWords  밀린 날에 더 얹을 상한
  CARRYOVER: { reviewOnly: true, weakWords: 8, maxExtraWords: 20 },

};
