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

  /** 나머지 탭 — 기존 렌더러를 넓은 칸에 그대로 담는다. */
  wrap(nodes) {
    return el("div", { class: "dk-one" }, [
      el("section", { class: "dk-panel" }, nodes)
    ]);
  },
};
