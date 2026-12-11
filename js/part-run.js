/* ===========================================================
 *  Spot — 마지막 학습 지점
 *
 *  138개짜리 파트를 한자리에서 끝내라는 건 무리다.
 *  나갔다 들어와도 "여기부터"가 보여야 다시 앉는다.
 * =========================================================== */

const Spot = {
  KEY: "ddj_last_spot",

  get() {
    try {
      const s = JSON.parse(localStorage.getItem(this.KEY));
      if (!s || !s.partId || s.at <= 0 || s.at >= s.total) return null;
      const part = Parts.all().find(p => p.id === s.partId);
      return part ? { ...s, part } : null;
    } catch (e) { return null; }
  },

  clear() { try { localStorage.removeItem(this.KEY); } catch (e) {} },

  resume() {
    const s = this.get();
    if (!s) return;
    PartRun.start(s.part);
  }
};

/* ===========================================================
 *  part-run.js — 파트 하나를 끝까지 푼다
 *
 *  파트에 든 어휘를 **전부** 낸다. 20개짜리면 20문항, 138개짜리면 138문항.
 *  시간으로 자르지 않는다. 끝이 보여야 끝까지 간다.
 *
 *  묻는 방식은 파트의 종류가 정한다.
 *      ko     영어 → 뜻
 *      en     뜻 → 영어
 *      cloze  본문 문장의 빈칸
 *      sa     동의어·반의어 → 단어
 *
 *  중간에 나가도 푼 데까지 남는다. 138개를 한자리에서 끝내라는 건 무리다.
 * =========================================================== */

