/*
 * 자료 패키지 빌더 드라이버(Phase 1, 개발용 CLI) — 결정론 수집만 하고 조립은 정본(out/scope-package.js)에 맡긴다.
 * 사용: node <브릿지 홈>/scope-package.js <repo경로> [--json]
 *   기본 출력=탐색자에게 먹일 마크다운(Phase 2 self 팔 실험의 입력). --json이면 구조체 그대로.
 * 수집원(전부 로컬): git status/diff/log(이력) · git grep(바뀐 식별자 역참조, untracked는 제외되므로 diff에 이미 포함) ·
 *   package.json test 체인+tests 글롭 · ~/.codex-bridge/integrity.json 최근 실패 · (있으면) MAP.md/docs/MAP.md.
 */
const fs = require("fs");
const path = require("path");
const SELF_CMD = 'node "' + String(process.argv[1] || __filename).replace(/\\/g, "/") + '"'; // 실행 안내=실제로 부른 경로(설치본·래퍼 어느 쪽이든 그대로) — 정찰 층 이관 2026-09-16
const os = require("os");
const { spawnSync } = require("child_process");
const { extractDiffTokens, buildPackage, renderPackageMarkdown, redactSensitiveDiff, isSensitivePath, PKG_DEFAULTS } = require(path.join(__dirname, "scope-package-core.js"));
const { parseGitLog, suggest } = require(path.join(__dirname, "scope-ledger-core.js"));
const { parseEventsJsonl, deriveLedger, selectForPackage } = require(path.join(__dirname, "ledger-events-core.js"));
const { readLedgerEventsText, appendLedgerEvent, loadLang, INTEGRITY_FILE, CONTRACTS_DIR } = require(path.join(__dirname, "contract-lib.js"));

// 관측 장부 선별 — 이벤트(append-only)에서 상태를 유도해 씨앗 관련·신뢰 차선 위주로 꾸러미에 동봉할 몫만 고른다.
// 장부가 없거나 읽기 실패면 null(주입 0) — 장부 문제가 꾸러미 생성을 막지 않는다.
// 동봉된 항목은 'attached' 이벤트로 적재 — 이후 지도/검증이 이 항목을 되읊어도 '주입분 메아리'를
// 강화 신호에서 제외할 수 있게(자기강화 순환 차단의 재료 — 판정은 확인 신호 배선 단계에서).
// record=false: 선별만 하고 '동봉됨'(attached)을 적지 않는다 — 꾸러미가 정찰에게 가지 않는 수집(정찰 실패·건너뜀 때 기계 후보 목록만 쓰는 대신 전달 · §13-9)
function ledgerForPackage(repo, seeds, record) {
  try {
    const raw = readLedgerEventsText(repo);
    if (!raw.trim()) return null;
    const sel = selectForPackage(deriveLedger(parseEventsJsonl(raw).events), seeds || []);
    if (record === false) return sel;
    try {
      const now = new Date().toISOString();
      for (const e of [].concat(sel.trusted, sel.reference, sel.disputed)) appendLedgerEvent(repo, { ts: now, type: "attached", sig: e.sig, from: "package" });
    } catch { /* 적재 실패 무해 */ }
    return sel;
  } catch { return null; }
}

