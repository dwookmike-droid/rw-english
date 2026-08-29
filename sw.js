/* 서비스워커 — 앱 셸 오프라인 캐시 */
const VER = "rw-v50";
const SHELL = [
  ".", "index.html",
  "css/app.css?v=50",
  "js/config.js?v=50", "js/backend.js?v=50", "js/backend-sheets.js?v=50",
  "js/backend-supabase.js?v=50", "js/exam.js?v=50", "js/core.js?v=50", "js/vocab.js?v=50",
  "js/reading.js?v=50", "js/quiz.js?v=50", "js/course.js?v=50", "js/preview.js?v=50",
  "js/vocab-memory.js?v=50", "js/parts.js?v=50", "js/daily.js?v=50",
  "js/part-run.js?v=50", "js/home.js?v=50", "js/archive.js?v=50", "js/guide.js?v=50", "js/admin.js?v=50",
  "js/app.js?v=50",
  "manifest.webmanifest"
];
// 콘텐츠(data/*.json)는 셸에서 뺐다.
// 학생마다 학교·시험이 달라 받아야 할 자료가 다르다. 미리 받아 두면
// 다른 학교 학생 기기에 남의 시험 자료가 깔리고, 오프라인일 때 그게 나온다.
// 대신 아래 fetch 처리에서 '한 번 본 자료'만 캐시한다.

self.addEventListener("install", e => {
  e.waitUntil(caches.open(VER).then(c => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener("activate", e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== VER).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener("fetch", e => {
  const url = new URL(e.request.url);
  if (e.request.method !== "GET") return;            // POST(백엔드)는 통과
  if (url.origin !== location.origin) return;        // 외부(카카오/Apps Script) 통과
  // data/json·audio: 네트워크 우선, 실패 시 캐시
  if (/\/data\/.*\.json$/.test(url.pathname) || /\/audio\//.test(url.pathname)) {
    e.respondWith(
      fetch(e.request).then(r => { const cp = r.clone(); caches.open(VER).then(c => c.put(e.request, cp)); return r; })
        .catch(() => caches.match(e.request))
    );
    return;
  }
  // 앱 셸: 캐시 우선
  e.respondWith(caches.match(e.request).then(r => r || fetch(e.request)));
});
