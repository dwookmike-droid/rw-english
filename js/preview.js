/* ===========================================================
 *  preview.js — 선생님 미리보기 (?preview 로 진입)
 *
 *  선생님이 학생 PIN으로 로그인해서 화면을 확인하는 건 말이 안 된다.
 *  주소에 `?preview` 만 붙이면 로그인 없이 학생 화면 그대로 들어간다.
 *
 *  **여기서 푼 것은 어디에도 남지 않는다.**
 *    · 저장소 열쇠가 달라 학생 기록과 섞이지 않는다
 *    · 서버로 아무것도 보내지 않아 대시보드가 더러워지지 않는다
 *  선생님이 확인하느라 푼 문항이 학생 성적으로 잡히면 대시보드를 못 믿게 된다.
 *
 *  날짜도 바꿔 볼 수 있다. 46일 중 아무 날이나 골라 그날 분량을 확인한다.
 *      ?preview          오늘
 *      ?preview&day=8    8일차
 *      ?preview&date=2026-09-15
 * =========================================================== */

const Preview = {
  on: false,

  /** 주소에 `?preview` 가 있는가. */
  requested() { return /[?&]preview(\b|=)/.test(location.search); },

  _param(name) {
    const m = new RegExp("[?&]" + name + "=([^&]+)").exec(location.search);
    return m ? decodeURIComponent(m[1]) : null;
  },

  /**
   * 미리보기로 켠다. `boot()` 이 로그인 화면을 띄우기 **전에** 불러야 한다.
   */
  enable() {
    this.on = true;

    // 1) 저장소를 갈아 끼운다. 학생 기록과 절대 섞이지 않는다.
    Store.KEY = "ddj_preview_v1";

    // 2) 서버로 나가는 길을 막는다. 시트에도 카카오톡에도 안 간다.
    //    `enabled` 가 false면 core.js 의 모든 전송이 그 자리에서 되돌아온다.
    Object.defineProperty(API, "enabled", { get: () => false, configurable: true });

    // 3) 로그인을 건너뛴다.
    Store.load();
    Store.state.student = { name: "미리보기", class: "—", sid: "preview", pin: null };

    // 4) 날짜를 바꿔 볼 수 있게 한다.
    const day = this._param("day"), date = this._param("date");
    if (date) this._fixDate(date);
    else if (day) this._fixDate(Daily.dateOf(Math.max(1, parseInt(day, 10)) - 1));
  },

  /** 오늘을 특정 날짜인 척한다. 미리보기에서만 쓴다. */
  _fixDate(ymd) {
    this.fixed = ymd;
    Daily.today = () => ymd;
  },

  /** 학생 화면과 구별되는 띠. 지금 보고 있는 게 미리보기임을 못 박는다. */
  banner() {
    const days = Daily.totalDays();
    const cur = Daily.dayIndex(Daily.today()) + 1;

    const pick = el("select", { class: "pv-day", onchange: e => {
      const u = new URL(location.href);
      u.searchParams.set("preview", "");
      u.searchParams.delete("date");
      u.searchParams.set("day", e.target.value);
      location.href = u.toString().replace("preview=", "preview");
    }});
    for (let i = 1; i <= days; i++) {
      pick.appendChild(el("option", {
        value: String(i), text: `${i}일차 · ${Daily.label(Daily.dateOf(i - 1))}`,
        selected: i === cur ? "selected" : undefined
      }));
    }

    return el("div", { class: "pv-bar" }, [
      el("span", { class: "pv-tag", text: "선생님 미리보기" }),
      pick,
      el("button", { class: "pv-reset", text: "기록 지우기", onclick: () => {
        localStorage.removeItem("ddj_preview_v1");
        location.reload();
      }}),
      el("a", { class: "pv-link", href: "?admin", text: "대시보드 →" })
    ]);
  },

  /** 앱 셸이 만들어진 뒤 띠를 붙인다. */
  mount() {
    if (!this.on) return;
    const app = $("#app");
    app.insertBefore(this.banner(), app.firstChild);
    document.documentElement.classList.add("preview-mode");
  }
};