// 수집 본체 — self/DeepSeek 팔 러너가 require해서 재사용(Phase 2). CLI 실행은 하단 main 가드.
// opts.noAttach: 관찰 일지에 '동봉됨'을 적지 않음(꾸러미를 정찰에게 보내지 않고 기계 후보 목록만 쓸 때 — §13-9 대신 전달)
function collectPackage(repo, opts) {
  const noAttach = !!(opts && opts.noAttach);
  // safe.directory: 저장소 소유자가 실행 계정과 다른 환경(검증 샌드박스·CI·공유 폴더)에서 git이 'dubious ownership'으로
  // 거부하면 수집기 전체가 죽는다(Codex 실패 재현) → 이 저장소에 한해 신뢰 지시(전역 설정은 안 건드림).
  const safe = "safe.directory=" + String(repo).replace(/\\/g, "/");
  // [묶음 4 · E8] 출력 버퍼 64MiB — 기본 1MiB 를 넘는 출력(긴 범위 diff 등)이 오류로 통째 null 이 되던 것(실제 확인: 154커밋 범위 diff 0자). 꾸러미 크기는 아래 기존 상한이 자름.
  const git = (args) => { const r = spawnSync("git", ["-c", safe, "-C", repo, ...args], { encoding: "utf8", timeout: 30000, windowsHide: true, maxBuffer: 64 * 1024 * 1024 }); return r.status === 0 && !r.error ? String(r.stdout || "") : null; };
  const head = (git(["rev-parse", "HEAD"]) || "").trim();
  if (!head) return collectPackageHistoryless(repo); // 이력(git) 없음 → 무이력 모드 폴백(최근 수정 파일 기준 축소 꾸러미)

// seeds: 작업트리 변경(-z, rename은 새 경로)
// [§9 D-2] -uall — 통째로 새로 생긴 폴더도 안의 파일까지 펼친다(자동 정찰 지문 scout-auto·기준 비교 scout-basis 와 같은 범위).
// [§9 D-1] 하네스 지도 폴더(project-map/)는 씨앗에서 뺀다(자동 정찰·자동 보강과 같은 규칙) · 커밋 전 새 파일(??)은 거르기를 거친다.
const stz = git(["status", "--porcelain", "-z", "-uall"]) || "";
const toks = stz.split("\0").filter(Boolean);
const seeds = [];
const untracked = [], stagedNew = [];
let harnessMapN = 0;
for (let i = 0; i < toks.length; i++) {
  const t = toks[i]; const status = t.slice(0, 2); const p = t.slice(3);
  if (/[RC]/.test(status)) i++;
  if (!p || /\/$/.test(p)) continue;
  if (isHarnessMapPath(p)) { harnessMapN++; continue; }
  if (status === "??") { untracked.push(p); continue; }
  if (status[0] === "A") stagedNew.push(p);
  seeds.push(p);
}
const screenNew = screenNewFiles(repo, untracked);
for (const p of screenNew.listed) seeds.push(p);
// [RULE-SUPPLY-REDESIGN 묶음 4 · E8] 직전 지도 이후 커밋된 변경도 본다 — 씨앗=직전 지도 기준 커밋..HEAD 변경 파일 ∪ 작업트리 변경,
// diff=기준 커밋 대비(작업트리 포함). 기준 커밋이 없어졌거나 지금 이력의 조상이 아니면(이력 재작성·브랜치 전환) 지금 방식으로 떨어지고
// 그 사실을 꾸러미(간주 기준 줄)·지도 메타에 적는다. 직전 지도가 없거나 무이력 지도면 지금 방식 그대로(적을 것 없음). 크기는 기존 상한(diff 글자 수 등) 안.
const range = seedRangeFor(git, repo, head, seeds);
for (const p of range.committed) if (!seeds.includes(p)) { if (isHarnessMapPath(p)) { harnessMapN++; continue; } seeds.push(p); }
// 신선도 기준선 — seed '확정 직후' 캡처(러너가 AI 응답 뒤 재조사하면 diff 수집~응답 사이 삭제/복원이 오분류 —
// Codex 반례 2026-07-10). basisTs=이 시점(이후 mtime 변경은 전부 신호), seedMissing='없음'을 ENOENT만으로 판정
// (접근 오류를 없음으로 확정 금지 — 그 외 오류면 seedMissing만 생략·basisTs는 유지[삭제 판정만 불가]).
const baseline = captureSeedBaseline(repo, seeds);

// diff: unstaged+staged 합본(untracked 새 파일 내용은 diff에 안 나오나 seed 목록에는 있음 — 정직 한계로 꾸러미 각주가 커버)
// 민감 범주(env/키/토큰류) 파일 섹션은 여기서 제외 — 꾸러미는 외부 탐색자(API)까지 가므로, 토큰 추출 '전'에 잘라
// 비밀값 파편이 역참조 씨앗으로도 새지 않게 한다(§3.2). 제외 목록은 꾸러미에 정직 표기.
// [E8] 기준 커밋 대비 — 작업트리 부분(지금 고치는 것 · 종전과 같은 두 호출)을 먼저, 직전 지도 이후 커밋된 부분(기준..HEAD)을 뒤에 붙인다:
// 글자 상한(maxDiffChars)으로 잘릴 때 지금 작업이 먼저 남게. 커밋된 부분을 못 읽으면(시간·판독 실패) 그 사실을 꾸러미에 적는다.
// [§9 D-1] 하네스 지도 폴더 변경은 변경 내용에서도 뺀다(pathspec 제외 — 지도 자체는 꾸러미의 지도 칸으로 따로 감)
const NO_MAP = ["--", ".", ":(exclude)project-map"];
const wtDiff = (git(["diff", ...NO_MAP]) || "") + "\n" + (git(["diff", "--cached", ...NO_MAP]) || "");
const committedDiff = range.base ? git(["diff", range.base, "HEAD", ...NO_MAP]) : "";
// [§13-7 D-3] 커밋 전 새 파일 앞부분 — 지금 고치는 것(작업트리·스테이지) 뒤 · 직전 지도 뒤 커밋분 앞(앞 2만 자 자르기에서 지금 작업이 먼저 남게).
// 이름 뽑기·이름 참조·받을 때 바뀐 파일 비교도 이 구획을 포함해서 한다(커밋된 새 파일이 이미 변경 내용 전체로 들어가는 것과 같은 대우).
const newHeads = newFileHeads(repo, screenNew.listed);
const raw = wtDiff + (newHeads.text ? "\n" + newHeads.text : "") + (committedDiff ? "\n" + committedDiff : "");
// [묶음 C §8-4] 실제로 읽은 변경 내용에 이름이 나온 파일 — 목록을 정한 뒤·변경 내용을 읽기 전에 새로 고쳐진 파일까지(정찰 결과의 기준 비교 대상 · 로컬 작업 기록에만)
let diffFiles = null; try { diffFiles = require(path.join(__dirname, "scout-basis.js")).diffFilesOf(raw); } catch { diffFiles = null; }
const { text: diffText, excluded: sensitiveExcluded } = redactSensitiveDiff(raw);

// 바뀐 식별자 → 저장소 역참조(git grep -l, tracked 한정) — seed 파일 자신은 제외
const tokens = extractDiffTokens(diffText);
const seedSet = new Set(seeds.map((s) => s.replace(/\\/g, "/").toLowerCase()));
const tokenHits = [];
const droppedTokens = [];
for (const { token } of tokens) {
  const out = git(["grep", "-l", "-F", "--", token]);
  if (out === null) continue;
  const files = out.split(/\r?\n/).filter(Boolean)
    .filter((f) => !seedSet.has(f.replace(/\\/g, "/").toLowerCase()))
    .filter((f) => !isHarnessMapPath(f)); // [§9 D-1] 씨앗에서 뺀 하네스 지도 폴더가 역참조로 다시 들어오지 않게(편재 판정도 뺀 뒤에 셈 · 구현 검증 4회차)
  if (!files.length) continue;
  // 편재 필터: 참조 파일이 상한을 넘는 토큰은 '어디에나 있는 말'(test·node류)이라 결합 증거가 안 됨 —
  // 단어 목록 하드코딩 대신 실측(참조 수) 기준으로 제외하고, 제외 사실은 꾸러미에 정직 표기.
  if (files.length > PKG_DEFAULTS.maxGrepFilesPerToken) { droppedTokens.push(token); continue; }
  tokenHits.push({ token, files, truncated: false });
}

// co-change(L0 채굴기 재사용)
const logOut = git(["log", "--no-merges", "--first-parent", "--pretty=format:%H|%ct|%s", "--name-only", "-n", "300"]);
const coChange0 = logOut ? suggest(parseGitLog(logOut), seeds) : null;
// [§9 D-1] 과거 함께 변경 후보에서도 하네스 지도 폴더는 뺀다(지도는 지도 칸으로 · 구현 검증 4회차 재유입 지적)
const coChange = coChange0 && Array.isArray(coChange0.candidates) ? { ...coChange0, candidates: coChange0.candidates.filter((c) => !(c && isHarnessMapPath(c.file))) } : coChange0;

  // 관측 장부 선별은 한 번만(선별이 'attached' 이벤트를 적재하므로 두 번 부르면 두 번 쌓임) — 꾸러미 칸과 기계 후보의 아는 연결이 같은 선별분을 쓴다
  const ledger = ledgerForPackage(repo, seeds, !noAttach);
  // [§13 R-1·R-2] 기계 후보 목록 — 판정 모듈이 없거나(부분 배포) 실패하면 칸 없이 지금 꾸러미 그대로
  const newForCo = [...screenNew.kept, ...stagedNew, ...range.committedNew];
  const knownOut = {}; // [§10 묶음 E] 이미 아는 상대 파일(받은 자료 기록 · 로컬 전용 — 꾸러미 본문에는 안 실음)
  const machine = machineListFor(repo, git, { seeds, tokenHits, coChange, ledger, newFiles: newForCo, untrackedKept: screenNew.kept, knownOut });
  const notices = [];
  if (screenNew.excludedTotal) notices.push("커밋 전 새 파일 " + screenNew.excludedTotal + "개 뺌 — " + screenNew.excludedParts.join(" · ") + " (이름은 적지 않음)");
  if (screenNew.overflow) notices.push("커밋 전 새 파일 이름 " + screenNew.kept.length + "개 중 " + screenNew.listed.length + "개만 실음(외 " + screenNew.overflow + "개)");
  if (screenNew.unscreened) notices.push("커밋 전 새 파일이 너무 많아 " + screenNew.unscreened + "개는 거르지도 싣지도 않음(앞 " + SCREEN_MAX + "개만 봄)");
  if (harnessMapN) notices.push("하네스 지도 폴더(project-map/) 변경 파일 " + harnessMapN + "개 뺌(지도는 지도 칸으로)");
  if (newHeads.sensitive) notices.push("커밋 전 새 파일 " + newHeads.sensitive + "개는 민감 범주라 앞부분을 싣지 않음(이름도 가림)");
  if (newHeads.tooBig) notices.push("커밋 전 새 파일 " + newHeads.tooBig + "개는 " + Math.round(HL.maxFileBytes / 1024) + "KB 를 넘어 앞부분을 싣지 않음");
  // 거르기에서 뺀 새 파일은 테스트 목록에서도 빼서 이름이 다시 나오지 않게(구현 검증 4회차 — tests/ 아래 설치 압축 파일 등)
  const pkg = buildPackage({ repo, head, seeds, diffText, tokenHits, droppedTokens, coChange, ...collectCommon(repo, { skip: new Set(screenNew.excludedPaths.map((p) => String(p).replace(/\\/g, "/").toLowerCase())) }), ledger, sensitiveExcluded, basisNote: range.note, machine, notices });
  if (pkg && pkg.meta) Object.assign(pkg.meta, baseline, { seedRange: range.meta }, Array.isArray(diffFiles) ? { diffFiles } : {}); // 러너가 지도 메타로 그대로 저장(scoutMapStatus의 신선도 기준) · [E8] 씨앗 범위 기록 · [묶음 C] 변경 내용의 파일 이름
  // [§13-7 D-5] 받은 자료 기록 — 지도 메타·작업 기록·정찰 카드 '받은 자료' 줄의 재료(로컬 기록 전용 · machine.paths 는 가리기 전 실제 경로)
  if (pkg && pkg.meta) {
    const c = screenNew.counts || {};
    // 새 파일 앞부분 수는 '실제로 보낸 것' — 앞 2만 자 자르기 뒤 꾸러미 변경 내용 칸에 머리줄과 본문 한 줄 이상이 남은 구획만 센다
    // (구현 검증 2회차: 추적 변경이 길어 새 파일 구획이 통째로 잘려도 만든 수로 세어 카드가 '새 파일 1개 앞부분'을 거짓으로 보였음)
    const sentHeads = sentNewHeads(pkg.diff);
    pkg.meta.input = {
      diffChars: diffText.length, sentChars: String(pkg.diff || "").length, cut: String(pkg.diff || "").length < diffText.length,
      newFiles: { kept: screenNew.kept.length, listed: screenNew.listed.length, withBody: sentHeads, bodyBuilt: newHeads.withBody, overflow: screenNew.overflow, unscreened: screenNew.unscreened },
      excluded: { binary: c.binary || 0, checksum: c.checksum || 0, ignored: c.ignored || 0, toolCache: c.toolCache || 0, harnessMap: harnessMapN, sensitive: sensitiveExcluded.length + newHeads.sensitive },
      // lines = 꾸러미 1-1 칸에 실린 목록 줄 그대로(민감 경로는 '(가림)' · 근거 글 포함) — 턴 끝 전달의 '기계 후보 상위' 묶음·대신 전달의 줄 재료(§13-9)
      machine: machine ? { shown: machine.shown, total: machine.total, paths: Array.isArray(machine.paths) ? machine.paths.slice() : [], lines: Array.isArray(machine.lines) ? machine.lines.slice() : [] } : null,
      // [§10 묶음 E · E-3] 꾸러미를 모은 순간 씨앗과 이어진 이미 아는 상대 파일(소문자 정규화 경로 · 최대 500 · 넘으면 knownTruncated — 목록 밖은 '확인 불가')
      // 판정 모듈이 없거나 지도·일지를 못 읽어 계산하지 못했으면 칸 없음(효과 통계에서 '확인 불가')
      ...(Array.isArray(knownOut.partners) ? { knownPartners: knownOut.partners, ...(knownOut.truncated ? { knownTruncated: true } : {}) } : {}),
    };
  }
  if (pkg && pkg.meta && range.base && committedDiff === null) { pkg.meta.truncations.push("직전 지도 이후 커밋된 변경의 diff 를 읽지 못함 — 작업트리 diff·씨앗 목록만"); pkg.meta.seedRange.committedDiff = "unreadable"; }
  return pkg;
}

