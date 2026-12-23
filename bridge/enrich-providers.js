/*
 * P8 증분 4 — 의미 보강 어댑터 3종+프롬프트 빌더+Verifier 해소 진입점(정본 'P8 상세 설계 v10~v11' P8-3·P8-4).
 * scout-providers와 별도(영향지도 ①~⑥ 양식과 다른 작업 — 산출=enrich-result-v1 typed JSON).
 * 어댑터 계약(runEnrich 주입형): (ctx{repo, topo, changed, provider}) => {ok:true, result}|{ok:false, detail}.
 * strict 합타입·ID 실존·근거 실증(quote 대조)은 실행기(map-enrich)가 수행 — 여기서는 호출·형태 회복만.
 * self=구독 Claude(무과금)·economy=deepseek-bridge enrich(과금·bounded repair 1회는 브릿지)·
 * precision=codex exec --ephemeral 독립 1회(P6 문법 — 검증 세션 무잔재).
 * askVerifierResolution=1-4 부작용 없는 진입점: 검증 부작용 5연쇄·계약 주입·phase 표시 전부 미호출 —
 * P6에서 상시 Scout 세션이 ephemeral 1회 실행으로 대체된 결정(사용자 승인)과 동형으로, 해소 질의도
 * codex exec --ephemeral 독립 1회(부작용 물리적 0·rollout 무잔재).
 */
const fs = require("fs");
const os = require("os");
const path = require("path");
const { spawnSync } = require("child_process");
const crypto = require("crypto");
const BR = __dirname; // bridge 계층(증분 4 1차 blocker⑤ — 설치본 자동 발동에서 어댑터 실존해야 하므로 배포 대상으로 이동)
const CL = require(path.join(BR, "contract-lib.js"));
const EXC = require(path.join(BR, "enrich-excerpt-cfg.js")); // 묶음 3(D3): 발췌 범위 옵션(파일 수·파일당 글자) — 상수·정규화 단일 출처
const EC = require(path.join(BR, "enrich-calls.js"));
const CH = require(path.join(BR, "claude-helper.js")); // [AFTER-0.1.104-FIXES 설계 A-2] self 어댑터=Claude 도우미 실행기(동기 형태) // 묶음 4(D4 B): 지난 답 거부 요약의 프롬프트 자료 절(순수 문자열)

const SELF_DENY = CH.SELF_DENY; // [설계 A-2] 도구 차단 목록 정본=claude-helper(옛 방식 인자에서 씀)

function recordCliUsage(provider, flow, callId, usageContext, charsIn, charsOut) {
  const c = usageContext || {};
  try { CL.appendScoutUsage({ schema: "scout-usage-v2", ts: new Date().toISOString(), callId, scope: "project", repoKey: c.repoKey, flow, provider, model: null, tokenIn: null, tokenOut: null, charsIn, charsOut, runId: c.runId || null, jobKey: c.jobKey || null, jobRunId: c.jobRunId || null }); } catch { /* 비차단 */ }
}

// 민감 경로 제외(증분 4 1차 blocker① ab-7 — 정찰 꾸러미와 같은 규칙): 정본은 scope-package.js의
// SENSITIVE_PATH_RE — 배포본(bridge)은 out/에 의존할 수 없어 동형 복제하고, 드리프트는 테스트가 양쪽
// 함수의 동작 비교로 잠근다. 민감 파일은 발췌·근거 본문 어디에도 싣지 않는다(전송 안전).
const SENSITIVE_PATH_RE = /(^|\/)\.(env[^/]*|netrc|npmrc|pgpass|htpasswd)$|(^|[/._-])(secrets?|credentials?|tokens?|api[_-]?keys?|passwords?|passwd)([/._-]|$)|\.(pem|key|p12|pfx|jks|keystore|der|p8|ppk)$|(^|\/)id_(rsa|dsa|ecdsa|ed25519)|(^|\/)(node_modules|dist|build|vendor)\//i;
function isSensitiveEnrichPath(p) { return SENSITIVE_PATH_RE.test(String(p || "").replace(/\\/g, "/")); }

