/* ===========================================================
 *  archive.js — 학생 '내 기록'
 *
 *  첫 화면(home.js)은 **지금 보는 시험** 하나만 말한다.
 *  이 화면은 그 앞의 시험들까지 나란히 놓는다.
 *
 *      시험별 추이   시험마다 첫 점수 평균이 어떻게 움직였나
 *      오답          언제 무엇을 뭐라고 틀렸나 (문항 단위)
 *
 *  왜 **첫 점수**로 재나 — 최고 점수는 다시 풀면 오른다. 재시험 100점이
 *  원점수를 덮으면 시험을 넘어 견줄 값이 없어진다. 첫 점수는 그 파트를
 *  처음 만났을 때의 실력이라 시험이 달라도 같은 잣대가 된다.
 *
 *  자료는 서버에서 온다 — 파트 기록·시도·문항은 학생 기기가 아니라
 *  Supabase 에 쌓이고, 지난 시험 것은 이 기기에 아예 없을 수 있다
 *  (폰을 바꿨거나 다른 기기로 들어온 학생).
 *  서버가 없으면(미리보기·로컬 모드) 이 기기 기록으로 같은 화면을 그린다.
 * =========================================================== */

const Archive = {
  data: null,           // {terms, parts, attempts, offline}
  wrongCache: {},       // 시험id("*" = 전체) → 틀린 문항 배열
  pick: "*",            // 오답에서 보고 있는 시험
  opened: {},           // 펼쳐 둔 단어

  /**
   * 드로어·첫 화면에서 부른다.
   *
   * 들어올 때마다 받아 온 것을 버린다. 파트를 하나 깨고 돌아왔는데
   * 아까 숫자가 그대로 떠 있으면 방금 한 것이 안 세어진 줄 안다.
   */
  entry() {
    Archive.data = null;
    Archive.wrongCache = {};
    openSub("내 기록", r => Archive.render(r));
  },

  async render(root) {
    this.root = root;
    root.innerHTML = "";
    root.appendChild(el("div", { class: "ar-load", text: "기록을 불러오는 중…" }));
    if (!this.data) this.data = await this._load();
    this._draw();
  },

  /* ---------- 자료 ---------- */

  async _load() {
    if (!API.enabled) return Object.assign(this._local(), { offline: true });
    const h = await Backend.history();
    if (!h || (!h.parts.length && !h.attempts.length)) {
      // 서버가 비어 있으면 이 기기 기록이라도 보여 준다.
      const l = this._local();
      if (l.parts.length || l.attempts.length) return Object.assign(l, { offline: true });
      return h || Object.assign(this._local(), { offline: true });
    }
    return h;
  },

  /**
   * 이 기기에 남은 것으로 같은 모양을 만든다.
   * 서버 응답과 **필드 이름을 맞춰** 그리는 쪽이 두 갈래로 갈리지 않게 한다.
   */
  _local() {
    const pg = (Store.state && Store.state.progress) || {};
    const tid = Exam.id;
    const parts = Object.keys(pg.parts || {}).map(id => {
      const s = pg.parts[id] || {};
      return { term_id: tid, part_id: id, first_pct: s.first != null ? s.first : s.best,
               best_pct: s.best || 0, last_pct: s.last, tries: s.tries || 0,
               updated_at: s.at ? new Date(s.at).toISOString() : null };
    });
    const attempts = (pg.results || []).map((r, i) => ({
      id: -i - 1, term_id: tid, kind: r.kind, score: r.score, total: r.total,
      pct: r.pct, duration_s: r.duration || 0,
      created_at: r.when ? new Date(r.when).toISOString() : (r.section || "")
    }));
    // 배정된 시험이 없으면 `Exam.label` 은 앱 이름으로 되돌아간다.
    // 이 화면에서 그건 시험 이름 자리에 앱 이름이 앉는 것이라 쓰지 않는다.
    const label = (Exam.cur && Exam.cur.label) || "이번 시험";
    const terms = [{ id: tid, label, exam_date: Exam.date, pass_pct: Exam.passPct }];
    return { terms, parts, attempts };
  },

  /** 이 기기의 오답. 서버가 없을 때만 쓴다. */
  _localWrong() {
    return ((Store.state.progress || {}).wrong || [])
      .filter(w => w.type !== "reading")
      .map(w => ({ word: w.en, prompt: w.q, answer: w.answer || w.ko,
                   given: w.given || null, termId: Exam.id,
                   at: w.when ? new Date(w.when).toISOString() : null }))
      .reverse();
  },

  /* ---------- 그리기 ---------- */

  _draw() {
    const r = this.root; r.innerHTML = "";
    const d = this.data || { terms: [], parts: [], attempts: [] };

    if (!d.parts.length && !d.attempts.length) {
      r.appendChild(el("div", { class: "empty-card" }, [
        el("p", { text: "아직 쌓인 기록이 없습니다. 파트를 하나 풀면 여기에 남습니다." })
      ]));
      return;
    }

    if (d.offline) {
      r.appendChild(el("div", { class: "ar-note",
        text: "이 기기에 남은 기록만 보여 줍니다. 로그인하면 지난 시험까지 함께 뜹니다." }));
    }

    r.appendChild(this._summary(d));
    r.appendChild(this._terms(d));
    r.appendChild(this._wrongSection(d));
  },

  /** 맨 위 한 줄 — 지금까지 통틀어 얼마나. */
  _summary(d) {
    const sec = d.attempts.reduce((n, a) => n + (a.duration_s || 0), 0);
    const items = d.attempts.reduce((n, a) => n + (a.total || 0), 0);
    const clear = d.parts.filter(p => (p.best_pct || 0) >= this._pass(p.term_id)).length;
    const cell = (v, l) => el("div", { class: "ar-sum-cell" }, [
      el("b", { text: String(v) }), el("span", { text: l })
    ]);
    return el("div", { class: "ar-sum" }, [
      cell(this._termIds(d).length, "시험"),
      cell(clear, "클리어 파트"),
      cell(d.attempts.length, "푼 판"),
      cell(items, "푼 문항"),
      cell(this._dur(sec), "공부한 시간")
    ]);
  },

  /* ---------- 시험별 추이 ---------- */

  _termIds(d) {
    const seen = [];
    d.parts.forEach(p => seen.includes(p.term_id) || seen.push(p.term_id));
    d.attempts.forEach(a => seen.includes(a.term_id) || seen.push(a.term_id));
    // 최근 시험이 위. 날짜가 없는 것은 뒤로 민다.
    const dateOf = id => (this._term(id).exam_date || "0000-00-00");
    return seen.sort((a, b) => dateOf(b).localeCompare(dateOf(a)));
  },

  _term(id) { return (this.data.terms || []).find(t => t.id === id) || { id, label: id }; },
  _pass(id) { return this._term(id).pass_pct || Exam.passPct || 80; },

  _stat(id) {
    const parts = this.data.parts.filter(p => p.term_id === id);
    const atts = this.data.attempts.filter(a => a.term_id === id);
    const first = parts.filter(p => p.first_pct != null);
    const avg = arr => arr.length ? Math.round(arr.reduce((n, x) => n + x, 0) / arr.length) : null;
    return {
      tried: parts.length,
      clear: parts.filter(p => (p.best_pct || 0) >= this._pass(id)).length,
      avgFirst: avg(first.map(p => p.first_pct)),
      avgBest: avg(parts.map(p => p.best_pct || 0)),
      plays: atts.length,
      items: atts.reduce((n, a) => n + (a.total || 0), 0),
      sec: atts.reduce((n, a) => n + (a.duration_s || 0), 0),
      last: atts.map(a => a.created_at).sort().pop() || null
    };
  },

  _terms(d) {
    const ids = this._termIds(d);
    const stats = {};
    ids.forEach(id => (stats[id] = this._stat(id)));

    return el("section", { class: "ar-sec" }, [
      el("h3", { class: "ar-h", text: "시험별 추이" }),
      el("p", { class: "ar-h-sub",
        text: "막대는 첫 시도 점수의 평균입니다. 다시 풀어 올린 점수는 빼고 잽니다." }),
      el("div", { class: "ar-terms" }, ids.map((id, i) => {
        const s = stats[id];
        const t = this._term(id);
        const now = id === Exam.id;
        // 총 파트 수는 지금 시험만 안다. 지난 시험의 콘텐츠 팩은 이 기기에 없다.
        const total = now && Data.passages && Data.passages.length
          ? Parts.overall().total : null;
        const prev = stats[ids[i + 1]];
        const diff = (s.avgFirst != null && prev && prev.avgFirst != null)
          ? s.avgFirst - prev.avgFirst : null;

        const fill = el("div", { class: "ar-bar-fill" });
        requestAnimationFrame(() => { fill.style.width = (s.avgFirst || 0) + "%"; });

        return el("button", { class: "ar-term" + (now ? " now" : ""), onclick: () => {
          this.pick = id; this._draw();
          const n = this.root.querySelector(".ar-wrong-sec");
          if (n) n.scrollIntoView({ behavior: "smooth", block: "start" });
        }}, [
          el("div", { class: "ar-term-head" }, [
            el("span", { class: "ar-term-name", text: t.label || id }),
            now ? el("span", { class: "ar-term-now", text: "지금" }) : null,
            t.exam_date ? el("span", { class: "ar-term-date", text: t.exam_date }) : null
          ].filter(Boolean)),

          el("div", { class: "ar-bar-row" }, [
            el("div", { class: "ar-bar" }, [fill]),
            el("b", { class: "ar-bar-num",
                      text: s.avgFirst != null ? `${s.avgFirst}점` : "—" })
          ]),

          diff != null
            ? el("div", { class: "ar-diff" + (diff >= 0 ? " up" : " down"),
                          text: diff === 0 ? "지난 시험과 같습니다"
                            : `지난 시험보다 ${diff > 0 ? "+" : ""}${diff}점` })
            : null,

          el("div", { class: "ar-term-meta", text:
            `클리어 ${s.clear}개${total ? ` / ${total}` : ""}` +
            ` · ${s.plays}판 · ${s.items}문항 · ${this._dur(s.sec)}` +
            (s.avgBest != null ? ` · 최고 평균 ${s.avgBest}점` : "") }),

          el("span", { class: "ar-term-go", text: "이 시험 오답 보기 →" })
        ].filter(Boolean));
      }))
    ]);
  },

  /* ---------- 오답 ---------- */

  /**
   * 단어로 묶는다. 같은 단어를 세 판에 걸쳐 틀렸다면 그게 한 줄로 보여야
   * "이건 아직 안 외워졌다"가 눈에 든다. 판별로 늘어놓으면 그 사실이 흩어진다.
   */
  _group(rows) {
    const by = {};
    rows.forEach(r => {
      const k = r.word || r.prompt || "?";
      (by[k] = by[k] || { word: k, hits: [] }).hits.push(r);
    });
    return Object.values(by).sort((a, b) =>
      b.hits.length - a.hits.length ||
      String(b.hits[0].at || "").localeCompare(String(a.hits[0].at || "")));
  },

  _wrongSection(d) {
    const ids = this._termIds(d);
    const wrap = el("section", { class: "ar-sec ar-wrong-sec" });

    wrap.appendChild(el("h3", { class: "ar-h", text: "틀린 문항" }));
    wrap.appendChild(el("p", { class: "ar-h-sub",
      text: "언제 무엇을 뭐라고 틀렸는지 그대로 남습니다. 단어를 눌러 펼쳐 보세요." }));

    if (ids.length > 1) {
      wrap.appendChild(el("div", { class: "ar-chips" },
        [{ id: "*", label: "전체" }].concat(ids.map(id => ({ id, label: this._term(id).label || id })))
          .map(c => el("button", {
            class: "ar-chip" + (this.pick === c.id ? " on" : ""),
            text: c.label, onclick: () => { this.pick = c.id; this._draw(); }
          }))));
    }

    const body = el("div", { class: "ar-wrong" }, [
      el("div", { class: "ar-load", text: "불러오는 중…" })
    ]);
    wrap.appendChild(body);

    this._wrongFor(this.pick).then(rows => {
      body.innerHTML = "";
      if (!rows.length) {
        body.appendChild(el("div", { class: "empty-card" }, [
          el("p", { text: "틀린 문항이 없습니다." })]));
        return;
      }
      const groups = this._group(rows);
      body.appendChild(el("div", { class: "ar-wrong-cnt",
        text: `단어 ${groups.length}개 · 문항 ${rows.length}개` }));
      groups.forEach(g => body.appendChild(this._wrongRow(g)));
    });

    return wrap;
  },

  _wrongRow(g) {
    const open = !!this.opened[g.word];
    const last = g.hits.map(h => h.at).filter(Boolean).sort().pop();

    const detail = el("div", { class: "ar-hits" + (open ? "" : " hidden") },
      g.hits.map(h => el("div", { class: "ar-hit" }, [
        el("div", { class: "ar-hit-top" }, [
          el("span", { class: "ar-hit-when", text: this._md(h.at) }),
          h.kind ? el("span", { class: "ar-hit-kind", text: h.kind }) : null
        ].filter(Boolean)),
        h.prompt ? el("div", { class: "ar-hit-q", text: h.prompt }) : null,
        el("div", { class: "ar-hit-ans" }, [
          el("span", { class: "ok", text: `정답 ${h.answer || "—"}` }),
          h.given ? el("span", { class: "bad", text: `내 답 ${h.given}` }) : null
        ].filter(Boolean))
      ].filter(Boolean))));

    const chev = el("span", { class: "ar-w-chev", text: open ? "▾" : "▸" });
    const head = el("button", { class: "ar-w-head", onclick: () => {
      const nowOpen = detail.classList.toggle("hidden") === false;
      this.opened[g.word] = nowOpen;
      chev.textContent = nowOpen ? "▾" : "▸";
    }}, [
      el("span", { class: "ar-w-word", text: g.word }),
      el("span", { class: "ar-w-n", text: `${g.hits.length}번` }),
      last ? el("span", { class: "ar-w-when", text: this._md(last) }) : null,
      chev
    ].filter(Boolean));

    return el("div", { class: "ar-w" }, [head, detail]);
  },

  async _wrongFor(pick) {
    if (this.wrongCache[pick]) return this.wrongCache[pick];
    let rows;
    if (this.data.offline || !API.enabled) {
      rows = this._localWrong().filter(r => pick === "*" || r.termId === pick);
    } else {
      rows = await Backend.wrongItems(pick === "*" ? null : pick) || [];
    }
    return (this.wrongCache[pick] = rows);
  },

  /* ---------- 잔 도구 ---------- */

  _dur(sec) {
    const m = Math.round((sec || 0) / 60);
    if (m < 60) return `${m}분`;
    return `${Math.floor(m / 60)}시간 ${m % 60}분`;
  },

  /** 날짜는 짧게. 목록에서는 연도까지 필요 없다. */
  _md(iso) {
    if (!iso) return "";
    const s = String(iso).slice(0, 10).split("-");
    return s.length === 3 ? `${+s[1]}/${+s[2]}` : String(iso).slice(0, 10);
  }
};
