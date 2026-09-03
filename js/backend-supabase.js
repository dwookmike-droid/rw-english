/* ===========================================================
 *  backend-supabase.js — Postgres(Supabase) 어댑터 · 아카이빙용
 *
 *  시트와 다른 점 하나가 전부다. **기록을 행으로 쌓는다.**
 *
 *      시트    학생 한 명 = 한 칸에 든 JSON 덩어리 (5만 자에서 막힌다)
 *      여기    파트 상태 · 시도 · 문항 · 단어기억이 각각 행
 *
 *  그래서 시험을 넘어 쌓인다. 단어 기억(`word_memory`)에는 시험 구분이 없다 —
 *  1학기에 네 번 틀린 단어를 2학기 첫날에도 만나게 하려면 그래야 한다.
 *  파트·점수는 `term_id` 로 시험마다 묶인다.
 *
 *  SDK 를 안 쓰고 REST(PostgREST·GoTrue)를 직접 부른다.
 *  번들러가 없고 서비스워커로 캐시하는 정적 앱이라, 외부 모듈 하나 안 받는 편이 낫다.
 *
 *  ── 학생 인증 ──────────────────────────────────────────────
 *  이름·반·PIN 4자리라는 지금 방식을 유지한다. 학생에게 이메일을 물을 수 없다.
 *      email    이름-반 을 슬러그로 바꿔 `<slug>@ddj.local`
 *      password PIN + CONFIG.PIN_SUFFIX  (Supabase 최소 6자 정책 때문)
 *  처음 들어오는 학생은 자동으로 가입된다(시트 방식과 같다).
 * =========================================================== */

