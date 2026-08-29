/* ===========================================================
 *  teach.js — 선생님 운영 화면 (출결)
 *
 *  `?admin#today` 로 들어온다. 폰 홈화면에 그 주소를 저장하면
 *  아이콘 한 번에 이 화면이 뜬다.
 *
 *  ── 왜 admin.js 에 안 넣었나 ──────────────────────────────
 *  `Admin.start()` 는 `await Data.load()` 로 콘텐츠 팩을 기다리고,
 *  `adminSnapshot()` 한 방으로 학생·진도·시도·단어를 다 받는다.
 *  출석만 찍으러 들어온 선생님이 그걸 기다릴 이유가 없다.
 *  여기는 **명단과 그날 출결 두 번**만 읽는다.
 *
 *  ── 저장 버튼이 없다 ─────────────────────────────────────
 *  누르는 즉시 칠하고 곧바로 올린다. 노션 출석부가 3주 비었던 이유는
 *  표가 없어서가 아니라 입력에 드는 손 때문이었다. 여기서 탭 두 번을
 *  넘어가면 같은 일이 되풀이된다.
 *
 *      10명 중 9명이 출석이면 → [나머지 전원 출석] 한 번 + 예외 한 명
 *
 *  실패하면 그 줄만 빨갛게 두고 기기에 담아 둔다(`rw_teach_queue`).
 *  학습앱 큐(`Store.state.queue`)와는 절대 섞지 않는다 — 성격이 다른 기록이다.
 * =========================================================== */

