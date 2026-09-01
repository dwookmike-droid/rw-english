/* ===========================================================
 *  admin.js — 선생님 대시보드 (?admin 으로 진입, 관리자 키로 잠금)
 *
 *  **학생 화면과 같은 것을 본다.**
 *  학생은 "파트를 몇 개 깼나"로 자기 상태를 재는데 대시보드만 '응시 수'를
 *  세면 두 화면이 딴소리를 한다. 학생에게 "몇 개 깼어?"라고 물었을 때
 *  선생님 화면에 같은 숫자가 떠 있어야 대화가 된다.
 *
 *  세 화면이다.
 *    학생별   누가 어디까지 왔나 — 펼치면 파트 격자와 약한 단어까지
 *    파트별   어디서 다 같이 막히나 — 클리어율 낮은 순
 *    최근     방금 누가 뭘 풀었나
 *
 *  데이터는 백엔드 `apiAdmin` 이 준다.
 *    students  명단
 *    results   제출 이력 (section=날짜, kind=파트 이름, duration=초)
 *    progress  sid별 진도 요약 {parts, box, weak, streak, seen}
 *
 *  백엔드가 없으면(로컬 모드) **이 기기의 기록으로 미리보기**를 그린다.
 *  화면 모양을 확인하려고 배포부터 할 수는 없다.
 * =========================================================== */

