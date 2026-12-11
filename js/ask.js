/* ===========================================================
 *  ask.js — 질문하기 (2026-12-11)
 *
 *  학생이 글·사진으로 묻고, 답은 같은 화면에 쌓인다.
 *  답은 원장 Mac 의 예약 작업이 우리 자료에서 찾아 써 넣는다(보통 10~20분).
 *  그래서 이 화면은 실시간 채팅이 아니라 **질문함**이다. 열려 있는 동안만 30초마다 새로 읽는다.
 *
 *  저장: Supabase qa_questions(009_qa.sql) · 사진은 비공개 버킷 qa-photos/<uid>/...
 * =========================================================== */

const Ask = {
  BUCKET: "qa-photos",
  MAX_PHOTOS: 4,
  timer: null,
  photos: [],          // 보낼 사진 Blob
  items: [],
  replyTo: null,       // 이어서 묻는 질문 id
  picked: null,        // 자료 고르기 결과 {label}
  catalog: null,

  get sb() { return (typeof SupabaseBackend !== "undefined" && Backend.name === "supabase") ? SupabaseBackend : null; },

  /* ---------- 서버 ---------- */

  async list() {
    const sb = this.sb; if (!sb) return null;
    return await sb._get("qa_questions?select=id,parent_id,body,photo_paths,status,answer,answer_ref,answered_at,seen_at,created_at&order=created_at.asc&limit=200");
  },

  async upload(blob, i) {
    const sb = this.sb; await sb._fresh();
    const uid = (sb._session() || {}).uid;
    const path = `${uid}/${Date.now()}-${i}.jpg`;
    const r = await fetch(`${sb.url}/storage/v1/object/${this.BUCKET}/${path}`, {
      method: "POST", headers: sb._headers({ "Content-Type": "image/jpeg", "x-upsert": "false" }), body: blob
    });
    if (!r.ok) throw new Error("사진 올리기 실패 (" + r.status + ")");
    return path;
  },

  async send(body, blobs, parentId) {
    const sb = this.sb;
    const paths = [];
    for (let i = 0; i < blobs.length; i++) paths.push(await this.upload(blobs[i], i));
    await sb._fresh();
    const r = await fetch(`${sb.url}/rest/v1/qa_questions`, {
      method: "POST", headers: sb._headers({ Prefer: "return=minimal" }),
      body: JSON.stringify({ body, photo_paths: paths, parent_id: parentId || null })
    });
    if (!r.ok) {
      let m = ""; try { m = (await r.json()).message || ""; } catch (e) {}
      throw new Error(m || ("보내기 실패 (" + r.status + ")"));
    }
  },

  async photoUrl(path) {
    const sb = this.sb; await sb._fresh();
    const r = await fetch(`${sb.url}/storage/v1/object/authenticated/${this.BUCKET}/${path}`, { headers: sb._headers() });
    if (!r.ok) return null;
    return URL.createObjectURL(await r.blob());
  },

  markSeen(id) {
    const sb = this.sb; if (!sb) return;
    fetch(`${sb.url}/rest/v1/rpc/qa_mark_seen`, { method: "POST", headers: sb._headers(), body: JSON.stringify({ qid: id }) }).catch(() => {});
  },

  /** 홈 카드용: 새 답 수 · 기다리는 질문 수 */
  async counts() {
    const rows = await this.list();
    if (!rows) return null;
    return {
      fresh: rows.filter(q => q.status === "answered" && !q.seen_at).length,
      waiting: rows.filter(q => q.status === "new" || q.status === "working").length
    };
  },

  /* ---------- 사진 줄이기 ---------- */

  async shrink(file) {
    const img = await new Promise((ok, no) => {
      const u = URL.createObjectURL(file), im = new Image();
      im.onload = () => { ok(im); URL.revokeObjectURL(u); }; im.onerror = no; im.src = u;
    });
    const MAX = 1800, s = Math.min(1, MAX / Math.max(img.naturalWidth, img.naturalHeight));
    const c = document.createElement("canvas");
    c.width = Math.round(img.naturalWidth * s); c.height = Math.round(img.naturalHeight * s);
    c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
    return await new Promise(ok => c.toBlob(ok, "image/jpeg", 0.85));
  },

  /* ---------- 화면 ---------- */

  render(r) {
    this.root = r; r.innerHTML = "";
    this.photos = []; this.replyTo = null;
    if (!this.sb || !this.sb.enabled) {
      r.appendChild(el("div", { class: "daily-note" }, [el("p", { text: "질문하기는 서버에 연결된 앱에서만 됩니다." })]));
      return;
    }
    r.appendChild(el("div", { class: "ask-guide" }, [
      el("b", { text: "우리 자료에서 막힌 곳을 물어보세요" }),
      el("p", { text: "📚 자료 버튼으로 자료와 번호를 고르거나, 문제지 사진을 붙이면 됩니다. 답은 보통 10~20분 안에 와요." }),
      el("button", { class: "ask-howto", text: "사용법 보기", onclick: () => this.onboard(true) })
    ]));
    this.listEl = el("div", { class: "ask-list" });
    r.appendChild(this.listEl);
    r.appendChild(this.composer());
    this.refresh(true);
    this.onboard(false);
    clearInterval(this.timer);
    this.timer = setInterval(() => {
      if (!document.body.contains(this.listEl)) { clearInterval(this.timer); return; }
      this.refresh(false);
    }, 30000);
  },

  async refresh(scroll) {
    const rows = await this.list();
    if (!rows) { this.listEl.innerHTML = ""; this.listEl.appendChild(el("p", { class: "muted", text: "질문을 불러오지 못했습니다. 잠시 뒤 다시 열어 주세요." })); return; }
    const sig = JSON.stringify(rows.map(q => [q.id, q.status, q.answered_at]));
    if (sig === this._sig && !scroll) return;
    this._sig = sig; this.items = rows;
    this.listEl.innerHTML = "";
    if (!rows.length) this.listEl.appendChild(el("p", { class: "muted ask-empty", text: "아직 보낸 질문이 없습니다." }));
    rows.forEach(q => this.listEl.appendChild(this.bubble(q)));
    if (scroll) this.listEl.lastElementChild && this.listEl.lastElementChild.scrollIntoView({ block: "end" });
  },

  bubble(q) {
    const t = d => d ? new Date(d).toLocaleString("ko-KR", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" }) : "";
    const me = el("div", { class: "ask-q" }, [
      q.parent_id ? el("div", { class: "ask-tag", text: "이어서 물음" }) : null,
      q.body ? el("div", { class: "ask-text", text: q.body }) : null,
      q.photo_paths && q.photo_paths.length ? el("div", { class: "ask-photos" }, q.photo_paths.map(p => {
        const im = el("img", { alt: "보낸 사진" });
        this.photoUrl(p).then(u => { if (u) { im.src = u; im.onclick = () => window.open(u); } });
        return im;
      })) : null,
      el("div", { class: "ask-time", text: t(q.created_at) })
    ]);
    let ans;
    if (q.status === "answered" && q.answer) {
      if (!q.seen_at) this.markSeen(q.id);
      ans = el("div", { class: "ask-a" + (q.seen_at ? "" : " fresh") }, [
        el("div", { class: "ask-text", text: q.answer }),
        q.answer_ref ? el("div", { class: "ask-ref", text: "찾은 자료: " + q.answer_ref }) : null,
        el("div", { class: "ask-time" }, [
          t(q.answered_at) + " · ",
          el("button", { class: "ask-more", text: "이어서 묻기", onclick: () => this.setReply(q) })
        ])
      ]);
    } else if (q.status === "failed") {
      ans = el("div", { class: "ask-a wait", text: "자료를 찾지 못했습니다. 선생님이 직접 보고 답할게요. 자료 이름·쪽·번호를 더 적어 주면 빨라집니다." });
    } else {
      ans = el("div", { class: "ask-a wait", text: q.status === "working" ? "자료를 찾고 있어요…" : "답을 기다리는 중이에요" });
    }
    return el("div", { class: "ask-pair" }, [me, ans]);
  },

  setReply(q) {
    this.replyTo = q.id;
    this.replyEl.textContent = "이어서 묻는 중: " + (q.body || "사진 질문").slice(0, 30);
    this.replyEl.appendChild(el("button", { class: "ask-x", text: "✕", onclick: () => { this.replyTo = null; this.replyEl.textContent = ""; } }));
    this.ta.focus();
  },

  composer() {
    this.replyEl = el("div", { class: "ask-reply" });
    this.ta = el("textarea", { class: "ask-input", rows: "2", maxlength: "2000",
      placeholder: "자료 이름 · 쪽 · 번호 + 궁금한 점" });
    // 적는 만큼 늘어난다(최대 화면 3분의 1, 그 뒤로는 안에서 스크롤)
    const grow = () => { this.ta.style.height = "auto"; this.ta.style.height = this.ta.scrollHeight + 2 + "px"; };
    this.ta.addEventListener("input", grow);
    this._grow = grow;
    this.thumbs = el("div", { class: "ask-thumbs" });
    const file = el("input", { type: "file", accept: "image/*", multiple: "multiple", style: "display:none" });
    file.addEventListener("change", async () => {
      for (const f of [...file.files]) {
        if (this.photos.length >= this.MAX_PHOTOS) break;
        try { this.photos.push(await this.shrink(f)); } catch (e) {}
      }
      file.value = ""; this.drawThumbs();
    });
    const msg = el("div", { class: "ask-msg" });
    const sendBtn = el("button", { class: "primary-btn ask-send", text: "보내기" });
    sendBtn.onclick = async () => {
      const text = this.ta.value.trim();
      if (!text && !this.photos.length && !this.picked) { msg.textContent = "자료를 고르거나, 질문을 적거나, 사진을 붙여 주세요."; return; }
      const body = (this.picked ? "[자료] " + this.picked.label + "\n" : "") + (text || (this.picked ? "이 문제 설명해 주세요." : ""));
      sendBtn.disabled = true; msg.textContent = "보내는 중…";
      try {
        await this.send(body, this.photos, this.replyTo);
        this.ta.value = ""; this._grow(); this.photos = []; this.drawThumbs();
        this.replyTo = null; this.replyEl.textContent = "";
        this.setPicked(null);
        msg.textContent = "보냈습니다. 답이 오면 여기와 첫 화면에 표시됩니다.";
        await this.refresh(true);
      } catch (e) { msg.textContent = String(e.message || e); }
      sendBtn.disabled = false;
    };
    this.pickEl = el("div", { class: "ask-picked" });
    return el("div", { class: "ask-compose" }, [
      this.replyEl, this.pickEl, this.ta, this.thumbs,
      el("div", { class: "ask-row" }, [
        el("button", { class: "ask-cam", text: "📚 자료", onclick: () => this.openPicker() }),
        el("button", { class: "ask-cam", text: "📷 사진", onclick: () => file.click() }), file, sendBtn
      ]),
      msg
    ]);
  },

  drawThumbs() {
    this.thumbs.innerHTML = "";
    this.photos.forEach((b, i) => {
      const u = URL.createObjectURL(b);
      this.thumbs.appendChild(el("div", { class: "ask-thumb" }, [
        el("img", { src: u, alt: "" }),
        el("button", { class: "ask-x", text: "✕", onclick: () => { this.photos.splice(i, 1); this.drawThumbs(); } })
      ]));
    });
  },

  /* ---------- 자료 고르기 ---------- */

  CLASS_KEY: "rw_ask_class",

  setPicked(p) {
    this.picked = p;
    if (!this.pickEl) return;
    this.pickEl.innerHTML = "";
    if (!p) return;
    this.pickEl.appendChild(el("span", { class: "ask-chip" }, [
      el("span", { text: "📚 " + p.label }),
      el("button", { class: "ask-x", text: "✕", "aria-label": "자료 지우기", onclick: () => this.setPicked(null) })
    ]));
  },

  async loadCatalog() {
    if (this.catalog) return this.catalog;
    try {
      const v = (document.querySelector('script[src*="ask.js"]') || {}).src || "";
      const r = await fetch("data/qa_catalog.json?" + (v.split("?")[1] || ""));
      this.catalog = await r.json();
    } catch (e) { this.catalog = null; }
    return this.catalog;
  },

  async openPicker() {
    const cat = await this.loadCatalog();
    if (!cat) { alert("자료 목록을 불러오지 못했습니다. 질문에 자료 이름을 직접 적어 주세요."); return; }
    let klass = ""; try { klass = localStorage.getItem(this.CLASS_KEY) || ""; } catch (e) {}
    const bg = el("div", { class: "ask-ob-bg" });
    const box = el("div", { class: "ask-ob ask-pk" });
    bg.appendChild(box);
    bg.addEventListener("click", e => { if (e.target === bg) bg.remove(); });
    document.body.appendChild(bg);

    const head = (title, back) => el("div", { class: "ask-pk-head" }, [
      back ? el("button", { class: "ask-pk-back", text: "←", "aria-label": "뒤로", onclick: back }) : el("span"),
      el("b", { text: title }),
      el("button", { class: "ask-pk-back", text: "✕", "aria-label": "닫기", onclick: () => bg.remove() })
    ]);
    const finish = label => { this.setPicked({ label }); bg.remove(); this.ta.focus(); };

    // 1) 묶음
    const step1 = () => {
      box.innerHTML = "";
      box.appendChild(head("어떤 자료예요?"));
      box.appendChild(el("div", { class: "ask-pk-class" }, [el("span", { text: "내 반" })].concat(cat.classes.map(c =>
        el("button", { class: "pick" + (c === klass ? " on" : ""), text: c + "반",
          onclick: () => { klass = c; try { localStorage.setItem(this.CLASS_KEY, c); } catch (e) {} step1(); } })))));
      const list = el("div", { class: "ask-pk-list" });
      cat.groups.forEach(g => {
        list.appendChild(el("div", { class: "ask-pk-group", text: g.title }));
        g.bundles.forEach(b => {
          const when = b.when ? (klass ? b.when[klass] : Object.values(b.when)[0]) : "";
          list.appendChild(el("button", { class: "ask-pk-item", onclick: () => step2(b) }, [
            el("span", { text: b.title }), when ? el("small", { text: when }) : null, el("i", { text: "›" })]));
        });
      });
      box.appendChild(list);
    };

    // 2) 세트
    const step2 = b => {
      box.innerHTML = "";
      box.appendChild(head(b.title, step1));
      const list = el("div", { class: "ask-pk-list" });
      b.sets.filter(s => !(s.only && klass && s.only !== klass)).forEach(s =>
        list.appendChild(el("button", { class: "ask-pk-item", onclick: () => step3(b, s) }, [
          el("span", { text: s.name + (s.only ? ` (${s.only}반)` : "") }),
          s.n ? el("small", { text: s.n + "문항" }) : null, el("i", { text: "›" })])));
      box.appendChild(list);
    };

    // 3) 번호
    const step3 = (b, s) => {
      box.innerHTML = "";
      const base = (b.unit === "지문" ? "" : b.title + " › ") + s.name;
      box.appendChild(head(s.name, () => step2(b)));
      if (s.note) box.appendChild(el("p", { class: "ask-pk-note", text: s.note + " (시험범위 밖이라 풀지 않아도 돼요)" }));
      if (s.n && s.n <= 60) {
        const grid = el("div", { class: "ask-pk-grid" });
        for (let i = 1; i <= s.n; i++) {
          const off = (s.skip || []).includes(i);
          grid.appendChild(el("button", { class: off ? "off" : "", text: String(i),
            title: off ? "범위 밖" : "", onclick: () => finish(`${base} › ${i}번`) }));
        }
        box.appendChild(grid);
        box.appendChild(el("button", { class: "ask-pk-whole", text: "번호 없이 이 자료 전체로", onclick: () => finish(base) }));
      } else {
        const unitWord = b.unit === "지문" ? "문장 번호나 단락 (선택)" : (s.n ? `번호 (1~${s.n})` : "번호 · 쪽 (선택)");
        const inp = el("input", { class: "login-input ask-pk-input", placeholder: unitWord,
          inputmode: s.n ? "numeric" : "text", maxlength: "30" });
        const go = () => {
          const v = inp.value.trim();
          if (!v) return finish(base);
          finish(`${base} › ${/^\d+$/.test(v) ? v + (b.unit === "지문" ? "번 문장" : "번") : v}`);
        };
        inp.addEventListener("keydown", e => { if (e.key === "Enter") go(); });
        box.appendChild(inp);
        box.appendChild(el("button", { class: "primary-btn ask-pk-ok", text: "고르기", onclick: go }));
        setTimeout(() => inp.focus(), 50);
      }
    };
    step1();
  },

  /* ---------- 사용법 (처음 한 번 자동, 이후 '사용법 보기') ---------- */

  SEEN_KEY: "rw_ask_onboard_v1",
  seen() { try { return !!localStorage.getItem(this.SEEN_KEY); } catch (e) { return true; } },

  STEPS: [
    ["무엇을 물어보나요", [
      "우리 학원에서 받은 숙제 · 모의고사 · 단어장 · 교과서 본문 · 올림포스 지문에서 막힌 것은 뭐든 돼요.",
      "「왜 이게 답이에요?」, 「이 문장 해석이 안 돼요」, 「this가 뭘 가리켜요?」, 「③번은 왜 틀려요?」처럼 물어보세요.",
      "시험범위 밖(대화문 · Further Reading · 5과)은 짧게만 답해요."
    ]],
    ["어떤 자료인지 꼭 알려 주세요", [
      "📚 자료 버튼을 누르면 내 반이 받은 숙제 · 모의고사 · 본문 목록이 나와요. 자료 → 번호 순서로 누르기만 하면 돼요.",
      "목록에 없으면 자료 이름 + 쪽 + 번호를 직접 적어 주세요. 내 숙제는 「숙제② 9쪽 5번」처럼만 적어도 내 이름으로 받은 숙제지에서 찾아요.",
      "예) 전범위 모의 4회 12번 / 숙제② 9쪽 5번 / 교과서 모의 03회 7번 / 올림포스 15강 10번 지문 3번째 문장 / 3과 본문 ④단락",
      "쪽 번호는 문제지 아래 가운데에 있는 번호예요. 「<4>」처럼 세트마다 새로 시작하는 번호면 세트 이름(예: 전범위 모의 5회)도 같이 적어 주세요."
    ]],
    ["사진으로 물을 때", [
      "📷 사진 버튼으로 최대 4장까지 붙일 수 있어요.",
      "문제 전체와 아래 가운데 쪽 번호가 같이 나오게, 밝은 곳에서 똑바로 찍어 주세요.",
      "몇 번이 궁금한지, 내가 고른 답이 몇 번인지 글로 한 줄 적으면 더 정확해요."
    ]],
    ["답은 이렇게 와요", [
      "AI가 우리 수업 자료와 정답 · 해설을 찾아 먼저 답하고, 선생님이 나중에 다시 확인해요. 보통 10~20분 걸려요.",
      "로그인한 이름으로 내가 받은 숙제 · 채점 기록 · 약점 분석을 보고, 내가 고른 답이 왜 틀렸는지 나에게 맞춰 설명해요. 그래서 꼭 내 이름으로 로그인해서 물어보세요.",
      "답이 오면 첫 화면 「질문하기」에 「새 답」 표시가 떠요.",
      "더 궁금하면 답 아래 「이어서 묻기」를 누르세요. 답이 이상하면 그렇게 적어 주세요. 선생님이 직접 봐요."
    ]]
  ],

  onboard(force, fromHome) {
    if (!force && this.seen()) return;
    if (document.querySelector(".ask-ob-bg")) return;
    let i = 0;
    const wrap = el("div", { class: "ask-ob-bg" });
    const close = () => { try { localStorage.setItem(this.SEEN_KEY, "1"); } catch (e) {} wrap.remove(); };
    const draw = () => {
      const [h, lines] = this.STEPS[i], last = i === this.STEPS.length - 1;
      wrap.innerHTML = "";
      wrap.appendChild(el("div", { class: "ask-ob" }, [
        el("div", { class: "ask-ob-step", text: `질문하기 사용법 ${i + 1} / ${this.STEPS.length}` }),
        el("h3", { text: h }),
        el("ul", {}, lines.map(t => el("li", { text: t }))),
        el("div", { class: "ask-ob-dots" }, this.STEPS.map((_, k) => el("span", { class: k === i ? "on" : "" }))),
        el("div", { class: "ask-row" }, [
          i > 0 ? el("button", { class: "ask-cam", text: "이전", onclick: () => { i--; draw(); } })
                : el("button", { class: "ask-cam", text: "건너뛰기", onclick: close }),
          el("button", { class: "primary-btn ask-send", text: last ? (fromHome ? "질문하러 가기" : "시작하기") : "다음",
            onclick: () => { if (!last) { i++; draw(); return; } close(); if (fromHome) Router.go("ask"); } })
        ])
      ]));
    };
    draw();
    document.body.appendChild(wrap);
  },

  /* ---------- 홈 카드 ---------- */

  card() {
    const sub = el("span", { text: "자료 이름·번호나 사진으로 물어보세요" });
    const badge = el("span", { class: "ask-badge", style: "display:none" });
    if (this.sb && this.sb.enabled) this.counts().then(c => {
      if (!c) return;
      if (c.fresh) { badge.textContent = "새 답 " + c.fresh; badge.style.display = ""; }
      if (c.waiting) sub.textContent = `답 기다리는 질문 ${c.waiting}개`;
    });
    if (!this.seen()) { badge.textContent = "새 기능"; badge.style.display = ""; sub.textContent = "모르는 문제를 사진이나 번호로 물어보세요"; }
    const btn = el("button", { class: "hm-archive hm-ask" + (this.seen() ? "" : " new"), onclick: () => Router.go("ask") }, [
      el("span", { class: "hm-archive-ic", text: "💬" }),
      el("span", { class: "hm-archive-body" }, [el("b", {}, ["질문하기 ", badge]), sub]),
      el("span", { class: "hm-archive-go", text: "→" })
    ]);
    // 처음 보는 학생: 홈이 뜨고 잠시 뒤 사용법을 한 번 띄운다(홈 화면에 이 카드가 아직 있을 때만)
    if (!this.seen() && this.sb && this.sb.enabled)
      setTimeout(() => { if (document.body.contains(btn)) this.onboard(false, true); }, 700);
    return btn;
  }
};