const PartRun = {
  part: null, words: [], quiz: [], at: 0, wrong: [], t0: 0,
  onQuit: null,

  start(part, opts) {
    this.part = part;
    this.onQuit = (opts && opts.onQuit) || (() => Home.render());
    this.words = Parts.wordsOf(part);
    if (!this.words.length) return this.onQuit();
    // 오답 후보는 같은 과 전체. 17쪽 파트를 풀어도 오답은 1과 전체에서 온다.
    this.pool = this._lessonPool(part.lesson, part.kind);

    const saved = this._loadResume(part.id);
    if (saved && saved.at > 0 && saved.at < saved.order.length) {
      return this._askResume(saved);
    }
    this._begin(shuffle(this.words));
  },

  /** 그 과의 어휘 전체(그 종류로 낼 수 있는 것만). 오답 후보로 쓴다. */
  _lessonPool(lesson, kind) {
    const words = (Data.passages || [])
      .filter(p => p.inScope !== false && (!lesson || p.lesson === lesson))
      .flatMap(p => (p.words || []).map(w => ({ ...w, from: p.label })));
    const seen = new Set(); const out = [];
    words.forEach(w => { if (!seen.has(w.en)) { seen.add(w.en); out.push(w); } });
    return out;
  },

  _begin(order) {
    this.quiz = order.map(w => this._make(w));
    this.at = 0; this.wrong = []; this.t0 = Date.now();
    App.enterDaily();
    this._q();
  },

  /* ---------- 이어 풀기 ---------- */

  _key(id) { return "ddj_resume_" + id; },

  _saveResume() {
    try {
      localStorage.setItem(this._key(this.part.id), JSON.stringify({
        at: this.at, wrong: this.wrong,
        order: this.quiz.map(q => q.en), t0: this.t0
      }));
      // 홈에서 '이어하기'로 되살릴 수 있게 마지막 자리를 따로 남긴다.
      // 파트 안에만 적어 두면 학생이 어느 파트였는지 기억해야 한다.
      localStorage.setItem("ddj_last_spot", JSON.stringify({
        partId: this.part.id, at: this.at, total: this.quiz.length,
        label: this.part.label, kind: this.part.kind, at_ts: Date.now()
      }));
    } catch (e) {}
  },

  _loadResume(id) {
    try { return JSON.parse(localStorage.getItem(this._key(id))); } catch (e) { return null; }
  },

  _clearResume() {
    try {
      localStorage.removeItem(this._key(this.part.id));
      const last = Spot.get();
      if (last && last.partId === this.part.id) Spot.clear();
    } catch (e) {}
  },

  _askResume(saved) {
    const r = Router.main; r.innerHTML = "";
    App.enterDaily();
    App.setHeader(this.part.label);
    r.appendChild(el("div", { class: "pr-resume" }, [
      el("b", { text: "이어서 풀까요?" }),
      el("p", { text: `${saved.order.length}개 중 ${saved.at}개까지 풀었습니다.` }),
      el("button", { class: "primary-btn big", text: "이어서 풀기", onclick: () => {
        const byEn = {};
        this.words.forEach(w => { byEn[w.en] = w; });
        const order = saved.order.map(en => byEn[en]).filter(Boolean);
        this.quiz = order.map(w => this._make(w));
        this.at = saved.at; this.wrong = saved.wrong || []; this.t0 = Date.now();
        this._q();
      }}),
      el("button", { class: "ghost-btn", text: "처음부터", onclick: () => {
        this._clearResume();
        this._begin(shuffle(this.words));
      }})
    ]));
  },

  /* ---------- 문항 ---------- */

  _make(w) {
    const kind = this.part.kind;
    // 오답은 **범위 전체**에서 뽑는다.
    //
    // 낼 문항 안에서만 뽑으면, 20문항짜리 시험에서 스무 개가 돌아가며
    // 서로의 오답이 된다. 선택지가 다섯 개로 굳어 두세 문항만 풀면
    // 나머지는 소거법으로 맞힌다.
    const pool = this.pool && this.pool.length >= 8 ? this.pool : this.words;

    if (kind === "ko") {
      const g = Parts.gloss(w.ko);
      const others = sample(
        pool.filter(x => x.en !== w.en).map(x => Parts.gloss(x.ko)).filter(x => x !== g), 4);
      return { kind, en: w.en, ko: w.ko, src: w.src, from: w.from,
               stem: w.en, answer: g, choices: shuffle([g, ...others]) };
    }
    if (kind === "en") {
      const others = this._wordDistractors(w, pool);
      return { kind, en: w.en, ko: w.ko, src: w.src, from: w.from,
               stem: Parts.gloss(w.ko), answer: w.en, choices: shuffle([w.en, ...others]) };
    }
    if (kind === "cloze") {
      const others = this._wordDistractors(w, pool);
      return { kind, en: w.en, ko: w.ko, src: w.src, from: w.from, hint: Parts.gloss(w.ko),
               stem: this._blank(w.sent, w.en, w.match), answer: w.en,
               choices: shuffle([w.en, ...others]) };
    }
    // sa — 동의어·반의어를 보고 단어 찾기
    const sa = (w.synant || Data.sa(w.en)) || { syn: [], ant: [] };
    const hint = sa.syn.length ? `= ${sa.syn.slice(0, 3).join(", ")}`
                               : `↔ ${sa.ant.slice(0, 3).join(", ")}`;
    const others = this._wordDistractors(w, pool);
    return { kind, en: w.en, ko: w.ko, src: w.src, from: w.from, hint: Parts.gloss(w.ko),
             stem: hint, answer: w.en, choices: shuffle([w.en, ...others]) };
  },

  /** 답이 영어인 문항의 오답. 같은 품사로 고른다. */
  _wordDistractors(w, pool) {
    const pos = s => (String(s).match(/^\s*(n|vt|vi|v|a|ad|adv|prep|conj|pron)\./) || [])[1] || "";
    const cands = pool.filter(x => x.en !== w.en && Parts._askable(x.en));
    const same = cands.filter(x => pos(x.ko) && pos(x.ko) === pos(w.ko));
    const out = sample(same, 4).map(x => x.en);
    if (out.length < 4) {
      const rest = cands.filter(x => !out.includes(x.en));
      out.push(...sample(rest, 4 - out.length).map(x => x.en));
    }
    return [...new Set(out)].slice(0, 4);
  },

  _blank(sent, head, match) {
    if (match && sent.toLowerCase().includes(match.toLowerCase())) {
      const at = sent.toLowerCase().indexOf(match.toLowerCase());
      return sent.slice(0, at) + "______" + sent.slice(at + match.length);
    }
    const first = String(head).replace(/\(.*?\)/g, "").trim().split(/[\s~…\/]+/)[0];
    const re = new RegExp("\\b" + first.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "\\w*", "i");
    return re.test(sent) ? sent.replace(re, "______") : sent;
  },

  /* ---------- 화면 ---------- */

  _q() {
    const q = this.quiz[this.at];
    if (!q) return this._result();

    const r = Router.main; r.innerHTML = "";
    // 머리글은 **그 문항의** 종류를 쓴다. 무작위 테스트는 문항마다 방식이
    // 달라서, 파트에 적힌 종류를 쓰면 실제와 다른 이름이 뜬다.
    const kindLabel = (Parts.kind(q.kind) || {}).label || "";
    App.setHeader(this.part.mixed
      ? `${this.part.label} · ${kindLabel}`
      : `${this.part.label} · ${Parts.kind(this.part.kind).label}`);
    App.setProgress(100 * this.at / this.quiz.length);

    const list = el("div", { class: "dv-choices" });
    let answered = false;

    q.choices.forEach(c => {
      const btn = el("button", { class: "dv-choice", text: c, onclick: () => {
        if (answered) return;
        answered = true;
        const ok = c === q.answer;
        btn.classList.add(ok ? "right" : "wrong");
        VocabMemory.record(q.en, ok, Daily.today());
        if (!ok) {
          [...list.children].find(x => x.textContent === q.answer)?.classList.add("right");
          // 고른 답(given)까지 남긴다. '내 기록'에서 되물을 때
          // "무엇을 틀렸나"만으로는 부족하고 **뭐라고 틀렸나**가 있어야
          // 헷갈리는 짝(urban/rural 같은)이 보인다.
          this.wrong.push({ type: "vocab", key: q.en, en: q.en, ko: q.ko,
                            q: q.stem, answer: q.answer, given: c });
        }
        this.at++;
        this._saveResume();
        setTimeout(() => this._q(), ok ? 320 : 1000);
      }});
      list.appendChild(btn);
    });

    r.appendChild(el("div", { class: "dv-wrap" }, [
      el("div", { class: "pr-top" }, [
        el("span", { class: "dv-count", text: `${this.at + 1} / ${this.quiz.length}` }),
        el("button", { class: "pr-quit", text: "그만두기", onclick: () => this.onQuit() })
      ]),
      el("div", { class: "dv-q" + (q.kind === "cloze" ? " sent" : ""), text: q.stem }),
      // 빈칸·동반의어 문항은 뜻을 같이 준다. 단어를 떠올리는 훈련이지
      // 뜻을 맞히는 훈련이 아니다.
      q.hint ? el("div", { class: "pr-hint", text: q.hint }) : null,
      list
    ].filter(Boolean)));
  },

  _result() {
    const total = this.quiz.length;
    const score = total - this.wrong.length;
    const pct = total ? Math.round(100 * score / total) : 0;
    const sec = Math.round((Date.now() - this.t0) / 1000);

    Store.addWrong(this.wrong);
    this._clearResume();
    // 무작위 테스트는 범위가 매번 달라 '클리어'가 성립하지 않는다.
    // 점수만 보여 주고 파트 기록에는 안 남긴다.
    const isPart = this.part.id !== "random";
    const st = isPart ? Parts.finish(this.part.id, score, total, sec)
                      : { tries: 1, best: pct };
    const cleared = isPart && pct >= Exam.passPct;

    // partId·scope 를 같이 보낸다. 시트에서는 안 쓰지만 아카이브(Supabase)에서
    // "어느 파트를 몇 번째로 풀었나"를 되물으려면 이름 문자열로는 부족하다.
    API.submit({
      section: Daily.today(),
      kind: `${this.part.label} ${Parts.kind(this.part.kind).label}`,
      partId: isPart ? this.part.id : null,
      scope: this.part.scope || null,
      score, total, pct, duration: sec,
      // 문항 그대로 보낸다 — 문제·정답·고른 답. 뜻(ko)만 남기면
      // 나중에 그 문항이 무엇을 물었는지 되살릴 수 없다.
      wrong: this.wrong.map(w => ({ q: w.en, prompt: w.q,
                                    answer: w.answer || w.ko, given: w.given || null }))
    });

    const r = Router.main; r.innerHTML = "";
    App.setHeader("결과");
    App.setProgress(100);

    const kids = [
      cleared
        ? el("div", { class: "pr-clear" }, [
            el("div", { class: "pr-clear-mark", text: "✓" }),
            el("b", { text: "클리어" }),
            el("p", { text: `${this.part.label} · ${Parts.kind(this.part.kind).label}` })
          ])
        : el("div", { class: "dv-score " + (pct >= Exam.passPct ? "ok" : "no") }, [
            el("span", { class: "dv-score-num", text: `${pct}점` }),
            el("span", { class: "dv-score-sub", text: isPart
              ? `${Exam.passPct}점을 넘겨야 클리어됩니다`
              : "무작위 테스트는 클리어에 안 들어갑니다" })
          ]),
      el("div", { class: "pr-meta", text:
        `${score} / ${total} · ${fmtTime(sec)}` +
        (st.tries > 1 ? ` · ${st.tries}번째 · 최고 ${st.best}점` : "") })
    ];

    if (this.wrong.length) {
      kids.push(el("div", { class: "pr-wrong-head", text: `틀린 것 ${this.wrong.length}개` }));
      kids.push(el("div", { class: "dv-wrong-list" },
        this.wrong.map(w => el("div", { class: "dv-wrong-row" }, [
          el("b", { text: w.en }), el("span", { text: w.ko })]))));
      kids.push(el("button", { class: "primary-btn big", text:
        `틀린 ${this.wrong.length}개만 다시`, onclick: () => {
          const byEn = {};
          this.words.forEach(w => { byEn[w.en] = w; });
          const again = this.wrong.map(w => byEn[w.en]).filter(Boolean);
          if (this.part.mixed) return RandomRun.run(again, 0, "mix");
          this._begin(again);
        }}));
    }
    kids.push(el("button", { class: this.wrong.length ? "ghost-btn" : "primary-btn big",
                             text: "학습 현황으로", onclick: () => this.onQuit() }));

    r.appendChild(el("div", { class: "dv-wrap" }, kids));
  }
};


