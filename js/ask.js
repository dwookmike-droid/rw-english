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
      el("p", { text: "어떤 자료인지 알려 주면 바로 찾습니다. 예) 「실전 모의 3회 12번」, 「올림포스 15강 10번 지문 3번째 문장」, 「교과서 4과 숙제 7쪽 5번」. 문제지 사진을 찍을 때는 아래 가운데 쪽 번호가 보이게 찍어 주세요." }),
      el("p", { class: "muted", text: "답은 AI가 우리 수업 자료를 찾아 먼저 쓰고, 선생님이 나중에 확인합니다. 보통 10~20분 안에 옵니다." })
    ]));
    this.listEl = el("div", { class: "ask-list" });
    r.appendChild(this.listEl);
    r.appendChild(this.composer());
    this.refresh(true);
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
    this.ta = el("textarea", { class: "ask-input", rows: "3", maxlength: "2000",
      placeholder: "자료 이름 · 쪽 · 번호 + 궁금한 점" });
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
      const body = this.ta.value.trim();
      if (!body && !this.photos.length) { msg.textContent = "질문을 적거나 사진을 붙여 주세요."; return; }
      sendBtn.disabled = true; msg.textContent = "보내는 중…";
      try {
        await this.send(body, this.photos, this.replyTo);
        this.ta.value = ""; this.photos = []; this.drawThumbs();
        this.replyTo = null; this.replyEl.textContent = "";
        msg.textContent = "보냈습니다. 답이 오면 여기와 첫 화면에 표시됩니다.";
        await this.refresh(true);
      } catch (e) { msg.textContent = String(e.message || e); }
      sendBtn.disabled = false;
    };
    return el("div", { class: "ask-compose" }, [
      this.replyEl, this.ta, this.thumbs,
      el("div", { class: "ask-row" }, [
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

  /* ---------- 홈 카드 ---------- */

  card() {
    const sub = el("span", { text: "자료 이름·번호나 사진으로 물어보세요" });
    const badge = el("span", { class: "ask-badge", style: "display:none" });
    if (this.sb && this.sb.enabled) this.counts().then(c => {
      if (!c) return;
      if (c.fresh) { badge.textContent = "새 답 " + c.fresh; badge.style.display = ""; }
      if (c.waiting) sub.textContent = `답 기다리는 질문 ${c.waiting}개`;
    });
    return el("button", { class: "hm-archive hm-ask", onclick: () => Router.go("ask") }, [
      el("span", { class: "hm-archive-ic", text: "💬" }),
      el("span", { class: "hm-archive-body" }, [el("b", {}, ["질문하기 ", badge]), sub]),
      el("span", { class: "hm-archive-go", text: "→" })
    ]);
  }
};
