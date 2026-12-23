"use strict";
// [HARNESS-STRUCTURE-2026-09-11 §B1] 인용 대조 — 검증자가 적은 "파일·줄·상세"를 실제 파일과 대조한다.
// 읽기 추정(검증자 명령 기록에서 어떤 파일을 열었는지 추정 — 도구 출력 모양에 묶여 헛경보)이 아니라 결과 대조다.
// 학생이 "교과서 37쪽에 이렇게 써 있다"고 답하면 CCTV를 돌려보지 않고 37쪽을 펴서 그 말이 있는지 본다.
//
// 순수 계산(파일 읽기만·쓰기·이벤트 없음). 판정 종류:
//   ok                  파일 실존·줄 범위 안·상세의 식별자가 그 줄 ±window 에 '식별자로' 실제로 있음(단어 경계 정확 일치 · 문자열 안 제외)
//   outside-root        허용 루트(exec·ws·정찰 저장소) 밖 — 흔적도 경보도 아님(다른 저장소 파일 오귀속 차단 · ab-1)
//   file-missing        해석은 됐지만 파일이 없음/읽을 수 없음
//   line-out-of-range   줄 번호가 파일 줄 수를 넘음
//   token-not-near-line 줄은 있으나 상세의 식별자가 근처에 없음
//   no-location         줄 번호 없음(파일 실존만 확인 — 약한 근거)
//   no-token            상세에 식별자 없음(줄 범위까지만 확인)
//   unresolved          경로 해석 불가/모호 — 판정 보류(경보 아님 · cry-wolf 방지)
//   too-large           파일이 상한(CITE_FILE_MAX_BYTES)보다 커서 통째로 읽지 않음 — 확인 못 함(경보 아님 · 일치로도 세지 않음)
//   unstable            파일은 있으나 읽는 동안 계속 바뀌어 한 판을 얻지 못함 — 확인 못 함(경보 아님 · '파일 없음'이 아님)
// 경보(alerts)=지적 행(src "finding")의 file-missing·line-out-of-range·token-not-near-line 만. 본문 링크(src "link")는 정보 개수로만
// (본문 링크의 EOF 초과는 기존 evidence-mismatch 가 담당 — 같은 사건 이중 경보 금지).
// ab-7: 토큰 원문은 결과에 싣지 않는다 — tokenFp(sha1 8자)만. 토큰은 상세의 백틱 코드 스팬 안 식별자만(따옴표 문자열 내부 제외).
// [구현 검증 1판 blocker] 식별자 대조는 (1) 상세 스팬과 파일 근처 줄 모두에서 따옴표 문자열 내용을 가린 뒤 (2) 단어 경계 정확 일치로만
// 인정한다 — `citation` 은 `citationCheck` 와 다르고, noop("realpathSafe") 안의 문자열은 식별자가 아니다.
const fs = require("fs");
const crypto = require("crypto");