// ── 프롬프트 빌더(전 provider 공용 — 입력 동일 조건) ─────────────────────────────
// topology slice(노드·엣지 요약)+변경 파일 발췌(각 상한)+enrich-result-v1 스키마 지시.
const FILE_EXCERPT_MAX = 4000; // 하드 상한(옵션의 최대치와 같다 — 옵션은 이 안에서만 줄인다)
const FILES_MAX = 20;
// 묶음 3(D3): 실제 발췌 범위는 프로젝트별 옵션(cfg={files, charsPerFile} · 저장값 없음=권장 10파일·3,000자 — 그 판정은 실행기 excerptCfgFor 한 곳)이 정한다.
// 선정·판독·프롬프트·관문·결속이 '같은 cfg' 를 쓴다 — 실행기가 시도에 스냅샷한 값을 넘긴다. cfg 없이 부르면(옛 기록 재검사·직접 호출) 옵션 도입 전 상수(하드 상한 20·4,000).
const excerptCfgOf = (cfg) => EXC.cfgOrLegacy(cfg);
// 3차 blocker(topology slice): 전체 지도 직렬화 금지(정본 P8-3 '입력=topology slice' — 대형 지도에서
// 전송·컨텍스트·과금 팽창). 변경 파일 앵커 연결 node 우선 → 그 인접 node → 잔여 채움 순으로 상한까지만.
// 작은 지도(상한 이내)는 전체 유지(무회귀). 절단 시 프롬프트에 명시(침묵 상한 금지).
const SLICE_NODES_MAX = 40;
const SLICE_EDGES_MAX = 60;
function sliceTopology(t, changedList, stale) {
  const allN = t.nodes || [], allE = t.edges || [];
  const changed = new Set(changedList || []);
  const seedIds = new Set(allN.filter((n) => (n.anchors || []).some((a) => a && changed.has(a.path))).map((n) => n.id));
  const neighborIds = new Set();
  for (const e of allE) {
    if (seedIds.has(e.from)) neighborIds.add(e.to);
    if (seedIds.has(e.to)) neighborIds.add(e.from);
  }
  const pickedIds = new Set(), picked = [];
  const push9 = (n) => { if (picked.length < SLICE_NODES_MAX && !pickedIds.has(n.id)) { pickedIds.add(n.id); picked.push(n); } };
  // ⓪ [묶음 3-나 U-4 · 구현 검증 1판 blocker] 변경과 연결된 낡은 칸 먼저 — 조각 상한(40)에 밀려 '낡음' 표시가 빠지지 않게(stale 없음=종전 순서)
  if (stale instanceof Set && stale.size) for (const n of allN) if (seedIds.has(n.id) && stale.has(n.id)) push9(n);
  for (const n of allN) if (seedIds.has(n.id)) push9(n); // ① 변경 연결
  for (const n of allN) if (neighborIds.has(n.id)) push9(n); // ② 인접
  for (const n of allN) push9(n); // ③ 잔여(작은 지도=전체 유지)
  const edges = allE.filter((e) => pickedIds.has(e.from) && pickedIds.has(e.to)).slice(0, SLICE_EDGES_MAX);
  return { nodes: picked, edges, totalNodes: allN.length, totalEdges: allE.length };
}
// 4차 blocker①(f-d1ff694e): node·edge '개수'만 제한하면 anchor 5,000개짜리 유효 노드 하나로 다시 무제한
// 팽창한다 — 필드 단위 상한(anchor 노드당 개수·경로/라벨 문자)+topology 직렬화 총 문자 상한을 함께 건다.
const NODE_ANCHORS_MAX = 8;
const TOPO_CHARS_MAX = 20000;
// 줄 목록을 문자 예산까지만 취하고 버린 줄 수+유지된 원본 인덱스를 보고(침묵 상한 금지·표시-발췌 결속 재료)
function capLines(lines, budget) {
  const kept = [], keptIdx = []; let used = 0, dropped = 0;
  for (let i = 0; i < lines.length; i++) { const ln = lines[i]; if (used + ln.length + 1 <= budget) { kept.push(ln); keptIdx.push(i); used += ln.length + 1; } else dropped++; }
  return { text: kept.join("\n"), dropped, keptIdx };
}
// 5차 blocker①(f-d1ff694e): 초장 anchor 경로가 발췌 제목("### <경로>")으로 총량 상한을 우회 —
// 경로 자체가 이 길이를 넘는 파일은 발췌 대상에서 제외(제목 절단은 모델의 file 인용과 어긋나므로 금지)+고지.
const EXCERPT_PATH_MAX = 200;
// 발췌 자격 경로(민감 경로 아님·경로 길이 상한 안) — 발췌 선정과 묶음 2 미처리 선기록(map-enrich)이 같은 판정을 쓴다(갈라지면 보낼 수 없는 파일이 미처리로 영원히 남는다).
function isExcerptEligiblePath(f) { return !isSensitiveEnrichPath(f) && String(f).length <= EXCERPT_PATH_MAX; }
// 발췌 파일 선정(단일 경로 — 검증 blocker 2026-08-04(2)): 발동 관문(answerable 판정)이 '원시 변경
// 목록'을 보면 실제 발송 발췌(민감·초장 경로 필터+상한 20+slice 앵커 우선 정렬)와 갈라져, 상한 밖
// 코드·민감 경로 코드·앵커 폴백 같은 반례에서 답 불가능한 호출이 그대로 나간다. 그래서 선정 로직을
// 이 한 함수로 추출해 프롬프트 조립과 관문이 '같은 함수'를 쓴다(복제 금지 — 정렬·어휘 드리프트와 동형).
// sel(선택 · 2026-10-25 입력 거르기 — docs/ENRICH-INPUT-UPKEEP-2026-10-25.md §2-2): 실행기가 실행마다 만든 {screen, noFallback}.
// screen(path)=true 면 그 경로는 도구 산출물·무시 규칙·이진이라 후보에서 뺀다 — 바뀐 파일에서 온 후보든 지도 앵커로 되돌아간 후보든
// '최종 후보 전체'에 같은 판정을 건다(설계 검증 1판 blocker: 거른 뒤 빈 목록이면 앵커 되돌아감이 거른 파일을 다시 뽑았다).
// noFallback=true 는 '바뀐 것이 있었지만 전부 걸러짐' — 앵커로 되돌아가지 않고 후보 0(원래 바뀐 것이 없는 첫 보강은 종전대로 되돌아간다).
// sel 없는 호출(시험의 직접 호출·옛 기록 재검사)=종전 동작. 실행기 경로의 네 지점은 같은 sel 을 넘긴다.
function excerptSelectionFor(topo, changed, cfg, sel) {
  const cfgE = excerptCfgOf(cfg);
  const stale9 = sel && sel.stale instanceof Set ? sel.stale : null; // [묶음 3-나 U-4] 낡은 활성 칸 id(실행기 판독) — 조각 선정·발췌 순서·표시가 같은 집합
  const t = sliceTopology(topo || {}, changed, stale9);
  const anchorsOf = (n) => {
    const list = (n.anchors || []).map((a) => a.path).filter((p9) => !isSensitiveEnrichPath(p9));
    const shown = list.slice(0, NODE_ANCHORS_MAX).map((p9) => String(p9).slice(0, 200));
    return shown.join(",") + (list.length > shown.length ? `,(+${list.length - shown.length} 생략)` : "");
  };
  // [묶음 3-나 U-4] 낡은 칸 줄에 자료 토큰 ' 상태=낡음'(지시문 아님) — 없으면 종전 바이트
  const nodeLines = (t.nodes || []).map((n) => `- node ${n.id} [${String(n.label || "").slice(0, 120)}] ${n.entityType} conf=${(n.state || {}).confidence}${stale9 && stale9.has(n.id) ? " 상태=낡음" : ""} anchors=${anchorsOf(n)}`);
  const nCap = capLines(nodeLines, Math.floor(TOPO_CHARS_MAX * 0.8));
  const shownNodes = nCap.keptIdx.map((i) => (t.nodes || [])[i]);
  const shownIds9 = new Set(shownNodes.map((n) => n.id));
  const visEdges = (t.edges || []).filter((e) => shownIds9.has(e.from) && shownIds9.has(e.to));
  const edgeLines = visEdges.map((e) => `- edge ${e.id} ${e.from} -${String(e.relation || "").slice(0, 40)}-> ${e.to} conf=${(e.state || {}).confidence}`);
  const eCap = capLines(edgeLines, TOPO_CHARS_MAX - Math.min(TOPO_CHARS_MAX * 0.8, nCap.text.length));
  const sliceAnchored = new Set(shownNodes.flatMap((n) => (n.anchors || []).map((a) => a.path)));
  // [묶음 3-나 U-4] 낡은 칸이 가리키는 파일을 맨 앞 무리로(낡은 칸 파일 → 그 밖 지도 칸 파일 → 나머지 · 각 무리 안은 종전 순서) — 낡은 칸 없음=종전 순서
  // 순서 재료는 조각에 실린 칸만이 아니라 지도 전체의 낡은 칸(구현 검증 1판 blocker: 조각 상한 밖 낡은 칸의 파일이 우선에서 빠졌다)
  const staleAnchored = new Set(stale9 ? ((topo && topo.nodes) || []).filter((n) => n && stale9.has(n.id)).flatMap((n) => (n.anchors || []).map((a) => a.path)) : []);
  const staleShownN = stale9 ? shownNodes.filter((n) => stale9.has(n.id)).length : 0;
  const changed9 = Array.isArray(changed) && changed.length ? changed : null;
  const noFallback9 = !!(sel && sel.noFallback === true);
  const ordered0 = changed9
    ? [...changed9.filter((f) => staleAnchored.has(f)), ...changed9.filter((f) => sliceAnchored.has(f) && !staleAnchored.has(f)), ...changed9.filter((f) => !sliceAnchored.has(f) && !staleAnchored.has(f))] // 세 무리 서로 겹치지 않음(구현 검증 2판 보완: 조각 밖 낡은 파일이 첫 무리와 나머지에 중복)
    : (noFallback9 ? [] : [...[...sliceAnchored].filter((f) => staleAnchored.has(f)), ...[...sliceAnchored].filter((f) => !staleAnchored.has(f))]);
  const screen9 = sel && typeof sel.screen === "function" ? sel.screen : null;
  const ordered = screen9 ? ordered0.filter((f) => { try { return !screen9(f); } catch { return true; } }) : ordered0; // 판정 실패=거르지 않음(종전 동작 쪽)
  const screenedOut = ordered0.length - ordered.length;
  const okPath = isExcerptEligiblePath; // 민감 경로+초장 경로=목록에서부터 제외(ab-7·f-d1ff694e) — 판정은 공개 함수 하나(묶음 2 미처리 선기록이 같은 판정을 쓴다)
  const eligible = ordered.filter(okPath);
  const files = eligible.slice(0, Math.min(FILES_MAX, cfgE.files)); // 파일 수=옵션(하드 상한 20 안)
  const cappedOut = eligible.length - files.length; // 옵션 상한에 밀려 안 실린 후보 수(침묵 상한 금지 — 프롬프트 자료 줄)
  const longExcluded = ordered.filter((f) => !isSensitiveEnrichPath(f) && String(f).length > EXCERPT_PATH_MAX).length;
  return { t, nCap, eCap, nodeLines, edgeLines, files, longExcluded, cappedOut, screenedOut, cfg: cfgE, staleShownN };
}
// 관문용 공개 API: 이 topo·변경 목록으로 '실제로 발송될' 발췌 파일 목록(프롬프트와 같은 계산 · cfg=발췌 범위 옵션 · sel=입력 거르기).
function excerptFilesFor(topo, changed, cfg, sel) { return excerptSelectionFor(topo, changed, cfg, sel).files; }
// 발췌 본문 판독(단일 경로 확장 — 확인 검증 blocker: 삭제된 코드 파일은 이름은 코드지만 본문이
// "(판독 불가)"라 인용이 원천 불가능한데, 이름만 본 관문이 호출을 허용했다). 프롬프트 조립과 관문이
// 같은 판독 규칙(utf8·FILE_EXCERPT_MAX 절단)을 쓴다.
// ── 바뀐 부분 주변 발췌(묶음 2 · 사용자 결정 D2 — docs/ENRICH-NEXT-AXES-PLAN-2026-09-20.md §2-2) ──
// 발췌는 '파일 첫머리'가 아니라 '이번에 바뀐 부분 주변'이다. 재료=git -U0 hunk 줄 범위(기준점 커밋~작업 트리). git 이 없거나
// 새 파일·hunk 없음·실패면 종전대로 첫머리 폴백 — 폴백은 침묵하지 않고 제목에 적힌다(모델이 "어느 부분을 받았는지" 알게).
const EXCERPT_PAD_LINES = 40;
// hunk 헤더(@@ -a[,b] +c[,d] @@) → 새 파일 기준 줄 범위(1-based·포함). d=0(삭제만)은 그 자리 한 줄을 창의 중심으로.
function parseHunkRanges(diffText) {
  const out = [];
  const re = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@/gm;
  let m;
  while ((m = re.exec(String(diffText || ""))) !== null) {
    const c = parseInt(m[1], 10), d = m[2] === undefined ? 1 : parseInt(m[2], 10);
    if (!Number.isInteger(c)) continue;
    const start = Math.max(1, c), end = d > 0 ? c + d - 1 : Math.max(1, c);
    out.push({ start, end: Math.max(start, end) });
  }
  return out;
}
// 파일 하나의 변경 줄 범위(기준점 커밋 vs 작업 트리 — 커밋된 변경+미커밋 변경 모두). 실패·미추적=ok:false(호출자 폴백).
function changedRangesFor(repo, file, baseRef) {
  try {
    const { spawnSync } = require("child_process");
    const g = spawnSync("git", ["-c", "safe.directory=*", "-C", repo, "diff", "-U0", "--no-color", "--no-ext-diff", String(baseRef), "--", String(file)], { encoding: "utf8", timeout: 5000, windowsHide: true, maxBuffer: 16 * 1024 * 1024 });
    if (g.error || g.status !== 0) return { ok: false, reason: g.error ? "spawn" : "status" };
    return { ok: true, ranges: parseHunkRanges(g.stdout) };
  } catch { return { ok: false, reason: "exception" }; }
}
// 범위 → 앞뒤 pad 줄 창(겹침 병합·파일 끝 절단) → 글자 상한(charsMax) 안에서 순서대로 실음. 순수.
function windowedBody(fullText, ranges, pad, charsMax) {
  const raw = String(fullText || "");
  const lines = raw.split("\n");
  const endsWithNl = raw.endsWith("\n");
  if (lines.length && lines[lines.length - 1] === "") lines.pop(); // 끝 개행은 줄이 아니다(파일 끝 창이 빈 줄 하나를 더 세지 않게)
  const n = lines.length;
  const wins = [];
  for (const r of [...(ranges || [])].sort((a, b) => a.start - b.start)) {
    const st = Math.max(1, r.start - pad), en = Math.min(n, r.end + pad);
    if (st > n) continue;
    const last = wins[wins.length - 1];
    if (last && st <= last.end + 1) last.end = Math.max(last.end, en); else wins.push({ start: st, end: en });
  }
  let used = 0, truncated = false; const parts = [], kept = [];
  for (const w of wins) {
    if (used >= charsMax) { truncated = true; break; }
    // 창의 마지막 줄 뒤 개행은 원문 그대로 둔다(그 줄이 파일 마지막 줄이 아니거나 파일이 개행으로 끝나면) — 인용 결속은 스냅샷 원문 대조라
    // 개행을 지우면 "const a = 1;\n" 같은 정상 인용이 거부된다(검증 1판 blocker). 줄 수 계산(끝 개행 미계상)과 본문 개행 보존은 별개.
    let t = lines.slice(w.start - 1, w.end).join("\n") + ((w.end < n || endsWithNl) ? "\n" : "");
    if (used + t.length > charsMax) { t = t.slice(0, charsMax - used); truncated = true; }
    parts.push(t); kept.push({ start: w.start, end: w.end }); used += t.length + 1;
    if (truncated) break;
  }
  const label = kept.length ? "변경 주변 " + kept.map((w) => "L" + w.start + "–" + w.end).join(", ") + (truncated ? " (일부)" : "") : "";
  return { text: parts.join("\n"), label, windows: kept, truncated }; // 창 사이는 빈 줄 하나(각 창 본문이 이미 개행으로 끝난다)
}
// 발췌 본문 판독(단일 경로 — 프롬프트·관문·인용 결속·인용 측정이 같은 함수): opts.baseRef 가 있으면 바뀐 부분 주변, 없거나 실패·
// 새 파일·hunk 없음이면 첫머리 폴백. 반환 {ok, body, label, mode}. label 은 발췌 제목에 그대로 실린다.
function excerptBodyFor(repo, f, opts) {
  let full;
  try { full = fs.readFileSync(path.join(repo, f), "utf8"); } catch { return { ok: false, body: "", label: "", mode: "head" }; }
  const baseRef = opts && typeof opts.baseRef === "string" && opts.baseRef.trim() ? opts.baseRef.trim() : null;
  // 파일당 글자=옵션(묶음 3 · opts.charsMax — 실행기가 시도에 스냅샷한 cfg.charsPerFile). 없으면 기본값 · 하드 상한 밖은 상한으로.
  const charsMax = Number.isInteger(opts && opts.charsMax) && opts.charsMax >= 1 ? Math.min(FILE_EXCERPT_MAX, opts.charsMax) : FILE_EXCERPT_MAX; // 미지정=하드 상한(옵션 도입 전 동작)
  if (baseRef) {
    const cr = changedRangesFor(repo, f, baseRef);
    if (cr.ok && cr.ranges.length) {
      const w = windowedBody(full, cr.ranges, EXCERPT_PAD_LINES, charsMax);
      if (w.text.trim()) return { ok: true, body: w.text, label: w.label, mode: "changed" };
    }
  }
  return { ok: true, body: full.slice(0, charsMax), label: "앞부분", mode: "head" }; // 폴백(git 없음·새 파일·hunk 없음·실패)
}

