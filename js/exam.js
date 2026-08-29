/* ===========================================================
 *  exam.js — 이 학생이 보는 시험
 *
 *  지금까지 시험은 `config.js` 에 박힌 상수 한 벌이었다.
 *  시험일도, 과제 기간도, 통과 기준도, 다룰 자료도 배포 전체에 하나씩.
 *  동대전고 2학년만 쓸 때는 맞는 말이었다.
 *
 *  학원 전체가 쓰면 그게 전부 틀린 말이 된다 —
 *  남대전고 고3에게 동대전고 시험일 기준 D-day 가 뜨고,
 *  "하루 1개씩 깨면 시험 전에 끝납니다" 라는 계산이 남의 날짜로 돌아간다.
 *
 *  그래서 **시험은 로그인한 학생에게 딸려 온다.** 서버의 `terms` 한 줄이다.
 *  아직 배정이 없으면 config 값으로 되돌아간다(옛 동작 그대로).
 * =========================================================== */

const Exam = {
  cur: null,          // {id, label, pack_id, exam_date, course_start, course_end, pass_pct, ...}

  set(term) {
    this.cur = term || null;
    return this.cur;
  },

  get id()      { return (this.cur && this.cur.id) || CONFIG.TERM_ID; },
  get packId()  { return (this.cur && this.cur.pack_id) || null; },
  get label()   { return (this.cur && this.cur.label) || CONFIG.APP_TITLE; },
  get date()    { return (this.cur && this.cur.exam_date) || CONFIG.EXAM_DATE; },
  get start()   { return (this.cur && this.cur.course_start) || CONFIG.COURSE_START; },
  get end()     { return (this.cur && this.cur.course_end) || CONFIG.COURSE_END; },
  get passPct() { return (this.cur && this.cur.pass_pct) || CONFIG.PASS_PCT; },

  /** 시험일까지 며칠. 음수면 지났다. */
  get dday() {
    const d = (s) => new Date(String(s) + "T00:00:00");
    return Math.round((d(this.date) - d(Daily.today())) / 864e5);
  },

  /** 화면에 쓰는 짧은 표기 — D-45 · 오늘 · 끝 */
  ddayLabel() {
    const n = this.dday;
    return n > 0 ? `D-${n}` : (n === 0 ? "오늘" : "끝");
  },

  /** 요일까지 붙인 날짜. 요일은 계산한다 — 문자열로 박아 두면 날짜가 바뀔 때 틀린 글자가 남는다. */
  dateLabel() {
    const d = new Date(String(this.date) + "T00:00:00");
    if (isNaN(d)) return String(this.date);
    return `${this.date} (${"일월화수목금토"[d.getDay()]})`;
  }
};