const IDENT_RE = /[A-Za-z_$][\w$]{2,}/g;
// [D-2026-12-23-citation-scan] 답 본문에서 '파일.확장자:줄' 자리를 읽는 한 곳 — 존재하지 않는 줄 점검 · 읽은 흔적 점검(근거 재확인의 시작점) · 본문 인용 개수 · 정찰 대상 관측이 모두 이 함수를 쓴다.
// 사고: 다섯 곳이 저마다 '(경로:줄-줄)' 한 가지 꼴만 읽었는데, 2026-12-12 에 검증 모델이 바뀌며 인용을 `경로:줄~줄` 로 적기 시작하자 인용 수가 0 이 되어 점검이 조용히 모두 멈췄다.
// 그래서 감싸는 기호(괄호 · 역따옴표 · 없음)를 보지 않고 자리 자체를 읽는다. 진짜 파일인지는 부르는 쪽이 실제 파일로 풀어 정한다(못 풀면 세지 않음).
//  · 확장자와 줄 번호를 먼저 찾고 거기서 앞으로 걸어가 경로를 얻는다 — 긴 덩어리 글에서도 시간이 길이에 비례한다.
//  · 줄 범위의 이음표는 - – — ~ 를 모두 받는다. 역따옴표나 괄호 안에서 쉼표로 이은 줄(경로:10~20, 35)은 같은 파일의 인용이 이어진 것으로 읽는다.
//  · 웹 주소는 인용이 아니다 — 자리를 찾기 전에 주소 전체를 같은 길이의 빈칸으로 덮는다(blankWebAddresses). 숫자와 점뿐인 것(1.2:5 · 10.0.0.1:80)도 아니다.
// 반환 [{ file, line, end, ranged }] — 나온 차례 그대로(중복은 부르는 쪽이 접는다) · ranged=끝 줄을 적었는가.
const CITE_SPOT_RE = /\.([A-Za-z0-9]{1,16}):(\d{1,9})(?:\s?[-–—~]\s?(\d{1,9}))?(?![A-Za-z0-9_])/g;
const CITE_MORE_RE = /\s*,\s*(\d{1,9})(?:\s?[-–—~]\s?(\d{1,9}))?(?![A-Za-z0-9_.])/y;
const CITE_STOP = new Set([..."`'\"()<>{}|,;*"]);
const CITE_PATH_MAX = 400;
// 웹 주소(…://…)는 주소에 쓸 수 없는 글자(빈칸 · 역따옴표 · 큰따옴표 · 꺾쇠)까지가 한 덩어리다. 괄호는 몇 겹이든 짝을 세고, 짝이 없는 닫는 괄호는 주소를 감싼 괄호이므로 거기서 끝낸다(바로 뒤가 / 면 주소가 이어진 것).
function blankWebAddresses(text) {
  let out = "", from = 0;
  for (let i = text.indexOf("://"); i >= 0; i = text.indexOf("://", from)) {
    let j = i + 3, depth = 0;
    for (; j < text.length && !/[\s`"<>]/.test(text[j]); j++) {
      if (text[j] === "(") depth++;
      else if (text[j] === ")") { if (depth) depth--; else if (text[j + 1] !== "/") break; }
    }
    out += text.slice(from, i) + " ".repeat(j - i);
    from = j;
  }
  return out + text.slice(from);
}
function citePathStart(text, dot) {
  let i = dot, depth = 0, paren = 0;
  for (; i > 0 && dot - i < CITE_PATH_MAX; i--) {
    const ch = text[i - 1];
    if (ch === ")" && (paren || text[i] === "/" || text[i] === "\\")) { paren++; continue; } // 괄호 든 폴더 이름(app/(group)/page.tsx)
    if (ch === "(" && paren) { paren--; continue; }
    if (/\s/.test(ch) || CITE_STOP.has(ch)) break;
    if (ch === "]") depth++;
    else if (ch === "[") { if (!depth) break; depth--; } // 짝 없는 [ 는 링크 글의 머리 — 경로 안의 [id] 는 짝이 맞는다
    else if (ch === ":") {
      if (text[i] !== "/" && text[i] !== "\\") break; // 앞 글의 쌍점(예: 근거:경로)
      if (/[A-Za-z]/.test(text[i - 2] || "") && !/[A-Za-z0-9_]/.test(text[i - 3] || "")) { i -= 2; if (text[i - 1] === "/") i--; } // 드라이브 글자(D:/ · /D:/)까지
      break;
    }
  }
  // 띄어쓰기가 든 폴더의 절대 경로 — 같은 줄에서 바로 앞에 열린 역따옴표나 괄호부터 절대 경로로 시작하면 거기부터가 경로다.
  if (i > 0 && /[^\S\n]/.test(text[i - 1])) {
    for (let k = i - 1; k >= 0 && dot - k < CITE_PATH_MAX; k--) {
      const ch = text[k];
      if (ch === "`" || ch === "(") { if (/^(?:\/?[A-Za-z]:[\\/]|\/)/.test(text.slice(k + 1, i))) return k + 1; break; }
      if (ch === "\n" || CITE_STOP.has(ch)) break;
    }
  }
  return i;
}
function scanCitations(answer) {
  const text = blankWebAddresses(String(answer || ""));
  const out = [];
  const re = new RegExp(CITE_SPOT_RE.source, "g");
  let m;
  while ((m = re.exec(text))) {
    const start = citePathStart(text, m.index);
    if (start >= m.index) continue; // 이름 없이 확장자만
    const file = text.slice(start, m.index) + "." + m[1];
    if (/^[\d.]+$/.test(file)) continue;
    const push = (a, b) => { const line = parseInt(a, 10); out.push({ file, line, end: b ? parseInt(b, 10) : line, ranged: !!b }); };
    push(m[2], m[3]);
    if (text[start - 1] !== "`" && text[start - 1] !== "(") continue;
    const more = new RegExp(CITE_MORE_RE.source, "y");
    more.lastIndex = re.lastIndex;
    let n;
    while ((n = more.exec(text))) { push(n[1], n[2]); re.lastIndex = more.lastIndex; }
  }
  return out;
}
const ALERT_KINDS = ["file-missing", "line-out-of-range", "token-not-near-line"];
const DEFAULT_WINDOW = 3;
// [2026-12-01] 인용 파일을 통째로 읽는 크기 상한 — 이보다 큰 파일(대화 기록·로그 등)은 읽지 않고 '확인 못 함'으로 둔다.
// 근거: 약 290MB 파일을 여러 번 인용한 검증 답에서 인용 검사가 메모리 한도로 죽어 결과가 사라진 사고(codex-bridge.js citedFileView 주석).
// codex-bridge.js 의 인용 판독도 이 값을 쓴다(한 출처).
const CITE_FILE_MAX_BYTES = 4 * 1024 * 1024;
// 파일 신원(장치·파일 번호)과 판(크기·바뀐 시각·상태 바뀐 시각 — 나노초). 큰 정수 조회(bigint)로 얻은 값을 글자로 적는다 —
// 보통 숫자로 읽으면 큰 파일 번호가 반올림돼 서로 다른 두 파일이 같은 번호로 보일 수 있다(이 PC 실측: …657 이 …656 으로 읽힘).
// 기억 칸은 경로가 아니라 신원으로 가른다 — 표기(상대·절대·대소문자)가 달라도 같은 파일은 한 칸, 이름만 비슷한 다른 파일은 다른 칸.
function fileIdOf(st) { return String(st.dev) + ":" + String(st.ino); }
function fileVerOf(st) { return String(st.size) + ":" + String(st.mtimeNs) + ":" + String(st.ctimeNs); }
// 상한 안에서만 읽는다 — 크기를 본 뒤 읽는 사이에 파일이 커져도 상한을 넘겨 읽지 않는다(연 파일 손잡이로 크기를 보고, 많아야 상한+1바이트까지만 읽는다).
// 읽는 동안 파일이 바뀌면(읽기 전과 뒤의 판이 다르면) 앞뒤가 섞인 내용일 수 있어 그대로 쓰지 않고 다시 읽는다(READ_RETRY 번까지).
// 그래도 계속 바뀌면 unstable(파일은 있으나 한 판을 얻지 못함)로 둔다 — 쓰는 중인 파일의 줄을 맞다·틀리다 하지 않고, '파일 없음'이라고도 하지 않는다.
// 반환 { st:"ok", text, size, id, ver } | { st:"too-large", size, id } | { st:"unstable" } | { st:"missing" }  (id·ver=실제로 연 그 파일의 신원과 판 — 경로가 아니라 손잡이 기준)
// [2026-12-19 · Windows CI 실패 tests/cite-large-file.test.js [3i]] 판(크기·두 시각) 비교만으로는 모자란다 — Windows 는 두 시각을 짧은 계단으로만 적어
// (이 PC 실측 약 0.5ms · 서로 다른 쓰기가 같은 시각을 받음) 같은 길이로 그 계단 안에 다시 저장되면 판이 그대로다. 그래서 다 읽은 뒤 같은 손잡이로
// 처음부터 한 번 더 읽어 바이트까지 같을 때만 그 판으로 쓴다(sameBytesAgain — 저장 시각과 무관 · 새로 열지 않아 '여는 횟수'는 그대로).
// 남는 한계: 읽기를 마친 바로 뒤 같은 계단 안에 같은 길이로 다시 저장되면, 그 실행이 끝날 때까지 기억(fileView)이 앞 내용을 줄 수 있다.
const READ_RETRY = 3;
function sameBytesAgain(fd, data) {
  const total = data.length;
  const buf = Buffer.allocUnsafe(Math.min(total + 1, 1024 * 1024));
  let off = 0;
  for (;;) {
    const want = Math.min(buf.length, total + 1 - off);
    if (want <= 0) return false;
    const n = fs.readSync(fd, buf, 0, want, off);
    if (!n) break;
    if (off + n > total || !buf.subarray(0, n).equals(data.subarray(off, off + n))) return false; // 길어졌거나 내용이 다름
    off += n;
  }
  return off === total; // 짧아졌으면 다름
}
function readFileCappedOnce(file, max) {
  let fd;
  try {
    fd = fs.openSync(file, "r");
    const st = fs.fstatSync(fd, { bigint: true });
    if (!st.isFile()) return { st: "missing" };
    const size0 = Number(st.size);
    if (size0 > max) return { st: "too-large", size: size0, id: fileIdOf(st) };
    const chunks = [];
    let total = 0;
    for (;;) {
      const want = Math.min(total === 0 ? size0 + 1 : 1024 * 1024, max + 1 - total);
      if (want <= 0) break;
      const b = Buffer.allocUnsafe(want);
      const n = fs.readSync(fd, b, 0, want, total);
      if (!n) break;
      chunks.push(n === want ? b : b.subarray(0, n));
      total += n;
    }
    if (total > max) { let now = total; try { now = Math.max(total, Number(fs.fstatSync(fd, { bigint: true }).size)); } catch { /* 읽은 만큼만 안다 */ } return { st: "too-large", size: now, id: fileIdOf(st) }; } // 읽는 사이 커짐
    const data = Buffer.concat(chunks, total);
    if (!sameBytesAgain(fd, data)) return { st: "changed" }; // 같은 길이로 같은 시각 계단 안에 다시 저장돼도 내용으로 알아본다
    let after = null;
    try { after = fs.fstatSync(fd, { bigint: true }); } catch { after = null; }
    if (!after || fileVerOf(after) !== fileVerOf(st)) return { st: "changed" }; // 읽는 동안 바뀜 — 섞인 내용일 수 있다
    return { st: "ok", text: data.toString("utf8"), size: total, id: fileIdOf(st), ver: fileVerOf(st) };
  } catch { return { st: "missing" }; }
  finally { if (fd !== undefined) { try { fs.closeSync(fd); } catch { /* best-effort */ } } }
}
function readFileCapped(file, maxBytes) {
  const max = Number.isInteger(maxBytes) && maxBytes > 0 ? maxBytes : CITE_FILE_MAX_BYTES;
  for (let i = 0; i < READ_RETRY; i++) {
    const r = readFileCappedOnce(file, max);
    if (r.st !== "changed") return r;
  }
  return { st: "unstable" }; // 없는 파일(missing)과 구분 — 파일은 있는데 읽는 동안 계속 바뀌어 한 판을 얻지 못함
}
// 인용 파일 판독의 한 출처(codex-bridge.js 의 인용 검사·읽기 흔적 검사와 아래 지적 행 대조가 함께 쓴다).
//  · 접근할 때마다 파일 신원과 판을 다시 보고, 그 신원 칸에 같은 판이 기억돼 있을 때만 앞서 읽은 내용을 다시 쓴다(같은 파일을 인용 수·부르는 함수 수만큼 다시 읽지 않음).
//  · 기억해 두는 내용의 합에는 상한이 있다(FILE_MEMO_MAX_BYTES) — 넘으면 오래 안 쓴 것부터 버리고, 버린 파일은 다시 필요할 때 한 번 더 읽는다
//    (기억을 한없이 늘리지 않는 것이 먼저다 — 메모리 한도 사고의 뿌리). 다시 읽어도 같은 판이면 판 표시(ver)가 같다 — 쓰는 쪽은 줄 배열이 아니라 판으로 같음을 본다.
// 반환 { st:"ok", text, lines, masked, id, ver } | { st:"too-large", size, id } | { st:"unstable" } | { st:"missing" }  (id=파일 신원 · ver=신원+판)
const FILE_MEMO_MAX_BYTES = 8 * CITE_FILE_MAX_BYTES;
const _fileMemo = new Map(); // 파일 신원(장치:파일 번호) → { ver, bytes, view }
function fileView(file, maxBytes) {
  const max = Number.isInteger(maxBytes) && maxBytes > 0 ? maxBytes : CITE_FILE_MAX_BYTES;
  let st;
  try { st = fs.statSync(file, { bigint: true }); } catch { return { st: "missing" }; }
  if (!st.isFile()) return { st: "missing" };
  if (Number(st.size) > max) return { st: "too-large", size: Number(st.size), id: fileIdOf(st) };
  const id0 = fileIdOf(st), ver0 = fileVerOf(st);
  const hit = _fileMemo.get(id0);
  if (hit && hit.ver === ver0) { _fileMemo.delete(id0); _fileMemo.set(id0, hit); return hit.view; } // 방금 쓴 것을 뒤로(버릴 때는 오래 안 쓴 것부터)
  const r = readFileCapped(file, max);
  if (r.st !== "ok") return r;
  const view = { st: "ok", text: r.text, lines: r.text.split(/\r?\n/), masked: null, id: r.id, ver: r.id + "@" + r.ver }; // 줄 수는 /\n/ 로 나눈 것과 같다(\r\n 하나에 \n 하나)
  // 기억은 **실제로 연 파일**의 신원 칸(r.id)에 그 파일의 판(r.ver)으로 적는다 — 경로를 본 뒤 여는 사이에 경로가 다른 파일을 가리키게 됐다면
  // (링크 바뀜 등) 읽은 내용은 그 다른 파일의 칸에 들어가고, 처음 본 파일의 칸은 건드리지 않는다(한 파일의 내용을 다른 파일의 것으로 다시 쓰지 않는다).
  const key = r.id;
  _fileMemo.delete(key);
  _fileMemo.set(key, { ver: r.ver, bytes: r.size, view });
  let total = 0;
  for (const v of _fileMemo.values()) total += v.bytes;
  for (const k of [..._fileMemo.keys()]) {
    if (total <= FILE_MEMO_MAX_BYTES) break;
    if (k === key) continue;
    total -= _fileMemo.get(k).bytes;
    _fileMemo.delete(k);
  }
  return view;
}

// [D-2026-12-23-recheck-thrift · 사용자 결정 2026-12-23 '셋 다 고쳐'] 인용한 줄이 이번 검증의 명령 결과에 그대로 나왔는가 — 읽은 것으로 치는 둘째 길(의심을 줄이는 데만 쓰고, 지도 결합의 승격에는 쓰지 않는다).
// 명령을 어떤 모양으로 적었는지는 보지 않는다: 검증 담당은 스스로 만든 읽기 도우미로 읽는 일이 많아, 모양만 보면 읽은 파일도 못 읽은 것으로 남는다.
// 어느 파일의 줄인지 가릴 수 없는 줄은 뺀다 — 짧은 줄(ECHO_LINE_MIN 글자 미만) · 함께 인용한 다른 파일에도 있는 줄 · 검증 담당이 명령 안에 직접 적은 줄(찾는 말 · 찍어 낼 글).
// detail = 정규 경로 → { snippets: 인용한 줄들, lines: 파일 전체 줄 }. 쓰는 법: 명령마다 typed(명령 글자) → 결과마다 found(결과 글자) = 그 결과로 확인된 파일들.
// 결과 글을 처음부터 끝까지 한 번만 훑으므로(줄 앞 ECHO_LINE_MIN 글자로 찾음) 넓은 범위를 인용해도 인용한 줄을 모두 본다.
const ECHO_LINE_MIN = 16;
function citedEchoFinder(detail) {
  const owners = new Map(); // 인용한 줄 → 그 줄이 든 인용 파일 수
  for (const d of detail.values()) for (const s of d.snippets || []) if (s.length >= ECHO_LINE_MIN) owners.set(s, 0);
  for (const d of detail.values()) for (const s of new Set((d.lines || []).map((x) => String(x).trim()))) if (owners.has(s)) owners.set(s, owners.get(s) + 1);
  const heads = new Map(), first = new Uint8Array(65536), typedLines = new Set();
  for (const [file, d] of detail) for (const line of new Set(d.snippets || [])) {
    if (owners.get(line) !== 1) continue;
    for (const form of new Set([line, JSON.stringify(line).slice(1, -1)])) { // 둘째 = 결과나 명령이 따옴표 안의 글로 실렸을 때의 꼴
      const h = form.slice(0, ECHO_LINE_MIN); if (!heads.has(h)) heads.set(h, []);
      heads.get(h).push({ file, line, form }); first[form.charCodeAt(0)] = 1;
    }
  }
  const scan = (text, hit) => {
    const t = String(text || "");
    for (let i = 0; i + ECHO_LINE_MIN <= t.length; i++) if (first[t.charCodeAt(i)]) for (const x of heads.get(t.slice(i, i + ECHO_LINE_MIN)) || []) if (t.startsWith(x.form, i)) hit(x);
  };
  return {
    typed(text) { scan(text, (x) => typedLines.add(x.line)); },
    found(text) { const out = new Set(); scan(text, (x) => { if (!typedLines.has(x.line)) out.add(x.file); }); return out; },
  };
}

function realpathSafe(p) { try { return fs.realpathSync.native ? fs.realpathSync.native(p) : fs.realpathSync(p); } catch { return null; } }
function normKey(p) { return String(p || "").replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase(); }
// 루트 안 판정 — realpath 기준(심볼릭 링크·8.3 짧은 이름 표기 차이를 흡수). 루트 자체 또는 그 하위만.
function underRoots(fileReal, roots) {
  const f = normKey(realpathSafe(fileReal) || fileReal); // 파일 쪽도 realpath — 호출자가 짧은 이름(RUNNER~1)·심볼릭 링크 표기로 넘겨도 루트와 같은 기준(CI Windows 러너 실측 2026-09-12)
  if (!f) return false;
  for (const r of roots || []) {
    if (!r) continue;
    const rr = realpathSafe(r);
    if (!rr) continue;
    const k = normKey(rr);
    if (f === k || f.startsWith(k + "/")) return true;
  }
  return false;
}
// 따옴표 문자열 내용을 가린다(문자열 경계만 남김) — 삼중 따옴표 블록("""…"""·'''…''')·템플릿 리터럴(`…`)은 **여러 줄**을 허용하고,
// "…"·'…' 은 한 줄. 이스케이프된 따옴표는 문자열 안으로 본다. 줄 수를 보존해야 하므로 가린 자리의 개행은 그대로 남긴다(줄 번호 대조 불변).
// [확인 검증 blocker] 여러 줄 템플릿 문자열 안의 식별자가 줄별 가림에서 살아남던 반례 → 파일 전체를 먼저 가린 뒤 줄을 나눈다.
function maskStrings(s) {
  return String(s || "").replace(/"""[\s\S]*?"""|'''[\s\S]*?'''|`(?:[^`\\]|\\[\s\S])*`|"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'/g, (m) => {
    const q = m.startsWith('"""') || m.startsWith("'''") ? m.slice(0, 3) : m[0];
    const nl = (m.match(/\n/g) || []).length;
    return q + " " + "\n".repeat(nl) + q;
  });
}
// 상세(detail)에서 식별자 토큰 — 백틱 코드 스팬 안만. 스팬 안의 따옴표 문자열 내용은 가린 뒤 추출(비밀값 형태 가능성 · ab-7).
function tokensOf(detail) {
  const out = new Set();
  const s = String(detail || "");
  const re = /`([^`\n]{1,200})`/g;
  let m;
  while ((m = re.exec(s))) {
    const span = maskStrings(m[1].trim());
    for (const id of span.match(IDENT_RE) || []) out.add(id);
  }
  return [...out];
}
function tokenFp(t) { return crypto.createHash("sha1").update(String(t), "utf8").digest("hex").slice(0, 8); }
function escapeRe(s) { return String(s).replace(/[.*+?^${}()|[\]\\]/g, "\\$&"); }
// 단어 경계 정확 일치 — 앞뒤가 식별자 문자([\w$])가 아닐 때만. 대조 대상 텍스트는 문자열 내용을 가린 뒤 넘긴다.
function hasIdentifier(text, token) {
  const re = new RegExp("(^|[^\\w$])" + escapeRe(token) + "(?![\\w$])");
  return re.test(text);
}
// 본문의 인용(파일.확장자:줄) — 중복 제거·순서 보존
function bodyLinks(text) {
  const out = [];
  const seen = new Set();
  for (const c of scanCitations(text)) {
    const k = c.file + ":" + c.line;
    if (seen.has(k)) continue;
    seen.add(k);
    out.push({ file: c.file, line: c.line });
  }
  return out;
}
function checkOne(src, file, line, detail, opts) {
  const item = { src, file: String(file || ""), line: Number.isInteger(line) && line > 0 ? line : null, kind: "", tokenFp: null };
  if (!item.file) { item.kind = "no-location"; return item; }
  let resolved = null;
  try { resolved = opts.resolvePath ? opts.resolvePath(item.file) : null; } catch { resolved = null; }
  if (!resolved) { item.kind = "unresolved"; return item; }
  const real = realpathSafe(resolved);
  if (!real) { item.kind = "file-missing"; return item; }
  if (!underRoots(real, opts.roots)) { item.kind = "outside-root"; return item; }
  // 한 출처(fileView) — 같은 파일을 가리키는 지적 행·본문 링크가 여럿이어도 다시 읽지 않고, 행마다 파일이 바뀌었는지는 다시 본다 · 상한을 넘으면 읽지 않는다.
  const ent = fileView(real, opts.maxBytes);
  if (ent.st === "missing") { item.kind = "file-missing"; return item; }
  if (item.line === null) { item.kind = "no-location"; return item; } // 줄 번호 없음=파일 실존만 확인(큰 파일도 실존은 확인됨)
  if (ent.st === "too-large") { item.kind = "too-large"; item.size = ent.size; return item; } // 확인할 줄이 있는데 읽지 못함
  if (ent.st === "unstable") { item.kind = "unstable"; return item; } // 읽는 동안 계속 바뀜 — 확인 못 함(없는 파일로 경보하지 않는다)
  const lines = ent.lines;
  if (item.line > lines.length) { item.kind = "line-out-of-range"; item.total = lines.length; return item; }
  const toks = tokensOf(detail);
  if (!toks.length) { item.kind = "no-token"; return item; }
  const w = Number.isInteger(opts.window) ? opts.window : DEFAULT_WINDOW;
  const lo = Math.max(0, item.line - 1 - w), hi = Math.min(lines.length, item.line + w);
  if (!ent.masked) ent.masked = maskStrings(ent.text.replace(/\r\n/g, "\n")).split("\n"); // 파일 전체를 먼저 가림(여러 줄 문자열 포함 · 줄 수 보존) → 창 대조
  const maskedLines = ent.masked;
  const near = maskedLines.slice(lo, hi).join("\n");
  const hit = toks.find((t) => hasIdentifier(near, t));
  if (hit) { item.kind = "ok"; item.tokenFp = tokenFp(hit); return item; }
  item.kind = "token-not-near-line"; item.tokenFp = tokenFp(toks[0]); return item;
}
// 입력: { findings:[{file,line,detail,id?,prevId?}], parsedOk?, bodyText, roots:[...], resolvePath:(raw)=>abs|null, window? }
// 출력: { items, counts, alerts, parsedOk } — alerts=지적 행 불일치만(경보 재료), items 에는 토큰 원문 없음.
function citationCheck(input) {
  const opts = { roots: (input && input.roots) || [], resolvePath: input && input.resolvePath, window: input && input.window, maxBytes: input && input.maxBytes };
  const items = [];
  for (const f of (input && input.findings) || []) {
    if (!f || typeof f !== "object") continue;
    const it = checkOne("finding", f.file, f.line, f.detail, opts);
    if (typeof f.id === "string" && f.id) it.findingId = f.id;
    if (typeof f.prevId === "string" && f.prevId) it.prevId = f.prevId;
    items.push(it);
  }
  for (const l of bodyLinks(input && input.bodyText)) items.push(checkOne("link", l.file, l.line, "", opts));
  const counts = {};
  for (const it of items) counts[it.kind] = (counts[it.kind] || 0) + 1;
  const alerts = items.filter((it) => it.src === "finding" && ALERT_KINDS.includes(it.kind));
  return { items, counts, alerts, parsedOk: !!(input && input.parsedOk) };
}
// 이전 미확인 citation-mismatch 이벤트가 이번 답으로 해소됐는가(순수 판정) — 반환 "lineage-ok"|"recheck-clean"|null.
//  lineage-ok   : 이전 경보의 지적 계보(findingId)가 이번 답의 지적 행(id 또는 prevId)에 전부 있고 그 행이 모두 ok
//  recheck-clean: 이번 답의 지적 블록이 정상 파싱됐고 불일치 경보가 0건(같은 저장소의 이전 불일치는 현재 답 기준으로 해소)
function resolvedByNext(prevEvent, cc) {
  if (!prevEvent || !cc) return null;
  const prevIds = ((prevEvent.items || []).map((i) => i && i.findingId).filter(Boolean));
  if (prevIds.length) {
    const byLineage = (pid) => (cc.items || []).some((it) => it.src === "finding" && it.kind === "ok" && (it.findingId === pid || it.prevId === pid));
    if (prevIds.every(byLineage)) return "lineage-ok";
  }
  // [2026-12-01] 지적 행 가운데 큰 파일이라 확인하지 못한 것이 있으면 '불일치 0'이 깨끗하다는 뜻이 아니다 — 앞 경보를 풀지 않는다.
  if (cc.parsedOk && (cc.alerts || []).length === 0 && !(cc.items || []).some((it) => it.src === "finding" && (it.kind === "too-large" || it.kind === "unstable"))) return "recheck-clean";
  return null;
}
// 경보 문구 — 파일 이름·줄·판정 종류만(토큰 원문 없음 · ab-7). 앞 3건만 열거.
function alertDetail(alerts, en) {
  const base = (p) => String(p || "").replace(/\\/g, "/").split("/").pop();
  const one = (a) => {
    const loc = base(a.file) + (a.line ? ":" + a.line : "");
    if (a.kind === "file-missing") return loc + (en ? "(file missing)" : "(파일 없음)");
    if (a.kind === "line-out-of-range") return loc + (en ? `(line beyond EOF · ${a.total} lines)` : `(줄 범위 밖 · 실제 ${a.total}줄)`);
    return loc + (en ? "(identifier from the finding detail not found near that line)" : "(그 줄 근처에 지적 상세의 식별자 없음)");
  };
  const head = en ? `${alerts.length} cited location(s) in the findings do not match the real file: ` : `지적 목록의 인용 ${alerts.length}건이 실제 파일과 맞지 않습니다: `;
  return head + alerts.slice(0, 3).map(one).join(" / ") + (alerts.length > 3 ? (en ? ` … (+${alerts.length - 3})` : ` … (외 ${alerts.length - 3}건)`) : "");
}
// 정보 줄(경보 아님) — 지적 행과 본문 링크를 나눠 센다: "[인용 대조] 지적 행 일치 k/n · 약한 근거 w · 불일치 m · 본문 링크 j(줄 확인만) · 루트 밖 x 제외"
function summaryLine(cc, en) {
  const items = (cc && cc.items) || [];
  const fin = items.filter((i) => i.src === "finding" && i.kind !== "outside-root" && i.kind !== "unresolved");
  const links = items.filter((i) => i.src === "link" && i.kind !== "outside-root" && i.kind !== "unresolved");
  const outside = items.filter((i) => i.kind === "outside-root").length;
  if (!fin.length && !links.length) return "";
  const ok = fin.filter((i) => i.kind === "ok").length;
  const weak = fin.filter((i) => i.kind === "no-location" || i.kind === "no-token").length;
  const mis = ((cc && cc.alerts) || []).length;
  const parts = [];
  if (fin.length) parts.push(en ? `findings matched ${ok}/${fin.length} · weak(no line/identifier) ${weak} · mismatched ${mis}` : `지적 행 일치 ${ok}/${fin.length} · 약한 근거(줄·식별자 없음) ${weak} · 불일치 ${mis}`);
  if (links.length) { const bad = links.filter((i) => i.kind === "line-out-of-range" || i.kind === "file-missing").length; parts.push(en ? `body links ${links.length} (line range only · ${bad} beyond EOF)` : `본문 링크 ${links.length}(줄 확인만 · 범위 밖 ${bad})`); }
  const big = items.filter((i) => i.kind === "too-large").length;
  if (big) parts.push(en ? `not checked (file too large) ${big}` : `확인 못 함(파일이 큼) ${big}`);
  const moving = items.filter((i) => i.kind === "unstable").length;
  if (moving) parts.push(en ? `not checked (file kept changing while read) ${moving}` : `확인 못 함(읽는 동안 계속 바뀜) ${moving}`);
  if (outside) parts.push(en ? `outside-root ${outside} excluded` : `루트 밖 ${outside} 제외`);
  return (en ? "[citation check] " : "[인용 대조] ") + parts.join(" · ");
}
module.exports = { citationCheck, resolvedByNext, tokensOf, maskStrings, hasIdentifier, scanCitations, bodyLinks, citedEchoFinder, underRoots, alertDetail, summaryLine, ALERT_KINDS, DEFAULT_WINDOW, CITE_FILE_MAX_BYTES, FILE_MEMO_MAX_BYTES, readFileCapped, fileView };
