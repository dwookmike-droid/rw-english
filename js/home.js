/* ===========================================================
 *  home.js — 학생 첫 화면 (학습 현황 + 파트 고르기)
 *
 *  맨 위에 지금까지 뭘 얼마나 깼는지가 뜬다.
 *  그 아래 파트가 격자로 깔리고, 끝낸 것에는 클리어 표시가 붙는다.
 *
 *  시간이 아니라 **범위**로 끝을 보여 준다.
 *  "12분 하세요"는 언제 끝나는지 모르지만 "17쪽 25개"는 끝이 보인다.
 * =========================================================== */

const Home = {
  filter: null,          // 보고 있는 과. null이면 전부

  start() {
    App.enterDaily();
    this.render();
  },

  render() {
    const r = Router.main; r.innerHTML = "";
    App.setHeader(`시험까지 ${this._dday()}`);

    if (!Data.passages || !Data.passages.length) {
      r.appendChild(el("div", { class: "daily-note" },
        [el("p", { text: "학습 자료가 아직 없습니다." })]));
      return;
    }

    r.appendChild(this._statusCard());
    if (typeof Ask !== "undefined") r.appendChild(Ask.card());
    r.appendChild(this._resumeCard());
    r.appendChild(this._weakCard());
    r.appendChild(this._partList());
    r.appendChild(this._archiveLink());
  },

  /**
   * 맨 아래 '내 기록' 문. 첫 화면은 **지금 시험**만 말한다 —
   * 지난 시험까지 견주는 화면은 따로 두고, 들어가는 길만 여기 남긴다.
   * 위에 두면 오늘 할 일보다 지난 점수를 먼저 보게 된다.
   */
  _archiveLink() {
    return el("button", { class: "hm-archive", onclick: () => Archive.entry() }, [
      el("span", { class: "hm-archive-ic", text: "🗂" }),
      el("span", { class: "hm-archive-body" }, [
        el("b", { text: "내 기록" }),
        el("span", { text: "시험별 점수 추이 · 틀린 문항 다시 보기" })
      ]),
      el("span", { class: "hm-archive-go", text: "→" })
    ]);
  },

  _dday() { return Exam.ddayLabel(); },

  /* ---------- 맨 위 · 학습 현황 ---------- */

  /**
   * 현황 카드. 학생이 여기만 보고 **지금 자기 상태**를 알아야 한다.
   *
   * 알려 줘야 하는 것은 넷이다.
   *   ① 얼마나 왔나      링 + 남은 파트 수
   *   ② 제때 가고 있나    남은 날로 나눈 하루 목표, 그리고 오늘 몇 개 깼나
   *   ③ 오늘 뭘 했나      판수·문항·평균·시간
   *   ④ 단어는 남았나     라이트너 상자를 색 막대로
   *
   * 숫자만 늘어놓으면 안 읽는다. 한 줄짜리 판정("오늘 1개 더")을 위에 둔다.
   */
  _statusCard() {
    const all = Parts.overall();
    const groups = Parts.progress();
    const mem = VocabMemory.summary();
    const stu = Store.state.student || {};
    const today = this._todayStats();
    const pace = this._pace(all);

    const ring = el("div", { class: "hm-ring" }, [
      el("span", { class: "hm-ring-num", text: `${all.pct}%` }),
      el("span", { class: "hm-ring-sub", text: `${all.clear}/${all.total}` })
    ]);
    requestAnimationFrame(() => {
      ring.style.background =
        `conic-gradient(#ffd24a ${all.pct * 3.6}deg, rgba(255,255,255,.22) 0deg)`;
    });

    return el("div", { class: "hm-status" }, [
      /* 이름 · 반 · 연속일 */
      el("div", { class: "hm-who" }, [
        el("span", { class: "hm-who-name", text: stu.name || "" }),
        stu.class && stu.class !== "—"
          ? el("span", { class: "hm-who-class", text: stu.class }) : null,
        (Store.state.progress.streak || {}).days
          ? el("span", { class: "hm-who-streak",
                         text: `🔥 ${Store.state.progress.streak.days}일 연속` })
          : null
      ].filter(Boolean)),

      /* ① 얼마나 왔나 */
      el("div", { class: "hm-status-top" }, [
        ring,
        el("div", { class: "hm-status-body" }, [
          el("b", { text: all.clear ? `${all.total - all.clear}개 남았습니다`
                                    : "아직 시작 전입니다" }),
          el("p", { text: all.clear
            ? `${all.total}개 중 ${all.clear}개 클리어 · 시험까지 ${this._dday()}`
            : `깰 파트는 모두 ${all.total}개 · 시험까지 ${this._dday()}` })
        ])
      ]),

      /* ② 제때 가고 있나 — 오늘 목표 */
      this._paceRow(pace),

      /* ③ 오늘 한 것 */
      today.count
        ? el("div", { class: "hm-today" }, [
            el("span", { class: "hm-today-tag", text: "오늘" }),
            el("span", { text: `${today.count}판 · ${today.words}문항 · 평균 ${today.avg}점` +
                               (today.min ? ` · ${today.min}분` : "") })
          ])
        : el("div", { class: "hm-today dim" }, [
            el("span", { class: "hm-today-tag", text: "오늘" }),
            el("span", { text: "아직 한 판도 안 풀었습니다" })
          ]),

      /* ④ 단어 기억 상태 */
      mem.seen ? this._memRow(mem) : null,

      /* 과별 진행 */
      el("div", { class: "hm-bars" }, groups.map(g => {
        const pct = g.total ? Math.round(100 * g.clear / g.total) : 0;
        const fill = el("div", { class: "hm-bar-fill" });
        requestAnimationFrame(() => { fill.style.width = pct + "%"; });
        return el("div", { class: "hm-bar-row" }, [
          el("span", { class: "hm-bar-name", text: g.label }),
          el("div", { class: "hm-bar" }, [fill]),
          el("span", { class: "hm-bar-cnt", text: `${g.clear}/${g.total}` })
        ]);
      }))
    ].filter(Boolean));
  },

  /** 오늘 푼 것. 학생이 "오늘 뭐 했나"를 바로 보게 한다. */
  _todayStats() {
    const today = Daily.today();
    const rows = (Store.state.progress.results || []).filter(r => r.section === today);
    if (!rows.length) return { count: 0 };
    const words = rows.reduce((n, r) => n + (r.total || 0), 0);
    const score = rows.reduce((n, r) => n + (r.score || 0), 0);
    const sec = rows.reduce((n, r) => n + (r.duration || 0), 0);
    return { count: rows.length, words,
             avg: words ? Math.round(100 * score / words) : 0,
             min: sec ? Math.round(sec / 60) : 0 };
  },

  /**
   * 하루에 몇 개씩 깨야 시험 전에 끝나는가.
   *
   * "남은 15개"만 보여 주면 많은지 적은지 감이 안 온다.
   * 남은 날로 나눠 **오늘 할 몫**으로 바꿔 줘야 움직인다.
   */
  _pace(all) {
    const left = Math.max(0, all.total - all.clear);
    const days = Math.max(1, Exam.dday);
    const need = left ? Math.max(1, Math.ceil(left / days)) : 0;
    return { left, days, need, doneToday: this._clearedToday() };
  },

  /** 오늘 클리어한 파트 수. 파트 기록의 타임스탬프로 센다. */
  _clearedToday() {
    const parts = Store.state.progress.parts || {};
    const from = new Date(Daily.today() + "T00:00:00").getTime();
    return Object.keys(parts).filter(id => {
      const s = parts[id];
      return s && s.at >= from && (s.best || 0) >= Exam.passPct;
    }).length;
  },

  _paceRow(p) {
    if (!p.left) {
      return el("div", { class: "hm-pace done" }, [
        el("span", { class: "hm-pace-ic", text: "✓" }),
        el("div", { class: "hm-pace-body" }, [
          el("b", { text: "전부 클리어했습니다" }),
          el("span", { text: "이제 틀린 것만 골라 도세요" })
        ])
      ]);
    }
    const hit = p.doneToday >= p.need;
    const bar = el("div", { class: "hm-pace-fill" });
    requestAnimationFrame(() => {
      bar.style.width = Math.min(100, Math.round(100 * p.doneToday / p.need)) + "%";
    });
    return el("div", { class: "hm-pace" + (hit ? " done" : "") }, [
      el("span", { class: "hm-pace-ic", text: hit ? "✓" : String(p.need - p.doneToday) }),
      el("div", { class: "hm-pace-body" }, [
        el("b", { text: hit ? "오늘 몫은 끝냈습니다"
                            : `오늘 ${p.need - p.doneToday}개 더 깨면 됩니다` }),
        el("span", { text: `하루 ${p.need}개 × ${p.days}일이면 시험 전에 끝납니다` }),
        el("div", { class: "hm-pace-bar" }, [bar])
      ])
    ]);
  },

  /**
   * 단어 기억 상태. 상자 5개를 셋으로 묶어 색 막대 하나로 만든다.
   * 상자 번호(1~5)는 학생에게 아무 뜻이 없다. **아직 모르는 게 몇 개**인지가 알고 싶은 것이다.
   */
  _memRow(mem) {
    const weak = mem.box[0] + mem.box[1];
    const mid  = mem.box[2] + mem.box[3];
    const done = mem.box[4];
    const tot  = Math.max(1, weak + mid + done);
    const seg = (cls, n) => {
      const d = el("div", { class: "hm-mem-seg " + cls });
      requestAnimationFrame(() => { d.style.width = (100 * n / tot) + "%"; });
      return d;
    };
    return el("div", { class: "hm-mem" }, [
      el("div", { class: "hm-mem-head" }, [
        el("span", { text: `단어 ${mem.seen}개` }),
        el("b", { text: done ? `외운 것 ${done}개` : `아직 약한 단어 ${weak}개` })
      ]),
      el("div", { class: "hm-mem-bar" }, [
        seg("done", done), seg("mid", mid), seg("weak", weak)
      ]),
      el("div", { class: "hm-mem-legend" }, [
        el("span", { class: "done", text: `외움 ${done}` }),
        el("span", { class: "mid",  text: `익히는 중 ${mid}` }),
        el("span", { class: "weak", text: `약함 ${weak}` })
      ])
    ]);
  },

  /* ---------- 이어하기 ---------- */

  /**
   * 하다 만 파트가 있으면 맨 위에 띄운다.
   * 138개짜리를 한자리에서 끝내라는 건 무리라, 나갔다 들어와도
   * "여기부터"가 바로 보여야 다시 앉는다.
   */
  _resumeCard() {
    const s = Spot.get();
    if (!s) return el("div", { class: "hidden" });

    const k = Parts.kind(s.kind) || {};
    const pct = Math.round(100 * s.at / s.total);
    const fill = el("div", { class: "hm-resume-fill" });
    requestAnimationFrame(() => { fill.style.width = pct + "%"; });

    return el("button", { class: "hm-resume", onclick: () => Spot.resume() }, [
      el("div", { class: "hm-resume-top" }, [
        el("span", { class: "hm-resume-tag", text: "이어하기" }),
        el("span", { class: "hm-resume-name", text: `${s.label} · ${k.label || ""}` }),
        el("span", { class: "hm-resume-go", text: "→" })
      ]),
      el("div", { class: "hm-resume-bar" }, [fill]),
      el("div", { class: "hm-resume-cnt", text: `${s.total}개 중 ${s.at}개까지` })
    ]);
  },

  /* ---------- 다시 봐야 할 단어 ---------- */

  _weakCard() {
    const weak = VocabMemory.weak(2);
    if (weak.length < 5) return el("div", { class: "hidden" });

    return el("button", { class: "hm-weak", onclick: () => WeakRun.start() }, [
      el("span", { class: "hm-weak-ic", text: "!" }),
      el("span", { class: "hm-weak-body" }, [
        el("b", { text: `자꾸 틀리는 단어 ${weak.length}개` }),
        el("span", { text: weak.slice(0, 6).map(w => w.en).join(", ") +
                           (weak.length > 6 ? " …" : "") })
      ]),
      el("span", { class: "hm-weak-go", text: "몰아서 →" })
    ]);
  },

  /* ---------- 펼침·접힘 ---------- */

  /**
   * 과를 접어 둘 수 있게 한다. 과가 여럿 붙으면(2과 · 올림포스) 목록이
   * 길어져서 아래쪽 교재로 가려면 한참 굴려야 한다.
   *
   * 상태는 기기에 남긴다. 학생마다 지금 파는 과가 다르고, 들어올 때마다
   * 다시 접는 건 번거롭다. 처음 들어온 학생에겐 다 펼쳐 보여 준다.
   */
  OPEN_KEY: "ddj_open_lessons",

  _openMap() {
    try { return JSON.parse(localStorage.getItem(this.OPEN_KEY)) || {}; }
    catch (e) { return {}; }
  },

  _isOpen(lesson) {
    const m = this._openMap();
    return m[lesson] !== false;          // 적힌 게 없으면 펼침
  },

  _setOpen(lesson, open) {
    const m = this._openMap();
    m[lesson] = open;
    try { localStorage.setItem(this.OPEN_KEY, JSON.stringify(m)); } catch (e) {}
  },

  /* ---------- 파트 목록 ---------- */

  /**
   * 과 > 문단 > 종류 세 층으로 쌓는다.
   * 교과서가 여러 과, 나중엔 올림포스까지 붙으므로 과가 맨 위에 와야
   * 어디까지가 한 교재인지 보인다.
   */
  _partList() {
    const parts = Parts.all();

    // 과별로 묶고, 그 안에서 문단별로 다시 묶는다.
    const lessons = [];
    parts.forEach(p => {
      let L = lessons.find(x => x.lesson === p.lesson);
      if (!L) lessons.push(L = {
        lesson: p.lesson,
        label: ((Data.lessons || []).find(x => x.id === p.lesson) || {}).label || p.lesson,
        scopes: []
      });
      let s = L.scopes.find(x => x.scope === p.scope);
      if (!s) L.scopes.push(s = { scope: p.scope, label: p.label, sub: p.sub,
                                  pageLabel: p.pageLabel, isAll: p.isAll,
                                  order: p.order, kinds: [] });
      s.kinds.push(p);
    });
    lessons.forEach(L => L.scopes.sort((a, b) => a.order - b.order));

    return el("div", { class: "hm-lessons" }, lessons.map(L => {
      const total = L.scopes.filter(s => !s.isAll).reduce((n, s) => n + s.kinds.length, 0);
      const clear = L.scopes.filter(s => !s.isAll)
        .reduce((n, s) => n + s.kinds.filter(p => Parts.isClear(p.id)).length, 0);

      const open = this._isOpen(L.lesson);
      const body = el("div", { class: "hm-parts" + (open ? "" : " hidden") },
        L.scopes.map(s => this._scopeCard(s)));

      // 접기 버튼은 **글자로** 말한다. 작은 화살표 하나로는 여기가 눌리는 곳인 줄 모른다.
      const chev = el("span", { class: "hm-lesson-chev", text: open ? "▾" : "▸" });
      const foldT = el("span", { text: open ? "접기" : "펼치기" });
      const fold = el("span", { class: "hm-lesson-fold" }, [foldT, chev]);

      return el("section", { class: "hm-lesson" }, [
        el("button", { class: "hm-lesson-head", onclick: () => {
          const nowOpen = body.classList.toggle("hidden") === false;
          chev.textContent = nowOpen ? "▾" : "▸";
          foldT.textContent = nowOpen ? "접기" : "펼치기";
          this._setOpen(L.lesson, nowOpen);
        }}, [
          el("span", { class: "hm-lesson-name", text: L.label }),
          el("span", { class: "hm-lesson-cnt", text: `${clear}/${total}` }),
          fold
        ]),
        body
      ]);
    }));
  },

  _scopeCard(s) {
    const clear = s.kinds.filter(p => Parts.isClear(p.id)).length;
    const allClear = clear === s.kinds.length;

    return el("div", { class: "hm-scope" + (allClear ? " clear" : "") +
                              (s.isAll ? " all" : "") }, [
      el("div", { class: "hm-scope-head" }, [
        el("div", { class: "hm-scope-title" }, [
          el("span", { class: "hm-scope-name", text: s.label }),
          s.sub ? el("span", { class: "hm-scope-sub", text: s.sub }) : null,
          s.pageLabel ? el("span", { class: "hm-scope-page", text: s.pageLabel }) : null
        ].filter(Boolean)),
        el("span", { class: "hm-scope-cnt" + (allClear ? " ok" : ""),
                     text: allClear ? "클리어" : `${clear}/${s.kinds.length}` })
      ]),
      el("div", { class: "hm-kinds" }, s.kinds.map(p => {
        const st = Parts.state(p.id);
        const ok = Parts.isClear(p.id);
        const k = Parts.kind(p.kind);
        return el("button", {
          class: "hm-kind" + (ok ? " done" : "") + (st.tries && !ok ? " tried" : ""),
          onclick: () => PartRun.start(p)
        }, [
          el("span", { class: "hm-kind-ic", text: ok ? "✓" : k.icon }),
          el("span", { class: "hm-kind-label", text: k.label }),
          el("span", { class: "hm-kind-meta", text:
            ok ? `${st.best}점` : (st.tries ? `${st.last}점 · 다시` : `${p.count}개`) })
        ]);
      }))
    ]);
  }
};
