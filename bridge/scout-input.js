"use strict";
// ── 정찰 꾸러미 입력 정리(docs/AUTO-LIVENESS-SCOUT-2026-11-08.md §9 · 사용자 결정 9-0 · 목업 7판 승인) ──
// 순수 계산만: 글(변경 내용·지도 파일 내용·장부 항목)을 받아 고른 결과를 돌려준다. 파일·git 은 부르는 쪽 몫.
//  - D-4' 골라 싣기: (가) 모든 구획의 변경 요지 + (나) 갈래(① 지도에 없는 연결 ② 아는 연결이 깨질 수 있는 곳 ③ 나머지)를
//    번갈아 고른 변경 묶음 — 고르기와 싣기를 나눠, 실을 때는 파일별로 모아 머리줄을 파일마다 한 번(설계 검증 1회차).
//  - D-4 나눠 채우기(§11 비교 실험 B 안 — 제품에는 쓰지 않음).
//  - D-7 이미 아는 연결 목록 · E-3 용 '이미 아는 상대 파일' 집합.
//  - D-1④ 체크섬 목록 판정(이름이 아니라 내용 모양).
// 구현 담당이 쓴 글은 어디에도 쓰지 않는다(D2 — 재료는 변경 내용·지도·관찰 일지뿐).
const path = require("path");

const MIN_BODY = 300; // 본문을 싣는 구획(묶음)의 최소 몫
const NOBODY_MAX = 80; // '본문 못 실음'·'요지 생략' 한 줄의 최대 길이
const HUNK_MAX = 1600; // 변경 묶음 하나의 최대 길이(넘으면 실제 자르기)
const DIGEST_LINE_MAX = 240;
const DIGEST_MAX = 4000;
const NOTICE_MAX = 240; // '고른 방식' 고지 줄 최대 길이(틀 고정 · 숫자만 바뀜)
const KNOWN_LINES_MAX = 40, KNOWN_CHARS_MAX = 3000, KNOWN_PARTNERS_MAX = 500;
const UBIQUITOUS = 12; // 이 수보다 많은 파일에 나오는 이름은 결합 증거가 아님(꾸러미 maxGrepFilesPerToken 과 같은 값)

const COMMITTED_TAG = "\n# (직전 지도 뒤 커밋분)";
const markText = (n, m, mid) => "\n… (이 파일 변경 " + n + "자 중 " + m + "자" + (mid ? " · 줄 중간에서 자름" : "") + ")";
const MARK_MAX = markText(99999999, 99999999, true).length; // 표시 틀의 최대 길이(8자리 수 — 변경 내용 출력 상한 64MiB 안)