// [묶음 4 · E8] 씨앗 범위 — 직전 지도(이 저장소의 가장 최근 저장 지도) 메타의 기준 커밋(head)부터.
// 반환 { base(쓸 수 있는 기준 커밋 · 아니면 ""), committed(기준..HEAD 변경 파일), note(꾸러미 간주 기준 줄 · 지금 방식이면 ""), meta(지도 메타 seedRange) }.
// 기준 커밋 검사: 지도 신선도 판정(scoutMapStatus)의 형식(7~40 hex·0만은 무이력)·존재(cat-file -e) 검사에, 여기서 지금 HEAD 의 조상 검사(merge-base --is-ancestor)를 더한다(신선도 판정에는 조상 검사가 없다).
function seedRangeFor(git, repo, head, wtSeeds) {
  const none = { base: "", committed: [], committedNew: [], note: "", meta: { mode: "worktree" } };
  // 지도 보관 모듈은 쓸 때만 읽는다 — 일부 파일이 빠진 낡은 배포에서도 꾸러미 수집이 죽지 않고 지금 방식으로(부분 배포 실물 시험 p3b-stage1 [14])
  let prev = null; try { prev = require(path.join(__dirname, "scout-store.js")).latestMapMeta(repo); } catch { prev = null; }
  const b = prev && typeof prev.head === "string" ? prev.head.trim() : "";
  if (!/^[0-9a-f]{7,40}$/i.test(b) || /^0+$/.test(b)) return none; // 직전 지도 없음·무이력 지도·옛 메타
  const short = b.slice(0, 7);
  const fallback = (why) => ({ base: "", committed: [], committedNew: [], note: "직전 지도 기준 커밋 " + short + " 을(를) 지금 이력에서 찾을 수 없어(" + why + ") 작업트리 변경만 봤다", meta: { mode: "worktree", fallback: why, prevHead: b } });
  if (git(["cat-file", "-e", b + "^{commit}"]) === null) return fallback("기준 커밋 없음 — 이력 재작성 등");
  if (b === head || (head && head.startsWith(b))) return { base: "", committed: [], committedNew: [], note: "", meta: { mode: "worktree", prevHead: b, sameHead: true } }; // 직전 지도 뒤 커밋 없음=지금 방식과 같음
  if (git(["merge-base", "--is-ancestor", b, "HEAD"]) === null) return fallback("지금 HEAD 의 조상이 아님 — 이력 재작성·브랜치 전환 등");
  const out = git(["diff", "--name-only", "-z", b, "HEAD"]);
  if (out === null) return fallback("변경 목록 판독 실패");
  const committed = out.split("\0").filter((p) => p && !/\/$/.test(p));
  const wtSet = new Set((wtSeeds || []).map((p) => p.replace(/\\/g, "/").toLowerCase()));
  const nNew = committed.filter((p) => !wtSet.has(p.replace(/\\/g, "/").toLowerCase())).length;
  // [§13 R-2] 기준..HEAD 에서 새로 생긴 파일(새 파일 동반 재료) — 판독 실패면 없음으로(목록이 덜 찰 뿐 꾸러미는 그대로)
  const addOut = git(["diff", "--name-only", "--diff-filter=A", "-z", b, "HEAD"]);
  const committedNew = addOut === null ? [] : addOut.split("\0").filter((p) => p && !/\/$/.test(p) && !isHarnessMapPath(p));
  return { base: b, committed, committedNew, note: "직전 지도(기준 커밋 " + short + ") 이후 커밋된 변경 " + committed.length + "개(작업트리와 겹치지 않는 것 " + nNew + "개) + 작업트리 변경 " + (wtSeeds || []).length + "개 · diff 는 기준 커밋 대비(작업트리 포함)", meta: { mode: "since-map", base: b, committed: committed.length } };
}

