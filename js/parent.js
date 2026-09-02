/* ===========================================================
 *  parent.js — 학부모 리포트 (#/p/<토큰>)
 *
 *  학부모에게 링크 하나를 보내고, 그 링크가 언제 열어도 **오늘 상태**를 말한다.
 *  종이 리포트를 만들어 보내던 자리를 대신한다.
 *
 *  ── 이 화면이 학생 앱과 완전히 갈라져 있는 이유 ────────────
 *  boot() 에서 `Store.load()` **앞에** 갈라진다. 그래서
 *    · 학부모 폰에 학생용 저장소가 안 생긴다
 *    · 학생이 쓰던 폰으로 열어도 그 학생 세션을 안 건드린다
 *    · 서비스워커를 등록하지 않아 캐시된 옛 리포트를 보는 사고가 없다
 *  앱 셸(App.init)도 쓰지 않는다 — 셸의 ☰ 는 학생 정보를 참조해 그 자리에서 터진다.
 *
 *  ── 자물쇠 둘 ─────────────────────────────────────────────
 *  1차는 32자 토큰, 2차는 전화 뒷 4자리다. 4자리는 1만 가지뿐이라 그것만으로는
 *  자물쇠가 못 되지만, **링크를 잘못 보냈거나 단톡방에 샜을 때**를 막는다.
 *  확인하면 그 기기에만 기억한다(서버에는 세션이 없다).
 *
 *  ── 무엇을 감추나 ─────────────────────────────────────────
 *  반평균·등수(반이 서너 명이라 평균 하나로 다른 집 아이 점수가 역산된다),
 *  문항 단위 오답(아이를 추궁하는 도구가 된다), 선생님 내부 메모, 전화번호.
 *  감추는 것은 서버가 감춘다 — `parent_report()` 가 아예 안 내려보낸다.
 * =========================================================== */