// ── 판정 자료(D-2026-12-23-verdict-retry) ──
// 판정 담당에게 파일 '첫머리 4,000자'를 보내면 큰 파일에서는 제안이 말하는 부분이 들어 있지 않아 '판단할 수 없음'만 나왔다. 글자 상한(파일당 FILE_EXCERPT_MAX)은
// 그대로 두고 무엇을 싣는지만 바꾼다 — 제안이 인용한 줄 > 지금 설명이 정해진 뒤 바뀐 줄 > 새 설명에 나오는 말이 있는 줄 순서로 자리를 채운다. 파일이 상한 안이면 전체.
const ADJ_SIDE_CHARS = 260, ADJ_SIDE_LINES = 6, ADJ_HEAD_CHARS = 500, ADJ_ROUNDS = 4; // 고른 줄 앞뒤로 붙일 분량(한쪽) · 파일 머리(무엇을 하는 파일인지 적힌 자리)
// 제안 글의 낱말(순위 매기기 재료일 뿐 판정에 쓰지 않음): 영문 식별자 3자 이상 · 한글은 조사를 떼려고 앞 두 글자. 지금 설명에 없던 낱말=무게 3, 있던 낱말=1.
function proposalWords(patch) {
  const texts = (v, out) => { if (typeof v === "string") out.push(v); else if (Array.isArray(v)) v.forEach((x) => texts(x, out)); else if (v && typeof v === "object") Object.values(v).forEach((x) => texts(x, out)); return out; };
  const wordsOf = (t) => new Set([...(String(t).match(/[A-Za-z_$][A-Za-z0-9_$]{2,}/g) || []).map((w) => w.toLowerCase()), ...(String(t).match(/[가-힣]{2,}/g) || []).map((w) => w.slice(0, 2))]);
  const pl = (patch && patch.payload) || {};
  const before = wordsOf(texts(pl.expect, []).join(" ")), now = wordsOf(texts({ ...pl, expect: undefined }, []).join(" "));
  return new Map([...now].map((w) => [w, before.has(w) ? 1 : 3]));
}
// 인용 원문 → 줄 범위(1부터 · 줄 끝 문자 차이는 무시). 못 찾으면 null.
function quoteRange(full, quote) {
  const f = String(full).replace(/\r\n?/g, "\n"), q = String(quote || "").replace(/\r\n?/g, "\n").replace(/\n+$/, "");
  const at = q ? f.indexOf(q) : -1; if (at < 0) return null;
  const start = f.slice(0, at).split("\n").length;
  return { start, end: start + q.split("\n").length - 1 };
}
// hint={ quotes:[인용 원문], changed:[{start,end}], words:Map } → {text, label}. 순수.
// 새 설명은 여러 주장을 한 문장에 담으므로, 같은 낱말이 든 줄을 겹쳐 싣지 않고 '아직 안 실린 낱말'이 든 줄부터 고른다(흔한 낱말은 가볍게 · 바뀐 줄은 두 배).
function adjudicationBody(full, hint, charsMax) {
  const raw = String(full || ""), cap = charsMax || FILE_EXCERPT_MAX, h = hint || {};
  if (raw.length <= cap) return { text: raw, label: "파일 전체" };
  const lines = raw.split("\n"), n = lines.length, on = new Set(); let used = 0;
  const costOf = (i) => lines[i - 1].length + 1;
  const spanOf = (st, en) => { // 줄 범위 + 앞뒤 조금(글자·줄 수 상한)
    let a = Math.max(1, st), b = Math.min(n, en);
    for (let k = 0, c = 0; k < ADJ_SIDE_LINES && a > 1 && (c += costOf(a - 1)) <= ADJ_SIDE_CHARS; k++) a--;
    for (let k = 0, c = 0; k < ADJ_SIDE_LINES && b < n && (c += costOf(b + 1)) <= ADJ_SIDE_CHARS; k++) b++;
    return [a, b];
  };
  const add = (a, b) => { const fresh = []; let c = 1; for (let i = a; i <= b; i++) if (!on.has(i)) { fresh.push(i); c += costOf(i); } if (!fresh.length || used + c > cap) return false; fresh.forEach((i) => on.add(i)); used += c; return true; };
  const put = (st, en) => { const [a, b] = spanOf(st, en); return add(a, b) || add(Math.max(1, st), Math.min(n, en)); }; // 앞뒤까지 안 들어가면 그 줄만
  let head = 0; for (let c = 0; head < n && (c += costOf(head + 1)) <= ADJ_HEAD_CHARS;) head++;
  if (head) add(1, head);
  for (const q of h.quotes || []) { const r = quoteRange(raw, q); if (r) put(r.start, r.end); }
  const changed = new Set(); for (const r of h.changed || []) for (let i = Math.max(1, r.start); i <= Math.min(n, r.end); i++) changed.add(i);
  const at = new Map(); // 낱말 → 그 낱말이 든 줄들
  if (h.words instanceof Map && h.words.size) { const low = lines.map((l) => l.toLowerCase()); for (const w of h.words.keys()) { const ls = []; for (let i = 0; i < n; i++) if (low[i].includes(w)) ls.push(i + 1); if (ls.length) at.set(w, ls); } }
  const skip = new Set();
  for (let round = 0; round < ADJ_ROUNDS && used < cap * 0.97; round++) { // 첫 바퀴=낱말마다 한 자리 · 다음 바퀴=자리가 남으면 같은 낱말의 다른 자리
  const left = new Set(round ? at.keys() : [...at.keys()].filter((w) => !at.get(w).some((i) => on.has(i))));
    while (left.size) {
      const score = new Map(); for (const w of left) { const ls = at.get(w), k = h.words.get(w) / (1 + Math.log(ls.length)); for (const i of ls) if (!on.has(i) && !skip.has(i)) score.set(i, (score.get(i) || 0) + k * (changed.has(i) ? 2 : 1)); }
      let best = 0, bs = 0; for (const [i, v] of score) if (v > bs || (v === bs && i < best)) { best = i; bs = v; }
      if (!best) break;
      const before = new Set(on); if (!put(best, best)) { skip.add(best); continue; }
      for (const w of [...left]) if (at.get(w).some((i) => on.has(i) && !before.has(i))) left.delete(w);
    }
  }
  for (const i of [...changed].sort((a, b) => a - b)) { if (used >= cap * 0.97) break; if (!on.has(i)) put(i, i); } // 남는 자리는 바뀐 줄로
  const runs = []; for (const i of [...on].sort((a, b) => a - b)) { const l = runs[runs.length - 1]; if (l && i === l.end + 1) l.end = i; else runs.push({ start: i, end: i }); }
  const w = runs.length ? windowedBody(raw, runs, 0, cap) : { text: "" };
  return w.text.trim() ? { text: w.text, label: "제안과 관련된 줄 " + w.windows.map((x) => "L" + x.start + "–" + x.end).join(", ") + (w.truncated ? " (일부)" : "") } : { text: raw.slice(0, cap), label: "앞부분" };
}

