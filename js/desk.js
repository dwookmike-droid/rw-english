/* ===========================================================
 *  desk.js — 선생님 운영 화면의 **데스크톱 껍데기**
 *
 *  같은 자료를 폭에 따라 다르게 그린다. 모바일 화면(teach.js)은 손대지 않는다 —
 *  출석을 찍는 손가락에 맞춰 잘 다듬어 둔 것이고, 그걸 넓은 화면 사정으로
 *  망가뜨릴 이유가 없다.
 *
 *  ── PC 에서 무엇이 문제였나 ────────────────────────────────
 *  1440px 에서 500px 짜리 칸 하나만 쓰고 나머지 65% 가 비어 있었다.
 *  세로로 쌓은 카드라 여덟 명을 보려면 스크롤을 해야 했고, 오늘 무엇을
 *  해야 하는지가 한 화면에 없었다.
 *
 *  ── 무엇을 보고 만들었나 ───────────────────────────────────
 *    · 좌측 사이드바 내비        Canvas · Schoology · Classting
 *    · 상단 KPI 스트립          학원관리 SaaS 들의 공통 첫 화면
 *    · 밀도 높은 표 + 인라인 조작 TeacherKit · Additio 의 출석부 격자
 *    · 목록과 상세를 나란히      목록을 잃지 않는 것이 이 화면의 핵심이다.
 *                               "박시윤 왜 결석?" 을 보다가 목록으로 못 돌아오면
 *                               출석 찍던 흐름이 끊긴다
 *
 *  ── 경계 ───────────────────────────────────────────────────
 *  이 파일은 **배치만** 한다. 저장·검증·계산은 전부 teach.js·member.js 에 있고
 *  여기서는 부르기만 한다. 두 화면이 서로 다른 규칙을 갖게 되는 순간
 *  "폰에서는 되는데 PC 에서는 안 된다" 가 시작된다.
 * =========================================================== */