const Parent = {
  token: null,
  last4: null,
  data: null,

  /** 주소에서 토큰을 꺼낸다. `#/p/<토큰>` — 해시는 서버 로그에 안 남는다. */
  read() {
    const m = /^#\/p\/([A-Za-z0-9_-]{8,64})$/.exec(location.hash || "");
    return m ? m[1] : null;
  },

  _memKey(token) { return "rw_parent_" + token; },

  async start(token) {
    this.token = token;
    try { this.last4 = localStorage.getItem(this._memKey(token)); } catch (e) {}

    document.documentElement.classList.remove("dark");
    const app = $("#app");
    app.innerHTML = "";
    app.appendChild(el("div", { class: "pt-boot", text: "불러오는 중…" }));

    if (!this.last4) return this._askPhone();
    const r = await this._fetch(this.last4);
    if (!r.ok) {
      // 기억해 둔 값이 안 맞으면(재발급 등) 지우고 다시 묻는다.
      try { localStorage.removeItem(this._memKey(token)); } catch (e) {}
      this.last4 = null;
      return this._askPhone(this._reason(r.reason));
    }
    this.data = r;
    this._draw();
  },

  /**
   * 서버 부르기. **`SupabaseBackend._headers()` 를 쓰지 않는다.**
   * 그쪽은 학생 세션이 살아 있으면 학생 토큰을 붙인다. 학부모 요청에 학생 자격이
   * 실릴 이유가 없다. 익명 키만 보낸다 — `resolveSchool()` 이 쓰는 방식과 같다.
   */
  async _fetch(last4) {
    const url = ((window.CONFIG && CONFIG.SUPABASE_URL) || "").replace(/\/+$/, "");
    const key = (window.CONFIG && CONFIG.SUPABASE_ANON_KEY) || "";
    if (!url || !key) return { ok: false, reason: "config" };
    try {
      const res = await fetch(`${url}/rest/v1/rpc/parent_report`, {
        method: "POST",
        headers: { apikey: key, "Content-Type": "application/json" },
        body: JSON.stringify({ p_token: this.token, p_last4: String(last4) })
      });
      if (!res.ok) return { ok: false, reason: "network" };
      return await res.json();
    } catch (e) {
      return { ok: false, reason: "network" };
    }
  },

  _reason(r) {
    return {
      link: "링크가 만료됐어요. 선생님께 다시 요청해 주세요.",
      locked: "여러 번 틀렸어요. 10분 뒤에 다시 해주세요.",
      phone: "번호가 맞지 않아요.",
      config: "설정이 끝나지 않았어요. 선생님께 알려주세요.",
      network: "연결에 실패했어요. 잠시 뒤 다시 열어주세요."
    }[r] || "열지 못했어요. 선생님께 알려주세요.";
  },

  /* ---------- 확인 ---------- */

  _askPhone(msg) {
    const app = $("#app"); app.innerHTML = "";

    const input = el("input", {
      class: "pt-pin", type: "tel", inputmode: "numeric",
      maxlength: "4", placeholder: "0000", autocomplete: "off"
    });
    const note = el("div", { class: "pt-msg", text: msg || "" });
    const btn = el("button", { class: "pt-btn", text: "확인" });

    const go = async () => {
      const v = input.value.replace(/\D/g, "");
      if (v.length !== 4) { note.textContent = "네 자리를 넣어주세요."; return; }
      btn.disabled = true; btn.textContent = "확인 중…";
      const r = await this._fetch(v);
      btn.disabled = false; btn.textContent = "확인";
      if (!r.ok) { note.textContent = this._reason(r.reason); input.value = ""; return; }
      try { localStorage.setItem(this._memKey(this.token), v); } catch (e) {}
      this.last4 = v; this.data = r;
      this._draw();
    };

    btn.addEventListener("click", go);
    input.addEventListener("keydown", e => { if (e.key === "Enter") go(); });
    // 네 자리를 다 넣으면 그대로 넘어간다. 확인 단추를 또 찾게 하지 않는다.
    input.addEventListener("input", () => {
      if (input.value.replace(/\D/g, "").length === 4) go();
    });

    app.appendChild(el("div", { class: "pt-gate" }, [
      el("div", { class: "pt-gate-mark", text: "🔒" }),
      el("h1", { text: "학부모 확인" }),
      el("p", { text: "학원에 등록하신 전화번호 뒷 4자리를 넣어주세요." }),
      input, btn, note,
      el("p", { class: "pt-gate-foot", text: "한 번 확인하면 이 기기에서는 다시 묻지 않습니다." })
    ]));
    input.focus();
  },

  /* ---------- 리포트 ---------- */

  _draw() {
    const d = this.data;
    const app = $("#app"); app.innerHTML = "";
    const stu = d.student || {};

    app.appendChild(el("div", { class: "pt-wrap" }, [
      /* 머리 — 갱신 날짜가 맨 위다. 오래된 리포트는 학부모가 먼저 알아야 한다. */
      el("header", { class: "pt-head" }, [
        el("div", { class: "pt-brand", text: "리드앤라이트 영어" }),
        el("h1", { class: "pt-name", text: stu.name || "" }),
        el("div", { class: "pt-sub", text:
          [stu.school, stu.grade, stu.class].filter(Boolean).join(" · ") }),
        el("div", { class: "pt-fresh", text: `${d.now} 기준` })
      ]),

      this._memo(d.memo),
      this._attendance(d.attendance || {}),
      this._attHistory(d.att_history || []),
      this._exams(d.exams || []),
      this._examHistory(d.exam_history || []),
      this._homework(d.homework || []),
      this._study(d.study),
      this._tuition(d.tuition),

      el("footer", { class: "pt-foot" }, [
        el("p", { text: "궁금한 점은 선생님께 말씀해 주세요." }),
        el("button", { class: "pt-forget", text: "이 기기에서 기억 지우기", onclick: () => {
          try { localStorage.removeItem(this._memKey(this.token)); } catch (e) {}
          this.last4 = null;
          this._askPhone("지웠습니다. 다시 확인해 주세요.");
        }})
      ])
    ]));
    window.scrollTo(0, 0);
  },

  /** 선생님 한마디. **비어 있으면 칸 자체를 안 그린다.** */
  _memo(memo) {
    if (!memo) return el("div", { class: "hidden" });
    return el("section", { class: "pt-memo" }, [
      el("div", { class: "pt-memo-tag", text: "선생님 한마디" }),
      el("p", { text: memo })
    ]);
  },

  /* ---------- 출결 ---------- */

  /**
   * 출석률에서 **휴강은 뺀다.** 학원이 쉰 날을 아이가 빠진 것처럼 세면 안 된다.
   * 보강은 온 것으로 센다.
   */
  _attendance(a) {
    const days = a.days || [];
    const counts = {};
    days.forEach(x => { counts[x.s] = (counts[x.s] || 0) + 1; });
    const { counted, came, pct } = this._rate(counts);

    const missed = days.filter(x => x.s === "결석" || x.s === "지각").reverse();
    const last = days.filter(x => x.in).slice(-1)[0];

    const ring = el("div", { class: "pt-ring" }, [
      el("b", { text: pct == null ? "—" : pct + "%" }),
      el("span", { text: "출석률" })
    ]);
    requestAnimationFrame(() => {
      ring.style.background =
        `conic-gradient(#2d6cdf ${(pct || 0) * 3.6}deg, #e6eaf2 0deg)`;
    });

    return el("section", { class: "pt-sec" }, [
      el("h2", { text: "출결" }),
      el("p", { class: "pt-sec-sub", text: `${a.from} ~ ${a.to}` }),

      el("div", { class: "pt-att-top" }, [
        ring,
        el("div", { class: "pt-att-body" }, [
          el("b", { text: counted ? `${counted}번 중 ${came}번 왔습니다` : "아직 기록이 없습니다" }),
          last ? el("p", { text: `가장 최근 등원 ${this._md(last.d)} ${this._hhmm(last.in)}` }) : null,
          counted && came === counted
            ? el("p", { class: "pt-good", text: "한 번도 빠지지 않았습니다" }) : null
        ].filter(Boolean))
      ]),

      days.length ? el("div", { class: "pt-dots" }, days.map(x =>
        el("span", { class: "pt-dot " + this._cls(x.s), title: `${x.d} ${x.s}`,
                     text: String(Number(x.d.slice(8, 10))) })
      )) : null,

      missed.length ? el("div", { class: "pt-miss" }, missed.slice(0, 6).map(x =>
        el("div", { class: "pt-miss-row" }, [
          el("span", { class: "pt-miss-d", text: this._md(x.d) }),
          el("span", { class: "pt-pill " + this._cls(x.s), text: x.s }),
          x.in ? el("span", { class: "pt-miss-t", text: this._hhmm(x.in) + " 등원" }) : null
        ].filter(Boolean))
      )) : null
    ].filter(Boolean));
  },

  _cls(s) {
    return { "출석": "ok", "지각": "late", "결석": "bad", "보강": "make", "휴강": "off" }[s] || "off";
  },

  /** 출석률 규칙 한 곳 — 휴강은 분모에서 빼고, 보강은 온 것으로 센다. 5주 링과 월별 줄이 같이 쓴다. */
  _rate(c) {
    let total = 0;
    for (const k in c) total += c[k] || 0;
    const counted = total - (c["휴강"] || 0);
    const came = (c["출석"] || 0) + (c["지각"] || 0) + (c["보강"] || 0);
    return { counted, came, pct: counted ? Math.round(100 * came / counted) : null };
  },

  /* ---------- 지난 출결 — 다닌 기간 전체, 월별 ---------- */

  /**
   * 노션 이관분이 여기로 들어온다. 이번 달 하나뿐이면(위 5주 섹션과 겹침) 안 그린다 —
   * 이관 전에는 조용히 비어 있다가, 이관이 끝나는 순간 작년부터의 줄이 나타난다.
   */
  _attHistory(months) {
    if (!months || months.length < 2) return el("div", { class: "hidden" });

    const order = ["출석", "지각", "결석", "보강", "휴강"];
    return el("section", { class: "pt-sec" }, [
      el("h2", { text: "월별 출결" }),
      el("p", { class: "pt-sec-sub", text: "다닌 기간 전체" }),
      el("div", { class: "pt-hist" }, months.map(mo => {
        const c = mo.c || {};
        const { pct } = this._rate(c);
        const fill = el("div", { class: "pt-hist-fill" });
        fill.style.width = (pct || 0) + "%";
        const parts = order.filter(k => c[k]).map(k => `${k} ${c[k]}`);
        return el("div", { class: "pt-hist-row" }, [
          el("span", { class: "pt-hist-m", text: mo.m ? mo.m.slice(2).replace("-", ".") : "" }),
          el("div", { class: "pt-hist-bar" }, [fill]),
          el("b", { class: "pt-hist-pct", text: pct == null ? "—" : pct + "%" }),
          el("span", { class: "pt-hist-c", text: parts.join(" · ") })
        ]);
      }))
    ]);
  },

  /* ---------- 시험 전체 추이 ---------- */

  /**
   * '최근 시험' 다섯 개 너머의 전체 흐름. 여기서도 **같은 종류끼리만** 잇는다.
   * 최근 5개가 전부라면(이관 전) 위 섹션과 겹치므로 안 그린다.
   */
  _examHistory(hist) {
    if (!hist || hist.length <= 5) return el("div", { class: "hidden" });

    const byCat = {};
    hist.forEach(e => (byCat[e.cat] = byCat[e.cat] || []).push(e));   // 서버가 오름차순으로 준다
    const cats = Object.keys(byCat).filter(k => byCat[k].length >= 2);
    if (!cats.length) return el("div", { class: "hidden" });

    return el("section", { class: "pt-sec" }, [
      el("h2", { text: "시험 전체 추이" }),
      el("p", { class: "pt-sec-sub", text: "같은 종류의 시험끼리만 이었습니다" }),
      el("div", { class: "pt-trends" }, cats.map(cat => {
        const list = byCat[cat];
        const shown = list.slice(-24);                                 // 화면 폭 방어선
        const latest = list[list.length - 1];
        const scored = shown.filter(e => e.pct != null);

        let body;
        if (scored.length >= 2) {
          body = el("div", { class: "pt-trend-bars" }, shown.map(e => {
            const bar = el("span", {
              class: "pt-trend-bar" + (e === latest ? " now" : ""),
              title: `${this._md(e.d)} ${e.title || ""} ${e.pct != null ? e.pct + "점" : (e.band || "")}`.trim()
            });
            bar.style.height = e.pct != null ? Math.max(8, Number(e.pct)) + "%" : "8%";
            return bar;
          }));
        } else {
          // 점수 없이 등급만 있는 종류(모의고사 등)는 등급 흐름을 글로 잇는다.
          body = el("p", { class: "pt-trend-bands",
            text: shown.filter(e => e.band).map(e => e.band).join(" → ") || "—" });
        }

        return el("div", { class: "pt-trend" }, [
          el("div", { class: "pt-trend-top" }, [
            el("span", { class: "pt-exam-cat", text: cat }),
            el("span", { class: "pt-trend-n", text: `${list.length}회 · ${this._md(list[0].d)} ~ ${this._md(latest.d)}` }),
            el("b", { class: "pt-trend-now", text: latest.pct != null ? latest.pct + "점" : (latest.band || "") })
          ]),
          body
        ]);
      }))
    ]);
  },

  /* ---------- 시험 ---------- */

  /**
   * 추이 막대는 **같은 종류 안에서만** 잇는다.
   * 모의고사 등급과 단어시험 점수를 한 줄로 그으면 그건 거짓말이 된다.
   */
  _exams(exams) {
    if (!exams.length) {
      return el("section", { class: "pt-sec" }, [
        el("h2", { text: "시험" }),
        el("p", { class: "pt-empty", text: "아직 기록된 시험이 없습니다." })
      ]);
    }

    const byCat = {};
    exams.forEach(e => (byCat[e.cat] = byCat[e.cat] || []).push(e));

    return el("section", { class: "pt-sec" }, [
      el("h2", { text: "최근 시험" }),
      el("div", { class: "pt-exams" }, exams.map(e => {
        const pct = e.pct != null ? Number(e.pct) : null;
        const fill = el("div", { class: "pt-bar-fill" });
        requestAnimationFrame(() => { fill.style.width = (pct || 0) + "%"; });

        // 같은 종류의 바로 앞 시험과만 견준다.
        const same = byCat[e.cat];
        const i = same.indexOf(e);
        const prev = same[i + 1];
        const diff = (pct != null && prev && prev.pct != null) ? pct - Number(prev.pct) : null;

        return el("div", { class: "pt-exam" }, [
          el("div", { class: "pt-exam-top" }, [
            el("span", { class: "pt-exam-cat", text: e.cat }),
            el("span", { class: "pt-exam-title", text: e.title }),
            el("span", { class: "pt-exam-date", text: this._md(e.d) })
          ]),
          el("div", { class: "pt-bar-row" }, [
            el("div", { class: "pt-bar" }, [fill]),
            el("b", { text: pct != null ? pct + "점"
                          : (e.score != null ? `${e.score}/${e.total}` : "—") })
          ]),
          el("div", { class: "pt-exam-meta" }, [
            e.score != null && e.total != null
              ? el("span", { text: `${e.score} / ${e.total}` }) : null,
            e.band ? el("span", { class: "pt-band", text: e.band }) : null,
            diff != null
              ? el("span", { class: "pt-diff " + (diff >= 0 ? "up" : "down"),
                             text: diff === 0 ? "지난 회와 같음"
                                 : `지난 ${e.cat}보다 ${diff > 0 ? "+" : ""}${diff}점` })
              : null
          ].filter(Boolean)),
          this._sub(e.sub)
        ].filter(Boolean));
      }))
    ]);
  },

  /**
   * 영역별 점수. **총점보다 이쪽이 할 말이 있다** —
   * 같은 80점이라도 어법에서만 깎였으면 다음에 뭘 볼지가 정해진다.
   *
   * 채워지는 칸은 시험마다 다르다(단어시험엔 듣기 점수가 없다). 값이 있는 것만 그린다.
   * 오답 번호·선생님 메모는 여기 안 온다 — parent_report() 가 내려보내지 않는다.
   */
  _sub(sub) {
    const keys = Object.keys(sub || {}).filter(k => sub[k] != null);
    if (!keys.length) return null;
    return el("div", { class: "pt-sub-row" }, keys.map(k =>
      el("span", { class: "pt-sub-chip" }, [
        el("small", { text: k }), el("b", { text: String(sub[k]) })
      ])));
  },

  /* ---------- 과제 ---------- */

  /**
   * 낸 과제와 그 상태. 본문과 선생님 코멘트는 안 내려온다 —
   * 여기 있는 것은 "냈나 안 냈나"까지다.
   */
  HW_CLS: { "우수": "ok", "완료": "ok", "미완료": "late", "안 함": "bad" },

  _homework(rows) {
    if (!rows.length) return el("div", { class: "hidden" });
    const done = rows.filter(h => h.done).length;
    return el("section", { class: "pt-sec" }, [
      el("h2", { text: "과제" }),
      el("p", { class: "pt-sec-sub", text: `최근 ${rows.length}건 중 ${done}건 제출` }),
      el("div", { class: "pt-hw" }, rows.map(h =>
        el("div", { class: "pt-hw-row" }, [
          el("div", { class: "pt-hw-body" }, [
            el("b", { text: h.title }),
            el("small", { text: [h.a ? this._md(h.a) + " 냄" : null,
                                 h.due ? "마감 " + this._md(h.due) : null,
                                 h.done ? this._md(h.done) + " 제출" : null]
                                .filter(Boolean).join(" · ") })
          ]),
          h.s ? el("span", { class: "pt-pill " + (this.HW_CLS[h.s] || "off"), text: h.s }) : null
        ].filter(Boolean))
      ))
    ]);
  },

  /* ---------- 학습앱 ---------- */

  /** 아직 앱에 가입 안 한 아이는 서버가 null 을 준다. 그 칸은 그리지 않는다. */
  _study(s) {
    if (!s) return el("div", { class: "hidden" });
    if (!s.plays7 && !s.cleared) {
      return el("section", { class: "pt-sec" }, [
        el("h2", { text: "학습앱" }),
        el("p", { class: "pt-empty", text: "이번 주에는 아직 푼 기록이 없습니다." })
      ]);
    }
    const cell = (v, l) => el("div", { class: "pt-cell" }, [
      el("b", { text: String(v) }), el("span", { text: l })
    ]);
    return el("section", { class: "pt-sec" }, [
      el("h2", { text: "학습앱" }),
      el("p", { class: "pt-sec-sub", text: "최근 7일" }),
      el("div", { class: "pt-cells" }, [
        cell(s.plays7 || 0, "푼 판"),
        cell(s.items7 || 0, "푼 문항"),
        cell((s.min7 || 0) + "분", "공부한 시간"),
        cell(s.cleared || 0, "끝낸 단원")
      ])
    ]);
  },

  /* ---------- 수강료 ---------- */

  /**
   * 돈 이야기는 조심해서 쓴다. 입금 확인이 하루 늦었다고 낸 사람에게 '미납' 이
   * 뜨면 그 한 번으로 신뢰가 깨진다. 서버가 사흘은 '확인 중' 으로 준다.
   */
  _tuition(t) {
    if (!t) return el("div", { class: "hidden" });
    const won = n => (n == null ? "" : Number(n).toLocaleString("ko-KR") + "원");
    const label = { paid: "완납", pending: "확인 중", overdue: "미납" }[t.state] || "";

    return el("section", { class: "pt-sec" }, [
      el("h2", { text: "수강료" }),
      el("div", { class: "pt-tui " + t.state }, [
        el("div", { class: "pt-tui-body" }, [
          el("b", { text: `${t.period} ${label}` }),
          el("span", { text: t.paid
            ? `${this._md(t.paid)} 납부 · ${won(t.amount)}`
            : `${this._md(t.due)} 예정 · ${won(t.amount)}` })
        ]),
        el("span", { class: "pt-pill " + (t.state === "overdue" ? "bad" : "ok"), text: label })
      ]),
      t.state !== "paid"
        ? el("p", { class: "pt-note", text: "입금 확인이 하루 이틀 늦을 수 있습니다. 이미 내셨다면 말씀해 주세요." })
        : null
    ].filter(Boolean));
  },

  /* ---------- 잔 도구 ---------- */

  _md(ymd) {
    if (!ymd) return "";
    const p = String(ymd).slice(0, 10).split("-");
    return p.length === 3 ? `${+p[1]}/${+p[2]}` : String(ymd);
  },

  /** 서버는 UTC 로 준다. 화면은 한국 시각이어야 한다. */
  _hhmm(iso) {
    if (!iso) return "";
    try {
      return new Intl.DateTimeFormat("ko-KR", {
        timeZone: "Asia/Seoul", hour: "2-digit", minute: "2-digit", hour12: false
      }).format(new Date(iso)).replace(/\s/g, "");
    } catch (e) { return ""; }
  }
};