const SupabaseBackend = {
  /**
   * 세션을 학생용·선생님용으로 나눠 둔다.
   *
   * 한 키를 같이 쓰면 선생님이 자기 기기에서 대시보드를 열자마자
   * 그 기기에 로그인해 둔 학생 세션이 선생님 것으로 덮인다.
   * 학원 공용 태블릿에서는 그 반대도 일어난다.
   */
  scope: "student",                       // Admin 이 진입할 때 "teacher" 로 바꾼다
  get SESSION_KEY() { return this.scope === "teacher" ? "rw_sb_session_teacher" : "rw_sb_session"; },

  get url() { return ((window.CONFIG && CONFIG.SUPABASE_URL) || "").trim().replace(/\/+$/, ""); },
  get key() { return ((window.CONFIG && CONFIG.SUPABASE_ANON_KEY) || "").trim(); },
  // 시험 식별자는 학생에게 배정된 것에서 온다(exam.js). 배정 전에는 config 폴백.
  get term() { return String((typeof Exam !== "undefined" && Exam.id) || (window.CONFIG && CONFIG.TERM_ID) || "term").trim(); },
  get enabled() { return !!(this.url && this.key); },

  /* ---------- 세션 ---------- */

  _session() {
    try { return JSON.parse(localStorage.getItem(this.SESSION_KEY)) || null; } catch (e) { return null; }
  },
  _setSession(s) {
    try {
      if (s) localStorage.setItem(this.SESSION_KEY, JSON.stringify(s));
      else localStorage.removeItem(this.SESSION_KEY);
    } catch (e) {}
  },

  _headers(extra) {
    const s = this._session();
    return Object.assign({
      "apikey": this.key,
      "Authorization": "Bearer " + ((s && s.access_token) || this.key),
      "Content-Type": "application/json"
    }, extra || {});
  },

  /** 토큰이 만료됐으면 조용히 갱신한다. 학생에게 다시 로그인시키지 않는다. */
  async _fresh() {
    const s = this._session();
    if (!s) return null;
    if (s.expires_at && s.expires_at - Date.now() > 60000) return s;
    if (!s.refresh_token) return s;
    try {
      const r = await fetch(`${this.url}/auth/v1/token?grant_type=refresh_token`, {
        method: "POST", headers: { apikey: this.key, "Content-Type": "application/json" },
        body: JSON.stringify({ refresh_token: s.refresh_token })
      });
      const j = await r.json();
      if (j && j.access_token) { const n = this._store(j); return n; }
    } catch (e) {}
    return s;
  },

  _store(j) {
    const s = {
      access_token: j.access_token, refresh_token: j.refresh_token,
      expires_at: Date.now() + ((j.expires_in || 3600) * 1000),
      uid: (j.user && j.user.id) || (this._session() || {}).uid
    };
    this._setSession(s);
    return s;
  },

  /** 세션을 끊는다. 로그아웃·잠그기가 부른다. */
  signOut() {
    const s = this._session();
    this._setSession(null);
    if (!s || !s.access_token) return;
    try {
      fetch(`${this.url}/auth/v1/logout`, { method: "POST", keepalive: true,
        headers: { apikey: this.key, Authorization: "Bearer " + s.access_token } });
    } catch (e) {}
  },

  /* ---------- 로그인 ---------- */

  _slug(s) {
    return String(s || "").trim().toLowerCase()
      .replace(/\s+/g, "")
      .replace(/[^a-z0-9가-힣]/g, "")
      .replace(/[가-힣]/g, c => "u" + c.charCodeAt(0).toString(16));   // 한글은 코드로
  },
  /**
   * 계정 키. **학교·학년·반·이름 넷을 모두 넣는다.**
   *
   * 이름과 반만 쓰면 다른 학교 같은 반 동명이인이 같은 계정을 잡는다.
   * 먼저 가입한 쪽이 계정을 차지하고 뒤에 온 학생은 "PIN이 틀렸다"며 못 들어온다.
   * 억지로 같은 PIN을 쓰면 두 사람 진도가 한 줄에 섞인다.
   */
  _email(p) {
    const part = v => this._slug(v) || "x";
    return `${part(p.schoolCode || p.school)}.${part(p.grade)}.${part(p.class)}.${part(p.name)}@rw.local`;
  },
  _password(pin) { return String(pin) + ((window.CONFIG && CONFIG.PIN_SUFFIX) || "-ddj"); },

  // 네트워크가 끊겨도 **던지지 않는다.** 로그인 화면이 멈추면 학생은 앱을 닫는다.
  async _auth(path, body) {
    try {
      const r = await fetch(`${this.url}/auth/v1/${path}`, {
        method: "POST", headers: { apikey: this.key, "Content-Type": "application/json" },
        body: JSON.stringify(body)
      });
      return { status: r.status, body: await r.json().catch(() => ({})) };
    } catch (e) {
      return { status: 0, body: {}, network: true };
    }
  },
  _token(email, password) { return this._auth("token?grant_type=password", { email, password }); },
  _signup(email, password) { return this._auth("signup", { email, password }); },

  /**
   * 로그인 = 가입. 학생이 학교·학년·반·이름·PIN 을 적으면 그 조합이 계정이 된다.
   *
   * 처음 온 학생은 그 자리에서 등록된다(선생님이 미리 안 만들어도 된다).
   * 대신 `students` 행에 학교·학년·반을 같이 적어 둬야 대시보드가 갈라 볼 수 있고,
   * 노션 명단(roster)과도 이름·학교로 이어 붙는다.
   */
  async login(profile, pin) {
    const p = typeof profile === "string" ? { name: profile } : (profile || {});
    const email = this._email(p), password = this._password(pin);

    let t = await this._token(email, password);
    if (t.network) return { ok: false, reason: "network" };

    if (t.status !== 200) {
      const su = await this._signup(email, password);
      if (su.network) return { ok: false, reason: "network" };
      if (su.status >= 400) {
        const msg = String((su.body && (su.body.msg || su.body.error_description)) || "");
        return { ok: false, reason: /already/i.test(msg) ? "pin" : "invalid" };
      }
      t = await this._token(email, password);
      if (t.status !== 200) return { ok: false, reason: "invalid" };
    }

    const sess = this._store(t.body);
    const sid = sess.uid;

    await this._upsert("students", [{
      id: sid, name: p.name, "class": p.class || null,
      school_id: p.schoolId || null, grade: p.grade || null,
      auth_email: email, last_login: new Date().toISOString()
    }]);

    // 이 학생이 볼 시험을 정한다. 배정이 없으면 학교·학년으로 자동 배정을 시도한다.
    const term = await this.currentTerm();
    const progress = await this.loadProgress(sid);
    return { ok: true, sid, progress, term, isNew: !progress };
  },

  /**
   * 학생이 친 학교 이름 → 등록된 학교 한 줄.
   *
   * 목록을 안 내려받는다. 첫 화면에 학교 이름이 죽 뜨면 학원 밖 사람도
   * 어느 학교를 가르치는지 알게 된다. 대신 **맞혔을 때만** 한 줄이 풀린다.
   * 띄어쓰기나 '등학교' 꼬리는 서버가 떼고 맞춘다 — 그래야 계정이 안 갈린다.
   */
  async resolveSchool(text) {
    const t = String(text || "").trim();
    if (!t) return null;
    try {
      const r = await fetch(`${this.url}/rest/v1/rpc/resolve_school`, {
        method: "POST",
        headers: { apikey: this.key, "Content-Type": "application/json" },
        body: JSON.stringify({ t })
      });
      if (!r.ok) return null;
      const rows = await r.json();
      const x = Array.isArray(rows) ? rows[0] : rows;
      return x && x.school_id ? x : null;
    } catch (e) { return null; }
  },

  /** 로그인 뒤에만 읽히는 학교 목록(대시보드용). */
  async schools() {
    try {
      const r = await fetch(`${this.url}/rest/v1/schools?select=id,name,code&order=sort,id`,
                            { headers: { apikey: this.key } });
      return r.ok ? await r.json() : [];
    } catch (e) { return []; }
  },

  /**
   * 지금 볼 시험. 배정된 것이 없으면 서버 함수가 학교·학년으로 하나 붙여 준다.
   * 그래도 없으면 null — 화면은 "아직 배정된 시험이 없다"고 말해야 한다.
   */
  async currentTerm() {
    await this._fresh();
    let rows = await this._get("enrollments?select=term_id,active,terms(*)&active=is.true");
    if (!rows || !rows.length) {
      try {
        await fetch(`${this.url}/rest/v1/rpc/auto_enroll`, { method: "POST", headers: this._headers(), body: "{}" });
      } catch (e) {}
      rows = await this._get("enrollments?select=term_id,active,terms(*)&active=is.true");
    }
    const t = (rows || []).map(r => r.terms).filter(Boolean)[0];
    return t || null;
  },

  /* ---------- 읽기 ---------- */

  async _get(path) {
    await this._fresh();
    try {
      const r = await fetch(`${this.url}/rest/v1/${path}`, { headers: this._headers() });
      if (!r.ok) return null;
      return await r.json();
    } catch (e) { return null; }
  },

  async _upsert(table, rows, onConflict) {
    if (!rows || !rows.length) return { ok: true };
    await this._fresh();
    const q = onConflict ? `?on_conflict=${onConflict}` : "";
    try {
      const r = await fetch(`${this.url}/rest/v1/${table}${q}`, {
        method: "POST",
        headers: this._headers({ Prefer: "resolution=merge-duplicates,return=minimal" }),
        body: JSON.stringify(rows)
      });
      return { ok: r.ok, status: r.status };
    } catch (e) { return { ok: false, error: String(e) }; }
  },

  /**
   * 흩어진 행을 **지금 화면이 쓰는 progress 모양**으로 조립한다.
   * 이렇게 해야 home.js·parts.js·admin.js 를 안 건드린다.
   */
  async loadProgress(sid) {
    const term = encodeURIComponent(this.term);
    const [parts, words, dev, atts] = await Promise.all([
      this._get(`part_state?student_id=eq.${sid}&term_id=eq.${term}&select=*`),
      this._get(`word_memory?student_id=eq.${sid}&select=*`),
      this._get(`device_state?student_id=eq.${sid}&select=key,value`),
      this._get(`attempts?student_id=eq.${sid}&term_id=eq.${term}&select=part_id,kind,score,total,pct,duration_s,created_at&order=created_at.desc&limit=300`)
    ]);
    if (!parts && !words && !dev && !atts) return null;

    const p = { parts: {}, vocabBox: {}, results: [], wrong: [], vocabSeen: {}, starred: {} };
    (parts || []).forEach(r => {
      p.parts[r.part_id] = {
        done: true, first: r.first_pct, firstAt: r.first_at ? +new Date(r.first_at) : undefined,
        best: r.best_pct, last: r.last_pct, tries: r.tries,
        at: r.updated_at ? +new Date(r.updated_at) : 0
      };
    });
    (words || []).forEach(r => {
      p.vocabBox[r.word] = { box: r.box, right: r.right_n, wrong: r.wrong_n, last: r.last_seen, streak: 0 };
    });
    (atts || []).reverse().forEach(r => {
      p.results.push({ section: (r.created_at || "").slice(0, 10), kind: r.kind,
                       score: r.score, total: r.total, pct: r.pct,
                       duration: r.duration_s || 0, when: +new Date(r.created_at) });
    });
    (dev || []).forEach(r => { p[r.key] = r.value; });   // streak · wrong · spot 등
    return p;
  },

  /**
   * 아카이브 — 시험을 넘어 쌓인 것. 학생 '내 기록' 화면이 쓴다.
   *
   * `loadProgress` 는 **지금 시험** 한 벌만 가져온다(화면이 그것만 쓰므로).
   * 여기서는 시험 구분 없이 파트·시도를 통째로 받아 시험별로 갈라 본다.
   *
   * 시험 표는 로그인한 사람이면 전부 읽을 수 있지만 **내 기록에 든 것만** 받는다.
   * 학생 기기에 다른 학교 시험 목록이 내려갈 이유가 없다.
   */
  async history(sid) {
    if (!sid) return null;
    const [parts, atts] = await Promise.all([
      this._get(`part_state?student_id=eq.${sid}&select=term_id,part_id,first_pct,first_at,best_pct,last_pct,tries,cleared_at,updated_at`),
      this._get(`attempts?student_id=eq.${sid}&select=id,term_id,part_id,kind,score,total,pct,duration_s,created_at&order=created_at.desc&limit=1000`)
    ]);
    if (!parts && !atts) return null;

    const ids = [];
    (parts || []).concat(atts || []).forEach(r => {
      if (r.term_id && !ids.includes(r.term_id)) ids.push(r.term_id);
    });
    const list = ids.map(id => '"' + String(id).replace(/"/g, "") + '"').join(",");
    const terms = ids.length
      ? await this._get(`terms?select=id,label,subject,exam_date,pass_pct&id=in.(${encodeURIComponent(list)})`)
      : [];

    return { terms: terms || [], parts: parts || [], attempts: atts || [] };
  },

  /**
   * 틀린 문항. `attempt_items` 를 시도(attempt)에 붙여 언제·어느 시험 것인지 함께 받는다.
   *
   * 최신순은 `attempt_id` 로 잡는다 — bigserial 이라 시간순과 같고,
   * 붙여 온 표의 컬럼으로는 정렬이 안 되는 경우가 있다.
   */
  async wrongItems(termId, limit) {
    const q = [
      "select=attempt_id,idx,word,prompt,answer,given,attempts!inner(term_id,kind,created_at)",
      "ok=is.false",
      "order=attempt_id.desc",
      "limit=" + (limit || 400)
    ];
    if (termId) q.push(`attempts.term_id=eq.${encodeURIComponent(termId)}`);
    const rows = await this._get("attempt_items?" + q.join("&"));
    return (rows || []).map(r => {
      const a = r.attempts || {};
      return { word: r.word, prompt: r.prompt, answer: r.answer, given: r.given,
               termId: a.term_id, kind: a.kind, at: a.created_at };
    });
  },

  /* ---------- 쓰기 ---------- */

  /**
   * 진도 저장. 파트·단어는 행으로 upsert 하고,
   * 그 밖의 가벼운 상태(연속일·오답노트)는 `device_state` 에 넣는다.
   */
  async saveProgress(sid, progress) {
    const term = this.term, now = new Date().toISOString();
    const parts = Object.keys(progress.parts || {}).map(id => {
      const s = progress.parts[id] || {};
      return {
        student_id: sid, term_id: term, part_id: id,
        first_pct: s.first != null ? s.first : s.best,
        first_at: s.firstAt ? new Date(s.firstAt).toISOString() : now,
        best_pct: s.best || 0, last_pct: s.last != null ? s.last : s.best,
        tries: s.tries || 1,
        cleared_at: (s.best || 0) >= (Exam.passPct || 80) ? (s.at ? new Date(s.at).toISOString() : now) : null,
        updated_at: s.at ? new Date(s.at).toISOString() : now
      };
    });
    const words = Object.keys(progress.vocabBox || {}).map(w => {
      const s = progress.vocabBox[w] || {};
      // first_term 은 넣지 않는다. 저장할 때마다 '지금 시험'으로 덮여
      // "이 단어를 처음 만난 시험"이라는 뜻이 사라진다. 처음 값은 DB 기본값이 지킨다.
      return { student_id: sid, word: w, box: s.box || 1,
               right_n: s.right || 0, wrong_n: s.wrong || 0,
               last_seen: s.last || null };
    });
    const dev = [
      { student_id: sid, key: "streak", value: progress.streak || null },
      { student_id: sid, key: "wrong", value: (progress.wrong || []).slice(-200) }
    ];

    const [a, b, c] = await Promise.all([
      this._upsert("part_state", parts, "student_id,term_id,part_id"),
      this._upsert("word_memory", words, "student_id,word"),
      this._upsert("device_state", dev, "student_id,key")
    ]);
    const ok = !!(a.ok && b.ok && c.ok);
    // 실패를 조용히 넘기면 학생은 저장된 줄 알고 앱을 닫는다.
    // 특히 401/403(세션 만료·정책 거부)은 다시 로그인해야 풀린다.
    if (!ok) {
      const st = [a, b, c].map(x => x.status).filter(Boolean);
      console.error("[save] 진도 저장 실패", st);
      if (st.some(x => x === 401 || x === 403)) Backend.onAuthLost && Backend.onAuthLost();
    }
    return { ok, status: [a, b, c].map(x => x.status) };
  },

  /** 떠나는 중에도 도착하도록 `keepalive`. 파트 상태만 급히 보낸다. */
  saveProgressNow(sid, progress) {
    const term = this.term, now = new Date().toISOString();
    const rows = Object.keys(progress.parts || {}).map(id => {
      const s = progress.parts[id] || {};
      return { student_id: sid, term_id: term, part_id: id,
               first_pct: s.first != null ? s.first : s.best, best_pct: s.best || 0,
               last_pct: s.last != null ? s.last : s.best, tries: s.tries || 1,
               updated_at: s.at ? new Date(s.at).toISOString() : now };
    });
    if (!rows.length) return;
    try {
      fetch(`${this.url}/rest/v1/part_state?on_conflict=student_id,term_id,part_id`, {
        method: "POST", keepalive: true,
        headers: this._headers({ Prefer: "resolution=merge-duplicates,return=minimal" }),
        body: JSON.stringify(rows)
      });
    } catch (e) {}
  },

  /**
   * 한 판의 결과. **문항 하나하나까지 남긴다** — 아카이브의 값은 여기서 나온다.
   * "이 단어를 몇 번, 언제, 뭐라고 틀렸나"를 나중에 되물을 수 있어야 한다.
   */
  async submit(p) {
    await this._fresh();
    const r = p.result || {};
    const row = {
      student_id: p.sid, term_id: this.term,
      part_id: r.partId || null, kind: r.kind || null, scope: r.scope || null,
      score: r.score, total: r.total, pct: r.pct, duration_s: r.duration || 0
    };
    try {
      const res = await fetch(`${this.url}/rest/v1/attempts`, {
        method: "POST", headers: this._headers({ Prefer: "return=representation" }),
        body: JSON.stringify([row])
      });
      if (!res.ok) return { ok: false, status: res.status };
      const [saved] = await res.json();
      const items = (r.wrong || []).map((w, i) => ({
        attempt_id: saved.id, idx: i, word: w.q || w.en || null,
        prompt: w.prompt || w.q || null, answer: w.answer || w.ko || null,
        given: w.given || null, ok: false
      }));
      if (items.length) await this._upsert("attempt_items", items);
      return { ok: true };
    } catch (e) { return { ok: false, error: String(e) }; }
  },

  async report(p) {
    const row = { student_id: p.sid || null, term_id: this.term, item_id: p.itemId,
                  where_: p.where || "", reason: p.reason || "", stem: p.stem || "", status: "신규" };
    const r = await this._upsert("reports", [row]);
    return { ok: !!r.ok };
  },

  /* ---------- 학원 운영 (출결·성적·수강료) ---------- */

  /**
   * 선생님 로그인·확인만 한다. `adminSnapshot()` 은 표를 여덟 번 읽는데,
   * 출석만 찍으러 들어온 화면이 그걸 기다릴 이유가 없다.
   */
  async teacherSignIn(cred) {
    const email = (cred && cred.email) || "", password = (cred && cred.password) || "";
    if (email && password) {
      const t = await this._token(email, password);
      if (t.network) return { ok: false, reason: "network" };
      if (t.status !== 200) return { ok: false, reason: "auth" };
      this._store(t.body);
    } else if (!this._session()) {
      return { ok: false, reason: "auth" };
    }
    const me = await this._get("teachers?select=id,name&limit=1");
    if (!me || !me.length) return { ok: false, reason: "auth" };
    return { ok: true, teacher: me[0] };
  },

  /** 재원생 명단. 학생 계정(students)이 아니라 **원생**(roster)이다. */
  async members() {
    return this._get("roster?select=id,name,grade,class,school_id,student_id,active,parent_memo,enrolled_on,goal_grade" +
                     "&active=is.true&order=grade.asc,class.asc,name.asc");
  },

  /** 그 날짜의 출결 한 벌. */
  async attendanceOn(ymd) {
    const d = encodeURIComponent(ymd);
    return this._get(`attendance?on_date=eq.${d}&select=member_id,status,source,note`);
  },

  /**
   * 출결 저장. `(member_id, on_date)` 가 유일하므로 몇 번을 눌러도 한 줄이다.
   * 찍은 사람을 같이 남긴다 — 나중에 "이거 누가 결석 처리했지?"를 되물을 수 있어야 한다.
   */
  async markAttendance(rows) {
    const uid = (this._session() || {}).uid || null;
    const body = (rows || []).map(r => ({
      member_id: r.member_id, on_date: r.on_date,
      status: r.status, source: "teacher", marked_by: uid
    }));
    return this._upsert("attendance", body, "member_id,on_date");
  },

  /** 살아 있는 학부모 링크. 토큰까지 받는다 — 선생님이 복사해 보내야 하기 때문이다. */
  async parentLinks() {
    return this._get("parent_links?select=token,member_id,phone_last4,view_count,last_seen_at,created_at" +
                     "&active=is.true&order=created_at.desc");
  },

  /**
   * 링크 발급. 서버 함수가 **옛 링크를 그 자리에서 죽인다**(재발급 = 무효화).
   * 그래야 "예전에 보낸 링크가 아직 열리는" 상태가 안 남는다.
   */
  async parentLinkIssue(memberId, last4) {
    await this._fresh();
    try {
      const r = await fetch(`${this.url}/rest/v1/rpc/parent_link_issue`, {
        method: "POST", headers: this._headers(),
        body: JSON.stringify({ p_member_id: memberId, p_last4: String(last4) })
      });
      if (!r.ok) return { ok: false, status: r.status };
      const tok = await r.json();
      return { ok: true, token: typeof tok === "string" ? tok : String(tok) };
    } catch (e) { return { ok: false, error: String(e) }; }
  },

  /* ---------- 성적 (선생님) ---------- */

  /** 최근 입력분 — 같은 시험을 두 번 넣는 것을 화면에서 막아 준다. */
  async examRecent() {
    return this._get("exam_scores?select=id,member_id,taken_on,category,title,score,total,grade_band" +
                     "&order=taken_on.desc,id.desc&limit=60");
  },

  /**
   * 성적 저장. `(member_id, taken_on, title)` 이 유일이라 같은 시험을 다시
   * 저장하면 새 줄이 아니라 **그 줄이 고쳐진다** — 오타 수정이 재저장 한 번이다.
   */
  async examSave(rows) {
    const body = (rows || []).map(r => ({
      member_id: r.member_id, taken_on: r.taken_on, category: r.category,
      title: r.title, score: r.score, total: r.total,
      grade_band: r.grade_band || null,
      // 영역별 점수. 빈 객체면 컬럼 기본값과 같아 덮어도 잃는 것이 없다.
      ...(r.sub && Object.keys(r.sub).length ? { sub: r.sub } : {})
    }));
    return this._upsert("exam_scores", body, "member_id,taken_on,title");
  },

  /* ---------- 수강료 (선생님) ---------- */

  /** 전체 회차. 몇 십 행 규모라 통째로 받아 화면에서 나눈다. */
  async tuitionAll() {
    return this._get("tuition?select=id,member_id,period_label,amount,due_on,paid_on,method,memo" +
                     "&order=due_on.desc");
  },

  /**
   * 청구·수납 둘 다 이 한 길이다. `(member_id, period_label)` 이 유일이라
   * 같은 달을 다시 저장하면 그 줄이 고쳐진다(수납 = paid_on·method 를 얹는 것).
   */
  async tuitionSave(rows) {
    return this._upsert("tuition", rows, "member_id,period_label");
  },

  /* ---------- 원생 카드 (선생님) ---------- */

  /**
   * 진짜 UPDATE. roster 는 name 이 not null 이라 upsert 로 못 고친다 —
   * upsert 는 INSERT 를 경유하고, NOT NULL 검사는 ON CONFLICT 보다 먼저 걸린다.
   * 고칠 컬럼만 보내므로 다른 값을 덮을 길도 없다.
   */
  async _patch(table, filter, patch) {
    await this._fresh();
    try {
      const r = await fetch(`${this.url}/rest/v1/${table}?${filter}`, {
        method: "PATCH",
        headers: this._headers({ Prefer: "return=minimal" }),
        body: JSON.stringify(patch)
      });
      return { ok: r.ok, status: r.status };
    } catch (e) { return { ok: false, error: String(e) }; }
  },

  /** 원생 한 줄 고치기 — parent_memo(학부모 화면의 '선생님 한마디')·goal_grade. */
  async memberUpdate(id, patch) {
    return this._patch("roster", "id=eq." + encodeURIComponent(id), patch);
  },

  /**
   * 원생 한 명의 전부. 학부모 RPC 와 달리 선생님 전용 컬럼(note·memo·오답번호·
   * 영역별 점수·재시험 상태)까지 다 받는다 — 감출 것을 거르는 곳은 parent_report() 쪽이다.
   */
  async memberDetail(memberId, studentId) {
    const id = encodeURIComponent(memberId);
    const [attendance, exams, homework, tuition, attempts, counsel, lessons, messages] = await Promise.all([
      this._get(`attendance?member_id=eq.${id}&select=on_date,status,source,note&order=on_date.desc&limit=200`),
      this._get(`exam_scores?member_id=eq.${id}&select=id,taken_on,category,title,score,total,pct,grade_band,sub,wrong_nos,status,memo&order=taken_on.desc&limit=100`),
      this._get(`homework?member_id=eq.${id}&select=assigned_on,due_on,submitted_on,title,status,comment,score,total,answers,graded_at&order=assigned_on.desc&limit=50`),
      this._get(`tuition?member_id=eq.${id}&select=id,period_label,amount,due_on,paid_on,method,memo&order=due_on.desc`),
      studentId
        ? this._get(`attempts?student_id=eq.${encodeURIComponent(studentId)}&select=pct,duration_s,created_at&order=created_at.desc&limit=100`)
        : Promise.resolve(null),
      this._get(`counseling?member_id=eq.${id}&select=on_date,kind,body,follow_up,next_on,enrolled&order=on_date.desc&limit=30`),
      // 수업일지는 이 아이가 **참여한** 줄만. member_ids 는 배열이라 cs(contains) 로 찾는다.
      this._get(`lesson_logs?member_ids=cs.%7B${id}%7D&select=on_date,title,tags,body&order=on_date.desc&limit=30`),
      this._get(`messages?member_id=eq.${id}&select=sent_at,kind,channel,status,title&order=sent_at.desc&limit=30`)
    ]);
    if (!attendance && !exams) return null;
    return { attendance: attendance || [], exams: exams || [], homework: homework || [],
             tuition: tuition || [], attempts,
             counsel: counsel || [], lessons: lessons || [], messages: messages || [] };
  },

  /** 출결 메모(선생님 내부용) — 이미 마크된 날만 화면이 허용한다. */
  async attendanceNote(memberId, ymd, note) {
    return this._upsert("attendance", [{ member_id: memberId, on_date: ymd, note }], "member_id,on_date");
  },

  /* ---------- 과제 (선생님) ---------- */

  async homeworkRecent() {
    return this._get("homework?select=member_id,assigned_on,due_on,submitted_on,title,status,comment" +
                     "&order=assigned_on.desc,id.desc&limit=120");
  },

  /** `(member_id, assigned_on, title)` 이 유일 — 상태 버튼을 다시 누르면 그 줄이 고쳐진다. */
  async homeworkSave(rows) {
    return this._upsert("homework", rows, "member_id,assigned_on,title");
  },

  /* ---------- 수업일지 · 상담 · 발송 이력 (005) ----------
   *
   * 셋 다 선생님 전용이다. 학생 세션으로는 정책이 아예 안 열린다.
   * 노션에 남겨 뒀다가 "두 곳을 쓰게 되는" 원인이던 것들이라, 여기가 원본이다.
   */

  /** 최근 수업일지. 반 단위 한 줄이고 참여 학생은 배열이다. */
  async lessonRecent(limit) {
    return this._get("lesson_logs?select=id,on_date,title,class_label,tags,body,detail,member_ids" +
                     "&order=on_date.desc,id.desc&limit=" + (limit || 40));
  },

  /**
   * 있으면 고치고 없으면 새로 넣는다.
   *
   * `(on_date, title)` upsert 를 안 쓰는 이유 — 수업일지 제목은 "금요일" 같은
   * 요일이라 같은 날 여러 반이 같은 제목을 갖는다(007). 무엇을 고칠지는
   * 화면이 안다 — 그 날짜의 일지를 열면 id 를 들고 있다.
   */
  async lessonSave(row) {
    const { id, ...rest } = row || {};
    if (id) return this._patch("lesson_logs", "id=eq." + encodeURIComponent(id), rest);
    return this._upsert("lesson_logs", [rest]);
  },

  /** 최근 상담. 등록 전 상담이 절반이라 member_id 가 비어 있는 줄이 정상이다. */
  async counselRecent(limit) {
    return this._get("counseling?select=id,member_id,on_date,name,kind,school_label,grade,body," +
                     "follow_up,next_on,enrolled&order=on_date.desc,id.desc&limit=" + (limit || 60));
  },

  /** 상담도 같다 — 목록에서 고를 때 id 를 들고 오므로 그것으로 고친다. */
  async counselSave(row) {
    const { id, ...rest } = row || {};
    if (id) return this._patch("counseling", "id=eq." + encodeURIComponent(id), rest);
    return this._upsert("counseling", [rest]);
  },

  /** 최근 발송. 전체 공지는 member_id 가 null 이다. */
  async messageRecent(limit) {
    return this._get("messages?select=id,member_id,sent_at,kind,channel,status,title,body" +
                     "&order=sent_at.desc&limit=" + (limit || 60));
  },

  /**
   * 보냈다고 남기는 한 줄. insert 를 직접 안 하고 RPC 를 부르는 이유는 sent_by 다 —
   * 누가 보냈는지는 화면이 아니라 세션이 안다.
   */
  async messageLog(memberId, kind, channel, title, body) {
    await this._fresh();
    try {
      const r = await fetch(`${this.url}/rest/v1/rpc/message_log`, {
        method: "POST", headers: this._headers(),
        body: JSON.stringify({
          p_member_id: memberId == null ? null : memberId,
          p_kind: kind || "기타", p_channel: channel || "수동",
          p_title: title || null, p_body: body || null
        })
      });
      if (!r.ok) return { ok: false, status: r.status };
      return { ok: true, id: await r.json() };
    } catch (e) { return { ok: false, error: String(e) }; }
  },

  /**
   * 검사할 숙제 — 기한이 지났는데 아직 안 매긴 것 (006 의 homework_pending).
   *
   * 006 을 아직 안 돌린 DB 에서는 이 함수가 없어 404 가 온다. 그때 빈 배열을
   * 돌려준다 — 신호 하나 때문에 출결 화면이 통째로 죽으면 안 된다.
   */
  async homeworkPending() {
    await this._fresh();
    try {
      const r = await fetch(`${this.url}/rest/v1/rpc/homework_pending`, {
        method: "POST", headers: this._headers(), body: "{}"
      });
      if (!r.ok) return [];
      const rows = await r.json();
      return (rows || []).map(x => ({ set: x.hw_set_id, title: x.title,
                                      due: x.due_on, n: x.n }));
    } catch (e) { return []; }
  },

  /** 신호용 — 최근 N일 출결 전체 한 방. */
  async attendanceRange(fromYmd) {
    return this._get(`attendance?on_date=gte.${encodeURIComponent(fromYmd)}` +
                     "&select=member_id,on_date,status&order=on_date.desc");
  },

  /* ---------- 선생님 대시보드 ---------- */

  /**
   * 선생님은 별도 계정으로 들어온다. 관리자 키를 앱에 심지 않는다 —
   * 정적 페이지에 심은 키는 학생이 소스만 열면 보인다.
   * 전체 조회 권한은 DB 쪽 정책(`teachers` 표)이 준다.
   */
  async adminSnapshot(cred, opts) {
    const email = (cred && cred.email) || "", password = (cred && cred.password) || "";
    if (email && password) {
      const t = await this._token(email, password);
      if (t.network) return { ok: false, reason: "network" };
      if (t.status !== 200) return { ok: false, reason: "auth" };
      this._store(t.body);
    } else if (!this._session()) {
      return { ok: false, reason: "auth" };
    }

    // 세션이 있다고 통과시키면 **학생이 자기 세션으로 대시보드를 연다.**
    // RLS 가 남의 기록은 막아 주지만, 화면 자체를 열어 줄 이유가 없다.
    const me = await this._get("teachers?select=id&limit=1");
    if (!me || !me.length) return { ok: false, reason: "auth" };

    // 시험 목록을 먼저 받는다. 대시보드는 **한 번에 한 시험**을 본다 —
    // 학교도 범위도 다른 시험을 한 표에 섞으면 아무 숫자도 뜻이 없다.
    const [terms, schools] = await Promise.all([
      this._get("terms?select=*&order=sort.desc,exam_date.desc"),
      this._get("schools?select=id,name,code&order=sort,id")
    ]);
    const list = terms || [];
    const termId = (opts && opts.termId) || (list[0] && list[0].id) || this.term;
    const t = encodeURIComponent(termId);

    const [students, parts, words, atts, dev, roster] = await Promise.all([
      this._get("students?select=id,name,class,grade,school_id,last_login&order=name"),
      this._get(`part_state?term_id=eq.${t}&select=*`),
      this._get("word_memory?select=student_id,word,box,wrong_n"),
      this._get(`attempts?term_id=eq.${t}&select=id,student_id,part_id,kind,score,total,pct,duration_s,created_at&order=created_at.desc&limit=1000`),
      this._get("device_state?key=eq.streak&select=student_id,value"),
      this._get("roster?select=id,name,grade,class,school_id,student_id&order=name")
    ]);
    if (!students) return { ok: false, reason: "auth" };

    const progress = {};
    const put = sid => (progress[sid] = progress[sid] ||
      { parts: {}, box: [0, 0, 0, 0, 0], seen: 0, weak: [], streak: null });

    (parts || []).forEach(r => {
      put(r.student_id).parts[r.part_id] = {
        done: true, first: r.first_pct, best: r.best_pct, last: r.last_pct,
        tries: r.tries, at: r.updated_at ? +new Date(r.updated_at) : 0
      };
    });
    (words || []).forEach(r => {
      const g = put(r.student_id);
      const b = Math.min(Math.max(r.box || 1, 1), 5);
      g.box[b - 1]++; g.seen++;
      if ((r.wrong_n || 0) >= 2 && b <= 2) g.weak.push({ en: r.word, wrong: r.wrong_n });
    });
    Object.keys(progress).forEach(sid => {
      progress[sid].weak.sort((a, b) => b.wrong - a.wrong);
      progress[sid].weak = progress[sid].weak.slice(0, 12);
    });
    (dev || []).forEach(r => { put(r.student_id).streak = r.value; });

    const byId = {};
    (students || []).forEach(s2 => (byId[s2.id] = s2));
    const schoolName = {};
    (schools || []).forEach(s2 => (schoolName[s2.id] = s2.name));

    const results = (atts || []).map(a => ({
      ts: a.created_at, sid: a.student_id,
      name: (byId[a.student_id] || {}).name, "class": (byId[a.student_id] || {})["class"],
      section: (a.created_at || "").slice(0, 10), kind: a.kind,
      score: a.score, total: a.total, pct: a.pct, duration: a.duration_s || 0
    }));

    return {
      ok: true, now: new Date().toISOString(), progress, results,
      terms: list, schools: schools || [], termId,
      roster: roster || [],
      students: (students || []).map(s2 => ({
        sid: s2.id, name: s2.name, "class": s2["class"], grade: s2.grade,
        schoolId: s2.school_id, school: schoolName[s2.school_id] || "",
        last_login: s2.last_login
      }))
    };
  }
};