// [§9 D-1] 하네스가 만드는 지도 폴더 — 자동 정찰(scout-auto codeChanges)·자동 보강(map-enrich)·map-runtime 과 같은 규칙으로 씨앗·변경 내용에서 뺀다
function isHarnessMapPath(p) { return /^project-map\//i.test(String(p || "").replace(/\\/g, "/").replace(/^\.\//, "")); }

// [§9 D-1·D-2] 커밋 전 새 파일(??) 거르기 — ① 무시 규칙 ② 도구 캐시 표식 폴더 ③ 이진은 자동 보강 입력과 같은 판정(map-enrich makeEnrichScreen),
// ④ 체크섬 목록은 내용 모양으로(scout-input isChecksumList · 64KB 이하만 읽음 — 파일 이름 목록을 박지 않음). 남은 것 중 이름은 최대 NEW_FILES_MAX 개까지 씨앗으로.
// 판정 모듈이 없으면(부분 배포) 그 거르기만 건너뛴다 — 꾸러미 수집은 막지 않음.
const NEW_FILES_MAX = 60, CHECKSUM_READ_MAX = 64 * 1024, SCREEN_MAX = 2000;
function screenNewFiles(repo, untracked) {
  // 거르기 비용 상한 — 무시 규칙 없는 큰 새 폴더(빌드 산출물 등)에서 파일마다 앞부분을 읽는 일이 끝없이 늘지 않게 앞 SCREEN_MAX 개만 거르고, 나머지는 이름도 싣지 않고 개수만 고지
  const all = (untracked || []).slice();
  const unscreened = Math.max(0, all.length - SCREEN_MAX);
  const screened = all.slice(0, SCREEN_MAX);
  let kept = screened.slice();
  const counts = { binary: 0, ignored: 0, toolCache: 0, checksum: 0 };
  try {
    const sp = require(path.join(__dirname, "map-enrich.js")).makeEnrichScreen(repo).split(kept);
    if (sp && Array.isArray(sp.kept)) { kept = sp.kept; counts.binary = sp.counts.binary || 0; counts.ignored = sp.counts.ignored || 0; counts.toolCache = sp.counts.toolCache || 0; }
  } catch { /* 판정 모듈 없음 — 이진·무시·도구 캐시 거르기 생략 */ }
  let isChecksumList = null; try { isChecksumList = require(path.join(__dirname, "scout-input.js")).isChecksumList; } catch { isChecksumList = null; }
  if (typeof isChecksumList === "function") {
    kept = kept.filter((p) => {
      try {
        const abs = path.join(repo, p); const st = fs.statSync(abs);
        if (st.isFile() && st.size > 0 && st.size <= CHECKSUM_READ_MAX && isChecksumList(fs.readFileSync(abs, "utf8"))) { counts.checksum++; return false; }
      } catch { /* 판독 실패=그대로 둠 */ }
      return true;
    });
  }
  const parts = [["이진", counts.binary], ["체크섬 목록", counts.checksum], ["무시 규칙", counts.ignored], ["도구 캐시", counts.toolCache]].filter((x) => x[1] > 0).map((x) => x[0] + " " + x[1]);
  const listed = kept.slice(0, NEW_FILES_MAX);
  const keptSet = new Set(kept);
  const excludedPaths = screened.filter((p) => !keptSet.has(p)); // 내부용(다른 칸 재유입 막기) — 꾸러미에는 싣지 않음
  return { kept, listed, overflow: kept.length - listed.length, unscreened, excludedPaths, excludedTotal: counts.binary + counts.checksum + counts.ignored + counts.toolCache, excludedParts: parts, counts };
}

// [§13-7 D-3] 커밋 전 새 파일 앞부분 구획 — 거르기를 통과해 이름이 실린 새 파일(listed)만. 민감 범주는 본문을 만들지 않고 개수만,
// 512KB(HL.maxFileBytes — 무이력 발췌와 같은 상한)를 넘는 파일도 본문 없이 개수만. 파일당 앞 HL.excerptChars(4,000)자.
// 구획 모양은 git 의 새 파일 diff 와 같다(diff --git 머리 · /dev/null · @@ · 줄마다 '+') — 민감 구획 빼기·이름 뽑기·변경 파일 이름 읽기가 그대로 동작.
function newFileHeads(repo, files) {
  let text = "", withBody = 0, sensitive = 0, tooBig = 0;
  for (const f of files || []) {
    if (isSensitivePath(f)) { sensitive++; continue; }
    let body;
    try {
      const abs = path.join(repo, f); const st = fs.statSync(abs);
      if (!st.isFile()) continue;
      if (st.size > HL.maxFileBytes) { tooBig++; continue; }
      body = fs.readFileSync(abs, "utf8");
    } catch { continue; } // 그사이 지워짐·판독 실패 — 이름은 씨앗에 그대로
    if (!body) continue; // 빈 새 파일 — 실을 앞부분이 없음(이름은 씨앗에)
    const p = String(f).replace(/\\/g, "/");
    const head = body.slice(0, HL.excerptChars).replace(/\r\n/g, "\n");
    const lines = head.replace(/\n$/, "").split("\n");
    text += "diff --git a/" + p + " b/" + p + "\nnew file mode 100644 (커밋 전 새 파일 · 앞부분 " + Math.min(body.length, HL.excerptChars) + "/" + body.length + "자)\n--- /dev/null\n+++ b/" + p + "\n@@ -0,0 +1," + lines.length + " @@\n" + lines.map((l) => "+" + l).join("\n") + "\n";
    withBody++;
  }
  return { text, withBody, sensitive, tooBig };
}

// [§13-7 D-5] 실제로 보낸 새 파일 앞부분 수 — 꾸러미 변경 내용 칸(자르기 뒤)에서 새 파일 구획 머리줄이 온전히 남고, 그 뒤 '+' 줄들에
// 원래 내용 글자가 한 자 이상 남은 구획만 센다(구현 검증 2회차: 통째로 잘린 구획을 셈 · 3회차: 첫 '+' 바로 뒤에서 끊겨 내용 0자인 구획을 셈).
const NEW_HEAD_RE = /^diff --git [^\n]*\nnew file mode 100644 \(커밋 전 새 파일 · 앞부분 \d+\/\d+자\)\n--- \/dev\/null\n\+\+\+ b\/[^\n]*\n@@ [^\n]* @@\n/;
function sentNewHeads(diff) {
  return String(diff || "").split(/^(?=diff --git )/m).filter((part) => {
    const h = NEW_HEAD_RE.exec(part); if (!h) return false;
    return part.slice(h[0].length).split("\n").some((l) => l.startsWith("+") && l.length > 1);
  }).length;
}

// [§13 R-1·R-2] 기계 후보 목록 — 이미 아는 연결(지도 topology 의 살아 있는 연결 + 관찰 일지 확인됨·참고 짝) · 바뀐 이름을 쓰는 파일(tokenHits) ·
// 새 파일 동반(이번 새 파일이 생긴 폴더에 과거 새 파일이 생길 때 함께 고친 파일 — git 이력) · 과거 함께 변경(coChange) 을 점수로 합쳐 줄을 만든다(bridge/scout-input.js).
// 판정 모듈이 없거나 실패하면 null(칸 없이 지금 꾸러미 그대로).
function machineListFor(repo, git, o) {
  let SI; try { SI = require(path.join(__dirname, "scout-input.js")); } catch { return null; }
  try {
    const { isMechanicalCommit } = require(path.join(__dirname, "scope-ledger-core.js"));
    const newFiles = o.newFiles || [];
    let newCo = [];
    if (newFiles.length) {
      const hist = SI.parseGitLogStatus(git(["-c", "core.quotepath=false", "log", "--no-merges", "--first-parent", "--pretty=format:%H|%ct|%s", "--name-status", "-n", "300"]) || "");
      newCo = SI.newFileCoChange(hist, newFiles, { exclude: o.seeds, isMechanical: isMechanicalCommit });
    }
    let topo = null, topoBad = false; // 지도 없음(파일 없음)과 지도 판독 막힘(있는데 못 읽음)을 가른다 — 막힘이면 이미 아는 연결을 남기지 않음('확인 불가' · §10-2 E-3)
    try { topo = JSON.parse(fs.readFileSync(path.join(repo, "project-map", "topology.json"), "utf8")); } catch (e) { topo = null; topoBad = !(e && e.code === "ENOENT"); }
    const entries = o.ledger ? [].concat(o.ledger.trusted || [], o.ledger.reference || []) : [];
    const K = SI.knownLinks({ topology: topo, seeds: o.seeds, ledgerPairs: SI.ledgerPairsOf(entries, o.seeds) });
    // [§10 묶음 E · E-3] 꾸러미를 모은 순간 씨앗과 이어진 '이미 아는 상대 파일' — 효과 통계 '새로 찾은 곳'의 판정 기준(전달 순간 다시 읽으면
    // 이번 정찰이 처음 찾은 연결까지 '이미 앎'이 되므로 이 순간 것을 남긴다 · 설계 검증 1회차). 목록 칸이 없어도(후보 0) 남긴다.
    if (o.knownOut && !topoBad) { const all = new Set(); for (const set of K.partners.values()) for (const k of set) all.add(k); o.knownOut.partners = [...all].slice(0, 500); o.knownOut.truncated = all.size > 500; }
    // 지금 저장소 파일 목록을 못 읽으면 칸을 빼고 지금 꾸러미로(목록 없이는 지워진 옛 경로를 걸러 낼 수 없음 — 구현 검증 4회차)
    const ls = git(["ls-files", "-z"]);
    if (ls === null) return null;
    const fileList = ls.split("\0").filter(Boolean).filter((f) => !isHarnessMapPath(f)).concat(o.untrackedKept || []);
    const mc = SI.machineCandidates({ seeds: o.seeds, knownPartners: K.partners, tokenHits: o.tokenHits || [], newFileCo: newCo, coChange: o.coChange, fileList, isSensitive: isSensitivePath });
    return mc && mc.shown > 0 ? { text: mc.text, shown: mc.shown, total: mc.total, overflow: mc.overflow, longOmitted: mc.longOmitted, paths: Array.isArray(mc.listed) ? mc.listed.slice() : [], lines: Array.isArray(mc.lines) ? mc.lines.slice() : [] } : null;
  } catch { return null; }
}

// 신선도 기준선 캡처 — seed 확정 직후 1회. 기준 시각(basisTs)은 stat 순회 '전' 확보해 항상 반환 —
// 순회 오류로 시각까지 버리면 판독기가 저장 시각(ts)으로 폴백해 AI 응답 대기 중 변경이 fresh로 숨는다(Codex 반례).
// '없음'은 ENOENT만, 그 외 오류(EACCES/ENOTDIR류)는 seedMissing만 생략(삭제 판정만 불가 — mtime 신호는 유지).
function captureSeedBaseline(repo, seeds) {
  const basisTs = new Date().toISOString();
  try {
    const missing = [];
    const hashes = {};
    for (const sd of (seeds || [])) {
      try {
        const abs = path.join(repo, sd);
        const st0 = fs.statSync(abs);
        // 내용 지문(L1-C: 빌드가 mtime만 바꾼 '거짓 stale' 판별용). 부분 해시 금지 — 앞부분만 해시하면 그 뒤만
        // 바뀐 파일이 거짓 fresh(Codex 반례). 예산(2MB) 이내만 '전체' 해시, 초과는 미기록(신선도는 mtime 판정 유지).
        // 해시 도중 파일이 바뀌면(전후 stat 불일치) 지문을 남기지 않는다(오염 지문 방지).
        if (st0.size <= 2 * 1024 * 1024) {
          try {
            const h = require("crypto").createHash("sha1").update(fs.readFileSync(abs)).digest("hex");
            const st1 = fs.statSync(abs);
            if (st1.size === st0.size && st1.mtimeMs === st0.mtimeMs) hashes[sd] = h;
          } catch { /* 지문 실패는 그 seed만 미기록(mtime 판정 유지) — 기준선 전체를 버리지 않음 */ }
        }
      } catch (e) { if (e && e.code === "ENOENT") missing.push(sd); else throw e; }
    }
    return { basisTs, seedMissing: missing, seedHashes: hashes };
  } catch { return { basisTs }; }
}

// 공용 수집(테스트 목록·최근 검증 실패·stable MAP) — git 경로와 무이력 경로가 공유.
function collectCommon(repo, opts) {
  const skip = opts && opts.skip instanceof Set ? opts.skip : null; // [§9 D-1] 거르기에서 뺀 새 파일(소문자 경로) — 테스트 목록에 다시 넣지 않음
  // 일반 테스트 파일 줄뿐 아니라 pytest 전용 탐지 줄(conftest.py · pytest.ini · pyproject.toml)에도 같은 제외(구현 검증 5회차 미완 수정)
  const skipped = (rel) => !!(skip && skip.has(String(rel).toLowerCase()));
  // tests: node 관행(package.json test 체인 + tests/*.test.* 글롭) + pytest 관행(test_*.py·*_test.py·conftest/pytest.ini)
  // — 대형 Python 서비스 실측(2026-07-08, tg-chat-engine)에서 pytest 테스트 다수를 '없음'으로 오보하던 결함.
  // 생태계 무한 나열은 안 함(실사용 범위 node+python) — 그 외 관행은 blindSpots가 정직 고지.
  const tests = [];
  try {
    const pj = JSON.parse(fs.readFileSync(path.join(repo, "package.json"), "utf8"));
    if (pj.scripts && typeof pj.scripts.test === "string") tests.push("npm test  ← " + pj.scripts.test.slice(0, 200));
  } catch { /* package.json 없음 */ }
  for (const dir of ["tests", "test"]) {
    try {
      const names = fs.readdirSync(path.join(repo, dir));
      for (const f of names) if ((/\.test\./.test(f) || /^test_.*\.py$/.test(f) || /_test\.py$/.test(f)) && !(skip && skip.has((dir + "/" + f).toLowerCase()))) tests.push(dir + "/" + f);
      if (names.includes("conftest.py") && !skipped(dir + "/conftest.py")) tests.push("pytest  ← " + dir + "/conftest.py 실재");
    } catch { /* 폴더 없음 */ }
  }
  try { if (fs.existsSync(path.join(repo, "pytest.ini")) && !skipped("pytest.ini")) tests.push("pytest  ← pytest.ini 실재"); } catch { /* 무해 */ }
  try { if (!skipped("pyproject.toml") && /\[tool\.pytest/.test(fs.readFileSync(path.join(repo, "pyproject.toml"), "utf8"))) tests.push("pytest  ← pyproject.toml [tool.pytest]"); } catch { /* 없음 */ }
  if (tests.length > 40) { const n = tests.length; tests.length = 40; tests.push(`(…외 ${n - 40}개 — 상한 절단)`); }

  // 최근 검증 실패/미완(무결성 기록) — 이 repo '소유' ws들의 것(P1-③ 귀속, 감사 2026-07-10): 실패는 '연 폴더(ws)'
  // 소유로 기록되는데 종전 필터는 repo 키만 봐서, 세션 폴더≠개발 레포 구성에선 지도의 핵심 입력(최근 실패)이
  // 영영 안 실렸다. 소유 ws = repo 자신 + 계약(scoutRepo)이 이 repo를 가리키는 모든 세션 폴더(계약 폴더 역추적).
  // 경로도 os.homedir 하드코딩 → CODEX_BRIDGE_HOME 존중(INTEGRITY_FILE)으로 교정(테스트 격리·이식성).
  let recentFailures = [];
  try {
    const j = JSON.parse(fs.readFileSync(INTEGRITY_FILE, "utf8"));
    const norm = (p) => path.normalize(p || "").replace(/[\\/]+$/, "").toLowerCase();
    const owners = new Set([norm(repo)]);
    try {
      for (const f of fs.readdirSync(CONTRACTS_DIR)) {
        if (!f.endsWith(".json")) continue;
        try {
          const o = JSON.parse(fs.readFileSync(path.join(CONTRACTS_DIR, f), "utf8"));
          if (o && typeof o.scoutRepo === "string" && o.scoutRepo.trim() && norm(o.scoutRepo) === norm(repo) && typeof o.workspace === "string" && o.workspace.trim()) owners.add(norm(o.workspace));
        } catch { /* 깨진 계약 — 무시 */ }
      }
    } catch { /* contracts 폴더 없음 */ }
    recentFailures = (j.events || [])
      .filter((e) => (e.workspace && owners.has(norm(e.workspace))) && (e.kind === "verify-incomplete" || (e.kind === "verdict-nonclean" && e.severity === "error"))) // 무귀속(workspace 없는 구버전) 이벤트는 제외 — 타 프로젝트 꾸러미 혼입 방지(과소 포함이 과대 혼입보다 안전·PRIVACY 고지와 정합, Codex 반례)
      .slice(-PKG_DEFAULTS.maxFailures)
      .map((e) => ({ ts: e.ts, kind: e.kind, detail: e.detail }));
  } catch { /* 없음 */ }

  // stable MAP(있으면) — P3b B-2: mapContentFor 어댑터 경유(legacy=기존 폴백 순서와 바이트 동일·v2=생성 뷰·
  // blocked=null+사유[blind spot 위장 금지]). require 실패=공통 원칙 (a) 읽기 폴백(전환 흔적 원시 검사).
  let mapContent = null, mapContentBlocked = null, mapContentBlockedKey = null;
  let adapterUsed = false;
  try {
    const MA = require(path.join(__dirname, "map-adapters.js"));
    const mc = MA.mapContentFor(repo);
    adapterUsed = true;
    if (mc.source === "blocked") { mapContentBlockedKey = mc.reasonKey || null; mapContentBlocked = mc.reason || ""; } // 키·원문 분리 보존(구현검증 1차 #4 — 소비처 번역 재료)
    else mapContent = mc.content;
  } catch { /* 낡은/손상 사본 — 아래 원시 검사 폴백 */ }
  if (!adapterUsed) {
    const s1 = (q) => { try { const st = fs.statSync(q); if (st.isFile()) return "present"; if (st.isDirectory()) { try { return fs.readdirSync(q).length > 0 ? "present" : "absent"; } catch { return "unreadable"; } } return "absent"; } catch (e) { return e && e.code === "ENOENT" ? "absent" : "unreadable"; } }; // 3상태(구현검증 2차 #3)
    const aT = s1(path.join(repo, "project-map", "authority.json")), bT = s1(path.join(repo, "project-map", "authority-history"));
    const trace = (aT === "present" || bT === "present") ? "present" : (aT === "unreadable" || bT === "unreadable") ? "unreadable" : "absent";
    if (trace !== "absent") {
      mapContentBlockedKey = trace === "unreadable" ? "trace-unreadable" : "runtime-outdated";
      mapContentBlocked = trace === "unreadable" ? "전환 흔적 판독 불가(권한 확인 필요)" : "전환된 프로젝트인데 MAP 런타임 판독 불가(" + require(path.join(__dirname, "contract-lib.js")).runtimeRepairHint(false) + ")"; // legacy 공급 금지(공통 (a))
    } else {
      for (const c of ["docs/MAP.md", "MAP.md"]) {
        try { mapContent = fs.readFileSync(path.join(repo, c), "utf8"); break; } catch { /* 다음 후보 */ }
      }
    }
  }
  // 영문 번역문(구현검증 3차 #3 — 정본 4표면 언어 계약: 키가 아니라 번역문. 번역기=단일 출처 map-reader·부재=키 폴백)
  const mapContentBlockedEn = mapContentBlockedKey
    ? (() => { try { return require(path.join(__dirname, "map-reader.js")).reasonTextFor(mapContentBlockedKey, null, true); } catch { return mapContentBlockedKey; } })()
    : null;
  return { tests, recentFailures, mapContent, mapContentBlocked, mapContentBlockedKey, mapContentBlockedEn };
}

// ── 무이력(비-git) 모드 — 사용자 결정 2026-07-06: git이 없는 프로젝트도 지도를 만들 수 있어야 한다.
// 대체 규칙: seeds=작업 신호 계단(물때표[마지막 지도 이후 수정] 우선 → 첫 지도면 세션 편집 파일 → 최근 수정 상위 N —
// 시간 창 상수 없음), diff 대신 '지금 내용 발췌', 역참조는 git grep 대신 Node 스캔(§4.1의 설계된 폴백). 함께변경 통계는 원리상 불가(null).
const HL = { maxSeeds: 8, excerptChars: 4000, maxScanFiles: 1500, maxFileBytes: 512 * 1024, maxDepth: 6, scanBudgetBytes: 16 * 1024 * 1024, transcriptTailBytes: 8 * 1024 * 1024, maxTranscripts: 6 };
const SKIP_DIRS = new Set([".git", "node_modules", "dist", "build", "vendor", "out", ".vscode", ".idea", "__pycache__", ".venv", "venv"]);
const BIN_RE = /\.(png|jpe?g|gif|webp|ico|pdf|zip|gz|7z|rar|exe|dll|vsix|woff2?|ttf|otf|mp3|mp4|mov|iso|bin|class|pyc|jar|db|sqlite)$/i;

function walkFiles(root) {
  const out = [];
  let capped = false; // 상한 도달 여부 — '자른 것은 잘랐다고 말한다' 원칙(Codex 보완: 큰 폴더에서 과소보고 침묵 방지)
  const walk = (dir, depth) => {
    if (depth > HL.maxDepth) { capped = true; return; }
    if (out.length >= HL.maxScanFiles) { capped = true; return; }
    let items;
    try { items = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const it of items) {
      if (out.length >= HL.maxScanFiles) { capped = true; return; }
      const abs = path.join(dir, it.name);
      const rel = path.relative(root, abs).replace(/\\/g, "/");
      if (it.isDirectory()) { if (!SKIP_DIRS.has(it.name) && !it.name.startsWith(".")) walk(abs, depth + 1); continue; }
      if (!it.isFile() || BIN_RE.test(it.name) || isSensitivePath(rel)) continue; // 민감 범주는 목록에서부터 제외(전송 안전)
      try { const st = fs.statSync(abs); if (st.size <= HL.maxFileBytes) out.push({ rel, abs, mtime: st.mtimeMs, size: st.size }); } catch { /* 접근 불가 */ }
    }
  };
  walk(root, 0);
  return { files: out, capped };
}

// Claude Code 대화 기록에서 '이 폴더 하위를 편집한 도구 호출' 파일 경로를 뽑는다 — 작업 흐름 그 자체(1순위 신호).
// 한계(정직 고지): 터미널(Bash) 편집·외부 프로그램 저장은 안 잡힘, 대형 기록은 끝부분(tail)만 읽음.
function collectSessionEditedFiles(repo) {
  const home = process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), ".claude");
  const rnorm = path.normalize(repo).replace(/[\\/]+$/, "").toLowerCase();
  const jsonls = [];
  try {
    const walk = (d, depth) => {
      if (depth > 3) return;
      for (const it of fs.readdirSync(d, { withFileTypes: true })) {
        const full = path.join(d, it.name);
        if (it.isDirectory()) walk(full, depth + 1);
        else if (it.name.endsWith(".jsonl") && !it.name.startsWith("agent-")) { try { jsonls.push({ f: full, m: fs.statSync(full).mtimeMs }); } catch { /* skip */ } }
      }
    };
    walk(path.join(home, "projects"), 0);
  } catch { return []; }
  jsonls.sort((a, b) => b.m - a.m);
  const out = new Set();
  for (const { f } of jsonls.slice(0, HL.maxTranscripts)) { // 최근 기록 몇 개만 — 다른 프로젝트 기록은 cwd로 걸러짐
    let raw = "";
    try {
      const st = fs.statSync(f);
      const start = Math.max(0, st.size - HL.transcriptTailBytes);
      const fd = fs.openSync(f, "r");
      const buf = Buffer.alloc(st.size - start);
      fs.readSync(fd, buf, 0, buf.length, start);
      fs.closeSync(fd);
      raw = buf.toString("utf8");
    } catch { continue; }
    for (const line of raw.split("\n")) {
      if (!line.includes('"file_path"')) continue; // 싼 사전 필터(대부분 줄 스킵)
      let o; try { o = JSON.parse(line.trim()); } catch { continue; } // tail 절단 줄은 무시
      const cwd = path.normalize(String(o.cwd || "")).replace(/[\\/]+$/, "").toLowerCase();
      if (!cwd || (cwd !== rnorm && !cwd.startsWith(rnorm + path.sep))) continue;
      const content = o.message && Array.isArray(o.message.content) ? o.message.content : [];
      for (const c of content) {
        if (!c || c.type !== "tool_use" || !/^(Write|Edit|MultiEdit|NotebookEdit)$/.test(c.name || "")) continue;
        const fp = c.input && typeof c.input.file_path === "string" ? c.input.file_path : "";
        if (!fp) continue;
        const fnorm = path.normalize(fp).replace(/[\\/]+$/, "");
        if (!fnorm.toLowerCase().startsWith(rnorm + path.sep)) continue;
        out.add(path.relative(repo, fnorm).replace(/\\/g, "/"));
      }
    }
  }
  return [...out];
}