/* ===========================================================
 *  RandomRun — 전 범위 무작위 테스트
 *
 *  파트를 안 고르고 **범위 전체에서 아무거나** 뽑아 푼다.
 *  쪽별로 나눠 외우면 그 쪽 안에서만 기억한다. 시험은 섞어서 나온다.
 * =========================================================== */

const RandomRun = {
  /** 설정 화면 — 몇 문항을, 어떤 방식으로. */
  setup() {
    App.enterSub("무작위 테스트");
    const r = App.main; r.innerHTML = "";

    let count = 30, kind = "mix", onlyWeak = false;

    const pool = () => {
      const all = (Data.passages || [])
        .filter(p => p.inScope !== false)
        .flatMap(p => (p.words || []).map(w => ({ ...w, from: p.label, section: p.section })));
      const seen = new Set(); const out = [];
      all.forEach(w => { if (!seen.has(w.en)) { seen.add(w.en); out.push(w); } });
      return onlyWeak
        ? out.filter(w => { const s = VocabMemory.get(w.en); return s.wrong > 0 && s.box <= 2; })
        : out;
    };

    const info = el("p", { class: "rr-info" });
    const refresh = () => {
      const n = pool().length;
      info.textContent = onlyWeak
        ? `자꾸 틀리는 단어 ${n}개 중에서 냅니다.`
        : `시험범위 어휘 ${n}개 중에서 냅니다.`;
    };

    const chips = (opts, cur, on) => el("div", { class: "chip-row" },
      opts.map(o => el("button", {
        class: "pick" + (o.v === cur() ? " on" : ""),
        text: o.t,
        onclick: e => {
          on(o.v);
          [...e.target.parentElement.children].forEach(c => c.classList.remove("on"));
          e.target.classList.add("on");
          refresh();
        }
      })));

    r.appendChild(el("div", { class: "rr-wrap" }, [
      el("div", { class: "field-label", text: "문항 수" }),
      chips([{ v: 20, t: "20" }, { v: 30, t: "30" }, { v: 50, t: "50" }, { v: 0, t: "전부" }],
            () => count, v => { count = v; }),

      el("div", { class: "field-label", text: "묻는 방식" }),
      chips([{ v: "mix", t: "섞어서" }, { v: "ko", t: "한글쓰기" },
             { v: "en", t: "영어쓰기" }, { v: "cloze", t: "문장빈칸" }],
            () => kind, v => { kind = v; }),

      el("div", { class: "field-label", text: "범위" }),
      chips([{ v: false, t: "전체" }, { v: true, t: "자꾸 틀리는 것만" }],
            () => onlyWeak, v => { onlyWeak = v; }),

      info,
      el("button", { class: "primary-btn big", text: "시작", onclick: () => {
        const words = pool();
        if (!words.length) return toast("낼 단어가 없습니다.");
        this.run(words, count, kind);
      }})
    ]));
    refresh();
  },

  run(words, count, kind) {
    const picked = count ? sample(words, Math.min(count, words.length)) : shuffle(words);

    // 섞어서면 단어마다 방식을 다르게 준다. 자료가 없으면 한글쓰기로 내린다.
    const kindFor = w => {
      if (kind !== "mix") return kind;
      const ok = [];
      if (Parts._askable(w.en)) ok.push("en");
      if (w.sent && Parts._askable(w.en)) ok.push("cloze");
      const sa = (w.synant || Data.sa(w.en));
      if (sa && (sa.syn.length || sa.ant.length) && Parts._askable(w.en)) ok.push("sa");
      ok.push("ko");
      return ok[Math.floor(Math.random() * ok.length)];
    };

    // PartRun 을 그대로 쓴다. 종류만 단어마다 갈아 끼운다.
    PartRun.part = { id: "random", label: "무작위 테스트", kind: "ko", scope: null,
                     mixed: kind === "mix" };
    PartRun.words = picked;
    PartRun.pool = words;              // 오답은 뽑힌 문항이 아니라 범위 전체에서
    PartRun.quiz = picked.map(w => {
      PartRun.part.kind = kindFor(w);
      return PartRun._make(w);
    });
    PartRun.part.kind = "ko";
    PartRun.at = 0; PartRun.wrong = []; PartRun.t0 = Date.now();
    PartRun.onQuit = () => Home.render();
    PartRun._saveResume = () => {};        // 무작위는 이어 풀기 없음
    PartRun._clearResume = () => {};
    App.enterDaily();
    PartRun._q();
  }
};


/* ===========================================================
 *  WeakRun — 자꾸 틀리는 단어만 몰아서
 * =========================================================== */

const WeakRun = {
  start() {
    const weak = VocabMemory.weak(2).map(x => x.en);
    const set = new Set(weak);
    const words = (Data.passages || [])
      .filter(p => p.inScope !== false)
      .flatMap(p => (p.words || []).map(w => ({ ...w, from: p.label, section: p.section })))
      .filter(w => set.has(w.en));
    if (!words.length) return toast("아직 쌓인 게 없습니다.");
    RandomRun.run(words, 0, "mix");
  }
};
