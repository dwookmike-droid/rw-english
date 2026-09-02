/* ===========================================================
 *  member.js — 원생 카드 (선생님 화면의 원생 탭)
 *
 *  원생 한 명의 전부를 한 화면에 모은다 — 출결·성적·과제·수강료·학부모 링크·
 *  선생님 한마디·학습앱. 선생님이 이 화면을 여는 순간은 대개 **학부모에게
 *  연락하기 직전**이다. 그래서 출결·성적이 위, 돈·링크가 아래, 학습앱이 맨 끝이다.
 *
 *  학부모 화면(parent.js)과 같은 부품(pt-*)을 쓰지만 보이는 것이 다르다 —
 *  여기는 선생님 전용 컬럼(출결 note·시험 memo·오답번호·영역별 점수·재시험 상태)
 *  까지 다 보인다. 감추는 일은 parent_report() 의 몫이고, 여기는 다 꺼내 놓는 쪽이다.
 *
 *  상세는 `#today/m/<id>` 해시로 연다 — 폰의 뒤로가기가 목록 복귀가 되게.
 *  상태는 Teach 가 들고 있고(Teach.member), 여기는 그리기와 저장만 한다.
 * =========================================================== */

const Member = {
  data: null,          // memberDetail() 결과. 상세에 들어갈 때마다 새로 받는다.
  allScores: false,    // 성적 전체 보기 토글

  _m() { return Teach.members.find(x => x.id === Teach.member) || null; },

  section() {
    return Teach.member ? this.detail() : this.list();
  },

  /* ---------- 목록 ---------- */

  list() {
    const groups = [];
    Teach.members.forEach(m => {
      const key = [Teach.schools[m.school_id] || "학교 미지정", m.grade, m.class]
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
        el("div", { class: "tc-rows" }, g.rows.map(m => this._listRow(m)))
      ])));
  },

  _listRow(m) {
    const s = Teach.signals || {};
    const badges = [];
    if (s.absent && s.absent[m.id])
      badges.push(el("span", { class: "tc-chip bad", text: `연속결석 ${s.absent[m.id]}` }));
    if (s.overdue && s.overdue[m.id])
      badges.push(el("span", { class: "tc-chip bad", text: "미납" }));
    if (s.links && s.links[m.id])
      badges.push(el("span", { class: "tc-chip late", text: `링크 ${s.links[m.id]}회↑` }));
    if (!m.student_id)
      badges.push(el("span", { class: "tc-nolink", text: "앱 미연결" }));

    const rate = s.rate && s.rate[m.id] != null ? s.rate[m.id] + "%" : "";

    return el("button", { class: "tc-row tc-mrow", onclick: () => this.open(m.id) }, [
      el("div", { class: "tc-name" }, [el("b", { text: m.name }), ...badges]),
      el("span", { class: "tc-mrate", text: rate })
    ]);
  },

  /* ---------- 상세 열고 닫기 ---------- */

  open(id, fromHash) {
    Teach.tab = "member";
    Teach.member = id;
    this.data = null;
    this.allScores = false;
    if (!fromHash && location.hash !== "#today/m/" + id) location.hash = "#today/m/" + id;
    Teach.render();
    this._load(id);
  },

  async _load(id) {
    const m = Teach.members.find(x => x.id === id);
    const d = await Backend.memberDetail(id, m && m.student_id);
    if (Teach.member !== id) return;                    // 그 사이 다른 화면으로 갔다
    if (!d) return Teach._login("세션이 끊겼어요. 다시 들어와 주세요.");
    this.data = d;
    Teach.render();
  },

  /* ---------- 상세 ---------- */

  detail() {
    const m = this._m();
    if (!m) { Teach.member = null; return this.list(); }
    const d = this.data;

    return el("div", { class: "tc-detail" }, [
      this._head(m),
      !d ? el("div", { class: "boot", text: "불러오는 중…" }) : null,
      d ? this._att(m, d) : null,
      d ? this._scores(m, d) : null,
      d ? this._hw(d) : null,
      d ? this._fee(m, d) : null,
      this._parent(m),
      d ? this._msgs(d) : null,
      d ? this._counsel(d) : null,
      d ? this._lessons(d) : null,
      d ? this._study(m, d) : null
    ].filter(Boolean));
  },

  _head(m) {
    const who = [Teach.schools[m.school_id], m.grade, m.class]
      .filter(x => x && String(x).trim()).join(" · ");
    const goal = el("button", { class: "tc-goal", text: "목표 " + (m.goal_grade || "미설정"),
      onclick: async () => {
        const v = (prompt("목표 등급 (S/A/B/C)", m.goal_grade || "") || "").trim().toUpperCase();
        if (!v) return;
        if (!["S", "A", "B", "C"].includes(v)) return toast("S·A·B·C 중 하나로.");
        const r = await Backend.memberUpdate(m.id, { goal_grade: v });
        if (!r.ok) return toast("저장에 실패했어요.");
        m.goal_grade = v;
        Teach.render();
      } });
    return el("div", { class: "tc-dhead" }, [
      el("h2", { text: m.name }),
      el("div", { class: "tc-dhead-sub", text: who }),
      el("div", { class: "tc-dhead-meta" }, [
        m.enrolled_on ? el("span", { text: `등록 ${m.enrolled_on}` }) : null,
        goal
      ].filter(Boolean))
    ]);
  },

  _cls(s) {
    return { "출석": "ok", "지각": "late", "결석": "bad", "보강": "make", "휴강": "off" }[s] || "off";
  },

  /** 출석률 규칙 한 곳(parent.js 와 같은 규칙) — 휴강은 분모에서 빼고, 보강은 온 것으로. */
  _rate(c) {
    let total = 0;
    for (const k in c) total += c[k] || 0;
    const counted = total - (c["휴강"] || 0);
    const came = (c["출석"] || 0) + (c["지각"] || 0) + (c["보강"] || 0);
    return { counted, came, pct: counted ? Math.round(100 * came / counted) : null };
  },

  /* ---------- ② 출결 ---------- */

  _att(m, d) {
    const rows = (d.attendance || []).slice().reverse();          // 서버는 최신순 — 화면은 날짜순
    if (!rows.length) {
      return el("section", { class: "pt-sec" }, [
        el("h2", { text: "출결" }),
        el("p", { class: "pt-empty", text: "아직 출결 기록이 없습니다." })
      ]);
    }

    const from = (() => {
      const t = new Date(Daily.today() + "T00:00:00"); t.setDate(t.getDate() - 34);
      return Daily._ymd(t);
    })();
    const recent = rows.filter(x => x.on_date >= from);
    const counts = {};
    recent.forEach(x => { counts[x.status] = (counts[x.status] || 0) + 1; });
    const { counted, came, pct } = this._rate(counts);

    const ring = el("div", { class: "pt-ring" }, [
      el("b", { text: pct == null ? "—" : pct + "%" }),
      el("span", { text: "5주 출석률" })
    ]);
    requestAnimationFrame(() => {
      ring.style.background = `conic-gradient(#2d6cdf ${(pct || 0) * 3.6}deg, #e6eaf2 0deg)`;
    });

    // 월별 — 다닌 기간 전체
    const byMonth = {};
    rows.forEach(x => {
      const ym = x.on_date.slice(0, 7);
      (byMonth[ym] = byMonth[ym] || {})[x.status] = (byMonth[ym][x.status] || 0) + 1;
    });
    const months = Object.keys(byMonth).sort();

    // 결석·지각 최근 6건 — 탭하면 선생님 메모(note)
    const missed = rows.filter(x => x.status === "결석" || x.status === "지각").slice(-6).reverse();

    return el("section", { class: "pt-sec" }, [
      el("h2", { text: "출결" }),
      el("div", { class: "pt-att-top" }, [
        ring,
        el("div", { class: "pt-att-body" }, [
          el("b", { text: counted ? `최근 5주 ${counted}번 중 ${came}번` : "최근 5주 기록 없음" }),
          el("p", { text: `전체 ${rows.length}회 기록 · ${rows[0].on_date.slice(0, 7)}부터` })
        ])
      ]),

      recent.length ? el("div", { class: "pt-dots" }, recent.map(x =>
        el("span", { class: "pt-dot " + this._cls(x.status), title: `${x.on_date} ${x.status}`,
                     text: String(Number(x.on_date.slice(8, 10))) })
      )) : null,

      months.length >= 2 ? el("div", { class: "pt-hist" }, months.map(ym => {
        const c = byMonth[ym];
        const r = this._rate(c);
        const fill = el("div", { class: "pt-hist-fill" });
        fill.style.width = (r.pct || 0) + "%";
        const parts = ["출석", "지각", "결석", "보강", "휴강"].filter(k => c[k]).map(k => `${k} ${c[k]}`);
        return el("div", { class: "pt-hist-row" }, [
          el("span", { class: "pt-hist-m", text: ym.slice(2).replace("-", ".") }),
          el("div", { class: "pt-hist-bar" }, [fill]),
          el("b", { class: "pt-hist-pct", text: r.pct == null ? "—" : r.pct + "%" }),
          el("span", { class: "pt-hist-c", text: parts.join(" · ") })
        ]);
      })) : null,

      missed.length ? el("div", { class: "pt-miss" }, missed.map(x =>
        el("button", { class: "pt-miss-row tc-noterow",
          title: "탭하면 선생님 메모를 적습니다",
          onclick: async () => {
            const v = prompt(`${x.on_date} ${x.status} — 메모 (선생님만 봅니다)`, x.note || "");
            if (v == null) return;
            const r = await Backend.attendanceNote(m.id, x.on_date, v.trim() || null);
            if (!r.ok) return toast("저장에 실패했어요.");
            x.note = v.trim() || null;
            Teach.render();
          } }, [
          el("span", { class: "pt-miss-d", text: Teach._md(x.on_date) }),
          el("span", { class: "pt-pill " + this._cls(x.status), text: x.status }),
          el("span", { class: "pt-miss-t", text: x.note || "메모 ✎" })
        ])
      )) : null
    ].filter(Boolean));
  },

  /* ---------- ③ 성적 ---------- */

  _scores(m, d) {
    const exams = d.exams || [];
    if (!exams.length) {
      return el("section", { class: "pt-sec" }, [
        el("h2", { text: "성적" }),
        el("p", { class: "pt-empty", text: "아직 기록된 시험이 없습니다." })
      ]);
    }

    const asc = exams.slice().reverse();
    const byCat = {};
    asc.forEach(e => (byCat[e.category] = byCat[e.category] || []).push(e));
    const cats = Object.keys(byCat).filter(k => byCat[k].length >= 2);

    const trends = cats.length ? el("div", { class: "pt-trends" }, cats.map(cat => {
      const list = byCat[cat];
      const shown = list.slice(-24);
      const latest = list[list.length - 1];
      const scored = shown.filter(e => e.pct != null);
      let body;
      if (scored.length >= 2) {
        body = el("div", { class: "pt-trend-bars" }, shown.map(e => {
          const bar = el("span", { class: "pt-trend-bar" + (e === latest ? " now" : ""),
            title: `${Teach._md(e.taken_on)} ${e.title || ""} ${e.pct != null ? e.pct + "점" : (e.grade_band || "")}`.trim() });
          bar.style.height = e.pct != null ? Math.max(8, Number(e.pct)) + "%" : "8%";
          return bar;
        }));
      } else {
        body = el("p", { class: "pt-trend-bands",
          text: shown.filter(e => e.grade_band).map(e => e.grade_band).join(" → ") || "—" });
      }
      return el("div", { class: "pt-trend" }, [
        el("div", { class: "pt-trend-top" }, [
          el("span", { class: "pt-exam-cat", text: cat }),
          el("span", { class: "pt-trend-n", text: `${list.length}회` }),
          el("b", { class: "pt-trend-now", text: latest.pct != null ? latest.pct + "점" : (latest.grade_band || "") })
        ]),
        body
      ]);
    })) : null;

    const shown = this.allScores ? exams : exams.slice(0, 12);
    const list = el("div", { class: "tc-recent" }, shown.map(e => {
      const sub = e.sub || {};
      const extra = [
        ...Object.entries(sub).map(([k, v]) => `${k}${v}`),
        e.wrong_nos ? `오답 ${e.wrong_nos}` : null,
        e.memo || null
      ].filter(Boolean).join(" · ");
      return el("button", { class: "tc-recent-row tc-exrow",
        title: "탭하면 성적 탭에서 이 시험을 고칠 수 있습니다",
        onclick: () => Teach._openExamFor(e, m.id) }, [
        el("div", { class: "tc-exrow-body" }, [
          el("b", { text: `${Teach._md(e.taken_on)} ${e.title}` }),
          extra ? el("small", { text: extra }) : null
        ].filter(Boolean)),
        el("span", { class: "tc-exrow-right" }, [
          el("b", { text: e.pct != null ? e.pct + "점" : (e.grade_band || "—") }),
          e.score != null && e.total != null ? el("small", { text: ` ${e.score}/${e.total}` }) : null,
          (e.status === "재시험" || e.status === "미진행")
            ? el("span", { class: "pt-pill late", text: e.status }) : null
        ].filter(Boolean))
      ]);
    }));

    return el("section", { class: "pt-sec" }, [
      el("h2", { text: "성적" }),
      el("p", { class: "pt-sec-sub", text: "종류가 같은 시험끼리만 이었습니다 · 메모·오답은 선생님만 봅니다" }),
      trends, list,
      exams.length > 12 && !this.allScores
        ? el("button", { class: "tc-link-btn ghost tc-more", text: `전체 ${exams.length}건 보기`,
            onclick: () => { this.allScores = true; Teach.render(); } })
        : null
    ].filter(Boolean));
  },

  /* ---------- ④ 과제 ---------- */

  HW_CLS: { "우수": "ok", "완료": "make", "미완료": "late", "안 함": "bad" },

  _hw(d) {
    const rows = (d.homework || []).slice(0, 5);
    if (!rows.length) return el("div", { class: "hidden" });

    // OMR 로 매긴 숙제는 점수가 붙어 있고(006), 손으로 검사한 숙제는 상태만 있다.
    // 그 차이가 화면에 그대로 보여야 한다 — 없는 점수를 지어내지 않는다.
    return el("section", { class: "pt-sec" }, [
      el("h2", { text: "과제" }),
      el("p", { class: "pt-sec-sub", text: "최근 5건 · 배정과 검사는 과제 탭에서" }),
      el("div", { class: "tc-recent" }, rows.map(h => {
        const scored = h.score != null && h.total;
        return el("div", { class: "tc-recent-row" }, [
          el("div", { class: "tc-exrow-body" }, [
            el("b", { text: `${Teach._md(h.assigned_on)} ${h.title}` }),
            scored ? el("small", { text: `${h.score} / ${h.total}점` +
              (h.graded_at ? " · 자동 채점" : "") }) : null,
            h.comment ? el("small", { text: h.comment }) : null
          ].filter(Boolean)),
          scored ? el("b", { class: "pt-score",
                             text: Math.round(100 * h.score / h.total) + "점" }) : null,
          h.status ? el("span", { class: "pt-pill " + (this.HW_CLS[h.status] || "off"),
                                  text: h.status }) : null
        ].filter(Boolean));
      }))
    ]);
  },

  /* ---------- 발송 · 상담 · 수업일지 (005) ----------
   *
   * 셋 다 원생 카드에 붙는 이유가 같다 — 진단서의 완성 기준 하나가
   * "학생 페이지 **1곳**에서 성적·출석·과제·상담 추이 확인"이었다.
   * 상담만 노션에 남아 있어서 그 줄이 아직 안 채워져 있었다.
   */

  _msgs(d) {
    const rows = (d.messages || []).slice(0, 6);
    if (!rows.length) return el("div", { class: "hidden" });
    return el("section", { class: "pt-sec" }, [
      el("h2", { text: "보낸 것" }),
      el("p", { class: "pt-sec-sub", text: "학부모에게 보냈다고 기록한 것" }),
      el("div", { class: "tc-recent" }, rows.map(x =>
        el("div", { class: "tc-recent-row" }, [
          el("div", { class: "tc-exrow-body" }, [
            el("b", { text: x.title || x.kind }),
            el("small", { text: `${Teach._when(x.sent_at)} · ${x.channel}` })
          ]),
          el("span", { class: "pt-pill " + (x.status === "성공" ? "ok" : x.status === "실패" ? "bad" : "off"),
                       text: x.kind })
        ])
      ))
    ]);
  },

  _counsel(d) {
    const rows = (d.counsel || []).slice(0, 6);
    if (!rows.length) return el("div", { class: "hidden" });
    return el("section", { class: "pt-sec" }, [
      el("h2", { text: "상담" }),
      el("p", { class: "pt-sec-sub", text: "이름이 명단과 같은 상담만 여기 붙습니다 · 입력은 상담 탭에서" }),
      el("div", { class: "tc-recent" }, rows.map(c =>
        el("div", { class: "tc-recent-row" }, [
          el("div", { class: "tc-exrow-body" }, [
            el("b", { text: `${Teach._md(c.on_date)} ${c.kind || "상담"}` }),
            c.body ? el("small", { text: c.body.slice(0, 120) }) : null,
            c.follow_up ? el("small", { text: "→ " + c.follow_up }) : null
          ].filter(Boolean)),
          c.next_on ? el("span", { class: "pt-pill off", text: `다음 ${Teach._md(c.next_on)}` }) : null
        ].filter(Boolean))
      ))
    ]);
  },

  _lessons(d) {
    const rows = (d.lessons || []).slice(0, 6);
    if (!rows.length) return el("div", { class: "hidden" });
    return el("section", { class: "pt-sec" }, [
      el("h2", { text: "들은 수업" }),
      el("p", { class: "pt-sec-sub", text: "참여자로 찍힌 수업일지 최근 6건" }),
      el("div", { class: "tc-recent" }, rows.map(l =>
        el("div", { class: "tc-recent-row" }, [
          el("div", { class: "tc-exrow-body" }, [
            el("b", { text: `${Teach._md(l.on_date)} ${l.title}` }),
            l.body ? el("small", { text: l.body.slice(0, 120) }) : null
          ].filter(Boolean)),
          (l.tags && l.tags.length) ? el("span", { class: "pt-pill off", text: l.tags.join("·") }) : null
        ].filter(Boolean))
      ))
    ]);
  },

  /* ---------- ⑤ 수강료 ---------- */

  _fee(m, d) {
    const rows = d.tuition || [];
    if (!rows.length) return el("div", { class: "hidden" });
    const won = n => (n == null ? "" : Number(n).toLocaleString("ko-KR") + "원");
    return el("section", { class: "pt-sec" }, [
      el("h2", { text: "수강료" }),
      el("div", { class: "tc-recent" }, rows.map(t => {
        const st = Teach._feeState(t);
        return el("button", { class: "tc-recent-row tc-exrow",
          title: "탭하면 메모를 적습니다 (선생님만 봅니다)",
          onclick: async () => {
            const v = prompt(`${t.period_label} 메모 (선생님만 봅니다)`, t.memo || "");
            if (v == null) return;
            const r = await Backend.tuitionSave([{ member_id: m.id, period_label: t.period_label,
                                                   due_on: t.due_on, memo: v.trim() || null }]);
            if (!r.ok) return toast("저장에 실패했어요.");
            t.memo = v.trim() || null;
            Teach.render();
          } }, [
          el("div", { class: "tc-exrow-body" }, [
            el("b", { text: `${t.period_label} · ${won(t.amount)}` }),
            el("small", { text: (t.paid_on ? `${Teach._md(t.paid_on)} 완납${t.method ? " · " + t.method : ""}`
                                           : `${Teach._md(t.due_on)} 예정`) + (t.memo ? ` · ${t.memo}` : "") })
          ]),
          el("span", { class: "pt-pill " + st.cls, text: st.label })
        ]);
      }))
    ]);
  },

  /* ---------- ⑥ 학부모 ---------- */

  _parent(m) {
    const memoTa = el("textarea", { class: "tc-memo-ta", rows: "3",
      placeholder: "예: 이번 주 단어 흐름이 좋습니다. 모의고사 감각도 올라오고 있어요." });
    memoTa.value = m.parent_memo || "";

    const l = Teach.links[m.id];
    const openBtn = l
      ? el("a", { class: "tc-link-btn ghost", text: "학부모 화면 열기 ↗",
                  href: Teach._linkUrl(l.token), target: "_blank" })
      : null;

    return el("section", { class: "pt-sec" }, [
      el("h2", { text: "학부모" }),
      Teach._linkRow(m),
      el("p", { class: "pt-sec-sub tc-memo-cap", text: "선생님 한마디 — 학부모 화면에 그대로 보입니다. 비우면 그 칸이 사라집니다." }),
      memoTa,
      el("div", { class: "tc-memo-save" }, [
        el("button", { class: "tc-link-btn", text: "한마디 저장", onclick: async e => {
          const btn = e.target; btn.disabled = true;
          const v = memoTa.value.trim() || null;
          const r = await Backend.memberUpdate(m.id, { parent_memo: v });
          btn.disabled = false;
          if (!r.ok) {
            if (r.status === 401 || r.status === 403) return Teach._login("세션이 끊겼어요. 다시 들어와 주세요.");
            return toast("저장에 실패했어요.");
          }
          m.parent_memo = v;
          toast("저장했습니다. 학부모 화면에 바로 반영됩니다.");
        } }),
        openBtn
      ].filter(Boolean))
    ]);
  },

  /* ---------- ⑦ 학습앱 ---------- */

  _study(m, d) {
    if (!m.student_id) return el("div", { class: "hidden" });
    const rows = d.attempts || [];
    const week = rows.filter(a => Date.now() - new Date(a.created_at).getTime() < 7 * 86400e3);
    const min = Math.round(week.reduce((s, a) => s + (a.duration_s || 0), 0) / 60);
    const scored = week.filter(a => a.pct != null);
    const avg = scored.length ? Math.round(scored.reduce((s, a) => s + Number(a.pct), 0) / scored.length) : null;

    const cell = (v, lbl) => el("div", { class: "pt-cell" }, [
      el("b", { text: String(v) }), el("span", { text: lbl })
    ]);
    return el("section", { class: "pt-sec" }, [
      el("h2", { text: "학습앱" }),
      el("p", { class: "pt-sec-sub", text: "최근 7일" }),
      el("div", { class: "pt-cells" }, [
        cell(week.length, "푼 판"),
        cell(min + "분", "공부한 시간"),
        cell(avg == null ? "—" : avg + "점", "평균 점수")
      ]),
      el("button", { class: "tc-link-btn ghost tc-more", text: "진도 대시보드에서 자세히 →",
        onclick: () => {
          if (typeof Admin !== "undefined") Admin.open[m.student_id] = true;
          location.hash = "";
          Admin.start();
        } })
    ]);
  }
};