const Desk = {
  MIN: 1024,                 // 이 폭부터 데스크톱. 아이패드 가로도 여기 든다
  _mq: null,

  /** 지금 데스크톱으로 그려야 하는가. */
  on() {
    if (!this._mq) this._mq = window.matchMedia(`(min-width:${this.MIN}px)`);
    return this._mq.matches;
  },

  /** 폭이 바뀌면 다시 그린다. 창을 끌어 줄였을 때 반쪽짜리로 남지 않게. */
  watch(redraw) {
    if (!this._mq) this.on();
    let last = this._mq.matches;
    const on = () => { if (this._mq.matches !== last) { last = this._mq.matches; redraw(); } };
    this._mq.addEventListener ? this._mq.addEventListener("change", on)
                              : this._mq.addListener(on);
  },

  NAV: [
    { id: "roll",    label: "오늘",   icon: "◎" },
    { id: "member",  label: "원생",   icon: "◍" },
    { id: "counsel", label: "상담",   icon: "◔" },
    { id: "exam",    label: "성적",   icon: "◑" },
    { id: "hw",      label: "과제",   icon: "◕" },
    { id: "fee",     label: "수강료", icon: "◒" },
  ],

  /* ---------- 껍데기 ---------- */

  render(body) {
    // 창을 끌어 폭이 바뀌면 다시 그린다. 한 번만 건다.
    if (!this._watching) { this._watching = true; this.watch(() => Teach.render()); }
    const app = $("#app"); app.innerHTML = "";
    document.documentElement.classList.add("desk");
    app.appendChild(el("div", { class: "dk" }, [
      this._side(),
      el("div", { class: "dk-main" }, [this._top(), this._kpi(), ...body]),
    ]));
  },

  _side() {
    const t = Teach;
    return el("aside", { class: "dk-side" }, [
      el("div", { class: "dk-brand" }, [
        el("b", { text: "리드앤라이트" }),
        el("span", { text: "운영" })
      ]),
      el("nav", { class: "dk-nav" }, this.NAV.map(n =>
        el("button", {
          class: "dk-navi" + (t.tab === n.id ? " on" : ""),
          onclick: () => t._openTab(n.id)
        }, [
          el("span", { class: "dk-navi-ic", text: n.icon }),
          el("span", { text: n.label }),
          this._badge(n.id)
        ].filter(Boolean))
      )),
      el("div", { class: "dk-side-foot" }, [
        el("button", { class: "dk-link", text: "학습 대시보드", onclick: () => {
          location.hash = ""; Admin.start();
        }}),
        el("button", { class: "dk-link", text: "로그아웃", onclick: () => {
          Backend.signOut(); location.reload();
        }})
      ])
    ]);
  },

  /** 사이드바 숫자 — 눌러야 할 이유가 있는 탭에만 붙는다. */
  _badge(id) {
    const s = Teach.signals || {};
    let n = 0;
    if (id === "hw") n = (s.hw || []).reduce((a, h) => a + Number(h.n || 0), 0);
    if (id === "fee") n = Object.keys(s.overdue || {}).length;
    if (id === "roll") n = Teach.members.filter(m => !Teach.marks[m.id]).length;
    if (!n) return null;
    return el("span", { class: "dk-badge" + (id === "roll" ? " soft" : ""), text: String(n) });
  },

  _top() {
    const t = Teach;
    const shift = d => {
      const x = new Date(t.date + "T00:00:00"); x.setDate(x.getDate() + d);
      t.date = Daily._ymd(x); t._load();
    };
    return el("header", { class: "dk-top" }, [
      el("div", { class: "dk-date" }, [
        el("button", { class: "dk-nav-btn", text: "‹", onclick: () => shift(-1) }),
        el("b", { text: t._dateLabel() }),
        el("button", { class: "dk-nav-btn", text: "›", onclick: () => shift(1) }),
        t.date === Daily.today() ? null
          : el("button", { class: "dk-today", text: "오늘로", onclick: () => {
              t.date = Daily.today(); t._load();
            }})
      ].filter(Boolean)),
      el("div", { class: "dk-top-r" }, [
        el("span", { class: "dk-who", text: (Teach.teacher && Teach.teacher.name) || "선생님" })
      ])
    ]);
  },

  /* ---------- 오늘 한 줄 요약 ----------
   *
   * 숫자만 놓지 않는다. **누르면 그 일로 간다.** 숫자를 보고 나서
   * 어디로 가야 하는지 다시 찾아야 하면 요약이 아니라 장식이다.
   */
  _kpi() {
    const t = Teach, s = t.signals || {};
    const n = t.members.length;
    const marked = t.members.filter(m => t.marks[m.id]).length;
    const came = t.members.filter(m => {
      const c = t.marks[m.id];
      return c && (c.status === "출석" || c.status === "지각" || c.status === "보강");
    }).length;
    const hw = (s.hw || []).reduce((a, h) => a + Number(h.n || 0), 0);
    const due = Object.keys(s.overdue || {}).length;
    const absent = Object.keys(s.absent || {}).length;

    const tile = (label, val, sub, cls, go) => el("button", {
      class: "dk-kpi" + (cls ? " " + cls : ""), onclick: go || (() => {})
    }, [
      el("span", { class: "dk-kpi-l", text: label }),
      el("b", { text: val }),
      el("span", { class: "dk-kpi-s", text: sub })
    ]);

    return el("div", { class: "dk-kpis" }, [
      tile("오늘 등원", `${came}`, `명단 ${n}명 중`, came ? "ok" : "", () => t._openTab("roll")),
      tile("출결 미입력", `${n - marked}`, n - marked ? "아직 안 찍음" : "다 찍었습니다",
           n - marked ? "warn" : "", () => t._openTab("roll")),
      tile("검사할 숙제", `${hw}`, hw ? "기한 지남" : "없습니다", hw ? "warn" : "",
           () => t._openTab("hw")),
      tile("미납", `${due}`, due ? "확인 필요" : "없습니다", due ? "bad" : "",
           () => t._openTab("fee")),
      tile("연속결석", `${absent}`, absent ? "2회 이상" : "없습니다", absent ? "bad" : "",
           () => t._openTab("roll")),
    ]);
  },

  /* ---------- 오늘 — 출결 표 ----------
   *
   * 카드가 아니라 표다. 여덟 명이든 오십 명이든 **스크롤 없이 한 화면**에
   * 들어와야 오늘 누가 안 왔는지가 보인다. 출결 단추는 표 안에 그대로 둔다 —
   * 상세로 들어갔다 나오는 왕복이 하루에 수십 번이면 그게 곧 부담이다.
   */
  roll() {
    const t = Teach;
    const rows = t.members.map(m => this._row(m));
    return el("div", { class: "dk-split" }, [
      el("section", { class: "dk-panel" }, [
        el("div", { class: "dk-panel-h" }, [
          el("h2", { text: "오늘 출결" }),
          el("div", { class: "dk-panel-a" }, [
            el("button", { class: "dk-btn", text: "나머지 전원 출석",
                           onclick: () => t._bulkMark && t._bulkMark() }),
          ])
        ]),
        el("table", { class: "dk-tbl" }, [
          el("thead", {}, [el("tr", {}, [
            el("th", { text: "이름" }), el("th", { text: "학교 · 반" }),
            el("th", { class: "c", text: "출결" }),
            el("th", { class: "c", text: "앱" }), el("th", { class: "c", text: "학부모" })
          ])]),
          el("tbody", {}, rows)
        ])
      ]),
      this.rail()
    ]);
  },

  _row(m) {
    const t = Teach;
    const cur = t.marks[m.id];
    const who = [t.schools[m.school_id], m.grade, m.class].filter(Boolean).join(" · ");
    const link = t.links[m.id];

    const btns = el("td", { class: "c" }, [
      el("div", { class: "dk-marks" }, t.STATUS.map(s =>
        el("button", {
          class: "dk-mark " + s.cls + (cur && cur.status === s.id ? " on" : ""),
          text: s.short, title: s.id,
          onclick: e => { e.stopPropagation(); t._mark(m, s.id); }
        })))
    ]);

    return el("tr", {
      class: "dk-tr" + (t.member === m.id ? " sel" : "") + (cur ? "" : " todo"),
      onclick: () => Member.open(m.id)
    }, [
      el("td", {}, [
        el("b", { text: m.name }),
        cur && cur.source === "qr" ? el("span", { class: "dk-tag", text: "QR" }) : null
      ].filter(Boolean)),
      el("td", { class: "dim", text: who }),
      btns,
      el("td", { class: "c dim", text: m.student_id ? "●" : "—" }),
      el("td", { class: "c dim", text: link ? `${link.view_count || 0}회` : "—" })
    ]);
  },

  /* ---------- 우측 상세 ---------- */

  rail() {
    if (!Teach.member) {
      return el("aside", { class: "dk-rail empty" }, [
        el("p", { text: "학생을 고르면 여기에 상세가 열립니다." }),
        el("p", { class: "dim", text: "목록은 그대로 남습니다." })
      ]);
    }
    return el("aside", { class: "dk-rail" }, [
      el("button", { class: "dk-rail-x", text: "✕ 닫기", onclick: () => {
        Teach.member = null; Member.data = null;
        if (/^#today\//.test(location.hash)) location.hash = "#today";
        Teach.render();
      }}),
      Member.detail()
    ]);
  },

  /* ---------- 신호 줄 ----------
   *
   * KPI 는 "몇 개인가", 신호는 "누구인가" 다. 둘 다 있어야 손이 움직인다.
   * 숫자만 보고 누구인지 다시 찾아야 하면 한 단계가 더 드는 것이다.
   */
  alerts() {
    const s = Teach.signals;
    if (!s) return el("div", { class: "hidden" });
    const chips = [];
    (s.hw || []).forEach(h => chips.push(el("button", {
      class: "dk-alert warn", text: `숙제 검사 ${h.n}명 · ${h.title}`,
      onclick: () => Teach._openTab("hw") })));
    Object.entries(s.absent || {}).forEach(([mid, n]) => {
      const m = Teach.members.find(x => x.id === +mid);
      if (m) chips.push(el("button", { class: "dk-alert bad", text: `연속결석 ${m.name} ${n}회`,
        onclick: () => Member.open(+mid) }));
    });
    const od = Object.keys(s.overdue || {}).length;
    if (od) chips.push(el("button", { class: "dk-alert bad", text: `미납 ${od}명`,
      onclick: () => Teach._openTab("fee") }));
    Object.entries(s.links || {}).forEach(([mid, n]) => {
      const m = Teach.members.find(x => x.id === +mid);
      if (m) chips.push(el("button", { class: "dk-alert warn", text: `${m.name} 링크 오늘 ${n}회 열람`,
        onclick: () => Member.open(+mid) }));
    });
    if (!chips.length) return el("div", { class: "hidden" });
    return el("div", { class: "dk-alerts" }, chips);
  },

  /* ---------- 원생 ----------
   *
   * 오늘 표와 열이 다르다. 여기서 알고 싶은 것은 "이 아이가 지금 어떤 상태인가" 지
   * "오늘 왔나" 가 아니다.
   */
  roster() {
    const t = Teach;
    return el("div", { class: "dk-split" }, [
      el("section", { class: "dk-panel" }, [
        el("div", { class: "dk-panel-h" }, [
          el("h2", { text: `원생 ${t.members.length}명` })
        ]),
        el("table", { class: "dk-tbl" }, [
          el("thead", {}, [el("tr", {}, [
            el("th", { text: "이름" }), el("th", { text: "학교" }),
            el("th", { text: "학년 · 반" }), el("th", { class: "c", text: "목표" }),
            el("th", { class: "c", text: "학습앱" }), el("th", { class: "c", text: "학부모 링크" })
          ])]),
          el("tbody", {}, t.members.map(m => {
            const l = t.links[m.id];
            return el("tr", {
              class: "dk-tr" + (t.member === m.id ? " sel" : ""),
              onclick: () => Member.open(m.id)
            }, [
              el("td", {}, [el("b", { text: m.name })]),
              el("td", { class: "dim", text: t.schools[m.school_id] || "—" }),
              el("td", { class: "dim", text: [m.grade, m.class].filter(Boolean).join(" · ") || "—" }),
              el("td", { class: "c dim", text: m.goal_grade || "—" }),
              el("td", { class: "c dim", text: m.student_id ? "연결됨" : "미연결" }),
              el("td", { class: "c dim", text: l ? `${l.view_count || 0}회 열람` : "미발급" })
            ]);
          }))
        ])
      ]),
      this.rail()
    ]);
  },

  /* ---------- 성적 ----------
   *
   * 폰에서는 학생 한 줄에 점수 칸 하나였다. 넓은 화면에서는 **격자**가 맞다.
   *   · 점수 칸이 세로로 늘어서므로 탭키만 눌러 끝까지 내려간다
   *   · 넣는 즉시 백분율이 뜬다. 250/25 같은 오타가 저장 전에 보인다
   *   · 영역별(듣기·독해·어휘·어법)을 여기서 넣는다 — 학부모 화면이 이미 그걸
   *     보여주는데 웹에 넣을 길이 없어 노션 이관분에만 값이 있었다
   *   · 최근 입력한 시험은 오른쪽에. 폰에서는 한참 스크롤해야 나왔다
   */
  exam() {
    const t = Teach;
    if (t.exams === null) return this.wrap([el("div", { class: "boot", text: "불러오는 중…" })]);
    const f = t.examForm || (t.examForm = { date: t.date, category: "단어", title: "", total: "" });
    const mock = f.category === "모의고사";
    const total = Number(f.total);

    const inp = (props, on) => { const n = el("input", props); n.addEventListener("input", on); return n; };
    const bar = el("div", { class: "dk-bar" }, [
      inp({ class: "dk-in", type: "date", value: f.date }, e => { f.date = e.target.value || t.date; }),
      (() => {
        const sel = el("select", { class: "dk-in" }, t.EXAM_CATS.map(c =>
          el("option", { value: c, text: c, ...(f.category === c ? { selected: "selected" } : {}) })));
        sel.addEventListener("change", () => { f.category = sel.value; t.render(); });
        return sel;
      })(),
      inp({ class: "dk-in wide", placeholder: "시험 이름 (예: 단어 8회)", value: f.title },
          e => { f.title = e.target.value; }),
      inp({ class: "dk-in num", type: "number", inputmode: "numeric",
            placeholder: mock ? "총점 100" : "총점", value: f.total },
          e => { f.total = e.target.value; this._pcts(); }),
      el("label", { class: "dk-chk" }, [
        (() => {
          const c = el("input", { type: "checkbox", ...(t.examSubOn ? { checked: "checked" } : {}) });
          c.addEventListener("change", () => { t.examSubOn = c.checked; t.render(); });
          return c;
        })(),
        el("span", { text: "영역별 입력" })
      ])
    ]);

    const head = ["이름", "점수"];
    if (mock) head.push("등급");
    if (t.examSubOn) head.push(...t.SUB_KEYS);
    head.push("%");

    const rows = t.members.map(m => {
      const score = inp({ class: "dk-in num", type: "number", inputmode: "decimal",
                          placeholder: "-", value: t.examScores[m.id] ?? "" },
                        e => { t.examScores[m.id] = e.target.value; this._pcts(); });
      const pct = el("td", { class: "c dim", "data-pct": String(m.id), text: "—" });

      const tds = [el("td", {}, [el("b", { text: m.name })]), el("td", { class: "c" }, [score])];
      if (mock) {
        const band = el("select", { class: "dk-in" }, [
          el("option", { value: "", text: "—" }),
          ...t.BANDS.map(b => el("option", { value: b, text: b,
            ...(t.examBands[m.id] === b ? { selected: "selected" } : {}) }))
        ]);
        band.addEventListener("change", () => { t.examBands[m.id] = band.value; });
        tds.push(el("td", { class: "c" }, [band]));
      }
      if (t.examSubOn) {
        for (const k of t.SUB_KEYS) {
          const cur = (t.examSub[m.id] || {})[k] ?? "";
          const box = inp({ class: "dk-in num sm", type: "number", inputmode: "numeric",
                            placeholder: "-", value: cur },
                          e => {
                            t.examSub[m.id] = t.examSub[m.id] || {};
                            t.examSub[m.id][k] = e.target.value;
                          });
          tds.push(el("td", { class: "c" }, [box]));
        }
      }
      tds.push(pct);
      return el("tr", { class: "dk-tr" }, tds);
    });

    setTimeout(() => this._pcts(), 0);

    return el("div", { class: "dk-split" }, [
      el("section", { class: "dk-panel" }, [
        el("div", { class: "dk-panel-h" }, [
          el("h2", { text: "성적 입력" }),
          el("span", { class: "dim", id: "dk-exam-sum", text: "" })
        ]),
        bar,
        el("table", { class: "dk-tbl dk-grid" }, [
          el("thead", {}, [el("tr", {}, head.map((h, i) =>
            el("th", { class: i ? "c" : "", text: h })))]),
          el("tbody", {}, rows)
        ]),
        el("button", { class: "dk-btn wide", text: "저장", onclick: () => t._examSave() }),
        el("p", { class: "dk-note", text:
          "점수를 넣은 학생만 저장합니다. 같은 (날짜·이름) 시험을 다시 저장하면 그 줄이 고쳐집니다." })
      ]),
      this._examRail()
    ]);
  },

  /** 백분율을 그 자리에서 다시 센다. 다시 그리면 입력 칸의 커서가 튄다. */
  _pcts() {
    const t = Teach, total = Number((t.examForm || {}).total);
    let n = 0, sum = 0;
    for (const m of t.members) {
      const cell = document.querySelector(`[data-pct="${m.id}"]`);
      if (!cell) continue;
      const v = Number(String(t.examScores[m.id] ?? "").trim());
      if (!(total > 0) || !isFinite(v) || String(t.examScores[m.id] ?? "").trim() === "") {
        cell.textContent = "—"; cell.className = "c dim"; continue;
      }
      const p = Math.round(100 * v / total);
      cell.textContent = p + "%";
      // 총점을 넘으면 오타다. 저장 전에 보이는 편이 낫다.
      cell.className = "c " + (v > total ? "bad" : p >= 80 ? "ok" : p >= 60 ? "" : "warn");
      n++; sum += p;
    }
    const sm = document.getElementById("dk-exam-sum");
    if (sm) sm.textContent = n ? `${n}명 입력 · 평균 ${Math.round(sum / n)}%` : "아직 입력 없음";
  },

  _examRail() {
    const t = Teach;
    const groups = [];
    (t.exams || []).forEach(e => {
      const key = e.taken_on + "|" + e.title;
      let g = groups.find(x => x.key === key);
      if (!g) groups.push(g = { key, taken_on: e.taken_on, title: e.title,
                                category: e.category, total: e.total, rows: [] });
      g.rows.push(e);
    });
    return el("aside", { class: "dk-rail" }, [
      el("h3", { class: "dk-rail-h", text: "최근 입력한 시험" }),
      groups.length
        ? el("div", { class: "dk-list" }, groups.slice(0, 14).map(g => {
            const done = g.rows.filter(r => r.score != null).length;
            return el("button", { class: "dk-listrow", onclick: () => {
              t.examForm = { date: g.taken_on, category: g.category, title: g.title,
                             total: g.total ?? "" };
              t.examScores = {}; t.examBands = {}; t.examSub = {};
              g.rows.forEach(e => {
                if (e.score != null) t.examScores[e.member_id] = String(e.score);
                if (e.grade_band) t.examBands[e.member_id] = e.grade_band;
              });
              t.render();
            }}, [
              el("b", { text: g.title }),
              el("span", { text: `${t._md(g.taken_on)} · ${g.category} · ${done}명` })
            ]);
          }))
        : el("p", { class: "dk-empty", text: "아직 없습니다." }),
      el("p", { class: "dk-note", text: "누르면 그 시험이 왼쪽에 다시 올라옵니다. 고쳐서 저장하면 덮어씁니다." })
    ]);
  },

  /* ---------- 과제 ----------
   *
   * 폰에서는 최근 배정을 하나씩 펼쳐야 누가 안 냈는지 보였다.
   * 넓은 화면에서는 **성적부처럼 한 판**으로 본다 — 학생이 세로, 과제가 가로.
   * "류호준이 세 번 연속 안 냈다" 같은 것은 그렇게 놓아야 보인다.
   *
   * 매트릭스는 **읽기 전용**이다. 칸을 눌러 상태를 돌리게 하면 잘못 누른 것을
   * 되돌리기 어렵다. 열을 누르면 아래 검사 표가 그 과제로 바뀐다.
   */
  hw() {
    const t = Teach;
    if (t.hw === null) return this.wrap([el("div", { class: "boot", text: "불러오는 중…" })]);

    const groups = [];
    t.hw.forEach(h => {
      const key = h.assigned_on + "|" + h.title;
      let g = groups.find(x => x.key === key);
      if (!g) groups.push(g = { key, assigned_on: h.assigned_on, title: h.title, rows: [] });
      g.rows.push(h);
    });
    const cols = groups.slice(0, 8);
    if (!t.hwOpen && cols.length) t.hwOpen = cols[0].key;
    const sel = groups.find(g => g.key === t.hwOpen) || cols[0] || null;

    return el("div", { class: "dk-split" }, [
      el("section", { class: "dk-panel" }, [
        cols.length ? this._hwMatrix(cols) : el("p", { class: "dk-empty", text: "아직 배정한 과제가 없습니다." }),
        sel ? this._hwCheck(sel) : el("div", { class: "hidden" })
      ]),
      this._hwRail()
    ]);
  },

  _hwMatrix(cols) {
    const t = Teach;
    // 색은 HW_STATUS 의 cls 와 같아야 한다 — 매트릭스와 검사 표가 다른 색이면
    // 같은 상태를 두 번 배워야 한다.
    const cls = Object.fromEntries(Teach.HW_STATUS.map(s => [s.id, s.cls]));
    const mk = Object.fromEntries(Teach.HW_STATUS.map(s => [s.id, s.short]));
    return el("div", { class: "dk-mtx-wrap" }, [
      el("div", { class: "dk-panel-h" }, [
        el("h2", { text: "과제 현황" }),
        el("span", { class: "dim", text: "열을 누르면 아래에서 검사합니다" })
      ]),
      el("table", { class: "dk-tbl dk-mtx" }, [
        el("thead", {}, [el("tr", {}, [
          el("th", { text: "학생" }),
          ...cols.map(g => el("th", {
            class: "c mtx-h" + (t.hwOpen === g.key ? " on" : ""),
            title: g.title,
            onclick: () => { t.hwOpen = g.key; t.render(); }
          }, [
            el("small", { text: t._md(g.assigned_on) }),
            el("span", { text: g.title.length > 10 ? g.title.slice(0, 10) + "…" : g.title })
          ]))
        ])]),
        el("tbody", {}, t.members.map(m => el("tr", { class: "dk-tr" }, [
          el("td", {}, [el("b", { text: m.name })]),
          ...cols.map(g => {
            const h = g.rows.find(x => x.member_id === m.id);
            if (!h) return el("td", { class: "c dim", text: "·" });
            const st = h.status || "미완료";
            return el("td", { class: "c" }, [
              el("span", { class: "dk-cell " + (cls[st] || "late"), text: mk[st] || "미",
                           title: `${m.name} · ${st}` })
            ]);
          })
        ])))
      ])
    ]);
  },

  _hwCheck(g) {
    const t = Teach;
    const undone = g.rows.filter(h => h.status === "미완료" || !h.status).length;
    return el("div", { class: "dk-check" }, [
      el("div", { class: "dk-panel-h" }, [
        el("h2", { text: `검사 — ${g.title}` }),
        el("span", { class: "dim", text: `${t._md(g.assigned_on)} · ${g.rows.length}명` +
          (undone ? ` · 미검사 ${undone}` : " · 검사 끝") })
      ]),
      el("table", { class: "dk-tbl" }, [
        el("thead", {}, [el("tr", {}, [
          el("th", { text: "이름" }), el("th", { class: "c", text: "검사" }),
          el("th", { text: "코멘트" }), el("th", { class: "c", text: "점수" }),
          el("th", { class: "c", text: "제출" })
        ])]),
        el("tbody", {}, g.rows.map(h => {
          const m = t.members.find(x => x.id === h.member_id);
          const note = el("input", { class: "dk-in wide", placeholder: "—", value: h.comment || "" });
          // 칠 때마다 저장하면 글자 수만큼 요청이 간다. 칸을 벗어날 때 한 번만.
          note.addEventListener("change", () => {
            h.comment = note.value.trim() || null;
            t._hwMark(h, h.status || "미완료", true);
          });
          return el("tr", { class: "dk-tr" + (h.status && h.status !== "미완료" ? " done" : "") }, [
            el("td", {}, [el("b", { text: m ? m.name : "(퇴원)" })]),
            el("td", { class: "c" }, [
              el("div", { class: "dk-marks" }, t.HW_STATUS.map(s =>
                el("button", {
                  class: "dk-mark " + s.cls + (h.status === s.id ? " on" : ""),
                  text: s.short, title: s.id,
                  onclick: () => t._hwMark(h, s.id)
                })))
            ]),
            el("td", {}, [note]),
            el("td", { class: "c dim",
                       text: h.score != null && h.total ? `${h.score}/${h.total}` : "—" }),
            el("td", { class: "c dim", text: h.submitted_on ? t._md(h.submitted_on) : "—" })
          ]);
        }))
      ])
    ]);
  },

  _hwRail() {
    const t = Teach;
    const f = t.hwForm || (t.hwForm = { date: t.date, title: "", due: "", body: "" });
    if (!t.hwPick) t.hwPick = new Set(t.members.map(m => m.id));
    const inp = (props, on) => { const n = el("input", props); n.addEventListener("input", on); return n; };
    const allOn = t.hwPick.size === t.members.length;

    return el("aside", { class: "dk-rail" }, [
      el("h3", { class: "dk-rail-h", text: "새 과제 배정" }),
      el("div", { class: "dk-form" }, [
        el("label", { class: "dk-lab", text: "낸 날" }),
        inp({ class: "dk-in", type: "date", value: f.date }, e => { f.date = e.target.value || t.date; }),
        el("label", { class: "dk-lab", text: "마감" }),
        inp({ class: "dk-in", type: "date", value: f.due }, e => { f.due = e.target.value; }),
        el("label", { class: "dk-lab", text: "이름" }),
        inp({ class: "dk-in", placeholder: "예: 본문 암기 1~3", value: f.title },
            e => { f.title = e.target.value; }),
        el("label", { class: "dk-lab", text: "내용" }),
        inp({ class: "dk-in", placeholder: "선택", value: f.body }, e => { f.body = e.target.value; }),
      ]),
      el("p", { class: "dk-lab", text: `배정 대상 ${t.hwPick.size}명` }),
      el("div", { class: "dk-picks" }, [
        el("button", { class: "dk-pick" + (allOn ? " on" : ""), text: "전원", onclick: () => {
          t.hwPick = allOn ? new Set() : new Set(t.members.map(m => m.id)); t.render();
        }}),
        ...t.members.map(m => el("button", {
          class: "dk-pick" + (t.hwPick.has(m.id) ? " on" : ""), text: m.name,
          onclick: () => {
            t.hwPick.has(m.id) ? t.hwPick.delete(m.id) : t.hwPick.add(m.id);
            t.render();
          }
        }))
      ]),
      el("button", { class: "dk-btn wide", text: `${t.hwPick.size}명에게 배정`,
                     onclick: () => t._hwAssign() }),
      el("p", { class: "dk-note", text:
        "OMR 숙제는 여기서 안 냅니다 — omr/ 로 만들면 자동으로 등록되고 점수까지 붙습니다." })
    ]);
  },

  /** 나머지 탭 — 기존 렌더러를 넓은 칸에 그대로 담는다. */
  wrap(nodes) {
    return el("div", { class: "dk-one" }, [
      el("section", { class: "dk-panel" }, nodes)
    ]);
  },
};