function collectPackageHistoryless(repo) {
  const { files, capped } = walkFiles(repo);
  // seeds 계단 — 시간 창 없음(사용자 지적: '최근 24h'는 두뇌설정 15분 사건과 같은 맹목 상수·개발 흐름과 직결):
  // ①물때표(마지막 지도 이후 수정 — 지도마다 기준 자동 갱신·세션/외부 편집 모두 포착, 세션 편집 파일은 정렬 우선)
  // → ②(첫 지도) Claude 세션이 실제 편집한 파일 → ③(신호 전무) 최근 수정 '상위 N개'. 어느 계단인지 꾸러미 1절에 명시(basisNote).
  const byRel = new Map(files.map((f) => [f.rel.toLowerCase(), f]));
  let seeds = [];
  let basisNote = "";
  let basisTrunc = null;
  const sessionSet = new Set(collectSessionEditedFiles(repo).map((r) => r.toLowerCase()));
  let lastMapTs = 0;
  try { const l = require("./scout-store.js").listMaps(repo, 1); if (l.length && l[0].ts) lastMapTs = Date.parse(l[0].ts) || 0; } catch { /* 보관함 없음 */ }
  if (lastMapTs) {
    // 물때표가 항상 우선 기준 — 세션 편집 신호는 시각이 없어(대화 기록에 경로만) 이것만 믿으면 옛 편집 파일이
    // 물때표를 영구 우회하고, 외부 편집기·터미널로 고친 새 파일이 빠진다(Codex 반례). mtime>물때표가 전 편집 경로를
    // 포착하고, 세션 편집 파일은 정렬 우선순위(작업 흐름 힌트)로만 쓴다.
    seeds = files.filter((f) => f.mtime > lastMapTs);
    basisNote = seeds.length
      ? "마지막 영향지도 생성 이후 수정된 파일(물때표" + (seeds.some((f) => sessionSet.has(f.rel.toLowerCase())) ? " · Claude 세션 편집 파일 우선" : "") + ")"
      : "마지막 영향지도 이후 수정된 파일 없음";
    seeds.sort((a, b) => (Number(sessionSet.has(b.rel.toLowerCase())) - Number(sessionSet.has(a.rel.toLowerCase()))) || b.mtime - a.mtime);
  } else if (sessionSet.size) {
    seeds = files.filter((f) => sessionSet.has(f.rel.toLowerCase()));
    basisNote = "Claude 세션이 이 폴더에서 실제 편집한 파일(대화 기록의 편집 도구 호출 — 첫 지도라 물때표 없음)";
    basisTrunc = "세션 편집 신호는 대화 기록 끝부분(파일당 8MB·최근 기록 6개)만 검토 — 그 이전/터미널 편집은 누락 가능";
    seeds.sort((a, b) => b.mtime - a.mtime);
  } else {
    seeds = files.slice().sort((a, b) => b.mtime - a.mtime);
    basisNote = "최근 수정 순 상위(첫 지도 — 세션·지도 기준 없음)";
  }
  seeds = seeds.slice(0, HL.maxSeeds);
  const baseline = captureSeedBaseline(repo, seeds.map((f) => f.rel)); // seed 확정 직후(발췌·스캔 수집 전) — git 경로와 동일 계약
  // 비-git 삭제 감지 기준선(L1-C·Codex 3차 #3): seed '확정 직후'(basisTs와 같은 시점)에 캡처 — 발췌·꾸러미 구성
  // 뒤로 미루면 그 사이 삭제가 지도 입력엔 있는데 기준선엔 없어 저장 직후 삭제를 못 잡는다(기준선 시점 경쟁).
  try { const { nonGitChangedSince, normWs } = require(path.join(__dirname, "contract-lib.js")); const seedAbs = new Set(seeds.map((f) => normWs(path.join(repo, f.rel)))); const inv = nonGitChangedSince(repo, Number.MAX_SAFE_INTEGER, seedAbs); baseline.nonGitFiles = { n: inv.files, complete: inv.complete }; } catch { /* 기준선 실패 — 삭제 감지만 비활성(무해) */ }
  // '변경 내용' 대체 = 지금 내용 앞부분 발췌(전후 비교 불가 — 렌더/각주가 정직 고지)
  const excerpts = seeds.map((f) => {
    let t = "";
    try { t = fs.readFileSync(f.abs, "utf8").slice(0, HL.excerptChars); } catch { /* 읽기 불가 */ }
    return "### " + f.rel + " (수정 " + new Date(f.mtime).toISOString() + ")\n" + t;
  }).join("\n\n");
  // 발췌 줄에 +접두를 붙여 diff 토큰 규칙(범주 필터·빈도) 재사용
  const tokens = extractDiffTokens(excerpts.split(/\r?\n/).map((l) => "+" + l).join("\n"));
  // 역참조 스캔 — 최근 파일 우선으로 용량 예산 내에서 1회 로드(토큰×파일 반복 읽기 방지)
  const seedSet = new Set(seeds.map((s) => s.rel.toLowerCase()));
  const pool = files.slice().sort((a, b) => b.mtime - a.mtime);
  const contents = [];
  let budget = HL.scanBudgetBytes;
  for (const f of pool) {
    if (budget <= 0) break;
    try { const t = fs.readFileSync(f.abs, "utf8"); contents.push({ rel: f.rel, text: t }); budget -= t.length; } catch { /* skip */ }
  }
  const scanNote = contents.length < files.length ? `역참조 스캔이 파일 ${contents.length}/${files.length}개만 검토(용량 상한)` : null;
  const tokenHits = [];
  const droppedTokens = [];
  for (const { token } of tokens) {
    const hits = contents.filter((c) => c.text.includes(token)).map((c) => c.rel).filter((r) => !seedSet.has(r.toLowerCase()));
    if (!hits.length) continue;
    if (hits.length > PKG_DEFAULTS.maxGrepFilesPerToken) { droppedTokens.push(token); continue; }
    tokenHits.push({ token, files: hits, truncated: false });
  }
  const pkg = buildPackage({ repo, head: "0000000", seeds: seeds.map((s) => s.rel), diffText: excerpts, tokenHits, droppedTokens, coChange: null, ...collectCommon(repo), ledger: ledgerForPackage(repo, seeds.map((s) => s.rel)), sensitiveExcluded: [], historyless: true, basisNote });
  Object.assign(pkg.meta, baseline); // 신선도 기준선(basisTs·seedMissing) — 러너가 지도 메타로 저장
  if (basisTrunc) pkg.meta.truncations.push(basisTrunc);
  if (scanNote) pkg.meta.truncations.push(scanNote); // 커버리지 축소는 정직 고지(침묵 절단 금지)
  if (capped) pkg.meta.truncations.push(`파일 탐색이 상한(파일 ${HL.maxScanFiles}개·깊이 ${HL.maxDepth})에 도달 — 일부 파일은 목록에서 빠졌을 수 있음`);
  return pkg;
}

module.exports = { collectPackage, captureSeedBaseline, collectCommon, cliMain, _internal: { machineListFor, screenNewFiles, isHarnessMapPath, sentNewHeads } };

// CLI 본체 — 얇은 래퍼(scripts/scope-package.js)가 require.main 일 때 호출(이관 뒤에도 레포 명령 무회귀)
function cliMain() {
  const repo = process.argv[2];
  const asJson = process.argv.includes("--json");
  if (!repo) { console.error("사용: " + SELF_CMD + " <repo경로> [--json]"); process.exit(2); }
  const pkg = collectPackage(repo);
  if (!pkg) { console.error("git 저장소가 아니거나 git 실패"); process.exit(1); }
  process.stdout.write(asJson ? JSON.stringify(pkg, null, 2) : renderPackageMarkdown(pkg, loadLang()));
}
if (require.main === module) cliMain();