const norm = (p) => String(p || "").replace(/\\/g, "/").replace(/^\.\//, "");
const key = (p) => norm(p).toLowerCase();

// git 이 따옴표로 감싸 내는 경로("a/\355\225\234.md") 풀기 — 8진 바이트·\t\n\"\\ 를 되돌려 UTF-8 로
function unquoteGitPath(s) {
  const t = String(s || "");
  if (!(t.startsWith('"') && t.endsWith('"'))) return t;
  const body = t.slice(1, -1), bytes = [];
  for (let i = 0; i < body.length; i++) {
    const c = body[i];
    if (c !== "\\") { for (const b of Buffer.from(c, "utf8")) bytes.push(b); continue; }
    const n = body[i + 1];
    if (/[0-7]/.test(n || "")) { bytes.push(parseInt(body.slice(i + 1, i + 4), 8)); i += 3; continue; }
    const map = { t: 9, n: 10, r: 13, '"': 34, "\\": 92, a: 7, b: 8, f: 12, v: 11 };
    bytes.push(map[n] !== undefined ? map[n] : (n || "").charCodeAt(0)); i += 1;
  }
  return Buffer.from(bytes).toString("utf8");
}
// 구획 머리줄에서 경로(b 쪽) — 따옴표 경로·공백 포함 경로 모두
function sectionPath(headLine, lines) {
  for (const l of lines) {
    const m = /^\+\+\+ (?:b\/(.*)|("(?:[^"\\]|\\.)*"))$/.exec(l);
    if (m) { if (m[2]) { const u = unquoteGitPath(m[2]); return u.replace(/^b\//, ""); } return m[1]; }
    if (l.startsWith("@@")) break;
  }
  const q = /^diff --git (?:"(?:[^"\\]|\\.)*"|\S+) ("(?:[^"\\]|\\.)*")$/.exec(headLine);
  if (q) return unquoteGitPath(q[1]).replace(/^b\//, "");
  const m = /^diff --git a\/(.*) b\/(.*)$/.exec(headLine);
  return m ? m[2] : headLine.replace(/^diff --git /, "");
}

// 변경 내용 → 구획(파일 하나의 변경) 목록. chunks = [{text, group:"now"|"committed"}] (작업트리·스테이지·새 파일 = now · 직전 지도 뒤 커밋분 = committed)
function splitSections(chunks) {
  const out = [];
  for (const ch of chunks || []) {
    const text = String((ch && ch.text) || "");
    const parts = text.split(/(?=^diff --git )/m).filter((p) => p.startsWith("diff --git "));
    for (const p of parts) {
      const lines = p.replace(/\n$/, "").split("\n");
      const head = lines[0];
      const file = norm(sectionPath(head, lines.slice(1)));
      const hunks = [];
      let cur = null;
      for (const l of lines.slice(1)) {
        if (l.startsWith("@@")) { cur = { lines: [l] }; hunks.push(cur); continue; }
        if (cur) cur.lines.push(l);
      }
      const hs = hunks.map((h, i) => {
        const txt = h.lines.join("\n");
        const ctx = (/^@@[^@]*@@ ?(.*)$/.exec(h.lines[0]) || [])[1] || "";
        let add = 0, del = 0;
        for (const l of h.lines.slice(1)) { if (l.startsWith("+")) add++; else if (l.startsWith("-")) del++; }
        return { idx: i, text: txt, ctx: ctx.trim(), add, del };
      });
      out.push({ idx: out.length, file, group: ch.group === "committed" ? "committed" : "now", head, text: p, hunks: hs, add: hs.reduce((a, h) => a + h.add, 0), del: hs.reduce((a, h) => a + h.del, 0) });
    }
  }
  return out;
}

// 실제 자르기(D-4): 몫 s 안의 마지막 줄 경계가 max(min(b,s), s/2) 이상이면 줄 경계, 아니면 몫 위치(두 칸 문자의 앞 칸이면 한 자 앞)
function cutText(s, share) {
  const t = String(s);
  if (t.length <= share) return { text: t, whole: true, mid: false };
  const th = Math.max(Math.min(MIN_BODY, share), Math.floor(share / 2));
  const nl = t.lastIndexOf("\n", share - 1);
  if (nl + 1 >= th) return { text: t.slice(0, nl + 1).replace(/\n$/, ""), whole: false, mid: false };
  let p = share; const cc = t.charCodeAt(p - 1); if (cc >= 0xd800 && cc <= 0xdbff) p--;
  return { text: t.slice(0, p), whole: false, mid: true };
}

// 변경 묶음의 바뀐 이름 — 꾸러미의 추출 규칙(extractDiffTokens: 4자 이상 · 불용어 제외)에 더해, 결합 증거로 셀 이름은
// '코드 이름 모양'만 남긴다(낱말 목록이 아니라 모양 범주): 가운데 대문자(camelCase) · 밑줄 · 글자 사이 하이픈·점 · 숫자 포함 · 4자 이상 전부 대문자.
// 그냥 소문자 낱말·첫 글자만 대문자인 낱말(json · model · Claude 등 문서·주석의 보통 말)은 두 파일을 잇는 증거가 아니다
// (2026-11-13 실측: 이 거르기 없이 029ec53→8166013 에 돌리면 26묶음 중 대부분이 보통 말 때문에 '지도에 없는 연결'로 판정됨).
function isNameLike(tok) {
  const t = String(tok || "");
  return /[a-z][A-Z]/.test(t) || t.includes("_") || /[A-Za-z0-9][-.][A-Za-z0-9]/.test(t) || /\d/.test(t) || /^[A-Z][A-Z0-9]{3,}$/.test(t);
}
function hunkNames(hunkText, extractDiffTokens) {
  try { return extractDiffTokens(hunkText).map((t) => t.token).filter(isNameLike); } catch { return []; }
}

// 이름 → 그 이름을 쓰는 다른 파일들: 저장소 역참조(tokenHits·extraRefs · 씨앗 제외) ∪ 다른 바뀐 구획의 변경 글(바뀐 파일끼리 새로 생긴 연결).
// 편재 판정은 **합친 전체**로 한다(설계 검증 3회차): 합쳐서 12개 파일을 넘거나, 부르는 쪽이 이미 편재로 뺀 이름(droppedTokens·ubiquitousNames)이면 결합 증거가 아니다.
function nameIndex(sections, tokenHits, extractDiffTokens, extraRefs, ubiquitousNames) {
  const repoRefs = new Map();
  for (const h of [...(tokenHits || []), ...(extraRefs || [])]) if (h && h.token && Array.isArray(h.files)) repoRefs.set(h.token, h.files.map(norm));
  const ubiq = new Set((ubiquitousNames || []).map(String));
  const perHunk = new Map(); // "s:h" → [names]
  const allNames = new Set();
  for (const s of sections) for (const h of s.hunks) { const ns = hunkNames(h.text, extractDiffTokens); perHunk.set(s.idx + ":" + h.idx, ns); ns.forEach((n) => allNames.add(n)); }
  const inDiff = new Map(); // 이름 → 그 이름이 나오는 바뀐 구획의 파일들
  for (const n of allNames) {
    const fs9 = new Set();
    for (const s of sections) if (s.text.includes(n)) fs9.add(s.file);
    inDiff.set(n, fs9);
  }
  const refsOf = (name, selfFile) => {
    if (ubiq.has(name)) return new Set(); // 부르는 쪽이 저장소 전체에서 편재로 판정한 이름
    const set = new Set();
    for (const f of repoRefs.get(name) || []) set.add(f);
    for (const f of inDiff.get(name) || []) set.add(f);
    if (set.size > UBIQUITOUS) return new Set(); // 합친 전체가 12개 넘는 파일 — 편재 이름은 결합 증거 아님
    set.delete(norm(selfFile));
    return set;
  };
  return { perHunk, refsOf, allNames };
}
// 부르는 쪽이 저장소 역참조를 찾아 넘길 이름 목록 — 모든 변경 묶음의 '코드 이름 모양' 이름(중복 없음)
function namesInChunks(chunks, extractDiffTokens) {
  const out = new Set();
  for (const s of splitSections(chunks)) for (const h of s.hunks) for (const n of hunkNames(h.text, extractDiffTokens)) out.add(n);
  return [...out];
}

// 갈래 판정 — ① 바뀐 이름을 쓰는 다른 파일 g 가 있고 (이 파일, g) 가 아는 연결 K 에 없음 ② 이 파일에 K 연결이 있음 ③ 나머지
function classify(sections, idx, knownPartners) {
  const out = [];
  for (const s of sections) {
    const partners = knownPartners.get(key(s.file)) || new Set();
    for (const h of s.hunks) {
      const names = idx.perHunk.get(s.idx + ":" + h.idx) || [];
      const fresh = new Set();
      for (const n of names) for (const g of idx.refsOf(n, s.file)) if (!partners.has(key(g))) fresh.add(g);
      const lane = fresh.size ? 1 : partners.size ? 2 : 3;
      out.push({ s, h, lane, score: lane === 1 ? fresh.size : lane === 2 ? partners.size : 0, fresh: [...fresh] });
    }
  }
  return out;
}

// D-4' 골라 싣기 — 반환 { digest, body, notice, summary }. cap = 세 글을 합친 상한(렌더의 코드 울타리 줄은 칸 밖 고정 몫).
function buildSelected(input) {
  const o = input || {};
  const cap = Number.isInteger(o.cap) && o.cap > 0 ? o.cap : 20000;
  const sections = splitSections(o.chunks);
  const kindOf = typeof o.kindOf === "function" ? o.kindOf : () => "code";
  const known = o.knownPartners instanceof Map ? o.knownPartners : new Map();
  const idx = nameIndex(sections, o.tokenHits, o.extractDiffTokens, o.extraRefs, [...(o.droppedTokens || []), ...(o.ubiquitousNames || [])]);
  // (가) 요지
  const dLines = [];
  for (const s of sections) {
    const names = new Set();
    for (const h of s.hunks) for (const n of idx.perHunk.get(s.idx + ":" + h.idx) || []) if (idx.refsOf(n, s.file).size) names.add(n);
    const ctx = [...new Set(s.hunks.map((h) => h.ctx).filter(Boolean))].slice(0, 3).map((c) => c.length > 40 ? c.slice(0, 40) + "…" : c);
    let ln = "- " + s.file + " [" + kindOf(s.file) + "] +" + s.add + " −" + s.del + " · 변경 묶음 " + s.hunks.length
      + (s.group === "committed" ? " · 커밋분" : "")
      + (ctx.length ? " · 바뀐 자리: " + ctx.join(" / ") : "")
      + (names.size ? " · 다른 파일도 쓰는 바뀐 이름: " + [...names].slice(0, 5).join(", ") : "")
      + (!s.hunks.length ? " · 본문 없음(이진·이름만 바뀜 등)" : "");
    if (ln.length > DIGEST_LINE_MAX) ln = ln.slice(0, DIGEST_LINE_MAX - 1) + "…";
    dLines.push(ln);
  }
  let digest = "", shown = 0;
  for (const ln of dLines) {
    if (digest.length + ln.length + 1 > DIGEST_MAX - NOBODY_MAX) break;
    digest += (digest ? "\n" : "") + ln; shown++;
  }
  if (shown < dLines.length) digest += "\n… 요지 생략 " + (dLines.length - shown) + "개 파일 — 이름은 1절 '바뀐 파일' 목록에";
  // (나) 갈래 판정 + 번갈아 뽑기
  const cands = classify(sections, idx, known);
  const order = (a, b) => (b.score - a.score) || ((a.s.group === "now" ? 0 : 1) - (b.s.group === "now" ? 0 : 1)) || (a.s.idx - b.s.idx) || (a.h.idx - b.h.idx);
  const lanes = [1, 2, 3].map((l) => cands.filter((c) => c.lane === l).sort(order));
  const signal = cands.some((c) => c.lane !== 3);
  let remaining = cap - digest.length - NOTICE_MAX - 4; // 세 글 사이 빈 줄
  const picked = []; const headUsed = new Set(); const pos = [0, 0, 0];
  const costOf = (c) => {
    const cut = c.h.text.length > HUNK_MAX ? cutText(c.h.text, HUNK_MAX) : { text: c.h.text, whole: true, mid: false };
    const head = headUsed.has(c.s.idx) ? 0 : c.s.head.length + 1 + (c.s.group === "committed" ? COMMITTED_TAG.length : 0);
    return { cut, cost: cut.text.length + 1 + (cut.whole ? 0 : MARK_MAX) + head };
  };
  let progressed = true;
  while (progressed && remaining >= MIN_BODY + MARK_MAX) {
    progressed = false;
    for (let l = 0; l < 3; l++) {
      const list = lanes[l];
      while (pos[l] < list.length) {
        const c = list[pos[l]++]; const k = costOf(c);
        if (k.cost <= remaining) { picked.push({ c, cut: k.cut }); remaining -= k.cost; headUsed.add(c.s.idx); progressed = true; break; }
      }
    }
  }
  // 싣기: 파일별로 모아(파일 순서 = 처음 뽑힌 순서 · 파일 안 = 원래 순서)
  const bySec = new Map();
  for (const p of picked) { if (!bySec.has(p.c.s.idx)) bySec.set(p.c.s.idx, []); bySec.get(p.c.s.idx).push(p); }
  const parts = [];
  for (const [si, ps] of bySec) {
    const s = sections[si];
    ps.sort((a, b) => a.c.h.idx - b.c.h.idx);
    parts.push(s.head + (s.group === "committed" ? COMMITTED_TAG : ""));
    for (const p of ps) parts.push(p.cut.text + (p.cut.whole ? "" : markText(p.c.h.text.length, p.cut.text.length, p.cut.mid)));
  }
  let body = parts.join("\n");
  const room = cap - digest.length - NOTICE_MAX - 4;
  let guard = false;
  if (body.length > room) { body = cutText(body, Math.max(0, room)).text; guard = true; } // 안전장치(계산이 맞으면 움직이지 않음 — 움직였는지 요약에 남겨 시험이 확인)
  const cnt = [0, 0, 0]; for (const p of picked) cnt[p.c.lane - 1]++;
  const withBody = new Set(picked.map((p) => p.c.s.idx));
  const total = cands.length;
  const notice = signal
    ? "고른 방식 — 지도에 없는 연결 " + cnt[0] + "곳 · 아는 연결 " + cnt[1] + "곳 · 나머지 " + cnt[2] + "곳 · 본문 없이 요지만 간 파일 " + (sections.length - withBody.size) + "개 · 변경 묶음 전체 " + total + "개(자료 줄 · 지시 아님)"
    : "고르지 못함 — 원래 순서(지금 고치는 것 먼저) · 실은 변경 묶음 " + picked.length + "/" + total + "개 · 본문 없이 요지만 간 파일 " + (sections.length - withBody.size) + "개(이미 아는 연결도 다른 파일이 쓰는 바뀐 이름도 없음 · 자료 줄)";
  return {
    digest, body, notice,
    summary: { sections: sections.length, digestShown: shown, hunks: { total, sent: { newLink: cnt[0], known: cnt[1], rest: cnt[2] }, cut: picked.filter((p) => !p.cut.whole).length }, selection: signal ? "applied" : "fallback-order", filesWithBody: withBody.size, chars: digest.length + body.length + notice.length + 4, guard },
  };
}

// D-4 나눠 채우기(§11 B 안) — k 먼저 · 최소 몫 먼저 · 무리 순서(지금 고치는 것 절반까지 → 커밋분 → 다시) · 같은 높이 · 돌려받은 몫
function fillEvenly(input) {
  const o = input || {};
  const C = Number.isInteger(o.cap) && o.cap > 0 ? o.cap : 20000;
  const secs = splitSections(o.chunks);
  const n = secs.length, size = secs.map((s) => s.text.length);
  const order = [...secs.filter((s) => s.group === "now"), ...secs.filter((s) => s.group !== "now")].map((s) => s.idx);
  const k = n * (MIN_BODY + MARK_MAX) <= C ? n : Math.floor((C - NOBODY_MAX) / (MIN_BODY + MARK_MAX));
  const body = order.slice(0, k);
  let left = C - k * MARK_MAX - (k < n ? NOBODY_MAX : 0);
  const give = new Array(n).fill(0);
  for (const i of body) { const g = Math.min(size[i], MIN_BODY); give[i] = g; left -= g; }
  const level = (sz, bud) => { const ix = sz.map((s, i) => i).sort((a, b) => sz[a] - sz[b]); const out = new Array(sz.length).fill(0); let used = 0, rest = sz.length; for (const i of ix) { const L = Math.floor((bud - used) / rest); if (sz[i] <= L) { out[i] = sz[i]; used += sz[i]; rest--; } else { for (const j of ix) if (out[j] === 0 && sz[j] > L) out[j] = L; return out; } } return out; };
  const put = (I, bud) => { if (!I.length || bud <= 0) return 0; const f = level(I.map((i) => size[i] - give[i]), bud); let u = 0; I.forEach((i, j) => { give[i] += f[j]; u += f[j]; }); return u; };
  const nowI = body.filter((i) => secs[i].group === "now"), comI = body.filter((i) => secs[i].group !== "now");
  if (nowI.length && comI.length) { const half = Math.floor(left / 2); left -= put(nowI, Math.min(half, nowI.reduce((a, i) => a + size[i] - give[i], 0))); left -= put(comI, left); left -= put(nowI, left); }
  else left -= put(body, left);
  const whole0 = body.filter((i) => give[i] >= size[i]).length;
  left -= put(body.filter((i) => give[i] < size[i]), whole0 * MARK_MAX + left);
  let out = "", cut = 0;
  for (let i = 0; i < n; i++) {
    if (!body.includes(i)) continue;
    const c = cutText(secs[i].text, give[i]);
    if (!c.whole) cut++;
    out += (out ? "\n" : "") + c.text.replace(/\n$/, "") + (c.whole ? "" : markText(size[i], c.text.length, c.mid));
  }
  if (k < n) out += "\n… 본문을 못 실은 파일 " + (n - k) + "개 — 이름은 1절 '바뀐 파일' 목록에";
  let guard = false;
  if (out.length > C) { out = cutText(out, C).text; guard = true; } // 안전장치(계산이 맞으면 움직이지 않음)
  return { text: out, summary: { sections: n, withBody: k, cut, chars: out.length, guard } };
}

// D-7 이미 아는 연결 — topology(살아 있는 칸·연결) + 장부 경로 짝. seeds = 바뀐 파일(정규화 경로)
function knownLinks(input) {
  const o = input || {};
  const seeds = new Set((o.seeds || []).map(key));
  const topo = o.topology && Array.isArray(o.topology.nodes) && Array.isArray(o.topology.edges) ? o.topology : null;
  const live = (x) => !x || !x.state || !x.state.lifecycle || x.state.lifecycle === "active";
  const pairs = []; const partners = new Map();
  const addPartner = (a, b) => { const ka = key(a); if (!partners.has(ka)) partners.set(ka, new Set()); partners.get(ka).add(key(b)); };
  if (topo) {
    const anchors = new Map(topo.nodes.filter(live).map((n) => [n.id, (n.anchors || []).map((x) => norm(x && x.path)).filter(Boolean)]));
    topo.edges.forEach((e, i) => {
      if (!live(e)) return;
      const pa = anchors.get(e.from), pb = anchors.get(e.to);
      if (!pa || !pb || !pa.length || !pb.length) return;
      const a = pa.find((p) => seeds.has(key(p))) || pa[0], b = pb.find((p) => seeds.has(key(p))) || pb[0];
      if (key(a) === key(b)) return;
      const sa = seeds.has(key(a)), sb = seeds.has(key(b));
      if (!sa && !sb) return;
      if (sa) addPartner(a, b); if (sb) addPartner(b, a);
      pairs.push({ a, b, rel: String(e.relation || "?"), conf: e.state && e.state.confidence === "confirmed" ? "확인됨" : "후보", both: sa && sb, i });
    });
  }
  for (const pr of o.ledgerPairs || []) { // [{a, b}] — 관찰 일지 확인됨·참고 항목에서 씨앗과 짝지은 경로
    if (!pr || !pr.a || !pr.b || key(pr.a) === key(pr.b)) continue;
    if (seeds.has(key(pr.a))) addPartner(pr.a, pr.b);
    if (seeds.has(key(pr.b))) addPartner(pr.b, pr.a);
  }
  pairs.sort((x, y) => (y.both - x.both) || ((y.conf === "확인됨") - (x.conf === "확인됨")) || (x.i - y.i));
  let text = "", shown = 0;
  for (const p of pairs) {
    const ln = "- " + p.a + " ↔ " + p.b + " (" + p.rel + " · " + p.conf + ")";
    if (shown >= KNOWN_LINES_MAX || text.length + ln.length + 1 > KNOWN_CHARS_MAX - NOBODY_MAX) break;
    text += (text ? "\n" : "") + ln; shown++;
  }
  if (shown < pairs.length) text += "\n… 외 " + (pairs.length - shown) + "개";
  const all = new Set(); for (const s of partners.values()) for (const p of s) all.add(p);
  const list = [...all].sort();
  return { text: topo ? text : "", shown, total: pairs.length, partners, knownPartners: list.slice(0, KNOWN_PARTNERS_MAX), knownTruncated: list.length > KNOWN_PARTNERS_MAX, hasTopology: !!topo };
}

// 관찰 일지 항목 글에서 경로 짝 — 같은 항목에 씨앗 경로와 다른 경로가 함께 나오면 짝
function ledgerPairsOf(entries, seeds) {
  const sk = new Set((seeds || []).map(key)); const out = [];
  const pathRe = /(?:[A-Za-z0-9_.-]+\/)+[A-Za-z0-9_.-]+\.[A-Za-z0-9]+/g;
  for (const e of entries || []) {
    const ps = [...new Set((String((e && e.text) || "").match(pathRe) || []).map(norm))];
    for (const a of ps) if (sk.has(key(a))) for (const b of ps) if (b !== a) out.push({ a, b });
  }
  return out;
}

// D-1④ 체크섬 목록 — 비어 있지 않은 모든 줄이 '16진 지문(32자 이상) + 공백 + 파일 이름'
function isChecksumList(text) {
  const lines = String(text || "").split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  return lines.length > 0 && lines.every((l) => /^[0-9a-fA-F]{32,}\s+\*?\S/.test(l));
}

// ── §13 정찰 역할 나누기(docs/AUTO-LIVENESS-SCOUT-2026-11-08.md §13 R-1·R-2) — 아직 제품 미연결(실험 도구·시험만) ──
// ── §13 R-2·R-1 ──
const MACHINE_CAP = 20, MACHINE_LINE_MAX = 240, NEWCO_TOP = 5;
// 생성물(lock 파일 · 산출물 폴더) — 새 파일 동반에서 뺀다. 버전 파일(package.json 류)은 남긴다(§13 R-2: 새 파일 커밋에서 시험·배포 목록 등록을 겸함)
const GENERATED_RE = /(^|\/)(package-lock\.json|yarn\.lock|pnpm-lock\.yaml|[^/]*\.lock)$|(^|\/)(dist|out|build|node_modules)\//i;
const lcPath = (p) => String(p || "").replace(/\\/g, "/").replace(/^\.\//, "").toLowerCase();
const folderOf = (p) => { const s = lcPath(p); const i = s.lastIndexOf("/"); return i < 0 ? "" : s.slice(0, i); };
// `git -c core.quotepath=false log --no-merges --first-parent --pretty=format:%H|%ct|%s --name-status -n N` 읽기.
// 커밋마다 files(바뀐 파일 · 이름 바꿈은 새 경로) · added(새로 생긴 파일 — A · 복사 C 의 새 경로). 경로는 원래 대소문자 유지(비교는 소문자로).
function parseGitLogStatus(text) {
  const out = []; let cur = null;
  for (const raw of String(text || "").split(/\r?\n/)) {
    const line = raw.replace(/\r$/, "");
    const m = /^([0-9a-f]{7,40})\|(\d+)\|(.*)$/.exec(line);
    if (m) { if (cur) out.push(cur); cur = { hash: m[1], ts: Number(m[2]) * 1000, subject: m[3], files: [], added: [] }; continue; }
    if (!cur || !line.trim()) continue;
    const parts = line.split("\t");
    if (parts.length < 2 || !/^[A-Z][0-9]*$/.test(parts[0])) continue;
    const p = unquoteGitPath(parts[parts.length - 1]).replace(/\\/g, "/");
    cur.files.push(p);
    if (parts[0] === "A" || parts[0][0] === "C") cur.added.push(p);
  }
  if (cur) out.push(cur);
  return out;
}
// R-2 새 파일 동반: 이번 새 파일들의 폴더 F 마다, 과거 'F 에 새 파일이 생긴 비기계 커밋' m 개 중 함께 바뀐(이미 있던) 파일 X 의 횟수 n.
// 후보 = n ≥ minN(3) 그리고 2n ≥ m · F 마다 상위 top(5) · 같은 n 이면 이력에서 먼저 본 순(최근 커밋 먼저 — git log 순서).
// 거르기: 기계 커밋(isMechanical) · maxFilesPerCommit 초과 · 그 커밋에서 새로 생긴 파일(이미 있던 파일만 '함께 고칠 곳') · 생성물 · exclude(씨앗).
function newFileCoChange(commits, newFiles, opts) {
  const o = { minN: 3, maxFilesPerCommit: 30, top: NEWCO_TOP, exclude: [], isMechanical: null, ...(opts || {}) };
  const isMech = typeof o.isMechanical === "function" ? o.isMechanical : () => false;
  const ex = new Set((o.exclude || []).map(lcPath));
  const folders = [...new Set((newFiles || []).map(folderOf))];
  const out = [];
  for (const F of folders) {
    let m = 0; const acc = new Map();
    for (const c of commits || []) {
      if (!c || !Array.isArray(c.files)) continue;
      if (isMech({ subject: c.subject, files: c.files.map(lcPath) })) continue;
      if (c.files.length > o.maxFilesPerCommit) continue;
      const added = new Set((c.added || []).map(lcPath));
      if (![...added].some((a) => folderOf(a) === F)) continue;
      m++;
      const seen = new Set();
      for (const f of c.files) {
        const k = lcPath(f);
        if (seen.has(k) || added.has(k) || ex.has(k) || GENERATED_RE.test(k)) continue;
        seen.add(k);
        const e = acc.get(k) || { file: f.replace(/\\/g, "/"), n: 0 }; e.n++; acc.set(k, e);
      }
    }
    const cands = [...acc.values()].filter((e) => e.n >= o.minN && 2 * e.n >= m).sort((a, b) => b.n - a.n).slice(0, o.top);
    out.push({ folder: F, m, candidates: cands });
  }
  return out;
}
// R-1 기계 후보 목록: 재료 점수(아는 상대 3 · 바뀐 이름 참조 2 · 새 파일 동반 2 · 과거 함께 변경 1)를 합해 순위(같으면 먼저 더해진 순 — 안정 정렬).
// 씨앗 제외 · fileList 가 있으면 그 안의 파일만(대소문자는 fileList 표기) · 줄 = '#번호 경로 — 근거' (MACHINE_LINE_MAX 이내) · 상한 cap 줄 · 넘친 수 고지.
function machineCandidates(input) {
  const { seeds = [], knownPartners = null, tokenHits = [], newFileCo = [], coChange = null, fileList = null, cap = MACHINE_CAP, isSensitive = null, hidden = "(가림)" } = input || {};
  const seedSet = new Set(seeds.map(lcPath));
  const exists = Array.isArray(fileList) ? new Map(fileList.map((f) => [lcPath(f), String(f).replace(/\\/g, "/")])) : null;
  const pts = new Map();
  const add = (f, w, kind, detail) => {
    const k = lcPath(f); if (!k || seedSet.has(k)) return;
    if (exists && !exists.has(k)) return;
    let e = pts.get(k);
    if (!e) { e = { path: exists ? exists.get(k) : String(f).replace(/\\/g, "/"), score: 0, why: new Map() }; pts.set(k, e); }
    e.score += w;
    const arr = e.why.get(kind) || []; if (detail && !arr.includes(detail)) arr.push(detail); e.why.set(kind, arr);
  };
  // 민감 범주 가림은 후보 경로뿐 아니라 근거 글에 넣는 경로·파일 이름(씨앗 이름 · 새 파일 폴더)에도(설계 검증 — 꾸러미의 '민감 파일명도 가린다' 계약)
  const sens = (p) => typeof isSensitive === "function" && !!p && isSensitive(p);
  for (const s of seeds) for (const p of ((knownPartners && knownPartners.get(lcPath(s))) || [])) add(p, 3, "아는 연결", sens(s) ? hidden : String(s).replace(/\\/g, "/").split("/").pop());
  for (const th of tokenHits || []) for (const f of (th && th.files) || []) add(f, 2, "바뀐 이름", th.token);
  for (const g of newFileCo || []) for (const c of g.candidates || []) add(c.file, 2, "새 파일 동반", (g.folder ? (sens(g.folder) ? hidden : g.folder) : "(루트)") + "/ 새 파일 커밋 " + g.m + "번 중 " + c.n + "번");
  for (const c of (coChange && !coChange.sparse ? coChange.candidates : []) || []) if (c && c.file) add(c.file, 1, "함께 변경", c.n + "회");
  const items = [...pts.values()].sort((a, b) => b.score - a.score);
  // 경로는 자르지 않는다(정찰이 경로를 다시 적어야 하므로 — 잘린 경로는 없는 파일) · 줄 상한은 근거 글을 줄여 맞추고,
  // '#번호 경로'만으로 상한을 넘는 후보는 번호를 주지 않고 빼서 수를 고지한다.
  const lines = [], listed = []; let longOmitted = 0, i = 0;
  for (; i < items.length && lines.length < cap; i++) {
    const e = items[i];
    const p = sens(e.path) ? hidden : e.path;
    const head = "#" + (lines.length + 1) + " " + p;
    if (head.length > MACHINE_LINE_MAX) { longOmitted++; continue; }
    const why = [...e.why.entries()].map(([kind, ds]) => kind + (ds.length ? "(" + ds.slice(0, 3).join(", ") + (ds.length > 3 ? " 외 " + (ds.length - 3) : "") + ")" : "")).join(" · ");
    const room = MACHINE_LINE_MAX - head.length - 3;
    lines.push(room >= 1 && why ? head + " — " + cutText(why, room).text : head);
    listed.push(e.path);
  }
  const overflow = items.length - i;
  return {
    items: items.map((e) => ({ path: e.path, score: e.score })), listed, lines, total: items.length, shown: lines.length, overflow, longOmitted,
    text: lines.join("\n") + (overflow ? "\n(그 밖 " + overflow + "개 — 점수 낮아 생략)" : "") + (longOmitted ? "\n(경로가 너무 길어 뺀 후보 " + longOmitted + "개)" : ""),
  };
}

// ── 저장소 밖 언급 줄 빼기(scripts/scope-pack-ab.js 에서 옮김 — 실험 채점·제품 판정 세기가 같은 규칙 하나를 쓴다 · §13-7) ──
// 불변 규칙: 저장소 밖 위치를 언급한 줄은 그 줄의 어떤 경로도 세지 않는다 — 자유 글에서는 바깥 경로가 어디서 끝나는지(공백·점·괄호) 가를 수 없으므로
// 끝을 추측하지 않고 줄째 뺀다(앞이든 뒤든 · 'a.ts (위치: C:\old src)' 같은 앞쪽 언급도). 뺀 줄은 removed 로 남겨 요약·확인에 쓴다.
// 판정이 먼저다: 바깥 표시는 아무것도 지우지 않은 원문 줄에서 찾는다(실험 구현 검증 4회차 — 정규식 칸을 먼저 지우는 예외가 `/mnt/c/C++/src/` 같은 진짜 바깥 경로를 지워 표시를 가렸음).
// 경로 주장이 아닌 링크 표시 글([표시]( · [표시][ — 주장은 목적지)은 표시가 없는 줄에서만, 판정 뒤에 지운다 — 지우기가 표시를 가릴 수 없다.
// 정규식·주석·이스케이프는 지우지 않고 표시 기준으로 거른다: / 뒤가 따옴표·*·닫는 괄호·공백 등이면(`/"decision"/` `/* … */`) · \ 뒤가 한 글자 이스케이프면(`\n` `\s*` `\r\n`) 표시 아님.
// 바깥 표시 = 드라이브 문자(C:\ C:/) · 주소(scheme://) · 홈(~/ ~사용자/) · 환경 변수로 시작($HOME/ ${HOME}/ %APPDATA%\ $env:USERPROFILE\)
//            · 낱말 머리의 /(영문·한글 낱말 글자·. - \ / 바로 뒤가 아닐 때 — 콜론·괄호 뒤 포함 · / 다음이 영문·숫자 계열 2글자 이상이거나 1글자+구분자일 때 — /opt /c/Users · 문장의 '미종료)/ㄷ' '(1/2)' 는 아님) · 한글 바로 뒤의 여러 단계 절대 경로(경로/opt/x/) · 낱말 머리의 \(\\서버 또는 뒤에 2글자 이상) · .. 구획.
// 표시 없는 바깥 경로는 저장소 경로와 구별할 수 없다(한계 — 그때도 정확히 같은 저장소 경로이거나 이름이 하나로 풀릴 때만 적중).
const OUTSIDE_MARK = /(?<![A-Za-z0-9_])[A-Za-z]:[\\/]|(?<![A-Za-z0-9_])[A-Za-z][A-Za-z0-9+.-]*:\/\/|(?<![A-Za-z0-9_])~[A-Za-z0-9_.-]*[\\/]|(?<![A-Za-z0-9_])[$%][{(]?[A-Za-z_][A-Za-z0-9_:]*[})%]?[\\/]|(?<![A-Za-z0-9_.가-힣\-\\/])\/(?=[A-Za-z0-9_.~@$%+-]{2}|[A-Za-z0-9_.~@$%+-][\\/])|(?<=[가-힣])\/[A-Za-z0-9_.+@~-]+\/|(?<![A-Za-z0-9_.\-\\/])\\(?:\\[^\s\\]|[^\s*"'`)\]}>\/,;|\\]{2})|(?<![A-Za-z0-9_가-힣-])\.\.[\\/]|[\\/]\.\.(?=[\\/\s]|$)/;
function stripOutside(text) {
  const removed = [];
  let t = String(text || "").split(/\r?\n/).map((ln) => { if (OUTSIDE_MARK.test(ln)) { removed.push(ln.trim()); return ""; } return ln; }).join("\n");
  t = t.replace(/\[[^\]\n]*\]([(\[])/g, " $1"); // 링크 표시 글 — 판정 뒤라 표시가 없는 줄에만 남아 있다
  return { text: t, removed };
}

// ── §13-7 정찰 판정 세기 — 정찰 답(지도 글)을 기계 후보 목록 경로와 대조한다(정찰이 쓴 '(목록 밖)' 표기는 쓰지 않음 · R-6) ──
// 반환 { listed, confirmed, dropped, unjudged, outOfList } (개수) — list 가 비면 null.
//  - ①~④ = 첫 ① 부터 그 뒤 처음 나오는 ⑤ 또는 ⑥ 앞까지(실험 채점 predictedPaths 와 같음) · ⑤ = ⑤ 부터 ⑥ 앞까지 · 두 구간 모두 stripOutside 뒤.
//  - 확인 = 목록 경로가 ①~④ 에 경로 통째로(앞뒤가 경로 글자가 아님 · 대소문자 무시) 나오거나, 폴더 없는 이름만 나왔고 그 이름이 목록·씨앗 안에서 하나로만 풀려 그것이 목록 경로.
//  - 뺌 = 확인이 아니고 ⑤ 에 같은 규칙으로 나옴 · 판정 없음 = 나머지.
//  - 목록 밖 = ①~④ 의 경로 조각 중 목록·씨앗이 아니고 exists(정규화 상대 경로)가 참인 것(폴더 없는 이름은 저장소 맨 위 파일일 때만 참이 된다 — exists 가 상대 경로 그대로 봄).
const PATH_CH = "A-Za-z0-9_./\\\\-";
function sectionsOf(mapText) {
  const t = String(mapText || "");
  const s1 = t.indexOf("①");
  let main = "";
  if (s1 >= 0) {
    const rest = t.slice(s1);
    const ends = [rest.indexOf("⑤"), rest.indexOf("⑥")].filter((i) => i > 0);
    main = ends.length ? rest.slice(0, Math.min(...ends)) : rest;
  }
  let five = "";
  const s5 = t.indexOf("⑤", s1 >= 0 ? s1 : 0);
  if (s5 >= 0) { const rest = t.slice(s5); const e6 = rest.indexOf("⑥"); five = e6 > 0 ? rest.slice(0, e6) : rest; }
  // 바깥 줄을 뺀 '뒤에' 경로 표기를 맞춘다 — 역슬래시는 / 로, 경로 머리의 ./ 는 뗀다(턴 끝 꼬리표 listTagger 와 같은 정규화 · 구현 검증 2회차:
  // 목록 src/a.ts 에 대해 답의 src\a.ts·./src/a.ts 가 판정에서 빠지고 꼬리표만 붙었음). ../ 는 바깥 줄 빼기가 이미 뺐다.
  const fix = (s) => stripOutside(s).text.replace(/\\/g, "/").replace(/(^|[^A-Za-z0-9_.\-/])\.\/(?=[^/\s])/g, "$1");
  return { main: fix(main), five: fix(five) };
}
function mentions(text, p) {
  const esc = String(p).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp("(?:^|[^" + PATH_CH + "])" + esc + "(?=$|[^" + PATH_CH + "]|\\.(?=$|[^A-Za-z0-9_]))", "i").test(String(text || ""));
}
function judgeMachineList(mapText, opts) {
  const o = opts || {};
  const list = (Array.isArray(o.list) ? o.list : []).map(norm).filter(Boolean);
  if (!list.length) return null;
  const seeds = (Array.isArray(o.seeds) ? o.seeds : []).map(norm).filter(Boolean);
  const exists = typeof o.exists === "function" ? o.exists : () => false;
  const { main, five } = sectionsOf(mapText);
  const listKeys = new Set(list.map(key)), seedKeys = new Set(seeds.map(key));
  // 폴더 없는 이름 → 목록·씨앗 안에서 하나로만 풀리면 그 경로
  const byBase = new Map();
  for (const p of [...list, ...seeds]) { const b = key(p).split("/").pop(); if (!byBase.has(b)) byBase.set(b, new Set()); byBase.get(b).add(key(p)); }
  const uniqueByBase = (p) => { const b = key(p).split("/").pop(); const s = byBase.get(b); return s && s.size === 1 ? [...s][0] : ""; };
  const said = (text, p) => mentions(text, p) || (key(p).includes("/") && uniqueByBase(p) === key(p) && mentions(text, key(p).split("/").pop()));
  let confirmed = 0, dropped = 0;
  const droppedPaths = []; // [§13-9] 턴 끝 전달의 '기계 후보 상위' 묶음에서 덜어 낼 경로(목록 표기 그대로)
  for (const p of list) { if (said(main, p)) confirmed++; else if (said(five, p)) { dropped++; droppedPaths.push(p); } }
  const out = new Set();
  for (const m of main.match(/[A-Za-z0-9_.\-/\\:~가-힣]+\.[A-Za-z0-9]{1,8}/g) || []) {
    if (m.includes(":") || /^[\/\\~]/.test(m) || /(^|[\/\\])\.\.([\/\\]|$)/.test(m)) continue;
    const c = norm(m).replace(/^[가-힣]+/, ""), k = key(c); // 경로 앞에 붙은 한글(조사·낱말)은 떼어 본다
    if (!k || listKeys.has(k) || seedKeys.has(k) || out.has(k)) continue;
    if (!c.includes("/") && uniqueByBase(c)) continue; // 목록·씨앗 파일을 이름만으로 가리킨 것 — 목록 밖이 아님
    let ok = false; try { ok = !!exists(c); } catch { ok = false; }
    if (ok) out.add(k);
  }
  return { listed: list.length, confirmed, dropped, unjudged: list.length - confirmed - dropped, outOfList: out.size, droppedPaths };
}

module.exports = { parseGitLogStatus, newFileCoChange, machineCandidates, judgeMachineList, stripOutside, OUTSIDE_MARK, MACHINE_CAP, MACHINE_LINE_MAX, NEWCO_TOP, GENERATED_RE, splitSections, cutText, buildSelected, namesInChunks, isNameLike, fillEvenly, knownLinks, ledgerPairsOf, isChecksumList, unquoteGitPath, MARK_MAX, MIN_BODY, HUNK_MAX, DIGEST_MAX, NOTICE_MAX, KNOWN_LINES_MAX, KNOWN_CHARS_MAX, KNOWN_PARTNERS_MAX, _internal: { nameIndex, classify, markText, sectionPath } };