function buildEnrichPrompt(ctx) {
  const sel = excerptSelectionFor(ctx.topo, ctx.changed, ctx.excerptCfg, ctx.excerptSel); // 발췌 범위=실행기가 넘긴 시도 스냅샷 cfg(묶음 3) — 관문과 같은 값 · excerptSel=실행기의 입력 거르기(2026-10-25 · 관문·스냅샷·응답 검사와 같은 값)
  const t = sel.t;
  // 직렬화·발췌 선정은 전부 excerptSelectionFor 한 곳(위 주석 계보: ab-7 민감 경로·6차 표시 노드
  // 자기완결·4~5차 slice 결속 — 관문과의 단일 경로 계약이 추가됨).
  const { nCap, eCap, nodeLines, edgeLines, files, longExcluded, cappedOut } = sel;
  const cfgP = sel.cfg;
  const nodes = nCap.text, edges = eCap.text;
  const shownN = nodeLines.length - nCap.dropped, shownE = edgeLines.length - eCap.dropped;
  const truncNote = (t.totalNodes > shownN || t.totalEdges > shownE)
    ? `(지도 일부만 표시: node ${shownN}/${t.totalNodes} · edge ${shownE}/${t.totalEdges} — 이번 변경과 연결된 항목 우선)` : "";
  // [HARNESS-STRUCTURE-2026-09-11 §B2 (4)] 요청 계획 — 활성 file 노드가 상한이면 add_node 견본을 목록에서 빼고 상태 자료 한 줄만 둔다
  // (지시문이 아니라 자료 · 정본 상수에서 계산). 교체(§B2 (3))로 비울 수 있는 칸이 있으면 add_node 를 유지한다(ctx.rotation — 실행기 판독 · 묶음 3-가).
  const PMc = require(path.join(BR, "project-map.js"));
  const activeN = typeof PMc.activeFileNodeCount === "function" ? PMc.activeFileNodeCount(ctx.topo || { nodes: [] }) : ((ctx.topo && ctx.topo.nodes) || []).filter((n) => n && n.entityType === "file").length;
  // [묶음 3-가] ctx.rotation={enabled, room} — 실행기가 판독한 '교체로 비울 수 있는 칸 수'(정책 켜짐만이 아니라 실제 방출 후보 수 · 0 이면 꺼진 것과 같다)
  const rotRoomP = ctx.rotation && ctx.rotation.enabled && Number.isInteger(ctx.rotation.room) ? Math.max(0, ctx.rotation.room) : (ctx.rotation && ctx.rotation.enabled ? null : 0); // null=수 미상(옛 호출 — 켜짐만)
  const noFree = Math.max(0, PMc.MAX_FILE_NODES - activeN) === 0;
  const mapFull = noFree && !(ctx.rotation && ctx.rotation.enabled && rotRoomP !== 0);
  const mapFullLine = "(지도 상태: 활성 file 노드 " + activeN + "/" + PMc.MAX_FILE_NODES + " · 빈 칸 0 — add_node 는 이번 라운드 출력 계약에 없음)"; // 상태 자료만(지시문 아님 — 구현 검증 1판 보완)
  const rotLine = noFree && !mapFull && Number.isInteger(rotRoomP) && rotRoomP > 0
    ? "(지도 상태: 활성 file 노드 " + activeN + "/" + PMc.MAX_FILE_NODES + " · 빈 칸 0 · 교체로 비울 수 있는 칸 " + rotRoomP + " — add_node 1개마다 오래된 칸 1개가 내려감)" : ""; // 상태 자료만(지시문 아님)
  // 실행기가 호출 직전 스냅샷(ctx.excerptBodies: Map file→body|null)을 넘기면 그 본문을 그대로 싣는다 — 인용 측정과 발송문이 같은 판독을 공유
  // (묶음 1 확인 검증 blocker: 스냅샷과 프롬프트가 따로 읽으면 그 사이의 저장이 측정을 뒤집는다). 없으면(관문·직접 호출) 같은 판독 규칙으로 읽는다.
  const snap = ctx.excerptBodies instanceof Map ? ctx.excerptBodies : null;
  const snapLabels = ctx.excerptLabels instanceof Map ? ctx.excerptLabels : null; // 스냅샷과 같이 온 위치 표기(묶음 2)
  const excerpts = files.map((f) => {
    const r = snap && snap.has(f)
      ? { ok: typeof snap.get(f) === "string", body: snap.get(f), label: snapLabels && typeof snapLabels.get(f) === "string" ? snapLabels.get(f) : "" }
      : excerptBodyFor(ctx.repo, f, { baseRef: ctx.excerptBaseRef, charsMax: cfgP.charsPerFile }); // 관문과 같은 판독 규칙(단일 경로 · 파일당 글자=옵션)
    const title = "### " + f + (r.ok && r.label ? " (" + r.label + ")" : ""); // 위치 표기=자료(지시문 아님) — 어느 부분을 받았는지 모델·사람이 같이 본다
    return title + "\n```\n" + (r.ok ? r.body : "(판독 불가)") + "\n```";
  }).join("\n\n");
  return [
    "당신은 코드 구조 지도의 '의미 보강' 담당이다. 아래 지도 초안과 소스 발췌만 근거로, 지도 항목의 의미를 보강하는 제안을 JSON으로만 출력하라.",
    "",
    "## 지도 초안(노드·엣지)", ...(truncNote ? [truncNote] : []), ...(sel.staleShownN > 0 ? ["(지도 상태: 낡음 표시 칸 " + sel.staleShownN + " — 그 칸을 만든 근거 파일의 내용이 그 뒤 바뀜)"] : []), nodes || "(없음)", edges || "(없음)", // 묶음 3-나 U-4: 자료 줄(지시문 아님) · 낡은 칸 0=종전 바이트
    // 묶음 4(D4 B): 실행기가 넘긴 지난 답 거부 요약(ctx.priorRejection · 기계 분류만)을 자료 절로 — 지시문은 늘리지 않는다(어느 재호출 경로든 같은 절)
    ...(ctx.priorRejection ? ["", EC.priorRejectionSection(ctx.priorRejection)] : []),
    "", "## 소스 발췌", ...(longExcluded ? [`(경로 ${EXCERPT_PATH_MAX}자 초과 파일 ${longExcluded}건 제외)`] : []),
    // 발췌 범위 자료 줄(묶음 3 — 지시문 아님): 옵션 상한에 밀려 안 실린 파일이 있으면 그 사실을 적는다(침묵 상한 금지). 파일당 글자 절단은 각 제목의 '(일부)'가 말한다.
    ...(cappedOut > 0 ? [`(발췌 범위 ${cfgP.files}파일·파일당 ${cfgP.charsPerFile}자 — 프로젝트 설정: 후보 ${files.length + cappedOut}건 중 ${files.length}건만 실림)`] : []),
    excerpts || "(없음)",
    "",
    "## 출력 계약(이 JSON 객체 '만' — 설명·코드펜스 금지)",
    '{"schema":"enrich-result-v1","items":[...]}',
    "items의 각 원소는 다음 중 하나(모든 원소에 evidence:[{file,quote}] 필수 — quote는 위 발췌에 '실제로 존재하는' 원문 그대로. 발췌 밖 원문·보내지 않은 파일의 인용은 그 항목이 자동 제외된다):",
    '- {"op":"add_evidence","targetId":"<실존 node/edge id>","payload":{"evidence":{"kind":"code","ref":"<파일>","note":"<근거 설명>"}},"evidence":[...]}',
    '- {"op":"set_state","targetId":"<실존 id>","payload":{"to":{"confidence":"confirmed"},"expect":{"confidence":"<현재 값>"}},"evidence":[...]} — 확신 상향(하향은 확실한 반증이 있을 때만)',
    '- {"op":"add_anchor","targetId":"<실존 node id>","payload":{"anchor":{"kind":"code","path":"<파일>"}},"evidence":[...]}',
    // relation 어휘는 정본(project-map RELATIONS)에서 그대로 — 2026-08-04 실사고: 여기 하드코딩된 견본
    // 어휘(reads|configures|serves|tests)가 정본 닫힌 열거에 없어, 모델이 견본대로 답하고도 스키마
    // 거부(convert-invalid)로 보강이 멈췄다. 어휘를 두 곳에 두면 또 갈라진다.
    '- {"op":"add_edge","payload":{"edge":{"id":"<새 UUID>","from":"<실존 node id>","to":"<실존 node id>","relation":"' + require(path.join(BR, "project-map.js")).RELATIONS.join("|") + '","state":{"lifecycle":"active","implementation":"runtime","confidence":"candidate"}}},"evidence":[...]} — targetId 금지(relation은 이 목록 값만 허용)',
    '- {"op":"rewrite_label","targetId":"<실존 id>","payload":{"to":{"label":"<개선 라벨>"},"expect":{"label":"<현재 라벨>"}},"evidence":[...],"claims":[{"file":"<파일>","quote":"<원문>","stance":"support"}]}',
    // 해상도 설계 v3 §2-4 — file 노드 견본·조건 고지(상한·유형은 정본 상수에서 생성: 복제 드리프트 금지)
    ...(mapFull ? [mapFullLine] : [    '- {"op":"add_node","payload":{"node":{"id":"<임시 UUID — 변환기가 결정론 id로 교체>","label":"<파일 역할 한 줄(경로 반복 금지)>","entityType":"file","roles":[],"state":{"lifecycle":"active","implementation":"runtime","confidence":"candidate"},"anchors":[{"kind":"<실제 분류: code|test|config>","path":"<발췌에 실린 판독 가능한 코드 계열 파일>"}]}},"evidence":[...]} — targetId 금지·라운드당 최대 ' + require(path.join(BR, "project-map.js")).ENRICH_ADD_NODE_PER_ROUND + '개·anchors 정확히 1개·문서 파일 금지·confidence는 candidate만. 만든 file 노드의 소속 모듈 owns 엣지를 같은 결과에서 add_node "뒤" 순서로 제안 권장(edge from/to에 그 임시 id 사용 가능).', ...(rotLine ? [rotLine] : [])]),
    "확실한 근거가 있는 항목만(0~10개 권장). 근거 없는 추측·발췌 밖 인용 금지. 근거 있는 제안이 없으면 items 를 빈 배열로.", // 2026-10-25: 빈 답=이번 호출 제안 없음(정상 완료 — 형식 위반 아님 · 설계 §2-1)
    "expect(현재 값)는 실행기가 현재 지도에서 다시 채우므로 위 목록의 잘린 값을 그대로 옮겨도 된다 — 다만 키는 to 와 같게 둔다. 결함 항목은 항목 단위로만 버려지고 나머지는 반영된다.",
    // 관문 규칙 고지(2026-08-04 실사고 — 어휘 드리프트와 같은 병: 기계가 강제하는 규칙을 답하는 쪽이
    // 몰라 정답이 불가능했다). 계열 목록은 정본 상수에서 생성 — 문서 파일만 인용한 항목은 전부 거부된다.
    "필수: 각 항목의 evidence에는 코드/테스트/설정 계열 파일(" + require(path.join(BR, "project-map.js")).CODE_EVIDENCE_KINDS.join("/") + " — 확장자 기준 소스·테스트·설정 파일) 최소 1개를 포함하라. 문서(.md/.txt 등)·압축·산출물 파일만 인용한 항목은 자동 거부된다.",
  ].join("\n");
}

