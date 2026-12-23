/*
 * P8 — 의미 보강 실행기 저장·순수 계층(정본 MAP-V2-DESIGN 'P8 상세 설계 v10' P8-2·P8-3).
 * 이 파일(3a)은 실행기 본체가 소비하는 프리미티브만: 동의 세대(ws×slot grants·genCounter)·작업 장부
 * (enrich-job-v2 — strict·원자·전용 잠금 RMW·손상=fail-closed)·enrich-result-v1 validator(op별 합타입)·
 * toPatchV2 결정론 변환기(결정론 UUID patchId — rev 세대 포함). 실행기 본체(생명주기·라우터 배선·복구
 * 상태표·provider 호출)는 3b에서 이어진다. LLM 호출·외부 전송 0(순수+로컬 파일).
 */
const fs = require("fs");
const os = require("os");
const path = require("path");
const crypto = require("crypto");
const CL = require(path.join(__dirname, "contract-lib.js"));
const EXC = require(path.join(__dirname, "enrich-excerpt-cfg.js")); // 묶음 3(D3): 발췌 범위 옵션(프로젝트별 계약 mapExcerpt) — 상수·정규화 단일 출처
const EC = require(path.join(__dirname, "enrich-calls.js")); // 묶음 4(D4 B): 새 시도 바로 앞 시도의 답 거부 요약(기계 분류) — 재호출 프롬프트 자료

const BRIDGE_DIR = process.env.CODEX_BRIDGE_HOME || path.join(os.homedir(), ".codex-bridge");
const ENRICH_DIR = path.join(BRIDGE_DIR, "map-enrich");
const sha1 = (s) => crypto.createHash("sha1").update(s).digest("hex");
const repoKeyFor = (repo) => CL.repoKeyForStats(repo);
const consentFileFor = (repo) => path.join(ENRICH_DIR, "consent-" + repoKeyFor(repo) + ".json");
const jobFileFor = (repo) => path.join(ENRICH_DIR, repoKeyFor(repo) + ".job.json");
const deferredFileFor = (repo) => path.join(ENRICH_DIR, repoKeyFor(repo) + ".deferred.json");
const verdictFileFor = (repo) => path.join(ENRICH_DIR, repoKeyFor(repo) + ".verdict.json"); // 확인 대기 판정의 진행 · 마지막 결과(화면용 — D-2026-12-23-verdict-retry)
// 소화 기준점(2026-08-04 사용자 결정 — 보강 입력 기준점 교체): 보강 입력이 '미커밋 작업트리 변경'뿐이면
// 턴마다 곧바로 커밋하는 작업 방식에서 커밋된 코드 변경이 영영 입력에 안 보인다(조건부 입력 기아 —
// 보관함 0fb9ce8c). 기준점을 '지도가 마지막으로 소화한 커밋'으로 옮겨, 그 이후의 커밋 변경도 입력에
// 합류시킨다(자동커밋·수동작업 워크플로 무관 — 특수 분기 아님). git 기반 저장소 전용(historyless는
// 인벤토리 내용 비교가 이미 전량 커버). 부속 파일=best-effort: 없거나 손상이면 종전 입력(무회귀).
const OID_RE = /^[0-9a-f]{40}$|^[0-9a-f]{64}$/i; // git 객체 id — sha1(40)·sha256(64) 둘 다(확인 검증 blocker: 40자 고정은 SHA-256 저장소의 기준점을 만들지 못함)
const consumedFileFor = (repo) => path.join(ENRICH_DIR, repoKeyFor(repo) + ".consumed.json");
function readConsumedBaseline(repo) {
  try {
    const o = JSON.parse(fs.readFileSync(consumedFileFor(repo), "utf8"));
    return o && typeof o === "object" && !Array.isArray(o) && OID_RE.test(String(o.head || "")) ? o : null; // [§B2] sha1 40 | sha256 64
  } catch { return null; }
}
function writeConsumedBaseline(repo, head, mapId) {
  try {
    if (!OID_RE.test(String(head || ""))) return false; // [§B2] sha1 40 | sha256 64
    fs.mkdirSync(ENRICH_DIR, { recursive: true });
    fs.writeFileSync(consumedFileFor(repo), JSON.stringify({ head: String(head), mapId: String(mapId || ""), at: new Date().toISOString() }));
    return true;
  } catch { return false; }
}
// 기준점 이후의 커밋된 변경 파일을 입력에 합류(순수 계산은 아님 — git 호출·실패=종전 입력 그대로).
function expandChangedWithConsumedDelta(repo, changed, endHead) {
  if (!Array.isArray(changed)) return changed; // 산출 불가(unknown)는 그대로 — 추측 확장 금지
  // 끝점=호출자가 '한 번' 캡처한 커밋(확인 검증 blocker 재등장): 여기서 HEAD를 다시 조회하면 두 조회
  // 사이에 낀 커밋이 발췌 없이 소화 처리된다. 끝점 부재=확장 안 함(기준점도 그때 안 찍히므로 무손실).
  if (!OID_RE.test(String(endHead || ""))) return changed; // [§B2] sha1 40 | sha256 64
  const base = readConsumedBaseline(repo);
  if (!base) return changed;
  try {
    const { spawnSync } = require("child_process");
    // -z(NUL 구분·인용 해제 — 검증 blocker): 기본 core.quotePath=true면 비ASCII 경로가 C식 8진수+따옴표로
    // 인코딩돼 확장자 판정·판독이 전부 어긋난다(한글 파일명 .js가 doc으로 세탁). NUL 구분 출력은 원문 경로.
    const g = spawnSync("git", ["-c", "safe.directory=*", "-C", repo, "diff", "--name-only", "-z", base.head + ".." + endHead], { encoding: "utf8", timeout: 5000, windowsHide: true });
    if (g.status !== 0) return changed; // 기준 커밋 소실(리베이스 등)=종전 입력(보수)
    const extra = String(g.stdout || "").split("\0").filter(Boolean) // trim 금지(확인 보완 — 선행 공백 파일명 원문 보존)
      .filter((f) => !String(f).replace(/\\/g, "/").startsWith("project-map/")); // 자체 산출물 제외(⑦a 필터와 동형)
    return [...new Set([...changed, ...extra])];
  } catch { return changed; }
}

function readJson3(f) {
  let raw;
  try { raw = fs.readFileSync(f, "utf8"); } catch (e) { return e && e.code === "ENOENT" ? { st: "absent" } : { st: "unreadable" }; }
  try { const d = JSON.parse(raw); return d && typeof d === "object" && !Array.isArray(d) ? { st: "ok", data: d } : { st: "invalid" }; } catch { return { st: "invalid" }; }
}

// ── 동의 세대(P8-2 — 1차 blocker②+2차 f-5cb42200+3차 genCounter) ──────────────────
// grants=(ws,slot)별 독립 레코드(upsert — 타 창 보존[ab-2])·ws 키=normWs 정규화·genCounter=파일 수준 전역
// 단조 증가(grant 삭제에도 잔존 — 재동의가 이전 gen을 재사용하는 경로를 상태로 차단). 기존 bootstrap 동의·
// 기존 mapMode 저장은 자동 실행 자격이 아니다(소급 금지 — 이 파일의 grant만 자격).
function readEnrichConsent(repo) {
  const r = readJson3(consentFileFor(repo));
  if (r.st === "absent") return { st: "ok", genCounter: 0, grants: [] }; // 부재=무동의(정상)
  if (r.st !== "ok") return { st: "damaged" }; // 손상=fail-closed(자동 실행 정지·무동의 위장 금지)
  const d = r.data;
  if (d.schema !== "enrich-consent-v1" || !Number.isInteger(d.genCounter) || d.genCounter < 0 || !Array.isArray(d.grants)) return { st: "damaged" };
  const seen = new Set();
  for (const g of d.grants) {
    if (!g || typeof g !== "object" || typeof g.ws !== "string" || !g.ws || (g.slot !== "ko" && g.slot !== "en")
      || typeof g.selfAuto !== "boolean" || !(g.paidMode === null || ["economy", "precision", "auto"].includes(g.paidMode))
      || !Number.isInteger(g.gen) || g.gen < 1 || g.gen > d.genCounter || typeof g.grantedAt !== "string") return { st: "damaged" };
    const k = CL.normWs(g.ws) + "|" + g.slot;
    if (seen.has(k)) return { st: "damaged" }; // 중복 (ws,slot)=단조 불변식 위반(fail-closed)
    seen.add(k);
  }
  return { st: "ok", genCounter: d.genCounter, grants: d.grants };
}
function withConsentLock(repo, fn) { return withLedgerLock(repo, consentFileFor(repo) + ".lock", fn); }
// upsert — 반환 {ok, gen} / {ok:false, reason}
function grantEnrichConsent(repo, opts) {
  const o = opts || {};
  const ws = CL.normWs(String(o.ws || ""));
  // 3a 검증 1차(ab-2): slot·paidMode는 strict — 이형을 조용히 정규화하면 잘못된 호출이 기존 (ws,slot)
  // 동의를 덮거나 다른 슬롯 자격으로 이어진다. 이형=거부.
  if (o.slot !== "ko" && o.slot !== "en") return { ok: false, reason: "slot-invalid" };
  const slot = o.slot;
  if (!ws) return { ok: false, reason: "ws-required" };
  if (!(o.paidMode === null || ["economy", "precision", "auto"].includes(o.paidMode))) return { ok: false, reason: "paid-mode-invalid" };
  if (typeof o.selfAuto !== "boolean") return { ok: false, reason: "selfauto-invalid" }; // 2차(ab-2): 이형이 false로 정규화돼 기존 동의를 덮는 경로 차단
  const selfAuto = o.selfAuto;
  const paidMode = o.paidMode;
  const w = withConsentLock(repo, () => {
    let cur = readEnrichConsent(repo);
    if (cur.st !== "ok") { // 손상 위 기록 금지 — 대신 치우고(보존) 새 장부에 쓴다(자기치유)
      const qc = quarantineLedger(repo, "consent", ws, cur.detail, { locked: true });
      if (!qc.ok) return { ok: false, reason: "consent-damaged" };
      cur = readEnrichConsent(repo);
      if (cur.st !== "ok") return { ok: false, reason: "consent-damaged" };
    }
    const gen = cur.genCounter + 1;
    const grants = cur.grants.filter((g) => !(CL.normWs(g.ws) === ws && g.slot === slot));
    grants.push({ ws, slot, selfAuto, paidMode, gen, grantedAt: new Date().toISOString() });
    const next = { schema: "enrich-consent-v1", genCounter: gen, grants };
    return CL.atomicWrite(consentFileFor(repo), JSON.stringify(next, null, 1)) ? { ok: true, gen } : { ok: false, reason: "write-failed" };
  });
  if (!w.ok) return { ok: false, reason: "lock" };
  return w.result;
}
function revokeEnrichConsent(repo, wsIn, slotIn) {
  const ws = CL.normWs(String(wsIn || ""));
  if (slotIn !== "ko" && slotIn !== "en") return { ok: false, reason: "slot-invalid" };
  const slot = slotIn;
  const w = withConsentLock(repo, () => {
    let cur = readEnrichConsent(repo);
    if (cur.st !== "ok") { // 끄기도 손상 위에서는 치우고 새 장부로(자기치유)
      const qc = quarantineLedger(repo, "consent", ws, cur.detail, { locked: true });
      if (!qc.ok) return { ok: false, reason: "consent-damaged" };
      cur = readEnrichConsent(repo);
      if (cur.st !== "ok") return { ok: false, reason: "consent-damaged" };
    }
    const grants = cur.grants.filter((g) => !(CL.normWs(g.ws) === ws && g.slot === slot));
    const next = { schema: "enrich-consent-v1", genCounter: cur.genCounter, grants }; // genCounter 잔존(단조 유지)
    return CL.atomicWrite(consentFileFor(repo), JSON.stringify(next, null, 1)) ? { ok: true } : { ok: false, reason: "write-failed" };
  });
  if (!w.ok) return { ok: false, reason: "lock" };
  return w.result;
}
function findGrant(consent, wsIn, slotIn) {
  if (!consent || consent.st !== "ok") return null;
  if (slotIn !== "ko" && slotIn !== "en") return null; // 이형 slot 조회=무자격(다른 슬롯 grant 반환 금지)
  const ws = CL.normWs(String(wsIn || ""));
  return consent.grants.find((g) => CL.normWs(g.ws) === ws && g.slot === slotIn) || null;
}

// ── 작업 장부(enrich-job-v2 — 2층: semantic job+provider attempts. strict·원자·전용 잠금 RMW) ──
const JOB_PHASES = ["open", "done", "parked"];
const ATTEMPT_PHASES = ["running", "applying", "done", "failed", "parked"];
// 3a 검증 1차 blocker①: strict=미지 필드 거부+내용 검증(results·currentPatch·resolutions·UUID 배열)까지 —
// 3b가 이 장부를 재개 정본으로 신뢰하므로 이형이 통과하면 item 건너뜀·오재개·잘못된 patch 재투입.
// retryFrom: 사용자가 명시로 '다시 시도'한 시점의 시도 개수. 그 앞의 실패는 라우팅 판단에서 제외한다
// (2차 blocker①: 옛 실패 플래그가 남아 명시 재시도가 새 호출 없이 곧바로 같은 보류로 돌아갔다).
const JOB_KEYS = ["schema", "jobKey", "mapId", "authorityHash", "decisionContextHash", "mode", "configWs", "slot", "phase", "startedAt", "finishedAt", "parkedReason", "sourceFp", "retryFrom", "resumes", "attempts", "rotationPartial", "parkSeen"]; // rotationPartial: [§B2 (3)] 교체 부분 상태(선택·null 허용)
// failureStage/failureCode/failureFile: 실패를 사람이 읽을 수 있게 '구조'로도 남긴다(2026-07-29 설계 상의 결론).
// failReason 자유 문자열만 남기면 화면이 내부 표현을 그대로 노출하거나, 호출 실패와 결과 거부를 구분하지 못한다.
const ATTEMPT_KEYS = ["attemptId", "provider", "consentGen", "phase", "startedAt", "excerptBase", "excerptCfg", "priorAttached", "sourceFp", "results", "cursor", "resolutions", "citation", "failReason", "failureStage", "failureCode", "failureFile", "failureDetail", "droppedItems", "sourceIdx", "parkedReason", "finishedAt", "excerptSent"]; // sourceIdx: results.items[k] 가 담당 응답의 몇 번째 항목이었는지(관문 제외로 압축된 배열의 원래 색인) // droppedItems: 1단계 관문에서 항목 단위로 제외된 항목(결정 D-2026-09-18-enrich-item-gate)
// 단계와 코드는 닫힌 열거다(화면이 이 값만 보고 문구를 고른다 — 모르는 값은 화면이 '알 수 없음'으로 표시).
const FAILURE_STAGES = ["call", "response", "validation", "conversion"];
const FAILURE_CODES = ["process-failed", "call-timeout", "empty-output", "parse-invalid", "schema-invalid", "evidence-mismatch", "evidence-unreadable", "evidence-outside-excerpt", "convert-invalid"]; // evidence-outside-excerpt=보낸 발췌 밖(또는 보내지 않은 파일) 인용(묶음 2 · D1) · call-timeout=호출이 시간 상한에 걸려 끊김(묶음 C §8-5)
// 자동 재시도 1회 대상인 마지막 시도인가(실행기 판정 — 화면 extension.ts enrichNextAuto·enrichHumanActionNeeded 와 같은 결론이어야 함 · 묶음 4 동형 계약):
// ① 답이 도착한 뒤 거부된 단계(response·validation·conversion) ② [묶음 C §8-5 · C-7] 호출이 시간 상한에 걸려 끊긴 경우(call · call-timeout — 실행 결과의 시간 초과 표지로만 남음).
// 그 밖의 호출 실패(실행 파일 없음·설정·연결 등 process-failed)는 다시 불러도 같은 환경 문제일 공산이 커 사람 몫 그대로.
function autoRetryAttempt(a) {
  if (!a) return false;
  const st = String(a.failureStage || "");
  if (["response", "validation", "conversion"].includes(st)) return true;
  return st === "call" && a.failureCode === "call-timeout";
}
// 항목 제외 단계(닫힌 열거): shape=형태 · id=대상 미실존 · evidence=근거 인용 불일치/판독 불가 · cap=노드 상한
const DROP_STAGES = ["shape", "id", "evidence", "cap", "convert"]; // convert=변환 단계(패치 형태·변환 시점 재실증) 결함
// 재개 사건(닫힌 열거 — 묶음 1 '호출 횟수 표시', 계획 ENRICH-NEXT-AXES-PLAN §3): retryFrom 을 옮기는 다섯 경로가 같은 잠금 안에서
// 원인을 남긴다 — 작업 장부만으로 자동·수동·자기치유 재개를 구별하기 위해(경로 로그·실행 사건은 best-effort 라 표시 권위가 아님).
const RESUME_KINDS = ["input-doc-only", "not-ready", "source-changed", "auto-retry", "manual", "legacy-unknown"]; // legacy-unknown=이전 판(재개 사건 기록 이전)에서 시작된 작업 — 그 앞 구간의 재시도는 미상
const CITATION_KEYS = ["total", "inExcerpt", "outside", "filesCited", "filesSent"];
const CURSOR_KEYS = ["nextIndex", "rev", "currentPatch", "super", "appliedPatchIds", "evExtra", "oosUsed"];
const SUPER_KEYS = ["fromPatchId", "fromOpHash", "toRev", "phase"];
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const FP_RE = /^[0-9a-f]{40}$/;
function unknownKey(obj, allowed) { const k = Object.keys(obj).find((x) => !allowed.includes(x)); return k || null; }
// EnrichItem '형태' strict(3차 f-b74df6a1 — 장부·결과 validator 공용: ID 실존 검사만 제외한 전 규칙).
// 반환 null(정상)|오류 문자열.
function itemShapeError(it) {
  if (!it || typeof it !== "object" || Array.isArray(it)) return "이형";
  const ITEM_KEYS = { target: ["op", "targetId", "payload", "evidence"], add_edge: ["op", "payload", "evidence"], add_node: ["op", "payload", "evidence"], rewrite_label: ["op", "targetId", "payload", "evidence", "claims"] };
  const allow = ENRICH_TARGET_OPS.includes(it.op) ? ITEM_KEYS.target : ITEM_KEYS[it.op];
  if (!allow) return "미지 op(" + String(it.op) + ")";
  { const u = Object.keys(it).find((k) => !allow.includes(k)); if (u) return "미지 필드(" + u + ")"; }
  const evOk = Array.isArray(it.evidence) && it.evidence.length > 0 && it.evidence.every((e) => e && typeof e === "object" && typeof e.file === "string" && !!e.file && typeof e.quote === "string" && !!e.quote && Object.keys(e).length === 2);
  if (!evOk) return "evidence[{file,quote}] 필수";
  if (!it.payload || typeof it.payload !== "object" || Array.isArray(it.payload)) return "payload 필수";
  const allowP = (() => { try { return require(path.join(__dirname, "project-map.js")).PAYLOAD_KEYS_V2[it.op] || []; } catch { return []; } })();
  if (it.op !== "add_edge" && Object.keys(it.payload).some((k) => !allowP.includes(k))) return "payload 잉여 키";
  if (ENRICH_TARGET_OPS.includes(it.op) || it.op === "rewrite_label") {
    if (typeof it.targetId !== "string" || !it.targetId) return "targetId 필수";
  }
  if (it.op === "add_edge") {
    { const u = Object.keys(it.payload).find((k) => k !== "edge"); if (u) return "payload 미지 필드(" + u + ")"; }
    const e9 = it.payload.edge;
    if (!e9 || typeof e9 !== "object" || Array.isArray(e9)) return "payload.edge 필수";
  }
  if (it.op === "add_node") { // 해상도 설계 v3 §2-2b — 정적 자격(문맥 무관 부분: 장부 재판독도 같은 규칙)
    const n9 = it.payload.node;
    if (!n9 || typeof n9 !== "object" || Array.isArray(n9)) return "payload.node 필수";
    const PM9 = (() => { try { return require(path.join(__dirname, "project-map.js")); } catch { return null; } })();
    if (PM9) { const ne = PM9.validateNode(n9); if (ne.length) return "add_node: node 스키마 위반(" + ne[0] + ")"; }
    if (n9.entityType !== "file") return "add_node: entityType=file만 허용(상위 구조 신설은 보강 권한 밖)";
    if (!Array.isArray(n9.anchors) || n9.anchors.length !== 1) return "add_node: anchors는 정확히 1개";
    const a9 = n9.anchors[0];
    const kindWant = evidenceKindOf(a9.path);
    if (a9.kind !== kindWant) return "add_node: anchor.kind 불일치(kind 세탁 차단 — 실제 분류=" + kindWant + ")";
    if (PM9 && !PM9.CODE_EVIDENCE_KINDS.includes(a9.kind)) return "add_node: 코드 계열 파일만(code/test/config — 문서 파일 노드화 금지)";
    if (!n9.state || n9.state.confidence !== "candidate") return "add_node: confidence=candidate 강제(태생 confirmed 금지)";
  }
  if (it.op === "rewrite_label") {
    const cOk = Array.isArray(it.claims) && it.claims.length > 0 && it.claims.every((c) => c && typeof c === "object" && typeof c.file === "string" && !!c.file && typeof c.quote === "string" && !!c.quote && ["support", "rebut"].includes(c.stance) && Object.keys(c).length === 3);
    if (!cOk) return "claims strict 위반";
  }
  return null;
}
function validateJob(d) {
  if (!d || typeof d !== "object" || Array.isArray(d)) return "이형";
  if (d.schema !== "enrich-job-v2") return "schema";
  { const u = unknownKey(d, JOB_KEYS); if (u) return "미지 필드:" + u; }
  for (const k of ["jobKey", "mapId", "authorityHash", "mode", "configWs", "slot", "startedAt"]) if (typeof d[k] !== "string" || !d[k]) return "필드:" + k;
  if (!["self", "economy", "precision", "auto"].includes(d.mode)) return "mode 열거"; // 3차: 미지 열거값 차단
  if (d.slot !== "ko" && d.slot !== "en") return "slot 열거";
  // [§B2 (3)] rotationPartial — 없음|null|{victimId UUID, objectFormat sha1|sha256, head(형식 결속 40|64hex), at ISO} 정확 4키(이형=손상 · 정본 VerificationBasis 와 같은 규칙)
  if (d.rotationPartial !== undefined && d.rotationPartial !== null) {
    const rp = d.rotationPartial;
    const okRp = rp && typeof rp === "object" && !Array.isArray(rp) && Object.keys(rp).length === 4 && UUID_RE.test(String(rp.victimId || ""))
      && (rp.objectFormat === "sha1" || rp.objectFormat === "sha256") && typeof rp.head === "string" && (rp.objectFormat === "sha1" ? /^[0-9a-f]{40}$/i.test(rp.head) : /^[0-9a-f]{64}$/i.test(rp.head))
      && typeof rp.at === "string" && !Number.isNaN(Date.parse(rp.at));
    if (!okRp) return "rotationPartial";
  }
  // [묶음 4 — 설계 §5-2] parkSeen — 없음|{attemptId 0 이상 정수, inputFp sha1, at ISO} 정확 3키(보류 중 관찰한 입력 지문 · 표시 전용 · 이형=손상)
  if (d.parkSeen !== undefined) {
    const ps = d.parkSeen;
    const okPs = ps && typeof ps === "object" && !Array.isArray(ps) && Object.keys(ps).length === 3 && Number.isInteger(ps.attemptId) && ps.attemptId >= 0
      && typeof ps.inputFp === "string" && FP_RE.test(ps.inputFp) && typeof ps.at === "string" && !Number.isNaN(Date.parse(ps.at));
    if (!okPs) return "parkSeen";
  }
  if (!UUID_RE.test(d.mapId)) return "mapId 형식(UUID)"; // 7차 f-b74df6a1
  if (!FP_RE.test(d.authorityHash)) return "authorityHash 형식(sha1)";
  if (d.decisionContextHash !== null && !(typeof d.decisionContextHash === "string" && FP_RE.test(d.decisionContextHash))) return "decisionContextHash";
  if (d.jobKey !== jobKeyOf(d.mapId, d.authorityHash, d.decisionContextHash)) return "jobKey 공식 결속(멱등키=mapId+authorityHash[+dch] — 임의 키는 같은 세대를 다른 job으로 위장해 재과금 재개)"; // 7차
  if (!JOB_PHASES.includes(d.phase)) return "phase";
  if (d.finishedAt !== undefined && typeof d.finishedAt !== "string") return "finishedAt";
  if (d.sourceFp !== undefined && !FP_RE.test(String(d.sourceFp))) return "sourceFp"; // 수렴 장치(3b 1차 blocker⑤ 재설계 — 소스 상태 지문: authority가 아니라 입력에 결속)
  if (d.parkedReason !== undefined && typeof d.parkedReason !== "string") return "parkedReason";
  if (!Array.isArray(d.attempts)) return "attempts";
  // 2차: attemptId=0..n-1 순번 유일(정본 — 중복 id는 유료 attempt 식별 혼선)
  if (d.retryFrom !== undefined && (!Number.isInteger(d.retryFrom) || d.retryFrom < 0 || d.retryFrom > d.attempts.length)) return "retryFrom";
  if (d.resumes !== undefined) { // 재개 사건 목록(선택 — 옛 기록 부재 허용): 닫힌 kind·ISO 시각·fromAttempts 정수·단조(추가만)
    if (!Array.isArray(d.resumes)) return "resumes"; // 길이 상한 없음 — attempts 와 같은 규칙(상한이 있으면 그 뒤 재시도가 막힌다 · 검증 1판 blocker ab-6)
    let prevFrom9 = -1;
    for (const r of d.resumes) {
      if (!r || typeof r !== "object" || Array.isArray(r)) return "resumes 이형";
      { const u = unknownKey(r, ["kind", "at", "fromAttempts"]); if (u) return "resumes 미지 필드:" + u; }
      if (!RESUME_KINDS.includes(r.kind) || typeof r.at !== "string" || Number.isNaN(Date.parse(r.at))) return "resumes 필드";
      if (!Number.isInteger(r.fromAttempts) || r.fromAttempts < 0 || r.fromAttempts < prevFrom9 || r.fromAttempts > d.attempts.length) return "resumes fromAttempts(단조·상한)";
      prevFrom9 = r.fromAttempts;
    }
  }
  for (let i9 = 0; i9 < d.attempts.length; i9++) { const a9 = d.attempts[i9]; if (!a9 || a9.attemptId !== i9) return "attemptId 순번(" + i9 + ")"; }
  for (const a of d.attempts) {
    if (!a || typeof a !== "object" || Array.isArray(a)) return "attempt 이형";
    { const u = unknownKey(a, ATTEMPT_KEYS); if (u) return "attempt 미지 필드:" + u; }
    if (!Number.isInteger(a.attemptId) || a.attemptId < 0) return "attemptId";
    if (!["self", "economy", "precision"].includes(a.provider)) return "attempt provider";
    if (!Number.isInteger(a.consentGen) || a.consentGen < 1) return "consentGen(>=1 — self도 selfAuto grant 세대 동결 필수: 무과금이어도 AI 호출+전송이라 동의 없는 attempt는 장부 경계에서 차단[8차 ab-7])";
    if (!ATTEMPT_PHASES.includes(a.phase)) return "attempt phase";
    if (typeof a.startedAt !== "string") return "attempt startedAt";
    if (a.sourceFp !== undefined && !FP_RE.test(String(a.sourceFp))) return "attempt sourceFp"; // 호출 시점 소비 지문(5차 — 재개 done이 사후 지문을 도장으로 쓰는 오염 차단)
    if (a.excerptBase !== undefined && a.excerptBase !== null && !(typeof a.excerptBase === "string" && OID_RE.test(a.excerptBase))) return "attempt excerptBase"; // 발송 시점 발췌 기준 커밋(선택 — 옛 기록 부재 허용 · null=첫머리 판독 · 별칭 "HEAD" 금지)
    if (a.excerptCfg !== undefined && !EXC.validExcerptCfg(a.excerptCfg)) return "attempt excerptCfg"; // 발송 시점 발췌 범위(묶음 3 · 선택 — 옛 기록 부재 허용 · 정확히 {files, charsPerFile} 정수·범위 안)
    if (a.priorAttached !== undefined && a.priorAttached !== true) return "attempt priorAttached";
    if (a.excerptSent !== undefined) { // 묶음 2(§3-4): 이번 시도가 실제로 보낸 발췌 파일과 호출 직전 지문(선택 — 옛 기록 부재 허용) · 발췌 하드 상한 20 이하
      if (!Array.isArray(a.excerptSent) || a.excerptSent.length > 20) return "attempt excerptSent";
      for (const e of a.excerptSent) { if (!e || typeof e !== "object" || Array.isArray(e) || unknownKey(e, ["path", "fp"]) || typeof e.path !== "string" || !e.path || e.path.length > 1000 || typeof e.fp !== "string" || !CARRY_FP_RE.test(e.fp)) return "attempt excerptSent 항목"; }
    } // 묶음 4: 이 시도의 호출에 지난 답의 제외 이유를 붙였다는 표식(선택 — true 만 · 부재=붙이지 않음/옛 기록)
    if (a.failReason !== undefined && typeof a.failReason !== "string") return "attempt failReason";
    if (a.citation !== undefined) { // 인용 측정(선택·관찰 전용): 정수 5개·inExcerpt+outside=total
      const c = a.citation;
      if (!c || typeof c !== "object" || Array.isArray(c)) return "attempt citation";
      { const u = unknownKey(c, CITATION_KEYS); if (u) return "citation 미지 필드:" + u; }
      for (const k of CITATION_KEYS) if (!Number.isInteger(c[k]) || c[k] < 0) return "attempt citation " + k;
      if (c.inExcerpt + c.outside !== c.total) return "attempt citation 합";
    }
    if (a.failureStage !== undefined && !FAILURE_STAGES.includes(a.failureStage)) return "attempt failureStage";
    if (a.failureCode !== undefined && !FAILURE_CODES.includes(a.failureCode)) return "attempt failureCode";
    // [§B2 (4)] 구조화 실패 사유(선택) — 닫힌 모양만(file-cap: have·cap·active 정수). 이형=손상(strict).
    if (!validFailureDetail(a.failureDetail)) return "attempt failureDetail";
    if (a.droppedItems !== undefined) { // 항목 단위 제외 기록(선택) — 닫힌 모양만
      if (!Array.isArray(a.droppedItems) || a.droppedItems.length > RESULT_MAX_ITEMS) return "attempt droppedItems";
      for (const d of a.droppedItems) {
        if (!d || typeof d !== "object" || Array.isArray(d)) return "attempt droppedItems 이형";
        { const u = unknownKey(d, ["index", "op", "stage", "reason", "detail"]); if (u) return "droppedItems 미지 필드:" + u; }
        if (!Number.isInteger(d.index) || d.index < 0 || typeof d.op !== "string" || !DROP_STAGES.includes(d.stage) || typeof d.reason !== "string" || d.reason.length > 200) return "attempt droppedItems 필드";
        if (!validFailureDetail(d.detail)) return "attempt droppedItems detail";
      }
    }
    // 저장소 상대경로만 — 절대경로·상위 탈출은 화면으로 내보낼 값이 아니다.
    if (a.failureFile !== undefined && (typeof a.failureFile !== "string" || !a.failureFile || a.failureFile.length > 260 || /^([a-zA-Z]:|[\\/])/.test(a.failureFile) || a.failureFile.split(/[\\/]/).includes(".."))) return "attempt failureFile";
    if (a.parkedReason !== undefined && typeof a.parkedReason !== "string") return "attempt parkedReason";
    if (a.finishedAt !== undefined && typeof a.finishedAt !== "string") return "attempt finishedAt";
    if (a.results !== undefined) { // typed 결과 전문 — EnrichItem 형태 strict 전면(3차 f-b74df6a1: op만 보면 malformed가 수신 완료로 위장)
      const rs9 = a.results;
      if (!rs9 || typeof rs9 !== "object" || Array.isArray(rs9) || rs9.schema !== "enrich-result-v1" || !Array.isArray(rs9.items)) return "attempt results";
      { const u = unknownKey(rs9, ["schema", "items"]); if (u) return "results 미지 필드:" + u; }
      if (rs9.items.length > RESULT_MAX_ITEMS) return "results items 수 상한(0~" + RESULT_MAX_ITEMS + ")"; // 4차: 실 validator와 동형 상한 · 2026-10-25: 0건=빈 답(이번 호출 제안 없음)도 유효(설계 §2-1)
      try { if (JSON.stringify(rs9).length > RESULT_MAX_CHARS) return "results 크기 상한"; } catch { return "results 직렬화 불가"; }
      for (let k9 = 0; k9 < rs9.items.length; k9++) { const se = itemShapeError(rs9.items[k9]); if (se) return "results.items[" + k9 + "] " + se; }
    }
    if (a.sourceIdx !== undefined) { // 원래 응답 색인 매핑(선택) — 오름차순 정수, results 와 길이 일치
      if (!Array.isArray(a.sourceIdx) || a.sourceIdx.some((v, k) => !Number.isInteger(v) || v < 0 || (k > 0 && v <= a.sourceIdx[k - 1]))) return "attempt sourceIdx";
      if (a.results !== undefined && a.results && Array.isArray(a.results.items) && a.sourceIdx.length !== a.results.items.length) return "attempt sourceIdx 길이";
    }
    if (a.resolutions !== undefined) {
      if (!Array.isArray(a.resolutions)) return "resolutions";
      for (const r9 of a.resolutions) {
        if (!r9 || typeof r9 !== "object" || Array.isArray(r9)) return "resolution 레코드";
        { const u = unknownKey(r9, ["patchId", "opHash", "baseDecisionContextHash", "verdict", "claims"]); if (u) return "resolution 미지 필드:" + u; }
        if (!UUID_RE.test(String(r9.patchId)) || !FP_RE.test(String(r9.opHash)) || !FP_RE.test(String(r9.baseDecisionContextHash)) || !["support", "reject", "inconclusive"].includes(r9.verdict) || !Array.isArray(r9.claims)) return "resolution 레코드";
        if (r9.verdict === "support" && (r9.claims.length < 1 || !r9.claims.some((c) => c && c.stance === "support"))) return "resolution 모순(support는 지지 claim>=1 — P2 적용기 동형·reject/inconclusive는 빈 claims 허용[적용 입력이 아님])";
        for (const c9 of r9.claims) { // 2차: claims 내용 strict — null·미지 필드 승인 차단
          if (!c9 || typeof c9 !== "object" || Array.isArray(c9)) return "resolution claim";
          { const u = unknownKey(c9, ["file", "contentHash", "locator", "stance"]); if (u) return "claim 미지 필드:" + u; }
          if (typeof c9.file !== "string" || !c9.file || !FP_RE.test(String(c9.contentHash)) || typeof c9.locator !== "string" || !c9.locator || !["support", "rebut"].includes(c9.stance)) return "resolution claim";
        }
      }
    }
    if (a.cursor !== undefined) {
      const c = a.cursor;
      if (!c || typeof c !== "object" || Array.isArray(c)) return "cursor";
      { const u = unknownKey(c, CURSOR_KEYS); if (u) return "cursor 미지 필드:" + u; }
      if (!Number.isInteger(c.nextIndex) || c.nextIndex < 0 || !Number.isInteger(c.rev) || c.rev < 0 || !Array.isArray(c.appliedPatchIds)) return "cursor";
      if (!c.appliedPatchIds.every((x) => UUID_RE.test(String(x)))) return "cursor.appliedPatchIds(UUID)";
      if (new Set(c.appliedPatchIds).size !== c.appliedPatchIds.length) return "cursor.appliedPatchIds(중복)"; // 2차: 중복=이중 적용 흔적 오염
      if (c.evExtra !== undefined && !(Array.isArray(c.evExtra) && c.evExtra.every((f9) => typeof f9 === "string" && !!f9))) return "cursor.evExtra"; // 3b: 범위 밖 인용 확장(문자열 배열)
      if (c.oosUsed !== undefined && typeof c.oosUsed !== "boolean") return "cursor.oosUsed"; // 4차: 범위 밖 재해소 1회 표지(사전 결속 evExtra와 분리)
      if (a.results === undefined) return "cursor↔results(적용 진행은 수신 결과 위에서만 — 3차)"; // results 부재+cursor=오재개 재료
      if (c.nextIndex > a.results.items.length) return "cursor.nextIndex 범위(results 결속)"; // 2차: item 수 초과=오재개
      // 4차 f-b74df6a1(+3b 도장 분리 개정): appliedPatchIds=실제 적용만(reject·N-I 종결은 nextIndex만 전진) —
      // 불변식은 '<=nextIndex'(초과=불가능 상태·미만=비적용 종결 존재).
      if (c.appliedPatchIds.length > c.nextIndex) return "cursor 불변식(appliedPatchIds 수<=nextIndex — 적용 도장은 전진을 초과할 수 없다)";
      if (c.rev > 0 && c.currentPatch === undefined && c.super === undefined) return "cursor 불변식(rev>0인데 재제안 흔적 없음)";
      if (c.nextIndex === a.results.items.length && (c.rev !== 0 || c.currentPatch !== undefined || c.super !== undefined)) return "cursor 불변식(전 item 완료인데 진행 흔적 잔존)";
      if (c.super !== undefined && c.super.toRev !== c.rev + 1) return "cursor 불변식(super.toRev==rev+1)";
      if (c.currentPatch !== undefined) {
        const cp = c.currentPatch;
        const pv = (() => { try { return require(path.join(__dirname, "project-map.js")).validatePatchV2(cp); } catch { return ["판독 불가"]; } })();
        if (pv.length) return "cursor.currentPatch(" + pv[0] + ")";
        // 5차 f-b74df6a1: currentPatch를 job·attempt·item·rev에 결속 — 유효하기만 한 '다른' patch를 재개
        // 정본으로 승인하는 경로 차단(정본: currentPatch=해당 item의 결정론 변환 전문).
        if (cp.mapId !== d.mapId) return "currentPatch.mapId 결속";
        if (cp.patchId !== detPatchId(jobSeedOf(d.jobKey, d.startedAt), a.attemptId, c.nextIndex, c.rev)) return "currentPatch.patchId 결속(jobSeed[jobKey+startedAt 세대]·attemptId·nextIndex·rev — 3차 blocker④)";
        if (cp.provider !== a.provider) return "currentPatch.provider 결속";
        const it9 = a.results.items[c.nextIndex];
        if (!it9 || cp.operation !== it9.op) return "currentPatch.operation↔item 결속";
        if ((it9.targetId !== undefined || cp.targetId !== undefined) && cp.targetId !== it9.targetId) return "currentPatch.targetId↔item 결속";
        // 해상도 v3: payload 결속은 '결정론 id 재작성 후' 전문 비교 — 변환기와 같은 순수 함수
        // (applyEnrichPayloadIds — 영속 items 기반이라 재개 후에도 같은 값. 감싸개·복제 드리프트 계보).
        try { if (JSON.stringify(cp.payload) !== JSON.stringify(applyEnrichPayloadIds(a.results.items, c.nextIndex, d.mapId))) return "currentPatch.payload↔item 결속"; } catch { return "currentPatch.payload 직렬화"; }
        // 6차(ab-3): {kind, ref} 전문 일치 — ref만 대조하면 doc 근거가 code kind로 세탁돼 P2 관문(코드 근거
        // 최소 1개 — kind 기준 판정 실측)을 통과한다. 기대 전문=변환기 규칙 그대로(evidenceKindOf).
        const extra9 = Array.isArray(c.evExtra) ? c.evExtra : [];
        // 정렬은 'kind:file' 변환 후에(2026-08-04 실사고): 파일명 정렬 뒤 kind를 붙이면 종류가 섞인
        // 집합에서 haveEv('kind:ref' 정렬)와 순서가 갈려 정상 patch를 결속 위반으로 오판한다 — 이전엔
        // 종류 섞인 답이 변환 단계에서 먼저 거부돼 잠복했던 버그.
        const wantEv = [...new Set([...(it9.evidence || []).map((e) => e.file), ...((it9.claims || []).map((x) => x.file)), ...extra9])].map((f9) => evidenceKindOf(f9) + ":" + f9).sort().join("|"); // evExtra(범위 밖 인용 확장)도 결속 집합에 포함
        const haveEv = [...new Set((cp.evidence || []).map((e) => String(e.kind) + ":" + String(e.ref)))].sort().join("|");
        if (wantEv !== haveEv) return "currentPatch.evidence↔item 결속({kind,ref} 전문 — kind 세탁 차단)";
      }
      if (c.super !== undefined) {
        const sp = c.super;
        if (!sp || typeof sp !== "object" || Array.isArray(sp)) return "cursor.super";
        { const u = unknownKey(sp, SUPER_KEYS); if (u) return "super 미지 필드:" + u; }
        if (!UUID_RE.test(String(sp.fromPatchId)) || !FP_RE.test(String(sp.fromOpHash)) || !Number.isInteger(sp.toRev) || !["marked", "expired"].includes(sp.phase)) return "cursor.super";
      }
    }
  }
  return null;
}
function readEnrichJob(repo) {
  const r = readJson3(jobFileFor(repo));
  if (r.st === "absent") return { st: "absent" };
  if (r.st !== "ok") return { st: "damaged" }; // 손상=fail-closed(자동 실행 전면 정지+표면화·수동 복구만)
  const ve = validateJob(r.data);
  return ve ? { st: "damaged", detail: ve } : { st: "ok", job: r.data };
}
// ── 실행 잠금(run-lock) 획득 — runEnrich 본체와 죽은 job-잠금 회수가 '같은' 검증된 절차를 쓴다 ──
// (5차 재확인 종결: 회수용 상호배제를 새로 발명하는 대신, 사망 회수+오탈취 복원+read-back fence까지
//  이미 검증 통과([9] 3반복 경합)한 이 원시를 재사용. 잔존도 이 원시의 사망 회수가 자동 해소하므로
//  '표식 영구 잔존' 계급이 소멸 — 별도 .reclaim 표식 개념은 폐기.)
const HELD_RUN_LOCKS = new Map(); // repoKey → token (같은 프로세스 재진입 판별 — runEnrich 안의 회수는 이미 직렬화됨)
function acquireEnrichRunLock(repo) {
  const rKey = repoKeyFor(repo);
  try { fs.mkdirSync(ENRICH_DIR, { recursive: true }); } catch { /* 잠금이 실패 판정 */ }
  const runLock = path.join(ENRICH_DIR, rKey + ".run.funlock");
  const tok = crypto.randomBytes(8).toString("hex");
  const p10RunId = crypto.randomUUID();
  try { fs.writeFileSync(runLock, JSON.stringify({ pid: process.pid, token: tok, runId: p10RunId }), { flag: "wx" }); }
  catch {
    // 사망 회수(3b 1차 강등분 d2deff57384881b8 즉시 수정 — 두 창이 같은 dead lock을 읽고 한쪽이 새로 취득한
    // 뒤 다른 쪽이 그 새 잠금을 삭제하는 경합): unlink가 아니라 '고유 격리명으로의 원자 rename' — 이동에
    // 성공한 단일 복구자만 재취득하고, 이동해 온 파일이 자기가 판독한 그 잔재(pid·token 동일)인지 재검증.
    // 오탈취(그새 교체된 잠금)면 복원. bootstrap 잔재 회수 문법 동형.
    const held = readJson3(runLock);
    const heldOk = held.st === "ok" && Number.isInteger(held.data.pid) && typeof held.data.token === "string";
    let rawHeld = null; // 형식 불명 잔존의 판독 원문(이동 뒤 동일성 재검증용)
    if (!heldOk) {
      // 형식 불명(빈 파일·조각 JSON — wx 생성과 토큰 기록 사이 강제 종료의 실물 · 확인 검증 6판 blocker ab-6): 장부 잠금과 같은 규칙 —
      // 생성 창(CL.LOCK_WRITE_SETTLE_MS) 안=쓰는 중(busy 로 물러남), 창을 지난 것만 잔존으로 보고 아래 격리 개명 회수. 판독 불가(권한 등)만 손상=수동 소관.
      if (held.st === "absent") return { ok: false, reason: "run-lock" }; // 그새 해제됨=다음 획득이 정상 진행
      if (held.st === "unreadable") return { ok: false, reason: "run-lock-damaged" };
      let old9 = false;
      try { old9 = (Date.now() - fs.statSync(runLock).mtimeMs) >= CL.LOCK_WRITE_SETTLE_MS; } catch { return { ok: false, reason: "run-lock" }; }
      if (!old9) return { ok: false, reason: "run-lock" }; // 쓰는 중일 수 있음 — 회수 없음
      try { rawHeld = fs.readFileSync(runLock, "utf8"); } catch { return { ok: false, reason: "run-lock" }; }
    } else {
      let dead = false;
      try { process.kill(held.data.pid, 0); } catch (e) { dead = !!(e && e.code === "ESRCH"); }
      if (!dead) return { ok: false, reason: "run-lock" };
    }
    const grave = runLock + ".reclaim." + process.pid + "." + tok;
    try { fs.renameSync(runLock, grave); } catch { return { ok: false, reason: "run-lock" }; } // 이동 실패=타 복구자 선점
    const moved = readJson3(grave);
    let movedRaw9 = null;
    if (!heldOk) { try { movedRaw9 = fs.readFileSync(grave, "utf8"); } catch { movedRaw9 = null; } }
    const same9 = heldOk
      ? (moved.st === "ok" && moved.data.pid === held.data.pid && moved.data.token === held.data.token)
      : (movedRaw9 !== null && movedRaw9 === rawHeld); // 형식 불명=옮겨 온 원문이 판독한 그 잔존과 같은가(그새 산 잠금으로 교체됐으면 오탈취)
    if (!same9) {
      // 오탈취(그새 교체된 산 잠금을 옮김) — '복원하지 않는다'(6차 재확인 blocker로 종전 복원 폐기):
      // 복원은 원 소유자가 그 사이 release를 끝냈으면 '주인 없는 산 pid 잠금'을 만들어 영구 정지를
      // 낳는다(살아있는 확장 호스트 pid는 사망 회수 불가). 대신 격리물만 남기고 물러난다 — 원 소유자는
      // 설계된 fence(임계구역 소유 재검증 — 2차 blocker⑧ 계보)가 상실을 감지해 안전 중단하고, 잠금
      // 경로는 비어 다음 획득자가 정상 진행한다(고아 없음·감사 흔적=grave 보존).
      return { ok: false, reason: "run-lock" };
    }
    try { fs.unlinkSync(grave); } catch { /* 격리 잔존 무해 */ }
    try { fs.writeFileSync(runLock, JSON.stringify({ pid: process.pid, token: tok, runId: p10RunId }), { flag: "wx" }); } catch { return { ok: false, reason: "run-lock" }; }
    const rb = readJson3(runLock); // read-back fence
    if (!(rb.st === "ok" && rb.data.token === tok && rb.data.pid === process.pid)) return { ok: false, reason: "run-lock" };
  }
  HELD_RUN_LOCKS.set(rKey, tok);
  return {
    ok: true, runLock, token: tok, p10RunId,
    fence: () => { const h = readJson3(runLock); return h.st === "ok" && h.data.token === tok && h.data.pid === process.pid; },
    release: () => { try { HELD_RUN_LOCKS.delete(rKey); const h = readJson3(runLock); if (h.st === "ok" && h.data.token === tok) fs.unlinkSync(runLock); } catch { /* 무해 */ } },
  };
}
// 죽은 job-잠금 회수 — 반드시 run-lock '아래'에서만(기계 전역 단일 회수자 보장): runEnrich 안(이미 보유)
// 이면 그대로, 밖(확장 UI 직접 호출 등)이면 위 검증된 절차로 잠깐 획득 후 회수·해제. 획득 실패=양보
// (다음 tick의 run-lock 사망 회수가 잔존까지 자동 해소 — '영구 잔존' 계급 소멸).
// 잔존 잠금 판정(확인 검증 5판 blocker ab-6로 '형식 불명' 추가): 정상 토큰(pid-난수)은 보유자 사망(ESRCH)일 때만 "dead" —
// 빈 파일·조각·쓰레기(wx 생성→토큰 기록 사이 강제 종료의 실물은 빈 파일)는 생성 창(CL.LOCK_WRITE_SETTLE_MS — 그 안=쓰는 중)을
// 지난 것만 "formless". 산 보유자·창 안·판독 불가=null(회수 없음). contract 잠금의 '방금 생긴 빈 잠금=재시도·지난 빈 잠금=형식 불명' 규칙과 동형.
const LEDGER_LOCK_TOKEN_RE = /^\d+-[a-z0-9]+$/;
function ledgerLockStaleKind(lp) {
  let tok = null;
  try { tok = String(fs.readFileSync(lp, "utf8")); } catch { return null; }
  if (LEDGER_LOCK_TOKEN_RE.test(tok.trim())) {
    const pid = parseInt(tok, 10);
    try { process.kill(pid, 0); return null; } catch (ke) { return ke && ke.code === "ESRCH" ? "dead" : null; }
  }
  try { return (Date.now() - fs.statSync(lp).mtimeMs) >= CL.LOCK_WRITE_SETTLE_MS ? "formless" : null; } catch { return null; }
}
function reclaimDeadJobLock(repo, lp) {
  const rKey = repoKeyFor(repo);
  const doReclaim = () => {
    let tok = null;
    try { tok = fs.readFileSync(lp, "utf8"); } catch { return true; } // 이미 회수됨 → 정상 재획득 루프
    if (!ledgerLockStaleKind(lp)) return false; // run-lock 아래 재판독=산 잠금·창 안의 빈 잠금(낡은 지식 오탈취 원천 소거)
    const stale9 = lp + ".stale-" + Date.now() + "-" + Math.random().toString(36).slice(2, 6);
    try { fs.renameSync(lp, stale9); } catch { return false; }
    let moved9 = null;
    try { moved9 = fs.readFileSync(stale9, "utf8"); } catch { moved9 = null; }
    return moved9 === tok; // 모델 밖 간섭 불일치=회수 실패 취급(격리물 보존·복원 안 함)
  };
  if (HELD_RUN_LOCKS.has(rKey)) return doReclaim(); // runEnrich 임계구역 안 — 이미 기계 전역 직렬화됨
  const acq = acquireEnrichRunLock(repo);
  if (!acq.ok) return false;
  try { return doReclaim(); } finally { acq.release(); }
}
// 보강 장부 잠금 공통(작업·동의·확인 대기 — 확인 검증 4판 blocker ab-6로 동의·확인 대기까지 확장):
// 사망 확정(ESRCH) 잔존 잠금=격리 개명 후 1회 재획득. 커서 영속과 잠금 해제 '사이'에 프로세스가 죽으면
// 잔존 잠금이 자동 재개를 영구 차단했다. 전역 잠금(withFileLockStrict)의 '죽은 보유자=즉시 실패' 계약은
// 과거 검증에서 동결(lost-update 차단 — project-map 소관 계약)이라 뒤집지 않고, 자기치유가 계약인
// '보강 장부' 경계에서만 회수한다 — 실행 잠금(run-lock) 사망 회수와 같은 관용구: 삭제가 아닌 개명(잔존물
// 보존)·ESRCH 확정만(EPERM 등=보유 중 취급·pid 재사용=보수). 회수는 run-lock 아래 단일 회수자(reclaimDeadJobLock — 경로 인자라 장부 공통).
function withLedgerLock(repo, lp, fn) {
  try { fs.mkdirSync(ENRICH_DIR, { recursive: true }); } catch { /* 잠금이 실패 판정 */ }
  for (let i = 0; i < 2; i++) {
    const r = CL.withFileLockStrict(lp, fn);
    if (r.ok) return r;
    const err9 = String(r.error || "");
    // 회수 후보: 죽은 보유자(전역 잠금이 ESRCH 로 확정) 또는 형식 불명 잔존(전역 잠금은 pid 를 못 읽어 lock-timeout 만 돌려준다 — 5판 blocker)
    const reclaimable9 = err9.includes("dead-lock-holder") || (err9.includes("lock-timeout") && ledgerLockStaleKind(lp) === "formless");
    if (!reclaimable9) return r;
    if (!reclaimDeadJobLock(repo, lp)) return r; // 회수 불가·타 회수자 활동 중=종전 실패 그대로(수동 안내 유지)
  }
  return CL.withFileLockStrict(lp, fn);
}
function withJobLock(repo, fn) { return withLedgerLock(repo, jobFileFor(repo) + ".lock", fn); }
// RMW — mut(job|null)→job'(strict 재검증 후 기록·이형 산출=거부)
// 보류 해제(재개) 공통 — retryFrom 이동+재개 사건 기록을 '한 갱신'으로(묶음 1 계획 §3). 다섯 경로(문서·산출물뿐 자기치유·준비 회복·
// 편집 중 충돌·자동 재시도·사용자 '다시 시도')가 이 함수만 쓴다. 순수(입력 불변) — 호출자가 잠금·fence 아래에서 저장한다.
function reopenForRetry(jj, kind, at) {
  if (!jj) return null;
  if (!RESUME_KINDS.includes(kind)) return null; // 이형 kind 는 저장 거부(strict 와 동형)
  const n = Array.isArray(jj.attempts) ? jj.attempts.length : 0;
  const when = at || new Date().toISOString();
  // 옛 작업(재개 사건 기록 이전 판에서 시작)은 첫 사건 앞에 '이전 구간 미상' 표식을 남긴다 — 부분 이력을 전체 횟수처럼 보이지 않게(검증 1판 blocker).
  const prior = Array.isArray(jj.resumes) ? jj.resumes : [{ kind: "legacy-unknown", at: when, fromAttempts: 0 }];
  const nx = { ...jj, phase: "open", retryFrom: n, resumes: [...prior, { kind, at: when, fromAttempts: n }] };
  delete nx.finishedAt; delete nx.parkedReason; delete nx.parkSeen;
  return nx;
}
function updateEnrichJob(repo, mut) {
  const w = withJobLock(repo, () => {
    const cur = readEnrichJob(repo);
    if (cur.st === "damaged") return { ok: false, reason: "job-damaged" };
    const next = mut(cur.st === "ok" ? cur.job : null);
    if (next === null) return { ok: true, unchanged: true };
    const ve = validateJob(next);
    if (ve) return { ok: false, reason: "job-invalid:" + ve }; // 자기 산출도 strict(오염 기록 차단)
    return CL.atomicWrite(jobFileFor(repo), JSON.stringify(next, null, 1)) ? { ok: true, job: next } : { ok: false, reason: "write-failed" };
  });
  if (!w.ok) return { ok: false, reason: "lock" };
  return w.result;
}
// 자동 보강이 멈춘 사실을 무결성 채널(노랑)에 남긴다 — 대시보드 특정 줄을 열어야만 아는 상태를
// 없애기 위한 통지(2026-08-04 사용자 실보고). 같은 프로젝트의 미확인 동종 경보는 한 잠금·한 쓰기로
// 갈아끼운다(누적 방지+유실 방지). 재개 경로(resumeJob)의 park도 반드시 이 함수를 거쳐야
// '첫 경보를 확인한 뒤 자동 재시도가 다시 실패하면 경보가 사라지는' 창이 생기지 않는다.
// [PERF-UI-RULES-FIXES §5 (나)] '지금 멈춤 상태' — (대상 저장소 × 작업 폴더 이름표)마다 하나(구현 검증 2판 blocker f-ffc869db: 같은 저장소를 쓰는 두 작업 폴더가 서로의 기록·경보를 지우지 않게).
// 기록=사유·시작 시각·작업 진행 표식·멈춤 사건 번호(sid)·범위(start=시작 단계 · job=작업 단계)·띄움 여부(issued). 사유와 진행 표식이 같으면 같은 사건(같은 번호), 다르면 새 번호.
// 경보는 '저장소+이름표+사건 번호' 열쇠로 한 번만(appendIntegrityEventOnce — 판정·추가·열쇠 기록이 한 잠금 안) 띄운 뒤 기록에 '띄움'을 적는다:
// ① 같은 사건을 이미 띄웠으면 확인(ack)했든 경보 장부 50건·열쇠 300개 상한으로 밀려났든 조용하다(띄움 여부의 정본=이 기록 — 검증 2판 f-c36b902e)
// ② 기록만 남기고 경보를 쓰기 전에 꺼지면 '띄움'이 없어 다음 호출이 같은 번호로 띄운다(열쇠가 이미 있으면 '이미 띄움'으로 보고 표시만 채움 — 중복 없음 · 검증 1판 f-25de740a)
// ③ 새 시도(진행 표식 바뀜)·사유 바뀜=새 사건(종전 계약: 확인 뒤 자동 재시도가 또 실패하면 새 경보) ④ 경보에 저장소 표식(repoKey) — 갈아끼우기·닫기는 같은 이름표·같은 저장소 경보(+표식 없는 옛 경보)만.
// 실행이 멈춤 아닌 결과로 끝나면(settleEnrichStop) 이 실행의 이름표 기록을 지우고 경보를 닫는다 → 다음 멈춤은 새 사건. 카드도 같은 기록(같은 이름표)을 보인다.
const labelKeyOf = (label) => crypto.createHash("sha1").update(CL.normWs(String(label || ""))).digest("hex").slice(0, 12);
// [PERF-UI-RULES-FIXES §5 (나)] 멈춤 기록은 (저장소 × 작업 폴더 이름표)마다 두 칸 — 시작 단계 칸(start: 지도 잠금·동의 없음처럼 작업 기록을 바꾸지 않는 멈춤)과
// 작업 단계 칸(job: 작업을 보류로 저장한 멈춤). 한 칸이면 시작 단계 사건이 보류 사건의 '띄움' 기억을 덮어, 그 멈춤이 풀린 다음 실행이 이미 확인한 보류 경보를 다시 띄웠고,
// 보류 중에 생긴 시작 단계 경보는 '작업이 보류'라는 이유로 정리가 건너뛰어져 남았다(7판 뒤 자체 점검). 경보에도 칸 표시(stopScope)를 달아 같은 칸 경보끼리만 갈아끼우고 닫는다
// (칸 표시 없는 옛 경보는 두 칸 모두의 대상 — 종전 규칙). 카드('시작하지 못함' 줄)는 시작 단계 칸을 본다(보류는 작업 기록으로 보임). 두 칸은 같은 멈춤 기록 잠금 하나로 한 줄 선다.
const STOP_SLOTS = ["start", "job"];
const slotOf = (scope) => (scope === "job" ? "job" : "start");
function stopFileFor(repo, label, scope) { return path.join(ENRICH_DIR, "stop-" + repoKeyFor(repo) + "-" + labelKeyOf(label || repo) + (slotOf(scope) === "job" ? ".job" : "") + ".json"); }
const stopLockFor = (repo, label) => stopFileFor(repo, label, "start") + ".lock";
const alertMatchFor = (scope) => { const sl = slotOf(scope); return (e) => !e.stopScope || e.stopScope === sl; };
// 멈춤 기록 판독 — st: ok(rec) | absent(파일 없음·정리된 기록) | unreadable(읽기 오류 — 잠시 막힘일 수 있음) | damaged(내용이 기록 형식이 아님)
// 정리·알림은 unreadable 을 '없음'으로 보지 않는다(구현 검증 5판: 읽기가 잠시 막힌 사이 경보만 닫혀 같은 사건의 다음 알림이 조용히 빠졌다).
function readEnrichStopEx(repo, label, scope) {
  let raw;
  try { raw = fs.readFileSync(stopFileFor(repo, label, scope), "utf8"); } catch (e) { return e && e.code === "ENOENT" ? { st: "absent" } : { st: "unreadable" }; }
  let o;
  try { o = JSON.parse(raw); } catch { return { st: "damaged" }; }
  if (!o || typeof o !== "object" || Array.isArray(o) || o.schema !== "enrich-stop-v2") return { st: "damaged" };
  if (o.reason === "") return { st: "absent" }; // 정리된 기록(정리할 때 쓰는 모양 그대로 — 사유가 정확히 빈 문자열)
  // 정상 기록은 필수 칸 형식이 모두 맞을 때만 — 그 밖은 손상(보존 대상 · 구현 검증 6판: 형식이 틀린 기록을 '정리됨'으로 보고 보존 없이 덮었다)
  const okShape = typeof o.reason === "string" && o.reason.length > 0 && typeof o.sid === "string" && o.sid.length > 0 && typeof o.mark === "string"
    && (o.issued === undefined || typeof o.issued === "boolean") && (o.scope === undefined || o.scope === "job" || o.scope === "start")
    && (o.alertId === undefined || typeof o.alertId === "string") && (o.ws === undefined || typeof o.ws === "string") && (o.since === undefined || typeof o.since === "string")
    && (o.due === undefined || typeof o.due === "boolean"); // [묶음 C §8-3] 쉬는 중이라 경보를 미룸
  if (!okShape) return { st: "damaged" };
  const rec = toStopRec(o);
  return { st: "ok", rec };
}
// 손상된 기록은 멈춤 기록 잠금 안에서만 옆으로 옮겨 보존하고(삭제 아님) '없음'으로 이어간다 — 옮기기 실패=못 읽음과 같게 손대지 않음
function quarantineStop(repo, label, scope) { const f = stopFileFor(repo, label, scope); try { fs.renameSync(f, f + ".broken-" + Date.now()); return true; } catch (e) { return !!(e && e.code === "ENOENT"); } }
function toStopRec(o) {
  const rec = { reason: o.reason, since: String(o.since || ""), ws: String(o.ws || ""), mark: String(o.mark || ""), sid: String(o.sid || ""), scope: o.scope === "job" ? "job" : "start", issued: o.issued === true, alertId: String(o.alertId || "") };
  // [AUTO-LIVENESS §3-2] 시작 단계 칸의 '기다림'(결과 아님 · 1시간 유예) — 실행 수·마지막 실행·창이 열려 있고 턴이 없던 구간(합친 목록)·쌓인 시간
  if (o.waiting === true) {
    rec.waiting = true;
    rec.runs = Number.isInteger(o.runs) && o.runs > 0 ? o.runs : 1;
    rec.lastAt = String(o.lastAt || "");
    rec.aliveSpans = Array.isArray(o.aliveSpans) ? o.aliveSpans.filter((x) => Array.isArray(x) && x.length === 2 && Number.isFinite(x[0]) && Number.isFinite(x[1])) : [];
    rec.foldedMs = Number.isFinite(o.foldedMs) ? o.foldedMs : 0;
    rec.openWaitMs = Number.isFinite(o.openWaitMs) ? o.openWaitMs : 0;
    if (o.due === true) rec.due = true; // [묶음 C §8-3 · C-1] 1시간·3번이 찼지만 쉬는 중이라 경보를 미룸(대시보드에만) — 다음 구현 턴 시작 때 경보
  }
  return rec;
}
// 화면(카드)·시험용 단순 판독 — 있음일 때만 기록, 그 밖=null(표시 전용 · 정리·알림은 readEnrichStopEx 를 쓴다) · 칸을 안 주면 시작 단계 칸
function readEnrichStop(repo, label, scope) { const r = readEnrichStopEx(repo, label, scope); return r.st === "ok" ? r.rec : null; }
function writeEnrichStop(repo, label, rec) { try { fs.mkdirSync(ENRICH_DIR, { recursive: true }); return !!CL.atomicWrite(stopFileFor(repo, label, rec && rec.scope), JSON.stringify({ schema: "enrich-stop-v2", ...rec })); } catch { return false; } }
// 멈춤 기록을 바꾸는 모든 동작(알림·정리·꺼짐 정리)은 (저장소 × 이름표)마다 엄격 잠금 하나로 한 줄 선다(구현 검증 3판 blocker f-5e74b812: 알림의 늦은 '띄움' 표시가
// 그사이 생긴 새 사건이나 정리를 덮었다). 잠금을 쥔 프로그램이 끝났으면 지도 잠금과 같은 회수 권리 사슬로 스스로 푼다(map-runtime withReclaimableLock).
// 살아 있는 다른 호출이 쥐고 있어 못 잡으면(수 밀리초 — 0.6초 기다림) 이번엔 넘긴다 — 기록이 그대로라 다음 실행이 같은 판단을 다시 한다.
// 이 (저장소 × 이름표 × 칸) 멈춤 사건들의 '띄운 열쇠' 앞부분 — 열쇠는 300개 상한에서 빠지는 열쇠로 남기고(sticky) 멈춤이 풀리거나 새 사건으로 바뀔 때 그 칸 것만 지운다(쌓이지 않음)
const stopOncePrefix = (repo, label, scope) => "enrich-parked:" + repoKeyFor(repo) + ":" + labelKeyOf(label || repo) + ":" + slotOf(scope) + ":";
function withStopLock(repo, label, fn) {
  try { fs.mkdirSync(ENRICH_DIR, { recursive: true }); } catch { /* 아래 잠금이 실패로 알림 */ }
  const MRl = require(path.join(__dirname, "map-runtime.js"));
  const r = MRl.withReclaimableLock(stopLockFor(repo, label), fn, repo, { ko: "자동 보강 멈춤 기록 잠금", en: "auto-enrich stop-record lock" });
  return r && r.ok ? { ok: true, result: r.result } : { ok: false };
}
// 그 (저장소 × 이름표)의 칸들(opts.slots — 없으면 두 칸 모두)을 지우고 그 칸·그 이름표·그 저장소 표식의 미확인 멈춤 경보(+칸·저장소 표식 없는 옛 경보 — 종전 규칙)를 닫는다(멈춤 기록 잠금 안).
// opts.guard(칸, 기록): 잠금 안에서 판정 — false 면 그 칸은 손대지 않음. 칸마다: 못 읽음=그 칸은 아무것도 닫지 않음 · 손상=옮겨 보존 뒤 없음으로 · 기록을 지우지 못하면 그 칸의 경보·열쇠도 그대로
// (기록·경보가 같은 말을 하게 — 다음 실행이 다시 정리 · 4·5판). 반환=지운 기록이 하나라도 있었는가.
function clearEnrichStop(repo, label, opts) {
  const lbl = String(label || repo);
  const o = opts || {};
  const slots = Array.isArray(o.slots) && o.slots.length ? o.slots.map(slotOf) : STOP_SLOTS;
  const w = withStopLock(repo, lbl, () => {
    let any = false;
    for (const slot of slots) {
      const ex = readEnrichStopEx(repo, lbl, slot);
      if (ex.st === "unreadable") continue; // 못 읽음=이 칸은 정리하지 않음(경보·열쇠 그대로 — 다음 정리가 다시)
      if (ex.st === "damaged" && !quarantineStop(repo, lbl, slot)) continue;
      const cur = ex.st === "ok" ? ex.rec : null;
      if (o.guard && !o.guard(slot, cur)) continue;
      if (cur) {
        let wrote = false;
        try { wrote = !!CL.atomicWrite(stopFileFor(repo, lbl, slot), JSON.stringify({ schema: "enrich-stop-v2", reason: "", clearedAt: new Date().toISOString() })); } catch { wrote = false; }
        if (!wrote) continue;
        any = true;
      }
      closeEnrichAlerts(repo, lbl, slot);
      try { CL.clearIntegrityOnce(stopOncePrefix(repo, lbl, slot)); } catch { /* 무해 — 다음 사건은 새 번호 */ }
    }
    return any;
  });
  return w.ok ? w.result : false;
}
function closeEnrichAlerts(repo, label, scope) { try { CL.supersedeIntegrity(null, "enrich-parked", String(label || repo), { repoKey: repoKeyFor(repo), ...(scope ? { match: alertMatchFor(scope) } : {}) }); } catch { /* 무해 */ } }
// 실행이 멈춤 아닌 결과(적용·정리·할 일 없음)로 끝났으면: 이 실행은 시작 단계를 지나왔으므로 이 실행 이름표(o.ws — 없으면 저장소)의 시작 단계 칸은 늘 정리하고(작업이 보류여도 —
// 보류 중에 생긴 지도 잠금 등 시작 단계 경보가 남지 않게), 작업 단계 칸은 작업이 보류가 아닐 때만 정리한다. 작업에 적힌 작업 폴더 이름표(configWs)가 다르면 그 이름표의 작업 단계 칸만
// (재개 경로가 그 이름표로 알린 보류 — 작업이 정상으로 끝났으면 풀림). 다른 작업 폴더의 시작 단계 칸은 그 작업 폴더의 다음 실행 몫(검증 2·4판 f-ffc869db). 작업 기록 판독 불가=단정하지 않음.
const STOP_CLEAR_OUTCOMES = new Set(["applied", "settled", "noop"]);
function settleEnrichStop(repo, o, result, jobNow) {
  try {
    if (!result || !STOP_CLEAR_OUTCOMES.has(String(result.outcome || ""))) return false;
    // [AUTO-LIVENESS §4-1] '기다림'(대기표가 지도와 안 맞아 작업 단계에 못 닿음)은 멈춤이 풀린 것이 아니다 — 정리하지 않고 시작 단계 칸에 기다림으로 남긴다
    // (2026-11-08 감사: 이 noop 이 경보를 닫아 9/20~11/8 반영 0이 화면에 '정상'으로 보였다). 작업 단계에 닿은 실행(적용·확인된 할 일 없음·보류 확인)만 아래에서 정리한다.
    const EW9 = require(path.join(__dirname, "enrich-wait.js"));
    if (EW9.isWaitResult(result)) { recordEnrichWait(repo, o, result); return false; }
    if (!EW9.reachedJobStage(result)) return false; // 결과도 확인된 할 일 없음도 아닌 noop(예: 이월 기록 쓰기 실패) — 정리하지 않음(구현 검증 1회차 f-7fae2850)
    const jr = jobNow !== undefined ? jobNow : readEnrichJob(repo);
    if (!jr || jr.st === "damaged") return false;
    const parked = !!(jr.st === "ok" && jr.job && jr.job.phase === "parked");
    const own = String((o && o.ws) || repo);
    let cleared = clearEnrichStop(repo, own, { slots: parked ? ["start"] : ["start", "job"] });
    const cw = jr.st === "ok" && jr.job && jr.job.configWs ? String(jr.job.configWs) : "";
    if (!parked && cw && CL.normWs(cw) !== CL.normWs(own)) cleared = clearEnrichStop(repo, cw, { slots: ["job"] }) || cleared;
    // [묶음 C ㄷ] 기다림을 정리한 뒤 이 작업 폴더의 실행 끊김 감시를 바로 다시 판정한다(감시 잠금 아래 — 시간은 보태지 않음): 정리하는 사이에 다른 처리가
    // 옛 기다림으로 경보를 띄웠어도 그 처리 뒤에 줄 서서 닫는다(구현 검증 2회차 blocker — 다음 정기 처리까지 남지 않게)
    try { require(path.join(__dirname, "enrich-stall.js")).tickStall(repo, own, NaN, Date.now()); } catch { /* 무해 — 다음 정기 처리가 닫음 */ }
    return cleared;
  } catch { return false; }
}
// 꺼짐 정리(확장 — 자동 보강 길 꺼짐·이 작업 폴더의 자동 실행 동의 없음으로 실행기를 부르지 않는 동안): 그 작업 폴더 이름표의 두 칸만 정리한다(같은 저장소를 쓰는 다른 작업 폴더 불간섭).
// 작업이 '동의 세대 바뀜' 보류면 작업 단계 칸은 그대로 둔다(카드가 꺼짐 대신 보류 세 줄로 그 경보를 설명 — R12 와 같은 예외 · 판단은 잠금 안에서).
function settleEnrichStopOff(repo, label, jobNow) {
  try {
    const lbl = String(label || "");
    if (!lbl) return false;
    try { require(path.join(__dirname, "enrich-stall.js")).settleOff(repo, lbl); } catch { /* 무해 — [묶음 C] 실행 멈춤 감시 항목·경보도 함께 닫음 */ }
    return clearEnrichStop(repo, lbl, { guard: (slot) => {
      if (slot !== "job") return true;
      const jr = jobNow !== undefined ? jobNow : readEnrichJob(repo);
      return !(jr && jr.st === "ok" && jr.job && jr.job.phase === "parked" && jr.job.parkedReason === "consent-stale");
    } });
  } catch { return false; }
}
// ── [AUTO-LIVENESS §3] 기다림 기록 · 열린 시간 쌓기 · 1시간 경고 ─────────────────────────────────────────────
// 기다림 경고 문구 — 기존 멈춤 경보와 같은 종류(enrich-parked · 시작 단계 칸)라 배너·상태바·확인함·닫기 규칙을 그대로 쓴다.
function stallEvOf(wsLbl, rec) {
  const ko = `지도 자동 보강이 1시간 넘게 결과 없이 '대기표 기다림'(지도 준비가 새 대기표를 써 주기를 기다림)에서 끝나고 있습니다(사유: ${rec.reason}) — 대시보드의 '자동 보강' 줄에서 확인하세요.`;
  const en = `Map auto-enrichment has ended without results for over an hour while waiting for a fresh queue (reason: ${rec.reason}) — check the 'Auto-enrich' line in the dashboard.`;
  return { ts: new Date().toISOString(), workspace: wsLbl, kind: "enrich-parked", severity: "warning", detailKo: ko, detailEn: en, detail: ko };
}
// 멈춤 기록 잠금 안에서 이 사건의 경보를 한 번만 띄우고 '띄움'을 적는다(notifyEnrichParked 와 같은 한 번만 규칙).
function issueStopAlertLocked(repo, wsLbl, slot, rec, ev) {
  const rk = repoKeyFor(repo);
  let issued = !!rec.alertId && (CL.readIntegrityEvents() || []).some((e) => e && e.id === rec.alertId);
  if (!issued) {
    const r = CL.appendIntegrityEventOnce({ ...ev, ...(rec.alertId ? { id: rec.alertId } : {}), repoKey: rk, stopId: rec.sid, stopScope: slot }, stopOncePrefix(repo, wsLbl, slot) + rec.sid, { supersedeSameKindWs: true, repoKey: rk, sticky: true, match: alertMatchFor(slot) });
    issued = r === true || r === "skipped";
  }
  if (issued) writeEnrichStop(repo, wsLbl, { ...rec, issued: true });
  return issued;
}
// 실행이 '기다림'으로 끝났을 때(실행기 — settleEnrichStop 대신): 같은 사유 기다림이면 실행 수만 올리고, 앞에 즉시 장애(잠금 등) 기록이 있으면
// 그 장애는 풀린 것이므로 그 경보를 닫고 기다림을 새로 시작한다. 1시간(창이 열려 있고 턴이 없던 시간) + 실행 3번이면 경보를 한 번 띄운다.
// 못 읽음·손상을 옮기지 못함·쓰기 실패=이번엔 넘김(기록이 그대로라 다음 실행이 다시 판단 — 멈춤 기록 규칙과 같음).
function recordEnrichWait(repo, o, result) {
  try {
    const EW = require(path.join(__dirname, "enrich-wait.js"));
    const wsLbl = String((o && o.ws) || repo);
    const reason = String((result && result.reason) || "");
    const nowIso = new Date().toISOString();
    const w = withStopLock(repo, wsLbl, () => {
      const ex = readEnrichStopEx(repo, wsLbl, "start");
      if (ex.st === "unreadable") return "deferred";
      if (ex.st === "damaged" && !quarantineStop(repo, wsLbl, "start")) return "deferred";
      const cur = ex.st === "ok" ? ex.rec : null;
      let rec;
      if (cur && cur.waiting && cur.reason === reason) rec = { ...cur, runs: (cur.runs || 1) + 1, lastAt: nowIso };
      else {
        if (cur) { closeEnrichAlerts(repo, wsLbl, "start"); try { CL.clearIntegrityOnce(stopOncePrefix(repo, wsLbl, "start")); } catch { /* 무해 */ } }
        const sid = crypto.randomBytes(6).toString("hex");
        rec = { reason, since: nowIso, ws: wsLbl, mark: jobMarkOf(repo), sid, scope: "start", issued: false, alertId: "enrich-parked-" + repoKeyFor(repo) + "-" + labelKeyOf(wsLbl) + "-start-" + sid, waiting: true, runs: 1, lastAt: nowIso, aliveSpans: [], foldedMs: 0, openWaitMs: 0 };
      }
      if (!writeEnrichStop(repo, wsLbl, rec)) return "deferred";
      if (EW.shouldPromote(rec)) {
        // [묶음 C §8-3 · C-1] 쉬는 중(그 작업 폴더에 진행 중인 구현 턴 없음)이면 경보 대신 미룸 — 대시보드에만 보이고 다음 구현 턴 시작 때 경보(issueDueWait)
        let rest9 = true; try { const t9 = EW.readTurn(wsLbl); rest9 = !(t9 && t9.start && !t9.end); } catch { rest9 = true; }
        if (rest9) { if (!rec.due) writeEnrichStop(repo, wsLbl, { ...rec, due: true }); return "due"; }
        return issueStopAlertLocked(repo, wsLbl, "start", { ...rec, due: false }, stallEvOf(wsLbl, rec)) ? "promoted" : "deferred";
      }
      return rec.runs === 1 ? "started" : "continued";
    });
    try { require(path.join(__dirname, "enrich-stall.js")).tickStall(repo, wsLbl, NaN, Date.now()); } catch { /* 무해 — 새 실행 결과로 ㄷ(실행 끊김) 감시를 바로 새로 잡음(시간은 보태지 않음) */ }
    return w.ok ? w.result : "deferred";
  } catch { return "deferred"; }
}
// [묶음 C §8-3 · C-1] 다음 구현 턴 시작 때(질문 훅 → enrich-stall issueDueAtTurnStart) 미뤄 둔 1시간 기다림 경보를 올린다(멈춤 기록 잠금 안 · 한 번만 규칙 그대로).
function issueDueWait(repo, label) {
  try {
    const lbl = String(label || repo);
    const pre = readEnrichStopEx(repo, lbl, "start");
    if (pre.st !== "ok" || !pre.rec.waiting || !pre.rec.due || pre.rec.issued) return false; // 평소 비용=작은 파일 하나 읽기
    const w = withStopLock(repo, lbl, () => {
      const ex = readEnrichStopEx(repo, lbl, "start");
      if (ex.st !== "ok" || !ex.rec.waiting || !ex.rec.due || ex.rec.issued || ex.rec.sid !== pre.rec.sid) return false;
      return issueStopAlertLocked(repo, lbl, "start", { ...ex.rec, due: false }, stallEvOf(lbl, ex.rec));
    });
    return !!(w.ok && w.result);
  } catch { return false; }
}
// 확장의 정기 처리(창이 열려 있을 때만 · 창마다)가 부른다: 이 창의 직전 처리(prevTick — 창 메모리)부터 지금까지 중 턴 진행 구간(cuts)을 뺀 조각을
// 기다림 기록의 열린 구간 목록에 보태 합친다(구간 합치기라 여러 창이 같은 시간을 두 번 세지 않고, 처리 순서와 무관하게 빠짐없이 센다 — 설계 §3-3).
// 기다림 기록이 아니면 잠금 없이 바로 끝(평소 비용 = 작은 파일 하나 읽기). 반환 { waiting, added(ms) }.
function tickEnrichAlive(repo, label, prevTick, nowMs, cuts) {
  try {
    const EW = require(path.join(__dirname, "enrich-wait.js"));
    const lbl = String(label || repo);
    const pre = readEnrichStopEx(repo, lbl, "start");
    if (pre.st !== "ok" || !pre.rec.waiting) return { waiting: false, added: 0 };
    const add = EW.piecesForTick(pre.rec, prevTick, nowMs, cuts).add;
    if (!add.length) return { waiting: true, added: 0 };
    const w = withStopLock(repo, lbl, () => {
      const ex = readEnrichStopEx(repo, lbl, "start");
      if (ex.st !== "ok" || !ex.rec.waiting || ex.rec.sid !== pre.rec.sid) return 0; // 그새 정리·새 사건=이번엔 넘김
      return writeEnrichStop(repo, lbl, EW.addPieces(ex.rec, add)) ? EW.spansTotal(add) : 0;
    });
    return { waiting: true, added: w.ok ? w.result : 0 };
  } catch { return { waiting: false, added: 0 }; }
}
// 작업 진행 표식 — 마지막 시도(번호·단계)와 시도 수. 같은 사유라도 그 사이 새 시도가 있었으면(자동 재시도 등 — 담당을 실제로 다시 불렀음) 새 사건으로 다시 알린다
// (종전 확인 검증 blocker 계약: '첫 경보를 확인한 뒤 자동 재시도가 또 실패하면 경보가 사라지는 창' 금지). 시작 단계 멈춤처럼 아무 진행이 없으면 표식이 같아 조용하다.
function jobMarkOf(repo) {
  try { const jr = readEnrichJob(repo); if (jr.st !== "ok" || !jr.job) return String(jr.st || "none"); const a = Array.isArray(jr.job.attempts) ? jr.job.attempts : []; const l = a.length ? a[a.length - 1] : null; return [jr.job.jobKey || "", a.length, l && l.attemptId !== undefined ? l.attemptId : "", l ? (l.phase || "") : ""].join(":"); } catch { return "unreadable"; }
}
// opts.ensureJob=true: 보류된 작업의 경보 확인용(보류 반환 지점 — 구현 검증 7판 f-71d6a902) — 같은 이름표에 '지금 작업 진행 표식(이 보류 상태)'의 작업 단계 사건이 있으면
// 사유 표기와 무관하게 같은 사건으로 본다(보류 사유 저장값과 알림 사유가 다른 경로가 있어도 확인한 경보가 다시 뜨지 않게). 없거나 아직 안 띄웠으면 이 자리에서 띄운다.
function notifyEnrichParked(wsLabel, reason, repo, scope, opts) {
  try {
    const wsLbl = String(wsLabel || "");
    if (!wsLbl) return;
    const evOf = (extra) => ({
      ts: new Date().toISOString(), workspace: wsLbl, kind: "enrich-parked", severity: "warning", stopReason: String(reason || ""), ...extra, // stopReason: 화면이 시작 단계 멈춤을 '다음 실행에서 스스로 다시 함'으로 가릴 재료(4-가-2 ⑥)
      detailKo: `지도 자동 보강이 멈췄습니다(사유: ${reason}) — 대시보드의 '자동 보강' 줄에서 원인과 다시 시도를 확인하세요.`,
      detailEn: `Map auto-enrichment stopped (reason: ${reason}) — see the 'Auto-enrich' line in the dashboard for the cause and retry.`,
      detail: `지도 자동 보강이 멈췄습니다(사유: ${reason}) — 대시보드의 '자동 보강' 줄에서 원인과 다시 시도를 확인하세요.`,
    });
    if (repo) {
      const rk = repoKeyFor(repo);
      const slot = slotOf(scope);
      const w = withStopLock(repo, wsLbl, () => {
        const ex = readEnrichStopEx(repo, wsLbl, slot);
        // 못 읽음·손상을 옮기지 못함·새 기록을 못 씀=이번엔 미룸(기록·경보·카드가 같은 말 — 기록이 그대로라 다음 실행이 다시 판단 · 구현 검증 6판: 잠금 밖 대체 발행이 새 사건 경보를 덮었다)
        if (ex.st === "unreadable") return "deferred";
        if (ex.st === "damaged" && !quarantineStop(repo, wsLbl, slot)) return "deferred";
        const cur = ex.st === "ok" ? ex.rec : null;
        const mark = jobMarkOf(repo);
        const ensureJob = !!(opts && opts.ensureJob);
        // 작업 단계 칸의 보류 확인(ensureJob)은 사유의 앞부분(':' 뒤 담당 이름 등 꼬리 표기를 뗀 것)만 비교 — 표기만 다른 같은 보류는 같은 사건, 사유가 실제로 바뀐 보류는 새 사건
        // (확인 검증 1판 f-72c8e5a1: 사유를 통째로 무시하면 '보류 사유를 바꿔 저장한 직후~새 기록 전' 한 번의 종료로 새 사유 경보가 영영 안 떴다 — 정상 경로는 사유가 바뀌면 새로 알린다)
        const reasonHead = (x) => String(x || "").split(":")[0];
        const same = !!(cur && cur.mark === mark && cur.sid && (ensureJob ? reasonHead(cur.reason) === reasonHead(reason) : cur.reason === reason));
        if (same && cur.issued) return "quiet"; // 같은 사건을 이미 띄움 — 확인 여부·장부 상한과 무관하게 조용(카드는 멈춤 상태를 계속 보인다)
        let rec = cur;
        if (!same) {
          const sid = crypto.randomBytes(6).toString("hex");
          rec = { reason, since: new Date().toISOString(), ws: wsLbl, mark, sid, scope: slot, issued: false, alertId: "enrich-parked-" + rk + "-" + labelKeyOf(wsLbl) + "-" + slot + "-" + sid };
          if (!writeEnrichStop(repo, wsLbl, rec)) return "deferred";
          try { CL.clearIntegrityOnce(stopOncePrefix(repo, wsLbl, slot)); } catch { /* 무해 */ } // 이 칸 지난 사건의 열쇠 정리(새 사건 열쇠만 남김)
        }
        // 같은 사건인데 '띄움'이 없음=경보 쓰기 전후에 꺼졌던 경우 — 경보 장부에 이 사건의 경보 번호가 있거나('한 번만' 장치가 열쇠로 확인) 이미 띄운 것이면 다시 내지 않는다.
        // 이 사건의 열쇠는 300개 상한에서 빠지므로(sticky) '경보를 쓴 직후~표시 전'에 꺼져도 열쇠로 확인된다. 남는 경우는 '한 번만' 장치 안에서 경보 장부를 쓴 직후~열쇠 파일을 쓰기 전
        // (같은 잠금 안 연이은 두 쓰기)에 꺼지고 다음 실행 전에 그 경보가 장부 50건 상한으로 밀려난 경우뿐 — 한 번 더 뜰 수 있으나 사라지지는 않는다(두 파일을 한 번에 쓰는 방법이 없음 · 설계 문서 §5-1 (나)).
        let issued = same && !!rec.alertId && (CL.readIntegrityEvents() || []).some((e) => e && e.id === rec.alertId);
        if (!issued) {
          const r = CL.appendIntegrityEventOnce(evOf({ ...(rec.alertId ? { id: rec.alertId } : {}), repoKey: rk, stopId: rec.sid, stopScope: slot }), stopOncePrefix(repo, wsLbl, slot) + rec.sid, { supersedeSameKindWs: true, repoKey: rk, sticky: true, match: alertMatchFor(slot) });
          issued = r === true || r === "skipped";
        }
        if (issued) writeEnrichStop(repo, wsLbl, { ...rec, issued: true }); // 표시 기록 실패=다음 호출이 위 확인으로 표시만 다시 채움
        return "done";
      });
      return; // 잠금을 못 잡음(살아 있는 다른 호출이 같은 기록을 바꾸는 중)·미룸이든 여기서 끝 — 저장소를 아는 알림은 멈춤 기록 잠금 밖에서 경보를 내지 않는다(6판)
    }
    // 저장소를 모르는 옛 호출 — 종전 그대로: 같은 사유의 열린 경보가 이미 있으면 재발행하지 않는다(2026-08-04 사용자 실보고: '다시 시도'를
    // 누를 때마다 같은 멈춤 경보가 새로 떠 반복처럼 보임). 사유가 다르면 종전대로 동종 교체(정확한 최신 사유 1건 유지).
    try {
      const openSame = (CL.readIntegrityEvents() || []).some((e) => e && !e.ack && e.kind === "enrich-parked"
        && e.workspace && CL.normWs(String(e.workspace)) === CL.normWs(wsLbl)
        && String(e.detailKo || e.detail || "").includes(`(사유: ${reason})`));
      if (openSame) return;
    } catch { /* 판독 실패=종전 동작(교체 발행) */ }
    CL.appendIntegrityEvent(evOf({}), { supersedeSameKindWs: true });
  } catch { /* 알림 실패가 실행기를 막지 않는다 */ }
}
// ── 진행 장부 자기치유(사용자 결정 2026-09-20 · D-2026-09-20-enrich-ledger-quarantine) ─────────────────────
// 작업·동의·확인 대기 장부는 정본(지도)이 아니라 진행 기록이다. 깨져 있으면 사람 손을 기다리며 방치하지 않고 실행기가
// 발견 즉시 옆으로 치우고(삭제 아님 — <파일>.broken-<시각>, 사고 추적 증거 보존·ab-5) 무결성 채널에 1건 남긴 뒤 새로 시작한다.
// 실행기는 설치본 최신 판이므로 여기서의 damaged 는 '옛 판독기 오판'이 아니라 실제 판독 불가다(옛 판독기 문제는 확장 화면·게이트 쪽 — bridgeStale).
const LEDGER_FILE_OF = { job: (repo) => jobFileFor(repo), consent: (repo) => consentFileFor(repo), deferred: (repo) => deferredFileFor(repo) };
const LEDGER_READ_OF = { job: (repo) => readEnrichJob(repo), consent: (repo) => readEnrichConsent(repo), deferred: (repo) => readDeferred(repo) };
function withDeferredLock(repo, fn) { return withLedgerLock(repo, deferredFileFor(repo) + ".lock", fn); }
// opts.locked=true 는 호출자가 이미 그 장부의 잠금을 쥐고 있을 때(grant/revoke). opts.notify=false 는 호출자가 알림을 직접 낼 때(확인 대기 — 정리 건수 동봉).
// 잠금 안에서 다시 읽어 '여전히 damaged' 일 때만 치운다 — 그 사이 다른 창이 정상 장부를 써 두었으면 손대지 않는다(검증 5판 blocker · ab-2).
// 작업 기록이 본 동의 세대의 최댓값(없거나 판독 불가=0) — 동의 장부 격리 뒤 새 장부의 세대 바닥.
function consentGenFloor(repo) {
  const jr = readEnrichJob(repo);
  let m = 0;
  if (jr.st === "ok") for (const a of jr.job.attempts || []) if (a && Number.isInteger(a.consentGen) && a.consentGen > m) m = a.consentGen;
  return m;
}
function quarantineLedger(repo, kind, wsLabel, detail, opts) {
  const fileOf = LEDGER_FILE_OF[kind];
  if (!fileOf) return { ok: false, reason: "kind" };
  const file = fileOf(repo);
  const body = () => {
    const st = LEDGER_READ_OF[kind](repo);
    if (st.st !== "damaged") return fs.existsSync(file) ? { ok: true, skipped: true } : { ok: true, absent: true }; // 정상=손대지 않음 · 없음=할 일 없음
    const to = file + ".broken-" + new Date().toISOString().replace(/[:.]/g, "-");
    try { fs.renameSync(file, to); } catch (e) { return { ok: false, reason: "rename-failed:" + String((e && e.code) || e).slice(0, 40) }; }
    // 동의 장부(확인 검증 3판 후속): 세대 번호 단조 불변식은 장부가 교체돼도 유지한다 — 새 장부의 genCounter 를 작업 기록이 본 세대 이상으로
    // 심어 재동의가 '새 세대'로 인식되게 한다(0에서 다시 세면 첫 재동의 gen 1 ≤ 지난 세대라 consent-stale 자동 재개 조건이 영원히 닫혀 사용자 재시도만 남는다).
    let seeded = 0, seedFailed = false;
    if (kind === "consent") {
      seeded = consentGenFloor(repo);
      if (seeded > 0 && !CL.atomicWrite(file, JSON.stringify({ schema: "enrich-consent-v1", genCounter: seeded, grants: [] }, null, 1))) seedFailed = true; // 실패=격리는 유지·재개는 수동 재시도로
    }
    if (!(opts && opts.notify === false)) notifyEnrichQuarantined(wsLabel, kind, path.basename(to), detail, { repoKey: CL.repoKeyOf(repo) });
    return { ok: true, to, ...(seeded > 0 ? { seeded } : {}), ...(seedFailed ? { seedFailed: true } : {}) };
  };
  if (opts && opts.locked) return body();
  const w = kind === "job" ? withJobLock(repo, body) : kind === "consent" ? withConsentLock(repo, body) : withDeferredLock(repo, body);
  if (!w.ok) return { ok: false, reason: "lock" };
  return w.result;
}
// 확인 대기 장부를 치우면 그 장부만 알던 '검증자 확인 대기' pending 은 아무도 다시 찾지 못한다(스윕 불침·시간 경과로도 정리 안 됨 —
// 검증 5판 blocker). 그래서 격리 직후 이 지도의 그런 pending(보강이 만드는 op 한정·표식 없는 것)을 즉시 정리한다(expired·deferred-quarantined).
// 정리된 제안은 다음 실행에서 다시 제안될 수 있다.
// 소유 판정(확인 검증 blocker): 자동 보강이 만든 pending 의 patchId 는 결정론(detPatchId(jobSeedOf(jobKey,startedAt), attemptId, index, rev))이라
// 현재 작업 기록만으로 재계산할 수 있다 — 연산명·분류로 추정하면 수동(map-runtime propose/classify)·정책 위임 제안까지 만료시킨다.
function enrichOwnedPatchIds(job, revMax) {
  const out = new Map(); // patchId → { attemptId, index, rev }
  if (!job || !job.jobKey || !job.startedAt || !Array.isArray(job.attempts)) return out;
  const seed = jobSeedOf(job.jobKey, job.startedAt);
  const rmax = Number.isInteger(revMax) ? revMax : 12;
  for (const a of job.attempts) {
    if (!a) continue;
    const n = a.results && Array.isArray(a.results.items) ? a.results.items.length : 0;
    const rTop = Math.max(rmax, (a.cursor && Number.isInteger(a.cursor.rev) ? a.cursor.rev : 0) + 6); // rev 는 재개마다 최대 5씩 오를 수 있어 현재 rev+6 까지 포함
    for (let i = 0; i < n; i++) for (let rev = 0; rev <= rTop; rev++) out.set(detPatchId(seed, a.attemptId, i, rev), { attemptId: a.attemptId, index: i, rev });
  }
  return out;
}
// 정리 대상 = 소유가 증명된 pending ∧ lifecycle proposed|classified ∧ classification verifier-resolved|auto(강등 에스컬레이션은 auto 로 남아 있다)
// ∧ 작업 커서가 이미 지나간 항목(index < cursor.nextIndex). 커서가 아직 그 항목에 있으면(propose/classify 뒤 apply 전 종료 등) 재개 실행이
// 그 pending 을 그대로 이어 처리하므로 건드리지 않는다(2판 blocker — 검증자 호출이 없는 일반 auto 제안은 확인 대기 장부에 들어간 적이 없다).
// 커서가 지나갔는데 아직 classified 인 것만 '확인 대기 장부만이 소비할 수 있던' 고아다. needs-investigation·intent-choice 등 사용자 결정 대기는 제외.
// 작업 기록이 없으면 정리 0(보수).
function expireOrphanedVerifierPending(repo, mapId, MP, PM, job) {
  let expired = 0, failed = 0, skipped = 0, inFlight = 0;
  const owned = enrichOwnedPatchIds(job);
  if (!owned.size) return { expired, failed, skipped, inFlight, noJob: true };
  const nextOf = new Map();
  for (const a of job.attempts) if (a) nextOf.set(a.attemptId, a.cursor && Number.isInteger(a.cursor.nextIndex) ? a.cursor.nextIndex : 0);
  try {
    const d = MP.dirsFor(repo, mapId);
    const names = fs.existsSync(d.pending) ? fs.readdirSync(d.pending).filter((f) => f.endsWith(".json")) : [];
    for (const f of names) {
      let rec = null;
      try { rec = JSON.parse(fs.readFileSync(path.join(d.pending, f), "utf8")); } catch { continue; }
      const own = rec && rec.patch ? owned.get(String(rec.patch.patchId)) : null;
      if (!own) { skipped++; continue; }
      if (rec.lifecycle !== "proposed" && rec.lifecycle !== "classified") continue;
      if (rec.lifecycle === "classified" && rec.classification !== "verifier-resolved" && rec.classification !== "auto") continue; // 사용자 결정 대기 등 제외
      if (own.index >= (nextOf.get(own.attemptId) || 0)) { inFlight++; continue; } // 재개 실행이 이어 처리할 항목
      const r = MP.expirePendingPatch(repo, mapId, rec.patch.patchId, PM.opHashOf(rec.patch), "deferred-quarantined");
      if (r && r.ok) expired++; else failed++;
    }
  } catch { /* 열거 실패=정리 0 — 알림에 그대로 적힌다 */ }
  return { expired, failed, skipped, inFlight };
}
function notifyEnrichQuarantined(wsLabel, kind, keptName, detail, extra) {
  try {
    const wsLbl = String(wsLabel || "");
    if (!wsLbl) return;
    const ko = kind === "job"
      ? `자동 보강 작업 기록이 깨져 있어 옆으로 치우고 새로 시작했어요(보존: ${keptName}).`
      : kind === "consent"
        ? `자동 보강 동의 기록이 깨져 있어 옆으로 치웠어요 — 대시보드에서 자동 보강을 다시 켜 주세요(보존: ${keptName}).`
        : `자동 보강 확인 대기 기록이 깨져 있어 옆으로 치웠어요 — ${extra && extra.noJob ? "작업 기록이 없어 어느 제안이 이 장부 것인지 확인할 수 없어 정리하지 않았어요" : `기다리던 항목 ${extra && Number.isInteger(extra.expired) ? extra.expired : 0}건은 정리했고 다음 실행에서 다시 제안될 수 있어요${extra && extra.failed ? `(정리 실패 ${extra.failed}건)` : ""}`}(보존: ${keptName}).`;
    const en = kind === "job"
      ? `The auto-enrichment job ledger was corrupt; it was set aside and a fresh one starts (kept: ${keptName}).`
      : kind === "consent"
        ? `The auto-enrichment consent record was corrupt and was set aside — re-enable auto-enrichment in the dashboard (kept: ${keptName}).`
        : `The auto-enrichment verification queue was corrupt and was set aside — ${extra && extra.noJob ? "no job ledger to prove which proposals belonged to it, so nothing was cleared" : `${extra && Number.isInteger(extra.expired) ? extra.expired : 0} waiting item(s) were cleared and may be proposed again on the next run${extra && extra.failed ? ` (${extra.failed} could not be cleared)` : ""}`} (kept: ${keptName}).`;
    CL.appendIntegrityEvent({ ts: new Date().toISOString(), workspace: wsLbl, kind: "enrich-quarantined", severity: "warning", ledger: kind, ...(extra && extra.repoKey ? { repoKey: extra.repoKey } : {}), detailKo: ko, detailEn: en, detail: ko + (detail ? ` [${String(detail).slice(0, 80)}]` : "") }, { supersedeSameKindWs: true, match: (e) => e.ledger === kind && String(e.repoKey || "") === String((extra && extra.repoKey) || "") }); // 다른 장부(동의를 다시 켜 달라는 것 등) · 다른 저장소의 경고는 지우지 않는다
  } catch { /* 알림 실패가 실행기를 막지 않는다 */ }
}
function jobKeyOf(mapId, authorityHash, decisionContextHash) {
  return sha1(String(mapId) + "|" + String(authorityHash) + (decisionContextHash ? "|" + decisionContextHash : ""));
}
// 치웠던 그 장부를 다음 실행이 정상으로 읽었다 — '기록이 깨져 옆으로 치웠어요' 경보를 닫는다(D-2026-12-22-alert-close-on-success). 장부가 아직 없으면 그대로 둔다.
// 동의 장부는 치우면서 빈 장부를 심으므로 읽히는 것만으로는 부족하다 — 동의가 다시 들어 있을 때만(그 경보가 청한 일 = 자동 보강 다시 켜기).
function closeQuarantineAlert(wsLabel, repo, kind) {
  try { const rk = CL.repoKeyOf(repo); CL.supersedeIntegrity("", "enrich-quarantined", String(wsLabel || ""), { match: (e) => e.ledger === kind && (!e.repoKey || e.repoKey === rk) }); } catch { /* 표시 전용 */ }
}

// ── 검증 확인 대기 장부(enrich-deferred-v1) ────────────────────────────────────
// Project MAP pending은 patch/lifecycle 정본이고, 이 장부는 P8 실행기의 운영 상태만 보존한다. job 파일과 분리해
// 새 source 세대가 와도 확인 대기 사유·호출 세대가 사라지지 않는다. 일반 tick이 여는 외부 호출은 autoAskDue 하나뿐이다
// (답을 받았는데 아직 열려 있는 항목 — D-2026-12-23-verdict-retry).
const DEFERRED_PHASES = ["waiting", "calling", "answered", "uncertain", "settled", "stale"];
const DEFERRED_REASONS = ["no-verifier", "inconclusive", "uncertain-call", "answered", "cas-stale", "settled", "provider-waiting"]; // provider-waiting=[2단계 묶음 1-나] 판정 담당(Codex)이 일시 거절 중이라 첫 요청을 미룸
const DEFERRED_TERMINAL_KEEP_MS = 60 * 24 * 60 * 60 * 1000;
function validateDeferred(d) {
  if (!d || typeof d !== "object" || Array.isArray(d) || d.schema !== "enrich-deferred-v1" || !Array.isArray(d.records)) return "root";
  if (Object.keys(d).some((k) => !["schema", "records"].includes(k))) return "root-key";
  const ids = new Set();
  for (const r of d.records) {
    if (!r || typeof r !== "object" || Array.isArray(r)) return "record";
    const allowed = ["mapId", "patchId", "opHash", "jobKey", "jobRunId", "attemptId", "itemIndex", "framing", "phase", "reason", "retryGeneration", "lastLinkGeneration", "callToken", "callTrigger", "resolution", "terminalOutcome", "history", "createdAt", "updatedAt", "rebasedFrom"];
    if (Object.keys(r).some((k) => !allowed.includes(k))) return "record-key";
    if (!UUID_RE.test(String(r.mapId)) || !UUID_RE.test(String(r.patchId)) || !FP_RE.test(String(r.opHash)) || !FP_RE.test(String(r.jobKey))) return "identity";
    if (ids.has(r.patchId)) return "duplicate"; ids.add(r.patchId);
    if (!Number.isInteger(r.attemptId) || r.attemptId < 0 || !Number.isInteger(r.itemIndex) || r.itemIndex < 0) return "position";
    if (r.jobRunId !== undefined && !FP_RE.test(String(r.jobRunId))) return "job-run-id";
    if (!["resolution", "conflict"].includes(r.framing) || !DEFERRED_PHASES.includes(r.phase) || !DEFERRED_REASONS.includes(r.reason)) return "state";
    if (!Number.isInteger(r.retryGeneration) || r.retryGeneration < 0 || typeof r.createdAt !== "string" || typeof r.updatedAt !== "string") return "meta";
    if (r.lastLinkGeneration !== undefined && typeof r.lastLinkGeneration !== "string") return "link-generation";
    if (r.callToken !== undefined && typeof r.callToken !== "string") return "call-token";
    if (r.callTrigger !== undefined && !["initial", "manual", "link"].includes(r.callTrigger)) return "call-trigger";
    if (r.terminalOutcome !== undefined && (!["applied", "rejected"].includes(r.terminalOutcome) || !["settled", "stale"].includes(r.phase))) return "terminal-outcome";
    if (r.rebasedFrom !== undefined && !UUID_RE.test(String(r.rebasedFrom))) return "rebased-from";
    if (!Array.isArray(r.history) || r.history.length > 40) return "history";
    for (const h of r.history) {
      if (!h || typeof h !== "object" || Array.isArray(h) || Object.keys(h).some((k) => !["generation", "trigger", "outcome", "at"].includes(k))
        || !Number.isInteger(h.generation) || h.generation < 0 || typeof h.trigger !== "string" || typeof h.outcome !== "string" || typeof h.at !== "string") return "history-row";
    }
    if (r.resolution !== undefined) {
      const z = r.resolution;
      if (!z || typeof z !== "object" || Array.isArray(z) || Object.keys(z).some((k) => !["patchId", "opHash", "baseDecisionContextHash", "verdict", "claims"].includes(k))
        || z.patchId !== r.patchId || z.opHash !== r.opHash || !FP_RE.test(String(z.baseDecisionContextHash)) || !["support", "reject"].includes(z.verdict) || !Array.isArray(z.claims)) return "resolution";
      if (z.verdict === "support" && (z.claims.length < 1 || !z.claims.some((c) => c && c.stance === "support"))) return "resolution-support";
      for (const c of z.claims) {
        if (!c || typeof c !== "object" || Array.isArray(c) || Object.keys(c).some((k) => !["file", "contentHash", "locator", "stance"].includes(k))
          || typeof c.file !== "string" || !c.file || !FP_RE.test(String(c.contentHash)) || typeof c.locator !== "string" || !c.locator || !["support", "rebut"].includes(c.stance)) return "resolution-claim";
      }
    }
  }
  return null;
}
function readDeferred(repo) {
  const r = readJson3(deferredFileFor(repo));
  if (r.st === "absent") return { st: "ok", data: { schema: "enrich-deferred-v1", records: [] } };
  if (r.st !== "ok") return { st: "damaged" };
  const e = validateDeferred(r.data); return e ? { st: "damaged", detail: e } : { st: "ok", data: r.data };
}
function updateDeferred(repo, mut) {
  const w = withDeferredLock(repo, () => {
    const cur = readDeferred(repo); if (cur.st !== "ok") return { ok: false, reason: "deferred-damaged" };
    const next = mut(cur.data); if (next === null) return { ok: true, unchanged: true, data: cur.data };
    const cutoff = Date.now() - DEFERRED_TERMINAL_KEEP_MS;
    const compact = { ...next, records: next.records.filter((r) => {
      if (!["settled", "stale"].includes(r.phase)) return true;
      const t = Date.parse(r.updatedAt);
      return !Number.isFinite(t) || t >= cutoff;
    }) };
    const e = validateDeferred(compact); if (e) return { ok: false, reason: "deferred-invalid:" + e };
    return CL.atomicWrite(deferredFileFor(repo), JSON.stringify(compact, null, 1)) ? { ok: true, data: compact } : { ok: false, reason: "write" };
  });
  return w.ok ? w.result : { ok: false, reason: "lock" };
}
function deferredRecord(repo, patchId) {
  const r = readDeferred(repo); return r.st === "ok" ? r.data.records.find((x) => x.patchId === patchId) || null : null;
}
function ensureDeferredWaiting(repo, meta, reason) {
  const now = new Date().toISOString(); let created = false;
  const w = updateDeferred(repo, (d) => {
    if (d.records.some((r) => r.patchId === meta.patchId)) return null;
    created = true;
    return { ...d, records: [...d.records, { ...meta, phase: "waiting", reason: reason || "no-verifier", retryGeneration: 0, history: [], createdAt: now, updatedAt: now }] };
  });
  return w.ok ? { ok: true, created } : { ok: false, reason: w.reason };
}
function recoverDeferredCalls(repo) {
  const now = new Date().toISOString();
  return updateDeferred(repo, (d) => d.records.some((r) => r.phase === "calling") ? ({ ...d, records: d.records.map((r) => r.phase === "calling"
    ? { ...r, phase: "uncertain", reason: "uncertain-call", callToken: undefined, callTrigger: undefined, updatedAt: now, history: [...r.history, { generation: r.retryGeneration, trigger: "recovery", outcome: "uncertain-call", at: now }].slice(-40) }
    : r) }) : null);
}
function beginDeferredCall(repo, meta, trigger, linkGeneration) {
  const now = new Date().toISOString(), token = crypto.randomBytes(8).toString("hex"); let action = "skip", recOut = null;
  const w = updateDeferred(repo, (d) => {
    const i = d.records.findIndex((r) => r.patchId === meta.patchId); let r = i >= 0 ? d.records[i] : null;
    if (r && r.opHash !== meta.opHash) { action = "conflict"; return null; }
    if (r && r.phase === "answered") { action = "answered"; recOut = r; return null; }
    if (r && ["settled", "stale"].includes(r.phase)) { action = "skip"; recOut = r; return null; }
    const manual = trigger === "manual";
    const link = trigger === "link" && (!r || r.reason === "no-verifier") && String(linkGeneration || "") !== String(r && r.lastLinkGeneration || "");
    const initial = trigger === "initial" && (!r || (r.phase === "waiting" && r.history.length === 0));
    const auto = trigger === "auto" && !!r && autoAskDue(r);
    if (!(initial || manual || link || auto)) { action = "skip"; recOut = r; return null; }
    const generation = r ? r.retryGeneration + (manual || link || auto ? 1 : 0) : 0;
    const next = r ? { ...r } : { ...meta, phase: "waiting", reason: "no-verifier", retryGeneration: 0, history: [], createdAt: now, updatedAt: now };
    Object.assign(next, { phase: "calling", reason: next.reason || "no-verifier", retryGeneration: generation, callToken: token, callTrigger: auto ? undefined : trigger, updatedAt: now, ...(link ? { lastLinkGeneration: String(linkGeneration || "") } : {}) });
    const records = [...d.records]; if (i >= 0) records[i] = next; else records.push(next);
    action = "call"; recOut = next; return { ...d, records };
  });
  return w.ok ? { ok: true, action, record: recOut, token } : { ok: false, action: "error", reason: w.reason };
}
function finishDeferredCall(repo, patchId, token, outcome, resolution, trigger) {
  const now = new Date().toISOString(); let out = null;
  const w = updateDeferred(repo, (d) => {
    const i = d.records.findIndex((r) => r.patchId === patchId); if (i < 0) return null;
    const r = d.records[i]; if (r.phase !== "calling" || r.callToken !== token) return null;
    const answered = resolution && ["support", "reject"].includes(resolution.verdict);
    const next = { ...r, phase: answered ? "answered" : outcome === "uncertain-call" ? "uncertain" : "waiting", reason: answered ? "answered" : outcome, callToken: undefined, callTrigger: undefined,
      ...(answered ? { resolution } : { resolution: undefined }), updatedAt: now,
      history: [...r.history, { generation: r.retryGeneration, trigger: trigger || r.callTrigger || "initial", outcome, at: now }].slice(-40) };
    const records = [...d.records]; records[i] = next; out = next; return { ...d, records };
  });
  return w.ok ? { ok: true, record: out } : { ok: false, reason: w.reason };
}
// [재변환 상한 제외 · 검증 3회차] 한 항목(같은 작업·실행 세대·시도·항목 자리)의 열린 확인 대기 행을 모두 낡음으로 — 확인이 필요한 항목은 재변환 세대마다
// 패치 번호가 달라 행이 여럿 생긴다(마지막 세대 하나만 정리하면 앞 세대 행이 확인 대기로 남음). 반환=updateDeferred 결과(쓰기 실패=ok:false).
const DEFERRED_OPEN = ["waiting", "calling", "answered", "uncertain"];
const sameItemRow = (r, jobKey, jobRunId, attemptId, itemIndex) => r.jobKey === jobKey && r.jobRunId === jobRunId && r.attemptId === attemptId && r.itemIndex === itemIndex;
// [구현 검증 4회차] 한 항목 자리(같은 작업·실행 세대·시도·항목)의 확인 대기 행 전부(닫힌 행 포함) — 재기반으로 번호가 바뀐 제안도 같은 자리를 이어받는다(transferDeferredRebase). 장부 판독 실패=null
function itemDeferredRows(repo, jobKey, jobRunId, attemptId, itemIndex) {
  const r = readDeferred(repo); if (r.st !== "ok") return null;
  return r.data.records.filter((x) => sameItemRow(x, jobKey, jobRunId, attemptId, itemIndex));
}
// [구현 검증 6회차 · 뿌리 막기] 작업 진행 자리가 '재변환 대기(super)'로 쥐고 있는 항목 자리 — 보류된 작업도 포함(다시 시도로 그 자리에서 이어짐). 없으면 null.
// 이 자리의 확인 대기 행은 시작 단계(retryDeferredResolutions)가 건드리지 않는다: 그 항목은 진행 자리가 곧 옛 제안을 만료하고 다시 만들거나(낮은 세대) 뺀다(상한).
// 시작 단계가 먼저 새 번호로 다시 만들면(재기반) 진행 자리가 모르는 제안이 생겨, 따로 적용되거나 열린 채 남는다(4~6회차 지적 전부의 출발점).
function superPendingSlot(repo) {
  const jr = readEnrichJob(repo);
  if (jr.st !== "ok" && jr.st !== "absent") return { unreadable: true }; // [7회차] 작업 기록을 지금 못 읽으면 '표식 없음'으로 읽지 않는다 — 호출자가 이번 실행의 확인 대기 처리를 하지 않음
  if (jr.st !== "ok" || !jr.job || !["open", "parked"].includes(jr.job.phase)) return null;
  const a = Array.isArray(jr.job.attempts) && jr.job.attempts.length ? jr.job.attempts[jr.job.attempts.length - 1] : null;
  if (!a || a.phase !== "applying" || !a.cursor || !a.cursor.super) return null;
  return { jobKey: jr.job.jobKey, jobRunId: jobRunIdOf(jr.job), attemptId: a.attemptId, itemIndex: a.cursor.nextIndex };
}
// [4-가-2 ③] 선점된 채 남은 제안 하나를 거둔다(판정 · 되돌리기 · 종결 채우기는 map-pipeline settleClaim 한 곳) — 한 일은 실행 기록에 한 줄. 부르는 자리: 확인 대기 처리 ·
// 작업 커서의 항목 · 다시 만들기 예약의 옛 번호와 같은 자리의 다른 번호 · 실행 시작(아무도 가리키지 않는 선점). 결과가 '모름'이면 호출자는 그 항목을 끝내지 않고 다음 실행에서 다시 본다.
function settleClaimNow(repo, env, mapId, patchId, at) {
  let r;
  try { r = env.MP.settleClaim(repo, mapId, patchId); } catch (e) { r = { st: "transient", code: "read-uncertain", reason: String((e && e.message) || e) }; }
  if (r.st !== "none" && typeof env.log === "function") env.log({ route: "claim-settle", reason: at, outcome: r.st, detail: JSON.stringify({ patchId, ...(r.code ? { code: r.code } : {}), ...(r.reason ? { reason: r.reason } : {}) }).slice(0, 400) });
  return r;
}
// [4-가-2 ②] 쓰다 만 지도 수정 기록 정리 — 실행 시작 관문 · 적용 도중 · 확인 대기 적용이 같은 판정(settleActiveWal)을 쓰고 결과를 버리지 않는다.
function settleWalNow(repo, env) {
  const sw = env.MP.settleActiveWal(repo);
  if (typeof env.log === "function") env.log({ route: "wal-settle", reason: sw.st === "clear" ? "clear" : sw.code, outcome: sw.st === "clear" ? "settled" : sw.st === "transient" ? "retry-later" : "blocked", detail: JSON.stringify({ actions: sw.actions, ...(sw.reason ? { reason: sw.reason } : {}) }).slice(0, 600) });
  return sw;
}
// [4-가-2 ⑤] 일시 실패가 재시도를 다 쓰고 멈출 때 남기는 마지막 실패 문구 — 비밀값 꼴을 가리고 짧게.
// 꼴='단계(코드): 원문' — 단계 · 코드는 부호로만 적고 화면(parkReasonText)이 한글 · 영문으로 옮긴다(원문은 프로그램이 쓴 말이라 언어가 섞일 수 있음).
const whyOf = (stage, code, text) => stage + "(" + String(code || "failed") + ")" + (text ? ": " + String(text) : "");
const shortWhy = (w) => { const t = CL.redactProviderDetail(w || ""); return t.length > 120 ? t.slice(0, 119) + "…" : t; };
function settleItemDeferred(repo, jobKey, jobRunId, attemptId, itemIndex) {
  const now = new Date().toISOString();
  return updateDeferred(repo, (d) => {
    let ch = false;
    const records = d.records.map((r) => {
      if (sameItemRow(r, jobKey, jobRunId, attemptId, itemIndex) && DEFERRED_OPEN.includes(r.phase)) { ch = true; return { ...r, phase: "stale", reason: "cas-stale", callToken: undefined, callTrigger: undefined, resolution: undefined, updatedAt: now }; }
      return r;
    });
    return ch ? { ...d, records } : null;
  });
}
function settleDeferred(repo, patchId, phase, reason, terminalOutcome) {
  const now = new Date().toISOString();
  return updateDeferred(repo, (d) => d.records.some((r) => r.patchId === patchId) ? ({ ...d, records: d.records.map((r) => r.patchId === patchId
    ? { ...r, phase: phase || "settled", reason: reason || "settled", callToken: undefined, callTrigger: undefined, resolution: undefined,
      ...((terminalOutcome || r.terminalOutcome) ? { terminalOutcome: terminalOutcome || r.terminalOutcome } : {}), updatedAt: now }
    : r) }) : null);
}
// ── 확인 대기 다시 판정(D-2026-12-23-verdict-retry) ──
// 스스로 다시 묻는 항목: 답을 한 번이라도 받았는데 아직 열려 있는 것. 지금 판은 '판단할 수 없음'을 바로 닫으므로(closeUndecided), 열린 채 남은 그런 항목은
// 파일 앞부분만 보내던 옛 자료로 물은 것이거나 답을 받은 뒤 지도가 바뀌어 다시 만든 것이다. 답을 받으면 그 자리에서 끝나고, 답을 못 받으면 한 번 더까지만
// (받은 답 뒤의 빈 시도 2번 · 스스로 물은 횟수 3번에서 멈춤 — 그 뒤는 사람의 '다시 시도'). 한 번도 답을 못 받은 항목(연결 없음 · 호출 결과 유실)은 종전 규칙 그대로다.
const VERDICT_ANSWERS = ["inconclusive", "support", "reject"], AUTO_ASK_MAX = 3, NO_ANSWER_STOP = 2;
function autoAskDue(rec) {
  if (!rec || !["waiting", "uncertain"].includes(rec.phase)) return false;
  const h = rec.history || []; let k = h.length - 1; while (k >= 0 && !VERDICT_ANSWERS.includes(h[k].outcome)) k--;
  return k >= 0 && h.length - 1 - k < NO_ANSWER_STOP && h.filter((x) => x.trigger === "auto").length < AUTO_ASK_MAX;
}
// 판단할 수 없음 = 지도에 넣지 않고 닫는다(제안 만료 + 장부 settled/inconclusive — 기각과 구분). 그 파일이 다시 바뀌면 보강이 새로 살펴본다.
function closeUndecided(repo, MP, mapId, patchId, opHash) {
  const ex = MP.expirePendingPatch(repo, mapId, patchId, opHash, "undecided");
  if (ex.ok) { settleDeferred(repo, patchId, "settled", "inconclusive"); return "undecided"; }
  if (ex.reason === "already-applied") { settleDeferred(repo, patchId, "settled", "settled", "applied"); return "applied"; }
  return "later"; // 잠금 등 일시 — 대기로 남아 다음 실행이 이어서
}
// 판정 진행 · 마지막 결과. 쓰는 쪽=실행 잠금을 쥔 실행기 하나. 진행(run)은 그 실행이 지금도 잠금을 쥐고 살아 있을 때만 화면에 내보낸다(도중에 꺼지면 '요청 중'이 남지 않게).
function readVerdict(repo) { const r = readJson3(verdictFileFor(repo)); return r.st === "ok" && r.data && r.data.schema === "enrich-verdict-v1" ? r.data : { schema: "enrich-verdict-v1", run: null, last: null }; }
function writeVerdict(repo, patch) { try { return CL.atomicWrite(verdictFileFor(repo), JSON.stringify({ ...readVerdict(repo), ...patch }, null, 1)); } catch { return false; } } // 표시 전용 — 실패해도 판정은 계속
function verdictView(repo) {
  const v = readVerdict(repo); let asking = null;
  if (v.run && Number.isInteger(v.run.at) && Number.isInteger(v.run.total)) {
    try { const lk = require(path.join(__dirname, "enrich-stall.js")).runLockState(repo); if (lk.held && lk.alive === true && lk.runId === v.run.runId) asking = { at: v.run.at, total: v.run.total }; } catch { /* 모름=진행 표시 없음 */ }
  }
  return { asking, last: v.last && typeof v.last === "object" && typeof v.last.at === "string" ? v.last : null };
}
// 제안이 놓인 자리 — 확인 대기 장부는 저장소에 하나인데 제안 파일은 갈래(브랜치)마다 따로라, 지금 갈래에서 만든 것만 판정할 수 있다.
// 반환: "here" | { branch, type } | "none"(어디에도 없음) | "unknown"(지금 못 읽음).
const PLACE_MEMO = new Map(); // 제안 번호 → 다른 자리(제안의 기준 갈래는 바뀌지 않음)
function proposalPlace(repo, mapId, patchId, MP, mineDir) {
  let mine = mineDir; if (!mine) try { mine = MP.dirsFor(repo, mapId).pending; } catch { return "unknown"; }
  const name = patchId + ".json";
  if (fs.existsSync(path.join(mine, name))) return "here";
  if (PLACE_MEMO.has(patchId)) return PLACE_MEMO.get(patchId);
  const root = path.dirname(MP.pipeRootFor(repo)); let ns; try { ns = fs.readdirSync(root); } catch { return "unknown"; }
  for (const k of ns) {
    let raw; try { raw = fs.readFileSync(path.join(root, k, mapId, "pending", name), "utf8"); } catch (e) { if (e && (e.code === "ENOENT" || e.code === "ENOTDIR")) continue; return "unknown"; }
    try { const ref = JSON.parse(raw).patch.basis.ref; const p = { branch: String((ref && ref.name) || ""), type: String((ref && ref.type) || "") }; PLACE_MEMO.set(patchId, p); return p; } catch { return "unknown"; }
  }
  return "none";
}
const BRANCH_MEMO = new Map(); // 제안 보관 폴더(갈래마다 다름) → 갈래 이름 — 화면을 그릴 때마다 git 을 부르지 않게
function currentBranchOf(repo, MP) {
  let k; try { k = MP.pipeRootFor(repo); } catch { return null; }
  if (!BRANCH_MEMO.has(k)) { let b = null; try { const g = MP.gitInfoEx(repo); if (g.st === "uncertain") return null; b = g.st === "ok" && g.info.branch ? String(g.info.branch) : null; } catch { return null; } BRANCH_MEMO.set(k, b); }
  return BRANCH_MEMO.get(k);
}
// 화면 셈: 지금 갈래에서 판정할 수 있는 수 · 다른 갈래 이름별 수. 갈래를 알 수 없으면(git 조회 불가) known:false — 화면은 갈래를 나누지 않고 전체 수만 말한다.
function awaitingPlaces(repo, mapId, ds) {
  const out = { known: true, here: 0, elsewhere: 0, branches: [], samePlace: 0 };
  if (!ds || ds.st !== "ok" || !(ds.records || []).length) return out;
  const MP = require(path.join(__dirname, "map-pipeline.js")), names = new Set(), mineOf = new Map(); // 보관 폴더 계산은 지도마다 한 번
  const branch = currentBranchOf(repo, MP);
  for (const r of ds.records) {
    const mid = mapId || r.mapId; if (!mineOf.has(mid)) { let d = null; try { d = MP.dirsFor(repo, mid).pending; } catch { /* 모름 */ } mineOf.set(mid, d); }
    const p = mineOf.get(mid) ? proposalPlace(repo, mid, r.patchId, MP, mineOf.get(mid)) : "unknown";
    if (p === "unknown") { out.known = false; continue; }
    if (p === "here") out.here++;
    else if (p !== "none") { if (p.branch && p.branch === branch) out.samePlace++; else { out.elsewhere++; if (p.branch) names.add(p.branch); } } // 이름이 같은데 자리가 다름=다른 작업 폴더
  }
  out.branches = [...names].sort(); return out;
}
function branchGone(repo, name) { // 그 갈래가 지워졌는가 — git 이 '없음'이라고 답했을 때만 참
  if (!name) return false;
  try { const g = require("child_process").spawnSync("git", ["-c", "safe.directory=*", "-C", repo, "show-ref", "--verify", "--quiet", "refs/heads/" + name], { timeout: 5000, windowsHide: true }); return !g.error && g.status === 1; } catch { return false; }
}
// 판정 자료를 고르는 재료: 제안이 인용한 원문(그 작업 기록이 아직 있으면) · 지금 설명이 정해진 때의 커밋(없으면 그 시도의 발췌 기준 커밋)
function verdictHints(repo, topo, patch, from) {
  let item = from && from.item, base = from && from.excerptBase;
  if (!item && from && from.rec) {
    const jr = readEnrichJob(repo), rec = from.rec;
    const a = jr.st === "ok" && jobRunIdOf(jr.job) === rec.jobRunId ? (jr.job.attempts || []).find((x) => x.attemptId === rec.attemptId) : null;
    item = a && a.results && Array.isArray(a.results.items) ? a.results.items[rec.itemIndex] : null; base = base || (a && a.excerptBase) || null;
  }
  const ex = existingDecisionOf(repo, topo || {}, patch.targetId);
  const quotes = item ? [...(item.evidence || []), ...(item.claims || [])].filter((q) => q && typeof q.file === "string" && typeof q.quote === "string").map((q) => ({ file: q.file, quote: q.quote })) : [];
  return { quotes, baseRef: (ex && ex.baseHead) || base || null };
}
function deferredSummary(repo, mapId) {
  const r = readDeferred(repo); if (r.st !== "ok") return { st: r.st, awaiting: null, records: [] };
  const selected = r.data.records.filter((x) => !mapId || x.mapId === mapId);
  const records = selected.filter((x) => ["waiting", "calling", "answered", "uncertain"].includes(x.phase));
  const terminalRecords = selected.filter((x) => ["applied", "rejected"].includes(x.terminalOutcome));
  const undecidedRecords = selected.filter((x) => x.phase === "settled" && x.reason === "inconclusive" && !x.terminalOutcome); // 판단할 수 없어 넣지 않고 닫은 것
  const unattributedRecords = selected.filter((x) => !x.jobRunId);
  return { st: "ok", awaiting: records.length, records, terminalRecords, undecidedRecords, unattributed: unattributedRecords.length, unattributedRecords };
}
// [재변환 상한 제외 · 검증 1회차 주의] 받은 목록(results.items) 안에서 적용 단계에 빠진 항목 수 — 관문에서 빠진 항목(받은 목록 밖)과 나눈다:
// 적용 단계 제외는 원래 응답 색인 sourceIdx[i] 로 기록되므로 sourceIdx 에 든 색인만 센다(옛 기록에 sourceIdx 가 없으면 변환 단계 제외만).
function inResultDropCount(a) {
  const drops = a && Array.isArray(a.droppedItems) ? a.droppedItems : [];
  if (a && Array.isArray(a.sourceIdx)) { const src = new Set(a.sourceIdx); return drops.filter((d) => d && src.has(d.index)).length; }
  return drops.filter((d) => d && d.stage === "convert").length;
}
const undecidedOf = (records, jobKey, runId) => (records || []).filter((r) => r.jobKey === jobKey && runId && r.jobRunId === runId && r.phase === "settled" && r.reason === "inconclusive" && !r.terminalOutcome).length;
function enrichOutcomeSummary(job, deferred) {
  if (!job) return { applied: 0, rejected: 0, undecided: 0, awaiting: deferred && deferred.st === "ok" ? deferred.awaiting || 0 : null, investigation: 0, otherAwaiting: 0, unattributed: deferred && deferred.st === "ok" ? deferred.unattributed || 0 : null };
  const runId = jobRunIdOf(job);
  const appliedIds = new Set(), rejectedIds = new Set();
  for (const a of job.attempts || []) {
    for (const id of ((a.cursor && a.cursor.appliedPatchIds) || [])) appliedIds.add(id);
    for (const z of (a.resolutions || [])) if (z && z.verdict === "reject" && z.patchId) rejectedIds.add(z.patchId);
  }
  if (deferred && deferred.st === "ok") for (const r of (deferred.terminalRecords || [])) {
    if (r.jobKey !== job.jobKey || !runId || r.jobRunId !== runId) continue;
    if (r.terminalOutcome === "applied") { appliedIds.add(r.patchId); rejectedIds.delete(r.patchId); }
    if (r.terminalOutcome === "rejected") { rejectedIds.add(r.patchId); appliedIds.delete(r.patchId); }
  }
  const awaiting = deferred && deferred.st === "ok" ? (deferred.records || []).filter((r) => r.jobKey === job.jobKey && runId && r.jobRunId === runId).length : null;
  const undecided = deferred && deferred.st === "ok" ? undecidedOf(deferred.undecidedRecords, job.jobKey, runId) : 0;
  const otherAwaiting = deferred && deferred.st === "ok" ? (deferred.records || []).filter((r) => r.mapId === job.mapId && r.jobRunId && (!runId || r.jobRunId !== runId)).length : 0;
  const last = job.attempts && job.attempts.length ? job.attempts[job.attempts.length - 1] : null;
  const itemCount = last && last.results && Array.isArray(last.results.items) ? last.results.items.length : 0;
  const dropped = last && Array.isArray(last.droppedItems) ? last.droppedItems.length : 0; // 1단계 관문에서 항목 단위로 제외된 수(화면 표기)
  return { applied: appliedIds.size, rejected: rejectedIds.size, undecided, dropped, awaiting, otherAwaiting, unattributed: deferred && deferred.st === "ok" ? deferred.unattributed || 0 : null,
    investigation: awaiting === null ? null : Math.max(0, itemCount - appliedIds.size - rejectedIds.size - undecided - awaiting - inResultDropCount(last)) }; // 적용 단계에 빠진 항목은 조사 대기 아님
}

// ── 결정론 patchId(설계 3·6차 — RFC 4122 name-based·rev 세대 포함·재계산 동일·rebase 불변) ──
// 3차 blocker④: patchId에 job '실행 세대'(startedAt — 장부 영속·불변·재계산 가능)를 결속 — v11에서 같은
// jobKey의 새 실행(sourceFp 상이)이 이전 실행의 patchId를 재사용해 P2 잔존 pending과 충돌하는 경로 차단.
function jobSeedOf(jobKey, startedAt) { return sha1(String(jobKey) + "|" + String(startedAt)); }
function jobRunIdOf(job) { return job && job.jobKey && job.startedAt ? jobSeedOf(job.jobKey, job.startedAt) : null; }
function detPatchId(jobKey, attemptId, index, rev) {
  const h = crypto.createHash("sha1").update(jobKey + ":" + attemptId + ":" + index + ":" + rev).digest();
  const b = Buffer.from(h.subarray(0, 16));
  b[6] = (b[6] & 0x0f) | 0x50; // version 5(name-based)
  b[8] = (b[8] & 0x3f) | 0x80; // variant RFC 4122
  const x = b.toString("hex");
  return x.slice(0, 8) + "-" + x.slice(8, 12) + "-" + x.slice(12, 16) + "-" + x.slice(16, 20) + "-" + x.slice(20);
}
// ── 해상도 설계 v3 — file 노드 결정론 id·임시 id 매핑(순수 계층) ─────────────────────
// 경로 정규화=구분자 통일만(§2-2c — case-fold는 Linux 별개 파일을 오합침하므로 금지·원문 case 보존).
function fileNodePathKey(p) { return String(p || "").replace(/\\/g, "/"); }
// 결정론 file 노드 id: 같은 (mapId, 경로)면 언제나 같은 UUID — 경합 라운드의 이중 생성을
// 적용기 "id가 이미 존재" 거부와 이중 방어로 차단(§2-2c).
function detFileNodeId(mapId, anchorPath) {
  const h = crypto.createHash("sha1").update("file-node|" + String(mapId) + "|" + fileNodePathKey(anchorPath)).digest();
  const b = Buffer.from(h.subarray(0, 16));
  b[6] = (b[6] & 0x0f) | 0x50;
  b[8] = (b[8] & 0x3f) | 0x80;
  const x = b.toString("hex");
  return x.slice(0, 8) + "-" + x.slice(8, 12) + "-" + x.slice(12, 16) + "-" + x.slice(16, 20) + "-" + x.slice(20);
}
// 임시 id→결정론 id 매핑=별도 상태가 아니라 '영속된 결과의 순수 함수'(§2-2a — 2차 설계 blocker):
// items[0..uptoIndex)의 add_node들로부터 매 호출 재계산 — add_node 적용 직후 사망→재개돼도 후속
// add_edge 변환·결속 검증이 같은 매핑을 복원한다(별도 영속·라운드 메모리·재개 전달 전부 불요).
function enrichTempIdMap(items, uptoIndex, mapId) {
  const m = new Map();
  const n = Math.min(Array.isArray(items) ? items.length : 0, uptoIndex);
  for (let i = 0; i < n; i++) {
    const it = items[i];
    if (!it || it.op !== "add_node") continue;
    const node = it.payload && it.payload.node;
    const p = node && Array.isArray(node.anchors) && node.anchors[0] ? node.anchors[0].path : null;
    if (node && typeof node.id === "string" && p) m.set(node.id, detFileNodeId(mapId, p));
  }
  return m;
}
// items[index]의 payload를 결정론 id로 재작성한 사본을 반환(add_node=node.id 교체·add_edge=임시 id
// endpoint 재작성·그 외=원본 그대로). 변환기(toPatchV2)와 cursor 결속 검증이 '같은 함수'를 쓴다
// (복제 금지 — 정렬·선정·판독 단일 경로 계보).
function applyEnrichPayloadIds(items, index, mapId) {
  const it = Array.isArray(items) ? items[index] : null;
  if (!it || !it.payload) return it ? it.payload : null;
  if (it.op === "add_node") {
    const node = it.payload.node;
    const p = node && Array.isArray(node.anchors) && node.anchors[0] ? node.anchors[0].path : null;
    if (!node || !p) return it.payload;
    return { ...it.payload, node: { ...node, id: detFileNodeId(mapId, p) } };
  }
  if (it.op === "add_edge") {
    const m = enrichTempIdMap(items, index, mapId); // 자기보다 앞선 add_node만(순서 제약 §2-2a)
    const e = it.payload.edge;
    if (!e) return it.payload;
    const from = m.has(e.from) ? m.get(e.from) : e.from;
    const to = m.has(e.to) ? m.get(e.to) : e.to;
    if (from === e.from && to === e.to) return it.payload;
    return { ...it.payload, edge: { ...e, from, to } };
  }
  return it.payload;
}

// ── enrich-result-v1 validator(P8-3 — op별 합타입·strict·크기 상한) ─────────────────
const ENRICH_TARGET_OPS = ["add_evidence", "set_state", "add_anchor"];
const RESULT_MAX_ITEMS = 200;
const RESULT_MAX_CHARS = 400000;
// 반환 {ok, items} / {ok:false, kind:"schema"|"id", errors:[...]} — 근거(evidence 실존) 검사는 실행기(파일계 접근)가 수행.
function validateEnrichResult(obj, topo, ctx, opts) {
  // ctx({repo, changed} — 해상도 설계 v3): 응답 검증 시 add_node의 발췌 실림·판독 자격까지 본다.
  // 장부 재판독 등 ctx 없는 호출은 정적 규칙만(과거 결과를 나중 파일 상태로 소급 오판하지 않음).
  const errs = [];
  const ids = new Set([...((topo && topo.nodes) || []).map((n) => n && n.id), ...((topo && topo.edges) || []).map((e) => e && e.id)]);
  const nodeIds = new Set([...((topo && topo.nodes) || []).map((n) => n && n.id)]);
  const pendingNodeIds = new Set(); // §2-2a 가상 topology — 이번 결과에서 '앞서' 생성된 임시 id만 순차 합류
  const existingFilePaths = new Set(((topo && topo.nodes) || []).filter((n) => n && n.entityType === "file")
    .flatMap((n) => (n.anchors || []).map((a) => fileNodePathKey(a && a.path))));
  const excerptSet = ctx ? (() => { try { return new Set(require(path.join(__dirname, "enrich-providers.js")).excerptFilesFor(topo, ctx.changed, ctx.excerptCfg, ctx.excerptSel).map(fileNodePathKey)); } catch { return null; } })() : null; // 발췌 파일 집합=발송과 같은 cfg(묶음 3)·같은 입력 거르기(2026-10-25 excerptSel)
  try { if (JSON.stringify(obj).length > RESULT_MAX_CHARS) return { ok: false, kind: "schema", errors: ["크기 상한 초과"] }; } catch { return { ok: false, kind: "schema", errors: ["직렬화 불가"] }; }
  if (!obj || typeof obj !== "object" || Array.isArray(obj) || obj.schema !== "enrich-result-v1" || !Array.isArray(obj.items)) return { ok: false, kind: "schema", errors: ["enrich-result-v1 형식 위반"] };
  { const u = Object.keys(obj).find((k) => !["schema", "items"].includes(k)); if (u) return { ok: false, kind: "schema", errors: ["root 미지 필드(" + u + ")"] }; } // 2차: root strict
  // 2026-10-25(설계 §2-1): 처음부터 빈 목록=이번 호출 제안 없음(정상). 항목이 있었는데 전부 제외된 답은 아래 항목 단위 끝에서 종전처럼 실패.
  if (obj.items.length > RESULT_MAX_ITEMS) return { ok: false, kind: "schema", errors: ["items 수 위반(0~" + RESULT_MAX_ITEMS + ")"] };
  // 4차 보완: 형태 규칙은 itemShapeError '단일 경로'(장부 판독과 공용 — 규칙 이탈 차단). 여기서는 형태 통과
  // 후 ID 실존 검사만 추가한다.
  let idErr = false;
  // 항목 단위 관문(결정 D-2026-09-18-enrich-item-gate): opts.perItem 이면 결함 항목만 사유와 함께 제외(drops)하고
  // 정상 항목(acceptedIdx)만 돌려준다. 기본(strict)은 종전대로 하나라도 결함이면 전체 거부 — 장부 재판독·시험 공용.
  const perItem = !!(opts && opts.perItem);
  const drops = [];
  const acceptedIdx = [];
  const fail = (i, it, stage, msg) => {
    if (perItem) { drops.push({ index: i, op: String((it && it.op) || "?").slice(0, 40), stage, reason: String(msg).slice(0, 200) }); return; }
    errs.push("items[" + i + "] " + msg);
    if (stage === "id") idErr = true;
  };
  obj.items.forEach((it, i) => {
    const se = itemShapeError(it);
    if (se) return fail(i, it, "shape", se);
    if (ENRICH_TARGET_OPS.includes(it.op) || it.op === "rewrite_label") {
      if (!ids.has(it.targetId)) return fail(i, it, "id", "targetId 미실존(" + it.targetId + ")");
    }
    if (it.op === "add_edge") {
      const e9 = it.payload.edge;
      // §2-2a 가상 topology: 이번 결과에서 '앞서' 생성된 file 노드의 임시 id도 endpoint로 인정
      // (뒤의 add_node를 앞서 참조하면 미실존 — 적용이 cursor 순차라 검증도 같은 순서).
      if (!nodeIds.has(e9.from) && !pendingNodeIds.has(e9.from)) return fail(i, it, "id", "edge.from 미실존");
      if (!nodeIds.has(e9.to) && !pendingNodeIds.has(e9.to)) return fail(i, it, "id", "edge.to 미실존");
    }
    if (it.op === "add_node") { // 해상도 설계 v3 — 문맥·유일성·중복(정적 자격은 itemShapeError 소관)
      const n9 = it.payload.node;
      const p9 = fileNodePathKey(n9.anchors[0].path);
      if (ids.has(n9.id)) return fail(i, it, "id", "add_node: 임시 id가 기존 topology id와 충돌");
      if (pendingNodeIds.has(n9.id)) return fail(i, it, "id", "add_node: 임시 id가 이번 결과 안에서 중복");
      if (existingFilePaths.has(p9)) return fail(i, it, "id", "add_node: 같은 파일의 file 노드 기존재(중복 노드 금지)");
      if (excerptSet && !excerptSet.has(p9)) return fail(i, it, "shape", "add_node: anchor가 이번 발췌에 없음(발췌 밖 노드화 금지)");
      if (ctx && ctx.repo) {
        try {
          const rB = require(path.join(__dirname, "enrich-providers.js")).excerptBodyFor(ctx.repo, n9.anchors[0].path, { baseRef: ctx.baseRef || null, charsMax: EXC.cfgOrLegacy(ctx.excerptCfg).charsPerFile }); // 프롬프트와 같은 창·글자 판독(검증 1판 blocker · 묶음 3)
          if (!rB.ok || !rB.body.trim()) return fail(i, it, "shape", "add_node: anchor 판독 불가·빈 본문(인용 원문 없음)");
        } catch { return fail(i, it, "shape", "add_node: anchor 판독 검사 실패"); }
      }
      pendingNodeIds.add(n9.id);
      existingFilePaths.add(p9); // 같은 결과 안 중복 경로도 차단
    }
    acceptedIdx.push(i);
  });
  let capDetail = null; // [§B2 (4)] 상한 거부 사유를 구조로(화면 실사유 표시 — 자유 문자열 원문은 종전대로 비전송)
  { // §2-3 상한 — 라운드당(형태 규칙·fail-closed)+전체(조기 진단 — 권위는 정본 semanticValidateV2의 적용 잠금 안)
    const PM9 = (() => { try { return require(path.join(__dirname, "project-map.js")); } catch { return null; } })();
    const addIdx = (perItem ? acceptedIdx : obj.items.map((_, i) => i)).filter((i) => obj.items[i] && obj.items[i].op === "add_node");
    const addN = addIdx.length;
    const existN = PM9 && typeof PM9.activeFileNodeCount === "function" ? PM9.activeFileNodeCount(topo || { nodes: [] }) : ((topo && topo.nodes) || []).filter((n) => n && n.entityType === "file").length; // [§B2 (1)] 활성 기준(정본 activeFileNodeCount · 옛 사본 폴백)
    // [구현 검증 1판 blocker] 상한 합산도 '활성 file 노드가 될' add_node 만(정본 activeFileDelta 와 동형) — 내려간 상태로 들어오는 노드는 자리를 차지하지 않는다.
    const isActive9 = (it) => PM9 && typeof PM9.isActiveFileNode === "function" ? PM9.isActiveFileNode(it.payload.node) : true;
    const addActive = addIdx.filter((i) => isActive9(obj.items[i])).length;
    // [묶음 3-가 — 교체 연결 빈틈] 교체로 비울 수 있는 칸: 실행기가 호출 전에 판독한 재료(ctx.rotationProbe={probe, protectPaths})로
    // '이 답의 다른 항목이 가리키는 칸'(targetId·간선 양 끝)을 보호에 더해 다시 센다 — 같은 답이 손보는 칸을 새 칸이 밀어내지 않게.
    // 재료 없음(교체 꺼짐·git 없음·직접 호출)=0(종전 동작). 최종 권위는 적용 직전 교체(rotateBeforeAdd)와 정본 적용 잠금 안 상한.
    const rotRoom = (() => {
      const rp = ctx && ctx.rotationProbe;
      if (!rp || !rp.probe || !addActive) return 0;
      try {
        const refIds = itemRefIds((perItem ? acceptedIdx : obj.items.map((_, k) => k)).map((i) => obj.items[i]));
        const n9 = require(path.join(__dirname, "map-rotation.js")).rotationRoomWith(topo || { nodes: [] }, rp.probe, { ids: refIds, paths: Array.isArray(rp.protectPaths) ? rp.protectPaths : [] });
        return Number.isInteger(n9) && n9 > 0 ? n9 : 0;
      } catch { return 0; }
    })();
    if (!perItem) {
      if (PM9 && addN > PM9.ENRICH_ADD_NODE_PER_ROUND) errs.push("add_node 라운드 상한 초과(" + addN + ">" + PM9.ENRICH_ADD_NODE_PER_ROUND + ")");
      if (PM9 && addActive && existN + addActive > PM9.MAX_FILE_NODES + rotRoom) { capDetail = { kind: "file-cap", have: existN + addActive, cap: PM9.MAX_FILE_NODES, active: existN }; errs.push("file 노드 전체 상한 초과 예정(" + (existN + addActive) + ">" + PM9.MAX_FILE_NODES + " — 활성 기준 · 조기 진단·권위는 적용 잠금 안)"); }
    } else if (PM9) {
      // 항목 단위: 라운드 상한을 넘는 add_node 와 자리가 없는 활성 add_node 만 제외(앞선 항목 우선) — 나머지는 살린다
      let roundLeft = PM9.ENRICH_ADD_NODE_PER_ROUND, slotsLeft = Math.max(0, PM9.MAX_FILE_NODES - existN) + rotRoom; // 빈 칸 + 교체로 비울 수 있는 칸(묶음 3-가)
      const dropIdx = (i, msg) => { const k = acceptedIdx.indexOf(i); if (k >= 0) acceptedIdx.splice(k, 1); drops.push({ index: i, op: "add_node", stage: "cap", reason: String(msg).slice(0, 200) }); };
      for (const i of addIdx) {
        if (roundLeft <= 0) { dropIdx(i, "add_node 라운드 상한 초과(" + PM9.ENRICH_ADD_NODE_PER_ROUND + ")"); continue; }
        if (isActive9(obj.items[i])) {
          if (slotsLeft <= 0) { capDetail = capDetail || { kind: "file-cap", have: existN + addActive, cap: PM9.MAX_FILE_NODES, active: existN }; dropIdx(i, "file 노드 전체 상한 초과(활성 " + existN + "/" + PM9.MAX_FILE_NODES + ")"); continue; }
          slotsLeft--;
        }
        roundLeft--;
      }
    }
  }
  if (!perItem) {
    if (errs.length) return { ok: false, kind: idErr && errs.every((e) => /미실존|실존 필수/.test(e)) ? "id" : "schema", errors: errs, ...(capDetail ? { detail: capDetail } : {}) };
    return { ok: true, items: obj.items };
  }
  const accepted = acceptedIdx.map((i) => obj.items[i]);
  if (!accepted.length && obj.items.length > 0) { // 전부 제외=답 전체 거부(종전과 같은 분류 — 담당 실패) · 처음부터 빈 목록은 정상(설계 §2-1)
    const allId = drops.length > 0 && drops.every((d) => d.stage === "id");
    return { ok: false, kind: allId ? "id" : "schema", errors: drops.map((d) => "items[" + d.index + "] " + d.reason), dropped: drops, ...(capDetail ? { detail: capDetail } : {}) };
  }
  return { ok: true, items: accepted, acceptedIdx: acceptedIdx.slice(), dropped: drops, ...(capDetail ? { detail: capDetail } : {}) };
}

// ── toPatchV2 결정론 변환기(P8-3 — 2차 f-71d38d62·5차 순차 변환: '직전 적용 완료 상태' ctx로 호출) ──
// ctx={repo, topo(현재), idx, pol, fileHashOf, jobKey, attemptId, rev, provider}. 반환 {ok, patch} /
// {ok:false, kind, errors}. evidence→P2 evidence(kind code)·claims 파일도 evidence에 사전 결속(P8-4 —
// 해소 근거가 opHash·evidenceFps에 실려 적용 후 근거 변경=기존 freshness 경로 stale).
// evidence kind 결정론 분류(3a 검증 1차 blocker③ ab-3 — 전부 code로 강제하면 문서 단독 근거가 P2의
// 'code/test/config 최소 1개' 관문[자기확인 고리 차단]을 세탁 통과한다): 경로·확장자 기반 — doc/config/
// test/code. P2 관문 판정은 P2가 그대로 수행(doc 단독이면 P2가 거부 — 여기서 관문을 흉내내지 않는다).
function evidenceKindOf(file) {
  const f = String(file).replace(/\\/g, "/").toLowerCase();
  // 2차(ab-3): 판정 순서=확장자 우선(문서는 test 경로에 있어도 문서)·미지·무확장=doc(보수 기본값 —
  // code는 알려진 소스 확장자 화이트리스트만: LICENSE·README류가 code로 세탁돼 P2 관문을 통과하는 경로 차단).
  if (/\.(md|markdown|txt|rst|adoc)$/.test(f)) return "doc";
  if (/\.(json|ya?ml|toml|ini|env|cfg|conf|properties)$/.test(f) || /(^|\/)\.[a-z]+rc$/.test(f)) return "config";
  const codeExt = /\.(js|jsx|ts|tsx|mjs|cjs|py|rb|go|rs|java|kt|kts|c|h|cc|cpp|hpp|cs|swift|php|sh|bash|ps1|psm1|bat|cmd|sql|vue|svelte|scala|ex|exs|erl|lua|pl|r|m|mm|css|scss|less|html|htm)$/.test(f);
  if (!codeExt) return "doc"; // 무확장(LICENSE·README)·미지 확장자=doc(코드로 세탁 금지)
  if (/(^|\/)(tests?|__tests__|spec)\//.test(f) || /\.(test|spec)\.[a-z]+$/.test(f)) return "test";
  return "code";
}
function toPatchV2(item, index, ctx) {
  const PM = require(path.join(__dirname, "project-map.js"));
  const MP = require(path.join(__dirname, "map-pipeline.js"));
  const { ah } = MP.authorityOf(PM.mapHashOf(ctx.topo), ctx.idx);
  const evFiles = [...new Set([...(item.evidence || []).map((e) => e.file), ...((item.claims || []).map((c) => c.file))])].sort();
  // 해상도 설계 v3: ①add_node는 변환 시점에 anchor 판독을 재검사(응답 검증과 적용 사이 파일 소멸 —
  // 재개 경로 포함. conversion 재판독 관례와 동형) ②payload의 임시 id를 결정론 id로 재작성 — 매핑은
  // ctx.items(영속된 결과)의 순수 함수(applyEnrichPayloadIds — cursor 결속 검증과 같은 함수).
  if (item.op === "add_node") {
    const p9 = item.payload && item.payload.node && Array.isArray(item.payload.node.anchors) && item.payload.node.anchors[0] ? item.payload.node.anchors[0].path : null;
    const rB = p9 ? require(path.join(__dirname, "enrich-providers.js")).excerptBodyFor(ctx.repo, p9, { baseRef: ctx.baseRef || null, charsMax: EXC.cfgOrLegacy(ctx.excerptCfg).charsPerFile }) : { ok: false, body: "" }; // 변환 시점 재검사도 같은 창·글자 판독(cfg=시도에 영속된 값)
    if (!rB.ok || !rB.body.trim()) return { ok: false, kind: "schema", errors: ["add_node: anchor 판독 불가·빈 본문(변환 시점 재검사 — 인용 원문 없음)"] };
  }
  const payloadEff = Array.isArray(ctx.items) ? applyEnrichPayloadIds(ctx.items, index, ctx.topo.mapId) : item.payload;
  const base = {
    schema: "map-patch-v2", patchId: detPatchId(ctx.jobKey, ctx.attemptId, index, ctx.rev), mapId: ctx.topo.mapId,
    basis: MP.patchBasisFor(ctx.repo, ctx.topo), baseMapHash: PM.mapHashOf(ctx.topo),
    baseAuthorityHash: ah, baseDecisionContextHash: PM.decisionContextHashOf(ah, ctx.pol.pfh),
    baseDirtyFp: "", operation: item.op, payload: payloadEff, readSet: {},
    rationale: "P8 의미 보강(" + ctx.provider + ")", evidence: evFiles.map((f) => ({ kind: evidenceKindOf(f), ref: f })),
    provider: ctx.provider, // 충돌 감지 원천(P8-4 — decision에 patch 전문 영속=조회 가능)
    ...(ENRICH_TARGET_OPS.includes(item.op) || item.op === "rewrite_label" ? { targetId: item.targetId } : {}),
  };
  base.readSet = MP.buildReadSetFor(ctx.topo, base, { idx: ctx.idx, pol: ctx.pol, repoRoot: ctx.repo, fileHashOf: ctx.fileHashOf });
  // canonical 정렬은 '정본 함수'로 한 번에(사용자 실보고 2026-08-04 실사고): 여기서 evidence를 파일
  // 경로만으로 정렬해 두었는데 canonical 규칙은 (kind, ref, note) 순이라, 서로 다른 종류의 파일을
  // 함께 인용한 정상 답변마다 '집합 배열 정렬 위반'으로 거부돼 자동 보강이 사실상 멈췄다.
  // 정렬 규칙을 두 곳에 두면 또 갈라지므로, 조립이 끝난 patch에 canonicalPatchV2를 적용해 자기
  // 동일성을 만든 뒤 검증한다(patchId는 결정론 입력이라 불변).
  const PMx = require(path.join(__dirname, "project-map.js"));
  const canon = PMx.canonicalPatchV2(base);
  const PMv = PMx.validatePatchV2(canon);
  if (PMv.length) return { ok: false, kind: "schema", errors: PMv };
  return { ok: true, patch: canon };
}

// 답이 원천 불가능한 라운드 판정(2026-08-04 실사고 — 보류 반복의 4번째 원인): 근거 인용은 '전송한
// 발췌' 안에서만 인정되는데, 관문은 code/test/config 계열 증거 최소 1개를 요구한다. 판정 기준은 원시
// 변경 목록이 아니라 '실제로 발송될 발췌 파일'(검증 blocker — 필터·상한 20·앵커 폴백까지 프롬프트와
// 같은 함수 excerptFilesFor로 계산: 상한 밖 코드·민감 경로 코드·문서 앵커 폴백 반례 전부 커버).
// 발췌 0건=인용 가능한 원문 자체가 없음=불가. 판정 실패(예외)만 '답 가능' 취급(보수 — 억제는 확실할 때만).
// 발췌 기준점(묶음 2 · D2): git 기준 큐면 소화 기준점 커밋 — 그 커밋~작업 트리의 변경 줄 범위가 발췌 창이 된다. 그 외=null(첫머리).
// 기준점이 없으면 별칭 "HEAD" 가 아니라 '한 번 해석한 커밋 id'(확인 검증 2판 blocker): 별칭은 git 호출마다 다시 풀리므로 답을
// 기다리는 사이 사용자가 커밋하면 응답 뒤 앵커 재검사·변환 재검사가 새 HEAD(=변경 없음)를 봐 첫머리 폴백→빈 본문으로 정상 제안을
// 제외한다. 호출자가 이미 캡처한 HEAD(opts.head=st.srcHead — 입력 계산의 끝점과 같은 판독)가 있으면 재조회하지 않고, 없을 때만
// rev-parse 1회. 해석 실패=null(첫머리 판독 — 실행을 멈추지 않는다 ab-6). 반환값은 항상 커밋 id 또는 null(별칭 없음).
function excerptBaseRefFor(repo, queue, opts) {
  if (!queue || !queue.basis || queue.basis.kind !== "git") return null;
  const base = readConsumedBaseline(repo);
  if (base && base.head) return String(base.head);
  const h0 = opts && opts.head != null ? String(opts.head) : "";
  if (OID_RE.test(h0)) return h0;
  try {
    const { spawnSync } = require("child_process");
    const gh = spawnSync("git", ["-c", "safe.directory=*", "-C", repo, "rev-parse", "HEAD"], { encoding: "utf8", timeout: 3000, windowsHide: true });
    const h = gh.status === 0 ? String(gh.stdout || "").trim() : "";
    return OID_RE.test(h) ? h : null;
  } catch { return null; }
}
// 발췌 범위 옵션 판독(묶음 3 · D3): 주체(ws·slot)의 프로젝트별 계약 mapExcerpt — 새 작업은 호출자, 재개 작업은 작업에 동결된 주체(configWs·slot, ab-1).
// 판독 실패=기본값(실행을 멈추지 않는다). 실행기의 모든 발췌 판독(관문·스냅샷·프롬프트·재검사)이 이 한 값을 쓴다.
function excerptCfgFor(ws, slot) {
  try { return EXC.mapExcerptView(ws, slot === "en" ? "en" : "ko", CL.contractFileFor).eff; } catch { return EXC.effectiveExcerptCfg(null); } // 예외=기본값(권장)
}
// ── 입력 거르기(2026-10-25 — docs/ENRICH-INPUT-UPKEEP-2026-10-25.md §2-2) ─────────────────────────────
// 사람이 쓴 파일이 아닌 것(프로젝트 무시 규칙에 해당·도구가 남긴 캐시 표식 아래·이진)을 자동 보강 입력에서 뺀다. 도구 이름 목록이 아니라
// 범주 신호만 쓴다: ① git 무시 판정(.git 있으면 그 저장소로 · 없고 .gitignore 가 있으면 하네스 홈의 빈 판정용 git 폴더를 빌려 같은 규칙으로 —
// 규칙 해석기를 새로 만들지 않는다) ② 캐시 표준 서명(CACHEDIR.TAG) 또는 폴더 자체의 '전부 무시' .gitignore(예외 규칙 없을 때만)
// ③ 앞 8,000바이트의 0번 바이트(이진). 읽을 수 없는 경로(지워진 파일)는 이진이 아니다. git 실행 불가·시간 초과=①만 생략.
// 반환: { prime(paths), reason(p)→"ignored"|"tool-cache"|"binary"|null, excluded(p)→bool, split(list)→{kept, counts} } — 실행 안 메모.
const CACHEDIR_SIG = "Signature: 8a477f597d28d172789f06886806bc55";
const IGNORE_PROBE_DIR = path.join(BRIDGE_DIR, "ignore-probe");
function ignoreProbeGitDir() {
  const gd = path.join(IGNORE_PROBE_DIR, ".git");
  if (fs.existsSync(gd)) return gd;
  try {
    fs.mkdirSync(IGNORE_PROBE_DIR, { recursive: true });
    const { spawnSync } = require("child_process");
    const r = spawnSync("git", ["init", "-q", IGNORE_PROBE_DIR], { encoding: "utf8", timeout: 5000, windowsHide: true });
    return r.status === 0 && fs.existsSync(gd) ? gd : null;
  } catch { return null; }
}
function makeEnrichScreen(repo, opts) {
  const o9 = opts || {};
  const norm = (p) => String(p || "").replace(/\\/g, "/").replace(/^\.\//, "");
  const memo = new Map(); // 경로 → 사유|null
  const ignoredSet = new Set(); // ① git 무시 판정 결과(판정한 경로 중 무시 대상)
  const checked = new Set(); // ① 을 이미 물어본 경로
  const dirMark = new Map(); // 폴더 → 표식 사유|null
  const hasGitDir = (() => { try { return fs.existsSync(path.join(repo, ".git")); } catch { return false; } })();
  const gitBin = o9.gitBin || "git";
  // .git 이 없을 때 무시 규칙이 존재하는가 — 규칙은 그 폴더 아래 경로에만 걸리므로 '물어볼 경로들의 상위 폴더'만 보면 된다.
  const ancestorHasGitignore = (rel) => {
    const parts = norm(rel).split("/"); parts.pop();
    for (let i = parts.length; i >= 0; i--) { try { if (fs.existsSync(path.join(repo, ...parts.slice(0, i), ".gitignore"))) return true; } catch { /* 무시 */ } }
    return false;
  };
  const gitIgnoreBatch = (rels) => {
    const ask = rels.filter((r) => !checked.has(r));
    if (!ask.length) return;
    for (const r of ask) checked.add(r);
    let args;
    if (hasGitDir) args = ["-c", "safe.directory=*", "-C", repo, "check-ignore", "--no-index", "--stdin", "-z"];
    else {
      if (!ask.some(ancestorHasGitignore)) return; // 규칙 없음=① 생략
      const gd = o9.probeGitDir || ignoreProbeGitDir();
      if (!gd) return; // 판정용 폴더를 못 만들면 ① 생략
      args = ["-c", "safe.directory=*", "--git-dir=" + gd, "--work-tree=" + repo, "check-ignore", "--no-index", "--stdin", "-z"];
    }
    try {
      const { spawnSync } = require("child_process");
      const r = spawnSync(gitBin, args, { input: ask.join("\0") + "\0", encoding: "utf8", timeout: 5000, windowsHide: true, maxBuffer: 16 * 1024 * 1024 });
      if (r.error || (r.status !== 0 && r.status !== 1)) return; // 실행 불가·오류=① 생략(종료 코드 1=해당 없음 — 정상)
      for (const p of String(r.stdout || "").split("\0")) if (p) ignoredSet.add(norm(p));
    } catch { /* ① 생략 */ }
  };
  const markOfDir = (relDir) => {
    if (dirMark.has(relDir)) return dirMark.get(relDir);
    let m = null;
    const abs = path.join(repo, ...(relDir ? relDir.split("/") : []));
    try { const tag = fs.readFileSync(path.join(abs, "CACHEDIR.TAG"), "utf8"); if (tag.startsWith(CACHEDIR_SIG)) m = "tool-cache"; } catch { /* 없음 */ }
    if (!m && relDir) { // 저장소 맨 위의 '전부 무시'는 폴더 표식이 아니다(그건 ① 의 몫)
      try {
        const rules = fs.readFileSync(path.join(abs, ".gitignore"), "utf8").split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !l.startsWith("#"));
        if (rules.length === 1 && (rules[0] === "*" || rules[0] === "**")) m = "tool-cache"; // 예외(!) 규칙이 하나라도 있으면 표식으로 보지 않는다(① 이 해석)
      } catch { /* 없음 */ }
    }
    dirMark.set(relDir, m);
    return m;
  };
  const toolMark = (rel) => {
    const parts = rel.split("/"); parts.pop();
    for (let i = parts.length; i >= 0; i--) { const m = markOfDir(parts.slice(0, i).join("/")); if (m) return m; }
    return null;
  };
  const isBinary = (rel) => {
    let fd = null;
    try {
      fd = fs.openSync(path.join(repo, rel), "r");
      const buf = Buffer.alloc(8000);
      const n = fs.readSync(fd, buf, 0, 8000, 0);
      return buf.subarray(0, n).includes(0);
    } catch { return false; } // 지워진 파일·판독 불가=이진 아님(삭제 사실은 바뀐 파일로 남는다)
    finally { if (fd !== null) { try { fs.closeSync(fd); } catch { /* 무해 */ } } }
  };
  const reason = (p) => {
    const rel = norm(p);
    if (!rel) return null;
    if (memo.has(rel)) return memo.get(rel);
    gitIgnoreBatch([rel]);
    const r = ignoredSet.has(rel) ? "ignored" : (toolMark(rel) || (isBinary(rel) ? "binary" : null));
    memo.set(rel, r);
    return r;
  };
  return {
    prime(paths) { gitIgnoreBatch([...new Set((paths || []).map(norm).filter(Boolean))]); },
    reason,
    excluded: (p) => reason(p) !== null,
    split(list) {
      const kept = [], counts = { ignored: 0, toolCache: 0, binary: 0 };
      this.prime(list);
      for (const p of list || []) {
        const r = reason(p);
        if (r === "ignored") counts.ignored++; else if (r === "tool-cache") counts.toolCache++; else if (r === "binary") counts.binary++; else kept.push(p);
      }
      return { kept, counts, excluded: counts.ignored + counts.toolCache + counts.binary };
    },
  };
}
// ── 처리 기록·이월(묶음 2 — docs/ENRICH-INPUT-UPKEEP-2026-10-25.md §3) ─────────────────────────────────────
// map-enrich/<키>.carry.json — pending(미처리: 보낼 자격 있는 후보로 관측됐으나 '보냄' 미확정) · processed(보냄: 끝까지 성공한 시도가 실제로 보낸
// 발췌 파일과 그 순간 지문) · waiting(미처리가 남았는데 지난 판정에서 호출 자격 없음). 쓰는 주체=실행기(실행 잠금 안)뿐 · 내용 무저장 · 개수 상한 없음
// (축출하면 같은 내용이 다시 후보가 되어 무변경 반복 호출 — 설계 확인 2판) · 결정적 정리만(바뀐 파일·pending·지도 앵커 어디에도 없는 processed).
const carryFileFor = (repo) => path.join(ENRICH_DIR, repoKeyFor(repo) + ".carry.json");
const CARRY_KEYS = ["schema", "mapId", "updatedAt", "waiting", "processed", "pending"];
const CARRY_FP_RE = /^([0-9a-f]{40}|gone)$/;
function validCarry(d) {
  if (!d || typeof d !== "object" || Array.isArray(d) || d.schema !== "enrich-carry-v1") return false;
  if (unknownKey(d, CARRY_KEYS) || typeof d.mapId !== "string" || typeof d.updatedAt !== "string" || typeof d.waiting !== "boolean") return false;
  for (const k of ["processed", "pending"]) { if (!d[k] || typeof d[k] !== "object" || Array.isArray(d[k])) return false; }
  for (const [p, e] of Object.entries(d.processed)) { if (!p || !e || typeof e !== "object" || unknownKey(e, ["fp", "at"]) || typeof e.fp !== "string" || !CARRY_FP_RE.test(e.fp) || typeof e.at !== "string") return false; }
  for (const [p, e] of Object.entries(d.pending)) { if (!p || !e || typeof e !== "object" || unknownKey(e, ["fp", "rounds", "since"]) || typeof e.fp !== "string" || !CARRY_FP_RE.test(e.fp) || !Number.isInteger(e.rounds) || e.rounds < 0 || typeof e.since !== "string") return false; }
  return true;
}
function readEnrichCarry(repo) {
  const r = readJson3(carryFileFor(repo));
  if (r.st === "absent") return { st: "absent" };
  if (r.st !== "ok" || !validCarry(r.data)) return { st: "damaged" };
  return { st: "ok", data: r.data };
}
const emptyCarry = (mapId) => ({ schema: "enrich-carry-v1", mapId: String(mapId || ""), updatedAt: new Date().toISOString(), waiting: false, processed: {}, pending: {} });
// 이 지도 세대의 기록(다른 세대·없음=빈 기록). 손상=지우지 않고 .broken-<시각> 으로 보존한 뒤 빈 기록(ab-5) — 실행 잠금 안에서만 부른다.
function carryForRun(repo, mapId, log) {
  const r = readEnrichCarry(repo);
  if (r.st === "damaged") {
    const to = carryFileFor(repo) + ".broken-" + new Date().toISOString().replace(/[:.]/g, "-");
    try { fs.renameSync(carryFileFor(repo), to); if (log) log({ route: "quarantine", reason: "carry-damaged", outcome: "quarantined", detail: path.basename(to) }); }
    catch (e) { if (log) log({ route: "quarantine", reason: "carry-damaged", outcome: "error", detail: String((e && e.code) || e).slice(0, 40) }); return { data: emptyCarry(mapId), writable: false }; }
    return { data: emptyCarry(mapId), writable: true };
  }
  if (r.st === "ok" && r.data.mapId === String(mapId || "")) return { data: JSON.parse(JSON.stringify(r.data)), writable: true };
  return { data: emptyCarry(mapId), writable: true };
}
function writeEnrichCarry(repo, data) {
  try { fs.mkdirSync(ENRICH_DIR, { recursive: true }); return CL.atomicWrite(carryFileFor(repo), JSON.stringify({ ...data, updatedAt: new Date().toISOString() })); } catch { return false; }
}
// 파일 내용 지문(sha1) — 없거나 못 읽으면 "gone"(지운 파일 대조)
function carryFpOf(repo, rel) {
  try { return crypto.createHash("sha1").update(fs.readFileSync(path.join(repo, rel))).digest("hex"); } catch { return "gone"; }
}
// 대시보드 표시용(읽기 전용 · 이 지도 세대 것만): 미처리 수·예시 2개·대기 여부
function carryViewFor(repo, mapId) {
  const r = readEnrichCarry(repo);
  if (r.st !== "ok" || (mapId && r.data.mapId !== String(mapId))) return null;
  const keys = Object.keys(r.data.pending).sort((a, b) => (r.data.pending[b].rounds - r.data.pending[a].rounds) || (a < b ? -1 : a > b ? 1 : 0));
  return { pending: keys.length, sample: keys.slice(0, 2), waiting: r.data.waiting === true };
}
// 끝까지 성공한 시도의 보낸 목록을 '보냄'으로 확정(완료 기록 직전 — §3-4). 집합 연산이라 반복해도 같다(rounds 만 한 번 더 오를 수 있음).
function commitCarry(repo, mapId, sent, log) {
  if (!Array.isArray(sent)) return { ok: true, skipped: true }; // 옛 기록(보낸 목록 없음)=확정하지 않음
  const c = carryForRun(repo, mapId, log);
  if (!c.writable) return { ok: false };
  const d = c.data, now = new Date().toISOString();
  for (const e of sent) {
    if (!e || typeof e.path !== "string") continue;
    d.processed[e.path] = { fp: e.fp, at: now };
    if (d.pending[e.path] && d.pending[e.path].fp === e.fp) delete d.pending[e.path];
  }
  for (const k of Object.keys(d.pending)) d.pending[k].rounds += 1;
  d.waiting = false;
  const ok = writeEnrichCarry(repo, d);
  if (!ok && log) log({ route: "carry", reason: "commit-write-failed", outcome: "error" }); // 실패=보낸 파일이 pending 에 남아 한 번 더 보내질 뿐(비용 쪽)
  return { ok };
}
// 지도의 살아 있는 칸(상태 미기재 또는 active)이 가리키는 앵커 경로 — 설정 파일 호출 자격(사용자 결정 U-1)
function liveAnchorPathsOf(topo) {
  const out = new Set();
  for (const n of (topo && topo.nodes) || []) {
    const lc = n && n.state ? n.state.lifecycle : undefined;
    if (lc && lc !== "active") continue;
    for (const a of (n && n.anchors) || []) if (a && a.path) out.add(fileNodePathKey(a.path));
  }
  return out;
}
function answerableInput(repo, topo, changed, opts) {
  try {
    const EP = require(path.join(__dirname, "enrich-providers.js"));
    const cfgA = EXC.cfgOrLegacy(opts && opts.cfg); // 발췌 범위(묶음 3) — 프롬프트와 같은 값(실행기 관문은 항상 cfg 를 넘긴다 · 없으면 하드 상한)
    const files = EP.excerptFilesFor(topo, changed, cfgA, opts && opts.sel); // sel=실행기의 입력 거르기(2026-10-25 — 발송·응답 검사와 같은 값)
    if (!Array.isArray(files) || !files.length) return false;
    const kinds = require(path.join(__dirname, "project-map.js")).CODE_EVIDENCE_KINDS;
    const live9 = liveAnchorPathsOf(topo);
    // 이름(확장자)만으로는 부족(확인 검증 blocker): 삭제된 코드 파일은 발췌 본문이 "(판독 불가)"라
    // 인용할 원문이 없다 — 프롬프트와 같은 판독 규칙(excerptBodyFor)으로 '실제 인용 가능한' 코드
    // 계열 발췌가 최소 1개일 때만 답 가능. 빈 본문(0바이트)도 인용 불가라 제외.
    // 사용자 결정 U-1(2026-10-25): 설정 종류는 지도의 살아 있는 칸이 가리키는 파일일 때만 호출 자격(결과·임시 설정만 바뀐 경우 대기).
    // 담당 답의 근거 규칙(코드·시험·설정 근거 최소 1개)은 그대로 — 호출 자격과 근거 자격은 다른 질문이다.
    return files.some((f) => {
      const kind9 = evidenceKindOf(f);
      if (!kinds.includes(kind9)) return false;
      if (kind9 === "config" && !live9.has(fileNodePathKey(f))) return false;
      const r = EP.excerptBodyFor(repo, f, { baseRef: opts && opts.baseRef ? opts.baseRef : null, charsMax: cfgA.charsPerFile }); // 프롬프트와 같은 판독(창·글자 상한 포함)
      return r.ok && r.body.trim().length > 0;
    });
  } catch { return true; }
}

// ── 라우팅 로그(P8-5 — append-only·기록 실패=비차단) ─────────────────────────────
const ROUTE_LOG = path.join(BRIDGE_DIR, "stats", "map-route.jsonl");
const ROUTE_LOG_DAYS = 60;
function appendRouteLog(entry) {
  try {
    // P8-5 고정 필드(3b 1차 보완): 부재 필드는 null로 상시 채움 — 감사 행 형태 균일
    const fixed = { ts: null, repoKey: null, mapId: null, mode: null, configWs: null, slot: null, consentGen: null, readinessFp: null, corridor: null, changedCount: null, route: null, reason: null, escalated: null, outcome: null, provider: null, jobKey: null, trigger: null };
    if (!CL.appendLegacyMapRoute({ ...fixed, ...entry })) throw new Error("stats-lock-or-write");
  } catch (e) { try { process.stderr.write("[map-route] 로그 기록 실패(비차단): " + String(e && e.message) + "\n"); } catch { /* 무해 */ } }
}

// ── P10 자동 실행 기록(새 형식) ──────────────────────────────────────────────
function p10Trigger(v) { const s = String(v || ""); return s.startsWith("link:") ? "link" : ["consent", "retry", "probe", "tick", "cli", "link"].includes(s) ? s : "unknown"; }
function p10Provider(v) { return v === "self" ? "claude" : v === "economy" ? "deepseek" : v === "precision" ? "codex" : null; }
function p10Reason(result) {
  const r = String((result && result.reason) || "");
  if (!r && result && (result.outcome === "applied" || result.outcome === "settled")) return "none";
  if (r === "pipeline-wal") return "pipeline-blocked";
  if (r === "git-uncertain" || r === "read-uncertain") return "map-unavailable"; // [4-가-1] git 조회가 잠깐 안 됨(지도 판독 막힘 분류)
  if (r === "map-lock" || r.startsWith("topology-")) return "map-unavailable";
  if (r === "queue-stale") return "queue-stale";
  if (r.includes("deferred-damaged") || r.startsWith("deferred-result")) return "deferred-damaged";
  if (r === "deferred-retry" || r === "legacy-deferred-retry") return "deferred-retry";
  if (r.startsWith("job-damaged") || r === "attempt-state") return "job-damaged";
  if (r === "decision-index" || r === "policy-frontier") return "policy-unavailable";
  if (r === "parked") return "parked-existing";
  if (r === "consent-damaged" || r === "no-consent") return "consent-missing";
  if (r === "consent-stale") return "consent-stale";
  if (r === "invalid-mode") return "mode-invalid";
  if (r === "already-enriched" || r === "already-processed") return "already-enriched"; // 묶음 2: '이미 보낸 그대로의 내용'도 입력이 이미 처리된 경우(새 어휘를 늘리지 않음)
  if (r === "input-doc-only") return "input-doc-only"; // [AUTO-LIVENESS §4-3] 문서만 바뀌어 건너뜀 — 입력을 확인한 정상 '할 일 없음'(종전엔 unknown 으로 떨어짐)
  if (r === "carry-write") return "state-write-failed"; // [AUTO-LIVENESS §4-3] 밀린 파일 기록 쓰기 실패(종전 unknown)
  if (/^(job|attempt|results|cursor|done)-write/.test(r)) return "state-write-failed";
  if (r === "adapter-missing" || r.startsWith("adapter-missing:")) return "adapter-missing";
  // 실행기가 실패 종류를 이미 판정했으면 그 값을 쓴다(2026-07-29: 재개 경로에서 결과 거부가
  // 'provider-call-failed'로 기록돼, 호출은 됐는데 '못 불렀다'는 감사 기록이 남았다).
  if (result && typeof result._p10Reason === "string" && result._p10Reason) return result._p10Reason;
  if (result && result.outcome === "provider-failed") return "provider-call-failed";
  if (r === "run-lock-lost") return "lock-lost";
  if (r === "retry-exhausted" || r === "rev-exhausted") return "retry-exhausted";
  if (["no-verifier", "inconclusive", "uncertain-call", "resolution-out-of-scope"].includes(r)) return "resolution-pending";
  if (/^(expire|apply)-/.test(r)) return "apply-failed";
  if (result && result.outcome === "parked") return "route-parked";
  return "unknown";
}
function lastP10JobTerminal(repoKey, jobKey, jobRunId) {
  let raw = ""; try { raw = fs.readFileSync(CL.MAP_ROUTE_FILE, "utf8"); } catch { return null; }
  let last = null;
  for (const ln of raw.split(/\r?\n/)) {
    if (!ln.trim()) continue;
    try { const v = JSON.parse(ln); if (v.event === "enrich-job-terminal" && v.repoKey === repoKey && v.jobKey === jobKey && v.jobRunId === jobRunId && CL.validateMapAutomationV1(v)) last = v; } catch { /* skip */ }
  }
  return last;
}
function p10JobSnapshot(repo, ref, result) {
  const jr = readEnrichJob(repo), dr = readDeferred(repo);
  const current = jr.st === "ok" && jr.job.jobKey === ref.jobKey && jobRunIdOf(jr.job) === ref.jobRunId ? jr.job : null;
  const prior = lastP10JobTerminal(repoKeyFor(repo), ref.jobKey, ref.jobRunId);
  let baselineState = "unavailable", everApplied = null, unresolvedBaseItems = null;
  if (current) {
    baselineState = "current-job";
    const applied = new Set(), rejected = new Set();
    for (const a of current.attempts || []) {
      for (const id of ((a.cursor && a.cursor.appliedPatchIds) || [])) applied.add(id);
      for (const z of (a.resolutions || [])) if (z && z.verdict === "reject" && z.patchId) rejected.add(z.patchId);
    }
    if (dr.st === "ok") for (const d of dr.data.records || []) if (d.jobKey === ref.jobKey && d.jobRunId === ref.jobRunId) {
      if (d.terminalOutcome === "applied") applied.add(d.patchId);
      if (d.terminalOutcome === "rejected") rejected.add(d.patchId);
    }
    everApplied = applied.size > 0 || !!(prior && prior.everApplied === true);
    const last = [...(current.attempts || [])].reverse().find((a) => a.results && Array.isArray(a.results.items));
    if (result && result.jobKey === ref.jobKey && Number.isSafeInteger(result.investigationPending) && result.investigationPending >= 0) unresolvedBaseItems = result.investigationPending;
    else unresolvedBaseItems = last ? Math.max(0, last.results.items.length - applied.size - rejected.size - (dr.st === "ok" ? undecidedOf(dr.data.records, ref.jobKey, ref.jobRunId) : 0) - inResultDropCount(last)) : 0;
  } else if (prior && (prior.baselineState === "current-job" || prior.baselineState === "prior-terminal")) {
    baselineState = "prior-terminal"; everApplied = prior.everApplied; unresolvedBaseItems = prior.unresolvedBaseItems;
  }
  let activeDeferredItems = null, deferredState = "unknown";
  if (dr.st === "damaged") deferredState = "damaged";
  else if (baselineState !== "unavailable") {
    const active = new Map();
    for (const d of dr.data.records || []) if (d.jobKey === ref.jobKey && d.jobRunId === ref.jobRunId && ["waiting", "calling", "answered", "uncertain"].includes(d.phase)) active.set(String(d.attemptId) + ":" + String(d.itemIndex), d);
    activeDeferredItems = active.size;
    deferredState = (unresolvedBaseItems || 0) + activeDeferredItems > 0 ? "pending" : "clear";
  }
  return { baselineState, everApplied, unresolvedBaseItems, activeDeferredItems, deferredState, _currentPhase: current ? current.phase : null, _provider: (() => {
    if (current && current.attempts && current.attempts.length) return p10Provider(current.attempts[current.attempts.length - 1].provider);
    return prior ? prior.provider : null;
  })() };
}
function appendP10Terminals(repo, ctx, result) {
  const reasonCode = ctx.reasonCode || p10Reason(result);
  const providers = new Set();
  for (const ref of ctx.affected.values()) {
    const s = p10JobSnapshot(repo, ref, result);
    const provider = p10Provider(result && result.provider) || s._provider;
    if (provider) providers.add(provider);
    const completedSummary = s.deferredState === "clear" && (s._currentPhase === "done" || p10Reason(result) === "deferred-retry");
    const outcome = completedSummary ? (s.everApplied ? "applied" : "settled") : result.outcome;
    const { _currentPhase, _provider, ...stored } = s;
    CL.appendMapAutomation({ schema: "map-automation-v1", event: "enrich-job-terminal", ts: new Date().toISOString(), repoKey: ctx.repoKey, runId: ctx.runId, jobKey: ref.jobKey, jobRunId: ref.jobRunId, mapId: ctx.mapId, mode: ctx.mode, trigger: ctx.trigger, outcome, reasonCode, provider, ...stored });
  }
  const directProvider = p10Provider(result && result.provider);
  const provider = directProvider || (providers.size === 1 ? [...providers][0] : null);
  CL.appendMapAutomation({ schema: "map-automation-v1", event: "enrich-run-terminal", ts: new Date().toISOString(), repoKey: ctx.repoKey, runId: ctx.runId, mapId: ctx.mapId, mode: ctx.mode, trigger: ctx.trigger, outcome: result.outcome, reasonCode, provider });
}

// ── historyless 변경 산출(P8-1 — 큐 v1 invSnap 대조) ─────────────────────────────
// 반환 string[](변경 상대경로)|null(산출 불가=corridor unknown). 규칙: 삭제=변경/신규=변경/메타 상이=변경
// (지문 생략 빠른 경로)/메타 동일=내용 sha1 대조(동일 메타 교체 검출).
function historylessChanges(repo, invSnap, MR) {
  if (!invSnap || !Array.isArray(invSnap.files)) return null; // 부재·상한 초과=unknown(정직)
  let now;
  try { now = MR.collectInventory(repo); } catch { return null; }
  // 기준선 뒤 현재 스캔도 전수 완료된 경우에만 변경 없음/mapped를 주장한다. 수집기가
  // 항목·깊이 상한에 닿으면 files는 정상 배열이어도 일부 목록이므로 unknown으로 보낸다.
  if (!now || !Array.isArray(now.files) || !now.cov || now.cov.scanComplete !== true) return null;
  const changed = new Set();
  const snapBy = new Map(invSnap.files.map((f) => [f.path, f]));
  const nowSet = new Set(now.files.map((f) => f.rel));
  for (const f of invSnap.files) if (!nowSet.has(f.path)) changed.add(f.path); // 삭제=변경
  for (const f of now.files) {
    const sp = snapBy.get(f.rel);
    if (!sp) { changed.add(f.rel); continue; } // 신규=변경
    let st9 = null;
    try { st9 = fs.statSync(path.join(repo, f.rel)); } catch { changed.add(f.rel); continue; }
    if (sp.fp === null || st9.mtimeMs !== sp.mtimeMs || st9.size !== sp.size) {
      if (st9.mtimeMs !== sp.mtimeMs || st9.size !== sp.size) { changed.add(f.rel); continue; }
      changed.add(f.rel); continue; // fp null=검증 불가=변경 취급
    }
    // 메타 동일 — 내용 지문 대조(동일 메타 교체 위장 봉합)
    let fp9 = null;
    try { fp9 = crypto.createHash("sha1").update(fs.readFileSync(path.join(repo, f.rel))).digest("hex"); } catch { changed.add(f.rel); continue; }
    if (fp9 !== sp.fp) changed.add(f.rel);
  }
  return [...changed].sort();
}

// ── 실행기 본체(P8-2 생명주기 ①~⑧·복구 상태표 — 3b) ────────────────────────────
// 주입 계약(테스트·배선 공용): opts={ws, slot, mode(실효 mapMode — 호출자가 mapModeView로 산출),
// readiness({selfReady,economyReady,precisionReady,autoReady} — 호출자가 P7 뷰로 산출),
// adapters:{self?,economy?,precision?}((ctx{repo,topo,changed})=>({ok:true,result}|{ok:false,detail})),
// askVerifier?((req{patch,claims,framing})=>해소 레코드|null — 1-4 별도 진입점·null=no-verifier),
// trigger(로그용), _testHooks?}. 반환 {outcome, reason?, jobKey?, applied?, parked?}.
// 이 함수는 LLM을 직접 호출하지 않는다 — adapters·askVerifier 주입이 유일한 외부 경로(무주입=park).
// f-4b69df7e 유물 재기반: 같은 내용(op·targetId·payload·evidence·rationale)을 '현 기준선'으로 재제안+분류+
// legacyReclass 표지(적용 실패 잔류 시 다음 실행 재소비). 유물 한정 — 정식 job 경로는 P8 rev 세대가 담당.
// 실패 까닭은 둘로 나눈다: 이제 맞지 않는 제안으로 판정됨(schema · 분류 결과가 검증 대상이 아님 · 지도 기록 손상)=호출자가 닫음 / 읽기 · 쓰기 · 잠금이 지금 안 됨='uncertain'=대기로 남겨 다음에 다시.
function rebaseLegacyPatch(repo, MP, PM, oldPatch, oldPid, markLegacy = true) {
  try {
    const MRl = require(path.join(__dirname, "map-runtime.js"));
    const rt = MRl.readTopoExFor(repo);
    if (rt.st !== "ok") return { ok: false, reason: rt.st === "unreadable" ? "uncertain" : "topo" };
    const topo = rt.topo;
    const idx = MP.decisionIndexFor(repo, topo.mapId);
    const pol = MP.policyStateFor(repo, topo.mapId);
    if ((idx.st === "error" && idx.transient) || (pol.st !== "ok" && pol.transient)) return { ok: false, reason: "uncertain" }; // [4-가-1] 지금 못 읽음=다음에 다시
    if (idx.st === "error" || pol.st !== "ok") return { ok: false, reason: "ctx" };
    const { ah } = MP.authorityOf(PM.mapHashOf(topo), idx);
    const np = {
      schema: "map-patch-v2", patchId: crypto.randomUUID(), mapId: topo.mapId,
      basis: MP.patchBasisFor(repo, topo), baseMapHash: PM.mapHashOf(topo),
      baseAuthorityHash: ah, baseDecisionContextHash: PM.decisionContextHashOf(ah, pol.pfh),
      baseDirtyFp: "", operation: oldPatch.operation, payload: oldPatch.payload, readSet: {},
      rationale: oldPatch.rationale || "legacy-rebase", evidence: oldPatch.evidence || [],
      ...(oldPatch.targetId ? { targetId: oldPatch.targetId } : {}), ...(oldPatch.targetIds ? { targetIds: oldPatch.targetIds } : {}),
      ...(oldPatch.provider ? { provider: oldPatch.provider } : {}), ...(oldPatch.detectedBy ? { detectedBy: oldPatch.detectedBy } : {}),
    };
    const rs9 = MP.buildReadSetFor(topo, np, { idx, pol, repoRoot: repo, fileHashOf: (ref) => { try { return sha1(fs.readFileSync(path.join(repo, ref), "utf8")); } catch { return null; } },
      ...(typeof MP.evidenceHash3For === "function" ? { fileHash3Of: (ref) => MP.evidenceHash3For(repo, ref) } : {}) });
    if (rs9.uncertainRefs && rs9.uncertainRefs.length) return { ok: false, reason: "uncertain" }; // [4-가-1] 근거 지금 못 읽음=새 제안을 만들지 않고 다음에 다시(구현 검증 2회차 — 없음 지문으로 교체·만료하지 않게)
    np.readSet = rs9;
    const pr = MP.proposePatch(repo, np);
    if (!pr.ok) return { ok: false, reason: pr.stage === "schema" ? "propose" : "uncertain" }; // [4-가-1] 조회 불가는 호출자가 낡음으로 닫지 않게 따로
    const cf = MP.classifyPatch(repo, topo.mapId, np.patchId);
    if (!cf.ok) { try { MP.expirePendingPatch(repo, topo.mapId, np.patchId, PM.opHashOf(np)); } catch { /* 못 치운 새 제안은 장부에 없어 쓰이지 않는다 */ } return { ok: false, reason: "uncertain" }; } // 방금 만든 제안의 분류를 끝내지 못함(판독 · 기록 · 잠금)
    if (cf.classification !== "verifier-resolved") return { ok: false, reason: "classify" };
    // 표지+계보(원자·nsLock — pipeline 정본): 신본이 구 유물을 가리키게(rebasedFrom) — 스윕이 구를 재소비에서
    // 제외·만료 재시도하고, 신본은 미해소 잔류 시 다음 실행 재소비(내구 수렴 — 재재재검증 B2).
    if (markLegacy) {
      const mk = MP.markLegacyReclassMark(repo, topo.mapId, np.patchId, oldPid || null);
      if (!mk.ok) return { ok: false, reason: "mark-" + (mk.reason || "failed") };
    }
    return { ok: true, patch: np };
  } catch (e) { return { ok: false, reason: e && (e.code === "GIT_UNCERTAIN" || e.errno !== undefined) ? "uncertain" : "exception" }; } // errno=파일 읽기 · 쓰기 오류 · [4-가-1] 패치 기준 조회 불가=uncertain(낡음으로 닫지 않게)
}
function transferDeferredRebase(repo, oldRec, patch, PM) {
  const now = new Date().toISOString(), opHash = PM.opHashOf(patch); let made = null;
  const w = updateDeferred(repo, (d) => {
    const oi = d.records.findIndex((x) => x.patchId === oldRec.patchId);
    const ni = d.records.findIndex((x) => x.patchId === patch.patchId);
    if (ni >= 0) { made = d.records[ni]; return null; }
    if (oi < 0) return null;
    const old = d.records[oi];
    const next = { ...old, patchId: patch.patchId, opHash, phase: "waiting", reason: "cas-stale", callToken: undefined, callTrigger: undefined, resolution: undefined, rebasedFrom: old.patchId, createdAt: now, updatedAt: now };
    const records = [...d.records]; records[oi] = { ...old, phase: "stale", reason: "cas-stale", resolution: undefined, callToken: undefined, callTrigger: undefined, updatedAt: now }; records.push(next); made = next;
    return { ...d, records };
  });
  return w.ok && made ? { ok: true, record: made } : { ok: false, reason: w.reason || "transfer" };
}

// answered는 외부 호출 없이 적용/폐기만 이어가므로 매 실행에서 안전하게 배수한다. 새 호출은 사용자 retry · 새 verifier 연결 세대 ·
// 첫 요청(legacy) · 그리고 일반 실행의 autoAskDue(D-2026-12-23-verdict-retry — 이 담당의 자동 실행 동의가 있고 판정 담당이 거절 중이 아닐 때)에서만 연다.
function autoRunConsented(repo, o) {
  const c = readEnrichConsent(repo), g = c.st === "ok" ? findGrant(c, o.ws, o.slot) : null;
  return o.mode === "self" ? !!(g && g.selfAuto) : ["economy", "precision", "auto"].includes(o.mode) && !!(g && g.paidMode === o.mode);
}
function retryDeferredResolutions(repo, o, env, topo, triggerKind, linkGeneration) {
  const { MP, PM } = env; const before = deferredSummary(repo, topo.mapId);
  if (before.st !== "ok") return { handled: 0, applied: 0, settled: 0, awaiting: null, error: "deferred-damaged" };
  let handled = 0, applied = 0, settled = 0;
  let pendDir9;
  try { pendDir9 = MP.dirsFor(repo, topo.mapId).pending; } catch (e) { if (e && e.code === "GIT_UNCERTAIN") return { handled, applied, settled, awaiting: before.awaiting, error: "git-uncertain" }; throw e; } // [4-가-1] 호출자가 시작 단계 'git 조회 불가' 멈춤으로(다음 실행에서 다시)
  const own9 = superPendingSlot(repo); // 작업 진행 자리가 재변환 대기로 쥔 항목 자리 — 그 행은 진행 자리 몫(여기서 재기반·판정 요청·적용·닫기 없음)
  if (own9 && own9.unreadable) return { handled: 0, applied: 0, settled: 0, awaiting: before.awaiting, error: "job-damaged" }; // 작업 기록을 못 읽는 실행은 어차피 바로 뒤 관문에서 같은 사유로 끝난다(2040 근처) — 그 전에 어느 행이 진행 자리 몫인지 모른 채 건드리지 않음
  // 이번 실행이 새로 물을 항목(plan)과 부르는 까닭. 최근에 만든 제안부터 묻는다 — 같은 칸에 제안이 여럿이면 새 것이 반영되고 옛 것은 더는 맞지 않아 묻지 않고 닫힌다.
  const readPending = (id) => { try { return JSON.parse(fs.readFileSync(path.join(pendDir9, id + ".json"), "utf8")); } catch { return null; } };
  const isMine = (rec) => !(own9 && sameItemRow(rec, own9.jobKey, own9.jobRunId, own9.attemptId, own9.itemIndex));
  let autoGate = null; const autoOpen = () => { if (autoGate === null) { const vg = verifierCallGate(o); autoGate = !(vg && vg.wait) && autoRunConsented(repo, o); } return autoGate; };
  const whyAsk = (rec) => rec.phase === "answered" ? null : triggerKind === "manual" ? "manual" : triggerKind === "link" && rec.reason === "no-verifier" ? "link"
    : triggerKind === "initial" && rec.history.length === 0 ? "initial" : autoAskDue(rec) && autoOpen() ? "auto" : null;
  const plan = new Map(), goneBranch = new Map();
  for (const rec of before.records) {
    if (!isMine(rec)) continue;
    let pr = readPending(rec.patchId);
    if (pr && pr.lifecycle === "claimed") { settleClaimNow(repo, env, topo.mapId, rec.patchId, "deferred"); pr = readPending(rec.patchId) || pr; } // [4-가-2 ③] 상태 검사 전에 — 풀렸으면 평소대로(받아 둔 답이 있으면 적용), 이미 적용됐으면 아래에서 정산
    if (!pr) { // 지금 갈래에 없는 제안 — 다른 갈래 것은 그 갈래에서 이어서. 어디에도 없거나 그 갈래가 지워졌으면 다시 판정할 길이 없으므로 닫는다
      const p = proposalPlace(repo, topo.mapId, rec.patchId, MP);
      if (p && typeof p === "object" && p.type === "branch" && !goneBranch.has(p.branch)) goneBranch.set(p.branch, branchGone(repo, p.branch));
      if (p === "none" || (p && typeof p === "object" && goneBranch.get(p.branch) === true)) settleDeferred(repo, rec.patchId, "stale", "cas-stale");
      continue;
    }
    if (pr.patch && pr.lifecycle === "classified" && pr.classification === "verifier-resolved" && PM.opHashOf(pr.patch) === rec.opHash) { const w = whyAsk(rec); if (w) plan.set(rec.patchId, w); }
  }
  const firstAt = (rec) => String((rec.history[0] && rec.history[0].at) || rec.createdAt);
  const ordered = [...before.records.filter((r) => !plan.has(r.patchId)), ...before.records.filter((r) => plan.has(r.patchId)).sort((a, b) => firstAt(a) < firstAt(b) ? 1 : firstAt(a) > firstAt(b) ? -1 : 0)];
  const tally = { applied: 0, rejected: 0, undecided: 0, overlapped: 0, later: 0, noAnswer: 0 }; let turn = 0, total = plan.size, misses = 0;
  const tell = (k, why) => { if (why || triggerKind === "manual") tally[k]++; }; // 사람이 눌렀으면 답을 이미 받아 둔 항목을 마저 처리한 것도 결과로 말한다
  for (let rec of ordered) {
    if (!isMine(rec)) continue;
    let why = plan.get(rec.patchId) || null;
    if (why && misses >= NO_ANSWER_STOP) { tally.noAnswer++; continue; } // 답을 연달아 못 받음 — 남은 것은 그대로 두고 이번 실행을 마친다(하나씩 끝까지 기다리면 화면이 오래 멈춘 것처럼 보임)
    if (why) turn++;
    const pr = readPending(rec.patchId); if (!pr) continue;
    if (!pr || !pr.patch || PM.opHashOf(pr.patch) !== rec.opHash) { if (env.p10) env.p10.touch(rec.jobKey, rec.jobRunId); settleDeferred(repo, rec.patchId, "stale", "cas-stale"); continue; }
    if (["resolved", "resolved-noop", "expired"].includes(pr.lifecycle)) {
      if (env.p10) env.p10.touch(rec.jobKey, rec.jobRunId);
      if (pr.lifecycle === "expired" && pr.expireCode === "cas-stale") settleDeferred(repo, rec.patchId, "stale", "cas-stale");
      else if (pr.lifecycle === "expired" && pr.expireCode === "undecided") settleDeferred(repo, rec.patchId, "settled", "inconclusive");
      else settleDeferred(repo, rec.patchId, "settled", "settled", pr.lifecycle === "expired" ? "rejected" : "applied");
      settled++; continue;
    }
    if (pr.lifecycle !== "classified" || pr.classification !== "verifier-resolved") continue;

    // 기준선이 이미 바뀌었으면 구 판정을 받기 전에 신본을 먼저 만든다. 구 판정은 신본에 재사용하지 않는다.
    let patch = pr.patch;
    try {
      let moved = false;
      if (why || rec.phase === "answered") { // 이제 묻거나 넣을 제안 — 적용 때와 같은 기준으로 미리 본다(그새 커밋했거나 근거 파일을 고쳤으면 답을 받아도 넣지 못한다)
        const st9 = MP.pendingStanding(repo, topo.mapId, pr); if (st9 === "uncertain") { tell("later", why); continue; } // 지금 못 읽음 — 다음에 다시
        moved = st9 === "moved";
      } else { // 이번에 묻지 않을 제안 — 지도의 결정이 바뀐 것만 본다(커밋마다 다시 만들지 않게)
        const idx = MP.decisionIndexFor(repo, topo.mapId), pol = MP.policyStateFor(repo, topo.mapId);
        if (idx.st === "ok" && pol.st === "ok") moved = patch.baseDecisionContextHash !== PM.decisionContextHashOf(MP.authorityOf(PM.mapHashOf(require(path.join(__dirname, "map-runtime.js")).readTopoExFor(repo).topo), idx).ah, pol.pfh);
      }
      if (moved) {
        const rb = rebaseLegacyPatch(repo, MP, PM, patch, rec.patchId, false);
        if (!rb.ok) { if (rb.reason !== "uncertain") { settleDeferred(repo, rec.patchId, "stale", "cas-stale"); tell("overlapped", why); } else tell("later", why); continue; } // [4-가-1] 조회 불가=대기로 남겨 다음에 다시
        const tr = transferDeferredRebase(repo, rec, rb.patch, PM); if (!tr.ok) { tell("later", why); continue; }
        MP.expirePendingPatch(repo, topo.mapId, rec.patchId, rec.opHash);
        rec = tr.record; patch = rb.patch;
      }
    } catch { tell("later", why); continue; }

    let resolution = rec.phase === "answered" ? rec.resolution : null;
    if (!resolution) {
      if (!why) { why = whyAsk(rec); if (!why || misses >= NO_ANSWER_STOP) continue; turn++; total++; } // 답은 받았는데 그새 지도가 바뀌어 방금 다시 만든 제안 — 옛 답은 쓰지 않고 이번 실행에서 이어서 묻는다
      if (triggerKind === "initial") { const vg9 = verifierCallGate(o); if (vg9 && vg9.wait) continue; } // [2단계 묶음 1-나] 자동 첫 요청만 — 판정 담당 일시 거절 중이면 이번엔 부르지 않음(기록 그대로)
      if (env.p10) env.p10.touch(rec.jobKey, rec.jobRunId);
      const beg = beginDeferredCall(repo, rec, why, linkGeneration);
      if (!beg.ok || !["answered", "call"].includes(beg.action)) { tally.later++; continue; } // 장부를 지금 못 씀 · 그새 다른 실행이 처리함 — 다음 실행이 다시 봄
      if (beg.action === "answered") resolution = beg.record && beg.record.resolution;
      else {
        let raw = null, callThrew = false, existing = null;
        const topo9 = require(path.join(__dirname, "map-runtime.js")).readTopoExFor(repo).topo;
        if (rec.framing === "conflict") existing = existingDecisionOf(repo, topo9, patch.targetId);
        writeVerdict(repo, { run: { runId: env.p10 ? env.p10.runId : null, at: turn, total } }); // 화면의 'Codex에 판정 요청 중 — n/N'
        if (typeof o.askVerifier === "function") { try { raw = o.askVerifier({ repo, ws: o.ws, patch, item: null, framing: rec.framing, existing, hints: verdictHints(repo, topo9, patch, { rec }), usageContext: env.p10 ? env.p10.usage(rec.jobKey, rec.jobRunId) : null }); } catch { callThrew = true; raw = null; } }
        const outcome = callThrew ? "uncertain-call" : raw && raw.verdict === "inconclusive" ? "inconclusive" : raw && ["support", "reject"].includes(raw.verdict) ? raw.verdict : "no-verifier";
        const rr = raw && ["support", "reject"].includes(raw.verdict) ? { patchId: patch.patchId, opHash: PM.opHashOf(patch), baseDecisionContextHash: patch.baseDecisionContextHash, verdict: raw.verdict, claims: Array.isArray(raw.claims) ? raw.claims : [] } : null;
        const fin = finishDeferredCall(repo, patch.patchId, beg.token, outcome, rr, why); handled++;
        if (!fin.ok) { writeVerdict(repo, { run: null }); return { handled, applied, settled, awaiting: null, error: fin.reason || "deferred-result" }; }
        misses = VERDICT_ANSWERS.includes(outcome) ? 0 : misses + 1;
        if (outcome === "inconclusive") { const cu = closeUndecided(repo, MP, topo.mapId, patch.patchId, PM.opHashOf(patch)); tally[cu]++; if (cu === "applied") applied++; if (cu !== "later") settled++; continue; }
        if (!rr) { tally.noAnswer++; continue; } resolution = rr;
      }
    }
    if (!resolution) continue;
    if (env.p10) env.p10.touch(rec.jobKey, rec.jobRunId);
    if (resolution.verdict === "reject") {
      const ex = MP.expirePendingPatch(repo, topo.mapId, patch.patchId, PM.opHashOf(patch));
      if (ex.ok || ex.reason === "idempotent" || ex.reason === "already-applied") { settleDeferred(repo, patch.patchId, "settled", "settled", ex.reason === "already-applied" ? "applied" : "rejected"); settled++; tell(ex.reason === "already-applied" ? "applied" : "rejected", why); } else tell("later", why);
      continue;
    }
    const ap = MP.applyPatch(repo, topo.mapId, patch.patchId, { preCutover: true, verifierResolution: resolution });
    if (ap.ok || ap.reasonCode === "already-applied") { settleDeferred(repo, patch.patchId, "settled", "settled", "applied"); applied++; settled++; tell("applied", why); continue; }
    tell("later", why); // 답은 받았는데 지금 넣지 못함(잠금 · 그새 지도 변경) — 다음 실행이 이어서
    if (ap.reasonCode === "wal-active") settleWalNow(repo, env); // 풀렸든 아니든 이 행은 그대로 — 다음 실행이 받아 둔 답으로 이어서(막힌 채면 그 실행의 시작 관문이 알림)
    if (ap.terminalPersisted === false) continue; // [4-가-2 ④] 만료가 실제로 저장된 것만 다시 만든다 — 저장 못 했으면 행을 그대로 두고 다음 실행에서 선점 거두기부터
    if (ap.reasonCode === "cas-stale") {
      const rb = rebaseLegacyPatch(repo, MP, PM, patch, patch.patchId, false);
      if (rb.ok) { const tr = transferDeferredRebase(repo, rec, rb.patch, PM); if (!tr.ok) settleDeferred(repo, patch.patchId, "stale", "cas-stale"); }
      else if (rb.reason !== "uncertain") settleDeferred(repo, patch.patchId, "stale", "cas-stale"); // [4-가-1] 조회 불가=대기로 남겨 다음에 다시
    }
  }
  const after = deferredSummary(repo, topo.mapId);
  const told = total > 0 || Object.values(tally).some((n) => n > 0);
  if (told) writeVerdict(repo, { run: null, last: { at: new Date().toISOString(), by: triggerKind === "manual" ? "button" : "auto", judged: tally.applied + tally.rejected + tally.undecided, ...tally } });
  return { handled, applied, settled, awaiting: after.awaiting, ...(told ? { verdict: tally } : {}) };
}
// [ab-6 일반화(9차 종결)] 실행 소유권 아래의 '모든' 장부 기록은 잠금 안 재검증을 지나야 한다.
// 지점별 사전 fence는 검사~기록 사이 창이 남는다(8차 계보) — 새 소유자의 유해 기록(park·새 attempt)은
// 전부 같은 job-lock을 지나므로, 잠금 보유 중 재검증이면 그 선행이 반드시 관측된다. 상실=무기록
// (fenceLost — 호출자는 busy 물러남·park 통지 금지). fenceFn 부재(사전 단계)=종전 동작.
function fencedUpdateEnrichJob(repo, fenceFn, mut) {
  let lost = false;
  const w = updateEnrichJob(repo, (j) => { if (typeof fenceFn === "function" && !fenceFn()) { lost = true; return null; } return mut(j); });
  return lost ? { ok: false, reason: "run-lock-lost", fenceLost: true } : w;
}
function runEnrich(repo, opts) {
  const o = opts || {};
  const MR = require(path.join(__dirname, "map-runtime.js"));
  const MP = require(path.join(__dirname, "map-pipeline.js"));
  const PM = require(path.join(__dirname, "project-map.js"));
  const MB = require(path.join(__dirname, "map-bootstrap.js"));
  const MRt = require(path.join(__dirname, "map-router.js"));
  const rKey = repoKeyFor(repo);
  const logBase = { repoKey: rKey, mode: o.mode, configWs: o.ws || "", slot: o.slot || "", trigger: o.trigger || "", readinessFp: (() => { try { return sha1(JSON.stringify(o.readiness || null)); } catch { return null; } })() };
  const log = (e) => appendRouteLog({ ts: new Date().toISOString(), ...logBase, ...e });
  const fenceBox = { f: null }; // 실행 잠금 획득 후 채워짐 — 사전 단계 park는 종전 동작(잠금 권위 없음)
  const park = (jobMut, reason, extra) => {
    if (fenceBox.f && !fenceBox.f()) return { outcome: "busy", reason: "run-lock-lost" }; // 상실=기록·통지 금지(9차)
    if (jobMut) { const wP = fencedUpdateEnrichJob(repo, fenceBox.f, jobMut); if (wP.fenceLost) return { outcome: "busy", reason: "run-lock-lost" }; }
    log({ route: "park", reason, outcome: "parked", ...(extra || {}) });
    // 사용자 실보고(2026-08-04): 자동 보강이 스스로 멈춰도 상태바·경보 어디에도 안 떠서, 사용자는
    // 대시보드의 특정 줄을 열어보기 전에는 '지도 자동화가 멈춘 것'을 알 방법이 없었다. 스스로 멈춘
    // 사실은 스스로 알려야 한다 — 무결성 채널(노랑)에 1건 기록(같은 ws의 직전 보강 경보는 대체).
    // 칸 배정(구현 검증 8판 f-4b62d908): 작업을 보류로 저장했거나(jobMut) 이미 같은 사유로 보류된 작업의 멈춤이면 작업 단계 칸 — 시작 단계 칸으로 알리면 보류 반환 지점의 확인이
    // 같은 보류를 작업 단계 칸의 새 사건으로 보고 확인한 경보를 다시 띄웠다. 그 밖(작업 기록과 무관한 사전 단계 멈춤)은 시작 단계 칸.
    let slot9 = "start";
    try { const jr9 = readEnrichJob(repo); if (jr9.st === "ok" && jr9.job && jr9.job.phase === "parked" && (jobMut || String(jr9.job.parkedReason || "") === String(reason))) slot9 = "job"; } catch { /* 판독 실패=시작 단계 칸 */ }
    notifyEnrichParked(String(o.ws || repo), reason, repo, slot9);
    return { outcome: "parked", reason };
  };
  // ⓪ 게이트 최선행: 3트랙 OFF=완전 무동작(파일 생성·로그 0)
  let scoutOn = false;
  try { scoutOn = CL.normScoutMode(CL.loadContract(o.ws, o.slot === "ko" || o.slot === "en" ? o.slot : undefined)) === "on"; } catch { scoutOn = false; } // 띄울 때 받은 언어 칸의 계약(§4-6 — 실행 중 다른 창이 언어를 바꿔도 같은 칸) · 칸 없으면 지금 칸
  if (!scoutOn) return { outcome: "noop", reason: "two-track" };
  // ① 큐 판독(읽기 전용 — 쓰기 주체=bootstrap)
  const q3 = readJson3(MB.queueFileFor(repo));
  if (q3.st === "absent") return { outcome: "noop", reason: "no-queue" };
  if (q3.st !== "ok" || !["enrich-queue-v0", "enrich-queue-v1"].includes(q3.data.schema) || typeof q3.data.mapId !== "string") return park(null, "queue-damaged");
  const queue = q3.data;
  logBase.mapId = queue.mapId;
  // ② 실행 잠금(repo당 동시 1 — 획득·사망 회수·fence는 acquireEnrichRunLock 단일 경로: 죽은 job-잠금
  //    회수(reclaimDeadJobLock)와 같은 검증된 절차를 공유한다 — 5차 재확인 종결)
  const acq9 = acquireEnrichRunLock(repo);
  if (!acq9.ok) return { outcome: "busy", reason: acq9.reason };
  const p10RunId = acq9.p10RunId;
  const fence = acq9.fence;
  fenceBox.f = fence; // park 경로도 같은 소유 검증을 공유(9차)
  try {
    if (!fence()) return { outcome: "busy", reason: "run-lock-lost" }; // 2차 blocker⑧: 회수 경합 뒤 임계구역 소유 재검증
    // 진행 장부 자기치유(D-2026-09-20-enrich-ledger-quarantine): 첫 장부 판독보다 먼저 — 작업·확인 대기 장부가 깨져 있으면
    // 치우고(보존) 알린 뒤 새로 시작한다(사람 손을 기다리며 방치하지 않음). 이 뒤의 판독(startJob·recoverDeferredCalls·본체)은 새 장부를 본다.
    // 동의 장부도 여기서(2판 blocker): open/parked 작업의 복구 경로(⑥ resumeJob·parked 분기)는 ⑦ 동의 관문보다 먼저 돌아
    // 그 안의 동의 재대조가 damaged 를 consent-stale park 로만 남겼다 — 첫머리에서 치워야 사용자 동작 없이 자기치유된다.
    for (const kind9 of ["job", "consent", "deferred"]) {
      const st9 = LEDGER_READ_OF[kind9](repo);
      if (st9.st !== "damaged") { if (st9.st === "ok" && (kind9 !== "consent" || st9.grants.some((g) => g.selfAuto || g.paidMode))) closeQuarantineAlert(String(o.ws || repo), repo, kind9); continue; }
      const q9 = quarantineLedger(repo, kind9, String(o.ws || repo), st9.detail, { notify: kind9 !== "deferred" });
      if (!q9.ok) return park(null, kind9 + "-damaged", { detail: q9.reason }); // 잠금 실패 등=종전처럼 정지(무한 반복 없음)
      if (q9.skipped) continue; // 잠금 안 재판독에서 정상=다른 창이 그 사이 고쳐 둔 것
      log({ route: "quarantine", reason: kind9 + "-damaged", outcome: "quarantined", detail: q9.to ? path.basename(q9.to) : "absent" });
      if (kind9 === "deferred" && q9.to) {
        const jobNow9 = readEnrichJob(repo); // 소유 판정 재료(작업 기록이 방금 격리됐으면 absent → 정리 0)
        const ex9 = expireOrphanedVerifierPending(repo, queue.mapId, MP, PM, jobNow9.st === "ok" ? jobNow9.job : null);
        notifyEnrichQuarantined(String(o.ws || repo), "deferred", path.basename(q9.to), st9.detail, Object.assign({}, ex9, { repoKey: CL.repoKeyOf(repo) }));
        log({ route: "quarantine", reason: "orphans-expired", outcome: "quarantined", detail: ex9.expired + "/" + ex9.failed });
      }
    }
    const startJob = readEnrichJob(repo);
    const startJobRunId = startJob.st === "ok" ? jobRunIdOf(startJob.job) : null;
    const p10 = {
      repoKey: rKey, runId: p10RunId, mapId: queue.mapId, mode: o.mode, trigger: p10Trigger(o.trigger), affected: new Map(), reasonCode: null,
      touch(jobKey, jobRunId) { if (FP_RE.test(String(jobKey || "")) && FP_RE.test(String(jobRunId || ""))) this.affected.set(jobRunId, { jobKey, jobRunId }); },
      usage(jobKey, jobRunId) { return { repoKey: rKey, runId: p10RunId, jobKey: jobKey || null, jobRunId: jobRunId || null }; },
    };
    CL.appendMapAutomation({ schema: "map-automation-v1", event: "enrich-start", ts: new Date().toISOString(), repoKey: rKey, runId: p10RunId, jobKey: startJobRunId ? startJob.job.jobKey : null, jobRunId: startJobRunId, mapId: queue.mapId, mode: o.mode, trigger: p10.trigger });
    try { require(path.join(__dirname, "enrich-stall.js")).noteRunStart(repo, p10RunId, String(o.ws || repo)); } catch { /* 무해 — [묶음 C ㄴ] 시작·끝 장부(앞 실행의 끝 기록이 없으면 '끝나지 못한 실행'으로 셈) */ }
    // 이전 프로세스가 verifier 호출 시작을 기록한 뒤 결과를 못 남기고 죽은 경우 자동 재호출하지 않는다.
    const dr9 = recoverDeferredCalls(repo);
    let result;
    if (!dr9.ok) result = { outcome: "parked", reason: dr9.reason || "deferred-damaged" };
    else result = runEnrichLocked(repo, o, { MR, MP, PM, MB, MRt, queue, log, park, fence, p10 });
    // P9: enrich 본체 결과·job 원장은 불변으로 둔 채, 종료 뒤 정책 위임 스윕을 정확히 한 번 후행한다.
    // 실패는 P9 항목별 원장에 남고 P8의 outcome을 바꾸지 않는다. 요약은 기존 route log에 한 줄만 보탠다.
    if (dr9.ok) try {
      const MI = require(path.join(__dirname, "map-intent.js"));
      MI.sweepIntentAuto(repo, queue.mapId, {
        ws: o.ws || repo,
        log: (line, sweep) => log({ route: "intent-auto", reason: line, outcome: sweep && sweep.outcome || "unknown" }),
      });
    } catch (e) {
      log({ route: "intent-auto", reason: "exception:" + String(e && e.message || e).slice(0, 80), outcome: "partial" });
    }
    settleEnrichStop(repo, o, result); // [PERF-UI-RULES-FIXES §5 (나)] 멈춤이 풀렸으면 멈춤 상태·미확인 멈춤 경보를 함께 닫는다
    appendP10Terminals(repo, p10, result);
    try { require(path.join(__dirname, "enrich-stall.js")).noteRunEnd(repo, p10RunId); } catch { /* 무해 — [묶음 C ㄱ·ㄴ] 정상 끝(끝나지 못한 실행 수 0 · 이 실행의 '안 끝남' 감시 닫음) */ }
    return result;
  } finally {
    acq9.release(); // HELD_RUN_LOCKS 정리 포함(자기 토큰 확인 후 해제 — 종전과 동일 규칙)
  }
}

function runEnrichLocked(repo, o, env) {
  const { MR, MP, PM, MB, MRt, queue, log, park } = env;
  // ③ pipelineBarrier·topology 재대조(잠금 안 캡처만 — 판정·해시는 밖)
  let bar = MR.pipelineBarrier(repo);
  if (bar.blocked && bar.reason === "pipeline-recovery-pending") {
    // [4-가-2 ②] 앞 실행이 쓰다 만 수정 기록 — 기다리지 않고 여기서 정리한다(실행 잠금만 쥐고 정본 잠금은 쥐지 않은 자리). 풀리면 그대로 이어 가고,
    // 일시 실패는 다음 실행에서 다시(보류 저장 없음), 실제 충돌만 종전 멈춤(pipeline-wal)으로 남는다.
    const sw = settleWalNow(repo, env);
    if (sw.st === "transient") return park(null, sw.code);
    bar = MR.pipelineBarrier(repo);
  }
  if (bar.blocked) return park(null, bar.reason === "git-uncertain" ? "git-uncertain" : bar.reason === "pipeline-wal-uncertain" ? "read-uncertain" : "pipeline-wal"); // [4-가-1] git 조회 불가는 수정 기록 막힘과 따로
  // [HARNESS-STRUCTURE-2026-09-11 §B2 (2)(3)] 실행 시작 통과(topology 캡처 '전' — 아래 캡처가 최신을 본다): 이전 실행의 교체 부분 상태 보상 재시도 →
  // 저장소에서 사라진·이름 바뀐 파일의 칸을 정규 패치로 내림 → 복귀. 실패는 기록만(실행을 막지 않음). git 기준(basis) 큐에서만.
  let factHead0 = null, factsOk0 = true; // 통과가 본 HEAD(끝점 결속)·전부 적용됐는가(false=완료 시 기준점 전진 금지 → 다음 실행이 다시 먹는다)
  if (queue.basis && queue.basis.kind === "git") {
    try {
      const MRot = require(path.join(__dirname, "map-rotation.js"));
      const jr0 = readEnrichJob(repo);
      const base0 = readConsumedBaseline(repo);
      const fp0 = MRot.factPass(repo, o.ws || repo, { job: jr0.st === "ok" ? jr0.job : null, baselineHead: base0 ? base0.head : null, updateJob: (mut) => fencedUpdateEnrichJob(repo, env.fence, mut), log });
      factHead0 = fp0 && fp0.head ? fp0.head : null;
      factsOk0 = !(fp0 && fp0.ok === false);
      if (!factsOk0) log({ route: "fact-transition", reason: "incomplete", outcome: "kept-baseline", detail: JSON.stringify({ facts: fp0.facts && fp0.facts.failed, revived: fp0.revived && fp0.revived.failed, comp: fp0.compensated && !fp0.compensated.ok ? fp0.compensated.error : null }).slice(0, 200) });
    } catch (e) { factsOk0 = false; log({ route: "fact-transition", reason: "exception:" + String(e && e.message || e).slice(0, 60), outcome: "skipped" }); }
  } else if (queue.basis && queue.basis.kind === "historyless") {
    // [묶음 3-나 U-3] 커밋 기록 없는 프로젝트: 하네스 전수 스캔(끝까지 완료된 것만)으로 '파일 없음'을 직접 확인한 칸을 내리고, 다시 생기면 되살린다.
    // 실패·스캔 미완료는 기록만(실행을 막지 않음 — historyless 는 소화 기준점이 없어 전진 규칙과 무관).
    try {
      const sp0 = require(path.join(__dirname, "map-rotation.js")).scanFactPass(repo, { log });
      if (sp0 && sp0.ok === false && sp0.scan === "complete") log({ route: "fact-transition", reason: "incomplete", outcome: "kept", detail: JSON.stringify({ retired: sp0.retired && sp0.retired.failed, revived: sp0.revived && sp0.revived.failed }).slice(0, 200) });
    } catch (e) { log({ route: "fact-transition", reason: "exception:" + String(e && e.message || e).slice(0, 60), outcome: "skipped" }); }
  }
  const lk = MR.withMapLock(repo, () => {
    try { return { raw: fs.readFileSync(path.join(repo, "project-map", "topology.json"), "utf8") }; }
    catch (e) { return { err: e && e.code === "ENOENT" ? "absent" : "unreadable" }; }
  });
  if (!lk.ok) return park(null, "map-lock");
  if (lk.result.err) return park(null, "topology-" + lk.result.err);
  let topo;
  try { topo = JSON.parse(lk.result.raw); } catch { return park(null, "topology-invalid"); }
  if (PM.validateTopology(topo).length) return park(null, "topology-invalid");
  if (topo.mapId !== queue.mapId) return { outcome: "noop", reason: "queue-stale" }; // 다른 지도 세대의 큐는 사용하지 않음
  // 확인 대기 항목은 보강 작업 파일과 분리해 처리한다. 일반 tick은 저장된 답만 마무리하고
  // 외부 검증을 다시 부르지 않는다. 사용자의 재시도 또는 새 검증 연결 세대만 새 호출을 허용한다.
  const trigger9 = String(o.trigger || "");
  const retryKind9 = trigger9 === "retry" ? "manual" : trigger9.startsWith("link:") ? "link" : null;
  const linkGeneration9 = retryKind9 === "link" ? trigger9.slice(5) : "";
  const deferredRun9 = retryDeferredResolutions(repo, o, env, topo, retryKind9, linkGeneration9);
  if (deferredRun9.error) return park(null, deferredRun9.error);
  if (deferredRun9.handled || deferredRun9.applied || deferredRun9.settled) {
    log({ route: "deferred", reason: retryKind9 || "drain", outcome: deferredRun9.applied ? "applied" : "settled", detail: JSON.stringify(deferredRun9) });
    return { outcome: deferredRun9.applied ? "applied" : "noop", reason: "deferred-retry", ...deferredRun9 };
  }
  if (PM.mapHashOf(topo) !== queue.mapHash) return { outcome: "noop", reason: "queue-stale" }; // 일반 보강은 bootstrap이 큐를 갱신한 뒤 진행
  // P9 v12 개정 ②(ⓒ): 구 기본분류 시절의 '비정책 intent-choice' pending을 재분류+P8 해소 경로로 재결속
  // (재재검증 blocker① ab-6 — 재분류만 하면 cursor가 이미 전진한 유물이라 아무도 재소비하지 않아 영구 잔존).
  // 유물도 같은 확인 대기 장부로 옮긴다. 일반 tick마다 verifier를 다시 부르던 옛 예외는 제거한다.
  let legacyDeferredAdded9 = 0;
  try {
    const sw9 = MP.sweepReclassifyNonPolicyIntentChoice(repo, topo.mapId);
    if (sw9.errors) log({ route: "legacy-reclass", reason: "sweep-errors", outcome: "error", detail: String(sw9.errors) });
    for (const id9 of sw9.claimedIds || []) { if (settleClaimNow(repo, env, topo.mapId, id9, "start").code === "map-lock") break; } // [4-가-2 ③] 주인이 끝난 채 남은 선점(아무 작업도 가리키지 않는 것 포함) — 만료가 아니라 선점만 풀므로 누가 낸 제안인지 가리지 않는다
    for (const pid9 of sw9.resolveIds || []) {
      let oc9 = "deferred";
      try {
        const pf9 = path.join(MP.dirsFor(repo, topo.mapId).pending, pid9 + ".json");
        const pr9 = JSON.parse(fs.readFileSync(pf9, "utf8"));
        const expiredStale9 = pr9.lifecycle === "expired" && pr9.expireCode === "cas-stale" && pr9.legacyReclass === true;
        if (pr9.lifecycle !== "classified" && !expiredStale9) { oc9 = "already-settled"; }
        else {
          let target9 = { pid: pid9, patch: pr9.patch };
          const rt9 = require(path.join(__dirname, "map-runtime.js")).readTopoExFor(repo);
          const idx9 = rt9.st === "ok" ? MP.decisionIndexFor(repo, rt9.topo.mapId) : { st: "error" };
          const pol9 = rt9.st === "ok" ? MP.policyStateFor(repo, rt9.topo.mapId) : { st: "error" };
          const dch9 = idx9.st === "ok" && pol9.st === "ok" ? PM.decisionContextHashOf(MP.authorityOf(PM.mapHashOf(rt9.topo), idx9).ah, pol9.pfh) : null;
          if (expiredStale9 || (dch9 && pr9.patch.baseDecisionContextHash !== dch9)) {
            const rb9 = rebaseLegacyPatch(repo, MP, PM, pr9.patch, pid9);
            if (!rb9.ok) { oc9 = "rebase-" + (rb9.reason || "failed"); target9 = null; }
            else {
              MP.expirePendingPatch(repo, topo.mapId, pid9, PM.opHashOf(pr9.patch));
              target9 = { pid: rb9.patch.patchId, patch: rb9.patch };
            }
          }
          if (target9) {
            const legacyKey9 = sha1("legacy|" + topo.mapId + "|" + target9.pid);
            const ew9 = ensureDeferredWaiting(repo, { mapId: topo.mapId, patchId: target9.pid, opHash: PM.opHashOf(target9.patch), jobKey: legacyKey9, jobRunId: sha1("legacy-run|" + legacyKey9), attemptId: 0, itemIndex: 0, framing: "resolution" }, "no-verifier");
            if (!ew9.ok) oc9 = "deferred-" + (ew9.reason || "write");
            else { if (ew9.created) legacyDeferredAdded9++; oc9 = "deferred"; }
          }
        }
      } catch { oc9 = "error"; }
      log({ route: "legacy-reclass", reason: "resolve", outcome: oc9, patchId: pid9 });
    }
    if (sw9.reclassified) log({ route: "legacy-reclass", reason: "swept", outcome: "reclassified", detail: sw9.reclassified + "/" + sw9.scanned });
  } catch (eS9) { log({ route: "legacy-reclass", reason: "sweep-failed", outcome: "error", detail: String((eS9 && eS9.message) || eS9).slice(0, 120) }); }
  if (legacyDeferredAdded9) {
    const legacyRetry9 = retryDeferredResolutions(repo, o, env, topo, retryKind9 || "initial", linkGeneration9);
    if (legacyRetry9.error) return park(null, legacyRetry9.error);
    if (legacyRetry9.handled || legacyRetry9.applied || legacyRetry9.settled) return { outcome: legacyRetry9.applied ? "applied" : "noop", reason: "legacy-deferred-retry", ...legacyRetry9 };
  }
  // ④ 장부 판독(strict — damaged=전면 정지)
  const jr = readEnrichJob(repo);
  if (jr.st === "damaged") return park(null, "job-damaged", { detail: jr.detail || "" });
  // ⑤ jobKey(시작 시점 동결값 산출)
  const idx = MP.decisionIndexFor(repo, topo.mapId);
  if (idx.st === "error") return park(null, "decision-index");
  const pol = MP.policyStateFor(repo, topo.mapId);
  if (pol.st !== "ok") return park(null, "policy-frontier");
  const { ah } = MP.authorityOf(PM.mapHashOf(topo), idx);
  const jobKey = jobKeyOf(topo.mapId, ah, null); // v1 보강은 정책 비참조(dch 미포함 — 설계 jobKey 규칙)
  // ⑦a 변경 산출·corridor·소스 지문(⑥ 복구보다 먼저 — 3차 blocker⑤: 복구·재개도 라우팅 재료가 필요)
  let changed = null;
  // 입력 계산 시점의 HEAD를 '한 번만' 캡처(검증 blocker 2회차 — 완료 시점 재판독도, 확장 함수의 자체
  // 재조회도 금지): 이 값 하나가 ①커밋 delta의 끝점 ②done의 소화 기준점 기록에 함께 결속된다. 두 조회로
  // 나누면 그 사이에 낀 커밋이 발췌 없이 소화 처리된다.
  let srcHead = factHead0 || null; // [§B2] 실행 시작 통과가 본 HEAD 와 같은 값 — 사실 전이와 소화 기준점의 끝점을 한 판독에 결속
  try {
    if (!srcHead && queue.basis && queue.basis.kind === "git") { // 실행 시작 통과(factPass)가 HEAD 를 봤으면 재조회하지 않는다 — 판독은 하나(확인 검증 3판 보완)
      const { spawnSync: spH } = require("child_process");
      const ghH = spH("git", ["-c", "safe.directory=*", "-C", repo, "rev-parse", "HEAD"], { encoding: "utf8", timeout: 3000, windowsHide: true });
      const hH = ghH.status === 0 ? String(ghH.stdout || "").trim() : "";
      if (OID_RE.test(hH)) srcHead = hH; // factPass 가 HEAD 를 못 봤을 때(=factsOk0 false)만 — delta 끝점용이며 기준점 전진은 factsOk 관문이 막는다
    }
  } catch { /* 캡처 실패=확장·기준점 기록 모두 생략(보수 — 다음 라운드가 다시 먹는다) */ }
  try {
    if (queue.basis && queue.basis.kind === "git") {
      const MRd = require(path.join(__dirname, "map-reader.js"));
      const g9 = MRd.gitChangedEx(repo, { untrackedAll: true }); // 4차 blocker②: -uall — 미추적 디렉터리 내부 파일 열거
      changed = g9 && g9.ok && !g9.truncated ? (g9.paths || []).filter((f) => !String(f).replace(/\\/g, "/").startsWith("project-map/")) : null; // 2차 blocker⑥: paths·truncated=unknown·자체 산출물 제외
      changed = expandChangedWithConsumedDelta(repo, changed, srcHead); // 기준점 교체(2026-08-04): 소화 기준점 이후~srcHead까지의 커밋 변경 합류(끝점 고정)
    } else changed = historylessChanges(repo, queue.invSnap, MR);
  } catch { changed = null; }
  // 입력 거르기(2026-10-25 · 설계 §2-2): 바뀐 파일 목록 산출 직후 한 곳 — 지도 연결 판정·입력 지문·발췌·호출 기준·프롬프트·응답 검사가
  // 모두 걸러진 목록과 같은 판정기(sel9)를 본다. '바뀐 것이 있었지만 전부 걸러짐'은 noFallback(앵커로 되돌아가지 않음 — 1판 blocker).
  // [묶음 3-나 U-4] 낡은 활성 칸 id — 실행마다 1회 판독(지도 판독기와 같은 신선도 판정). 발췌 판정기(sel.stale)에 실어 순서(낡은 칸 파일 먼저)와
  // 요청문 표시('상태=낡음')를 관문·요청문·응답 검사가 같은 집합으로 본다. 판독 실패=빈 집합(종전 동작).
  const stale9 = staleNodeIdsFor(repo, topo);
  const screen9 = makeEnrichScreen(repo);
  let sel9 = { screen: screen9.excluded, noFallback: false };
  const anchors9 = ((topo && topo.nodes) || []).flatMap((n) => ((n && n.anchors) || []).map((a) => a && a.path)).filter(Boolean); // 앵커 되돌아감 후보(상태 무관 — 표시 조각 기준)를 미리 한 번에 판정 · 묶음 2 정리 보호 집합
  const rawLen9 = Array.isArray(changed) ? changed.length : -1; // 거르기 전 바뀐 파일 수(-1=산출 실패)
  try {
    if (Array.isArray(changed)) {
      screen9.prime([...changed, ...anchors9]);
      const sp9 = screen9.split(changed);
      if (sp9.excluded > 0) log({ route: "input-screen", reason: "screened", outcome: "filtered", detail: JSON.stringify(sp9.counts), changedCount: changed.length });
      sel9 = { screen: screen9.excluded, noFallback: changed.length > 0 && sp9.kept.length === 0 };
      changed = sp9.kept;
    } else screen9.prime(anchors9);
  } catch { /* 거르기 실패=종전 목록 그대로(판정기는 개별 판정으로 동작) */ }
  // 입력 지문은 '걸러진 바뀐 파일'로 먼저(소스 상태 지문 — 묶음 2 후보 축소와 섞지 않는다 · 설계 §3-2 ①)
  const srcFp = computeSourceFp(repo, queue, changed, MR, screen9);
  // ── 묶음 2(설계 §3-2): 후보 = 바뀐 파일 ∪ 살아 있는 미처리 − '이미 보낸 그대로의 내용' · 미처리 선기록(보내기 전) · 결정적 정리 ──
  const carry9 = carryForRun(repo, topo.mapId, log);
  const fpMemo9 = new Map();
  const fpOf9 = (p) => { if (!fpMemo9.has(p)) fpMemo9.set(p, carryFpOf(repo, p)); return fpMemo9.get(p); };
  const processedSame9 = (p) => { const pr = carry9.data.processed[p]; return !!pr && pr.fp === fpOf9(p); };
  // [묶음 3-가 — 보관함 8766cad23dfebe8c] 지금 없는 파일 — 앵커 되돌아감(바뀐 것 없음)에서 지운 앵커가 발췌 칸을 차지하지 않게 판정기에 합친다
  // (발췌·호출 기준·응답 검사 발췌 집합이 같은 판정 · 묶음 2 후보 제외와 같은 규칙). 판정 실패=있는 것으로(거르지 않음 — 종전 쪽).
  const goneMemo9 = new Map();
  const goneNow9 = (p) => { if (!goneMemo9.has(p)) { let g9 = false; try { g9 = !fs.existsSync(path.join(repo, p)); } catch { g9 = false; } goneMemo9.set(p, g9); } return goneMemo9.get(p); };
  const EPc = require(path.join(__dirname, "enrich-providers.js"));
  let livePending9 = 0;
  const changedScreened9 = Array.isArray(changed) ? changed.slice() : null;
  if (Array.isArray(changed)) {
    const oldPend = carry9.data.pending;
    const livePend = Object.keys(oldPend).filter((p) => { try { if (!fs.existsSync(path.join(repo, p))) return false; } catch { return false; } return !screen9.excluded(p) && EPc.isExcerptEligiblePath(p) && !processedSame9(p); });
    const merged = [...new Set([...changed, ...livePend])];
    // 지운 파일(지금 없음)은 발송 후보·미처리에서 뺀다 — 읽을 본문이 없어 보내도 쓸모없고, 미처리로 남으면 밀린 회차를 이어받아 발췌 칸 앞을 차지해
    // 새 코드를 계속 막았다(구현 검증 1판 blocker: 사진에 있던 미처리 파일 삭제 → 바뀐 목록으로 재유입). 삭제 사실은 입력 지문·지도 칸 내리기 재료에 그대로 남는다.
    const exists9 = (p) => { try { return fs.existsSync(path.join(repo, p)); } catch { return false; } };
    const cand = merged.filter((p) => exists9(p) && !processedSame9(p))
      .map((p, i) => ({ p, i, r: oldPend[p] ? oldPend[p].rounds : 0 }))
      .sort((a, b) => (b.r - a.r) || (a.i - b.i)).map((x) => x.p); // 공정 순서: 오래 밀린 것 먼저(안정 정렬) — 앵커 먼저 분할은 발췌 선정이 그 위에서
    // 미처리 선기록: 발췌 자격 경로만(민감·초장 경로는 보낼 수 없으므로 남기지 않는다). 지문은 지금 내용 · rounds/since 는 이어받음.
    const nowIso9 = new Date().toISOString();
    const newPend = {};
    for (const p of cand) { if (!EPc.isExcerptEligiblePath(p)) continue; const o = oldPend[p]; newPend[p] = { fp: fpOf9(p), rounds: o ? o.rounds : 0, since: o ? o.since : nowIso9 }; }
    // 결정적 정리: 걸러진 바뀐 파일·미처리·지도 앵커(상태 무관) 어디에도 없는 processed 만 지운다(후보가 될 수 없는 파일 — 재전송 없음)
    const keep9 = new Set([...changedScreened9, ...Object.keys(newPend), ...anchors9.map((a) => fileNodePathKey(a))]);
    const newProc = {};
    for (const [p, e] of Object.entries(carry9.data.processed)) if (keep9.has(p)) newProc[p] = e;
    const changedCarry = JSON.stringify(newPend) !== JSON.stringify(oldPend) || Object.keys(newProc).length !== Object.keys(carry9.data.processed).length || carry9.data.mapId !== topo.mapId;
    carry9.data.pending = newPend; carry9.data.processed = newProc; carry9.data.mapId = topo.mapId;
    if (changedCarry) {
      if (!carry9.writable || !writeEnrichCarry(repo, carry9.data)) { // 선기록 실패=이번 실행은 호출하지 않는다(미처리 손실 방지 — 다음 점검이 다시 시도)
        log({ route: "carry", reason: "stage-write-failed", outcome: "noop" });
        return { outcome: "noop", reason: "carry-write" };
      }
    }
    livePending9 = Object.keys(newPend).length;
    sel9 = { screen: (p) => screen9.excluded(p) || goneNow9(p) || processedSame9(p), noFallback: rawLen9 > 0 && cand.length === 0, stale: stale9 }; // 앵커 되돌아감에도 '이미 보낸 그대로'·'지금 없는 파일' 제외 · 원래 바뀐 것이 있었는데 후보 0=되돌아가지 않음
    changed = cand;
  } else { sel9 = { screen: (p) => screen9.excluded(p) || goneNow9(p) || processedSame9(p), noFallback: false, stale: stale9 }; livePending9 = Object.keys(carry9.data.pending).length; } // 산출 실패=미처리를 판정할 수 없으니 기록된 수를 살아 있는 것으로(이미 보강됨 건너뛰기 금지 — 보수)
  const proj = { ok: true, source: "v2", nodes: topo.nodes || [] }; // corridor 판정 입력(node 소속만 — 같은 캡처 세트)
  const corridor = MRt.corridorOf(proj, changed);
  // ⑥ 멱등·복구 우선(수렴은 ⑦b — 설계 v11: authority 단독 결속은 자기 재보강/외부 억제 양쪽 실패라 폐기)
  if (jr.st === "ok") {
    const j = jr.job;
    if (j.phase === "open") { if (env.p10) env.p10.touch(j.jobKey, jobRunIdOf(j)); return resumeJob(repo, o, env, j, { topo, idx, pol, ah, corridor, changed, srcFp, srcHead, factsOk: factsOk0, sel: sel9 }); } // 미완 복구가 신규보다 항상 우선
    // 3차 blocker⑤: consent-stale park는 '새 grant 세대'가 생기면 같은 job의 새 attempt로 자동 재개(v10 P8-2).
    // 묶음 2(2026-10-26): 작업 열쇠가 달라도(지도가 바뀐 뒤 멈춘 작업) 같은 규칙으로 다시 연다 — 예전에는 새 회차가 같은 파일을 다시 보내며 새 작업으로
    // 덮어 이 경우가 가려졌지만, 이제 '이미 보낸 그대로의 내용'은 다시 보내지 않아 새 회차가 호출 없이 끝나면 멈춘 작업이 '동의 대기'로 남았다.
    // 진행 중 작업 복구(open → resumeJob)가 이미 작업 열쇠를 따지지 않으므로 같은 수준. 다시 열지 못하면 종전 흐름 그대로(같은 열쇠=아래 보류 처리 · 다른 열쇠=새 회차).
    if (j.phase === "parked" && j.parkedReason === "consent-stale") {
      const cR = readEnrichConsent(repo);
      const gR = findGrant(cR, j.configWs, j.slot); // 동결 주체 기준(ab-1)
      const lastGen = j.attempts.length ? j.attempts[j.attempts.length - 1].consentGen : 0;
      const eligible = j.mode === "self" ? !!(gR && gR.selfAuto) : !!(gR && gR.paidMode === j.mode);
      if (cR.st === "ok" && eligible && gR.gen > lastGen) {
        const wRe = fencedUpdateEnrichJob(repo, env.fence, (jj) => { if (!jj || jj.phase !== "parked") return null; const nx = { ...jj, phase: "open" }; delete nx.finishedAt; delete nx.parkedReason; return nx; });
        if (wRe.fenceLost) return { outcome: "busy", reason: "run-lock-lost" };
        if (wRe.ok && !wRe.unchanged) { if (env.p10) env.p10.touch(wRe.job.jobKey, jobRunIdOf(wRe.job)); return resumeJob(repo, o, env, wRe.job, { topo, idx, pol, ah, corridor, changed, srcFp, srcHead, factsOk: factsOk0, sel: sel9 }); }
      }
    }
    if (j.jobKey === jobKey && j.phase === "parked") {
      // 입력 자기치유(2026-08-04 보류 반복 봉합 — consent-stale 자기 재개와 같은 관용구):
      // ⓐ '문서·산출물뿐' 사유로 멈춘 job은 코드 변경이 생기면 사람 없이 재개하고, 여전히 불가능하면
      //    조용히 대기한다(같은 사유 재경보 없음). ⓑ 답 거부로 멈췄는데 지금 입력이 원천 불가능해졌다면
      //    사유를 정확한 것으로 바꿔 단다(재시도·자동재시도가 과금만 하고 또 실패할 상태 — 알림도 교체).
      if (j.parkedReason === "input-doc-only") {
        if (answerableInput(repo, topo, changed, { baseRef: excerptBaseRefFor(repo, queue, { head: srcHead }), cfg: excerptCfgFor(j.configWs, j.slot), sel: sel9 })) { // 재개 작업=동결 주체의 발췌 범위(ab-1)
          // retryFrom 이동=수동 '다시 시도' 버튼과 같은 규칙 — 과거 실패 플래그가 재개 즉시 같은 park로
          // 되돌리는 것 방지(입력이 바뀌었으니 이전 거부는 이 재개의 근거가 아니다).
          const wIn = fencedUpdateEnrichJob(repo, env.fence, (jj) => { if (!jj || jj.phase !== "parked" || jj.parkedReason !== "input-doc-only") return null; return reopenForRetry(jj, "input-doc-only"); });
          if (wIn.fenceLost) return { outcome: "busy", reason: "run-lock-lost" };
          if (wIn.ok && !wIn.unchanged) {
            log({ route: "input-heal", reason: "code-changes-arrived", outcome: "resumed", jobKey: j.jobKey });
            if (env.p10) env.p10.touch(wIn.job.jobKey, jobRunIdOf(wIn.job));
            return resumeJob(repo, o, env, wIn.job, { topo, idx, pol, ah, corridor, changed, srcFp, srcHead, factsOk: factsOk0, sel: sel9 });
          }
        }
        notifyEnrichParked(String(j.configWs || o.ws || repo), String(j.parkedReason || "input-doc-only"), repo, "job", { ensureJob: true }); // 이미 '문서만 바뀜' 보류 — 미뤄진 경보 확인(8판 f-86ad3d1a)
        return { outcome: "noop", reason: "parked", parkedReason: "input-doc-only" };
      }
      // 준비 자기치유(2026-08-12 사용자 실보고 — 자동 재점검 캠페인의 마지막 고리): '담당 미준비'로 멈춘
      // job은 준비가 회복되면(자동 재점검 성공·설정 복귀 이력 복원) 사람 없이 재개한다 — consent-stale
      // 자기 재개와 같은 관용구. 준비 상태는 이 프로세스가 방금 산출한 P7 뷰(o.readiness)로 판정하므로
      // 재개는 실제 준비 회복 사건을 전제한다(여전히 미준비면 조용히 대기 — 재과금 0·재경보 0).
      // retryFrom 이동=수동 '다시 시도'와 같은 규칙(과거 park 표지가 재개를 즉시 같은 park로 되돌리는 것 방지).
      const NOT_READY_REASONS = { "precision-not-ready": "precisionReady", "economy-not-ready": "economyReady", "auto-not-ready": "autoReady" };
      const rdKey = NOT_READY_REASONS[String(j.parkedReason || "")];
      if (rdKey) {
        if (o.readiness && o.readiness[rdKey] === true) {
          const wRd = fencedUpdateEnrichJob(repo, env.fence, (jj) => { if (!jj || jj.phase !== "parked" || !NOT_READY_REASONS[String(jj.parkedReason || "")]) return null; return reopenForRetry(jj, "not-ready"); });
          if (wRd.fenceLost) return { outcome: "busy", reason: "run-lock-lost" };
          if (wRd.ok && !wRd.unchanged) {
            log({ route: "ready-heal", reason: "readiness-recovered", outcome: "resumed", jobKey: j.jobKey, parkedReason: j.parkedReason || "" });
            if (env.p10) env.p10.touch(wRd.job.jobKey, jobRunIdOf(wRd.job));
            return resumeJob(repo, o, env, wRd.job, { topo, idx, pol, ah, corridor, changed, srcFp, srcHead, factsOk: factsOk0, sel: sel9 });
          }
        }
        notifyEnrichParked(String(j.configWs || o.ws || repo), String(j.parkedReason || "parked"), repo, "job", { ensureJob: true }); // 준비가 아직 안 된 보류 — 미뤄진 경보 확인(8판 f-86ad3d1a)
        return { outcome: "noop", reason: "parked", parkedReason: j.parkedReason || "" };
      }
      // 소스 변경 자기치유(보강 후속 묶음 2026-09-18): '답을 기다리는 사이 파일이 바뀜'으로 멈춘 job 은 다음 실행에서
      // 사람 없이 재개한다(그때는 편집이 가라앉았을 가능성이 높다). 실행당 재개 1회·다시 바뀌면 다시 같은 사유로 멈추므로
      // 실제 편집이 호출 중에 반복될 때만 반복된다(무한 재과금 아님). retryFrom 이동=다른 자기치유와 같은 규칙.
      if (j.parkedReason === "source-changed") {
        const wSc = fencedUpdateEnrichJob(repo, env.fence, (jj) => { if (!jj || jj.phase !== "parked" || jj.parkedReason !== "source-changed") return null; return reopenForRetry(jj, "source-changed"); });
        if (wSc.fenceLost) return { outcome: "busy", reason: "run-lock-lost" };
        if (wSc.ok && !wSc.unchanged) {
          log({ route: "source-heal", reason: "edit-settled", outcome: "resumed", jobKey: j.jobKey });
          if (env.p10) env.p10.touch(wSc.job.jobKey, jobRunIdOf(wSc.job));
          return resumeJob(repo, o, env, wSc.job, { topo, idx, pol, ah, corridor, changed, srcFp, srcHead, factsOk: factsOk0, sel: sel9 });
        }
        notifyEnrichParked(String(j.configWs || o.ws || repo), String(j.parkedReason || "source-changed"), repo, "job", { ensureJob: true }); // 소스 변경 보류(이번 실행엔 재개 안 됨) — 미뤄진 경보 확인(8판)
        return { outcome: "noop", reason: "parked", parkedReason: "source-changed" };
      }
      const ANSWER_REJECTED_REASONS = ["precision-failed", "economy-failed", "both-failed", "self-failed"];
      if (ANSWER_REJECTED_REASONS.includes(String(j.parkedReason || "")) && !answerableInput(repo, topo, changed, { baseRef: excerptBaseRefFor(repo, queue, { head: srcHead }), cfg: excerptCfgFor(j.configWs, j.slot), sel: sel9 })) { // 재진단도 호출 직전 관문과 같은 창 판독(검증 1판 blocker)
        const wTr = fencedUpdateEnrichJob(repo, env.fence, (jj) => { if (!jj || jj.phase !== "parked" || jj.parkedReason === "input-doc-only") return null; return { ...jj, parkedReason: "input-doc-only" }; });
        if (wTr.fenceLost) return { outcome: "busy", reason: "run-lock-lost" };
        if (wTr.ok && !wTr.unchanged) {
          log({ route: "input-heal", reason: "rediagnosed-doc-only", outcome: "parked", jobKey: j.jobKey, parkedReason: j.parkedReason || "" });
          notifyEnrichParked(String(j.configWs || o.ws || repo), "input-doc-only", repo, "job");
        } else notifyEnrichParked(String(j.configWs || o.ws || repo), "input-doc-only", repo, "job", { ensureJob: true }); // 이미 '문서만 바뀜' 보류 — 미뤄진 경보 확인(7판)
        return { outcome: "noop", reason: "parked", parkedReason: "input-doc-only" };
      }
      // 자동 재시도 1회(사용자 결정 2026-08-04): 담당이 실제로 답을 냈는데 그 답이 거부돼 멈춘 경우는
      // 다시 물으면 다른 답이 나올 수 있다. 그래서 '같은 입력이라도 딱 한 번'은 스스로 다시 시도한다.
      // 한도 관리는 retryFrom 재사용 — 이 값이 있으면 이미 한 번(자동이든 수동이든) 재시도한 것이므로
      // 자동은 더 이상 걸리지 않는다(무한 재과금 차단). 사용자는 '다시 시도' 버튼으로 언제든 더 할 수 있다.
      // 입력·설정 문제(동의·큐 손상·미준비·어댑터 부재 등)는 다시 물어도 같은 결과라 대상이 아니다.
      // 대상은 '답이 도착했는데 그 답이 거부된' 경우뿐(확인 검증 blocker): 호출 자체가 실패한
      // 경우(failureStage="call" — 프로세스 사망·어댑터 예외)는 다시 불러도 같은 환경 문제일 공산이
      // 크고, 사용자가 정한 범위("답변이 거부돼 멈췄을 때")도 아니다 → 수동 재시도로만.
      const AUTO_RETRY_REASONS = ["precision-failed", "economy-failed", "both-failed"];
      const lastAtt = Array.isArray(j.attempts) && j.attempts.length ? j.attempts[j.attempts.length - 1] : null;
      // 답이 도착한 뒤 거부된 단계 전부: response(형식)·validation(근거 대조)·conversion(변환·근거
      // 재판독). call만 제외한다(확인 검증 blocker — conversion 누락으로 정작 그 경로가 재시도 밖이었다).
      // [묶음 C §8-5 · C-7] 시간 상한에 걸려 끊긴 호출(call-timeout)도 같은 한 번(autoRetryAttempt) — 다른 호출 실패는 그대로 사람 몫.
      const answerRejected = autoRetryAttempt(lastAtt);
      if (AUTO_RETRY_REASONS.includes(String(j.parkedReason || "")) && answerRejected && !Number.isInteger(j.retryFrom)) {
        const wAr = fencedUpdateEnrichJob(repo, env.fence, (jj) => {
          if (!jj || jj.phase !== "parked" || Number.isInteger(jj.retryFrom)) return null; // 경합 시 한쪽만 성공
          return reopenForRetry(jj, "auto-retry");
        });
        if (wAr.fenceLost) return { outcome: "busy", reason: "run-lock-lost" };
        if (wAr.ok && !wAr.unchanged) {
          log({ route: "auto-retry", reason: "parked-once", outcome: "resumed", jobKey: j.jobKey, parkedReason: j.parkedReason || "" });
          if (env.p10) env.p10.touch(wAr.job.jobKey, jobRunIdOf(wAr.job));
          return resumeJob(repo, o, env, wAr.job, { topo, idx, pol, ah, corridor, changed, srcFp, srcHead, factsOk: factsOk0, sel: sel9 });
        }
      }
      // [2026-12-20 ⑤ · AUTO-NEED-STATE 4-나 앞부분 · 11-26 사용자 선택 '담당 호출이 실패해 멈춘 자동 보강을 담당이 회복되면 스스로 다시 열기']
      // 담당 호출 자체가 실패해 멈춘 작업은 그 담당이 다시 받을 수 있는 상태면(담당 칸이 실패 뒤 성공으로 돌아옴 · 이 실패가 칸에 남지 않은 하네스 쪽 실패 · 기록 없음)
      // 사람 없이 한 번 다시 연다. 칸이 아직 거절 중이면 시간이 지났다는 것만으로는 열지 않고 실제 성공을 기다린다(헛호출 없음). 설정 문제(config)는 사람 몫.
      // 한 번 = 마지막 재개가 자동(auto-retry)이면 다시 열지 않는다 — 자동으로 다시 연 것도 같은 식으로 멈추면 사람의 '다시 시도'로(12-20 사용자 원칙:
      // 계속 실패하는 극단에서는 끝없이 부르지 않고 사람에게 넘긴다). 재개 사건 종류는 옛 판이 읽을 수 있게 기존 'auto-retry' 를 쓴다(새 종류를 더하면
      // 다시 불러오지 않은 창의 옛 판정이 이 작업 기록을 손상으로 읽는다).
      const cf9 = callFailureCandidate(j);
      if (cf9) {
        const ps9 = enrichProviderSlotState(cf9.provider, o); // 담당 칸 판독은 잠금 밖에서 한 번(도우미 열쇠 계산이 길 수 있음)
        if (ps9 === "ok" || ps9 === "unknown") {
          const wPr = fencedUpdateEnrichJob(repo, env.fence, (jj) => {
            const c9 = callFailureCandidate(jj);
            if (!c9 || c9.attemptId !== cf9.attemptId) return null; // 경합 시 한쪽만 · 그사이 다른 시도로 바뀌었으면 손대지 않음
            return reopenForRetry(jj, "auto-retry");
          });
          if (wPr.fenceLost) return { outcome: "busy", reason: "run-lock-lost" };
          if (wPr.ok && !wPr.unchanged) {
            log({ route: "provider-heal", reason: "provider-callable", outcome: "resumed", jobKey: j.jobKey, parkedReason: j.parkedReason || "", providerState: ps9 });
            if (env.p10) env.p10.touch(wPr.job.jobKey, jobRunIdOf(wPr.job));
            return resumeJob(repo, o, env, wPr.job, { topo, idx, pol, ah, corridor, changed, srcFp, srcHead, factsOk: factsOk0, sel: sel9 });
          }
        }
      }
      // [묶음 4 — 설계 §5-2] '마지막 실패 뒤 입력이 바뀌었나'를 화면이 말할 수 있게 이번 실행의 입력 지문을 남긴다(표시 전용 · 시도 번호·지문이 같으면 쓰기 없음)
      // 판독 실패(지문 null)=지난 관찰을 지운다 — 남겨 두면 지금 확인할 수 없는 입력을 옛 관찰로 '달라짐'이라 말하고 다시 시도를 권한다(검증 1판 blocker f-184da6e2 · 화면은 '모름')
      if (lastAtt && Number.isInteger(lastAtt.attemptId)) {
        const ps0 = j.parkSeen;
        if (srcFp && (!ps0 || ps0.attemptId !== lastAtt.attemptId || ps0.inputFp !== srcFp)) {
          const wPs = fencedUpdateEnrichJob(repo, env.fence, (jj) => { if (!jj || jj.phase !== "parked" || jj.jobKey !== j.jobKey) return null; const la = jj.attempts.length ? jj.attempts[jj.attempts.length - 1] : null; if (!la || la.attemptId !== lastAtt.attemptId) return null; return { ...jj, parkSeen: { attemptId: la.attemptId, inputFp: srcFp, at: new Date().toISOString() } }; });
          if (wPs.fenceLost) return { outcome: "busy", reason: "run-lock-lost" };
        } else if (!srcFp && ps0 !== undefined) {
          const wPc = fencedUpdateEnrichJob(repo, env.fence, (jj) => { if (!jj || jj.phase !== "parked" || jj.jobKey !== j.jobKey || jj.parkSeen === undefined) return null; const nx = { ...jj }; delete nx.parkSeen; return nx; });
          if (wPc.fenceLost) return { outcome: "busy", reason: "run-lock-lost" };
        }
      }
      // 보류를 저장한 뒤 첫 경보가 미뤄졌으면(멈춤 기록 잠금 경합·쓰기 실패) 이후 실행은 여기로 와서 알림을 다시 부르지 않았다 — 이 보류 상태의 경보를 확인해 아직이면 띄운다(7판)
      notifyEnrichParked(String(j.configWs || o.ws || repo), String(j.parkedReason || "parked"), repo, "job", { ensureJob: true });
      return { outcome: "noop", reason: "parked", parkedReason: j.parkedReason || "" }; // 그 외=명시 재시도 버튼이 해제
    }
  }
  // ⑦ 동의·라우팅
  let consent = readEnrichConsent(repo);
  if (consent.st !== "ok") { // 동의 기록 손상=치우고 새로(재동의는 사용자 몫 — 화면의 '자동 보강 켜기')
    const qc = quarantineLedger(repo, "consent", String(o.ws || repo), consent.detail);
    if (!qc.ok) return park(null, "consent-damaged");
    log({ route: "quarantine", reason: "consent-damaged", outcome: "quarantined", detail: qc.to ? path.basename(qc.to) : "absent" });
    consent = readEnrichConsent(repo);
    if (consent.st !== "ok") return park(null, "consent-damaged");
  }
  const grant = findGrant(consent, o.ws, o.slot);
  const mode = o.mode;
  if (!["self", "economy", "precision", "auto"].includes(mode)) return park(null, "invalid-mode");
  if (mode === "self" ? !(grant && grant.selfAuto) : !(grant && grant.paidMode === mode)) return park(null, grant ? "consent-stale" : "no-consent");
  // ⑦b 수렴(설계 v11): done job의 sourceFp(소비한 소스 상태 지문)와 현재 지문이 같으면 외부 변경 0=
  // 자기 산물 noop. 소스가 바뀌면(파일 내용·집합) 지문이 달라져 재보강 — authority 무관(입력 결속).
  // 설계 v11: done 멱등=(jobKey AND sourceFp) 복합 — 같은 jobKey여도 소스가 바뀌면 재보강·jobKey가 달라도
  // 소스 지문이 같으면(자기 적용 산물) noop. sourceFp 산출 불가(null)=수렴 생략(재실행 허용 쪽 보수).
  if (jr.st === "ok" && jr.job.phase === "done" && srcFp !== null && jr.job.sourceFp === srcFp && livePending9 === 0) return { outcome: "noop", reason: "already-enriched" }; // 묶음 2: 미처리가 남아 있으면 같은 지문이어도 이어서(§3-3)
  if (jr.st === "ok" && jr.job.phase === "done" && jr.job.jobKey === jobKey && srcFp === null && jr.job.sourceFp === undefined && livePending9 === 0) return { outcome: "noop", reason: "already-enriched" }; // 폴백은 '둘 다' 산출 불가·기록 부재일 때만(AND — 6차: 한쪽이라도 지문이 있으면 대조 불가=보수적으로 재실행 허용)
  // 답이 원천 불가능한 신규 라운드는 job조차 만들지 않는다(호출 0·park 0·경보 0 — 코드 변경이 오면
  // 다음 tick의 새 라운드가 자연 진행. 위 parked/resume 경로보다 뒤라 기존 job 복구는 방해하지 않음).
  // 묶음 2(설계 §3-3): 원래 바뀐 파일이 있었는데 전부 '이미 보낸 그대로의 내용'이었거나, 바뀐 것이 없어 지도 앵커로 되돌아갔는데 그 앵커가 전부
  // 이미 보낸 그대로의 내용이면 호출 0·작업 생성 0(already-processed). 미처리가 남아 있으면 이 판정을 타지 않는다.
  if (Array.isArray(changed) && livePending9 === 0) {
    const cfgN9 = excerptCfgFor(o.ws, o.slot);
    const EPn9 = require(path.join(__dirname, "enrich-providers.js"));
    const withSkip9 = EPn9.excerptFilesFor(topo, changed, cfgN9, sel9);
    const noSkip9 = EPn9.excerptFilesFor(topo, changed, cfgN9, { screen: screen9.excluded, noFallback: sel9.noFallback, stale: sel9.stale });
    const allSentChanged9 = changedScreened9 && changedScreened9.length > 0 && changed.length === 0 && changedScreened9.every((p) => processedSame9(p));
    const allSentAnchors9 = changed.length === 0 && rawLen9 === 0 && withSkip9.length === 0 && noSkip9.length > 0 && noSkip9.every((p) => processedSame9(p));
    if (allSentChanged9 || allSentAnchors9) {
      log({ route: "skip", reason: "already-processed", outcome: "noop", changedCount: changedScreened9 ? changedScreened9.length : null });
      return { outcome: "noop", reason: "already-processed" };
    }
  }
  if (!answerableInput(repo, topo, changed, { baseRef: excerptBaseRefFor(repo, queue, { head: srcHead }), cfg: excerptCfgFor(o.ws, o.slot), sel: sel9 })) {
    if (livePending9 > 0 && !carry9.data.waiting && carry9.writable) { carry9.data.waiting = true; writeEnrichCarry(repo, carry9.data); } // 미처리가 남았는데 호출 자격 없음=화면 '기다리는 중'(실패해도 표시만 늦을 뿐) // 신규 라운드 관문도 같은 창 판독(새 작업=호출자 계약의 발췌 범위)(검증 1판 blocker — 첫머리만 보면 깊은 변경을 건너뛴다)
    log({ route: "skip", reason: "input-doc-only", outcome: "noop", changedCount: Array.isArray(changed) ? changed.length : null });
    return { outcome: "noop", reason: "input-doc-only" };
  }
  // ⑧ 신규 job 생성+attempt 루프(라우터 재호출·승격 1회)
  const nowIso = () => new Date().toISOString();
  const mk = fencedUpdateEnrichJob(repo, env.fence, (cur) => {
    if (cur && cur.phase === "open") return null; // 경합 — resume 소관(무변경)
    return { schema: "enrich-job-v2", jobKey, mapId: topo.mapId, authorityHash: ah, decisionContextHash: null, mode, configWs: CL.normWs(o.ws || ""), slot: o.slot === "en" ? "en" : "ko", phase: "open", startedAt: nowIso(), attempts: [], resumes: [] }; // resumes 빈 배열=재시도 이력 완전(옛 기록의 '부재=미상'과 구분)
  });
  if (!mk.ok) return park(null, "job-write:" + mk.reason);
  if (env.p10 && mk.job) env.p10.touch(mk.job.jobKey, jobRunIdOf(mk.job));
  return driveAttempts(repo, o, env, { topo, idx, pol, ah, jobKey, corridor, changed, srcFp, srcHead, factsOk: factsOk0, grant, consent, sel: sel9 });
}

// 소스 상태 지문(blocker⑤ — 수렴 입력): git=head+변경 파일 현재 내용 sha1 / historyless=inventory 전체
// {path, 내용 sha1}. 산출 불가=null(수렴 판정 생략 — 보수: noop이 아니라 재실행 허용 쪽).
function computeSourceFp(repo, queue, changed, MR, screen) { // screen(2026-10-25): 커밋 기록 없는 프로젝트의 전수 목록도 바뀐 파일 목록과 같은 거르기(갈라지면 걸러진 생성물이 지문을 바꿔 재호출)
  try {
    if (queue.basis && queue.basis.kind === "git") {
      const { spawnSync } = require("child_process");
      const g = spawnSync("git", ["-c", "safe.directory=*", "-C", repo, "rev-parse", "HEAD"], { encoding: "utf8", timeout: 3000, windowsHide: true });
      const head = g.status === 0 ? String(g.stdout || "").trim() : null;
      if (!head) return null;
      let list = changed;
      if (!Array.isArray(list)) { // 재개 done 등 산출 미보유 경로=여기서 재산출(3차 blocker③ — 지문 소실 방지)
        try { const MRd = require(path.join(__dirname, "map-reader.js")); const g9 = MRd.gitChangedEx(repo, { untrackedAll: true }); list = g9 && g9.ok && !g9.truncated ? (g9.paths || []) : null; } catch { list = null; }
      }
      if (!Array.isArray(list)) return null;
      // 3차 blocker③: 자체 MAP 산출물(project-map/)은 소스가 아니다 — 포함하면 적용 자체가 지문을 바꿔
      // 수렴이 깨진다(historyless는 collectInventory가 이미 project-map 제외 — 대칭 필터).
      let src = list.filter((f) => !String(f).replace(/\\/g, "/").startsWith("project-map/"));
      if (screen && typeof screen.split === "function") { try { src = screen.split(src).kept; } catch { /* 종전 목록 */ } } // 2026-10-25: 재산출 목록도 같은 거르기(이미 걸러진 목록이면 그대로)
      const parts = src.map((f) => { try { return f + ":" + crypto.createHash("sha1").update(fs.readFileSync(path.join(repo, f))).digest("hex"); } catch { return f + ":gone"; } });
      return sha1("git|" + head + "|" + parts.join(","));
    }
    const inv = MR.collectInventory(repo);
    // historyless 지문도 전수 스캔만 권위가 있다. 부분 목록을 지문으로 만들면 보이지 않는
    // 꼬리 변경이 기존 done 지문과 같아져 corridor=unknown보다 먼저 already-enriched로 끝난다.
    if (!inv || !Array.isArray(inv.files) || !inv.cov || inv.cov.scanComplete !== true) return null;
    let invFiles = inv.files;
    if (screen && typeof screen.split === "function") { try { const keep9 = new Set(screen.split(inv.files.map((f) => f.rel)).kept); invFiles = inv.files.filter((f) => keep9.has(f.rel)); } catch { invFiles = inv.files; } }
    const parts = invFiles.map((f) => { try { return f.rel + ":" + crypto.createHash("sha1").update(fs.readFileSync(path.join(repo, f.rel))).digest("hex"); } catch { return f.rel + ":unreadable"; } }).sort();
    return sha1("hist|" + parts.join(","));
  } catch { return null; }
}

// [2단계 묶음 1-나 · AUTO-NEED-STATE 3-1 '읽는 곳'] 자동 보강이 부르려는 담당이 '일시 거절 · 다시 시도 시각 전'이면 부르지 않는다.
// 칸 열쇠는 실제 호출 자리(enrich-providers · claude-helper)와 같은 해석으로 만든다. 그 종류의 대기 칸이 하나도 없으면 해석을 건너뛴다(평소 비용 0).
// o.providerGate / o.verifierGate = 시험 주입(provider → { wait, nextTryAt }). 판단 실패=부른다(fail-open).
function enrichProviderKey(provider) {
  try {
    if (provider === "precision") return CL.codexProviderKey(require(path.join(__dirname, "codex-bridge.js")).resolveCodex());
    if (provider === "economy") return CL.economyProviderKey().key;
    if (provider === "self") {
      const CH9 = require(path.join(__dirname, "claude-helper.js"));
      const rz = CH9.resolveClaudeHelperSync(process.env, Date.now() + 45000);
      return rz && rz.ok && rz.inv ? CL.claudeHelperProviderKey(rz.inv, process.env) : "";
    }
  } catch { /* 열쇠를 못 만듦=부른다 */ }
  return "";
}
const ENRICH_PROVIDER_KIND = { precision: "codex", economy: "economy", self: "claude-helper" };
// [2026-12-20 ⑤] 담당 호출이 실패해 멈춘 작업 가운데 사람 없이 한 번 다시 열 후보 — 확장(src/extension.ts enrichCallReopen)과 같은 규칙(동형 계약).
// 보류 사유가 담당 실패 넷 중 하나 · 마지막 시도가 호출 단계 실패 · 마지막 재개가 자동(auto-retry)이 아님 → 그 시도(담당 이름이 실림) · 아니면 null.
// 열지 말지는 그 담당 칸의 지금 상태로 정한다(enrichProviderSlotState: ok·unknown=연다 · transient=실제 성공을 기다림 · config=사람 몫).
const CALL_REOPEN_REASONS = ["precision-failed", "economy-failed", "both-failed", "self-failed"];
function lastResumeKind(j) { const r = j && Array.isArray(j.resumes) && j.resumes.length ? j.resumes[j.resumes.length - 1] : null; return r && typeof r.kind === "string" ? r.kind : ""; }
// [2026-12-20 ⑤ 검증 1회차 blocker] 사람이 '다시 시도'(지금 다시 시도 포함)로 연 작업의 첫 실행인가 — 마지막 재개가 사람(manual)이고 그 뒤 아직 시도가 없음.
// 이 실행은 담당 대기 시각 전이어도 바로 부른다(누르면 지금 부른다는 단추의 약속 · 설계 1-나-1). 자동으로 연 실행(auto-retry · 자기치유)은 종전대로 담당 대기를 따른다.
function manualRetryFresh(j) { const r = j && Array.isArray(j.resumes) && j.resumes.length ? j.resumes[j.resumes.length - 1] : null; return !!r && r.kind === "manual" && Number.isInteger(r.fromAttempts) && Array.isArray(j.attempts) && r.fromAttempts === j.attempts.length; }
function callFailureCandidate(j) {
  if (!j || j.phase !== "parked" || !CALL_REOPEN_REASONS.includes(String(j.parkedReason || ""))) return null;
  const a = Array.isArray(j.attempts) && j.attempts.length ? j.attempts[j.attempts.length - 1] : null;
  if (!a || a.failureStage !== "call" || !ENRICH_PROVIDER_KIND[a.provider]) return null;
  if (lastResumeKind(j) === "auto-retry") return null; // 자동으로 이미 한 번 다시 열었음 — 다음은 사람의 '다시 시도'
  return a;
}
// 그 담당 칸의 지금 상태(ok | transient | config | unknown) — 열쇠는 실제 호출 자리와 같은 해석(enrichProviderKey). o.providerView=시험 주입(provider → { state }).
// 열쇠를 못 만들거나 기록을 못 읽으면 unknown(그 실패가 칸에 남지 않았다고 본다 — 한 번만 다시 열므로 헛호출은 많아야 한 번).
function enrichProviderSlotState(provider, o) {
  if (o && typeof o.providerView === "function") { try { const v = o.providerView(provider); return v && typeof v.state === "string" ? v.state : "unknown"; } catch { return "unknown"; } }
  const key = enrichProviderKey(provider);
  if (!key) return "unknown";
  try { const v = CL.providerSlotView(key); return v && typeof v.state === "string" ? v.state : "unknown"; } catch { return "unknown"; }
}
function enrichProviderGate(o, provider) {
  if (o && typeof o.providerGate === "function") { try { return o.providerGate(provider) || { wait: false }; } catch { return { wait: false }; } }
  const kind = ENRICH_PROVIDER_KIND[provider];
  if (!kind || !CL.providerKindWaiting(kind)) return { wait: false };
  const key = enrichProviderKey(provider);
  return key ? CL.providerCallGate(key) : { wait: false };
}
// 검증 대기 장부의 판정 요청(항상 Codex — enrich-providers askVerifierResolution)도 같은 판단 — 자동 계기(첫 요청)에서만 쓰고, 사람의 다시 시도·새 연결은 막지 않는다.
function verifierCallGate(o) {
  if (o && typeof o.verifierGate === "function") { try { return o.verifierGate() || { wait: false }; } catch { return { wait: false }; } }
  if (!CL.providerKindWaiting("codex")) return { wait: false };
  const key = enrichProviderKey("precision");
  return key ? CL.providerCallGate(key) : { wait: false };
}

// attempt 루프 — decideRoute 재호출(실패 플래그 관측 후)·승격은 표가 결정(라우터 7행=정확 1회)
function driveAttempts(repo, o, env, st) {
  const { MRt, log, park } = env;
  let economyFailed = false, precisionFailed = false, lastP10Failure = null;
  for (let guard = 0; guard < 3; guard++) { // 최대: 최초 route+승격 1회(+both-failed 종결) — 라우터 표가 상한
    if (env.fence && !env.fence()) return { outcome: "busy", reason: "run-lock-lost" }; // 상태 변경 전 소유 재검증(2차 blocker⑧ — bootstrap 문법)
    const d = MRt.decideRoute({ mode: o.mode, ready: o.readiness, corridor: st.corridor, economyFailed, precisionFailed, conflict: false });
    log({ route: d.route, reason: d.reason, corridor: st.corridor, changedCount: Array.isArray(st.changed) ? st.changed.length : null, jobKey: st.jobKey, escalated: economyFailed && d.route === "precision" });
    if (d.route === "park") {
      if (env.p10 && lastP10Failure) env.p10.reasonCode = lastP10Failure;
      return park((j) => j && { ...j, phase: "parked", parkedReason: d.reason, finishedAt: new Date().toISOString() }, d.reason, { jobKey: st.jobKey });
    }
    if (d.route === "adjudicate") return park((j) => j && { ...j, phase: "parked", parkedReason: "adjudicate-unreachable", finishedAt: new Date().toISOString() }, "adjudicate-unreachable", { jobKey: st.jobKey }); // 신규 경로에서 conflict=false — 도달 불가 방어
    const provider = d.route;
    const at = runAttempt(repo, o, env, st, provider);
    if (at.outcome === "applied" || at.outcome === "parked" || at.outcome === "noop") return at;
    if (at.outcome === "provider-failed") {
      lastP10Failure = at._p10Reason || "provider-call-failed";
      if (at._sourceChanged) { // 편집 중 충돌(보강 후속 묶음): 답이 틀린 게 아니라 입력이 바뀐 것 — 담당 실패로 세지 않고 '소스 변경' 사유로 세워 다음 실행이 스스로 재개한다
        if (env.p10) env.p10.reasonCode = lastP10Failure;
        return park((j) => j && { ...j, phase: "parked", parkedReason: "source-changed", finishedAt: new Date().toISOString() }, "source-changed", { jobKey: st.jobKey, provider });
      }
      if (provider === "economy") economyFailed = true;
      else if (provider === "precision") precisionFailed = true;
      else { if (env.p10) env.p10.reasonCode = lastP10Failure; return park(null, "self-failed", { jobKey: st.jobKey }); }
      continue;
    }
    return at;
  }
  return park((j) => j && { ...j, phase: "parked", parkedReason: "route-loop-guard", finishedAt: new Date().toISOString() }, "route-loop-guard");
}

// [묶음 3-나 U-4] 낡은 활성 칸 id 집합 — 지도 판독기(readMapProjection+deriveFreshness)와 같은 판정. 같은 지도 세대(mapId)의 v2 투영일 때만 · 실패=빈 집합.
function staleNodeIdsFor(repo, topo) {
  try {
    const RDs = require(path.join(__dirname, "map-reader.js"));
    const proj = RDs.readMapProjection(repo);
    if (!proj || proj.ok !== true || proj.source !== "v2" || !topo || proj.mapId !== topo.mapId) return new Set();
    const live = new Set(((topo && topo.nodes) || []).filter((n) => n && (!n.state || !n.state.lifecycle || n.state.lifecycle === "active")).map((n) => n.id));
    return new Set(RDs.deriveFreshness(repo, proj).filter((x) => x && x.kind === "node" && x.state === "stale" && live.has(x.id)).map((x) => x.id));
  } catch { return new Set(); }
}
// [묶음 3-가 — 교체 연결 빈틈] 교체로 비울 수 있는 칸 수를 호출 전에 한 번 판독한다. 빈 칸이 라운드 상한 이상이면 판독하지 않는다(빈 칸으로 충분 — git 판독 생략).
// 보호 경로=이번 라운드의 바뀐 파일(새 칸 앵커는 발췌=바뀐 파일에만 있으므로 막 넣은 칸이 같은 라운드의 다음 새 칸에 밀려나지 않는다).
// 반환 {room, reason, probe|null, protectPaths} — 요청문(rotation)·응답 검사(rotationProbe)·적용(rotateBeforeAdd protect)이 같은 재료를 쓴다.
// sentPaths=이번에 보낼 발췌 파일(호출 전 스냅샷과 같은 목록) — 적용 쪽 보호(applyProtectPaths: 시도 기록의 excerptSent·새 칸 앵커)가 이 집합의 부분집합이 되게
// (구현 검증 1판 blocker: 재개 적용은 바뀐 파일을 모르므로 보호를 시도 기록에서 만든다 → 적용 보호 ⊆ 검사 보호라 검사 때 센 수 ≤ 적용 때 후보 수가 되도록 검사 쪽도 같은 파일을 보호 — 보호가 적을수록 후보가 많다).
function rotationRoomForAttempt(repo, o, st, sentPaths) {
  const protectPaths = [...new Set([...(st && Array.isArray(st.changed) ? st.changed : []), ...(Array.isArray(sentPaths) ? sentPaths : [])].map(fileNodePathKey))];
  try {
    const PMr = require(path.join(__dirname, "project-map.js"));
    const free = Math.max(0, PMr.MAX_FILE_NODES - PMr.activeFileNodeCount((st && st.topo) || { nodes: [] }));
    if (free >= PMr.ENRICH_ADD_NODE_PER_ROUND) return { room: 0, reason: "not-needed", probe: null, protectPaths };
    const r = require(path.join(__dirname, "map-rotation.js")).rotationRoomFor(repo, o.ws || repo, st.topo, { protect: { paths: protectPaths }, head: st && st.srcHead ? st.srcHead : null });
    return { room: r.room, reason: r.reason, probe: r.probe, protectPaths };
  } catch { return { room: 0, reason: "error", probe: null, protectPaths }; }
}
// 적용 직전 교체의 보호 경로 — 이번 실행의 바뀐 파일(있으면) ∪ 이 시도가 실제로 보낸 발췌 파일(excerptSent — 재개에도 남는 시도 기록) ∪ 같은 답의 새 칸 앵커.
// 재개(applying 이어받기)는 바뀐 파일을 넘겨받지 않으므로 시도 기록만으로도 '같은 답에서 막 넣은 칸'이 보호된다(구현 검증 1판 blocker).
function applyProtectPaths(st, a, items) {
  const s = new Set();
  if (st && Array.isArray(st.changed)) for (const p of st.changed) s.add(fileNodePathKey(p));
  for (const e of (a && Array.isArray(a.excerptSent) ? a.excerptSent : [])) if (e && typeof e.path === "string") s.add(fileNodePathKey(e.path));
  for (const it of items || []) {
    if (!it || it.op !== "add_node") continue;
    const an = it.payload && it.payload.node && Array.isArray(it.payload.node.anchors) ? it.payload.node.anchors : [];
    for (const x of an) if (x && typeof x.path === "string") s.add(fileNodePathKey(x.path));
  }
  return [...s];
}
// 같은 답이 가리키는 칸(targetId·간선 양 끝) — 적용 직전 교체가 이 칸들을 내보내지 않게(응답 검사의 칸 수 판독과 같은 규칙)
function itemRefIds(items) {
  const s = new Set();
  for (const it of items || []) {
    if (!it) continue;
    if (typeof it.targetId === "string") s.add(it.targetId);
    const e9 = it.payload && it.payload.edge;
    if (e9) { if (typeof e9.from === "string") s.add(e9.from); if (typeof e9.to === "string") s.add(e9.to); }
  }
  return s;
}
function runAttempt(repo, o, env, st, provider) {
  const { log, park } = env;
  const nowIso = () => new Date().toISOString();
  // 동의 재대조(유료 호출 '직전' — 철회 TOCTOU. self는 selfAuto 재확인)
  const c2 = readEnrichConsent(repo);
  const g2 = findGrant(c2, o.ws, o.slot);
  const consentOk = provider === "self" ? !!(g2 && g2.selfAuto) : !!(g2 && g2.paidMode === o.mode);
  if (c2.st !== "ok" || !consentOk) return park((j) => j && { ...j, phase: "parked", parkedReason: "consent-stale", finishedAt: nowIso() }, "consent-stale", { provider, jobKey: st.jobKey });
  const adapter = (o.adapters || {})[provider];
  if (typeof adapter !== "function") return park((j) => j && { ...j, phase: "parked", parkedReason: "adapter-missing:" + provider, finishedAt: nowIso() }, "adapter-missing", { provider, jobKey: st.jobKey });
  // 호출 직전 최종 관문(수동 '다시 시도'로 재개된 job까지 커버): 답이 원천 불가능한 입력이면 과금
  // 호출 없이 정확한 사유로 세워 둔다 — 코드 변경이 오면 위 parked 자기치유가 사람 없이 재개한다.
  const baseRef9 = excerptBaseRefFor(repo, env.queue, { head: st.srcHead }); // 묶음 2: 발췌 창 기준점(관문·스냅샷·프롬프트·재검사·변환이 같은 커밋 id — 별칭 없음·시도에 영속)
  const cfg9 = excerptCfgFor(o.ws, o.slot); // 묶음 3: 발췌 범위 옵션 — o 는 새 작업이면 호출자, 재개면 작업에 동결된 주체(resumeJob 이 o.ws/o.slot 을 configWs/slot 으로 바꿔 넘긴다 · ab-1)
  if (!answerableInput(repo, st.topo, st.changed, { baseRef: baseRef9, cfg: cfg9, sel: st.sel })) return park((j) => j && { ...j, phase: "parked", parkedReason: "input-doc-only", finishedAt: nowIso() }, "input-doc-only", { provider, jobKey: st.jobKey });
  // [2단계 묶음 1-나 · 3-1] 담당이 일시 거절 중(다시 시도 시각 전)이면 부르지 않고 필요를 그대로 둔다 — 시도 기록을 만들기 전이라 작업은 '열림'인 채로 남고,
  // 다음 실행이 같은 자리(resumeJob 시도 없음 갈래)에서 다시 판단한다. 보류·실패로 세지 않음(한도 중 실패 수 쌓기 없음 · 기다림 시계·멈춤 경보 무영향).
  const pg9 = env.humanRetry ? null : enrichProviderGate(o, provider); // [2026-12-20 ⑤ 검증 1회차 blocker] 사람이 누른 다시 시도로 연 실행은 담당 대기를 기다리지 않는다(설계 1-나-1 '사람 다시 시도는 막지 않음')
  if (pg9 && pg9.wait) {
    log({ route: provider, reason: "provider-waiting", outcome: "wait", provider, jobKey: st.jobKey, nextTryAt: pg9.nextTryAt || null });
    return { outcome: "noop", reason: "provider-waiting", provider, nextTryAt: pg9.nextTryAt || null };
  }
  // attempt 생성(phase running — 호출 '전' 기록: uncertain-call 감사 재료)
  let attemptId = -1;
  // 묶음 4(사용자 결정 D4 B · D4-2 ㄱ): 새 시도 바로 앞 시도(attempts 의 마지막 원소)가 답 거부 단계로 실패했으면 그 기계 분류 요약을 이번 호출에
  // 동봉한다 — 어느 경로(유료 담당 자동 재시도·기본형 재개 재호출·사용자 '다시 시도')로 왔든 같은 장부 사실을 본다(retryFrom 은 보지 않는다).
  // 요약은 시도 생성과 같은 잠금 안(같은 j)에서 계산해 '바로 앞'이 정확히 attempts[attemptId-1] 이다. 편집 중 충돌 항목은 요약에서 빠진다.
  let prior9 = null;
  const mk = fencedUpdateEnrichJob(repo, env.fence, (j) => {
    if (!j || j.phase !== "open") return null;
    attemptId = j.attempts.length;
    prior9 = EC.priorRejectionFor(j.attempts);
    return { ...j, attempts: [...j.attempts, { attemptId, provider, consentGen: g2.gen, phase: "running", startedAt: nowIso(), ...(st.srcFp ? { sourceFp: st.srcFp } : {}), excerptBase: baseRef9, excerptCfg: { files: cfg9.files, charsPerFile: cfg9.charsPerFile }, ...(prior9 ? { priorAttached: true } : {}) }] }; // excerptBase: 발송 시점 발췌 기준 커밋(null=첫머리 판독) · excerptCfg: 발송 시점 발췌 범위(묶음 3) — 변환 재검사가 이 값들을 쓴다(확인 검증 2판 blocker) · priorAttached: 지난 답의 제외 이유를 붙여 물었다는 표식(묶음 4)
  });
  if (!mk.ok || attemptId < 0) return park(null, "attempt-write");
  // provider 호출(주입 어댑터 — 실 LLM 배선은 3b-2)
  // 호출 전 발췌 파일 지문(보강 후속 묶음): 답을 기다리는 사이 인용 파일이 바뀌면 '담당 잘못'이 아니라
  // '편집 중 충돌'이다 — 대조 실패 뒤 이 지문과 비교해 fileChanged 로 구분한다.
  const preSha = new Map();
  const preBody = new Map(); // 호출 직전의 발송 발췌 본문(같은 판독 규칙) — 인용 결속·인용 측정은 응답 뒤 파일이 아니라 이 스냅샷과 대조한다(검증 1판 blocker: 호출 중 편집이 경계를 옮기면 발송 당시와 반대로 기록됐다)
  const preLabel = new Map(); // 발췌 위치 표기(묶음 2 — 프롬프트 제목·제외 사유에 같이 실림)
  let EPx = null;
  try { EPx = require(path.join(__dirname, "enrich-providers.js")); for (const f of EPx.excerptFilesFor(st.topo, st.changed, cfg9, st.sel)) { try { preSha.set(f, crypto.createHash("sha1").update(fs.readFileSync(path.join(repo, f))).digest("hex")); } catch { preSha.set(f, null); } try { const rb = EPx.excerptBodyFor(repo, f, { baseRef: baseRef9, charsMax: cfg9.charsPerFile }); preBody.set(f, rb && rb.ok ? rb.body : null); preLabel.set(f, rb && rb.ok ? String(rb.label || "") : ""); } catch { preBody.set(f, null); preLabel.set(f, ""); } } } catch { /* 지문 없음=fileChanged 판정 불가(false) */ }
  let call;
  const jobForUsage = mk.job || (readEnrichJob(repo).job || null);
  const usageContext = env.p10 ? env.p10.usage(st.jobKey, jobRunIdOf(jobForUsage)) : null;
  const room9 = rotationRoomForAttempt(repo, o, st, [...preSha.keys()]); // 묶음 3-가: 교체로 비울 수 있는 칸(요청문·응답 검사 같은 재료 · 보낼 발췌 파일도 보호)
  // excerptBodies: 호출 직전 스냅샷 — 프롬프트 조립과 인용 측정이 '같은' 발췌 본문을 소비한다(확인 검증 blocker: 두 판독 사이의 저장이 측정을 뒤집었다)
  try { call = adapter({ repo, ws: (jobForUsage && typeof jobForUsage.configWs === "string" && jobForUsage.configWs) || null, topo: st.topo, changed: st.changed, provider, usageContext, excerptBodies: preBody, excerptLabels: preLabel, excerptBaseRef: baseRef9, excerptCfg: cfg9, excerptSel: st.sel, rotation: { enabled: room9.room > 0, room: room9.room }, priorRejection: prior9 }); } // priorRejection: 지난 답 거부 요약(묶음 4 · null=없음) · rotation: 교체로 비울 수 있는 칸(묶음 3-가)
  catch (e) { call = { ok: false, detail: "adapter-threw: " + String(e && e.message) }; }
  // provider 반환 직후 소유 재검증(7차 ab-6 변형): 호출 동안 오탈취가 일어나 새 소유자가 이 running
  // 시도를 uncertain-call로 park했다면, 아래 실패·결과 기록이 그 장부를 덮어써 '자동 재시도 대상 밖의
  // 불일치'(parked job+applying attempt)를 만든다 — 상실 시 아무것도 기록하지 않고 물러난다(busy).
  if (env.fence && !env.fence()) return { outcome: "busy", reason: "run-lock-lost" };
  if (!call || call.ok !== true) {
    const failureReason = call && call.failureKind === "result-invalid" ? "provider-result-invalid" : "provider-call-failed";
    // 어댑터가 '답은 왔는데 형태가 아니다'로 알려주면 응답 단계, 그 밖은 호출 단계로 남긴다.
    const fx0 = call && call.failureKind === "result-invalid"
      ? { failureStage: "response", failureCode: "parse-invalid" }
      : { failureStage: "call", failureCode: call && call.failureKind === "call-timeout" ? "call-timeout" : "process-failed" }; // [묶음 C §8-5] 시간 초과는 따로(자동 재시도 1회 대상)
    // 소유 재검증을 '잠금 보유 중'(mutator 안)에서 수행(8차 ab-6 변형): 사전 fence~RMW 사이의 오탈취는
    // 새 소유자의 park(같은 job-lock 경유)와 직렬화되지 않아 덮어쓰기 창이 남는다. 잠금 안 재검증이면
    // park가 선행한 경우 반드시 상실이 관측되고(무기록 물러남), 잠금 중 획득만 된 경우의 기록은 아직
    // park 전이라 무해(이후 소유자가 failed/applying을 정상 재개). null 반환=unchanged=미기록.
    const w0 = fencedUpdateEnrichJob(repo, env.fence, (j) => {
      return j && { ...j, attempts: j.attempts.map((a) => a.attemptId === attemptId ? { ...a, phase: "failed", failReason: String((call && call.detail) || "adapter-failed").slice(0, 200), ...fx0, finishedAt: nowIso() } : a) };
    });
    if (w0.fenceLost) return { outcome: "busy", reason: "run-lock-lost" };
    if (!w0.ok) return park(null, "attempt-write:" + w0.reason, { provider, jobKey: st.jobKey });
    log({ route: provider, reason: failureReason, outcome: "error", provider, jobKey: st.jobKey, consentGen: g2.gen, prior: !!prior9 });
    return { outcome: "provider-failed", provider, _p10Reason: failureReason };
  }
  // results 검증(strict — 실패 분류 3종은 provider 실패 플래그)+근거 실증(3b 1차 blocker④ ab-3:
  // quote가 실제 파일 내용에 존재하는지 대조 — 허위 인용으로 생성된 의미 변경이 P2 관문을 통과하는 경로 차단)
  // 1단계 관문 — 항목 단위(결정 D-2026-09-18-enrich-item-gate): 결함 항목만 사유와 함께 제외하고 정상 항목은 적용 단계로.
  // 근거 실증(3b 1차 blocker④ ab-3: quote 가 실제 파일 내용에 존재하는지 대조)은 항목마다 그대로다 — 허위 인용 항목은
  // 반드시 제외된다. 전부 제외됐을 때만 종전처럼 시도 실패(담당 실패)로 기록한다.
  let vr = validateEnrichResult(call.result, st.topo, { repo, changed: st.changed, baseRef: baseRef9, excerptCfg: cfg9, excerptSel: st.sel, rotationProbe: room9.probe ? { probe: room9.probe, protectPaths: room9.protectPaths } : null }, { perItem: true }); // add_node 앵커 재검사·발췌 집합도 같은 창·범위 판독
  const drops = Array.isArray(vr.dropped) ? vr.dropped.slice() : [];
  const acceptedItems = [];
  const acceptedSrc = []; // acceptedItems[k] 의 원래 응답 색인(변환 단계 제외 기록이 이 색인을 쓴다)
  let firstEv = null; // 전부 제외 시 실패 기록용 첫 근거 실패
  if (vr.ok) {
    vr.items.forEach((it, k) => {
      const index = Array.isArray(vr.acceptedIdx) ? vr.acceptedIdx[k] : k;
      const cites = [...(it.evidence || []), ...((it.claims || []).map((c) => ({ file: c.file, quote: c.quote })))];
      let bad = null;
      for (const cv of cites) {
        let body = null;
        try { body = fs.readFileSync(path.join(repo, cv.file), "utf8"); } catch { body = null; }
        // 파일을 못 읽은 것과 인용이 안 맞는 것은 사용자가 할 일이 다르다 — 두 코드로 나눈다(설계 상의 결론).
        if (body === null) { bad = { code: "evidence-unreadable", file: cv.file, reason: "evidence-unreadable: " + cv.file + " 판독 불가" }; break; }
        if (!quoteInFile(body, cv.quote)) { // 원문 그대로 또는 줄 끝만 다름(D-2026-11-01-enrich-quote-line-ends)
          let nowSha = null; try { nowSha = crypto.createHash("sha1").update(fs.readFileSync(path.join(repo, cv.file))).digest("hex"); } catch { nowSha = null; }
          const fileChanged = preSha.has(cv.file) && preSha.get(cv.file) !== null && preSha.get(cv.file) !== nowSha;
          const sensitive = !!(EPx && typeof EPx.isSensitiveEnrichPath === "function" && EPx.isSensitiveEnrichPath(cv.file));
          const detail = evidenceMismatchDetail(body, cv.quote, { fileChanged, sensitive, excerptMax: EPx ? EPx.FILE_EXCERPT_MAX : undefined, excerptBody: preBody.has(cv.file) ? preBody.get(cv.file) : undefined }); // 위치 진단=발송 스냅샷 기준(검증 1판 보완)
          bad = { code: "evidence-mismatch", file: cv.file, detail, reason: "evidence-mismatch: " + cv.file + " 인용 불일치" }; break;
        }
        // [묶음 2 · 사용자 결정 D1] 인용 결속 — 파일에는 있어도 '보낸 발췌 안'의 원문이어야 근거로 인정한다(보내지 않은 파일 포함 제외).
        // 담당은 보낸 발췌 밖을 읽을 통로가 없으므로 그 인용은 우연 일치거나 지어낸 것이다. 스냅샷(preBody)=실제 발송 본문(같은 판독).
        if (EPx && !(preSha.has(cv.file) && quoteInExcerpt(preBody.get(cv.file), cv.quote))) {
          const sentF = preSha.has(cv.file);
          bad = { code: "evidence-outside-excerpt", file: cv.file, detail: { kind: "evidence-outside", sent: sentF, quoteHead: String(cv.quote || "").slice(0, 120), excerpt: String(preLabel.get(cv.file) || "").slice(0, 120) }, reason: "evidence-outside-excerpt: " + cv.file + (sentF ? " 보낸 발췌 범위 밖 인용" : " 보내지 않은 파일 인용") }; break;
        }
      }
      if (bad) { drops.push({ index, op: String(it.op || "?").slice(0, 40), stage: "evidence", reason: bad.reason.slice(0, 200), ...(bad.detail ? { detail: bad.detail } : {}) }); if (!firstEv) firstEv = bad; return; }
      acceptedItems.push(fillExpectFromSnapshot(it, st.topo)); acceptedSrc.push(index);
    });
    const origN9 = call && call.result && Array.isArray(call.result.items) ? call.result.items.length : 0; // 2026-10-25(§2-1): 처음부터 빈 답=제안 없음(정상 — 결과 0건으로 완료 경로) · 항목이 있었는데 전부 제외=종전처럼 실패
    if (!acceptedItems.length && origN9 > 0) vr = { ok: false, kind: "evidence", code: firstEv ? firstEv.code : "evidence-mismatch", file: firstEv ? firstEv.file : undefined, ...(firstEv && firstEv.detail ? { detail: firstEv.detail } : {}), errors: ["근거 실패: 모든 항목 제외(" + drops.length + "건)"] };
  }
  // 검증 대조(파일 판독) 동안에도 같은 창이 열린다 — 실패 기록(w1)·결과 영속(wR) 직전 재검증(7차 ab-6 변형).
  if (env.fence && !env.fence()) return { outcome: "busy", reason: "run-lock-lost" };
  if (!vr.ok) {
    const fx1 = vr.kind === "evidence"
      ? { failureStage: "validation", failureCode: vr.code || "evidence-mismatch", ...safeFailureFile(vr.file), ...(vr.detail && (vr.detail.kind === "evidence-mismatch" || vr.detail.kind === "evidence-outside") ? { failureDetail: vr.detail } : {}) }
      : { failureStage: "validation", failureCode: "schema-invalid", ...(vr && vr.detail && vr.detail.kind === "file-cap" ? { failureDetail: { kind: "file-cap", have: Number(vr.detail.have), cap: Number(vr.detail.cap), active: Number(vr.detail.active) } } : {}) }; // [§B2 (4)] 상한 사유 구조 보존
    // 쓰기 결과를 확인한다(2차 blocker④: 실패 기록이 거부되면 시도가 running으로 남아, 다음 재개가
    // 이를 '호출 여부 불확실'로 해석해 완료된 결과 거부가 uncertain-call로 변질됐다).
    const w1 = fencedUpdateEnrichJob(repo, env.fence, (j) => {
      return j && { ...j, attempts: j.attempts.map((a) => a.attemptId === attemptId ? { ...a, phase: "failed", failReason: (vr.kind + ": " + (vr.errors[0] || "")).slice(0, 200), ...fx1, ...(drops.length ? { droppedItems: drops } : {}), finishedAt: nowIso() } : a) };
    });
    if (w1.fenceLost) return { outcome: "busy", reason: "run-lock-lost" };
    if (!w1.ok) return park(null, "attempt-write:" + w1.reason, { provider, jobKey: st.jobKey });
    log({ route: provider, reason: "result-" + vr.kind, outcome: "error", provider, jobKey: st.jobKey, consentGen: g2.gen, dropped: drops.length, prior: !!prior9 });
    return { outcome: "provider-failed", provider, _p10Reason: "provider-result-invalid", _sourceChanged: drops.some((d) => d.detail && d.detail.kind === "evidence-mismatch" && d.detail.fileChanged === true) };
  }
  if (!acceptedItems.length) log({ route: provider, reason: "no-proposal", outcome: "settled", provider, jobKey: st.jobKey, consentGen: g2.gen, prior: !!prior9 }); // 빈 답=이번 호출 제안 없음(§2-1) — 결과 0건으로 완료 경로
  if (drops.length) log({ route: provider, reason: "items-screened", outcome: "partial", provider, jobKey: st.jobKey, consentGen: g2.gen, accepted: acceptedItems.length, dropped: drops.length, prior: !!prior9 });
  // results 영속(수신 즉시 — 이후 재개는 provider 재호출 0) — 정상 항목만·제외 항목은 사유와 함께 별도 기록
  const citation9 = citationSummaryFor(acceptedItems, [...preSha.keys()], (f) => (preBody.has(f) ? preBody.get(f) : null)); // 관찰 전용(묶음 1) — 발송 시점 스냅샷 대조
  const wR = fencedUpdateEnrichJob(repo, env.fence, (j) => {
    return j && { ...j, attempts: j.attempts.map((a) => a.attemptId === attemptId ? { ...a, phase: "applying", results: { schema: "enrich-result-v1", items: acceptedItems }, sourceIdx: acceptedSrc, citation: citation9, ...(drops.length ? { droppedItems: drops } : {}), ...(st.srcFp ? { sourceFp: st.srcFp } : {}), excerptSent: [...preSha.entries()].slice(0, 20).map(([p9, h9]) => ({ path: String(p9), fp: h9 || "gone" })), cursor: { nextIndex: 0, rev: 0, appliedPatchIds: [] } } : a) };
  }); // 호출 시점 지문 영속(5차 blocker — 재개 done의 도장 정본)
  if (wR.fenceLost) return { outcome: "busy", reason: "run-lock-lost" };
  if (!wR.ok) return park(null, "results-write:" + wR.reason, { provider, jobKey: st.jobKey });
  return applyItems(repo, o, env, st, attemptId);
}

// item별 순차 변환·적용(cursor 전이 ⓐⓑ — 설계 v10·3b 2차 재작업). 핵심 계약:
// - currentPatch 존재(super 부재)=재변환 없이 '저장본 재투입'(propose 멱등 — 같은 patchId 다른 opHash 충돌 소멸).
// - super 존재=전이 재개: expire 확인(idempotent) 후 '재변환+rev=toRev+super 소거'를 한 원자 기록으로(ⓒ) —
//   전이 중 rev는 구 값+super.toRev==rev+1이라 strict 불변식과 정합(2차 blocker①).
// - 변환 직전 인용 파일을 한 번 읽어 quote 확인과 해시 결속을 '같은 판독'으로(2차 blocker② TOCTOU).
// - reject·N-I 종결은 nextIndex만 전진(appliedPatchIds 미추가 — 적용 도장 분리·2차 blocker④).
// - 범위 밖 Verifier 인용=cursor.evExtra에 파일 추가 후 rev 전진 규약으로 재제안·재해소 정확 1회(2차 blocker⑤).
function applyItems(repo, o, env, st, attemptId) {
  const { MP, PM, log, park } = env;
  const nowIso = () => new Date().toISOString();
  let retries = 0;
  // 일시 실패 한 번 — 5번까지는 기다렸다 다시(null), 넘으면 멈춤. later=작업을 보류로 저장하지 않고 이번 실행만 멈춰 다음 실행이 이어 가는 종류의 사유 코드.
  const again = (jobKey, why, later, noWait) => {
    retries++;
    if (retries <= 5) { if (!noWait) pauseSync(retryPauseMs(retries, o)); return null; } // 같은 초의 재시도는 같은 잠금을 만난다(보강 후속 묶음)
    const last = shortWhy(why), extra = { jobKey, ...(last ? { detail: last } : {}) };
    if (later) return park(null, later, extra);
    return park((jj) => jj && { ...jj, phase: "parked", parkedReason: "retry-exhausted" + (last ? ":" + last : ""), finishedAt: nowIso() }, "retry-exhausted", extra); // [4-가-2 ⑤] 마지막 실패 문구를 사유 뒤에(새 칸을 만들지 않음 — 다시 불러오지 않은 창의 옛 판이 작업 기록을 손상으로 읽지 않게)
  };
  // 적용이 활성 수정 기록에 막힘 — 정리하고 이어 간다. 정리됨=바로 다시 · 일시=기다렸다 다시(다 쓰면 이번 실행만 멈춤) · 실제 충돌=시작 관문과 같은 멈춤(pipeline-wal)
  const againAfterWal = (jobKey, why) => {
    const sw = settleWalNow(repo, env);
    if (sw.st === "conflict") return park(null, "pipeline-wal", { jobKey });
    return again(jobKey, sw.st === "transient" ? whyOf("wal", sw.code, sw.reason) : why, sw.st === "transient" ? sw.code : null, sw.st === "clear");
  };
  for (;;) {
    if (env.fence && !env.fence()) return { outcome: "busy", reason: "run-lock-lost" }; // 소유 fence(2차 blocker⑧)
    const jr = readEnrichJob(repo);
    if (jr.st !== "ok") return park(null, "job-damaged-mid");
    const j = jr.job;
    const a = j.attempts.find((x) => x.attemptId === attemptId);
    if (!a || a.phase !== "applying" || !a.results || !a.cursor) return park(null, "attempt-state");
    const items = a.results.items;
    if (a.cursor.nextIndex >= items.length) { // 전 item 종결 → attempt done·job done(+수렴용 sourceFp)
      // 변환 단계에서 '전부' 제외됐고 적용 0이면 답 전체가 쓸모없던 것 — 종전처럼 시도 실패로 기록(자동 재시도 대상 유지).
      // [재변환 상한 제외] 상한 제외(rev-exhausted — 근거 파일이 작업 중 계속 바뀜)는 답의 결함이 아니므로 '전부 제외=답 실패' 판정에서 뺀다
      // — 그 항목이 처음부터 없던 것처럼: 분자·분모 모두에서 빼서, 남은 항목이 전부 변환 결함으로 빠지고 적용 0이면 종전처럼 답 실패 · 남은 항목이 없으면 작업 끝남
      const isRevD = (d) => d && d.stage === "convert" && /^rev-exhausted: /.test(String(d.reason || ""));
      const revN = (a.droppedItems || []).filter(isRevD).length;
      const dropsC = (a.droppedItems || []).filter((d) => d && d.stage === "convert" && !isRevD(d));
      if (items.length - revN > 0 && dropsC.length === items.length - revN && a.cursor.appliedPatchIds.length === 0) {
        const lastD = dropsC[dropsC.length - 1]; const evD = /^evidence-/.test(String(lastD.reason || ""));
        return failAttempt(repo, env, attemptId, { kind: evD ? "evidence" : "schema", ...(evD ? { code: String(lastD.reason).split(":")[0] } : {}), errors: [String(lastD.reason || "")] }, a.provider);
      }
      // 5차 blocker(f-7c453391): done 도장은 '호출 시점에 소비한' 지문만 — 신규 경로=st.srcFp·재개=attempt에
      // 영속된 sourceFp. 사후 재계산은 금지(결과 영속→사망→소스 변경→재개 완료가 변경 후 지문을 도장으로
      // 찍어 실제 변경의 보강을 영구 생략하는 경로). 둘 다 없으면 미기록=다음 실행 허용(보수).
      const srcFp = (st && st.srcFp) ? st.srcFp : (a.sourceFp || null);
      const applied = a.cursor.appliedPatchIds.length;
      const skipped = items.length - applied; // reject·N-I·intent 보존 등 비적용 종결(도장 분리 — 2차 blocker④)
      const ds9 = deferredSummary(repo, j.mapId);
      const runId9 = jobRunIdOf(j);
      const awaitingVerification = ds9.st === "ok" ? ds9.records.filter((x) => x.jobKey === j.jobKey && runId9 && x.jobRunId === runId9).length : null;
      const rejected = (a.resolutions || []).filter((x) => x.verdict === "reject").length;
      const undecided = ds9.st === "ok" ? undecidedOf(ds9.undecidedRecords, j.jobKey, runId9) : 0; // 판단할 수 없어 넣지 않고 닫은 항목 — 조사 대기 아님
      const investigationPending = awaitingVerification === null ? null : Math.max(0, skipped - awaitingVerification - rejected - undecided - inResultDropCount(a)); // 적용 단계에 빠진 항목은 조사 대기 아님
      // 묶음 2(설계 §3-4): 끝까지 성공한 시도의 보낸 목록을 '보냄'으로 확정 — 완료 기록 '직전'(실패 시도는 여기 닿지 않음 · 반복 안전 · 실패해도 완료는 진행: 보낸 파일이 미처리에 남아 한 번 더 보내질 뿐)
      try { commitCarry(repo, j.mapId, a.excerptSent, log); } catch { /* 비용 쪽 — 완료 진행 */ }
      const wD = fencedUpdateEnrichJob(repo, env.fence, (jj) => jj && { ...jj, phase: "done", finishedAt: nowIso(), ...(srcFp ? { sourceFp: srcFp } : {}), attempts: jj.attempts.map((x) => x.attemptId === attemptId ? { ...x, phase: "done", finishedAt: nowIso(), cursor: { nextIndex: x.cursor.nextIndex, rev: 0, appliedPatchIds: x.cursor.appliedPatchIds } } : x) });
      if (!wD.ok) return park(null, "done-write:" + wD.reason);
      // 소화 기준점 갱신(기준점 교체 — done 도장과 함께): 이 완주가 소화한 커밋을 기록해 다음 라운드가
      // '그 이후의 커밋 변경'을 입력으로 받게 한다(historyless 등 캡처 부재=미기록·무해).
      // ⚠ 완료 시점 HEAD 재판독 금지(검증 blocker): 기준점은 '입력을 계산한 시점'의 커밋(st.srcHead)에만
      // 결속한다 — 실행 중 생긴 커밋이 발췌 없이 소화 처리되는 시간 창 차단. 캡처 없는 재개(사망 복구
      // 등)는 미기록=기존 기준점 유지(다음 라운드가 다시 먹는다 — 과다 포함이 안전 방향).
      if (st && st.srcHead && st.factsOk === true) writeConsumedBaseline(repo, st.srcHead, j.mapId); // [§B2] 사실 전이가 다 붙은 실행(factsOk===true)에서만 전진 — 값이 없으면(복구 경로 누락 등) 전진하지 않는다(fail-closed)
      else if (st && st.srcHead) log({ route: "fact-transition", reason: "baseline-held", outcome: "kept-baseline", jobKey: j.jobKey });
      // 멈춤을 알렸으면 풀림도 알려야 한다 — 완주 시 그 프로젝트의 '멈춤' 경보를 해소(대체)한다.
      // 완주의 경보 정리는 runEnrich 가 이 반환 직후 부르는 settleEnrichStop(멈춤 기록 잠금 안 · 칸별 — 이 실행 이름표는 두 칸, 작업에 적힌 다른 작업 폴더는 작업 단계 칸만)이 맡는다.
      // 여기서 칸 구분 없이 닫으면 다른 작업 폴더의 새 시작 단계 경보까지 닫았다(구현 검증 8판 f-ad4286b6). // 저장소 기준(검증 1판 blocker f-83cb2d17 — 같은 작업 폴더의 다른 저장소 경보는 남김)
      log({ route: a.provider, reason: applied > 0 ? "enriched" : "settled-no-apply", outcome: applied > 0 ? "applied" : "settled", provider: a.provider, jobKey: j.jobKey, consentGen: a.consentGen, awaitingVerification, rejected, ...(undecided ? { undecided } : {}), investigationPending });
      return { outcome: applied > 0 ? "applied" : "settled", jobKey: j.jobKey, applied, skipped, awaitingVerification, rejected, undecided, investigationPending };
    }
    const i = a.cursor.nextIndex;
    const item = items[i];
    let patch = null;
    if (a.cursor.super) {
      // super 전이 재개(ⓑ~ⓒ): expire 확인(멱등) → 재변환(rev=toRev)+rev 전진+super 소거를 한 원자 기록(ⓒ)
      const sup = a.cursor.super;
      let ex = MP.expirePendingPatch(repo, j.mapId, sup.fromPatchId, sup.fromOpHash);
      if (ex.reason === "busy") { // [4-가-2 ③] 옛 번호가 선점됨 — 거두고 예약대로. 적용을 마친 선점이면 적용 완료로 · 살아 있는 주인이나 모름이면 이번 실행만 멈춤 · 실제 충돌이면 작업 보류(사람 몫)
        const sc = settleClaimNow(repo, env, j.mapId, sup.fromPatchId, "super");
        if (sc.st === "wal-active") { const stop = againAfterWal(j.jobKey, whyOf("claim", "wal-active", sc.reason)); if (stop) return stop; continue; }
        if (sc.st === "transient") return park(null, sc.code, { jobKey: j.jobKey });
        if (sc.st === "conflict") return park((jj) => jj && { ...jj, phase: "parked", parkedReason: "unknown-outcome:" + sc.code, finishedAt: nowIso() }, "unknown-outcome:" + sc.code, { jobKey: j.jobKey });
        if (sc.st === "applied") ex = { ok: false, reason: "already-applied" };
        else if (sc.st === "released") ex = MP.expirePendingPatch(repo, j.mapId, sup.fromPatchId, sup.fromOpHash); // 풀렸으니 예약대로 만료 · 그 밖(살아 있는 주인 · 그새 상태가 바뀜)은 아래에서 expire-busy — 이번 실행만 멈춤
      }
      if (ex.reason === "lock") { const stop = again(j.jobKey, whyOf("expire", "lock", ex.error)); if (stop) return stop; continue; }
      const selfApplied = ex.reason === "already-applied"; // 그새 옛 번호가 적용 완료 — 아래에서 다른 번호까지 맞춘 뒤 적용 보충(ⓑ)+super 소거(7회차: 여기서 바로 넘어가면 같은 자리의 다른 번호 행이 열린 채 남음)
      if (!selfApplied && !(ex.ok || ex.reason === "idempotent" || ex.reason === "expired" || (ex.reason === "conflict" && /부재/.test(ex.error || "")))) return park(null, "expire-" + ex.reason);
      // [구현 검증 4회차] 작업 진행 자리는 옛 제안 번호(fromPatchId) 하나만 안다. 재변환 대기를 적은 직후 강제 종료되면 다음 실행 시작 단계(retryDeferredResolutions)가
      // 같은 항목을 새 번호로 다시 만들고(재기반 · 확인 대기 행이 새 번호로 옮겨 감) 사람의 '확인 대기 다시 시도'가 그것을 적용할 수도 있다 — 그 제안은 진행 자리가 모른다.
      // 그래서 재변환(어느 세대든)·상한 제외 전에 같은 항목 자리의 다른 번호 제안을 맞춘다: 이미 적용됐으면 적용으로 채우고 다음 항목(다시 만들지도 빼지도 않음) ·
      // 아직 적용되지 않았으면 ① 그 확인 대기 행을 먼저 낡음으로 닫고 ② 그 제안을 만료한다(따로 노는 제안·확인 대기를 남기지 않음).
      // [구현 검증 5회차] 순서=행 먼저: 행이 닫히면 그 제안은 어느 길로도 다시 적용되지 않는다(확인 대기 처리는 열린 행만 봄). 만료 먼저면 행 쓰기가 실패했을 때 다음 실행 시작 단계가
      // '대체됨' 만료를 '기각'으로 닫는다. 대상=열린 행 + 이미 낡음으로 닫힌 행(연달아 재기반된 가운데 번호는 행만 닫히고 제안이 열린 채 남을 수 있음 · 이미 만료면 반복 안전).
      // 끝난 프로그램의 선점이 남은 다른 번호는 거둔 뒤 만료한다(4-가-2 ③). 살아 있는 주인의 선점 · 실제 충돌처럼 그래도 만료가 안 되는 경우는 이 항목 진행을 막지 않는다 — 행이 닫혀 있어 지도에는 영향이 없다.
      const sibRows = itemDeferredRows(repo, j.jobKey, jobRunIdOf(j), attemptId, i);
      if (sibRows === null) return park(null, "job-write:deferred-damaged");
      const sibs = sibRows.filter((r) => r.patchId !== sup.fromPatchId);
      let sibApplied = sibs.find((r) => r.terminalOutcome === "applied") || null, sibLock = false;
      for (const r of sibs.filter((x) => !x.terminalOutcome)) { // 적용으로 닫힌 번호가 따로 있어도 나머지 번호는 닫고 만료를 요청(6회차 — 가운데 번호가 열린 채 남지 않게)
        if (DEFERRED_OPEN.includes(r.phase)) {
          const ssS = settleDeferred(repo, r.patchId, "stale", "cas-stale");
          if (!ssS.ok) return park(null, "job-write:deferred-" + (ssS.reason || "failed")); // 아무것도 바꾸기 전 — 작업은 열린 채, 다음 실행이 이 자리에서 다시
        }
        let exS = MP.expirePendingPatch(repo, j.mapId, r.patchId, r.opHash);
        for (let t9 = 1; t9 <= 2 && !exS.ok && exS.reason === "conflict" && !/부재/.test(exS.error || ""); t9++) { pauseSync(retryPauseMs(t9, o)); exS = MP.expirePendingPatch(repo, j.mapId, r.patchId, r.opHash); } // 일시 판독·쓰기 실패는 두 번 더 — 그래도 안 되면 막지 않음(행은 이미 닫힘)
        // [구현 검증 7회차 · 4-가-2 ③] 선점됨(busy)=적용 전에 끊긴 선점일 수도, 지도·완료 영수증까지 쓴 뒤 제안 종결만 못 쓴 선점일 수도 있다 — 거두기 함수가 가린다(풀렸으면 이어서 만료)
        if (exS.reason === "busy") {
          const sc = settleClaimNow(repo, env, j.mapId, r.patchId, "sibling");
          if (sc.st === "transient" || sc.st === "wal-active") return park(null, sc.code || "read-uncertain", { jobKey: j.jobKey }); // 적용됐는지 모름 — 다음 실행에서 다시(활성 기록은 그 실행의 시작 관문이 정리)
          if (sc.st === "applied") exS = { ok: false, reason: "already-applied" };
          else if (sc.st === "released" || sc.st === "none") exS = MP.expirePendingPatch(repo, j.mapId, r.patchId, r.opHash);
        }
        if (exS.reason === "lock") { sibLock = whyOf("expire", "lock", exS.error); break; }
        // [8회차] 다시 해 봐도 그 제안을 지금 못 읽거나 못 씀 — 적용됐는지 모르는 채로 그 항목을 끝내지 않는다(이번 실행만 멈춤 · 작업 열린 채 · 다음 실행에서 다시). 영구 불일치(번호 지문 다름 · 모르는 상태)는 종전대로 막지 않음
        if (!exS.ok && exS.reason === "conflict" && /판독 실패\(unreadable\)|쓰기 실패/.test(exS.error || "")) return park(null, "read-uncertain");
        if (exS.reason === "already-applied" && !sibApplied) sibApplied = r;
      }
      if (sibLock) { const stop = again(j.jobKey, sibLock); if (stop) return stop; continue; }
      if (selfApplied || sibApplied) { // 그 항목은 이미 적용됨(옛 번호 또는 다른 번호) — 적용 보충 + super 소거. 넘어가기 전에 그 자리의 행을 모두 닫는다: 적용된 번호의 행=적용 · 나머지 열린 행=낡음(끝난 항목에 확인 대기가 남지 않게)
        const pidS = selfApplied ? sup.fromPatchId : sibApplied.patchId;
        const sa = settleDeferred(repo, pidS, "settled", "settled", "applied"); // 그 번호의 행이 없으면 무동작
        if (!sa.ok) return park(null, "job-write:deferred-" + (sa.reason || "failed"));
        const sr = settleItemDeferred(repo, j.jobKey, jobRunIdOf(j), attemptId, i);
        if (!sr.ok) return park(null, "job-write:deferred-" + (sr.reason || "failed"));
        const wS = fencedUpdateEnrichJob(repo, env.fence, (jj) => jj && { ...jj, attempts: jj.attempts.map((x) => x.attemptId === attemptId ? { ...x, cursor: { nextIndex: x.cursor.nextIndex + 1, rev: 0, appliedPatchIds: x.cursor.appliedPatchIds.includes(pidS) ? x.cursor.appliedPatchIds : [...x.cursor.appliedPatchIds, pidS] } } : x) });
        if (!wS.ok) return park(null, "cursor-write:" + wS.reason);
        retries = 0; continue;
      }
      if (sup.toRev > 2) { // 상한 2(v10 ⑦ — cas-stale 반복) · [사용자 결정 2026-11-27] 작업 전체 보류 대신 이 항목만 제외하고 이어 감(옛 판의 rev-exhausted 보류도 '다시 시도'로 여기서 이어짐)
        // [검증 2·3회차] 이 항목의 모든 세대 확인 대기 행을 지금 낡음으로(다음 실행까지 '확인 대기'로 남지 않게 · 행이 없으면 무동작) — 정리를 못 쓰면 항목을 빼지 않고
        // 이번 실행만 멈춤 없이 끝낸다(작업은 열린 채 — 다음 실행이 이 자리에서 다시: 정리 → 제외)
        const sdV = settleItemDeferred(repo, j.jobKey, jobRunIdOf(j), attemptId, i);
        if (!sdV.ok) return park(null, "job-write:deferred-" + (sdV.reason || "failed"));
        const drV = dropItemAtConvert(repo, env, attemptId, i, item, { ok: false, kind: "stale", errors: ["같은 항목이 세 번 연달아 낡음(근거 파일이 계속 바뀜) — 이번 보강에서 뺌"] }, { job: j, attempt: a, stage: "rev" });
        if (drV) return drV;
        retries = 0; continue;
      }
      const convS = convertItem(repo, env, j, a, item, i, sup.toRev);
      if (!convS.ok && convS.retry) { const stop = again(j.jobKey, whyOf("convert", "read-uncertain", (convS.errors || [])[0])); if (stop) return stop; continue; } // [4-가-1] 기준 조회 불가=일시
      if (!convS.ok) { const drS = dropItemAtConvert(repo, env, attemptId, i, item, convS, { job: j, attempt: a }); if (drS) return drS; retries = 0; continue; } // 항목 단위 제외
      const itemFilesS = new Set([...(item.evidence || []).map((e) => e.file), ...((item.claims || []).map((c) => c.file))]);
      const extraS = [...new Set([...(a.cursor.evExtra || []), ...((convS.patch.evidence || []).map((e) => e.ref).filter((f) => !itemFilesS.has(f)))])];
      const wC = fencedUpdateEnrichJob(repo, env.fence, (jj) => jj && { ...jj, attempts: jj.attempts.map((x) => x.attemptId === attemptId ? { ...x, cursor: { nextIndex: x.cursor.nextIndex, rev: sup.toRev, appliedPatchIds: x.cursor.appliedPatchIds, currentPatch: convS.patch, ...(extraS.length ? { evExtra: extraS } : {}), ...(x.cursor.oosUsed !== undefined ? { oosUsed: x.cursor.oosUsed } : {}) } } : x) });
      if (!wC.ok) return park(null, "cursor-write:" + wC.reason);
      patch = convS.patch;
    } else if (a.cursor.currentPatch) {
      patch = a.cursor.currentPatch; // 저장본 재투입(2차 blocker① — 재변환하면 같은 patchId 다른 opHash 충돌)
    } else {
      const conv = convertItem(repo, env, j, a, item, i, a.cursor.rev);
      if (!conv.ok && conv.retry) { const stop = again(j.jobKey, whyOf("convert", "read-uncertain", (conv.errors || [])[0])); if (stop) return stop; continue; } // [4-가-1] 기준 조회 불가=일시
      if (!conv.ok) { const drN = dropItemAtConvert(repo, env, attemptId, i, item, conv, { job: j, attempt: a }); if (drN) return drN; retries = 0; continue; } // 항목 단위 제외
      const itemFiles = new Set([...(item.evidence || []).map((e) => e.file), ...((item.claims || []).map((c) => c.file))]);
      const extraNow = [...new Set([...(a.cursor.evExtra || []), ...((conv.patch.evidence || []).map((e) => e.ref).filter((f) => !itemFiles.has(f)))])];
      const wA = fencedUpdateEnrichJob(repo, env.fence, (jj) => jj && { ...jj, attempts: jj.attempts.map((x) => x.attemptId === attemptId ? { ...x, cursor: { ...x.cursor, currentPatch: conv.patch, ...(extraNow.length ? { evExtra: extraNow } : {}) } } : x) }); // ⓐ 전이(+사전 결속분 evExtra 영속 — oosUsed는 spread로 보존)
      if (!wA.ok) return park(null, "cursor-write:" + wA.reason);
      patch = conv.patch;
    }
    let topoNow = require(path.join(__dirname, "map-runtime.js")).readTopoExFor(repo);
    if (topoNow.st !== "ok") return park(null, "topology-" + topoNow.st);
    // [§B2 (3)] 교체 — 활성 칸이 상한인데 활성 file add_node 면 먼저 덜 관련된 활성 칸 하나를 정규 패치로 내린다(교체·보상·부분 상태=map-rotation.js).
    // 방출 뒤 이 add_node 는 base 불일치(cas-stale)로 rev 전진 규약을 타 새 topology 로 재변환된다(기존 장치).
    let rot9 = { rotated: false };
    try {
      const MRot9 = require(path.join(__dirname, "map-rotation.js"));
      rot9 = MRot9.rotateBeforeAdd(repo, o.ws || repo, { patch, topo: topoNow.topo, head: st && st.srcHead ? st.srcHead : null, updateJob: (mut) => fencedUpdateEnrichJob(repo, env.fence, mut), log, protect: { ids: itemRefIds(items), paths: applyProtectPaths(st, a, items) } }); // protect: 같은 답이 가리키는 칸·바뀐 파일·이 시도가 보낸 발췌·같은 답의 새 칸 앵커(재개에도 시도 기록으로 유지 — 묶음 3-가)
    } catch (e) { rot9 = { parkReason: "rotation-failed:exception" }; log({ route: "rotation", reason: "exception:" + String(e && e.message || e).slice(0, 60), outcome: "parked" }); }
    if (rot9.parkReason === "rotation-failed:no-candidate") { // 묶음 3-가: 응답 검사 때 센 교체 후보가 적용 시점엔 없음(판독 이후 변화) — 이 새 칸 항목만 상한 단계로 제외하고 계속
      const drR = dropItemAtConvert(repo, env, attemptId, i, item, { ok: false, kind: "cap", errors: ["file 노드 전체 상한 초과(교체 후보 없음 — 적용 시점 재판독)"] }, { job: j, attempt: a, stage: "cap" });
      if (drR) return drR;
      retries = 0; continue;
    }
    if (rot9.parkReason) return park((jj) => jj && { ...jj, phase: "parked", parkedReason: rot9.parkReason, finishedAt: nowIso() }, rot9.parkReason, { jobKey: j.jobKey });
    if (rot9.rotated) { topoNow = require(path.join(__dirname, "map-runtime.js")).readTopoExFor(repo); if (topoNow.st !== "ok") return park(null, "topology-" + topoNow.st); }
    const step = applyOnePatch(repo, o, env, { job: j, attempt: a, attemptId, item, patch, topoNow: topoNow.topo });
    // 정산 재료=작업에 남은 표식(이번 반복에서 방출했든, 앞 반복의 일시 재시도 뒤 이어진 것이든) — 확인 검증 blocker: 다음 반복은 활성 59라 rot9 만 보면 표식이 남는다.
    const pendingRot9 = rot9.rotated ? { victimId: rot9.victimId, head: rot9.head, path: rot9.victimPath } : (j.rotationPartial && j.rotationPartial.victimId ? { victimId: j.rotationPartial.victimId, head: j.rotationPartial.head, path: null } : null);
    if (pendingRot9) { // 교체 완료 조건=방출·추가 둘 다 적용. 추가가 거부·보류면 즉시 보상(되돌림), 보상 실패=rotation-partial(다음 실행 시작이 재시도).
      const MRotP = require(path.join(__dirname, "map-rotation.js"));
      const act9 = MRotP.settleRotation(step, pendingRot9);
      if (act9 === "clear") {
        const wc = fencedUpdateEnrichJob(repo, env.fence, (jj) => jj && { ...jj, rotationPartial: null });
        if (!wc.ok) return park(null, "cursor-write:" + wc.reason);
        log({ route: "rotation", reason: "completed", outcome: "applied", detail: pendingRot9.path || pendingRot9.victimId });
      } else if (act9 === "compensate") {
        const comp = MRotP.rotationCompensate(repo, pendingRot9.victimId, pendingRot9.head);
        if (comp.ok) {
          const wc = fencedUpdateEnrichJob(repo, env.fence, (jj) => jj && { ...jj, rotationPartial: null });
          if (!wc.ok) return park(null, "cursor-write:" + wc.reason);
          log({ route: "rotation", reason: comp.noop ? "settled" : "reverted", outcome: "reverted", detail: pendingRot9.path || pendingRot9.victimId });
        } else {
          log({ route: "rotation", reason: "rotation-partial", outcome: "partial", detail: String(comp.error || comp.stage || "") });
          if (!step.parkReason) return park((jj) => jj && { ...jj, phase: "parked", parkedReason: "rotation-partial", finishedAt: nowIso() }, "rotation-partial", { jobKey: j.jobKey });
        }
      } // retry·revUp=일시 — 부분 상태 표식은 유지(적용되면 지움·안 되면 다음 실행 시작이 보상)
    }
    if (step.done) {
      // ⓑ 전이: nextIndex+1+currentPatch·super 소거+rev=0 — 적용된 경우에만 appliedPatchIds 추가(도장 분리)
      const wB = fencedUpdateEnrichJob(repo, env.fence, (jj) => jj && { ...jj, attempts: jj.attempts.map((x) => x.attemptId === attemptId ? { ...x, cursor: { nextIndex: x.cursor.nextIndex + 1, rev: 0, appliedPatchIds: step.applied ? [...x.cursor.appliedPatchIds, patch.patchId] : x.cursor.appliedPatchIds } } : x) });
      if (!wB.ok) return park(null, "cursor-write:" + wB.reason);
      retries = 0;
      continue;
    }
    if (step.retry) { // 일시 실패=같은 rev·같은 저장본 재시도(Verifier 재호출 0 — resolutions 재사용)·상한
      const stop = step.recoverFirst ? againAfterWal(j.jobKey, step.why) : again(j.jobKey, step.why, step.later); // recoverFirst=활성 수정 기록 정리 먼저(4-가-2 ②)
      if (stop) return stop;
      continue;
    }
    retries = 0;
    if (step.revUp || step.evExpand) { // cas-stale·범위 밖 인용 — rev 전진 규약(super marked 기록 → 다음 반복이 ⓑⓒ 수행)
      const jrR = readEnrichJob(repo); // 4차 blocker①: 같은 반복 변수 a는 낡을 수 있다 — toRev는 최신 장부 rev 기준
      if (jrR.st !== "ok") return park(null, "job-damaged-mid");
      const aR = jrR.job.attempts.find((x) => x.attemptId === attemptId);
      if (!aR || !aR.cursor) return park(null, "attempt-state");
      if (step.evExpand && aR.cursor.oosUsed === true) return park((jj) => jj && { ...jj, phase: "parked", parkedReason: "resolution-out-of-scope", finishedAt: nowIso() }, "resolution-out-of-scope", { jobKey: j.jobKey }); // 재제안+재해소 정확 1회 — 표지는 전용 필드(4차 blocker④: evExtra는 충돌 사전 결속과 공유돼 오인)
      const sup = { fromPatchId: patch.patchId, fromOpHash: PM.opHashOf(patch), toRev: aR.cursor.rev + 1, phase: "marked" };
      const w1 = fencedUpdateEnrichJob(repo, env.fence, (jj) => jj && { ...jj, attempts: jj.attempts.map((x) => x.attemptId === attemptId ? { ...x, cursor: { nextIndex: x.cursor.nextIndex, rev: x.cursor.rev, appliedPatchIds: x.cursor.appliedPatchIds, super: sup, ...(step.evExpand ? { evExtra: [...new Set([...(x.cursor.evExtra || []), ...step.evExpand])], oosUsed: true } : { ...(x.cursor.evExtra ? { evExtra: x.cursor.evExtra } : {}), ...(x.cursor.oosUsed !== undefined ? { oosUsed: x.cursor.oosUsed } : {}) }) } } : x) });
      if (!w1.ok) return park(null, "cursor-write:" + w1.reason);
      continue; // 다음 반복의 super 경로가 expire→재변환→전진을 원자 수행
    }
    // 영구 park(hard-reject·no-verifier·unknown-outcome 등)
    return park((jj) => jj && { ...jj, phase: "parked", parkedReason: step.parkReason || "apply-failed", finishedAt: nowIso() }, step.parkReason || "apply-failed", { jobKey: j.jobKey });
  }
}

// 변환(순차 — 현재 상태 결속)+인용 실증을 '같은 판독'으로(2차 blocker② TOCTOU): 인용 파일을 한 번 읽어
// quote 확인과 sha1을 같은 body에서 산출 — 확인과 결속 사이 편집 창 제거. evExtra(범위 밖 인용 확장) 합류.
// [4-가-1] 패치 기준 계산이 git 조회 불가로 멈추면(GitUncertainError) 변환 실패(항목 제외)가 아니라 재시도로 — 항목을 잃지 않게(구현 검증 1회차)
function toPatchV2Guarded(item, index, ctx) {
  try { return toPatchV2(item, index, ctx); }
  catch (e) { if (e && e.code === "GIT_UNCERTAIN") return { ok: false, retry: true, kind: "uncertain", errors: [String(e.message || "git 조회 불가")] }; throw e; }
}
function convertItem(repo, env, j, a, item, index, rev) {
  const { MP } = env;
  const MRr = require(path.join(__dirname, "map-runtime.js"));
  const topoNow = MRr.readTopoExFor(repo);
  if (topoNow.st !== "ok") return { ok: false, kind: "state", errors: ["topology-" + topoNow.st] };
  const idxNow = MP.decisionIndexFor(repo, topoNow.topo.mapId);
  const polNow = MP.policyStateFor(repo, topoNow.topo.mapId);
  if ((idxNow.st === "error" && idxNow.transient) || (polNow.st !== "ok" && polNow.transient)) return { ok: false, retry: true, kind: "uncertain", errors: ["state-read(지금 못 읽음)"] }; // [4-가-1] 항목 제외 아님 — 같은 rev 재시도
  if (idxNow.st === "error" || polNow.st !== "ok") return { ok: false, kind: "state", errors: ["state-read"] };
  const bodyCache = new Map(); // file → {sha, body}
  const readOnce = (ref) => {
    if (bodyCache.has(ref)) return bodyCache.get(ref);
    let rec = null;
    try { const b = fs.readFileSync(path.join(repo, ref)); rec = { sha: crypto.createHash("sha1").update(b).digest("hex"), body: b.toString("utf8") }; } catch { rec = null; }
    bodyCache.set(ref, rec);
    return rec;
  };
  const cites = [...(item.evidence || []), ...((item.claims || []).map((c) => ({ file: c.file, quote: c.quote })))];
  for (const cv of cites) {
    const rec = readOnce(cv.file);
    if (!rec) return { ok: false, kind: "evidence", code: "evidence-unreadable", file: cv.file, errors: ["근거 실패(변환 시점 재실증): " + cv.file + " 판독 불가"] };
    if (!quoteInFile(rec.body, cv.quote)) return { ok: false, kind: "evidence", code: "evidence-mismatch", file: cv.file, errors: ["근거 실패(변환 시점 재실증): " + cv.file + " 인용 불일치"] }; // 응답 관문과 같은 판정(줄 끝만 다름=실재)
  }
  const fileHashOf = (ref) => { const rec = readOnce(ref); return rec ? rec.sha : null; }; // 같은 판독의 sha가 P2 결속에 실림
  let evExtra = a.cursor && Array.isArray(a.cursor.evExtra) ? [...a.cursor.evExtra] : [];
  // 3차 blocker②(사전 결속): 격하 제안이 타 provider의 confirmed를 겨누면 기존 측 근거 파일을 Verifier 호출
  // '전'에 patch.evidence에 결속(설계 P8-4 — 해소 근거가 opHash·evidenceFps에 실려 freshness 자동)
  if (isDemotion(item)) {
    const info9 = existingDecisionOf(repo, topoNow.topo, item.targetId);
    if (info9 && info9.provider !== null && info9.provider !== a.provider) {
      for (const e9 of info9.evidence) if (e9 && e9.ref && !evExtra.includes(e9.ref)) evExtra.push(e9.ref);
    }
  }
  const itemEff = evExtra.length ? { ...item, evidence: [...(item.evidence || []), ...evExtra.filter((f) => !(item.evidence || []).some((e) => e.file === f)).map((f) => { const rec = readOnce(f); return { file: f, quote: rec && rec.body ? rec.body.slice(0, 80) : "" }; })] } : item;
  return toPatchV2Guarded(itemEff, index, { repo, topo: topoNow.topo, idx: idxNow, pol: polNow, fileHashOf, jobKey: jobSeedOf(j.jobKey, j.startedAt), attemptId: a.attemptId, rev, provider: a.provider, items: a.results.items, baseRef: a.excerptBase !== undefined ? a.excerptBase : null, excerptCfg: a.excerptCfg }); // excerptCfg=발송 시점 발췌 범위(시도에 영속 · 옛 기록 부재=cfgOrLegacy 가 도입 전 상수로) // items=임시 id 매핑의 순수 입력(해상도 v3) · baseRef=발송 시점 기준 커밋(시도에 영속 — 재개·호출 중 커밋에도 같은 창) · 옛 기록(필드 부재)=첫머리 판독(그때 보낸 발췌와 같은 규칙)
}
// 변환 단계 결함도 항목 단위(구현 검증 1판 blocker — 결정 D-2026-09-18-enrich-item-gate): payload 안쪽 형태 오류·변환 시점
// 재실증 실패는 그 항목만 사유와 함께 제외하고 cursor 를 다음 항목으로 넘긴다(종전엔 failAttempt 로 뒤 정상 항목까지 버렸다).
// 반환 null=계속, 그 외=호출자가 그대로 돌려줄 결과(busy/park).
function dropItemAtConvert(repo, env, attemptId, i, item, conv, ctx) {
  const j = ctx && ctx.job, a = ctx && ctx.attempt;
  // [묶음 3-가] ctx.stage==="cap": 적용 직전 교체에서 내보낼 후보가 없어(응답 검사 판독 이후 변화) 이 새 칸 항목만 상한 단계로 제외한다 —
  // 답의 결함이 아니므로 작업 전체를 보류하지 않는다(보류하면 지도가 그대로인 동안 같은 작업이 다음 변경까지 막는다). 사유 문구는 응답 검사의 상한 문구와 같은 머리.
  const capDrop = !!(ctx && ctx.stage === "cap");
  // [사용자 결정 2026-11-27] ctx.stage==="rev": 같은 항목이 세 번 연달아 낡음(근거 파일이 작업 중 계속 바뀜) — 작업 전체 보류 대신 이 항목만 제외(기록 꼴은 변환 단계 제외와 같음 · 사유 코드 rev-exhausted)
  const revDrop = !!(ctx && ctx.stage === "rev");
  const code = capDrop ? "rotation-no-candidate" : revDrop ? "rev-exhausted" : (conv && conv.kind === "evidence" ? (conv.code || "evidence-mismatch") : "convert-invalid");
  const reason = capDrop ? String((conv && conv.errors && conv.errors[0]) || "").slice(0, 200) : (code + ": " + ((conv && conv.errors && conv.errors[0]) || "")).slice(0, 200);
  // 원래 응답 색인(확인 검증 blocker): results.items 는 관문에서 압축된 배열이라 cursor 색인 i 를 그대로 적으면 앞서 제외된 항목과 겹친다.
  const orig = a && Array.isArray(a.sourceIdx) && Number.isInteger(a.sourceIdx[i]) ? a.sourceIdx[i] : i;
  // 교체 표식 보상(확인 검증 blocker): 이 항목(add_node)을 위해 방출해 둔 피해 노드가 있으면(job.rotationPartial) 되돌린 뒤에 넘어간다 —
  // 그대로 두면 다음 무관한 항목의 적용이 표식만 지워 피해 노드가 잘못 내려간 채 남는다. 보상 실패=rotation-partial 정지(기존 규약).
  const rp = j && j.rotationPartial && j.rotationPartial.victimId ? j.rotationPartial : null;
  let clearRot = false;
  if (rp) {
    let comp;
    try { comp = require(path.join(__dirname, "map-rotation.js")).rotationCompensate(repo, rp.victimId, rp.head); } catch (e) { comp = { ok: false, stage: "exception", error: String(e && e.message || e).slice(0, 60) }; }
    if (!comp.ok) {
      env.log({ route: "rotation", reason: "rotation-partial", outcome: "partial", detail: String(comp.error || comp.stage || "") });
      return env.park((jj) => jj && { ...jj, phase: "parked", parkedReason: "rotation-partial", finishedAt: new Date().toISOString() }, "rotation-partial", { jobKey: j.jobKey });
    }
    clearRot = true;
    env.log({ route: "rotation", reason: comp.noop ? "settled" : "reverted", outcome: "reverted", detail: rp.victimId });
  }
  const w = fencedUpdateEnrichJob(repo, env.fence, (jj) => jj && { ...jj, ...(clearRot ? { rotationPartial: null } : {}), attempts: jj.attempts.map((x) => x.attemptId === attemptId
    ? { ...x, droppedItems: [...(x.droppedItems || []), { index: orig, op: String((item && item.op) || "?").slice(0, 40), stage: capDrop ? "cap" : "convert", reason }], cursor: { nextIndex: x.cursor.nextIndex + 1, rev: 0, appliedPatchIds: x.cursor.appliedPatchIds } }
    : x) });
  if (w.fenceLost) return { outcome: "busy", reason: "run-lock-lost" };
  if (!w.ok) return env.park(null, "cursor-write:" + w.reason);
  env.log({ route: capDrop ? "rotation" : "convert", reason: "item-dropped", outcome: "partial", index: orig, code });
  return null;
}
function failAttempt(repo, env, attemptId, conv, provider) {
  // 변환 단계 거부도 '호출은 됐고 답이 버려진 것'이다 — 구조 필드와 P10 사유를 함께 남긴다
  // (2차 blocker②③: 이 경로만 자유 문자열이라 화면이 못 갈랐고 감사 기록도 '못 불렀다'가 됐다).
  const fx = conv && conv.kind === "evidence"
    ? { failureStage: "conversion", failureCode: conv.code || "evidence-mismatch", ...safeFailureFile(conv.file) }
    : { failureStage: "conversion", failureCode: "convert-invalid" };
  const w = fencedUpdateEnrichJob(repo, env.fence, (jj) => jj && { ...jj, attempts: jj.attempts.map((x) => x.attemptId === attemptId ? { ...x, phase: "failed", failReason: ("convert-" + conv.kind + ": " + (conv.errors[0] || "")).slice(0, 200), ...fx, finishedAt: new Date().toISOString() } : x) });
  if (!w.ok) return env.park(null, "attempt-write:" + w.reason, { provider, jobKey: null }); // 실패 기록을 못 남기면 running 잔존 — 조용히 넘기지 않는다(2차 blocker④)
  return { outcome: "provider-failed", provider, _p10Reason: "provider-result-invalid" };
}
// 화면으로 나갈 수 있는 파일 표기만 통과시킨다. 저장소 상대경로 형태가 아니면 파일 자체를 생략한다
// (2차 blocker④: 거부되는 값을 그대로 쓰면 기록 저장이 통째로 실패해 시도가 running으로 남았다.
//  2차 [보완]: 제어문자·여러 줄 문자열이 파일명 자리에 섞이는 것도 여기서 막는다).
// ── 시도 실패 세부(failureDetail) — 합타입 검증(보강 후속 묶음 2026-09-18, 보관함 e60e6229e51842a6) ──
// file-cap(§B2 (4)) 외에 '인용 불일치'도 왜 어긋났는지 구조로 남긴다. 화면·장부는 이 합타입만 받는다.
const EVIDENCE_MATCH_AFTER = ["crlf", "trim", "whitespace"];
function validFailureDetail(d) {
  if (d === undefined || d === null) return true;
  if (!d || typeof d !== "object" || Array.isArray(d)) return false;
  if (d.kind === "file-cap") return Number.isInteger(d.have) && Number.isInteger(d.cap) && Number.isInteger(d.active) && Object.keys(d).length === 4;
  if (d.kind === "evidence-outside") { // 묶음 2: 보낸 발췌 밖(또는 보내지 않은 파일) 인용 — sent·excerpt(위치 표기)·quoteHead(선택)
    const keys = Object.keys(d).filter((k) => k !== "quoteHead");
    if (keys.length !== 3) return false;
    return typeof d.sent === "boolean" && typeof d.excerpt === "string" && d.excerpt.length <= 120
      && (d.quoteHead === undefined || (typeof d.quoteHead === "string" && d.quoteHead.length <= 120));
  }
  if (d.kind === "evidence-mismatch") {
    const keys = Object.keys(d).filter((k) => k !== "quoteHead");
    if (keys.length !== 6) return false;
    return Number.isInteger(d.quoteLen) && d.quoteLen >= 0 && Number.isInteger(d.quoteLines) && d.quoteLines >= 1
      && (d.matchAfter === null || EVIDENCE_MATCH_AFTER.includes(d.matchAfter))
      && typeof d.inExcerpt === "boolean" && typeof d.fileChanged === "boolean"
      && (d.quoteHead === undefined || (typeof d.quoteHead === "string" && d.quoteHead.length <= 120));
  }
  return false;
}
// 인용 불일치 진단(2026-09-17 실사고: 두 시도가 '인용 불일치'로만 남아 줄 끝·공백 문제인지, 발췌 밖 인용인지,
// 답을 기다리는 사이 파일이 바뀐 것인지 알 길이 없었다). 대조 규칙 자체(원문 그대로 포함)는 바꾸지 않는다 —
// ab-3 근거 위조 관문은 그대로 두고, 실패 '뒤'에 어떤 정규화면 맞았을지·발췌 안인지·파일 변경 여부만 기록한다.
// 민감 경로(ab-7)는 존재 여부 오라클이 되므로 정규화 대조·인용 머리를 남기지 않는다.
// 인용 대조 정규화(단일 정본 — 불일치 진단과 인용 측정이 같은 규칙): "exact"|"crlf"|"trim"|"whitespace"|null
function quoteMatchAfter(body, quote) {
  const q = String(quote || ""), b = typeof body === "string" ? body : "";
  if (!q) return null;
  const nCrlf = (x) => x.replace(/\r\n?/g, "\n");
  const nTrim = (x) => nCrlf(x).split("\n").map((l) => l.trim()).join("\n");
  const nWs = (x) => x.replace(/\s+/g, " ").trim();
  if (b.includes(q)) return "exact";
  if (nCrlf(b).includes(nCrlf(q))) return "crlf";
  if (nTrim(b).includes(nTrim(q))) return "trim";
  if (nWs(q) && nWs(b).includes(nWs(q))) return "whitespace";
  return null;
}
// 발췌 안 판정(인용 결속·인용 측정 공통): 줄 구조를 보존하는 단계(exact·crlf·trim)만 인정한다 — 공백 전부 접기(whitespace)는
// 줄 경계를 지워 "// e line 1" 이 "// e line 160" 안에서 맞는 식의 가짜 일치를 만든다(불일치 '진단'에서는 그대로 쓴다).
function quoteInExcerpt(body, quote) {
  const m = quoteMatchAfter(body, quote);
  return m === "exact" || m === "crlf" || m === "trim";
}
// 근거 실재 판정(응답 검증 관문·변환 시점 재실증·판정 담당 claim 의 단일 정본 — D-2026-11-01-enrich-quote-line-ends):
// 원문 그대로이거나 줄 끝 문자(CRLF/CR ↔ LF)만 다르면 실재로 본다. 2026-11-01 실사고(코덱드라이버 · Windows 줄 끝 파일):
// 담당이 여러 줄 인용을 LF 로 돌려줘 세 시도 15항목이 전부 '인용 불일치'로 버려지고 다시 시도도 같은 이유로 끝나지 않았다 —
// 줄 끝은 보이지 않는 문자라 담당이 되돌려 줄 수 없고 내용도 아니다. 줄 앞뒤 공백·공백 전체(trim·whitespace)는 보이는 원문이라
// 종전대로 그대로를 요구한다(ab-3 근거 위조 관문의 범위 유지 · 실패 뒤 진단은 evidenceMismatchDetail 그대로).
function quoteInFile(body, quote) {
  const m = quoteMatchAfter(body, quote);
  return m === "exact" || m === "crlf";
}
function evidenceMismatchDetail(body, quote, opts = {}) {
  const q = String(quote || "");
  const d = { kind: "evidence-mismatch", quoteLen: q.length, quoteLines: q.split("\n").length, matchAfter: null, inExcerpt: false, fileChanged: !!opts.fileChanged };
  if (opts.sensitive || typeof body !== "string") return d;
  d.quoteHead = q.slice(0, 120);
  const m = quoteMatchAfter(body, q);
  d.matchAfter = m === "exact" ? null : m; // 호출자는 이미 exact 불일치를 확인한 뒤라 exact 는 여기 오지 않는다(종전 값 유지)
  // 발췌 위치 진단: 발송 스냅샷(opts.excerptBody — 바뀐 부분 주변 창)이 있으면 그것과, 없으면 종전대로 첫 exMax 자와 대조(옛 호출자 호환).
  if (typeof opts.excerptBody === "string") d.inExcerpt = m !== null && quoteMatchAfter(opts.excerptBody, q) !== null; // 진단은 정규화 단계 전부(화면 문구 "줄 끝·공백만 다름"의 근거) — 결속(quoteInExcerpt)과 달리 공백 접기도 인정
  else { const exMax = Number.isInteger(opts.excerptMax) ? opts.excerptMax : 4000; d.inExcerpt = m !== null && quoteMatchAfter(body.slice(0, exMax), q) !== null; }
  return d;
}
// 인용 측정(묶음 1 · 관찰 전용): 통과한 항목의 인용마다 '실제로 보낸 발췌(같은 선정·같은 판독 규칙) 안인가'를 센다.
// 입력=통과 항목·보낸 파일 목록·발췌 본문 판독기(f→string|null). 순수.
function citationSummaryFor(items, sentFiles, excerptBodyOf) {
  const sent = new Set(Array.isArray(sentFiles) ? sentFiles : []);
  const cache = new Map();
  const bodyOf = (f) => { if (!cache.has(f)) { let b = null; try { b = excerptBodyOf(f); } catch { b = null; } cache.set(f, typeof b === "string" ? b : null); } return cache.get(f); };
  let total = 0, inExcerpt = 0; const cited = new Set();
  for (const it of Array.isArray(items) ? items : []) {
    const cites = [...((it && it.evidence) || []), ...(((it && it.claims) || []).map((c) => ({ file: c && c.file, quote: c && c.quote })))];
    for (const cv of cites) {
      if (!cv || typeof cv.file !== "string") continue;
      total++; cited.add(cv.file);
      if (sent.has(cv.file) && quoteInExcerpt(bodyOf(cv.file), cv.quote)) inExcerpt++;
    }
  }
  return { total, inExcerpt, outside: total - inExcerpt, filesCited: cited.size, filesSent: sent.size };
}
// 일시 실패 재시도 간격(2026-09-17 실사고: 잠금·정본 쓰기 실패를 대기 없이 5회 연속 되풀이해 곧장 '재시도 소진'으로
// 멈췄다 — 같은 초 안의 재시도는 같은 잠금을 만난다). 250ms 부터 두 배씩, 4초 상한. 시험은 o.retryPauseMs=0.
function retryPauseMs(retries, o) {
  const base = o && Number.isFinite(o.retryPauseMs) && o.retryPauseMs >= 0 ? o.retryPauseMs : 250;
  return Math.min(base * Math.pow(2, Math.max(0, retries - 1)), 4000);
}
function pauseSync(ms) { if (!(ms > 0)) return; try { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); } catch { /* 대기 불가=즉시 재시도 */ } }

// expect(현재 값) 자체 채움(결정 D-2026-09-18-enrich-item-gate): 프롬프트는 라벨을 120자로 잘라 보여 주므로 담당이 되돌려 준 expect 는
// 맞을 수 없는 값일 때가 있다(현 지도 61 중 22 노드). expect 는 '담당이 본 판'을 가리키는 대조값이지 근거가 아니므로
// 실행기가 프롬프트 조립 시점의 topology(호출 스냅샷)에서 직접 채운다 — 적용 시점 CAS 는 그대로 스냅샷 대 현재를 비교한다.
function fillExpectFromSnapshot(item, topo) {
  if (!item || !item.payload || !topo || (item.op !== "set_state" && item.op !== "rewrite_label")) return item;
  const to = item.payload.to;
  if (!to || typeof to !== "object" || Array.isArray(to)) return item;
  const node = (topo.nodes || []).find((n) => n && n.id === item.targetId);
  const ent = node || (topo.edges || []).find((e) => e && e.id === item.targetId);
  if (!ent) return item;
  const expect = {};
  if (item.op === "set_state") { const stt = ent.state || {}; for (const k of Object.keys(to)) if (stt[k] !== undefined) expect[k] = stt[k]; }
  else for (const k of Object.keys(to)) { if (k === "label") expect.label = ent.label; else if (k === "description") expect.description = ent.description || ""; else if (k === "notes") expect.notes = ent.notes || ""; }
  return { ...item, payload: { ...item.payload, expect } };
}
function safeFailureFile(v) {
  const s = String(v == null ? "" : v).replace(/\\/g, "/");
  if (!s || s.length > 260) return {};
  if (/[\x00-\x1f\x7f<>:"|?*]/.test(s)) return {}; // 제어문자·여러 줄·윈도 금지문자
  if (/^([a-zA-Z]:|\/)/.test(s)) return {};
  if (s.split("/").includes("..")) return {};
  return { failureFile: s };
}

// 격하 판정(설계 P8-4 결정론 열거 — 3b 1차 blocker① 충돌 감지 재료): set_state의 confidence 하향·lifecycle 강등
const CONF_RANK = { unknown: 0, candidate: 1, confirmed: 2 };
const LIFE_RANK = { tombstoned: 0, superseded: 1, deprecated: 2, active: 3 };
function isDemotion(item) {
  if (!item || item.op !== "set_state" || !item.payload) return false;
  const to = item.payload.to || {}, ex = item.payload.expect || {};
  if (to.confidence && ex.confidence && CONF_RANK[to.confidence] < CONF_RANK[ex.confidence]) return true;
  if (to.lifecycle && ex.lifecycle && LIFE_RANK[to.lifecycle] < LIFE_RANK[ex.lifecycle]) return true;
  return false;
}
// 대상 entity의 기존 결정 자료 조회(P8-4 — decisionId 경유 strict·2차 blocker③: 충돌 해소는 양측 제시).
// 반환 {provider|null, decisionId, evidence, rationale}|null(귀속 부재·판독 실패).
function existingDecisionOf(repo, topo, targetId) {
  try {
    const ent = [...(topo.nodes || []), ...(topo.edges || [])].find((x) => x && x.id === targetId);
    const did = ent && ent.provenance && ent.provenance.decisionId;
    if (!did) return null;
    const dec = JSON.parse(fs.readFileSync(path.join(repo, "project-map", "decisions", did + ".json"), "utf8"));
    if (!dec || !dec.patch) return null;
    // claims=기존 결정의 근거 결속(evidenceFps — 파일+내용 지문: 3차 blocker② '양측 claims 제시' 재료)
    return { provider: typeof dec.patch.provider === "string" ? dec.patch.provider : null, decisionId: did, evidence: dec.patch.evidence || [], claims: Array.isArray(dec.evidenceFps) ? dec.evidenceFps : [], rationale: dec.patch.rationale || "", baseHead: dec.patch.basis && typeof dec.patch.basis.baseHead === "string" && OID_RE.test(dec.patch.basis.baseHead) ? dec.patch.basis.baseHead : null };
  } catch { return null; }
}
// 단일 patch 적용 — propose→classify→분류별 경로. 반환 {done}|{retry,why[,recoverFirst][,later]}|{revUp}|{parkReason}. why=마지막 실패 문구(재시도를 다 쓰면 남김) · later=작업을 보류하지 않고 이번 실행만 멈출 사유 코드.
// 3b 1차 blocker①③ 반영: 격하 제안은 auto 분류여도 verifier 해소 경로로 회부(타 provider 격하=충돌 프레이밍)·
// 해소 레코드는 attempt.resolutions에 영속(사망·일시 실패 재시도에서 Verifier 재호출 0)·reject expire 결과 확인.
function applyOnePatch(repo, o, env, ctx) {
  const { MP, log } = env;
  const { job, patch, item, attemptId } = ctx;
  const PMx = require(path.join(__dirname, "project-map.js"));
  const pr = MP.proposePatch(repo, patch);
  if (!pr.ok && pr.stage === "uncertain") return { retry: true, why: whyOf("propose", "git-uncertain", pr.error || (pr.errors || [])[0]) }; // [4-가-1] git 조회 불가=일시(보류 아님 · 상한은 호출자)
  if (!pr.ok && pr.stage !== "conflict") return { parkReason: "propose-" + (pr.stage || "failed") };
  if (!pr.ok && pr.stage === "conflict") return { parkReason: "ledger-conflict" }; // 같은 ID 다른 내용=다른 주체(표면화)
  // 별도 확인 대기 장부가 먼저 결론을 적용한 뒤 원 작업이 복구돼도 같은 패치를 다시 판단하지 않는다.
  let pending9 = null;
  const readP9 = () => { try { return JSON.parse(fs.readFileSync(path.join(MP.dirsFor(repo, job.mapId).pending, patch.patchId + ".json"), "utf8")); } catch { return null; } };
  pending9 = readP9();
  if (pending9 && pending9.lifecycle === "claimed") { // [4-가-2 ③] 앞 시도 · 끊긴 실행의 선점 — 다시 분류하지 않고(분류 함수는 선점된 항목을 거부) 거둔 뒤 평소 흐름으로
    const sc = settleClaimNow(repo, env, job.mapId, patch.patchId, "cursor");
    if (sc.st === "wal-active") return { retry: true, recoverFirst: true, why: whyOf("claim", "wal-active", sc.reason) };
    if (sc.st === "busy" || sc.st === "transient") return { retry: true, why: whyOf("claim", sc.code || "claim-busy", sc.reason), later: sc.code || "expire-busy" };
    if (sc.st === "conflict") return { parkReason: "unknown-outcome:" + sc.code };
    pending9 = readP9(); // 풀림=분류됨 · 적용이 끝나 있었음=종결됨
    if (!pending9 || pending9.lifecycle === "claimed") return { retry: true, why: whyOf("claim", "read-uncertain", "선점을 거둔 뒤 대기 항목을 다시 읽지 못함"), later: "read-uncertain" };
  }
  if (pending9 && ["resolved", "resolved-noop"].includes(pending9.lifecycle)) { settleDeferred(repo, patch.patchId, "settled", "settled", "applied"); return { done: true, applied: true }; }
  if (pending9 && pending9.lifecycle === "expired" && pending9.expireCode === "undecided") { settleDeferred(repo, patch.patchId, "settled", "inconclusive"); return { done: true, applied: false, pendingOnly: true, undecided: true }; } // 판단할 수 없어 닫은 직후 끊긴 실행의 재개
  if (pending9 && pending9.lifecycle === "expired") {
    settleDeferred(repo, patch.patchId, pending9.expireCode === "cas-stale" ? "stale" : "settled", pending9.expireCode === "cas-stale" ? "cas-stale" : "settled", pending9.expireCode === "cas-stale" ? undefined : "rejected");
    return pending9.expireCode === "cas-stale" ? { revUp: true } : { done: true, applied: false, rejected: true };
  }
  const cl = pending9 && pending9.lifecycle === "classified"
    ? { ok: true, classification: pending9.classification }
    : MP.classifyPatch(repo, job.mapId, patch.patchId);
  if (!cl.ok) return { retry: true, why: whyOf("classify", "failed", cl.error || cl.reason) }; // 판독·잠금성 실패=일시(상한은 호출자)
  if (cl.classification === "hard-reject") return { parkReason: "hard-reject" };
  if (cl.classification === "needs-investigation" || cl.classification === "intent-choice") return { done: true, applied: false, pendingOnly: true }; // 제안 보존(P9 소관)=이 item 종결·적용 도장 없음(2차 blocker④)
  // 충돌·해소 회부 판정(blocker①): 격하 제안은 자동 적용 금지 — 타 provider 격하=conflict 프레이밍(1-34 모드 무관)·
  // 같은 provider=자기 갱신도 의미 판단이라 해소 경로(설계: set_state 하향은 auto 분류여도 실행기가 회부)·귀속 부재=해소 회부.
  const demotion = isDemotion(item);
  let framing = "resolution";
  let existing = null; // 충돌 시 기존 측 자료(2차 blocker③ — 양측 제시)
  let demotionEscalate = false;
  if (demotion) {
    const info = existingDecisionOf(repo, ctx.topoNow || {}, item.targetId);
    // 3차 blocker② 정정: 같은 provider=자기 갱신(정본 — 일반 분류·과승격 금지). 타 provider=conflict(양측 제시)·
    // 귀속 부재·조회 실패=해소 회부(자동 적용 금지 — 의미 판단).
    if (info && info.provider !== null && info.provider === patch.provider) { demotionEscalate = false; }
    else if (info && info.provider !== null) { framing = "conflict"; existing = info; demotionEscalate = true; }
    else demotionEscalate = true; // 귀속 부재
  }
  const needVerifier = cl.classification === "verifier-resolved" || demotionEscalate;
  let vrRes = null;
  if (needVerifier) {
    // support/reject만 attempt의 최종 판정으로 재사용한다. inconclusive는 별도 deferred 세대 이력으로
    // 보존해 명시 재시도가 과거 inconclusive를 답처럼 재사용하지 않게 한다.
    const opH = PMx.opHashOf(patch);
    const jr9 = readEnrichJob(repo);
    const at9 = jr9.st === "ok" ? jr9.job.attempts.find((x) => x.attemptId === attemptId) : null;
    const saved = at9 && Array.isArray(at9.resolutions) ? at9.resolutions.find((r) => r.patchId === patch.patchId && r.opHash === opH) : null;
    const priorDeferred = deferredRecord(repo, patch.patchId);
    let res = saved || (priorDeferred && priorDeferred.phase === "answered" ? priorDeferred.resolution : null) || null;
    if (!res) {
      const meta = { mapId: job.mapId, patchId: patch.patchId, opHash: opH, jobKey: job.jobKey, jobRunId: jobRunIdOf(job), attemptId, itemIndex: at9 && at9.cursor ? at9.cursor.nextIndex : (ctx.attempt && ctx.attempt.cursor ? ctx.attempt.cursor.nextIndex : 0), framing }; // [8회차] 작업 기록 재판독이 지금 실패해도 항목 자리는 호출자가 쥔 진행 자리로(0 으로 적으면 그 항목을 끝낼 때 이 행을 못 찾아 열린 채 남음)
      // [2단계 묶음 1-나 · 3-1] 판정 담당(Codex)이 일시 거절 중이면 첫 요청을 부르지 않고 대기 기록만 남긴다(이력 없음 — 첫 요청 자격 유지)
      { const vg9 = verifierCallGate(o); if (vg9 && vg9.wait) { if (!priorDeferred) { const ew9 = ensureDeferredWaiting(repo, meta, "provider-waiting"); if (!ew9.ok) return { parkReason: "deferred-" + (ew9.reason || "write") }; } return { done: true, applied: false, pendingOnly: true, deferred: true, deferredReason: "provider-waiting" }; } } // 기록이 이미 있으면(첫 요청 자격이 남은 대기 기록 포함) 그대로 두고 이번엔 부르지 않음
      const beg = beginDeferredCall(repo, meta, "initial", "");
      if (!beg.ok) return { parkReason: "deferred-" + (beg.reason || "write") };
      if (beg.action === "answered") res = beg.record && beg.record.resolution;
      else if (beg.action !== "call") return { done: true, applied: false, pendingOnly: true, deferred: true, deferredReason: (beg.record && beg.record.reason) || "no-verifier" };
      else {
        let raw = null, callThrew = false;
        if (typeof o.askVerifier === "function") {
          try { raw = o.askVerifier({ repo, ws: job.configWs, patch, item, framing, existing, hints: verdictHints(repo, ctx.topoNow, patch, { item, excerptBase: ctx.attempt && ctx.attempt.excerptBase }), usageContext: env.p10 ? env.p10.usage(job.jobKey, jobRunIdOf(job)) : null }); } catch { callThrew = true; raw = null; }
        }
        const outcome = callThrew ? "uncertain-call" : raw && raw.verdict === "inconclusive" ? "inconclusive" : raw && ["support", "reject"].includes(raw.verdict) ? raw.verdict : "no-verifier";
        const rec9 = raw && ["support", "reject"].includes(raw.verdict)
          ? { patchId: patch.patchId, opHash: opH, baseDecisionContextHash: patch.baseDecisionContextHash, verdict: raw.verdict, claims: Array.isArray(raw.claims) ? raw.claims : [] }
          : null;
        const fin = finishDeferredCall(repo, patch.patchId, beg.token, outcome, rec9);
        if (!fin.ok) return { parkReason: "deferred-result-" + (fin.reason || "write") };
        if (outcome === "inconclusive") { // 판단할 수 없음 — 사람 대기로 쌓지 않고 넣지 않은 채 닫는다(D-2026-12-23-verdict-retry)
          const cu9 = closeUndecided(repo, MP, job.mapId, patch.patchId, opH);
          if (cu9 === "applied") return { done: true, applied: true };
          if (cu9 === "undecided") return { done: true, applied: false, pendingOnly: true, undecided: true };
        }
        if (!rec9) return { done: true, applied: false, pendingOnly: true, deferred: true, deferredReason: outcome };
        res = rec9;
      }
      // 같은 실행의 적용 일시 실패는 이 support/reject를 재사용하고 verifier를 다시 부르지 않는다.
      const rec9 = res;
      const wS = fencedUpdateEnrichJob(repo, env.fence, (jj) => jj && { ...jj, attempts: jj.attempts.map((x) => x.attemptId === attemptId ? { ...x, resolutions: [...(x.resolutions || []), rec9] } : x) });
      if (!wS.ok) return { parkReason: "resolution-persist:" + wS.reason }; // 영속 실패=적용 진행 금지(재호출 멱등 깨짐)
    }
    if (res.verdict === "reject") {
      const ex = MP.expirePendingPatch(repo, job.mapId, patch.patchId, opH);
      if (ex.ok || ex.reason === "idempotent" || ex.reason === "expired") { settleDeferred(repo, patch.patchId, "settled", "settled", "rejected"); if (framing === "conflict" && log) log({ route: "adjudicate", reason: "conflict-rejected", outcome: "adjudicated", provider: patch.provider, jobKey: job.jobKey, consentGen: ctx.attempt ? ctx.attempt.consentGen : null }); return { done: true, applied: false, rejected: true }; } // 폐기 확정=종결(적용 도장 없음 — 2차 blocker④)
      if (ex.reason === "already-applied") { settleDeferred(repo, patch.patchId, "settled", "settled", "applied"); return { done: true, applied: true }; } // 이미 적용 완료(경합) — 종결 보충
      if (ex.reason === "busy" || ex.reason === "lock") return { retry: true, why: whyOf("expire", ex.reason === "busy" ? "claim-busy" : "lock", ex.error) }; // 일시 — 만료 재시도(재호출 0: 영속 레코드 재사용)
      return { parkReason: "reject-expire:" + ex.reason }; // conflict 등=표면화(폐기 미확정 상태로 전진 금지)
    }
    vrRes = res;
  }
  const ap = MP.applyPatch(repo, job.mapId, patch.patchId, { preCutover: true, ...(vrRes ? { verifierResolution: vrRes } : {}) });
  if (ap.ok) { settleDeferred(repo, patch.patchId, "settled", "settled", "applied"); if (framing === "conflict" && log) log({ route: "adjudicate", reason: "conflict-resolved", outcome: "adjudicated", provider: patch.provider, jobKey: job.jobKey, consentGen: ctx.attempt ? ctx.attempt.consentGen : null }); return { done: true, applied: true }; }
  const rc = ap.reasonCode, why = whyOf("apply", ap.terminalPersisted === false ? "write-failed" : rc, ap.error);
  if (ap.terminalPersisted === false) return { retry: true, why, later: "job-write" }; // [4-가-2 ④] 만료로 끝났는데 그 기록을 못 씀 — 저장된 것을 보기 전에는 다시 만들지 않는다(다시 해도 안 되면 다음 실행이 선점 거두기부터)
  // 2차 blocker⑤: 범위 밖 Verifier 인용 — vr 경로의 decision-conflict 중 '사전 결속 위반'은 evidence 확장+
  // rev 재제안+재해소 정확 1회(v10 P8-4). 식별=claims 중 patch.evidence 밖 파일.
  if (vrRes && rc === "decision-conflict") {
    const evSet = new Set((patch.evidence || []).map((e) => e.ref));
    const outside = [...new Set((vrRes.claims || []).map((c) => c && c.file).filter((f) => f && !evSet.has(f)))];
    if (outside.length) return { evExpand: outside };
  }
  if (rc === "wal-active") return { retry: true, recoverFirst: true, why }; // P2 복구 표면 선행(blocker②)
  if (["lock", "write-failed", "claim-busy", "probe-uncertain"].includes(rc)) return { retry: true, why }; // 일시=같은 rev 재시도(상한은 호출자) · [4-가-1] 조회 불가도 일시
  if (rc === "cas-stale") return { revUp: true };
  if (rc === "already-applied") { settleDeferred(repo, patch.patchId, "settled", "settled", "applied"); return { done: true, applied: true }; }
  if (rc === "hard-reject") return { parkReason: "hard-reject" };
  return { parkReason: "unknown-outcome:" + String(rc || "none") }; // 미지·미부여=fail-closed park
}

// 복구(미완 job — 상태표): 마지막 attempt 기준. running 유료=uncertain-call park(재호출 0)·self=재실행 허용·
// applying=cursor 복구(decision patchId 실존=ⓑ 보충 → applyItems 재진입).
function resumeJob(repo, oIn, env, j, st2) {
  const nowIso = () => new Date().toISOString();
  // 2차 blocker⑨(ab-1): 재개는 job에 동결된 결정 주체(configWs·slot·mode)로 — 현재 호출자의 계약·동의를
  // 쓰면 다른 창 재개가 타 워크스페이스 grant 세대의 attempt를 이 장부에 섞는다.
  const o = { ...oIn, ws: j.configWs, slot: j.slot, mode: j.mode };
  // 3~4차 [주의](f-cc94df4f): 감사 로그·park도 동결 주체로 — 구조분해는 래핑 '후'(적용 주체와 감사 행 일치)
  const baseLog = env.log;
  const wrappedLog = (e) => baseLog({ configWs: CL.normWs(j.configWs), slot: j.slot, mode: j.mode, ...e });
  const wrappedPark = (jobMut, reason, extra) => {
    if (env.fence && !env.fence()) return { outcome: "busy", reason: "run-lock-lost" }; // 상실=기록·통지 금지(9차 — stale parkR 봉인)
    if (jobMut) { const wP = fencedUpdateEnrichJob(repo, env.fence, jobMut); if (wP.fenceLost) return { outcome: "busy", reason: "run-lock-lost" }; }
    wrappedLog({ route: "park", reason, outcome: "parked", ...(extra || {}) }); notifyEnrichParked(String(j.configWs || oIn.ws || repo), reason, repo, "job"); return { outcome: "parked", reason };
  };
  env = { ...env, log: wrappedLog, park: wrappedPark, humanRetry: manualRetryFresh(j) }; // humanRetry: 이 실행이 사람이 누른 다시 시도의 첫 실행(같은 실행 안의 승격 포함)
  const { MP, log, park } = env;
  // 재개도 동의 재대조(확인 검증 3판 blocker — 동결 주체 기준): 동의 장부가 격리돼 비었거나 철회됐으면 저장된 결과(applying 재개 등)라도
  // 지도에 반영하지 않는다(무동의 자동 반영 금지). consent-stale 로 세워 두면 ⑥ parked 분기가 새 동의 세대에서 사람 없이 재개한다.
  {
    const cJ = readEnrichConsent(repo);
    const gJ = findGrant(cJ, j.configWs, j.slot);
    const okJ = j.mode === "self" ? !!(gJ && gJ.selfAuto) : !!(gJ && gJ.paidMode === j.mode);
    if (cJ.st !== "ok" || !okJ) return park((jj) => jj && { ...jj, phase: "parked", parkedReason: "consent-stale", finishedAt: nowIso() }, "consent-stale", { jobKey: j.jobKey, stage: "resume" });
  }
  // 편집 중 충돌 공통 처리(확인 검증 2판 blocker): runAttempt 결과를 그대로 돌려주는 복구 경로도 driveAttempts·재개 루프와 같은 규칙 —
  // provider-failed 에 _sourceChanged 가 붙어 있으면 담당 실패로 세지 않고 '소스 변경'으로 세운다.
  const scPark = (r, prov) => {
    if (!r || r.outcome !== "provider-failed" || !r._sourceChanged) return r;
    if (env.p10 && r._p10Reason) env.p10.reasonCode = r._p10Reason;
    return park((jj) => jj && { ...jj, phase: "parked", parkedReason: "source-changed", finishedAt: nowIso() }, "source-changed", { jobKey: j.jobKey, provider: prov });
  };
  const a = j.attempts[j.attempts.length - 1];
  if (!a) { // 4차 blocker③: attempt 생성 전 park(consent-stale 등)에서 복원된 open — 신규 attempt 경로로
    const d0 = env.MRt.decideRoute({ mode: j.mode, ready: o.readiness, corridor: st2 && st2.corridor ? st2.corridor : "unknown", economyFailed: false, precisionFailed: false, conflict: false });
    if (d0.route === "park" || d0.route === "adjudicate") return park((jj) => jj && { ...jj, phase: "parked", parkedReason: d0.reason, finishedAt: nowIso() }, d0.reason, { jobKey: j.jobKey });
    return scPark(runAttempt(repo, o, env, { topo: st2.topo, idx: st2.idx, pol: st2.pol, ah: st2.ah, jobKey: j.jobKey, corridor: st2 ? st2.corridor : "unknown", changed: st2 ? st2.changed : null, srcFp: st2 ? st2.srcFp : null, srcHead: st2 ? st2.srcHead : null, factsOk: st2 ? st2.factsOk : null, sel: st2 ? st2.sel : null }, d0.route), d0.route);
  }
  if (a.phase === "running") {
    if (a.provider !== "self") { // 유료=자동 재호출 금지(호출 여부 확인 불가)
      return park((jj) => jj && { ...jj, phase: "parked", parkedReason: "uncertain-call", attempts: jj.attempts.map((x) => x.attemptId === a.attemptId ? { ...x, phase: "parked", parkedReason: "uncertain-call", finishedAt: nowIso() } : x), finishedAt: nowIso() }, "uncertain-call", { provider: a.provider, jobKey: j.jobKey });
    }
    // self=무과금 — attempt를 failed로 접고 '같은 실행에서' 신규 attempt 재진입(3b 1차 blocker② —
    // parked로 닫으면 이후 실행이 parked noop이라 self 자동 재실행 계약 위반)
    const wF = fencedUpdateEnrichJob(repo, env.fence, (jj) => jj && { ...jj, attempts: jj.attempts.map((x) => x.attemptId === a.attemptId ? { ...x, phase: "failed", failReason: "interrupted(self — 재실행 허용)", finishedAt: nowIso() } : x) });
    if (!wF.ok) return park(null, "attempt-write:" + wF.reason);
    log({ route: "self", reason: "self-interrupted-rerun", outcome: "routed", jobKey: j.jobKey });
    // 2026-10-25 구현 검증 1판 blocker: 이 실행이 방금 판독한 바뀐 파일·입력 거르기(전부 걸러짐 표지 포함)·호출 입력 지문을 그대로 쓴다 —
    // 종전처럼 changed 를 비우면 '전부 걸러짐' 변경에도 앵커로 되돌아가 호출되고, 완료 기록에 입력 지문이 남지 않았다(중단 복구 sup-5 경로).
    return scPark(runAttempt(repo, o, env, { topo: st2.topo, idx: st2.idx, pol: st2.pol, ah: st2.ah, jobKey: j.jobKey, corridor: st2 && st2.corridor ? st2.corridor : "mapped", changed: st2 ? st2.changed : null, srcFp: st2 ? st2.srcFp : null, srcHead: st2 ? st2.srcHead : null, factsOk: st2 ? st2.factsOk : null, sel: st2 ? st2.sel : null }, "self"), "self");
  }
  if (a.phase === "applying") {
    // super 전이 재개=applyItems 위임(3차 blocker① — 여기서 rev만 전진 기록하면 currentPatch·super 부재의
    // rev>0 상태가 strict 장부에 거부된다: applyItems의 super 경로가 expire→재변환→전진을 '한 원자 기록'으로 수행).
    // cursor 복구: currentPatch 존재+decision에 patchId 실존=ⓑ 보충
    if (a.cursor && !a.cursor.super && a.cursor.currentPatch) {
      const idxR = MP.decisionIndexFor(repo, j.mapId);
      const seen9 = idxR.st === "ok" && (idxR.projections || []).some((d9) => d9.patchId === a.cursor.currentPatch.patchId);
      if (seen9) {
        const wB = fencedUpdateEnrichJob(repo, env.fence, (jj) => jj && { ...jj, attempts: jj.attempts.map((x) => x.attemptId === a.attemptId ? { ...x, cursor: { nextIndex: x.cursor.nextIndex + 1, rev: 0, appliedPatchIds: [...x.cursor.appliedPatchIds, x.cursor.currentPatch.patchId] } } : x) });
        if (!wB.ok) return park(null, "cursor-write:" + wB.reason);
      }
      // 미실존=applyItems가 저장본 재투입(propose 멱등)→상태표대로 진행
    }
    return applyItems(repo, o, env, { topo: st2.topo, idx: st2.idx, pol: st2.pol, ah: st2.ah, jobKey: j.jobKey }, a.attemptId);
  }
  // failed(승격 판단 중 사망)=driveAttempts 재진입 — 실패 플래그 복원
  if (a.phase === "failed") {
    // 명시 재시도 이후의 실패만 라우팅 입력으로 쓴다 — 지난 세대의 실패가 남아 새 호출을 막지 않게(2차 blocker①).
    const from9 = Number.isInteger(j.retryFrom) ? j.retryFrom : 0;
    const eF = j.attempts.some((x) => x.attemptId >= from9 && x.provider === "economy" && x.phase === "failed");
    const pF = j.attempts.some((x) => x.attemptId >= from9 && x.provider === "precision" && x.phase === "failed");
    const cor = st2 && st2.corridor ? st2.corridor : "unknown"; // ⑦a 산출값(3차 — 재개도 라우팅 재료 보유)
    const d = env.MRt.decideRoute({ mode: j.mode, ready: o.readiness, corridor: cor, economyFailed: eF, precisionFailed: pF, conflict: false });
    if (d.route === "park") return park((jj) => jj && { ...jj, phase: "parked", parkedReason: d.reason, finishedAt: nowIso() }, d.reason, { jobKey: j.jobKey });
    // 재개에서 새 시도까지 실패하면 **라우터를 다시 태워** 종결한다.
    //  · 그냥 돌려주면 작업이 open으로 남아 화면이 '진행 중'이라 말한다(3차 blocker①).
    //  · 그렇다고 곧바로 park하면 자동형의 '경제형 실패 → 정밀형 승격'이 막힌다(4차 blocker①).
    // 그래서 driveAttempts와 같은 규칙으로 다음 담당을 정하고, park일 때만 멈춘다.
    let eF2 = eF, pF2 = pF, route2 = d.route, lastP10R = null;
    const stR = { topo: st2.topo, idx: st2.idx, pol: st2.pol, ah: st2.ah, jobKey: j.jobKey, corridor: cor, changed: st2 ? st2.changed : null, srcFp: st2 ? st2.srcFp : null, srcHead: st2 ? st2.srcHead : null, factsOk: st2 ? st2.factsOk : null, sel: st2 ? st2.sel : null };
    const parkR = (rn, prov) => {
      if (env.p10 && lastP10R) env.p10.reasonCode = lastP10R; // 성공하면 실패 사유를 남기지 않는다(5차 blocker①)
      return park((jj) => jj && { ...jj, phase: "parked", parkedReason: rn, finishedAt: nowIso() }, rn, { jobKey: j.jobKey, provider: prov });
    };
    for (let guard = 0; guard < 4; guard++) {
      // 상태를 바꾸기 전에 실행 잠금 소유를 다시 확인한다(5차 blocker② — 기존 루프와 같은 불변식).
      if (env.fence && !env.fence()) return { outcome: "busy", reason: "run-lock-lost" };
      const at2 = runAttempt(repo, o, env, stR, route2);
      if (!at2 || at2.outcome !== "provider-failed") return at2;
      if (at2._p10Reason) lastP10R = at2._p10Reason; // park할 때만 반영
      if (at2._sourceChanged) return parkR("source-changed", route2); // 편집 중 충돌(보강 후속 묶음 · 검증 1판 blocker): 재개 경로에서도 실패 플래그·승격을 쓰지 않고 소스 변경으로 세운다
      if (route2 === "economy") eF2 = true;
      else if (route2 === "precision") pF2 = true;
      else return parkR("self-failed", route2);
      if (env.fence && !env.fence()) return { outcome: "busy", reason: "run-lock-lost" };
      const dn = env.MRt.decideRoute({ mode: j.mode, ready: o.readiness, corridor: cor, economyFailed: eF2, precisionFailed: pF2, conflict: false });
      // 승격을 고른 이유도 감사에 남긴다(5차 [보완] — 기존 루프와 같은 형태).
      log({ route: dn.route, reason: dn.reason, corridor: cor, changedCount: Array.isArray(stR.changed) ? stR.changed.length : null, jobKey: j.jobKey, escalated: eF2 && dn.route === "precision" });
      if (dn.route === "park" || dn.route === "adjudicate") return parkR(dn.route === "park" ? dn.reason : "adjudicate-unreachable", route2);
      route2 = dn.route;
    }
    return parkR("route-loop-guard", route2);
  }
  return park((jj) => jj && { ...jj, phase: "parked", parkedReason: "attempt-state:" + a.phase, finishedAt: nowIso() }, "attempt-state");
}

// ── CLI 진입점(증분 4 — 발동 3지점이 공용으로 spawn하는 실행 표면) ────────────────
// node <브릿지 홈>/map-enrich.js run <repo> [--ws <ws>] [--slot ko|en] [--trigger <t>]
// 어댑터·Verifier 진입점은 bridge/enrich-providers.js에서 로드한다(설치본에도 함께 배포되므로 마켓
// 설치본에서도 실행된다 — 옛 주석의 'scripts/ 전용·비배포' 설명은 P8에서 이동하며 무효가 됐다).
// 파일이 없으면 adapter-missing park(설치가 온전하지 않다는 뜻). mode·readiness는 P7 뷰로 산출.
function cliMain(argv) {
  const cmd = argv[2];
  if (cmd !== "run" || !argv[3]) { process.stderr.write("사용: " + CL.bridgeCmd("map-enrich.js") + " run <repo> [--ws <ws>] [--slot ko|en] [--trigger <t>]\n"); return 2; }
  const repo = argv[3];
  const arg = (k, d) => { const i = argv.indexOf(k); return i > 0 && argv[i + 1] ? argv[i + 1] : d; };
  const ws = arg("--ws", repo);
  const slot = arg("--slot", "ko") === "en" ? "en" : "ko";
  const trigger = arg("--trigger", "cli");
  // mode·readiness(P7 뷰 — precision 지문은 실행 해석 보유 시 주입·self는 기록 상태만[보수])
  const mode = CL.mapModeView(ws, undefined, slot).mode; // 담당도 받은 언어 칸에서(§4-6 — 저장소·동의 칸과 같은 칸 · 종전엔 전역 칸이라 칸이 갈리면 다른 칸의 담당으로 돌았다)
  let precisionFpNow;
  try { const inv = require(path.join(__dirname, "codex-bridge.js")).resolveCodex(); precisionFpNow = CL.precisionExecFp(inv); } catch { precisionFpNow = undefined; }
  const rv = CL.mapReadinessView({ precisionFpNow });
  // [2단계 묶음 1-나 · 3-2] 경로 판단의 '준비'=준비됨 또는 담당 일시 거절(routable) — 일시 거절은 '준비 안 됨' 보류를 만들지 않고, 부를지는 호출 직전 판단(enrichProviderGate)이 담당 상태로 정한다
  const readiness = { selfReady: rv.self.routable === true, economyReady: rv.economy.routable === true, precisionReady: rv.precision.routable === true, autoReady: rv.auto.routable === true };
  // 어댑터·verifier 로드(repo 실행 전용 — 부재는 실행기가 adapter-missing park로 정직 처리)
  let adapters = {}, askVerifier;
  try {
    const EP = require(path.join(__dirname, "enrich-providers.js")); // bridge 계층(설치본 실존 — 증분 4 1차 blocker⑤)
    adapters = EP.ENRICH_ADAPTERS;
    askVerifier = EP.askVerifierResolution;
  } catch { adapters = {}; askVerifier = undefined; }
  const r = runEnrich(repo, { ws, slot, mode, readiness, adapters, askVerifier, trigger });
  process.stdout.write(JSON.stringify(r) + "\n");
  return r.outcome === "applied" || r.outcome === "settled" || r.outcome === "noop" ? 0 : r.outcome === "busy" ? 3 : 1;
}

module.exports = { slotOf, readEnrichStop, readEnrichStopEx, clearEnrichStop, recordEnrichWait, issueDueWait, autoAskDue, verdictView, verdictFileFor, awaitingPlaces, verdictHints, autoRetryAttempt, callFailureCandidate, enrichProviderSlotState, CALL_REOPEN_REASONS, tickEnrichAlive, stallEvOf, closeEnrichAlerts, settleEnrichStop, settleEnrichStopOff, labelKeyOf, stopFileFor, notifyEnrichParked, staleNodeIdsFor, applyProtectPaths, itemRefIds, rotationRoomForAttempt, carryFileFor, readEnrichCarry, carryViewFor, commitCarry, makeEnrichScreen, liveAnchorPathsOf, CACHEDIR_SIG, quarantineLedger, expireOrphanedVerifierPending, enrichOwnedPatchIds, consentGenFloor, ledgerLockStaleKind, reopenForRetry, RESUME_KINDS, quoteMatchAfter, quoteInExcerpt, quoteInFile, citationSummaryFor, excerptBaseRefFor, excerptCfgFor, validateJob, fillExpectFromSnapshot, DROP_STAGES, evidenceMismatchDetail, validFailureDetail, retryPauseMs, ENRICH_DIR, answerableInput, detFileNodeId, enrichTempIdMap, applyEnrichPayloadIds, fileNodePathKey, readConsumedBaseline, writeConsumedBaseline, expandChangedWithConsumedDelta, consumedFileFor, repoKeyFor, consentFileFor, jobFileFor, deferredFileFor, readEnrichConsent, grantEnrichConsent, revokeEnrichConsent, findGrant, readEnrichJob, updateEnrichJob, readDeferred, settleItemDeferred, deferredSummary, enrichOutcomeSummary, recoverDeferredCalls, beginDeferredCall, finishDeferredCall, retryDeferredResolutions, jobKeyOf, jobSeedOf, jobRunIdOf, detPatchId, validateEnrichResult, toPatchV2, evidenceKindOf, appendRouteLog, historylessChanges, computeSourceFp, runEnrich, cliMain, ROUTE_LOG, JOB_PHASES, ATTEMPT_PHASES, ENRICH_TARGET_OPS };

if (require.main === module) process.exit(cliMain(process.argv));
