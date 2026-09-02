/* ===========================================================
 *  backend.js — 저장소를 갈아 끼우는 자리
 *
 *  화면 코드는 어디에 저장되는지 몰라야 한다.
 *  `Store` 와 `API` 는 이 인터페이스만 부르고, 실제 전송은 어댑터가 한다.
 *
 *      CONFIG.BACKEND = "sheets"    Google Apps Script + 스프레드시트 (지금)
 *                     = "supabase"  Postgres + RLS (아카이빙용)
 *
 *  왜 이렇게 나누나 — 시트 한 칸에 진도를 통째로 넣는 구조로는
 *  시험을 넘어 기록을 쌓을 수 없다(한 칸 5만 자). 그렇다고 하루아침에
 *  갈아탈 수도 없어서, **두 벌을 동시에 두고 한 줄로 왕복**할 수 있게 한다.
 *
 *  ── 인터페이스 ─────────────────────────────────────────────
 *    enabled                       설정이 채워져 있는가
 *    login(name, klass, pin)       → {ok, sid, progress, isNew}
 *    loadProgress(sid)             → progress | null
 *    saveProgress(sid, progress)   → {ok}
 *    saveProgressNow(sid, prog)    앱을 떠날 때(비동기 보장 없음)
 *    submit(payload)               한 판의 결과 + 오답
 *    report(payload)               문항 오류 신고
 *    history()                     → {terms, parts, attempts}  (내 기록)
    wrongItems(termId)            → [{word, prompt, answer, given, at}]
    adminSnapshot(cred)           → {ok, students, results, progress, now}
 *
 *  어느 어댑터든 **같은 모양**을 돌려준다. 특히 `progress` 는 지금 화면들이
 *  쓰는 그 모양 그대로다(parts·vocabBox·wrong·results·streak).
 *  그래야 home.js·parts.js·admin.js 를 건드리지 않는다.
 * =========================================================== */