// 출력 파싱 — 코드펜스 제거만(bounded 추출)·JSON 파싱 실패=형태 실패(실행기 분류로)
function parseResult(txt) {
  const m = String(txt || "").match(/```(?:json)?\s*([\s\S]*?)```/);
  const body = (m ? m[1] : String(txt || "")).trim();
  try { const o = JSON.parse(body); return { ok: true, result: o }; } catch { return { ok: false, failureKind: "result-invalid", detail: "JSON 파싱 실패: " + body.slice(0, 120) }; }
}

// ── 어댑터 3종 ────────────────────────────────────────────────────────────────
const ENRICH_ADAPTERS = {
  self: (ctx) => {
    // [설계 A-2] 도우미 실행기 동기 형태(지금 쓰는 Claude Code·안전 모드·도구 0·기록 안 남김·빈 임시 폴더 · 옛 판=최소 격리일 때만) · 답 판독(parseResult) 그대로
    const prompt = buildEnrichPrompt(ctx);
    const callId = crypto.randomUUID();
    const r = CH.runClaudeHelperSync({ prompt, timeoutMs: 8 * 60 * 1000, env: process.env, flow: "enrich" });
    if (r.started) recordCliUsage("claude", "map-enrich", callId, ctx.usageContext, prompt.length, String(r.output || "").length);
    // [A-2 · A4·A5] 실행 방식·판 기록(같은 호출 번호 — 시작하지 않은 실패도) · 작업의 프로젝트(configWs)에 옛 방식·너무 오래됨 경보
    try { CH.recordHelperRun({ callId, flow: "map-enrich", repoKey: ctx.usageContext && ctx.usageContext.repoKey, r }); } catch { /* 비차단 */ }
    if (ctx.ws) { try { CH.reportHelperTier(ctx.ws, r); } catch { /* 경보 실패=호출 결과 무영향 */ } }
    if (!r.ok) return { ok: false, detail: (r.key === "cli-missing" ? "cli-not-found" : r.key === "claude-too-old" ? "claude-too-old" : String(r.key || "call-failed")) + " " + String(r.detail || "") };
    return parseResult(r.output);
  },
  economy: (ctx) => {
    const bridge = path.join(BR, "deepseek-bridge.js"); // 브릿지가 bounded repair(원격 1회)+usage(arm enrich) 기록
    const usageEnv = JSON.stringify({ ...(ctx.usageContext || {}), flow: "map-enrich" });
    // [2단계 묶음 1-가] 담당 상태 한 곳 — 설정 1회 판독으로 칸 열쇠와 자식 설정을 함께(같은 계정) · 키 없음=설정 문제 · 실패 문장의 키 값은 가림
    const ek9 = CL.economyCallContext(process.env); const startedAt9 = new Date().toISOString();
    const r = spawnSync(process.execPath, [bridge, "enrich"], { input: buildEnrichPrompt(ctx), encoding: "utf8", timeout: 6 * 60 * 1000, windowsHide: true, env: { ...ek9.env, CODEX_BRIDGE_USAGE_CONTEXT: usageEnv } });
    CL.recordProviderCall(ek9.key, "enrich", { ok: !r.error && r.status === 0, launched: true, configMissing: !!(ek9.keyMissing || ek9.unreadable), detail: ((r.error && (r.error.code || r.error.message)) || `exit=${r.status}`) + " " + String(r.stderr || "").slice(-200), startedAt: startedAt9, secrets: ek9.secrets });
    if (!r.error && r.status === 0) { try { CL.noteReadinessFromCall("economy", ek9.fp, () => CL.economyConfigFp(), "enrich", startedAt9); } catch { /* 증거 기록 실패=보강 결과 무영향 */ } } // [2단계 묶음 1-나-2] 실제 호출 성공=준비 증거(같은 지문 최신 실패일 때만)
    if (r.error && r.error.code === "ETIMEDOUT") return { ok: false, failureKind: "call-timeout", detail: "timeout " + String(r.error.message || "") + " " + String(r.stderr || "").slice(-200) }; // [묶음 C §8-5] 시간 상한 만료 표지로만(종료 신호·출력 문구로 가르지 않음)
    if (r.error || r.status !== 0) return { ok: false, ...(String(r.stderr || "").includes("enrich-shape-fail") ? { failureKind: "result-invalid" } : {}), detail: ((r.error && r.error.message) || `exit=${r.status}`) + " " + String(r.stderr || "").slice(-200) };
    return parseResult(r.stdout);
  },
  precision: (ctx) => {
    let inv;
    try { inv = require(path.join(BR, "codex-bridge.js")).resolveCodex(); }
    catch (e) { return { ok: false, detail: "bridge-load: " + ((e && e.message) || "") }; }
    const target = CL.resolveExecutableForSpawn(inv.file, process.env);
    const pk9 = CL.codexProviderKey(inv); // [2단계 묶음 1-가] 담당 상태 한 곳
    if (!target) { CL.recordProviderCall(pk9, "enrich", { ok: false, launched: false, cliMissing: true, detail: "cli-not-found" }); return { ok: false, detail: "cli-not-found" }; }
    const tmpCwd = fs.mkdtempSync(path.join(os.tmpdir(), "enrich-codex-"));
    const outF = path.join(tmpCwd, "enrich-out.txt");
    try {
      const prompt = buildEnrichPrompt(ctx);
      const callId = crypto.randomUUID();
      const startedAt9 = new Date().toISOString();
      const r = spawnSync(target, [...(inv.args || []), ...CL.codexScoutExecArgs(outF)], { input: prompt, cwd: tmpCwd, encoding: "utf8", timeout: 10 * 60 * 1000, windowsHide: true, shell: !!inv.shell, stdio: ["pipe", "ignore", "pipe"], env: CL.codexScoutExecEnv(process.env, "enrich") });
      let outTxt = "";
      try { outTxt = fs.readFileSync(outF, "utf8").trim(); } catch { /* 실패 판정 */ }
      if (Number.isSafeInteger(r.pid) && r.pid > 0) recordCliUsage("codex", "map-enrich", callId, ctx.usageContext, prompt.length, outTxt.length);
      CL.recordProviderCall(pk9, "enrich", { ok: !r.error && r.status === 0 && !!outTxt, launched: Number.isSafeInteger(r.pid) && r.pid > 0, spawnErrorCode: r.error && r.error.code, detail: ((r.error && (r.error.code || r.error.message)) || `exit=${r.status}`) + " " + String(r.stderr || "").slice(-200), startedAt: startedAt9 });
      if (r.error && r.error.code === "ETIMEDOUT") return { ok: false, failureKind: "call-timeout", detail: "timeout " + String(r.error.message || "") + " " + String(r.stderr || "").slice(-200) }; // [묶음 C §8-5] 시간 상한 만료 표지로만(종료 신호·출력 문구로 가르지 않음)
      if (r.error || r.status !== 0 || !outTxt) return { ok: false, detail: ((r.error && r.error.message) || `exit=${r.status}`) + " " + String(r.stderr || "").slice(-200) };
      return parseResult(outTxt);
    } finally { try { fs.rmSync(tmpCwd, { recursive: true, force: true }); } catch { /* 무해 */ } }
  },
};

