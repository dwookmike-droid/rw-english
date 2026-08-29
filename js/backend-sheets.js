/* ===========================================================
 *  backend-sheets.js — Google Apps Script + 스프레드시트 어댑터
 *
 *  1학기부터 쓰던 방식이다. 공짜고, 선생님이 구글 시트로 바로 들여다볼 수 있다.
 *  대신 학생 한 명의 진도가 **시트 한 칸(JSON 5만 자)** 에 들어간다 —
 *  한 학기를 넘겨 쌓을 수 없는 이유가 이것이다. 그래서 이 어댑터는
 *  이번 시험까지만 쓰고 Supabase 로 넘긴다(§backend-supabase.js).
 *
 *  CORS 회피: text/plain 으로 POST 한다(preflight 없음).
 * =========================================================== */

const SheetsBackend = {
  get url() { return ((window.CONFIG && CONFIG.APPS_SCRIPT_URL) || "").trim(); },
  get enabled() { return !!this.url; },

  async _post(action, payload) {
    try {
      const res = await fetch(this.url, {
        method: "POST",
        headers: { "Content-Type": "text/plain;charset=utf-8" },
        body: JSON.stringify({ action, ...payload })
      });
      return await res.json();
    } catch (e) {
      return { ok: false, error: String(e) };
    }
  },

  login(profile, pin) {
    const p = profile || {};
    return this._post("login", { name: p.name, class: p.class, pin });
  },

  // 시트 쪽은 로그인 응답에 진도가 함께 온다. 따로 부를 일이 없다.
  async loadProgress(sid) { return null; },

  saveProgress(sid, progress) {
    return this._post("saveProgress", { sid, progress });
  },

  /**
   * 앱을 떠날 때. `sendBeacon` 은 문서가 닫히는 중에도 전송을 마친다 —
   * 급히 닫은 학생의 마지막 몇 분이 여기서 살아남는다.
   */
  saveProgressNow(sid, progress) {
    const body = JSON.stringify({ action: "saveProgress", sid, progress });
    if (navigator.sendBeacon) {
      navigator.sendBeacon(this.url, new Blob([body], { type: "text/plain;charset=utf-8" }));
    } else {
      this._post("saveProgress", { sid, progress });
    }
  },

  submit(p) {
    return this._post("submit", {
      sid: p.sid, student: p.student, class: p.class, result: p.result
    });
  },

  report(p) { return this._post("report", p); },

  adminSnapshot(cred) {
    const key = typeof cred === "string" ? cred : (cred && cred.key) || "";
    return this._post("admin", { key });
  }
};
