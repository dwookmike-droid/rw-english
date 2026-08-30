/* ===========================================================
 *  _http.mjs — notion-import / notion-archive 공용 통신부
 *
 *  의존성 0(Node 20 내장 fetch). 비밀값은 환경변수로만 받는다:
 *    NOTION_TOKEN               노션 internal integration (OPS-HUB 에 connect 필요)
 *    SUPABASE_SERVICE_ROLE_KEY  RLS 우회 키 — 이 스크립트와 Actions 비밀값 밖으로 못 나간다
 *
 *  노션은 초당 3요청 제한이 있다. 모든 노션 호출을 notionFetch 하나로 모아
 *  350ms 간격을 지키고, 429/5xx 는 Retry-After 만큼 물러났다가 3번까지 다시 간다.
 * =========================================================== */

import { NOTION_VERSION, SUPABASE_URL } from "./notion-map.mjs";

export function env(name) {
  const v = process.env[name];
  if (!v) { console.error(`환경변수 ${name} 가 없습니다. scripts/.env 를 확인하세요.`); process.exit(1); }
  return v;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let _lastNotion = 0;
export async function notionFetch(path, { method = "GET", body } = {}) {
  const wait = _lastNotion + 350 - Date.now();
  if (wait > 0) await sleep(wait);

  for (let attempt = 0; ; attempt++) {
    _lastNotion = Date.now();
    const res = await fetch("https://api.notion.com/v1" + path, {
      method,
      headers: {
        Authorization: `Bearer ${env("NOTION_TOKEN")}`,
        "Notion-Version": NOTION_VERSION,
        "Content-Type": "application/json",
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    if (res.ok) return res.json();
    if ((res.status === 429 || res.status >= 500) && attempt < 3) {
      const after = Number(res.headers.get("retry-after")) || 2 ** attempt;
      await sleep(after * 1000);
      continue;
    }
    throw new Error(`노션 ${method} ${path} → ${res.status} ${await res.text()}`);
  }
}

/** DB 전체를 100행씩 넘기며 다 읽는다. */
export async function notionQueryAll(dbId, filter) {
  const pages = [];
  let cursor;
  do {
    const r = await notionFetch(`/databases/${dbId}/query`, {
      method: "POST",
      body: { page_size: 100, ...(cursor ? { start_cursor: cursor } : {}), ...(filter ? { filter } : {}) },
    });
    pages.push(...r.results);
    cursor = r.has_more ? r.next_cursor : null;
  } while (cursor);
  return pages;
}

/** sb_id(number) 속성이 없으면 만든다. 두 번 돌려도 안전. */
export async function ensureSbIdProp(dbId) {
  const db = await notionFetch(`/databases/${dbId}`);
  if (db.properties && db.properties.sb_id) return false;
  await notionFetch(`/databases/${dbId}`, { method: "PATCH", body: { properties: { sb_id: { number: {} } } } });
  return true;
}

/* ── Supabase — PostgREST 를 service_role 로 직접 부른다 ────── */
export async function sbFetch(pathWithQuery, { method = "GET", body, prefer, range } = {}) {
  const key = env("SUPABASE_SERVICE_ROLE_KEY");
  const res = await fetch(`${SUPABASE_URL}/rest/v1/${pathWithQuery}`, {
    method,
    headers: {
      apikey: key,
      Authorization: `Bearer ${key}`,
      "Content-Type": "application/json",
      ...(prefer ? { Prefer: prefer } : {}),
      ...(range ? { Range: range, "Range-Unit": "items" } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!res.ok) throw new Error(`Supabase ${method} ${pathWithQuery} → ${res.status} ${await res.text()}`);
  const text = await res.text();                 // return=minimal 이면 201 이어도 본문이 없다
  return text ? JSON.parse(text) : null;
}

/** 표 전체 — PostgREST 는 한 번에 1000행까지라 Range 로 넘긴다. */
export async function sbGetAll(table, select, extraQuery = "") {
  const out = [];
  for (let from = 0; ; from += 1000) {
    const rows = await sbFetch(
      `${table}?select=${encodeURIComponent(select)}&order=id.asc${extraQuery}`,
      { range: `${from}-${from + 999}` }
    );
    out.push(...rows);
    if (rows.length < 1000) return out;
  }
}