// ── Verifier 해소 진입점(1-4 — 부작용 없는 별도 실행) ──────────────────────────
// codex exec --ephemeral 독립 1회: 검증 부작용 5연쇄·계약 주입·phase 표시 물리적 미호출·rollout 무잔재.
// 반환: 해소 레코드 {patchId, opHash, baseDecisionContextHash, verdict, claims}|null(실패=no-verifier park).
function askVerifierResolution(req) {
  // 증분 4 1차 blocker④: 'Verifier 역할 세션 연결 존재'를 자격 게이트로 유지(no-verifier park 계약 보존) —
  // 미연결이면 실행하지 않는다. 실행 자체는 ephemeral 독립 1회(부작용 물리 0 — 정본 v11 부기로 명문화:
  // 역할 세션 resume은 검증 부작용 5연쇄 코드와 결합돼 있어 분리 비용·오염 위험이 더 크다는 P6 동형 결정).
  // 2차 blocker③: 자격 판독=정본 resolveLink 재사용(byWorkspace 우선·bySession은 같은 ws 폴백만).
  // bySession 전수 스캔은 양쪽으로 틀린다 — byWorkspace만 있는 정상 연결(UI 지정)을 no-verifier로 오판하고,
  // 반대로 현재 연결이 아닌 잔존 세션 항목을 자격으로 오인한다. 대시보드·ask와 같은 기준을 본다.
  try {
    const CB9 = require(path.join(BR, "codex-bridge.js"));
    const lk9 = CB9.resolveLink(CB9.loadLinks(), String(req.ws || req.repo || ""));
    if (!lk9 || !lk9.codexSession) return null; // 미연결=no-verifier park(정본 계약 — 연결된 검증 세션이 있어야 자격)
  } catch { return null; } // 판독 불가=자격 불명=park(fail-closed)
  let inv;
  try { inv = require(path.join(BR, "codex-bridge.js")).resolveCodex(); } catch { return null; }
  const target = CL.resolveExecutableForSpawn(inv.file, process.env);
  if (!target) { CL.recordProviderCall(CL.codexProviderKey(inv), "enrich-adjudicate", { ok: false, launched: false, cliMissing: true, detail: "cli-not-found" }); return null; } // [2단계 묶음 1-가] 설정 문제
  const PM = require(path.join(BR, "project-map.js"));
  const opH = PM.opHashOf(req.patch);
  const evList = (req.patch.evidence || []).map((e) => e.ref).filter((f) => !isSensitiveEnrichPath(f)); // ab-7 — 민감 경로는 근거 본문에도 미포함
  // blocker② ab-3: 근거 본문·해시를 '호출 전 같은 판독'으로 캡처 — 해소 레코드는 Verifier가 실제로 본
  // 바이트의 해시에 결속(호출 중 편집=P2 적용 시점 재검증이 거부하는 방향으로 정합).
  const hint9 = req.hints || {}, words9 = proposalWords(req.patch); // [D-2026-12-23-verdict-retry] 어느 줄을 실을지 고르는 재료(실행기가 넘김)
  const preRead = new Map(); // file → {body(전송 발췌), sha(전체 파일 — P2 적용 시점 재검증 대상)}
  for (const f of evList) {
    try {
      const buf = fs.readFileSync(path.join(req.repo, f)), full9 = buf.toString("utf8");
      const cr9 = hint9.baseRef ? changedRangesFor(req.repo, f, hint9.baseRef) : null; // 지금 설명이 정해진 때의 커밋 ~ 지금 파일(그 커밋이 없거나 git 이 아니면 바뀐 줄 없이)
      const b9 = adjudicationBody(full9, { quotes: (hint9.quotes || []).filter((q) => q && q.file === f).map((q) => q.quote), changed: cr9 && cr9.ok ? cr9.ranges : [], words: words9 }, FILE_EXCERPT_MAX);
      preRead.set(f, { body: b9.text, label: b9.label, sha: require("crypto").createHash("sha1").update(buf).digest("hex") });
    }
    catch { preRead.set(f, null); }
  }
  const bodyOf = (f) => { const r = preRead.get(f); return r ? r.body : "(판독 불가)"; };
  const prompt = [
    req.framing === "conflict"
      ? "구조 지도의 '충돌 판정'이다: 서로 다른 두 자동 담당의 결론이 상충한다. 아래 양측 자료를 근거로 새 제안을 지지(support)할지 반박(reject)할지, 판단이 불가하면 inconclusive를 판정하라."
      : "구조 지도 변경 제안의 '해소 판정'이다: 아래 제안과 근거를 검토해 지지(support)/반박(reject)/판정 불가(inconclusive)를 판정하라.",
    "",
    "## 제안(patch)", JSON.stringify({ op: req.patch.operation, targetId: req.patch.targetId, payload: req.patch.payload, rationale: req.patch.rationale, provider: req.patch.provider }, null, 1),
    ...(req.existing ? ["", "## 기존 측(현재 확정 상태의 출처)", JSON.stringify({ provider: req.existing.provider, decisionId: req.existing.decisionId, rationale: req.existing.rationale, evidence: req.existing.evidence, claims: req.existing.claims }, null, 1)] : []),
    "", "## 근거 파일(제시된 범위 안에서만 판정 — 범위 밖 파일 인용은 재제안 사유가 된다)",
    ...evList.map((f) => "### " + f + (preRead.get(f) ? " (" + preRead.get(f).label + ")" : "") + "\n```\n" + bodyOf(f) + "\n```"),
    "",
    "## 출력 계약(이 JSON 객체 '만' — 설명·코드펜스 금지)",
    '{"verdict":"support|reject|inconclusive","claims":[{"file":"<위 근거 파일 중 하나>","quote":"<파일 원문 그대로>","locator":"<위치 설명>","stance":"support|rebut"}]}',
    "support면 지지 claim을 1개 이상 포함하라. 각 claim의 quote는 해당 파일에 실제로 존재해야 한다.",
  ].join("\n");
  const tmpCwd = fs.mkdtempSync(path.join(os.tmpdir(), "enrich-adjud-"));
  const outF = path.join(tmpCwd, "verdict-out.txt");
  try {
    const callId = crypto.randomUUID();
    const startedAt9 = new Date().toISOString();
    const r = spawnSync(target, [...(inv.args || []), ...CL.codexScoutExecArgs(outF)], { input: prompt, cwd: tmpCwd, encoding: "utf8", timeout: 10 * 60 * 1000, windowsHide: true, shell: !!inv.shell, stdio: ["pipe", "ignore", "pipe"], env: CL.codexScoutExecEnv(process.env, "enrich") });
    let outTxt = "";
    try { outTxt = fs.readFileSync(outF, "utf8").trim(); } catch { /* 실패 판정 */ }
    if (Number.isSafeInteger(r.pid) && r.pid > 0) recordCliUsage("codex", "map-adjudicate", callId, req.usageContext, prompt.length, outTxt.length);
    CL.recordProviderCall(CL.codexProviderKey(inv), "enrich-adjudicate", { ok: !r.error && r.status === 0 && !!outTxt, launched: Number.isSafeInteger(r.pid) && r.pid > 0, spawnErrorCode: r.error && r.error.code, detail: ((r.error && (r.error.code || r.error.message)) || `exit=${r.status}`) + " " + String(r.stderr || "").slice(-200), startedAt: startedAt9 }); // [2단계 묶음 1-가]
    if (r.error || r.status !== 0 || !outTxt) return null;
    const pr = parseResult(outTxt);
    if (!pr.ok || !pr.result || !["support", "reject", "inconclusive"].includes(pr.result.verdict)) return null;
    // 해소 레코드 조립(blocker③ ab-3 — 결손 claim 세탁 금지): strict — file이 제시 근거 안·locator 실문자열·
    // stance 정확 열거·quote가 '호출 전 캡처 원문'에 실존해야만 유효. 보정(기본값 채움) 전면 금지 — 이형은
    // 그 claim 폐기. support인데 유효 지지 claim 0=null(no-verifier park — 불완전 증명으로 적용 금지).
    // 인용 실재=응답 관문과 같은 정본(map-enrich quoteInFile — 원문 그대로 또는 줄 끝만 다름 · D-2026-11-01-enrich-quote-line-ends).
    // 실행기 쪽 함수를 못 불러오면 원문 그대로 포함만 인정(종전 · 느슨해지지 않는 쪽).
    let inFile9 = (b, q) => b.includes(q);
    try { const ME9 = require(path.join(BR, "map-enrich.js")); if (typeof ME9.quoteInFile === "function") inFile9 = ME9.quoteInFile; } catch { /* 종전 규칙 */ }
    const claims = (Array.isArray(pr.result.claims) ? pr.result.claims : []).map((c) => {
      if (!c || typeof c !== "object") return null;
      const f9 = String(c.file || "");
      const rec9 = preRead.get(f9);
      if (!rec9) return null; // 제시 근거 밖·판독 불가=폐기
      if (typeof c.locator !== "string" || !c.locator.trim()) return null;
      if (c.stance !== "support" && c.stance !== "rebut") return null;
      if (typeof c.quote !== "string" || !c.quote || !inFile9(rec9.body, c.quote)) return null; // 2차 blocker②(ab-3): 인용 실증='실제 전송한 발췌' 기준 — Verifier가 못 본 4,000자 이후 인용은 증명 불인정
      return { file: f9, contentHash: rec9.sha, locator: c.locator.slice(0, 200), stance: c.stance }; // 해시=호출 전 캡처한 전체 파일(P2 적용 시점 재검증과 같은 축)
    }).filter(Boolean);
    if (pr.result.verdict === "support" && !claims.some((c) => c.stance === "support")) return null;
    return { patchId: req.patch.patchId, opHash: opH, baseDecisionContextHash: req.patch.baseDecisionContextHash, verdict: pr.result.verdict, claims };
  } finally { try { fs.rmSync(tmpCwd, { recursive: true, force: true }); } catch { /* 무해 */ } }
}

module.exports = { isExcerptEligiblePath, excerptSelectionFor, parseHunkRanges, changedRangesFor, windowedBody, EXCERPT_PAD_LINES, isSensitiveEnrichPath, ENRICH_ADAPTERS, buildEnrichPrompt, excerptFilesFor, excerptBodyFor, parseResult, adjudicationBody, proposalWords, askVerifierResolution, sliceTopology, SELF_DENY, FILE_EXCERPT_MAX, FILES_MAX, SLICE_NODES_MAX, SLICE_EDGES_MAX, NODE_ANCHORS_MAX, TOPO_CHARS_MAX, EXCERPT_PATH_MAX };