const Admin = {
  data: null,
  local: false,          // 백엔드 없이 이 기기 기록으로 그린 화면인가
  tab: "student",        // student | part | recent
  termId: null,          // 지금 보고 있는 시험
  school: "전체",        // 학교 필터 — 여러 학교가 섞이면 반 이름만으로는 못 가른다
  filter: "전체",        // 반 필터
  sortKey: "prog",
  open: {},              // 펼쳐 둔 학생 sid

  async start() {
    // 출결은 따로 뺐다. 대시보드는 콘텐츠 팩까지 기다리는데
    // 출석만 찍으러 들어온 화면이 그걸 기다릴 이유가 없다.
    if (/^#today/.test(location.hash)) return Teach.start();

    document.documentElement.classList.remove("dark");   // 대시보드는 라이트
    // 이 화면의 세션은 학생 세션과 따로 둔다(같은 기기에서 서로 덮지 않게).
    if (typeof SupabaseBackend !== "undefined") SupabaseBackend.scope = "teacher";
    const app = $("#app");
    app.innerHTML = "";
    app.appendChild(el("div", { class: "boot", text: "불러오는 중…" }));

    // 파트 이름·격자를 그리려면 학생 화면과 같은 자료가 필요하다.
    try { await Data.load(); } catch (e) {}

    if (!API.enabled) { this.local = true; this.data = this._fromDevice(); return this.render(); }
    // 시트 방식은 관리자 키, Supabase 는 선생님 계정으로 들어온다.
    const saved = sessionStorage.getItem("ddj_admin_key");
    if (Backend.adminAuth === "email") { this._load({}); }      // 세션이 살아 있으면 그대로 열린다
    else if (saved) { this._load({ key: saved }); }
    else this.renderLogin();
  },

  /* ---------- 잠금 ---------- */

  /**
   * `onCred` 를 주면 그쪽으로 넘긴다. 출결 화면(teach.js)이 이 화면을 그대로 쓴다 —
   * 선생님 로그인 화면을 두 벌 만들 이유가 없다.
   */
  renderLogin(msg, onCred) {
    const app = $("#app"); app.innerHTML = "";
    const byEmail = Backend.adminAuth === "email";

    const f1 = el("input", {
      class: "login-input", autocomplete: "off",
      placeholder: byEmail ? "선생님 이메일" : "관리자 키",
      type: byEmail ? "email" : "password"
    });
    const f2 = byEmail ? el("input", { class: "login-input", placeholder: "비밀번호", type: "password" }) : null;
    const m = el("div", { class: "login-msg", text: msg || "" });

    const submit = () => {
      const v = f1.value.trim();
      if (!v) return;
      const cred = byEmail ? { email: v, password: f2.value } : { key: v };
      if (byEmail && !f2.value) return;
      if (onCred) return onCred(cred);
      this._load(cred);
    };
    const btn = el("button", { class: "primary-btn big", text: "대시보드 열기", onclick: submit });
    [f1, f2].filter(Boolean).forEach(x =>
      x.addEventListener("keydown", e => { if (e.key === "Enter") submit(); }));

    app.appendChild(el("div", { class: "login-screen" }, [
      el("div", { class: "login-logo", text: "📊" }),
      el("h1", { class: "login-title", text: "선생님 대시보드" }),
      el("p", { class: "login-sub", text: (window.CONFIG && CONFIG.APP_TITLE) || "" }),
      el("div", { class: "login-card" }, [f1, f2, btn, m,
        el("p", { class: "login-hint", text: byEmail
          ? "Supabase 에 만든 선생님 계정으로 들어옵니다. 학생 계정으로는 안 열립니다."
          : "관리자 키는 백엔드(Apps Script)의 ADMIN_KEY 속성과 같아야 해요." })].filter(Boolean))
    ]));
    f1.focus();
  },

  async _load(cred, termId) {
    const app = $("#app"); app.innerHTML = "";
    app.appendChild(el("div", { class: "boot", text: "불러오는 중…" }));
    let r;
    try { r = await API.admin(cred, { termId: termId || this.termId }); } catch (e) { r = { ok: false }; }
    if (!r || !r.ok) {
      sessionStorage.removeItem("ddj_admin_key");
      return this.renderLogin(r && r.reason === "auth" ? "계정이나 키가 맞지 않아요." : "연결에 실패했어요. 다시 시도하세요.");
    }
    if (cred && cred.key) sessionStorage.setItem("ddj_admin_key", cred.key);
    this.cred = cred;
    this.local = false;
    this.data = r;
    this.termId = r.termId || null;

    // **그 시험의 자료로 갈아 끼운다.** 파트 격자는 시험마다 다르다 —
    // 남의 시험 파트 목록 위에 점수를 얹으면 아무것도 안 맞는다.
    const term = (r.terms || []).find(t => t.id === this.termId);
    if (term && typeof Exam !== "undefined") {
      Exam.set(term);
      this._pl = null;                                  // 파트 목록 캐시 무효화
      if (term.pack_id) { try { await Data.load(term.pack_id); } catch (e) {} }
    }
    this.render();
  },

  /**
   * 백엔드 없이 이 기기의 기록으로 만든 미리보기.
   * 배포 전에 화면을 확인하려고 쓴다. 학생 한 명(이 기기)만 뜬다.
   */
  _fromDevice() {
    const st = Store.load().student || { name: "이 기기", class: "—", sid: "local" };
    const p = Store.state.progress || {};
    const box = [0, 0, 0, 0, 0], weak = [];
    const vb = p.vocabBox || {};
    Object.keys(vb).forEach(en => {
      const s = vb[en] || {};
      const b = Math.min(Math.max(s.box || 1, 1), 5);
      box[b - 1]++;
      if ((s.wrong || 0) >= 2 && b <= 2) weak.push({ en, wrong: s.wrong || 0 });
    });
    weak.sort((a, b) => b.wrong - a.wrong);
    const sid = st.sid || "local";
    return {
      ok: true, now: Date.now(), terms: [], schools: [],
      students: [{ sid, name: st.name, "class": st.class, school: st.school || "", grade: st.grade || "", last_login: Date.now() }],
      results: (p.results || []).map(r => ({
        ts: r.when, sid, name: st.name, "class": st.class,
        section: r.section, kind: r.kind, score: r.score, total: r.total,
        pct: r.pct, duration: r.duration || 0
      })),
      progress: { [sid]: {
        parts: p.parts || {}, box, seen: Object.keys(vb).length,
        weak: weak.slice(0, 12), wrongCount: (p.wrong || []).length,
        streak: p.streak || null, updated: Date.now()
      } }
    };
  },

  /* ---------- 집계 ---------- */

  /** 진행률을 재는 기준이 되는 파트 목록. 전범위는 같은 어휘를 다시 세므로 뺀다. */
  _partList() {
    if (!this._pl) this._pl = Parts.all().filter(p => !p.isAll);
    return this._pl;
  },

  _progOf(sid) { return (this.data.progress || {})[sid] || {}; },
  _partsOf(sid) { return this._progOf(sid).parts || {}; },
  _isClear(pm, id) { const s = pm[id]; return !!s && (s.best || 0) >= Exam.passPct; },

  /** 학생별 한 줄 요약. 표의 각 행이 된다. */
  _agg() {
    const list = this._partList();
    const total = list.length;
    const today = Daily.today();
    const bySid = {};
    (this.data.results || []).forEach(r => (bySid[r.sid] || (bySid[r.sid] = [])).push(r));

    return (this.data.students || []).map(s => {
      const pm = this._partsOf(s.sid);
      const rs = (bySid[s.sid] || []).slice().sort((a, b) => +new Date(b.ts) - +new Date(a.ts));
      const clear = list.filter(p => this._isClear(pm, p.id)).length;
      const n = rs.length;
      const avg = n ? Math.round(rs.reduce((a, r) => a + (+r.pct || 0), 0) / n) : 0;
      const secs = rs.reduce((a, r) => a + (+r.duration || 0), 0);
      const todayRows = rs.filter(r => this._ymd(r.ts) === today);
      const lastTs = n ? +new Date(rs[0].ts) : (s.last_login ? +new Date(s.last_login) : 0);
      const pr = this._progOf(s.sid);
      // 첫 점수 평균 — 재시험으로 올린 값이 아니라 처음 풀었을 때의 실력.
      const firsts = Object.keys(pm).map(id => pm[id]).filter(x => x && x.first != null).map(x => x.first);
      const firstAvg = firsts.length ? Math.round(firsts.reduce((a, b) => a + b, 0) / firsts.length) : 0;
      return {
        sid: s.sid, name: s.name, klass: s["class"] || "",
        school: s.school || "", grade: s.grade || "", firstAvg,
        clear, total, pct: total ? Math.round(100 * clear / total) : 0,
        n, avg, secs, lastTs,
        today: { n: todayRows.length, min: Math.round(todayRows.reduce((a, r) => a + (+r.duration || 0), 0) / 60) },
        streak: (pr.streak || {}).days || 0,
        weak: pr.weak || [], box: pr.box || [0, 0, 0, 0, 0], seen: pr.seen || 0,
        rows: rs
      };
    });
  },

  /** 파트별 요약. 다 같이 막히는 곳을 찾는다. */
  _partAgg(rows) {
    const list = this._partList();
    return list.map(p => {
      let clear = 0, tried = 0, sum = 0;
      rows.forEach(r => {
        const s = this._partsOf(r.sid)[p.id];
        if (!s) return;
        tried++; sum += (s.best || 0);
        if ((s.best || 0) >= Exam.passPct) clear++;
      });
      return {
        ...p, clear, tried, avg: tried ? Math.round(sum / tried) : 0,
        rate: rows.length ? Math.round(100 * clear / rows.length) : 0
      };
    });
  },

  /* ---------- 화면 ---------- */

  render() {
    const app = $("#app"); app.innerHTML = "";
    let rows = this._agg();
    const schools = ["전체", ...Array.from(new Set(rows.map(r => r.school))).filter(Boolean)];
    if (this.school !== "전체") rows = rows.filter(r => r.school === this.school);
    const classes = ["전체", ...Array.from(new Set(rows.map(r => r.klass))).filter(Boolean)];
    if (this.filter !== "전체") rows = rows.filter(r => r.klass === this.filter);

    app.appendChild(this._top());
    app.appendChild(this._termRow());
    if (this.local) app.appendChild(el("div", { class: "adm-local" }, [
      el("b", { text: "로컬 미리보기" }),
      el("span", { text: "백엔드(Apps Script)가 연결되지 않아 이 기기의 기록만 보입니다. " +
                         "config.js 의 APPS_SCRIPT_URL 을 채우면 전체 학생이 뜹니다." })
    ]));
    app.appendChild(this._stats(rows));
    app.appendChild(this._tabs());

    if (this.tab === "student") {
      app.appendChild(this._controls(classes, false, schools));
      app.appendChild(this._studentTable(rows));
    } else if (this.tab === "part") {
      app.appendChild(this._controls(classes, true, schools));
      app.appendChild(this._partTable(rows));
    } else {
      app.appendChild(this._recent(rows));
    }

    app.appendChild(el("div", { class: "adm-foot muted", text:
      `${(this.data.terms || []).find(t => t.id === this.termId)?.label || Exam.label} · ` +
      `기준 ${this._fmtDate(this.data.now)} · 파트 ${this._partList().length}개 · 통과 ${Exam.passPct}점` }));
    window.scrollTo(0, 0);
  },

  _top() {
    return el("div", { class: "adm-top" }, [
      el("div", { class: "adm-title", text: "선생님 대시보드" }),
      el("div", { class: "adm-actions" }, [
        this.local ? null : el("button", { class: "primary-btn sm", text: "운영", onclick: () => {
          location.hash = "#today"; Teach.start();
        }}),
        el("button", { class: "ghost-btn sm", text: "CSV", onclick: () => this._csv() }),
        el("button", { class: "ghost-btn sm", text: "새로고침", onclick: () =>
          this.local ? (this.data = this._fromDevice(), this.render())
                     : this._load(this.cred || { key: sessionStorage.getItem("ddj_admin_key") || "" }) }),
        this.local ? null : el("button", { class: "ghost-btn sm", text: "잠그기", onclick: () => {
          sessionStorage.removeItem("ddj_admin_key");
          Backend.signOut();               // 선생님 세션도 실제로 끊는다
          this.renderLogin();
        }})
      ].filter(Boolean))
    ]);
  },

  /**
   * 맨 위 숫자 넉 장.
   * 오늘 몇 명이 앉았는지가 제일 먼저다 — 어제까지의 평균보다 그게 급하다.
   */
  _stats(rows) {
    const active = rows.filter(r => r.today.n > 0).length;
    const done = rows.reduce((a, r) => a + r.clear, 0);
    const tot = rows.length ? rows[0].total * rows.length : 0;
    const avgRows = rows.filter(r => r.n);
    const avg = avgRows.length ? Math.round(avgRows.reduce((a, r) => a + r.avg, 0) / avgRows.length) : 0;
    const mins = Math.round(rows.reduce((a, r) => a + r.secs, 0) / 60);
    return el("div", { class: "adm-stats" }, [
      ["오늘 푼 학생", `${active}/${rows.length}`],
      ["클리어 파트", tot ? `${done}/${tot}` : "—"],
      ["평균 점수", avg ? avg + "점" : "—"],
      ["총 학습시간", mins >= 60 ? `${Math.floor(mins / 60)}시간 ${mins % 60}분` : `${mins}분`]
    ].map(([l, v]) => el("div", { class: "adm-stat" }, [
      el("div", { class: "adm-stat-v", text: String(v) }),
      el("div", { class: "adm-stat-l", text: l })
    ])));
  },

  /**
   * 시험 고르기. 대시보드는 한 번에 한 시험만 본다.
   * 학교·범위·시험일이 다른 것을 한 표에 얹으면 평균도 진도도 뜻이 없다.
   */
  _termRow() {
    const list = this.data.terms || [];
    if (list.length < 2) {
      const t = list[0];
      return el("div", { class: "adm-term one", text: t ? `${t.label || t.id}` : "" });
    }
    return el("div", { class: "adm-term" }, [
      el("span", { class: "adm-term-cap", text: "시험" }),
      el("div", { class: "chip-row" }, list.map(t => el("button", {
        class: "pick" + (t.id === this.termId ? " on" : ""),
        text: t.label || t.id,
        onclick: () => this._load(this.cred, t.id)
      })))
    ]);
  },

  _shortSchool(n) {
    return String(n || "").replace(/고등학교$/, "고").replace(/중학교$/, "중").replace(/초등학교$/, "초");
  },

  _tabs() {
    const T = [["student", "학생별"], ["part", "파트별"], ["recent", "최근 기록"]];
    return el("div", { class: "adm-tabs" }, T.map(([k, l]) =>
      el("button", { class: "adm-tab" + (this.tab === k ? " on" : ""), text: l,
                     onclick: () => { this.tab = k; this.render(); } })));
  },

  _controls(classes, noSort, schools) {
    const kids = [
      (schools && schools.length > 2) ? el("div", { class: "chip-row" }, schools.map(c => el("button", {
        class: "pick" + (c === this.school ? " on" : ""), text: this._shortSchool(c),
        onclick: () => { this.school = c; this.filter = "전체"; this.render(); }
      }))) : null,
      classes.length > 2 ? el("div", { class: "chip-row" }, classes.map(c => el("button", {
        class: "pick" + (c === this.filter ? " on" : ""), text: c,
        onclick: () => { this.filter = c; this.render(); }
      }))) : null
    ];
    if (!noSort) kids.push(el("div", { class: "adm-sort" }, [
      el("span", { class: "muted", text: "정렬" }),
      ...[["prog", "진도"], ["last", "최근"], ["avg", "평균"], ["name", "이름"]].map(([k, lb]) =>
        el("button", { class: "adm-sortbtn" + (this.sortKey === k ? " on" : ""), text: lb,
                       onclick: () => { this.sortKey = k; this.render(); } }))
    ]));
    return el("div", { class: "adm-controls" }, kids.filter(Boolean));
  },

  /* ---------- 학생별 ---------- */

  _studentTable(rows) {
    const sorters = {
      prog: (a, b) => b.clear - a.clear || b.avg - a.avg,
      last: (a, b) => b.lastTs - a.lastTs,
      avg:  (a, b) => b.avg - a.avg,
      name: (a, b) => String(a.name).localeCompare(String(b.name), "ko")
    };
    rows = rows.slice().sort(sorters[this.sortKey] || sorters.prog);

    const box = el("div", { class: "adm-list" });
    if (!rows.length) { box.appendChild(el("div", { class: "adm-empty", text: "학생 기록이 없어요." })); return box; }

    rows.forEach(r => {
      const opened = !!this.open[r.sid];
      const fill = el("div", { class: "adm-prog-fill" });
      requestAnimationFrame(() => { fill.style.width = r.pct + "%"; });

      const head = el("button", { class: "adm-card-head", onclick: () => {
        this.open[r.sid] = !this.open[r.sid]; this.render();
      }}, [
        el("div", { class: "adm-card-top" }, [
          el("span", { class: "adm-card-name", text: r.name }),
          (r.school || r.grade)
            ? el("span", { class: "adm-card-cls",
                           text: [this._shortSchool(r.school), r.grade, r.klass].filter(Boolean).join(" ") })
            : (r.klass ? el("span", { class: "adm-card-cls", text: r.klass }) : null),
          r.streak ? el("span", { class: "adm-card-streak", text: `${r.streak}일 연속` }) : null,
          el("span", { class: "adm-card-chev", text: opened ? "▾" : "▸" })
        ].filter(Boolean)),
        el("div", { class: "adm-prog" }, [fill]),
        el("div", { class: "adm-card-meta" }, [
          el("b", { text: `${r.clear}/${r.total} 클리어` }),
          el("span", { text: r.n ? `평균 ${r.avg}점` + (r.firstAvg ? ` · 첫 ${r.firstAvg}점` : "") + ` · ${r.n}판`
                                 : "아직 안 풂" }),
          el("span", { class: r.today.n ? "on" : "", text:
            r.today.n ? `오늘 ${r.today.n}판 · ${r.today.min}분` : `최근 ${this._fmtDate(r.lastTs)}` })
        ])
      ]);

      const card = el("div", { class: "adm-card" + (r.today.n ? " today" : "") }, [head]);
      if (opened) card.appendChild(this._detail(r));
      box.appendChild(card);
    });
    return box;
  },

  /**
   * 학생 하나를 펼친 화면.
   * 학생 첫 화면과 같은 격자를 그린다 — 선생님이 보는 것과 학생이 보는 것이 같아야
   * "동반의어 아직 안 했지?" 같은 말이 바로 나온다.
   */
  _detail(r) {
    const pm = this._partsOf(r.sid);
    const wrap = el("div", { class: "adm-detail" });

    // 운영 쪽 원생 카드로 건너가는 다리. roster 는 adminSnapshot 이 이미 준다.
    const ro = (this.data.roster || []).find(x => x.student_id === r.sid);
    if (ro && ro.id != null && typeof Teach !== "undefined") {
      wrap.appendChild(el("button", { class: "ghost-btn sm adm-member-btn", text: "원생 카드 열기 →",
        onclick: () => { Teach.pendingMember = ro.id; location.hash = "#today"; Teach.start(); } }));
    }

    // 문단별 격자
    const bySc = {};
    this._partList().forEach(p => (bySc[p.scope] || (bySc[p.scope] = { label: p.label, page: p.pageLabel, kinds: [] })).kinds.push(p));
    wrap.appendChild(el("div", { class: "adm-grid" }, Object.keys(bySc).map(sc => {
      const g = bySc[sc];
      return el("div", { class: "adm-grid-row" }, [
        el("div", { class: "adm-grid-name" }, [
          el("b", { text: g.label }),
          g.page ? el("span", { text: g.page }) : null
        ].filter(Boolean)),
        el("div", { class: "adm-grid-cells" }, g.kinds.map(p => {
          const s = pm[p.id];
          const ok = this._isClear(pm, p.id);
          const k = Parts.kind(p.kind);
          // 최고점 아래에 **첫 점수**를 같이 둔다.
          // 재시험 100점만 보이면 처음에 몇 점이었는지가 지워진다.
          const showFirst = s && s.first != null && s.first !== s.best;
          return el("span", {
            class: "adm-cell" + (ok ? " ok" : (s ? " try" : "")),
            title: `${k.label} — ${s ? `첫 ${s.first != null ? s.first : "?"}점 · 최고 ${s.best}점 · ${s.tries}번` : "안 함"}`
          }, [
            el("b", { text: k.label }),
            el("span", { text: s ? `${s.best}점` : "—" }),
            showFirst ? el("span", { class: "adm-cell-first", text: `첫 ${s.first}` }) : null
          ].filter(Boolean));
        }))
      ]);
    })));

    // 단어 기억 상태
    const b = r.box, weak = b[0] + b[1], mid = b[2] + b[3], done = b[4];
    if (r.seen) wrap.appendChild(el("div", { class: "adm-mem" }, [
      el("div", { class: "adm-mem-head" }, [
        el("span", { text: `단어 ${r.seen}개` }),
        el("b", { text: `외움 ${done} · 익히는 중 ${mid} · 약함 ${weak}` })
      ]),
      el("div", { class: "adm-mem-bar" }, [
        el("i", { class: "done", style: `width:${100 * done / r.seen}%` }),
        el("i", { class: "mid",  style: `width:${100 * mid / r.seen}%` }),
        el("i", { class: "weak", style: `width:${100 * weak / r.seen}%` })
      ])
    ]));

    // 자꾸 틀리는 단어
    if ((r.weak || []).length) wrap.appendChild(el("div", { class: "adm-weak" }, [
      el("b", { text: "자꾸 틀리는 단어" }),
      el("div", { class: "adm-weak-list" }, r.weak.map(w =>
        el("span", { class: "adm-weak-item", text: `${w.en} ${w.wrong}회` })))
    ]));

    // 최근 기록
    if (r.rows.length) wrap.appendChild(el("div", { class: "adm-recent" }, [
      el("b", { text: "최근 기록" }),
      ...r.rows.slice(0, 6).map(x => el("div", { class: "adm-recent-row" }, [
        el("span", { class: "adm-recent-name", text: x.kind || x.section || "—" }),
        el("span", { class: "adm-recent-pct " + this._tone(x.pct), text: `${x.pct}점` }),
        el("span", { class: "adm-recent-meta", text:
          `${x.score}/${x.total} · ${this._min(x.duration)} · ${this._fmtDate(x.ts)}` })
      ]))
    ]));

    return wrap;
  },

  /* ---------- 파트별 ---------- */

  /**
   * 클리어율이 낮은 파트가 위로 온다.
   * 다들 막히는 곳이 보이면 그 문단을 수업에서 다시 짚으면 된다.
   */
  _partTable(rows) {
    const list = this._partAgg(rows).sort((a, b) => a.rate - b.rate || b.tried - a.tried);
    const box = el("div", { class: "adm-list" });
    if (!rows.length) { box.appendChild(el("div", { class: "adm-empty", text: "학생 기록이 없어요." })); return box; }

    list.forEach(p => {
      const k = Parts.kind(p.kind);
      const fill = el("div", { class: "adm-prog-fill" });
      requestAnimationFrame(() => { fill.style.width = p.rate + "%"; });
      box.appendChild(el("div", { class: "adm-part" }, [
        el("div", { class: "adm-part-top" }, [
          el("span", { class: "adm-part-name", text: `${p.label} · ${k.label}` }),
          // 아무도 안 푼 파트와 풀었는데 다 떨어진 파트는 다른 문제다. 후자만 빨갛게.
          el("span", { class: "adm-part-cnt " + (p.rate >= 60 ? "good" : (p.tried && !p.clear ? "warn" : "")),
                       text: `${p.clear}/${rows.length}명` })
        ]),
        el("div", { class: "adm-prog" }, [fill]),
        el("div", { class: "adm-part-meta", text:
          `${p.pageLabel ? p.pageLabel + " · " : ""}${p.count}개 · ` +
          (p.tried ? `푼 학생 ${p.tried}명 평균 ${p.avg}점` : "아직 아무도 안 품") })
      ]));
    });
    return box;
  },

  /* ---------- 최근 기록 ---------- */

  _recent(rows) {
    const all = rows.flatMap(r => r.rows.map(x => ({ ...x, name: r.name, klass: r.klass })))
      .sort((a, b) => +new Date(b.ts) - +new Date(a.ts)).slice(0, 60);
    const box = el("div", { class: "adm-list" });
    if (!all.length) { box.appendChild(el("div", { class: "adm-empty", text: "제출 기록이 없어요." })); return box; }
    all.forEach(x => box.appendChild(el("div", { class: "adm-feed" }, [
      el("div", { class: "adm-feed-l" }, [
        el("b", { text: `${x.name}${x.klass ? " · " + x.klass : ""}` }),
        el("span", { text: x.kind || x.section || "—" })
      ]),
      el("div", { class: "adm-feed-r" }, [
        el("b", { class: this._tone(x.pct), text: `${x.pct}점` }),
        el("span", { text: `${this._min(x.duration)} · ${this._fmtDate(x.ts)}` })
      ])
    ])));
    return box;
  },

  /* ---------- 내보내기 ---------- */

  /** 학생별 요약을 CSV로. 시트에 붙여 성적 정리에 쓴다. */
  _csv() {
    const rows = this._agg();
    const head = ["이름", "반", "클리어", "전체파트", "진도%", "응시수", "평균점수", "첫점수평균", "학습분", "연속일", "최근활동"];
    const body = rows.map(r => [
      r.name, r.klass, r.clear, r.total, r.pct, r.n, r.avg, r.firstAvg,
      Math.round(r.secs / 60), r.streak, r.lastTs ? this._fmtDate(r.lastTs) : ""
    ]);
    const csv = "﻿" + [head, ...body]
      .map(line => line.map(v => `"${String(v).replace(/"/g, '""')}"`).join(",")).join("\n");
    const a = el("a", {
      href: URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" })),
      download: `학습현황_${Daily.today()}.csv`
    });
    document.body.appendChild(a); a.click(); a.remove();
  },

  /* ---------- 잔가지 ---------- */

  _tone(pct) { return pct >= Exam.passPct ? "good" : (pct < 60 ? "warn" : ""); },
  _min(sec) { sec = +sec || 0; return sec >= 60 ? `${Math.round(sec / 60)}분` : `${sec}초`; },
  _ymd(v) {
    const d = new Date(v); if (isNaN(d)) return "";
    const p = n => ("0" + n).slice(-2);
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
  },
  _fmtDate(v) {
    if (!v) return "—";
    const d = new Date(v); if (isNaN(d)) return String(v).slice(0, 16).replace("T", " ");
    const p = n => ("0" + n).slice(-2);
    const today = this._ymd(Date.now());
    return (this._ymd(d) === today ? "오늘 " : `${d.getMonth() + 1}/${d.getDate()} `) +
           `${p(d.getHours())}:${p(d.getMinutes())}`;
  }
};