const Backend = {
  get name() { return String((window.CONFIG && CONFIG.BACKEND) || "sheets").toLowerCase(); },

  get impl() {
    if (this.name === "supabase" && typeof SupabaseBackend !== "undefined") return SupabaseBackend;
    return SheetsBackend;
  },

  get enabled() { try { return !!this.impl.enabled; } catch (e) { return false; } },

  /**
   * 로그인. `profile` 은 {name, class, grade, schoolId, schoolCode}.
   * 백엔드가 없으면 기기 안에서만 도는 '로컬 모드'로 통과시킨다.
   */
  async login(profile, pin) {
    const p = typeof profile === "string" ? { name: profile } : (profile || {});
    if (!this.enabled) return { ok: true, sid: "local:" + p.name, progress: null, local: true };
    return this.impl.login(p, pin);
  },

  /** 로그인 화면에 뿌릴 학교 목록(어댑터가 지원하면). */
  async schools() { return this.impl.schools ? this.impl.schools() : []; },

  /** 학생이 친 학교 이름 → 등록된 학교. 못 맞히면 null. */
  async resolveSchool(text) { return this.impl.resolveSchool ? this.impl.resolveSchool(text) : null; },

  /** 지금 볼 시험 한 줄. */
  async currentTerm() { return this.impl.currentTerm ? this.impl.currentTerm() : null; },

  async loadProgress(sid) {
    if (!this.enabled) return null;
    return this.impl.loadProgress ? this.impl.loadProgress(sid) : null;
  },

  async saveProgress(sid, progress) {
    if (!this.enabled) return { ok: false, offline: true };
    return this.impl.saveProgress(sid, progress);
  },

  saveProgressNow(sid, progress) {
    if (!this.enabled) return;
    try { this.impl.saveProgressNow(sid, progress); } catch (e) {}
  },

  /**
   * 학생 '내 기록' — 시험을 넘어 쌓인 파트·시도.
   * 어댑터가 없으면 null. 화면은 이 기기 기록으로 되돌아간다.
   */
  async history() {
    if (!this.enabled || !this.impl.history) return null;
    const sid = (Store.state.student || {}).sid;
    return this.impl.history(sid);
  },

  /** 틀린 문항. `termId` 가 없으면 전체 시험. */
  async wrongItems(termId, limit) {
    if (!this.enabled || !this.impl.wrongItems) return null;
    return this.impl.wrongItems(termId, limit);
  },

  async submit(payload) {
    if (!this.enabled) return { ok: false, offline: true };
    return this.impl.submit(payload);
  },

  async report(payload) {
    if (!this.enabled) return { ok: false, offline: true };
    return this.impl.report(payload);
  },

  /* ---------- 학원 운영 ---------- */
  //  어댑터가 이 자리를 안 채우면 화면은 "이 저장소로는 안 됩니다"를 띄운다.
  //  시트 방식에는 출결·성적을 담을 자리가 없다(진도 한 칸이 5만 자에서 막힌다).

  async teacherSignIn(cred) {
    if (!this.enabled || !this.impl.teacherSignIn) return { ok: false, reason: "backend" };
    return this.impl.teacherSignIn(cred);
  },

  async members() {
    if (!this.enabled || !this.impl.members) return null;
    return this.impl.members();
  },

  async attendanceOn(ymd) {
    if (!this.enabled || !this.impl.attendanceOn) return null;
    return this.impl.attendanceOn(ymd);
  },

  async markAttendance(rows) {
    if (!this.enabled || !this.impl.markAttendance) return { ok: false, offline: true };
    return this.impl.markAttendance(rows);
  },

  async parentLinks() {
    if (!this.enabled || !this.impl.parentLinks) return null;
    return this.impl.parentLinks();
  },

  async parentLinkIssue(memberId, last4) {
    if (!this.enabled || !this.impl.parentLinkIssue) return { ok: false, offline: true };
    return this.impl.parentLinkIssue(memberId, last4);
  },

  async examRecent() {
    if (!this.enabled || !this.impl.examRecent) return null;
    return this.impl.examRecent();
  },

  async examSave(rows) {
    if (!this.enabled || !this.impl.examSave) return { ok: false, offline: true };
    return this.impl.examSave(rows);
  },

  async tuitionAll() {
    if (!this.enabled || !this.impl.tuitionAll) return null;
    return this.impl.tuitionAll();
  },

  async tuitionSave(rows) {
    if (!this.enabled || !this.impl.tuitionSave) return { ok: false, offline: true };
    return this.impl.tuitionSave(rows);
  },

  async memberUpdate(id, patch) {
    if (!this.enabled || !this.impl.memberUpdate) return { ok: false, offline: true };
    return this.impl.memberUpdate(id, patch);
  },

  async memberDetail(memberId, studentId) {
    if (!this.enabled || !this.impl.memberDetail) return null;
    return this.impl.memberDetail(memberId, studentId);
  },

  async attendanceNote(memberId, ymd, note) {
    if (!this.enabled || !this.impl.attendanceNote) return { ok: false, offline: true };
    return this.impl.attendanceNote(memberId, ymd, note);
  },

  async homeworkRecent() {
    if (!this.enabled || !this.impl.homeworkRecent) return null;
    return this.impl.homeworkRecent();
  },

  async homeworkSave(rows) {
    if (!this.enabled || !this.impl.homeworkSave) return { ok: false, offline: true };
    return this.impl.homeworkSave(rows);
  },

  async attendanceRange(fromYmd) {
    if (!this.enabled || !this.impl.attendanceRange) return null;
    return this.impl.attendanceRange(fromYmd);
  },

  /* ---- 수업일지 · 상담 · 발송 이력 (005) ---- */

  async lessonRecent(limit) {
    if (!this.enabled || !this.impl.lessonRecent) return null;
    return this.impl.lessonRecent(limit);
  },

  async lessonSave(row) {
    if (!this.enabled || !this.impl.lessonSave) return { ok: false, offline: true };
    return this.impl.lessonSave(row);
  },

  async counselRecent(limit) {
    if (!this.enabled || !this.impl.counselRecent) return null;
    return this.impl.counselRecent(limit);
  },

  async counselSave(row) {
    if (!this.enabled || !this.impl.counselSave) return { ok: false, offline: true };
    return this.impl.counselSave(row);
  },

  async messageRecent(limit) {
    if (!this.enabled || !this.impl.messageRecent) return null;
    return this.impl.messageRecent(limit);
  },

  async messageLog(memberId, kind, channel, title, body) {
    if (!this.enabled || !this.impl.messageLog) return { ok: false, offline: true };
    return this.impl.messageLog(memberId, kind, channel, title, body);
  },

  /* ---- 숙제 검사 알림 (006) ---- */

  async homeworkPending() {
    if (!this.enabled || !this.impl.homeworkPending) return [];
    return this.impl.homeworkPending();
  },

  async adminSnapshot(cred, opts) {
    if (!this.enabled) return { ok: false, offline: true };
    return this.impl.adminSnapshot(cred, opts);
  },

  /** 세션 끊기. 어댑터가 지원하면 부른다. */
  signOut() { try { this.impl.signOut && this.impl.signOut(); } catch (e) {} },

  /**
   * 세션이 끊겼을 때 화면에 알리는 자리.
   * 저장이 401/403 으로 막히는데 아무 말이 없으면 학생은 다 저장된 줄 안다.
   */
  onAuthLost: null,

  /** 대시보드 로그인 화면이 무엇을 물어야 하는가. 어댑터마다 다르다. */
  get adminAuth() {
    return this.name === "supabase" ? "email" : "key";
  }
};
