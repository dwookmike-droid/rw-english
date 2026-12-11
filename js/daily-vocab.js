/* ===========================================================
 *  daily-vocab.js — 오늘 과제의 단어 블록 (12분)
 *
 *  새 단어 카드 → 회독 카드 → 확인시험 → 결과.
 *  기준(Exam.passPct) 미만이면 **틀린 것만 그 자리에서 재시험**한다.
 *  다음 날로 넘기지 않는다. 넘기면 밀린 분량이 눈덩이가 된다.
 * =========================================================== */

const DailyVocab = {
  plan: null, onDone: null,
  queue: [], at: 0, t0: 0,
  quiz: [], qAt: 0, wrong: [], retry: false,
  // 첫 시험 성적. 재시험 점수로 덮지 않는다 — 실력은 첫 시험이다.
  first: null,

  run(plan, onDone) {
    this.plan = plan; this.onDone = onDone;
    this.t0 = Date.now();
    this.wrong = []; this.retry = false; this.first = null;

    // 카드로 넘겨 볼 것을 고른다.
    //
    // 지문 하나에 어휘가 45개까지 붙는데 전부 넘기면 12분을 훌쩍 넘긴다.
    // 2·3회독은 **이미 수업에서 본 지문**이라 다 넘길 이유가 없다.
    // 그래서 상한을 두고, 먼저 볼 것부터 채운다.
    //
    //   1) 전에 틀린 것        — 다시 봐야 하는 것
    //   2) 아직 안 본 것        — 회독수 0
    //   3) 나머지는 덜 본 순서
    //
    // 확인시험은 카드로 안 넘긴 것까지 포함해 낸다. 카드를 줄여도
    // 시험 범위가 줄지는 않는다.
    const today = Daily.today();
    const ordered = plan.words.slice().sort((a, b) =>
      VocabMemory.priority(a.en, today) - VocabMemory.priority(b.en, today));

    this.queue = ordered.slice(0, CONFIG.DAILY.vocabCards).map(w => ({ w }));
    this.at = 0;

    if (!this.queue.length) return this._toQuiz();
    this._card();
  },

  /* ---------- 카드 ---------- */

  _card() {
    const item = this.queue[this.at];
    if (!item) return this._toQuiz();

    const w = item.w;
    const r = Router.main; r.innerHTML = "";
    App.setHeader("단어");
    App.setProgress(100 * this.at / (this.queue.length + this.quizLen()));

    const sa = (w.synant || Data.sa(w.en));
    const back = el("div", { class: "dv-back hidden" }, [
      el("div", { class: "dv-ko", text: w.ko }),
      sa && sa.syn.length ? el("div", { class: "dv-sa" }, [
        el("span", { class: "dv-sa-mark", text: "=" }),
        el("span", { text: sa.syn.join(", ") })]) : null,
      sa && sa.ant.length ? el("div", { class: "dv-sa" }, [
        el("span", { class: "dv-sa-mark", text: "↔" }),
        el("span", { text: sa.ant.join(", ") })]) : null,
      // **그 단어가 실제로 나온 본문 문장.** 학교가 어휘를 밑줄 친 문맥에서
      // 묻기 때문에, 고립된 뜻만 외우면 그 형식에서 무너진다.
      w.sent ? el("div", { class: "dv-sent", html: this._mark(w.sent, w.en) }) : null
    ].filter(Boolean));

    const flip = () => {
      back.classList.remove("hidden");
      next.classList.remove("hidden");
      tapHint.classList.add("hidden");
    };

    const tapHint = el("div", { class: "dv-hint", text: "눌러서 뜻 보기" });
    const face = el("div", { class: "dv-card", onclick: flip }, [
      el("div", { class: "dv-top" }, [
        el("span", { class: "dv-badge " + (w.src === "school" ? "school" : "book"),
                     text: w.src === "school" ? "학교" : "WORD TEST" }),
        el("span", { class: "dv-kind", text:
          (w.from || "") + (w.round ? ` · ${w.round}회독` : "") })
      ]),
      el("div", { class: "dv-en", text: w.en }),
      // 무슨 내용의 지문에서 나온 말인지. 단어만 외우면 시험장에서
      // 그 단어가 어느 지문 것인지 떠오르지 않는다.
      w.section ? el("div", { class: "dv-topic", text: this._topic(w.section) }) : null,
      back, tapHint
    ].filter(Boolean));

    const next = el("button", {
      class: "primary-btn big hidden",
      text: this.at === this.queue.length - 1 ? "확인시험 →" : "다음 →",
      onclick: () => {
        const seen = Store.state.progress.vocabSeen;
        seen[w.en] = (seen[w.en] || 0) + 1;
        this.at++;
        Store.save();
        this._card();
      }
    });

    r.appendChild(el("div", { class: "dv-wrap" }, [
      el("div", { class: "dv-count", text: `${this.at + 1} / ${this.queue.length}` }),
      face, next
    ]));
  },

  /* ---------- 확인시험 ---------- */

  quizLen() { return CONFIG.DAILY.vocabQuiz; },

  _toQuiz() {
    // 오늘 본 단어에서만 낸다. 오늘 지문의 어휘를 먼저 채우고,
    // 자리가 남으면 밀려서 얹힌 지난 어휘로 메운다.
    const pool = this.plan.words;
    const today = pool.filter(w => !w.carried);
    const carried = pool.filter(w => w.carried);
    const n = Math.min(this.quizLen(), pool.length);

    const pick = sample(today, Math.min(n, today.length));
    if (pick.length < n) pick.push(...sample(carried, n - pick.length));

    this.quiz = shuffle(pick).map(w => this._mcq(w, pool));
    this.qAt = 0;
    this._q();
  },

  /**
   * 지문 소제목에서 우리말만. 원본이 `영어 / 우리말` 꼴이다.
   *   "The Story of Hip-Hop Music / 힙합 음악 이야기" → "힙합 음악 이야기"
   */
  _topic(section) {
    const parts = String(section).split("/");
    return (parts.length > 1 ? parts[parts.length - 1] : parts[0]).trim();
  },

  /** 문장에서 그 단어를 굵게. 활용형이라 정확히 안 맞으면 그냥 둔다. */
  _mark(sent, head) {
    const first = String(head).replace(/\(.*?\)/g, "").trim().split(/[\s~…\/]+/)[0];
    if (!first || first.length < 3) return esc(sent);
    const re = new RegExp("(" + first.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") +
                          "\\w*)", "i");
    return esc(sent).replace(re, "<b>$1</b>");
  },

  /**
   * 한 문항. **회독 차수에 따라 묻는 방식이 다르다.**
   * 뜻만 세 번 보면 카드 위치를 외우지 단어를 외우지 않는다.
   *
   *   1회독 meaning  단어 → 뜻 고르기
   *   2회독 cloze    문장 빈칸에 들어갈 단어 고르기
   *   3회독 synant   동의어·반의어로 단어 찾기
   */
  /**
   * 답을 **영어 표제어로 물어도 되는** 단어인가.
   *
   * `can/cannot afford` `thanks to ~` `regard A as B` 같은 사전 표기는
   * 빈칸에 그대로 넣을 수 없다. 이런 걸 정답으로 삼으면
   * `Only those who ______’t afford` 처럼 문항이 깨진다.
   * 이런 표제어는 뜻 고르기로만 묻는다.
   */
  _askableAsWord(head) {
    return !/[~…+\/]|\bA\b|\bB\b|\bV\b/.test(head) && /^[A-Za-z][A-Za-z\- ]*$/.test(head);
  },

  _mcq(w, pool) {
    const ask = w.ask || "meaning";
    const sa = (w.synant || Data.sa(w.en));

    // 답이 표제어 모양 그대로여야 하는 문항은, 그런 표제어일 때만 만든다.
    if ((ask === "cloze" || ask === "synant") && !this._askableAsWord(w.en)) {
      const others = sample(pool.filter(x => x.en !== w.en).map(x => x.ko), 4);
      return { kind: "meaning", en: w.en, ko: w.ko, src: w.src,
               stem: w.en, answer: w.ko, choices: shuffle([w.ko, ...others]) };
    }

    // 문맥 문항 — 그 단어가 빠진 문장을 보여 주고 단어를 고르게 한다.
    if (ask === "cloze" && w.sent) {
      const blanked = this._blank(w.sent, w.en);
      const others = this._distractors(w, pool, 4);
      // 오답을 못 채우면 문항이 성립하지 않는다. 뜻 고르기로 내린다.
      if (blanked && others.length === 4) {
        return { kind: "cloze", en: w.en, ko: w.ko, src: w.src,
                 stem: blanked, answer: w.en, choices: shuffle([w.en, ...others]) };
      }
    }

    // 동의어·반의어 문항 — 자료가 있는 단어만. 없으면 뜻 고르기로 내린다.
    if (ask === "synant" && sa && (sa.syn.length || sa.ant.length)) {
      const others = this._distractors(w, pool, 4);
      if (others.length === 4) {
        const hint = sa.syn.length ? `= ${sa.syn.slice(0, 3).join(", ")}`
                                   : `↔ ${sa.ant.slice(0, 3).join(", ")}`;
        return { kind: "synant", en: w.en, ko: w.ko, src: w.src,
                 stem: hint, answer: w.en, choices: shuffle([w.en, ...others]) };
      }
    }

    const others = sample(pool.filter(x => x.en !== w.en).map(x => x.ko), 4);
    return { kind: "meaning", en: w.en, ko: w.ko, src: w.src,
             stem: w.en, answer: w.ko, choices: shuffle([w.ko, ...others]) };
  },

  /**
   * 답이 **영어 단어**인 문항의 오답 넷.
   *
   * 아무 표제어나 넣으면 안 된다. `thanks to ~` `afford+to부정사` 같은
   * 사전 표기는 빈칸 자리에 들어갈 수 없는 모양이라, 학생이 뜻을 몰라도
   * 형태만 보고 답을 골라 버린다. 문항이 성립하지 않는다.
   *
   * 그래서 **자리표시자가 없는 낱말**만, 그리고 되도록 **같은 품사**로 고른다.
   * 품사는 뜻 앞에 붙은 `n.` `vt.` `a.` 로 읽는다.
   */
  _distractors(w, pool, n) {
    const plain = x => x.en !== w.en && this._askableAsWord(x.en);
    const pos = s => (String(s).match(/^\s*(n|vt|vi|v|a|ad|adv|prep|conj|pron)\./) || [])[1] || "";

    const cands = pool.filter(plain);
    const same = cands.filter(x => pos(x.ko) && pos(x.ko) === pos(w.ko));

    const out = sample(same, n).map(x => x.en);
    if (out.length < n) {
      const rest = cands.filter(x => !out.includes(x.en));
      out.push(...sample(rest, n - out.length).map(x => x.en));
    }
    return [...new Set(out)].slice(0, n);
  },

  /** 문장에서 그 단어를 빈칸으로. 못 찾으면 null. */
  _blank(sent, head) {
    const first = String(head).replace(/\(.*?\)/g, "").trim().split(/[\s~…\/]+/)[0];
    if (!first || first.length < 3) return null;
    const re = new RegExp("\\b" + first.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") +
                          "\\w*", "i");
    if (!re.test(sent)) return null;
    return sent.replace(re, "______");
  },

  _q() {
    const q = this.quiz[this.qAt];
    if (!q) return this._result();

    const r = Router.main; r.innerHTML = "";
    App.setHeader(this.retry ? "단어 · 재시험" : "단어 · 확인시험");
    App.setProgress(100 * (this.queue.length + this.qAt) / (this.queue.length + this.quiz.length));

    const list = el("div", { class: "dv-choices" });
    let answered = false;

    q.choices.forEach(c => {
      const btn = el("button", { class: "dv-choice", text: c, onclick: () => {
        if (answered) return;
        answered = true;
        const ok = c === q.answer;
        btn.classList.add(ok ? "right" : "wrong");
        // 맞고 틀린 것을 단어별로 쌓는다. 다음 날 분량이 여기서 정해진다.
        // 재시험 결과는 안 센다 — 방금 답을 본 직후라 실력이 아니다.
        if (!this.retry) VocabMemory.record(q.en, ok, Daily.today());
        if (!ok) {
          [...list.children].find(x => x.textContent === q.answer)?.classList.add("right");
          this.wrong.push({ type: "vocab", key: q.en, en: q.en, ko: q.ko,
                            q: q.stem, answer: q.answer });
        }
        setTimeout(() => { this.qAt++; this._q(); }, ok ? 350 : 1100);
      }});
      list.appendChild(btn);
    });

    // 묻는 방식에 따라 문두가 다르다. 문맥 문항은 문장이라 글자를 줄인다.
    const KIND = { meaning: "뜻 고르기", cloze: "빈칸에 들어갈 말", synant: "이 뜻의 단어는" };
    r.appendChild(el("div", { class: "dv-wrap" }, [
      el("div", { class: "dv-count", text:
        `${this.qAt + 1} / ${this.quiz.length} · ${KIND[q.kind] || ""}` }),
      el("div", { class: "dv-q" + (q.kind === "cloze" ? " sent" : ""), text: q.stem }),
      list
    ]));
  },

  /* ---------- 결과 ---------- */

  _result() {
    const total = this.quiz.length;
    const score = total - this.wrong.length;
    const pct = total ? Math.round(100 * score / total) : 100;
    const r = Router.main; r.innerHTML = "";
    App.setHeader("단어");
    App.setProgress(100);

    Store.addWrong(this.wrong);

    // 첫 시험 성적을 붙잡아 둔다. 재시험이 이 값을 건드리지 않는다.
    if (!this.first) this.first = { score, total, wrong: this.wrong.slice() };

    const passed = pct >= Exam.passPct;
    const kids = [
      el("div", { class: "dv-score " + (passed ? "ok" : "no") }, [
        el("span", { class: "dv-score-num", text: `${pct}점` }),
        el("span", { class: "dv-score-sub", text: `${score} / ${total}` })
      ])
    ];

    if (this.wrong.length) {
      kids.push(el("div", { class: "dv-wrong-list" },
        this.wrong.map(w => el("div", { class: "dv-wrong-row" }, [
          el("b", { text: w.en }), el("span", { text: w.ko })]))));
    }

    if (!passed && !this.retry) {
      // 그날 안에 끝낸다. 틀린 것만 다시.
      kids.push(el("p", { class: "dv-retry-msg",
        text: `${Exam.passPct}점에 못 미쳤습니다. 틀린 ${this.wrong.length}개만 다시 봅니다.` }));
      kids.push(el("button", { class: "primary-btn big", text: "재시험 시작", onclick: () => {
        // 틀린 단어를 원래 자료에서 다시 찾는다(문장·회독 정보가 붙어 있다).
        const pool = this.plan.words;
        const again = this.wrong
          .map(x => pool.find(w => w.en === x.en))
          .filter(Boolean);
        this.quiz = again.map(w => this._mcq(w, pool));
        this.qAt = 0; this.wrong = []; this.retry = true;
        this._q();
      }}));
    } else {
      kids.push(el("button", { class: "primary-btn big", text: "단어 끝 · 오늘 과제로", onclick: () => {
        this.onDone({
          score, total,
          firstScore: this.first.score, firstTotal: this.first.total,
          retried: this.retry,
          duration: Math.round((Date.now() - this.t0) / 1000),
          // 오답도 첫 시험 것을 넘긴다. 재시험에서 맞혔다고 지워지면
          // 다음 수업에서 무엇을 짚을지 알 수 없다.
          wrong: this.first.wrong.map(w => ({ q: w.en, answer: w.ko }))
        });
      }}));
    }

    r.appendChild(el("div", { class: "dv-wrap" }, kids));
  }
};
