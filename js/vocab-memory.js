/* ===========================================================
 *  vocab-memory.js — 단어별 기억 상태 (누적 오답으로 다음 분량을 정한다)
 *
 *  한 바퀴 돌고 나면 학생마다 **못 외우는 단어**가 쌓인다.
 *  그걸 버리지 않고 다음 날 분량에 반영한다.
 *
 *  라이트너 상자 방식이다. 단어마다 상자 번호를 매기고,
 *  맞히면 위 상자로 올려 다음에 늦게 만나고, 틀리면 1번으로 떨어뜨려 바로 다시 만난다.
 *
 *      상자 1  다음 날        ← 방금 틀린 것
 *      상자 2  이틀 뒤
 *      상자 3  나흘 뒤
 *      상자 4  이레 뒤
 *      상자 5  열나흘 뒤      ← 외운 것. 시험 직전에만 다시
 *
 *  같은 단어를 며칠에 걸쳐 **틀린 것은 자주, 외운 것은 드물게** 만나게 하는 것이
 *  같은 시간에 더 많이 남기는 길이다. 다 똑같이 돌리면 이미 아는 단어에
 *  시간을 쓰고 모르는 단어는 계속 모른 채로 남는다.
 * =========================================================== */

const VocabMemory = {
  // 상자별 다시 만날 간격(일). 뒤로 갈수록 벌어진다.
  GAPS: [1, 2, 4, 7, 14],
  MAX_BOX: 5,

  _all() {
    const p = Store.state.progress;
    if (!p.vocabBox) p.vocabBox = {};
    return p.vocabBox;
  },

  /** 단어 하나의 기억 상태. 처음 보는 단어면 상자 1에서 시작한다. */
  get(en) {
    const all = this._all();
    return all[en] || { box: 1, right: 0, wrong: 0, last: null, streak: 0 };
  },

  /**
   * 채점 결과를 반영한다.
   *
   * 틀리면 **상자 1로 떨어뜨린다.** 한 칸만 내리면 어중간하게 아는 상태로
   * 오래 남아 시험 때 무너진다.
   */
  record(en, ok, today) {
    const all = this._all();
    const cur = this.get(en);
    const next = ok
      ? { ...cur, box: Math.min(this.MAX_BOX, cur.box + 1),
          right: cur.right + 1, streak: cur.streak + 1 }
      : { ...cur, box: 1, wrong: cur.wrong + 1, streak: 0 };
    next.last = today;
    all[en] = next;
    return next;
  },

  /** 오늘 다시 만나야 하는가. 아직 안 본 단어는 항상 그렇다. */
  isDue(en, today) {
    const s = this.get(en);
    if (!s.last) return true;
    const gap = this.GAPS[Math.min(s.box, this.MAX_BOX) - 1];
    const days = Math.round(
      (new Date(today + "T00:00:00") - new Date(s.last + "T00:00:00")) / 864e5);
    return days >= gap;
  },

  /**
   * 먼저 볼 순서. 작을수록 앞이다.
   *
   *   1) 아직 안 본 것
   *   2) 상자가 낮은 것 — 자꾸 틀리는 것
   *   3) 틀린 횟수가 많은 것
   */
  priority(en, today) {
    const s = this.get(en);
    if (!s.last) return -1;
    return s.box * 10 - Math.min(s.wrong, 9);
  },

  /** 아직 못 외운 단어들. 대시보드와 시험 직전 복습에 쓴다. */
  weak(minWrong) {
    const all = this._all();
    return Object.keys(all)
      .filter(en => all[en].wrong >= (minWrong || 2) && all[en].box <= 2)
      .sort((a, b) => all[b].wrong - all[a].wrong)
      .map(en => ({ en, ...all[en] }));
  },

  /** 전체 요약. 학습 현황 화면에 쓴다. */
  summary() {
    const all = this._all();
    const box = [0, 0, 0, 0, 0];
    let wrong = 0;
    Object.keys(all).forEach(en => {
      box[Math.min(all[en].box, this.MAX_BOX) - 1]++;
      wrong += all[en].wrong;
    });
    return { seen: Object.keys(all).length, box, wrongTotal: wrong,
             mastered: box[this.MAX_BOX - 1] };
  }
};
