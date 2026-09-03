/* ===========================================================
 *  teach.js — 선생님 운영 화면 (출결 · 성적 · 수강료 · 학부모 링크)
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

  tab: "roll",       // roll | member | counsel | exam | hw | fee
  links: {},         // member_id → 학부모 링크 한 줄
  date: null,        // 보고 있는 날짜 YYYY-MM-DD
  members: [],       // roster
  schools: {},       // id → 이름
  marks: {},         // member_id → {status, source}
  saveT: null,
  pending: {},       // member_id → 아직 안 올라간 것
  failed: {},        // member_id → 올리다 실패한 것

  exams: null,       // 최근 입력한 성적 (성적 탭에 들어갈 때 받는다)
  examForm: null,    // {date, category, title, total}
  examScores: {},    // member_id → 입력 중인 점수
  examBands: {},     // member_id → 모의고사 등급
  examSub: {},       // member_id → {듣기:n, 독해:n, …} 영역별 (PC 에서만 연다)
  examSubOn: false,  // 영역별 칸을 펼쳤나
  tuition: null,     // 수강료 전체 회차 (수강료 탭에 들어갈 때 받는다)
  feeMonth: null,    // 보고 있는 달 YYYY-MM

  hw: null,          // 과제 최근 배정분 (과제 탭에 들어갈 때 받는다)
  hwForm: null,      // {date, title, due, body}
  hwPick: null,      // 배정 대상 member_id Set
  hwOpen: null,      // 검사 모드로 펼친 배정 key
  member: null,      // 원생 상세로 열어 둔 member_id (Member 가 그린다)
  pendingMember: null, // ?admin 쪽에서 "원생 카드 열기"로 넘어올 때
  signals: null,     // 신호(연속결석·미납·링크과다·출석률) — 렌더 뒤 비동기로 채운다

  lessons: null,     // 최근 수업일지 (렌더 뒤 비동기로 채운다)
  lessonForm: null,  // {title, cls, tags[], body, picks[]} — 보고 있는 날짜의 것
  counsel: null,     // 상담 목록 (상담 탭에 들어갈 때 받는다)
  counselForm: null, // 쓰는 중인 상담 한 줄

  /* ---------- 진입 ---------- */

  async start() {
    document.documentElement.classList.remove("dark");
    if (typeof SupabaseBackend !== "undefined") SupabaseBackend.scope = "teacher";
    this.date = this.date || Daily.today();

    // 폰 뒤로가기가 원생 상세 → 목록 복귀가 되도록 해시를 듣는다. 한 번만 건다.
    if (!this._hashed) {
      this._hashed = true;
      window.addEventListener("hashchange", () => {
        const mm = /^#today\/m\/(\d+)$/.exec(location.hash);
        if (mm) {
          if (this.member !== +mm[1]) Member.open(+mm[1], true);
        } else if (/^#today/.test(location.hash) && this.member) {
          this.member = null; Member.data = null;
          this.tab = "member";
          this.render();
        }
      });
    }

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

    // 날짜가 바뀌면 그 날의 수업일지도 다른 것이다. 폼째 비운다.
    this.lessons = null; this.lessonForm = null;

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

    // 원생 상세로 직진하는 두 길 — 해시(#today/m/N)와 대시보드의 "원생 카드 열기".
    const mm = /^#today\/m\/(\d+)$/.exec(location.hash);
    if (mm) Member.open(+mm[1], true);
    else if (this.pendingMember) { const id = this.pendingMember; this.pendingMember = null; Member.open(id); }

    this._loadSignals();      // 신호는 화면 뒤에서 채운다 — 출결 진입을 무겁게 하지 않는다
    this._loadLessons();      // 수업일지도 같은 이유로 뒤에서
  },

  /* ---------- 화면 ---------- */

  render() {
    // 폭이 넓으면 배치가 달라진다. 자료·저장은 같고 껍데기만 바뀐다(desk.js).
    if (typeof Desk !== "undefined" && Desk.on()) return Desk.render(this._deskBody());

    document.documentElement.classList.remove("desk");
    const app = $("#app"); app.innerHTML = "";
    const body = this.tab === "roll"   ? [this._summary(), this._signals(), this._bulk(), this._groups(), this._lesson()]
               : this.tab === "member" ? [Member.section()]
               : this.tab === "counsel" ? [this._counsel()]
               : this.tab === "exam"   ? [this._exam()]
               : this.tab === "hw"     ? [this._hwTab()]
               : [this._fee()];
    app.appendChild(el("div", { class: "tc-wrap" }, [
      this._bar(),
      this._tabs(),
      ...body
    ]));
  },

  /** 데스크톱 본문 — 오늘·원생은 표와 상세를 나란히, 나머지는 넓은 칸에 그대로. */
  _deskBody() {
    if (this.tab === "roll")   return [Desk.alerts(), Desk.roll(), Desk.wrap([this._lesson()])];
    if (this.tab === "member") return [Desk.roster()];
    if (this.tab === "counsel") return [Desk.wrap([this._counsel()])];
    if (this.tab === "exam")   return [Desk.exam()];
    if (this.tab === "hw")     return [Desk.hw()];
    return [Desk.wrap([this._fee()])];
  },

  _tabs() {
    const t = (id, label) => el("button", {
      class: "tc-tab" + (this.tab === id ? " on" : ""),
      text: label, onclick: () => this._openTab(id)
    });
    return el("div", { class: "tc-tabs" }, [
      t("roll", "출결"),
      t("member", "원생"),
      t("counsel", "상담"),
      t("exam", "성적"),
      t("hw", "과제"),
      t("fee", "수강료")
    ]);
  },

  /** 성적·과제·수강료 자료는 그 탭에 들어갈 때 받는다 — 출결만 찍으러 온 진입을 무겁게 하지 않게. */
  async _openTab(id) {
    if (id !== "member" && this.member) {
      // 상세를 벗어난다 — 해시도 목록 자리로 되돌려 뒤로가기 이력이 안 꼬이게.
      this.member = null; Member.data = null;
      if (/^#today\//.test(location.hash)) location.hash = "#today";
    }
    this.tab = id;
    if (id === "exam" && this.exams === null) {
      this.render();
      this.exams = (await Backend.examRecent()) || [];
    }
    if (id === "hw" && this.hw === null) {
      this.render();
      this.hw = (await Backend.homeworkRecent()) || [];
    }
    if (id === "fee" && this.tuition === null) {
      this.render();
      this.tuition = (await Backend.tuitionAll()) || [];
    }
    if (id === "counsel" && this.counsel === null) {
      this.render();
      this.counsel = (await Backend.counselRecent(60)) || [];
    }
    this.render();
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
  /**
   * 출결 한 번 찍기. 같은 것을 다시 누르면 지운다 —
   * 잘못 누른 것을 되돌릴 길이 있어야 한다.
   *
   * 모바일 줄과 데스크톱 표가 **이 함수 하나**를 쓴다. 두 화면이 각자
   * 저장 규칙을 갖는 순간 "폰에서는 되는데 PC 에서는 안 된다" 가 시작된다.
   */
  _mark(m, status) {
    const cur = this.marks[m.id];
    this._set(m.id, cur && cur.status === status ? null : status);
    this.render();
    this._schedule();
  },

  /** 아직 안 찍은 사람만 전원 출석. 이미 찍은 사람은 그대로 둔다. */
  _bulkMark() {
    const left = this.members.filter(m => !this.marks[m.id]);
    if (!left.length) return;
    left.forEach(m => this._set(m.id, "출석", true));
    this.render();
    this._schedule();
  },

  _bulk() {
    const left = this.members.filter(m => !this.marks[m.id]);
    if (!left.length) return el("div", { class: "hidden" });
    return el("button", { class: "tc-bulk", onclick: () => this._bulkMark() }, [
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
        onclick: () => this._mark(m, s.id)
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

  /* 링크 탭은 원생 상세(⑥ 학부모)로 들어갔다 — 발급 아래 함수들은 Member 가 그대로 쓴다. */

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
    // 보냈다고 남기는 한 줄. 진단서가 4대 원인으로 꼽은 "발송 이력 0건"이 여기서 끊긴다.
    // 복사에 자동으로 붙이지 않는 이유 — 복사는 보낸 것이 아니다. 주소만 본 적도 있다.
    right.appendChild(el("button", {
      class: "tc-link-btn ghost", text: "보냄 기록",
      onclick: e => this._logSent(m, e.target)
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

  /**
   * 학부모에게 보냈다고 남긴다. 누가 보냈는지는 서버가 세션에서 읽는다(message_log).
   *
   * 왜 손으로 누르게 하나 — 카톡·문자는 이 앱 밖에서 일어난다. 앱이 아는 것은
   * "선생님이 보냈다고 했다"까지다. 그걸 자동으로 지어내면 발송 이력이
   * 다시 못 믿을 표가 된다(노션 발송 이력이 0건인 채로 남은 것과 같은 이유다).
   */
  async _logSent(m, btn) {
    const before = btn.textContent;
    btn.textContent = "기록 중…"; btn.disabled = true;
    const r = await Backend.messageLog(m.id, "학부모링크", "수동",
                                       `${m.name} 학부모 리포트 링크`, null);
    btn.disabled = false;
    if (!r || !r.ok) {
      btn.textContent = before;
      if (r && (r.status === 401 || r.status === 403)) return this._login("세션이 끊겼어요. 다시 들어와 주세요.");
      return toast("기록하지 못했어요.");
    }
    btn.textContent = "기록됨";
    toast(`${m.name} 학부모에게 보냄 — 기록했습니다.`);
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

  /* ---------- 성적 ----------
   *
   * 시험 정보를 위에 한 번 적고, 아래에서 점수만 죽 넣는다. 빈 칸은 건너뛴다.
   * `(원생, 날짜, 이름)` 이 유일이라 같은 시험을 다시 저장하면 그 줄이 고쳐진다 —
   * 오타 수정이 재저장 한 번이고, 최근 입력 줄을 누르면 그 시험이 그대로 올라온다.
   */

  EXAM_CATS: ["단어", "내신", "모의고사", "문법", "듣기", "기타"],
  // 영역 이름은 노션 시험 DB(듣기점수·독해점수·어휘점수·어법점수)와 같아야 한다.
  // 다르면 아카이빙이 그 칸을 못 찾아 조용히 안 밀린다.
  SUB_KEYS: ["듣기", "독해", "어휘", "어법"],
  BANDS: ["1등급", "2등급", "3등급", "4등급", "5등급", "6등급", "7등급", "8등급", "9등급", "등급외"],

  _exam() {
    if (this.exams === null) return el("div", { class: "boot", text: "불러오는 중…" });
    const f = this.examForm || (this.examForm = { date: this.date, category: "단어", title: "", total: "" });
    const mock = f.category === "모의고사";

    const inDate = el("input", { class: "tc-input", type: "date", value: f.date });
    inDate.addEventListener("change", () => { f.date = inDate.value || this.date; });
    const inCat = el("select", { class: "tc-input" }, this.EXAM_CATS.map(c =>
      el("option", { value: c, text: c, ...(f.category === c ? { selected: "selected" } : {}) })));
    inCat.addEventListener("change", () => { f.category = inCat.value; this.render(); });
    const inTitle = el("input", { class: "tc-input", placeholder: "시험 이름 (예: 단어 8회)", value: f.title });
    inTitle.addEventListener("input", () => { f.title = inTitle.value; });
    const inTotal = el("input", { class: "tc-input", type: "number", inputmode: "numeric",
                                  placeholder: mock ? "총점 (모의고사 100)" : "총점", value: f.total });
    inTotal.addEventListener("input", () => { f.total = inTotal.value; });

    const rows = this.members.map(m => {
      const inp = el("input", { class: "tc-score", type: "number", inputmode: "decimal",
                                placeholder: "-", value: this.examScores[m.id] ?? "" });
      inp.addEventListener("input", () => { this.examScores[m.id] = inp.value; });
      const right = el("div", { class: "tc-link-right" }, [inp]);
      if (mock) {
        const band = el("select", { class: "tc-input tc-band" }, [
          el("option", { value: "", text: "등급" }),
          ...this.BANDS.map(b => el("option", { value: b, text: b,
            ...(this.examBands[m.id] === b ? { selected: "selected" } : {}) }))
        ]);
        band.addEventListener("change", () => { this.examBands[m.id] = band.value; });
        right.appendChild(band);
      }
      return el("div", { class: "tc-link" }, [
        el("div", { class: "tc-link-body" }, [el("b", { text: m.name })]), right
      ]);
    });

    return el("div", { class: "tc-links" }, [
      el("div", { class: "tc-form" }, [inDate, inCat, inTitle, inTotal]),
      ...rows,
      el("button", { class: "tc-bulk", onclick: () => this._examSave() }, [
        el("b", { text: "저장" }),
        el("span", { text: "점수를 넣은 학생만 저장합니다" })
      ]),
      this._examRecent()
    ]);
  },

  /** 최근 입력분 — 시험 단위로 묶어 보여 주고, 누르면 그 시험을 다시 불러 고칠 수 있다. */
  _examRecent() {
    if (!this.exams || !this.exams.length) return el("div", { class: "hidden" });
    const groups = [];
    this.exams.forEach(e => {
      const key = e.taken_on + "\u0001" + e.title;
      let g = groups.find(x => x.key === key);
      if (!g) groups.push(g = { key, taken_on: e.taken_on, title: e.title, category: e.category,
                                total: e.total, rows: [] });
      g.rows.push(e);
    });

    return el("div", { class: "tc-recent" }, [
      el("div", { class: "tc-group-head" }, [el("span", { text: "최근 입력" })]),
      ...groups.slice(0, 8).map(g => el("button", { class: "tc-recent-row", onclick: () => {
        this.examForm = { date: g.taken_on, category: g.category, title: g.title, total: g.total ?? "" };
        this.examScores = {}; this.examBands = {};
        g.rows.forEach(e => {
          if (e.score != null) this.examScores[e.member_id] = String(e.score);
          if (e.grade_band) this.examBands[e.member_id] = e.grade_band;
        });
        this.render();
        window.scrollTo(0, 0);
        toast("불러왔습니다. 고쳐서 다시 저장하면 그 줄이 바뀝니다.");
      }}, [
        el("b", { text: `${this._md(g.taken_on)} ${g.title}` }),
        el("span", { text: `${g.category} · ${g.rows.length}명` })
      ]))
    ]);
  },

  async _examSave() {
    const f = this.examForm || {};
    const title = (f.title || "").trim();
    if (!title) return toast("시험 이름을 넣어주세요.");
    const total = Number(f.total);
    if (!(total > 0)) return toast("총점을 넣어주세요.");

    const rows = [];
    this.members.forEach(m => {
      const v = String(this.examScores[m.id] ?? "").trim();
      if (v === "") return;
      const s = Number(v);
      if (!isFinite(s)) return;
      // 영역별은 넣은 칸만 담는다. 빈 칸을 0 으로 넣으면 "0점 맞았다"가 된다.
      const sub = {};
      for (const k of this.SUB_KEYS) {
        const sv = String(((this.examSub[m.id] || {})[k]) ?? "").trim();
        if (sv !== "" && isFinite(Number(sv))) sub[k] = Number(sv);
      }
      rows.push({
        member_id: m.id, taken_on: f.date, category: f.category, title,
        score: s, total,
        grade_band: f.category === "모의고사" ? (this.examBands[m.id] || null) : null,
        sub
      });
    });
    if (!rows.length) return toast("점수를 넣은 학생이 없습니다.");

    const r = await Backend.examSave(rows);
    if (!r || !r.ok) {
      if (r && (r.status === 401 || r.status === 403)) return this._login("세션이 끊겼어요. 다시 들어와 주세요.");
      return toast("저장에 실패했어요. 다시 시도하세요.");
    }
    toast(`${rows.length}명 저장했습니다. 학부모 화면에 바로 반영됩니다.`);
    this.examScores = {}; this.examBands = {}; this.examSub = {};
    this.exams = (await Backend.examRecent()) || [];
    this.render();
  },

  /* ---------- 수강료 ----------
   *
   * 달 단위 한 화면. `(원생, 회차)` 가 유일이라 청구·수납·취소 전부
   * 같은 upsert 한 길이다. '미납' 은 저장하지 않고 그때그때 센다 —
   * due_on 사흘까지는 '확인 중'(입금 확인이 늦었다고 미납이 뜨면 신뢰가 깨진다).
   */

  FEE_METHODS: ["현금", "카드", "계좌이체", "기타"],

  _fee() {
    if (this.tuition === null) return el("div", { class: "boot", text: "불러오는 중…" });
    const month = this.feeMonth || (this.feeMonth = this.date.slice(0, 7));

    const shift = n => {
      const d = new Date(month + "-15T00:00:00");
      d.setMonth(d.getMonth() + n);
      this.feeMonth = Daily._ymd(d).slice(0, 7);
      this.render();
    };
    const head = el("div", { class: "tc-fee-head" }, [
      el("button", { class: "tc-nav", text: "‹", onclick: () => shift(-1) }),
      el("b", { text: `${+month.slice(0, 4)}년 ${+month.slice(5)}월` }),
      el("button", { class: "tc-nav", text: "›", onclick: () => shift(1) })
    ]);

    const billOf = m => this.tuition.find(t => t.member_id === m.id && t.period_label === month);
    const unbilled = this.members.filter(m => !billOf(m) && this._feePrev(m.id));

    const bulk = unbilled.length
      ? el("button", { class: "tc-bulk", onclick: () => this._feeBillAll(month, unbilled) }, [
          el("b", { text: `${unbilled.length}명 이번 달 청구 만들기` }),
          el("span", { text: "지난 회차와 같은 금액으로 만듭니다. 처음인 학생은 줄에서 [청구]로." })
        ])
      : el("div", { class: "hidden" });

    const past = this.tuition.filter(t => !t.paid_on && t.period_label < month);

    return el("div", { class: "tc-links" }, [
      head, bulk,
      ...this.members.map(m => this._feeRow(m, billOf(m), month)),
      past.length ? el("div", { class: "tc-recent" }, [
        el("div", { class: "tc-group-head" }, [el("span", { text: "지난 달 미납" })]),
        ...past.map(t => {
          const m = this.members.find(x => x.id === t.member_id);
          return this._feeRow(m || { id: t.member_id, name: "(퇴원)" }, t, t.period_label, true);
        })
      ]) : null
    ].filter(Boolean));
  },

  /** 그 원생의 가장 최근 회차 — 금액·납부일 규칙을 지난 회차에서 이어받는다. */
  _feePrev(memberId) {
    return this.tuition.find(t => t.member_id === memberId && t.amount != null) || null;
  },

  _feeState(t) {
    if (t.paid_on) return { cls: "ok", label: "완납" };
    const grace = new Date(Daily.today() + "T00:00:00");
    grace.setDate(grace.getDate() - 3);
    return t.due_on >= Daily._ymd(grace)
      ? { cls: "late", label: "확인 중" }
      : { cls: "bad", label: "미납" };
  },

  _feeDue(m, month) {
    const prev = this._feePrev(m.id);
    const day = prev ? +String(prev.due_on).slice(8, 10)
              : m.enrolled_on ? +String(m.enrolled_on).slice(8, 10) : 1;
    const last = new Date(+month.slice(0, 4), +month.slice(5), 0).getDate();
    return `${month}-${String(Math.min(day, last)).padStart(2, "0")}`;
  },

  _feeRow(m, t, month, compact) {
    const won = n => (n == null ? "" : Number(n).toLocaleString("ko-KR") + "원");
    const body = el("div", { class: "tc-link-body" }, [
      el("b", { text: m.name + (compact ? ` · ${month}` : "") })
    ]);
    const right = el("div", { class: "tc-link-right" });
    const row = el("div", { class: "tc-link" }, [body, right]);

    if (!t) {
      body.appendChild(el("span", { text: "이 달 청구 없음" }));
      right.appendChild(el("button", { class: "tc-link-btn", text: "청구", onclick: () => {
        const prev = this._feePrev(m.id);
        const v = prompt(`${m.name} ${month} 수강료 금액(원)`, prev ? String(prev.amount) : "");
        if (v == null) return;
        const amount = Number(String(v).replace(/[^\d]/g, ""));
        if (!(amount > 0)) return toast("금액을 숫자로 넣어주세요.");
        this._feeSave(row, { member_id: m.id, period_label: month, amount, due_on: this._feeDue(m, month) });
      }}));
      return row;
    }

    const st = this._feeState(t);
    body.appendChild(el("span", { text:
      t.paid_on ? `${this._md(t.paid_on)} 완납 · ${won(t.amount)}${t.method ? " · " + t.method : ""}`
                : `${this._md(t.due_on)} 예정 · ${won(t.amount)}` }));
    right.appendChild(el("span", { class: "pt-pill " + st.cls, text: st.label }));

    if (!t.paid_on) {
      right.appendChild(el("button", { class: "tc-link-btn", text: "수납", onclick: () => {
        const v = (prompt(`수납 방법 (${this.FEE_METHODS.join("/")})`, t.method || "카드") || "").trim();
        if (!v) return;
        if (!this.FEE_METHODS.includes(v)) return toast(`방법은 ${this.FEE_METHODS.join("·")} 중 하나로.`);
        this._feeSave(row, { member_id: t.member_id, period_label: t.period_label,
                             paid_on: Daily.today(), method: v });
      }}));
    } else {
      right.appendChild(el("button", { class: "tc-link-btn ghost", text: "취소", onclick: () => {
        if (!confirm(`${m.name} ${t.period_label} 수납을 취소할까요?`)) return;
        this._feeSave(row, { member_id: t.member_id, period_label: t.period_label,
                             paid_on: null, method: null });
      }}));
    }
    return row;
  },

  async _feeBillAll(month, targets) {
    const rows = targets.map(m => ({
      member_id: m.id, period_label: month,
      amount: this._feePrev(m.id).amount, due_on: this._feeDue(m, month)
    }));
    await this._feeSave(null, rows);
  },

  async _feeSave(row, rowsOrOne) {
    const rows = Array.isArray(rowsOrOne) ? rowsOrOne : [rowsOrOne];
    if (row) row.classList.add("busy");
    const r = await Backend.tuitionSave(rows);
    if (row) row.classList.remove("busy");
    if (!r || !r.ok) {
      if (r && (r.status === 401 || r.status === 403)) return this._login("세션이 끊겼어요. 다시 들어와 주세요.");
      return toast("저장에 실패했어요. 다시 시도하세요.");
    }
    this.tuition = (await Backend.tuitionAll()) || [];
    this.render();
  },

  /* ---------- 과제 ----------
   *
   * 성적 탭과 같은 문법. 배정은 폼 한 번 + 학생 칩, 검사는 출결처럼 4색 버튼
   * 즉시 저장이다. `(원생, 배정일, 제목)` 이 유일이라 버튼을 다시 누르면
   * 그 줄이 고쳐진다. 학부모 화면에는 안 나간다 — parent_report() 가 안 내려보낸다.
   */

  HW_STATUS: [
    { id: "우수",   short: "우", cls: "ok" },
    { id: "완료",   short: "완", cls: "make" },
    { id: "미완료", short: "미", cls: "late" },
    { id: "안 함",  short: "안", cls: "bad" }
  ],

  _hwTab() {
    if (this.hw === null) return el("div", { class: "boot", text: "불러오는 중…" });
    const f = this.hwForm || (this.hwForm = { date: this.date, title: "", due: "", body: "" });
    if (!this.hwPick) this.hwPick = new Set(this.members.map(m => m.id));

    const inDate = el("input", { class: "tc-input", type: "date", value: f.date });
    inDate.addEventListener("change", () => { f.date = inDate.value || this.date; });
    const inDue = el("input", { class: "tc-input", type: "date", value: f.due });
    inDue.addEventListener("change", () => { f.due = inDue.value; });
    const inTitle = el("input", { class: "tc-input", placeholder: "과제 이름 (예: 본문 암기 1~3)", value: f.title });
    inTitle.addEventListener("input", () => { f.title = inTitle.value; });
    const inBody = el("input", { class: "tc-input", placeholder: "내용 (선택)", value: f.body });
    inBody.addEventListener("input", () => { f.body = inBody.value; });

    const chip = (label, on, onclick) =>
      el("button", { class: "pick" + (on ? " on" : ""), text: label, onclick });
    const allOn = this.hwPick.size === this.members.length;
    const picks = el("div", { class: "chip-row" }, [
      chip("전원", allOn, () => {
        this.hwPick = allOn ? new Set() : new Set(this.members.map(m => m.id));
        this.render();
      }),
      ...this.members.map(m => chip(m.name, this.hwPick.has(m.id), () => {
        this.hwPick.has(m.id) ? this.hwPick.delete(m.id) : this.hwPick.add(m.id);
        this.render();
      }))
    ]);

    return el("div", { class: "tc-links" }, [
      el("div", { class: "tc-form" }, [inDate, inDue, inTitle, inBody]),
      picks,
      el("button", { class: "tc-bulk", onclick: () => this._hwAssign() }, [
        el("b", { text: `${this.hwPick.size}명에게 배정` }),
        el("span", { text: "검사는 아래 목록에서 학생별로 찍습니다" })
      ]),
      this._hwRecent()
    ]);
  },

  async _hwAssign() {
    const f = this.hwForm || {};
    const title = (f.title || "").trim();
    if (!title) return toast("과제 이름을 넣어주세요.");
    if (!this.hwPick.size) return toast("배정할 학생을 골라주세요.");
    const rows = [...this.hwPick].map(id => ({
      member_id: id, assigned_on: f.date, title,
      due_on: f.due || null, body: (f.body || "").trim() || null, status: "미완료"
    }));
    const r = await Backend.homeworkSave(rows);
    if (!r || !r.ok) {
      if (r && (r.status === 401 || r.status === 403)) return this._login("세션이 끊겼어요. 다시 들어와 주세요.");
      return toast("저장에 실패했어요. 다시 시도하세요.");
    }
    toast(`${rows.length}명에게 배정했습니다.`);
    this.hwForm.title = ""; this.hwForm.body = "";
    this.hw = (await Backend.homeworkRecent()) || [];
    this.hwOpen = f.date + "\u0001" + title;             // 방금 배정한 것을 펼쳐 둔다
    this.render();
  },

  _hwRecent() {
    if (!this.hw.length) return el("div", { class: "hidden" });
    const groups = [];
    this.hw.forEach(h => {
      const key = h.assigned_on + "\u0001" + h.title;
      let g = groups.find(x => x.key === key);
      if (!g) groups.push(g = { key, assigned_on: h.assigned_on, title: h.title, rows: [] });
      g.rows.push(h);
    });

    return el("div", { class: "tc-recent" }, [
      el("div", { class: "tc-group-head" }, [el("span", { text: "최근 배정" })]),
      ...groups.slice(0, 10).map(g => {
        const undone = g.rows.filter(h => h.status === "미완료" || !h.status).length;
        const open = this.hwOpen === g.key;
        const head = el("button", { class: "tc-recent-row", onclick: () => {
          this.hwOpen = open ? null : g.key;
          this.render();
        } }, [
          el("b", { text: `${this._md(g.assigned_on)} ${g.title}` }),
          el("span", { text: `${g.rows.length}명` + (undone ? ` · 미검사 ${undone}` : " · 검사 끝") })
        ]);
        if (!open) return head;
        return el("div", { class: "tc-hw-open" }, [
          head,
          ...g.rows.map(h => this._hwRow(h))
        ]);
      })
    ]);
  },

  _hwRow(h) {
    const m = this.members.find(x => x.id === h.member_id);
    const btns = el("div", { class: "tc-btns" }, [
      ...this.HW_STATUS.map(s => el("button", {
        class: "tc-btn " + s.cls + (h.status === s.id ? " on" : ""),
        text: s.short, title: s.id,
        onclick: () => this._hwMark(h, s.id)
      })),
      el("button", { class: "tc-btn off" + (h.comment ? " on" : ""), text: "✎", title: "코멘트",
        onclick: async () => {
          const v = prompt(`${m ? m.name : ""} 코멘트`, h.comment || "");
          if (v == null) return;
          h.comment = v.trim() || null;
          this._hwMark(h, h.status || "미완료", true);
        } })
    ]);
    return el("div", { class: "tc-row" + (h.status && h.status !== "미완료" ? " marked" : "") }, [
      el("div", { class: "tc-name" }, [
        el("b", { text: m ? m.name : "(퇴원)" }),
        h.comment ? el("span", { class: "tc-nolink", text: h.comment }) : null
      ].filter(Boolean)),
      btns
    ]);
  },

  async _hwMark(h, status, keepStatus) {
    if (!keepStatus) {
      h.status = status;
      // 우수·완료로 찍는 순간이 곧 제출 확인이다.
      h.submitted_on = (status === "우수" || status === "완료") ? Daily.today() : null;
    }
    this.render();
    const r = await Backend.homeworkSave([{
      member_id: h.member_id, assigned_on: h.assigned_on, title: h.title,
      status: h.status, submitted_on: h.submitted_on || null, comment: h.comment || null
    }]);
    if (!r || !r.ok) {
      if (r && (r.status === 401 || r.status === 403)) return this._login("세션이 끊겼어요. 다시 들어와 주세요.");
      toast("저장에 실패했어요. 다시 눌러주세요.");
    }
  },

  /* ---------- 원생 상세 → 성적 탭으로 불러가기 ---------- */

  async _openExamFor(ex, memberId) {
    if (this.exams === null) this.exams = (await Backend.examRecent()) || [];
    this.tab = "exam";
    if (this.member) { this.member = null; Member.data = null; if (/^#today\//.test(location.hash)) location.hash = "#today"; }
    const group = this.exams.filter(x => x.taken_on === ex.taken_on && x.title === ex.title);
    this.examForm = { date: ex.taken_on, category: ex.category, title: ex.title, total: ex.total ?? "" };
    this.examScores = {}; this.examBands = {};
    (group.length ? group : [{ ...ex, member_id: memberId }]).forEach(x => {
      if (x.member_id == null) return;
      if (x.score != null) this.examScores[x.member_id] = String(x.score);
      if (x.grade_band) this.examBands[x.member_id] = x.grade_band;
    });
    this.render();
    window.scrollTo(0, 0);
    toast("고쳐서 저장하면 그 줄이 바뀝니다.");
  },

  /* ---------- 수업일지 (출결 탭 아래) ----------
   *
   * 출결과 같은 자리에 둔다. 둘 다 **그날 하나**이고, 출석을 찍은 직후가
   * 수업 내용을 적기 가장 쉬운 순간이다. 별도 탭으로 빼면 한 번 더 눌러야 해서
   * 노션 수업일지가 5/22 에 멈춘 것과 같은 일이 되풀이된다.
   *
   * 참여 학생 기본값은 **오늘 온 사람**이다 — 출석·지각·보강.
   * 결석·휴강은 빠진다. 대부분 그대로 저장하면 맞고, 틀리면 칩을 눌러 뺀다.
   */

  LESSON_TAGS: ["문법", "독해", "회화", "단어", "듣기", "쓰기", "내신"],

  async _loadLessons() {
    this.lessons = (await Backend.lessonRecent(40)) || [];
    if (this.tab === "roll") this.render();
  },

  /** 이 날짜에 이미 쓴 일지가 있으면 그것을, 없으면 빈 폼을. */
  _lessonBlank() {
    const mine = (this.lessons || []).find(l => l.on_date === this.date);
    if (mine) {
      return { id: mine.id, title: mine.title || "", cls: mine.class_label || "",
               tags: (mine.tags || []).slice(), body: mine.body || "",
               detail: mine.detail || {}, picks: (mine.member_ids || []).slice() };
    }
    const came = this.members
      .filter(m => { const c = this.marks[m.id];
                     return c && (c.status === "출석" || c.status === "지각" || c.status === "보강"); })
      .map(m => m.id);
    return { id: null, title: "", cls: "", tags: [], body: "", detail: {}, picks: came };
  },

  _lesson() {
    if (this.lessons === null)
      return el("div", { class: "tc-recent" }, [
        el("div", { class: "tc-group-head" }, [el("span", { text: "수업일지" })]),
        el("p", { class: "pt-empty", text: "불러오는 중…" })
      ]);

    const f = this.lessonForm || (this.lessonForm = this._lessonBlank());

    const inTitle = el("input", { class: "tc-input", placeholder: "무엇을 했나 (예: 영어II 2과 45~46쪽)", value: f.title });
    inTitle.addEventListener("input", () => { f.title = inTitle.value; });
    const inCls = el("input", { class: "tc-input", placeholder: "반 (예: S반)", value: f.cls });
    inCls.addEventListener("input", () => { f.cls = inCls.value; });

    const tags = el("div", { class: "tc-sum-chips" }, this.LESSON_TAGS.map(t =>
      el("button", {
        class: "tc-chip lg" + (f.tags.includes(t) ? " on" : ""), text: t,
        onclick: () => {
          const i = f.tags.indexOf(t);
          if (i < 0) f.tags.push(t); else f.tags.splice(i, 1);
          this.render();
        }
      })));

    const inBody = el("textarea", { class: "tc-input tc-area", rows: "3",
                                    placeholder: "수업 내용 (안 적어도 저장됩니다)" });
    inBody.value = f.body;
    inBody.addEventListener("input", () => { f.body = inBody.value; });

    const picks = el("div", { class: "tc-sum-chips" }, this.members.map(m =>
      el("button", {
        class: "tc-chip" + (f.picks.includes(m.id) ? " ok on" : ""), text: m.name,
        onclick: () => {
          const i = f.picks.indexOf(m.id);
          if (i < 0) f.picks.push(m.id); else f.picks.splice(i, 1);
          this.render();
        }
      })));

    // 노션 수업일지는 종류별 내용 칸이 아홉이다. 웹 폼은 한 칸이라 편집은 안 하지만
    // **안 보이면 없어진 줄 안다.** 값이 있는 것만 읽기로 띄우고, 저장 때는 안 건드린다.
    const detailKeys = Object.keys(f.detail || {}).filter(k => f.detail[k]);

    const recent = (this.lessons || []).filter(l => l.on_date !== this.date).slice(0, 5);

    return el("div", { class: "tc-recent" }, [
      el("div", { class: "tc-group-head" }, [
        el("span", { text: "수업일지" }),
        el("span", { class: "tc-group-cnt", text: f.id ? "쓴 것을 고치는 중" : "오늘 것" })
      ]),
      el("div", { class: "tc-form" }, [inTitle, inCls]),
      tags,
      inBody,
      ...(detailKeys.length ? [
        el("p", { class: "tc-note", text: "노션에서 온 종류별 내용 — 여기서는 못 고칩니다 (그대로 보존됩니다)" }),
        el("div", { class: "tc-recent" }, detailKeys.map(k =>
          el("div", { class: "tc-recent-row" }, [
            el("div", { class: "tc-exrow-body" }, [
              el("b", { text: k }), el("small", { text: String(f.detail[k]).slice(0, 200) })
            ])
          ])))
      ] : []),
      el("p", { class: "tc-note", text: `참여 ${f.picks.length}명 — 눌러서 빼고 넣습니다` }),
      picks,
      el("button", { class: "tc-bulk spaced", onclick: () => this._lessonSave() }, [
        el("b", { text: f.id ? "고쳐 저장" : "저장" }),
        el("span", { text: this._dateLabel() + (f.id ? " · 이 날의 일지를 고칩니다" : "") })
      ]),
      ...(recent.length ? [
        el("div", { class: "tc-group-head" }, [el("span", { text: "지난 수업" })]),
        ...recent.map(l => el("button", {
          class: "tc-recent-row",
          onclick: () => { this.date = l.on_date; this._load(); }
        }, [
          el("div", { class: "tc-exrow-body" }, [
            el("b", { text: l.title }),
            el("small", { text: `${l.on_date}${l.class_label ? " · " + l.class_label : ""}` +
                                (l.member_ids && l.member_ids.length ? ` · ${l.member_ids.length}명` : "") })
          ])
        ]))
      ] : [])
    ]);
  },

  async _lessonSave() {
    const f = this.lessonForm;
    if (!f) return;
    const title = (f.title || "").trim();
    if (!title) return toast("무엇을 했는지 한 줄만 적어 주세요.");

    const row = {
      id: f.id || undefined,          // 있으면 그 줄을 고친다
      on_date: this.date, title,
      class_label: (f.cls || "").trim() || null,
      tags: f.tags, body: (f.body || "").trim() || null,
      member_ids: f.picks
    };
    const r = await Backend.lessonSave(row);
    if (!r || !r.ok) {
      if (r && (r.status === 401 || r.status === 403)) return this._login("세션이 끊겼어요. 다시 들어와 주세요.");
      return toast("저장하지 못했어요.");
    }
    toast("수업일지를 저장했습니다.");
    this.lessonForm = null;
    await this._loadLessons();
    this.render();
  },

  /* ---------- 상담 ----------
   *
   * 원생 목록과 따로 두는 이유 — **상담은 등록 전에 온다.**
   * 이 표의 절반은 아직 명단에 없는 사람이고, 그 사람들이 등록으로 얼마나
   * 이어졌는지가 진단서(Phase 5)가 물은 "상담 → 등록 비율"이다.
   * 원생 목록 안에 넣으면 등록한 사람만 세게 되어 그 비율이 늘 100% 가 된다.
   *
   * 이름이 명단과 정확히 같으면 원생 카드에도 이 상담이 뜬다(member_id 연결).
   */

  COUNSEL_KINDS: ["전화상담", "방문상담"],
  GRADES: ["초1", "초2", "초3", "초4", "초5", "초6", "중1", "중2", "중3", "고1", "고2", "고3"],

  _counselBlank() {
    return { id: null, on_date: this.date, name: "", kind: "전화상담",
             school_label: "", grade: "", body: "", follow_up: "", next_on: "", enrolled: false };
  },

  _counsel() {
    if (this.counsel === null) return el("div", { class: "boot", text: "불러오는 중…" });
    const f = this.counselForm || (this.counselForm = this._counselBlank());

    // 최근 90일 전환율. 상담이 몇 건인지보다 그중 몇이 등록했는지가 알고 싶은 값이다.
    const from = new Date(); from.setDate(from.getDate() - 90);
    const win = this.counsel.filter(c => c.on_date >= Daily._ymd(from));
    const got = win.filter(c => c.enrolled).length;

    const bind = (node, key) => { node.addEventListener("input", () => { f[key] = node.value; }); return node; };

    const inDate = el("input", { class: "tc-input", type: "date", value: f.on_date });
    inDate.addEventListener("change", () => { f.on_date = inDate.value || this.date; });
    const inName = bind(el("input", { class: "tc-input", placeholder: "이름", value: f.name }), "name");
    const inKind = el("select", { class: "tc-input" }, this.COUNSEL_KINDS.map(k =>
      el("option", { value: k, text: k, ...(f.kind === k ? { selected: "selected" } : {}) })));
    inKind.addEventListener("change", () => { f.kind = inKind.value; });
    const inSchool = bind(el("input", { class: "tc-input", placeholder: "학교", value: f.school_label }), "school_label");
    const inGrade = el("select", { class: "tc-input" }, [
      el("option", { value: "", text: "학년" }),
      ...this.GRADES.map(g => el("option", { value: g, text: g, ...(f.grade === g ? { selected: "selected" } : {}) }))
    ]);
    inGrade.addEventListener("change", () => { f.grade = inGrade.value; });

    const inBody = el("textarea", { class: "tc-input tc-area", rows: "3", placeholder: "상담 내용" });
    inBody.value = f.body; bind(inBody, "body");
    const inNext = bind(el("input", { class: "tc-input", placeholder: "후속조치 (예: 레벨테스트 안내)", value: f.follow_up }), "follow_up");
    const inWhen = el("input", { class: "tc-input", type: "date", value: f.next_on || "" });
    inWhen.addEventListener("change", () => { f.next_on = inWhen.value; });

    const enrolled = el("button", {
      class: "tc-chip lg" + (f.enrolled ? " ok on" : ""), text: f.enrolled ? "등록함" : "등록 안 함",
      onclick: () => { f.enrolled = !f.enrolled; this.render(); }
    });

    return el("div", { class: "tc-links" }, [
      el("div", { class: "tc-sum" }, [
        el("div", { class: "tc-sum-main" }, [
          el("b", { text: `최근 90일 상담 ${win.length}건` }),
          el("span", { text: win.length ? `등록 ${got}건 · ${Math.round(100 * got / win.length)}%` : "아직 없습니다" })
        ])
      ]),
      el("div", { class: "tc-group-head" }, [
        el("span", { text: f.id ? "고치는 중" : "새 상담" }),
        f.id ? el("button", { class: "tc-link-btn ghost", text: "새로 쓰기",
                              onclick: () => { this.counselForm = null; this.render(); } }) : null
      ]),
      el("div", { class: "tc-form" }, [inDate, inName, inKind]),
      el("div", { class: "tc-form" }, [inSchool, inGrade]),
      inBody,
      el("div", { class: "tc-form" }, [inNext, inWhen]),
      el("div", { class: "tc-sum-chips" }, [enrolled]),
      el("button", { class: "tc-bulk spaced", onclick: () => this._counselSave() }, [
        el("b", { text: f.id ? "고쳐 저장" : "저장" }),
        el("span", { text: f.id ? "고른 상담을 고칩니다" : "새 줄로 들어갑니다" })
      ]),
      el("div", { class: "tc-group-head" }, [el("span", { text: "지난 상담" })]),
      ...(this.counsel.length
        ? this.counsel.slice(0, 30).map(c => el("button", {
            class: "tc-recent-row",
            onclick: () => {
              this.counselForm = {
                id: c.id, on_date: c.on_date, name: c.name, kind: c.kind || "전화상담",
                school_label: c.school_label || "", grade: c.grade || "", body: c.body || "",
                follow_up: c.follow_up || "", next_on: c.next_on || "", enrolled: !!c.enrolled
              };
              this.render(); window.scrollTo(0, 0);
            }
          }, [
            el("div", { class: "tc-exrow-body" }, [
              el("b", { text: c.name }),
              el("small", { text: [c.on_date, c.kind, c.school_label, c.grade].filter(Boolean).join(" · ") +
                                  (c.next_on ? ` · 다음 ${Teach._md(c.next_on)}` : "") })
            ]),
            c.enrolled ? el("span", { class: "pt-pill ok", text: "등록" }) : null
          ].filter(Boolean)))
        : [el("p", { class: "pt-empty", text: "아직 상담 기록이 없습니다." })])
    ]);
  },

  async _counselSave() {
    const f = this.counselForm;
    if (!f) return;
    const name = (f.name || "").trim();
    if (!name) return toast("이름을 넣어 주세요.");

    // 이름이 명단과 정확히 같으면 원생에 잇는다. 동명이인은 사람이 판단할 일이라
    // 여기서는 **정확히 하나일 때만** 잇는다.
    const hit = this.members.filter(m => String(m.name || "").trim() === name);
    const row = {
      id: f.id || undefined,          // 있으면 그 줄을 고친다
      on_date: f.on_date || this.date, name,
      member_id: hit.length === 1 ? hit[0].id : null,
      kind: f.kind || null,
      school_label: (f.school_label || "").trim() || null,
      grade: f.grade || null,
      body: (f.body || "").trim() || null,
      follow_up: (f.follow_up || "").trim() || null,
      next_on: f.next_on || null,
      enrolled: !!f.enrolled
    };
    const r = await Backend.counselSave(row);
    if (!r || !r.ok) {
      if (r && (r.status === 401 || r.status === 403)) return this._login("세션이 끊겼어요. 다시 들어와 주세요.");
      return toast("저장하지 못했어요.");
    }
    toast(hit.length === 1 ? `저장했습니다 · ${name} 원생 카드에도 뜹니다` : "저장했습니다.");
    this.counselForm = null;
    this.counsel = (await Backend.counselRecent(60)) || [];
    this.render();
  },

  /* ---------- 신호 ----------
   *
   * 화면을 그린 **뒤에** 채운다 — 출석 찍으러 들어온 3초를 신호가 잡아먹으면 안 된다.
   * 도착해도 출결·원생 목록에서만 다시 그린다(성적·과제 입력 중 화면 리셋 방지).
   */

  _signals() {
    const s = this.signals;
    if (!s) return el("div", { class: "hidden" });
    const chips = [];
    // 숙제 검사가 맨 앞이다. 기한이 지났는데 아직 안 매긴 것은
    // 오늘 수업에서 가장 먼저 할 일이다.
    (s.hw || []).forEach(h => {
      chips.push(el("button", { class: "tc-sig late",
        text: `숙제 검사 ${h.n}명 · ${h.title}`,
        onclick: () => this._openTab("hw") }));
    });
    Object.entries(s.absent || {}).forEach(([mid, n]) => {
      const m = this.members.find(x => x.id === +mid);
      if (m) chips.push(el("button", { class: "tc-sig bad", text: `연속결석 ${m.name} ${n}회`,
        onclick: () => Member.open(+mid) }));
    });
    const od = Object.keys(s.overdue || {}).length;
    if (od) chips.push(el("button", { class: "tc-sig bad", text: `미납 ${od}명`,
      onclick: () => this._openTab("fee") }));
    Object.entries(s.links || {}).forEach(([mid, n]) => {
      const m = this.members.find(x => x.id === +mid);
      if (m) chips.push(el("button", { class: "tc-sig late", text: `${m.name} 링크 오늘 ${n}회`,
        onclick: () => Member.open(+mid) }));
    });
    if (!chips.length) return el("div", { class: "hidden" });
    return el("div", { class: "tc-sigrow" }, chips);
  },

  async _loadSignals() {
    if (this._sigBusy) return;
    this._sigBusy = true;
    try {
      const from = (() => {
        const t = new Date(Daily.today() + "T00:00:00"); t.setDate(t.getDate() - 34);
        return Daily._ymd(t);
      })();
      const [att, tuition, hw] = await Promise.all([
        Backend.attendanceRange(from),
        this.tuition ? Promise.resolve(this.tuition) : Backend.tuitionAll(),
        // 006 을 아직 안 돌린 DB 에서는 이 함수가 없다. 신호 하나 때문에
        // 출결 화면이 죽으면 안 되므로 조용히 빈 배열로 떨어진다.
        Backend.homeworkPending()
      ]);
      if (!this.tuition && tuition) this.tuition = tuition;

      const sig = { rate: {}, absent: {}, overdue: {}, links: {}, hw: hw || [] };
      const byM = {};
      (att || []).forEach(r => (byM[r.member_id] = byM[r.member_id] || []).push(r));   // 최신순
      for (const [mid, rows] of Object.entries(byM)) {
        const c = {};
        rows.forEach(r => { c[r.status] = (c[r.status] || 0) + 1; });
        sig.rate[mid] = Member._rate(c).pct;
        let n = 0;
        for (const r of rows) {                       // 최신부터 — 휴강은 건너뛰고 센다
          if (r.status === "결석") n++;
          else if (r.status === "휴강") continue;
          else break;
        }
        if (n >= 2) sig.absent[mid] = n;
      }
      (this.tuition || []).forEach(t => {
        if (this._feeState(t).cls === "bad") sig.overdue[t.member_id] = true;
      });

      // 링크 과다 열람 — 서버엔 누적 조회수뿐이라, 이 기기에 어제의 눈금을 남겨 하루치를 잰다.
      try {
        const KEY = "rw_teach_viewstat", today = Daily.today();
        const snap = JSON.parse(localStorage.getItem(KEY) || "{}");
        Object.values(this.links).forEach(l => {
          const prev = snap[l.token];
          if (prev && prev.ymd === today && (l.view_count || 0) - prev.count >= 20)
            sig.links[l.member_id] = (l.view_count || 0) - prev.count;
          if (!prev || prev.ymd !== today) snap[l.token] = { ymd: today, count: l.view_count || 0 };
        });
        localStorage.setItem(KEY, JSON.stringify(snap));
      } catch (e) {}

      this.signals = sig;
    } catch (e) {} finally { this._sigBusy = false; }

    if ((this.tab === "roll" || this.tab === "member") && !this.member) this.render();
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