const Teach = {
  STATUS: [
    { id: "출석", short: "출", cls: "ok" },
    { id: "지각", short: "지", cls: "late" },
    { id: "결석", short: "결", cls: "bad" },
    { id: "보강", short: "보", cls: "make" },
    { id: "휴강", short: "휴", cls: "off" }
  ],
  QUEUE_KEY: "rw_teach_queue",

  tab: "roll",       // roll | links
  links: {},         // member_id → 학부모 링크 한 줄
  date: null,        // 보고 있는 날짜 YYYY-MM-DD
  members: [],       // roster
  schools: {},       // id → 이름
  marks: {},         // member_id → {status, source}
  saveT: null,
  pending: {},       // member_id → 아직 안 올라간 것
  failed: {},        // member_id → 올리다 실패한 것

  /* ---------- 진입 ---------- */

  async start() {
    document.documentElement.classList.remove("dark");
    if (typeof SupabaseBackend !== "undefined") SupabaseBackend.scope = "teacher";
    this.date = this.date || Daily.today();

    const app = $("#app"); app.innerHTML = "";
    app.appendChild(el("div", { class: "boot", text: "불러오는 중…" }));

    if (!API.enabled) return this._noBackend();

    const auth = await Backend.teacherSignIn({});
    if (!auth.ok) return this._login();
    return this._load();
  },

  _noBackend() {
    const app = $("#app"); app.innerHTML = "";
    app.appendChild(el("div", { class: "tc-wrap" }, [
      el("div", { class: "daily-note" }, [
        el("h3", { text: "저장소가 연결돼 있지 않습니다" }),
        el("p", { text: "출결은 기기에 담아 둘 수 없습니다. 여러 선생님이 같은 명단을 봐야 하고, " +
                        "학부모 화면도 같은 기록을 읽기 때문입니다." }),
        el("p", { class: "muted", text: "js/config.js 의 SUPABASE_URL·SUPABASE_ANON_KEY 를 채우세요." })
      ])
    ]));
  },

  /** 로그인은 대시보드 화면을 그대로 쓴다. 두 벌을 만들 이유가 없다. */
  _login(msg) {
    Admin.renderLogin(msg, async cred => {
      const r = await Backend.teacherSignIn(cred);
      if (!r.ok) {
        return this._login(r.reason === "network"
          ? "연결에 실패했어요. 다시 시도하세요."
          : "선생님 계정이 아니거나 비밀번호가 달라요.");
      }
      this._load();
    });
  },

  async _load() {
    const app = $("#app"); app.innerHTML = "";
    app.appendChild(el("div", { class: "boot", text: "불러오는 중…" }));

    const [members, marks, schools, links] = await Promise.all([
      Backend.members(),
      Backend.attendanceOn(this.date),
      Backend.schools(),
      Backend.parentLinks()
    ]);

    if (!members) return this._login("명단을 읽지 못했어요. 다시 들어와 주세요.");

    this.links = {};
    (links || []).forEach(l => { this.links[l.member_id] = l; });

    this.members = members;
    this.schools = {};
    (schools || []).forEach(s => { this.schools[s.id] = s.name; });

    this.marks = {};
    (marks || []).forEach(r => { this.marks[r.member_id] = { status: r.status, source: r.source }; });
    // 기기에 남아 있던 실패분을 먼저 올린다. 화면을 그리기 전에 해야
    // 방금 찍은 것이 사라진 것처럼 보이지 않는다.
    await this._drainQueue();

    this.render();
  },

  /* ---------- 화면 ---------- */

  render() {
    const app = $("#app"); app.innerHTML = "";
    const roll = this.tab === "roll";
    app.appendChild(el("div", { class: "tc-wrap" }, [
      this._bar(),
      this._tabs(),
      ...(roll ? [this._summary(), this._bulk(), this._groups()] : [this._links()])
    ]));
  },

  _tabs() {
    const t = (id, label) => el("button", {
      class: "tc-tab" + (this.tab === id ? " on" : ""),
      text: label, onclick: () => { this.tab = id; this.render(); }
    });
    return el("div", { class: "tc-tabs" }, [
      t("roll", "출결"),
      t("links", "학부모 링크")
    ]);
  },

  _bar() {
    const shift = n => {
      const d = new Date(this.date + "T00:00:00");
      d.setDate(d.getDate() + n);
      this.date = Daily._ymd(d);
      this._load();
    };
    const isToday = this.date === Daily.today();
    return el("div", { class: "tc-bar" }, [
      el("button", { class: "tc-back", text: "‹ 대시보드", onclick: () => {
        location.hash = "";
        Admin.start();
      }}),
      el("div", { class: "tc-date" }, [
        el("button", { class: "tc-nav", text: "‹", onclick: () => shift(-1) }),
        el("b", { text: this._dateLabel() }),
        el("button", { class: "tc-nav", text: "›", onclick: () => shift(1) })
      ]),
      isToday ? null
        : el("button", { class: "tc-today", text: "오늘로", onclick: () => {
            this.date = Daily.today(); this._load();
          }})
    ].filter(Boolean));
  },

  _dateLabel() {
    const d = new Date(this.date + "T00:00:00");
    const w = "일월화수목금토"[d.getDay()];
    return `${d.getMonth() + 1}월 ${d.getDate()}일 (${w})`;
  },

  /** 숫자 요약. **미확인이 몇 명인가**가 이 화면에서 가장 중요한 값이다. */
  _summary() {
    const n = { 출석: 0, 지각: 0, 결석: 0, 보강: 0, 휴강: 0 };
    let qr = 0;
    this.members.forEach(m => {
      const s = this.marks[m.id];
      if (!s) return;
      n[s.status] = (n[s.status] || 0) + 1;
      if (s.source === "qr") qr++;
    });
    const done = Object.values(n).reduce((a, b) => a + b, 0);
    const left = this.members.length - done;

    return el("div", { class: "tc-sum" }, [
      el("div", { class: "tc-sum-main" + (left ? "" : " done") }, [
        el("b", { text: left ? `미확인 ${left}명` : "전원 확인 끝" }),
        el("span", { text: `${this.members.length}명 중 ${done}명 찍음` +
                           (qr ? ` · QR ${qr}명` : "") })
      ]),
      el("div", { class: "tc-sum-chips" }, this.STATUS
        .filter(s => n[s.id])
        .map(s => el("span", { class: "tc-chip " + s.cls, text: `${s.id} ${n[s.id]}` })))
    ]);
  },

  /** 안 찍힌 사람만 한 번에 출석 처리. 이미 찍힌 판단은 건드리지 않는다. */
  _bulk() {
    const left = this.members.filter(m => !this.marks[m.id]);
    if (!left.length) return el("div", { class: "hidden" });
    return el("button", { class: "tc-bulk", onclick: () => {
      left.forEach(m => this._set(m.id, "출석", true));
      this.render();
      this._schedule();
    }}, [
      el("b", { text: `나머지 ${left.length}명 전원 출석` }),
      el("span", { text: "이미 찍은 사람은 그대로 둡니다" })
    ]);
  },

  _groups() {
    const groups = [];
    this.members.forEach(m => {
      // 반이 비어 있는 원생이 있다(노션 명단에 반이 안 적힌 셋). 빈 칸을 그대로
      // 이으면 `남대전고등학교 · 고3 · ` 처럼 구분자가 남는다.
      const key = [this.schools[m.school_id] || "학교 미지정", m.grade, m.class]
        .filter(x => x && String(x).trim()).join(" · ");
      let g = groups.find(x => x.key === key);
      if (!g) groups.push(g = { key, rows: [] });
      g.rows.push(m);
    });

    return el("div", { class: "tc-groups" }, groups.map(g =>
      el("section", { class: "tc-group" }, [
        el("div", { class: "tc-group-head" }, [
          el("span", { text: g.key }),
          el("span", { class: "tc-group-cnt", text: `${g.rows.length}명` })
        ]),
        el("div", { class: "tc-rows" }, g.rows.map(m => this._row(m)))
      ])));
  },

  _row(m) {
    const cur = this.marks[m.id];
    const row = el("div", {
      class: "tc-row" + (cur ? " marked" : "") + (this.failed[m.id] ? " failed" : "")
    });

    const name = el("div", { class: "tc-name" }, [
      el("b", { text: m.name }),
      cur && cur.source === "qr" ? el("span", { class: "tc-qr", text: "QR" }) : null,
      !m.student_id ? el("span", { class: "tc-nolink", text: "앱 미연결" }) : null
    ].filter(Boolean));

    const btns = el("div", { class: "tc-btns" }, this.STATUS.map(s =>
      el("button", {
        class: "tc-btn " + s.cls + (cur && cur.status === s.id ? " on" : ""),
        text: s.short,
        title: s.id,
        onclick: () => {
          // 같은 것을 다시 누르면 지운다 — 잘못 누른 것을 되돌릴 길이 있어야 한다.
          this._set(m.id, cur && cur.status === s.id ? null : s.id);
          this.render();
          this._schedule();
        }
      })));

    row.appendChild(name);
    row.appendChild(btns);
    return row;
  },

  /* ---------- 학부모 링크 ---------- */

  /**
   * 링크 주소는 **지금 열려 있는 주소**에서 만든다.
   * 배포 주소를 코드에 적어 두면 저장소를 옮기거나 도메인을 붙였을 때
   * 선생님이 죽은 링크를 학부모에게 보내게 된다.
   */
  _linkUrl(token) {
    return location.origin + location.pathname + "#/p/" + token;
  },

  _links() {
    return el("div", { class: "tc-links" }, [
      el("p", { class: "tc-links-note", text:
        "링크를 만들 때 학부모 전화번호 뒷 4자리를 함께 넣습니다. 학부모는 처음 열 때 그 넷을 " +
        "확인하고, 그 뒤로는 바로 열립니다. 전화번호 전체는 저장하지 않습니다." }),
      ...this.members.map(m => this._linkRow(m))
    ]);
  },

  _linkRow(m) {
    const l = this.links[m.id];
    const who = [this.schools[m.school_id], m.grade, m.class]
      .filter(x => x && String(x).trim()).join(" · ");

    const body = el("div", { class: "tc-link-body" }, [
      el("b", { text: m.name }),
      el("span", { text: who })
    ]);

    const right = el("div", { class: "tc-link-right" });
    const row = el("div", { class: "tc-link" }, [body, right]);

    if (!l) {
      right.appendChild(el("button", {
        class: "tc-link-btn", text: "링크 만들기",
        onclick: () => this._issue(m, row)
      }));
      return row;
    }

    // 조회수와 마지막 열람을 같이 보여 준다. **하루에 수십 번 열렸으면 샌 것이다.**
    body.appendChild(el("span", { class: "tc-link-stat", text:
      `뒷자리 ${l.phone_last4} · ${l.view_count || 0}번 열림` +
      (l.last_seen_at ? ` · 마지막 ${this._when(l.last_seen_at)}` : " · 아직 안 열림") }));

    right.appendChild(el("button", {
      class: "tc-link-btn", text: "복사",
      onclick: e => this._copy(this._linkUrl(l.token), e.target)
    }));
    right.appendChild(el("button", {
      class: "tc-link-btn ghost", text: "재발급",
      onclick: () => {
        if (!confirm(`${m.name} 학부모 링크를 새로 만들까요?\n지금 보낸 링크는 그 자리에서 안 열리게 됩니다.`)) return;
        this._issue(m, row);
      }
    }));
    return row;
  },

  async _issue(m, row) {
    const last4 = (prompt(`${m.name} 학부모 전화번호 뒷 4자리`, "") || "").replace(/\D/g, "");
    if (!last4) return;
    if (last4.length !== 4) return toast("네 자리를 넣어주세요.");

    row.classList.add("busy");
    const r = await Backend.parentLinkIssue(m.id, last4);
    row.classList.remove("busy");

    if (!r.ok) {
      if (r.status === 401 || r.status === 403) return this._login("세션이 끊겼어요. 다시 들어와 주세요.");
      return toast("링크를 만들지 못했어요.");
    }
    this.links[m.id] = { token: r.token, member_id: m.id, phone_last4: last4,
                         view_count: 0, last_seen_at: null };
    this.render();
    // 만들자마자 복사해 준다. 만들고 나서 복사를 또 찾게 하지 않는다.
    this._copy(this._linkUrl(r.token));
  },

  _copy(url, btn) {
    const done = () => {
      toast("링크를 복사했습니다. 학부모께 보내세요.");
      if (btn) { const t = btn.textContent; btn.textContent = "복사됨"; setTimeout(() => (btn.textContent = t), 1200); }
    };
    if (navigator.clipboard && navigator.clipboard.writeText) {
      return navigator.clipboard.writeText(url).then(done, () => this._copyFallback(url));
    }
    this._copyFallback(url);
  },

  /** 클립보드가 막힌 브라우저에서는 주소를 그대로 띄워 준다. 아무 말 없이 실패하지 않게. */
  _copyFallback(url) {
    const box = el("input", { class: "tc-copy-box", value: url, readonly: "readonly" });
    const close = showSheet(el("div", { class: "tc-copy" }, [
      el("h3", { text: "링크를 길게 눌러 복사하세요" }), box
    ]));
    setTimeout(() => { box.focus(); box.select(); }, 50);
    return close;
  },

  _when(iso) {
    const d = new Date(iso);
    if (isNaN(d)) return "";
    const ymd = Daily._ymd(d);
    const hm = new Intl.DateTimeFormat("ko-KR", { hour: "2-digit", minute: "2-digit", hour12: false })
      .format(d).replace(/\s/g, "");
    return ymd === Daily.today() ? `오늘 ${hm}` : this._md(ymd);
  },

  _md(ymd) {
    const p = String(ymd).split("-");
    return p.length === 3 ? `${+p[1]}/${+p[2]}` : ymd;
  },

  /* ---------- 저장 ---------- */

  _set(memberId, status, keepIfMarked) {
    if (keepIfMarked && this.marks[memberId]) return;
    if (status === null) {
      // 지우기는 서버에서도 지워야 하는데 지금은 upsert 만 있다.
      // '휴강'과 뜻이 다르므로 화면에서만 비우고 서버 값은 그대로 둔다 —
      // 잘못 지운 것이 기록을 지우는 사고로 이어지지 않게.
      delete this.marks[memberId];
      delete this.pending[memberId];
      return;
    }
    this.marks[memberId] = { status, source: "teacher" };
    this.pending[memberId] = { member_id: memberId, on_date: this.date, status };
    delete this.failed[memberId];
  },

  /** 연달아 누르는 것을 한 번으로 묶는다. */
  _schedule() {
    clearTimeout(this.saveT);
    this.saveT = setTimeout(() => this._flush(), 700);
  },

  async _flush() {
    const rows = Object.values(this.pending);
    if (!rows.length) return;
    this.pending = {};

    const r = await Backend.markAttendance(rows);
    if (r && r.ok) return;

    // 실패한 것은 기기에 담고 화면에 표시한다. 조용히 사라지면
    // 선생님은 찍은 줄 알고 화면을 닫는다.
    rows.forEach(x => { this.failed[x.member_id] = true; });
    this._enqueue(rows);
    if (r && (r.status === 401 || r.status === 403)) {
      return this._login("세션이 끊겼어요. 다시 들어와 주세요.");
    }
    this.render();
    toast("저장에 실패했어요. 잠시 뒤 다시 올립니다.");
  },

  _enqueue(rows) {
    let q = [];
    try { q = JSON.parse(localStorage.getItem(this.QUEUE_KEY)) || []; } catch (e) {}
    rows.forEach(r => {
      const i = q.findIndex(x => x.member_id === r.member_id && x.on_date === r.on_date);
      if (i >= 0) q.splice(i, 1);
      q.push(r);
    });
    try { localStorage.setItem(this.QUEUE_KEY, JSON.stringify(q.slice(-200))); } catch (e) {}
  },

  async _drainQueue() {
    let q = [];
    try { q = JSON.parse(localStorage.getItem(this.QUEUE_KEY)) || []; } catch (e) {}
    if (!q.length) return;
    const r = await Backend.markAttendance(q);
    if (!r || !r.ok) return;                       // 다음 기회에 다시
    try { localStorage.removeItem(this.QUEUE_KEY); } catch (e) {}
    // 방금 올린 것을 화면 상태에도 반영한다(오늘 것만).
    q.filter(x => x.on_date === this.date)
     .forEach(x => { this.marks[x.member_id] = { status: x.status, source: "teacher" }; });
  }
};
