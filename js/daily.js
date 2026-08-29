/* ===========================================================
 *  daily.js — 오늘 과제 (데일리 과제의 첫 화면이자 뼈대)
 *
 *  학생이 그날 무엇을 할지 생각하지 않게 하는 것이 목적이다.
 *  들어오면 오늘 카드 하나가 떠 있고, 시작을 누르면 네 블록이
 *  순서대로 이어진다. 고를 것도 찾을 것도 없다.
 *
 *  하루 분량은 **날짜로 결정된다.** 무작위가 아니라 날짜만 알면
 *  같은 분량이 나온다. 기기를 바꾸거나 다시 들어와도 그대로다.
 * =========================================================== */

const Daily = {
  /* ---------- 날짜 계산 ---------- */

  _d(str) { return new Date(str + "T00:00:00"); },

  /**
   * 날짜를 `YYYY-MM-DD` 로. **로컬(한국) 기준이다.**
   *
   * `toISOString()` 을 쓰면 안 된다. 그쪽은 UTC로 바꿔서 찍기 때문에
   * 한국 시간 자정~오전 9시 사이에는 하루 전 날짜가 나온다.
   * 화면에 뜬 날짜와 기록에 남는 날짜가 어긋나면 그날 과제를 다 하고도
   * 안 한 것으로 남는다.
   */
  _ymd(d) {
    const p = n => ("0" + n).slice(-2);
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
  },

  /** 오늘. core.js 의 `todayStr()` 은 UTC 기준이라 여기서는 쓰지 않는다. */
  today() { return this._ymd(new Date()); },

  /** 과제 기간의 며칠째인가. 0부터 센다. 기간 밖이면 양 끝으로 붙인다. */
  dayIndex(dateStr) {
    const start = this._d(Exam.start);
    const cur = this._d(dateStr || this.today());
    const n = Math.round((cur - start) / 864e5);
    return Math.max(0, Math.min(this.totalDays() - 1, n));
  },

  totalDays() {
    return Math.round(
      (this._d(Exam.end) - this._d(Exam.start)) / 864e5) + 1;
  },

  dateOf(idx) {
    const d = this._d(Exam.start);
    d.setDate(d.getDate() + idx);     // 로컬 기준으로 날짜를 민다
    return this._ymd(d);
  },

  /** 기간이 시작되기 전이거나 끝난 뒤인가. */
  outOfRange(dateStr) {
    const t = this._d(dateStr || this.today());
    return t < this._d(Exam.start) || t > this._d(Exam.end);
  },

  dDay() {
    return Math.round((this._d(Exam.date) - this._d(this.today())) / 864e5);
  },

  label(dateStr) {
    const d = this._d(dateStr), W = "일월화수목금토";
    return `${d.getMonth() + 1}/${d.getDate()}(${W[d.getDay()]})`;
  },

  /* ---------- 기록 ---------- */

  _all() {
    const p = Store.state.progress;
    if (!p.daily) p.daily = {};
    return p.daily;
  },

  /**
   * 그날 기록. `{vocab:{done,pct,sec}, grammar:{...}, ...}`
   *
   * `write` 를 주지 않으면 **읽기 전용**이라 빈 껍데기를 만들지 않는다.
   * 밀린 날을 세느라 지난 날짜를 훑는데, 그때마다 칸을 만들면
   * 손대지도 않은 날이 기록에 남아 대시보드에서 한 날처럼 보인다.
   */
  dayRec(dateStr, write) {
    const all = this._all();
    if (!all[dateStr]) {
      if (!write) return {};
      all[dateStr] = {};
    }
    return all[dateStr];
  },

  isDone(dateStr, blockId) {
    const b = this.dayRec(dateStr)[blockId];
    return !!(b && b.done);
  },

  doneCount(dateStr) {
    return CONFIG.BLOCKS.filter(b => this.isDone(dateStr, b.id)).length;
  },

  allDone(dateStr) { return this.doneCount(dateStr) === CONFIG.BLOCKS.length; },

  /**
   * 블록 하나를 끝냈다고 적는다.
   * 시트에는 `section`=날짜, `kind`=블록 이름으로 올라간다.
   * 선생님 대시보드가 이 두 값으로 집계한다.
   */
  finishBlock(dateStr, blockId, res) {
    const rec = this.dayRec(dateStr, true);   // 여기서만 칸을 만든다
    res = res || {};

    // **첫 시험 점수를 남긴다.** 재시험을 치면 대개 만점이 나오는데,
    // 그것으로 덮으면 대시보드에 전원이 100점으로 보인다.
    // 실력은 첫 시험이고, 재시험은 "그날 안에 메웠는가"다.
    const first = res.firstScore != null ? res.firstScore : res.score;
    const firstTotal = res.firstTotal != null ? res.firstTotal : res.total;

    rec[blockId] = {
      done: true,
      pct: firstTotal ? Math.round(100 * first / firstTotal) : null,
      score: first, total: firstTotal,
      retried: !!res.retried,        // 재시험을 거쳤는가
      sec: res.duration || null,     // 재시험 시간까지 포함한 총 소요
      at: Date.now()
    };
    Store.bumpStreak();
    Store.save();

    const block = CONFIG.BLOCKS.find(b => b.id === blockId);
    API.submit({
      section: dateStr,
      kind: (block ? block.label : blockId) + (res.retried ? " (재시험)" : ""),
      score: first || 0,
      total: firstTotal || 0,
      pct: rec[blockId].pct || 0,
      duration: res.duration || 0,
      wrong: res.wrong || []
    });
  },

  /* ---------- 밀린 날 ---------- */

  /**
   * 오늘까지 손대지 않은 날의 수.
   *
   * 밀린 분량은 **회독에만 얹는다.** 신규를 밀어 넣으면 이틀 밀린 학생의
   * 하루가 120분이 되고, 그러면 그날로 그만둔다.
   */
  missedDays(dateStr) {
    const today = this.dayIndex(dateStr);
    let n = 0;
    for (let i = 0; i < today; i++) {
      if (this.doneCount(this.dateOf(i)) === 0) n++;
    }
    return n;
  },

  /* ---------- 진도 ---------- */

  /** 지문 하나를 id로 찾는다. */
  passage(id) {
    return (Data.passages || []).find(p => p.id === id) || null;
  },

  /**
   * 그날까지 **수업에서 배운** 지문. 배운 날짜와 며칠 지났는지를 함께 준다.
   *
   * 데일리 과제는 여기 든 것만 다룬다. 아직 안 배운 지문은 안 나온다.
   * 1회독(첫 해석)은 수업에서 하기 때문이다.
   */
  learnedBy(dateStr) {
    const table = (Data.syllabus && Data.syllabus["진도"]) || {};
    const today = this._d(dateStr);
    const out = [];
    Object.keys(table).sort().forEach(when => {
      if (this._d(when) > today) return;
      const days = Math.round((today - this._d(when)) / 864e5);
      (table[when] || []).forEach(id => {
        const p = this.passage(id);
        if (p) out.push({ passage: p, taughtOn: when, daysSince: days });
      });
    });
    return out;
  },

  /** 배운 지 며칠이면 몇 회독인가. */
  roundOf(daysSince) {
    const R = CONFIG.REVIEW;
    if (daysSince < R.secondFrom) return 1;   // 배운 당일 — 수업에서 한 1회독
    if (daysSince <= R.secondTo) return 2;
    return 3;
  },

  /* ---------- 그날 분량 ---------- */

  /**
   * 오늘 다룰 지문을 고른다.
   *
   * **2회독이 밀린 것을 먼저** 집는다. 갓 배운 지문을 제때 다시 보는 게
   * 오래된 지문을 네 번째 보는 것보다 남는다.
   */
  pickPassages(dateStr) {
    const learned = this.learnedBy(dateStr)
      .filter(x => x.daysSince >= CONFIG.REVIEW.secondFrom);
    if (!learned.length) return [];

    const done = this._all();
    const seen = id => {
      let n = 0;
      Object.keys(done).forEach(d => {
        const r = done[d].reading;
        if (r && r.passages && r.passages.includes(id)) n++;
      });
      return n;
    };

    const ranked = learned
      .map(x => ({ ...x, round: this.roundOf(x.daysSince), times: seen(x.passage.id) }))
      // 덜 본 것 먼저, 같으면 배운 지 오래된 것 먼저
      .sort((a, b) => a.times - b.times || b.daysSince - a.daysSince);

    // 밀린 만큼 늘린다.
    //
    // 수업에서 올림포스를 하루 3~4지문 나가므로, 다음 수업까지 사흘 안에
    // 그만큼을 돌아야 밀리지 않는다. 아직 한 번도 안 본 지문이 쌓여 있으면
    // 하루치를 늘려 따라잡고, 다 따라잡으면 다시 1개로 줄인다.
    const behind = ranked.filter(x => x.times === 0).length;
    const count = Math.max(CONFIG.DAILY.readingMin,
                           Math.min(CONFIG.DAILY.readingMax, behind));
    return ranked.slice(0, count);
  },

  /**
   * 그날의 단어. **오늘 다룰 지문의 어휘**다.
   *
   * 단어를 따로 돌리지 않는다. 그러면 오늘 외운 단어를 오늘 읽는 지문에서
   * 만나지 못한다. 지문에 묶으면 하루 안에 카드로 한 번, 문맥으로 한 번,
   * 문항으로 한 번 만난다.
   */
  vocabFor(picks, extra) {
    const words = [];
    picks.forEach(x => {
      const round = x.round;
      (x.passage.words || []).forEach(w => words.push({
        ...w,
        round,                       // 이 단어를 몇 회독으로 물을지
        ask: CONFIG.REVIEW.ask[round] || "meaning",
        from: x.passage.label,
        // 무슨 내용의 지문인지. 카드에 같이 띄우면 단어가 맥락에 붙는다.
        section: x.passage.section
      }));
    });

    // ── 못 외운 단어 끌어오기 ────────────────────────────────
    // 오늘 지문 것만 돌리면, 지난 지문에서 계속 틀리던 단어가 영영 안 나온다.
    // 상자가 낮고(자꾸 틀리고) 다시 볼 때가 된 단어를 지문 밖에서 데려온다.
    const today = this.today();
    const inToday = new Set(words.map(w => w.en));
    const carried = this.learnedBy(today)
      .filter(x => !picks.some(p => p.passage.id === x.passage.id))
      .flatMap(x => (x.passage.words || []).map(w => ({ ...w, from: x.passage.label,
                                                        section: x.passage.section })))
      .filter(w => !inToday.has(w.en))
      .filter(w => VocabMemory.get(w.en).last && VocabMemory.isDue(w.en, today))
      .sort((a, b) => VocabMemory.priority(a.en, today) - VocabMemory.priority(b.en, today));

    const room = CONFIG.CARRYOVER.weakWords + extra;
    carried.slice(0, room).forEach(w => words.push({
      ...w, round: 3, ask: "synant", carried: true
    }));

    return words;
  },

  /** 오늘 분량 한 벌. 블록별로 무엇을 할지가 여기서 정해진다. */
  planFor(dayIdx) {
    const date = this.dateOf(dayIdx);
    const missed = this.missedDays(date);
    const extra = Math.min(missed * 8, CONFIG.CARRYOVER.maxExtraWords);
    const picks = this.pickPassages(date);
    return {
      dayIdx, date, missed,
      extraWords: extra,
      picks,                                  // 오늘 다룰 지문
      words: this.vocabFor(picks, extra),     // 그 지문의 어휘
      learned: this.learnedBy(date).length    // 지금까지 배운 지문 수
    };
  },

  /* ---------- 화면 ---------- */

  start() {
    App.enterDaily();
    this.render();
  },

  render() {
    const date = this.today();
    const before = this._d(date) < this._d(Exam.start);
    const after = this._d(date) > this._d(Exam.end);
    const idx = this.dayIndex(date);
    const plan = this.planFor(idx);
    const r = Router.main;
    r.innerHTML = "";

    App.setHeader(`${this.label(date)} · ${idx + 1}일차`);

    if (before || after) {
      r.appendChild(el("div", { class: "daily-note" }, [
        el("p", { text: before
          ? `과제는 ${this.label(Exam.start)}부터 시작합니다.`
          : `과제 기간이 끝났습니다. 시험은 ${this.label(Exam.date)}입니다.` })
      ]));
      return;
    }

    r.appendChild(this._headCard(plan));
    if (plan.missed > 0) r.appendChild(this._missedCard(plan));
    r.appendChild(this._blockList(plan));
    if (this.allDone(plan.date)) r.appendChild(this._doneCard(plan));
  },

  _headCard(plan) {
    const dd = this.dDay();
    const done = this.doneCount(plan.date);
    const mins = CONFIG.BLOCKS
      .filter(b => !this.isDone(plan.date, b.id))
      .reduce((s, b) => s + b.minutes, 0);

    return el("div", { class: "daily-head" }, [
      el("div", { class: "daily-dday" }, [
        el("span", { class: "daily-dday-num", text: dd > 0 ? `D-${dd}` : (dd === 0 ? "시험일" : "—") }),
        el("span", { class: "daily-dday-sub", text: `${plan.dayIdx + 1} / ${this.totalDays()}일차` })
      ]),
      el("div", { class: "daily-dots" },
        CONFIG.BLOCKS.map(b => el("span", {
          class: "daily-dot " + (this.isDone(plan.date, b.id) ? "on" : "off"),
          title: b.label
        }))),
      el("div", { class: "daily-left", text:
        done === CONFIG.BLOCKS.length ? "오늘 분량을 다 했습니다" : `남은 시간 약 ${mins}분` })
    ]);
  },

  _missedCard(plan) {
    return el("div", { class: "daily-missed" }, [
      el("b", { text: `밀린 날 ${plan.missed}일` }),
      el("p", { text: plan.extraWords
        ? `새 지문은 그대로 두고 지난 어휘 ${plan.extraWords}개만 얹었습니다. 오늘 분량부터 하면 됩니다.`
        : "오늘 분량부터 하면 됩니다." })
    ]);
  },

  _blockList(plan) {
    // 순서대로 이어간다. 아직 안 끝낸 첫 블록이 '지금 할 것'이다.
    const nextId = (CONFIG.BLOCKS.find(b => !this.isDone(plan.date, b.id)) || {}).id;

    return el("div", { class: "daily-blocks" }, CONFIG.BLOCKS.map((b, i) => {
      const done = this.isDone(plan.date, b.id);
      const rec = this.dayRec(plan.date)[b.id];
      const isNext = b.id === nextId;
      const ready = this.blockReady(b.id, plan);

      const meta = done
        ? el("span", { class: "daily-b-meta ok", text:
            (rec && rec.pct != null ? `${rec.pct}점` : "완료") +
            (rec && rec.sec ? ` · ${fmtTime(rec.sec)}` : "") })
        : el("span", { class: "daily-b-meta", text:
            ready ? `${b.minutes}분 · ${this.blockSummary(b.id, plan)}` : "준비 중" });

      return el("button", {
        class: "daily-block" + (done ? " done" : "") + (isNext && ready ? " next" : "") + (ready ? "" : " off"),
        disabled: !ready || done ? undefined : undefined,
        onclick: () => { if (ready && !done) this.runBlock(b.id, plan); }
      }, [
        el("span", { class: "daily-b-no", text: done ? "✓" : String(i + 1) }),
        el("span", { class: "daily-b-body" }, [
          el("span", { class: "daily-b-label", text: b.label }),
          meta
        ])
      ]);
    }));
  },

  _doneCard(plan) {
    const secs = CONFIG.BLOCKS.reduce((s, b) => {
      const r = this.dayRec(plan.date)[b.id];
      return s + ((r && r.sec) || 0);
    }, 0);
    return el("div", { class: "daily-done" }, [
      el("div", { class: "daily-done-mark", text: "✓" }),
      el("b", { text: "오늘 과제 끝" }),
      el("p", { text: secs ? `걸린 시간 ${fmtTime(secs)}` : "" }),
      el("p", { class: "muted", text: "결과는 선생님께 전송됐습니다." })
    ]);
  },

  /* ---------- 블록 실행 ---------- */

  /**
   * 데이터가 준비된 블록인가.
   * 문법·지문내용·실전내신은 2학기 문항이 아직 없어 잠가 둔다.
   * 데이터가 들어오면 여기만 풀면 된다.
   */
  blockReady(id, plan) {
    // 수업에서 배운 지문이 있어야 과제가 돈다. 진도표가 비면 아무것도 안 나온다.
    if (id === "vocab") return !!(plan && plan.words.length);
    return false;
  },

  // 회독 차수를 사람 말로.
  ROUND_LABEL: { 1: "1회독", 2: "2회독", 3: "3회독" },
  ASK_LABEL: { meaning: "뜻 고르기", cloze: "문장 빈칸", synant: "동의어·반의어" },

  blockSummary(id, plan) {
    const D = CONFIG.DAILY;
    if (id === "vocab") {
      if (!plan.words.length) return "배운 지문이 아직 없습니다";
      const round = plan.picks.length ? plan.picks[0].round : 2;
      return `${plan.words.length}개 · ${this.ASK_LABEL[CONFIG.REVIEW.ask[round]] || ""}`;
    }
    if (id === "reading") {
      if (!plan.picks.length) return "배운 지문이 아직 없습니다";
      return plan.picks.map(x => `${x.passage.label} ${this.ROUND_LABEL[x.round]}`).join(" · ");
    }
    if (id === "grammar") return `${D.grammarOX + D.grammarUnderline}문항`;
    if (id === "mock") return `${D.mockQuestions}문항`;
    return "";
  },

  // 하루 네 블록 화면은 파트 방식으로 바뀌며 지금은 쓰지 않는다(Home 이 진입점).
  // `daily-vocab.js` 도 index.html 에서 뺐으므로, 혹시 이 길로 들어오면 조용히 막는다.
  runBlock(id, plan) {
    if (id === "vocab") {
      if (typeof DailyVocab === "undefined") { alert("지금은 학습 현황에서 파트를 골라 푸세요."); return; }
      return DailyVocab.run(plan, res => {
        this.finishBlock(plan.date, "vocab", res);
        this.render();
      });
    }
  }
};
