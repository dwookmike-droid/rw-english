/* ===========================================================
 *  parts.js — 학습 파트 (학생이 골라서 통째로 끝내는 단위)
 *
 *  시간으로 쪼개지 않는다. **범위로 쪼갠다.**
 *  "오늘 12분 하기"가 아니라 "1과 17쪽 한글쓰기 25개 끝내기"다.
 *  끝이 보여야 끝까지 간다.
 *
 *  파트 = 범위 × 종류
 *
 *      범위   17쪽 · 18쪽 … 23쪽 · 전범위
 *      종류   한글쓰기 · 영어쓰기 · 동반의어 · 문장빈칸
 *
 *  기존 종이 단어시험(`학교프린트_단어시험_7회차`)과 같은 칸이다.
 *  학생이 "3회차 = 19쪽"으로 외워 온 그 구분을 그대로 쓴다.
 * =========================================================== */

const Parts = {
  /** 종류. 같은 어휘를 네 각도로 묻는다. */
  KINDS: [
    { id: "ko",    label: "한글쓰기",  desc: "영어를 보고 뜻",        icon: "가" },
    { id: "en",    label: "영어쓰기",  desc: "뜻을 보고 영어",        icon: "A" },
    { id: "cloze", label: "문장빈칸",  desc: "본문 문장의 빈칸",      icon: "▭" },
    { id: "sa",    label: "동반의어",  desc: "동의어·반의어로 찾기",  icon: "=" }
  ],

  kind(id) { return this.KINDS.find(k => k.id === id); },

  /**
   * 선택지에 쓸 뜻. **품사 표기를 뗀다.**
   *
   * 학교 어휘표는 품사 없이 `도시의` 라 적고 WORD TEST는 `a. 도시의` 라 적는다.
   * 그대로 섞어 놓으면 품사가 붙었는지 아닌지가 출처를 드러내고,
   * 그게 곧 답을 찍는 단서가 된다.
   */
  gloss(ko) {
    return String(ko || "")
      .replace(/^\s*(?:n|vt|vi|v|a|ad|adv|prep|conj|pron|int)\.\s*/i, "")
      .replace(/\s*(?:n|vt|vi|v|a|ad|adv|prep|conj|pron|int)\.\s*/gi, " ")
      .replace(/\s+/g, " ").trim() || String(ko || "");
  },

  /* ---------- 파트 목록 ---------- */

  /**
   * 지문을 **문단 소제목**으로 묶는다.
   *
   * 쪽(17쪽·18쪽)은 교과서 편집이 만든 경계라 내용이 중간에 잘린다.
   * 소제목은 내용의 경계다. "힙합의 메시지"는 21·22쪽에 걸쳐 있지만
   * 하나의 이야기라 한 덩어리로 외우는 편이 남는다.
   */
  /**
   * 파트 id 에 쓸 안정적인 열쇠.
   *
   * 예전에는 `${lesson}-s${배열순서}` 였다. 두 가지가 동시에 깨졌다.
   *   · 지문을 중간에 하나 끼우면 그 뒤 파트 id 가 통째로 밀려
   *     이미 클리어한 기록이 엉뚱한 파트를 가리킨다.
   *   · 다른 학교가 같은 교과서를 쓰면 같은 id 가 서로 다른 내용에 붙어
   *     대시보드에서 한 줄로 합쳐진다.
   *
   * 그래서 **시험 + 과 + 소제목**으로 짓는다. 순서가 아니라 내용이 열쇠다.
   */
  _slug(section, fallback) {
    const en = String(section || "").split("/")[0].trim();
    const base = (en || String(section || "") || String(fallback || ""))
      .toLowerCase()
      .replace(/[^a-z0-9가-힣]+/g, "-")
      .replace(/^-+|-+$/g, "");
    return base || String(fallback || "x");
  },

  _termKey() {
    return (typeof Exam !== "undefined" && Exam.id) || (window.CONFIG && CONFIG.TERM_ID) || "term";
  },

  sections() {
    const out = [];
    (Data.passages || []).forEach(p => {
      if (p.inScope === false) return;
      let s = out.find(x => x.section === p.section);
      if (!s) {
        out.push(s = {
          id: `${this._termKey()}:${p.lesson}:${this._slug(p.section, p.id)}`,
          lesson: p.lesson,
          section: p.section,
          title: this._ko(p.section),
          sub: this._en(p.section),
          pages: [], words: [], order: p.order
        });
      }
      s.pages.push(p.page);
      (p.words || []).forEach(w =>
        s.words.push({ ...w, from: p.label, section: p.section }));
    });
    out.forEach(s => { s.pageLabel = `${Math.min(...s.pages)}~${Math.max(...s.pages)}쪽`
      .replace(/^(\d+)~\1쪽$/, "$1쪽"); });
    return out;
  },

  /**
   * 전체 파트. 소제목마다 네 종류, 그리고 과마다 전범위 네 종류.
   *
   * 전범위를 따로 두는 이유 — 소제목별로 나눠 외우면 그 안에서만 기억한다.
   * 시험은 섞어서 나오므로 마지막에 전범위를 한 번 돌아야 한다.
   */
  all() {
    const out = [];
    const secs = this.sections();

    secs.forEach(sec => {
      this.KINDS.forEach(k => {
        const pool = this._poolFor(sec.words, k.id);
        if (pool.length < 5) return;
        out.push({
          id: `${sec.id}--${k.id}`,
          lesson: sec.lesson, scope: sec.id, kind: k.id,
          label: sec.title, sub: sec.sub, pageLabel: sec.pageLabel,
          count: pool.length, order: sec.order
        });
      });
    });

    // 과별 전범위
    const byLesson = {};
    secs.forEach(s => (byLesson[s.lesson] = byLesson[s.lesson] || []).push(s));
    Object.keys(byLesson).forEach(lesson => {
      const words = byLesson[lesson].flatMap(s => s.words);
      this.KINDS.forEach(k => {
        const pool = this._poolFor(words, k.id);
        if (pool.length < 5) return;
        out.push({
          id: `${this._termKey()}:${lesson}:all--${k.id}`,
          lesson, scope: `${this._termKey()}:${lesson}:all`, kind: k.id,
          label: "전범위", sub: `${byLesson[lesson].length}개 문단 통합`,
          pageLabel: "", count: pool.length, order: 999, isAll: true
        });
      });
    });

    return out;
  },

  /** 그 종류로 물을 수 있는 어휘만. 자료가 없으면 파트를 못 만든다. */
  _poolFor(words, kind) {
    if (kind === "cloze") return words.filter(w => w.sent && w.clozeEligible !== false && this._askable(w.en));
    if (kind === "sa") {
      return words.filter(w => {
        const sa = (w.synant || Data.sa(w.en));
        return sa && (sa.syn.length || sa.ant.length) && this._askable(w.en);
      });
    }
    if (kind === "en") return words.filter(w => this._askable(w.en));
    return words;                                // 한글쓰기는 전부 가능
  },

  /** 답이 영어 표제어인 문항을 만들어도 되는 말인가. */
  _askable(head) {
    return !/[~…+\/]|\bA\b|\bB\b|\bV\b/.test(head) && /^[A-Za-z][A-Za-z\- ]*$/.test(head);
  },

  /** 소제목은 `영어 / 우리말` 꼴이다. */
  _ko(section) {
    const parts = String(section || "").split("/");
    return (parts.length > 1 ? parts[parts.length - 1] : parts[0]).trim();
  },
  _en(section) {
    const parts = String(section || "").split("/");
    return parts.length > 1 ? parts[0].trim() : "";
  },

  /** 파트가 실제로 다룰 어휘. */
  wordsOf(part) {
    const secs = this.sections();
    const words = part.isAll
      ? secs.filter(s => s.lesson === part.lesson).flatMap(s => s.words)
      : (secs.find(s => s.id === part.scope) || { words: [] }).words;
    return this._poolFor(words, part.kind);
  },

  /* ---------- 클리어 기록 ---------- */

  _all() {
    const p = Store.state.progress;
    if (!p.parts) p.parts = {};
    return p.parts;
  },

  state(partId) {
    return this._all()[partId] || { done: false, best: 0, tries: 0, first: null };
  },

  isClear(partId) {
    const s = this.state(partId);
    return s.done && s.best >= Exam.passPct;
  },

  /**
   * 파트를 끝냈다고 적는다.
   *
   * 점수를 셋으로 남긴다.
   *   first  **첫 시도 점수** — 실력을 재는 값. 재시험으로 덮이지 않는다.
   *   best   최고 점수 — 학생이 다시 풀어 올리는 값. 클리어 판정은 이걸로 한다.
   *   last   직전 점수
   *
   * 최고점만 남기면 재시험 100점이 원점수를 덮어 대시보드에 전원 만점으로 보인다.
   * 첫 점수만 남기면 다시 풀 이유가 없어진다. 둘 다 필요하다.
   */
  finish(partId, score, total, sec) {
    const all = this._all();
    const cur = this.state(partId);
    const pct = total ? Math.round(100 * score / total) : 0;
    const now = Date.now();
    const isFirst = !cur.tries;
    all[partId] = {
      done: true,
      first: isFirst ? pct : (cur.first != null ? cur.first : pct),
      firstAt: isFirst ? now : (cur.firstAt || now),
      best: Math.max(cur.best || 0, pct),
      last: pct,
      tries: (cur.tries || 0) + 1,
      total, sec, at: now
    };
    Store.save();
    return all[partId];
  },

  /* ---------- 진행 현황 ---------- */

  /** 과별 진행률. 학생 대시보드 맨 위에 뜬다. */
  progress() {
    const parts = this.all();
    const byLesson = {};
    parts.forEach(p => {
      const g = byLesson[p.lesson] = byLesson[p.lesson] || {
        lesson: p.lesson,
        label: ((Data.lessons || []).find(x => x.id === p.lesson) || {}).label
          || (p.label || "").replace(" 전범위", "").split("·")[0].trim(),
        total: 0, clear: 0, words: 0, wordsClear: 0
      };
      // 전범위 파트는 같은 어휘를 다시 세므로 진행률에서 뺀다.
      if (p.isAll) return;
      g.total++; g.words += p.count;
      if (this.isClear(p.id)) { g.clear++; g.wordsClear += p.count; }
    });
    return Object.values(byLesson);
  },

  /** 전체 한 줄 요약. */
  overall() {
    const g = this.progress();
    const total = g.reduce((s, x) => s + x.total, 0);
    const clear = g.reduce((s, x) => s + x.clear, 0);
    return { total, clear, pct: total ? Math.round(100 * clear / total) : 0 };
  }
};
