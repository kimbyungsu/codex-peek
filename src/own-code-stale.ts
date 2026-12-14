/*
 * 자기 코드 판 어긋남 감지(순수 판정 · 글 — 시험 대상). 결정 D-2026-12-14-own-code-stale.
 *
 * 사고(2026-12-13): 12:05 에 같은 버전 덮어 넣기로 이 확장(화면 쪽)을 새로 넣은 뒤 열려 있던 두 창을 다시 불러오지 않아, 그 창들은 옛 코드로 돌다가 15:17 에 멈췄다.
 * 종전의 '브릿지 판 어긋남'(D-2026-09-19-bridge-stale-banner · src/bridge-stale.ts)은 뒤에서 일하는 쪽(브릿지 홈)의 모듈만 보므로 확장 자신의 코드가 바뀐 것은 몰랐다.
 * 사용자 결정(2026-12-13): 설치 뒤 옛 코드로 도는 창을 확장이 알아채고 '알림과 단추만' — 스스로 다시 불러오지 않는다 · 화면 글은 설치 전에 사용자가 확인한다.
 *
 * 규칙:
 *  · 대상 = 이 창이 켜질 때 실제로 읽어 둔 확장 자신의 .js 가운데 '읽힌 순간의 지문'이 있는 것(src/own-code-load-mark.ts — 모듈을 읽어 들이는 순간의 글로 뜬 지문 ·
 *    진입 파일은 표식이 읽은 지문). 기준 = 그 지문. 켜질 때 디스크를 다시 읽어 짐작하지 않는다(구현 검증 3회차까지 그 짐작의 틈이 회차마다 새로 나왔다).
 *  · 문 = 자기 package.json 의 지문(파일 번호 · 고친 시각 · 크기). 설치기는 같은 버전 덮어 넣기에서 이 파일을 맨 마지막에 넣는다(install.js sameVersionOverlayEntries).
 *    평소에는 이 파일 하나만 본다. 바뀌면 '판정 대기'로 들어가 대상 파일들의 지문을 보고, 가라앉으면(가장 새 고친 시각에서 2초가 지났거나 직전 차례와 관측이 같음)
 *    지문이 바뀐 파일만 해시해 기준과 견준다. 판정 근거는 내용뿐이다 — 설치기는 내용이 같아도 모든 파일을 새로 쓴다(install.js replaceFileWhole).
 *    켜질 때 문의 고친 시각이 읽기 시작한 때(loadAt)보다 뒤면 읽기 시작한 뒤에 설치가 끝난 것이라 판정 대기로 시작한다.
 *  · 없어진 대상 파일 = 바뀜(이 창이 읽은 코드가 디스크에 없다). 그 밖의 읽기 실패 = 모름 — 읽힐 때까지 다음 차례에 다시 본다(한도 없음 · 한 차례에 파일 몇 개 조회).
 *    package.json 이 없으면(폴더를 치우는 중 · 제거) 대상 파일을 읽지 않고 판정을 바꾸지 않는다 · 잠깐 못 읽으면 아무것도 바꾸지 않는다(문 지문을 덮어쓰지 않음).
 *  · 판 올림 설치(새 버전 폴더)는 설치 결과 기록(install-result.json)으로 따로 본다(newerInstallView).
 * 이 파일은 판정과 글만 맡는다. 파일 읽기 · 알림 · 대시보드 띠는 src/extension.ts(captureOwnCodeAtLoad · ownCodeUpkeep)가 한다.
 */
import * as crypto from "crypto";
import { whenText, verLt, type InstallResult } from "./install-half";

export type Probe = { kind: "file"; ino: number; mtimeMs: number; size: number } | { kind: "missing" } | { kind: "unreadable" };
// stat = 지금 지문(없으면 missing · 그 밖의 실패는 unreadable) · sha1 = 내용 지문(실패=null)
export interface OwnCodeIo { stat(p: string): Probe; sha1(p: string): string | null }
export type OwnFile = { key: string; rel: string };                // key = require.cache 의 원래 글자(stat 에 쓴다) · rel = 확장 폴더 기준 이름(소문자 · '/')
// loaded = 이 창이 실제로 읽은 글의 지문(읽힌 순간의 지문). 표식이 '무엇을 읽었는지 모름'(UNKNOWN_LOADED — 진입 파일 · 표식 모듈이 읽기 시작한 뒤에 고쳐진 경우)으로
// 넘긴 값은 어떤 실제 지문과도 같아질 수 없으므로 판정 때 바뀐 것으로 센다(설치가 창이 켜지는 순간과 겹친 경우의 맞바꿈 — 놓치는 쪽보다 알리는 쪽).
export type TrackedFile = { key: string; rel: string; loaded: string };
// gate = 켜질 때 뜬 package.json 지문(못 읽었으면 'unreadable') · loadAt = 읽기 시작한 때(표식이 돈 때)
export type OwnCodeSnapshot = { pkg: string; gate: string; loadAt: number; files: TrackedFile[]; startPending: boolean };
export type OwnCodeVerdict = { stale: boolean; key: string; atMs: number | null };
export type OwnCodeWatch = {
  gate: string;                                             // 자기 package.json 의 마지막 지문(문)
  pending: boolean;                                         // 판정 대기(문이 열린 뒤 가라앉기를 기다리거나 · 못 읽은 파일을 다시 보는 중)
  lastObs: string | null;                                   // 직전 차례의 관측(지문 목록) — 같으면 가라앉음
  seen: Record<string, { sig: string; sha1: string }>;      // 해시해 둔 지문(같은 지문은 다시 해시하지 않는다)
  verdict: OwnCodeVerdict;
};

export const OWN_CODE_QUIET_MS = 2000;
export const OWN_CODE_ENTRY_REL = "out/extension.js";

export function normOwnPath(p: string): string { return String(p || "").replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase(); }
export function probeSig(p: Probe): string { return p.kind === "file" ? `f:${p.ino}:${p.mtimeMs}:${p.size}` : p.kind; }

// require.cache 의 키 가운데 이 확장 자신의 코드 — 확장 폴더(root) 아래 .js 만 · node_modules 마디 · excludeDirs(확장 폴더 안에 둔 브릿지 홈 등) 아래 · 이름이 root 로 시작하는 이웃 폴더는 뺀다.
// 같은 파일이 대소문자 · 구분 기호만 다른 두 키로 있으면 하나로 친다(먼저 나온 원래 글자를 쓴다). rel 기준으로 정렬한다.
export function ownCodeFiles(cacheKeys: string[], root: string, excludeDirs: string[]): OwnFile[] {
  const r = normOwnPath(root);
  if (!r) return [];
  const ex = (excludeDirs || []).map(normOwnPath).filter(Boolean);
  const seen = new Map<string, OwnFile>();
  for (const raw of cacheKeys || []) {
    const key = String(raw || "");
    const n = normOwnPath(key);
    if (!n.startsWith(r + "/") || !n.endsWith(".js")) continue;
    const rel = n.slice(r.length + 1);
    if (rel.split("/").includes("node_modules")) continue;
    if (ex.some((d) => n === d || n.startsWith(d + "/"))) continue;
    if (!seen.has(rel)) seen.set(rel, { key, rel });
  }
  return [...seen.values()].sort((a, b) => (a.rel < b.rel ? -1 : a.rel > b.rel ? 1 : 0));
}

// 켜질 때의 기준 — 디스크의 대상 파일은 읽지 않는다(문 하나만 본다). loadedOf(rel) = 읽힌 순간의 지문(없으면 그 파일은 무엇을 읽었는지 몰라 대상에서 뺀다).
// 문의 고친 시각이 loadAt(읽기 시작한 때)보다 뒤면 읽기 시작한 뒤에 설치가 끝난 것이다 — 판정 대기로 시작해 가라앉으면 모든 대상을 기준과 견준다.
// 대상이 하나도 없으면 null(감지기 꺼짐).
export function takeOwnCodeSnapshot(files: OwnFile[], pkgPath: string, io: OwnCodeIo, loadedOf: (rel: string) => string | null, loadAt: number): OwnCodeSnapshot | null {
  const tracked: TrackedFile[] = [];
  for (const f of files || []) { const h = loadedOf(f.rel); if (h) tracked.push({ key: f.key, rel: f.rel, loaded: h }); }
  if (!tracked.length) return null;
  const pk = io.stat(pkgPath);
  return { pkg: pkgPath, gate: probeSig(pk), loadAt, files: tracked, startPending: pk.kind === "file" && !(pk.mtimeMs < loadAt) };
}

// 감시의 처음 상태 — 문은 켜질 때 뜬 package.json 지문 · 해시해 둔 지문은 없음(첫 판정 때 대상을 한 번씩 해시한다).
export function initOwnCodeWatch(snap: OwnCodeSnapshot): OwnCodeWatch {
  return { gate: snap.gate, pending: snap.startPending, lastObs: null, seen: {}, verdict: { stale: false, key: "", atMs: null } };
}

// 한 차례 — 대기가 아니면 package.json 지문 1번만 본다(같으면 끝). 판정은 가라앉은 차례에만 한다.
// verdict.key = 바뀐 파일의 '이름=지금 내용 지문'(없어진 파일은 '=missing')을 정렬해 이은 글의 지문(대시보드 상태용 — 알림 횟수는 부르는 쪽이 판정이 이어지는 동안 1번으로 정한다).
// verdict.atMs = 판정 때 package.json 의 고친 시각(설치한 때 — 설치기는 이 파일을 맨 마지막에 넣는다).
// gateOk = 이번 차례에 package.json 을 파일로 읽었다(못 읽음 · 없음이면 false — 이 차례의 관측은 온전하지 않다) · judged = 이번 차례에 내용 판정을 마쳤다(대상 파일을 모두 견줌).
// 부르는 쪽은 이 둘로 '판정을 마친 관측'인지(설치 도중 미룬 브릿지 알림) · 되돌림을 내용으로 확인했는지(다시 무장)를 가린다(구현 검증 6회차 ① ③).
export function stepOwnCodeWatch(snap: OwnCodeSnapshot, watch: OwnCodeWatch, nowMs: number, io: OwnCodeIo): { watch: OwnCodeWatch; verdict: OwnCodeVerdict; gateOk: boolean; judged: boolean } {
  const w: OwnCodeWatch = { ...watch };
  let judged = false;
  const pk = io.stat(snap.pkg);
  const done = () => ({ watch: w, verdict: w.verdict, gateOk: pk.kind === "file", judged });
  if (pk.kind === "unreadable") return done(); // 이번에는 못 읽음 — 문 지문을 덮어쓰지 않고(다시 읽힐 때 같은 파일을 새 설치로 보지 않게) 대기도 그대로 둔다
  const pkSig = probeSig(pk);
  // 켜질 때 package.json 을 못 읽어 문을 모르는 채 시작했다 — 지금 고친 시각이 읽기 시작한 때보다 앞이면 그 뒤로 설치가 없었으니 조용히 문으로 삼는다
  if (w.gate === "unreadable" && pk.kind === "file" && pk.mtimeMs < snap.loadAt && !w.pending) { w.gate = pkSig; return done(); }
  if (!w.pending) {
    if (pkSig === w.gate) return done();
    w.gate = pkSig;
    if (pk.kind !== "file") return done(); // 없어짐(폴더를 치우는 중 · 제거) — 대상 파일을 읽지 않고 판정 그대로(다시 생기면 그때 문이 열린다)
    w.pending = true; w.lastObs = null;
  } else {
    if (pkSig !== w.gate) w.lastObs = null; // 대기 중에 새 설치가 또 끝남 — 그 설치가 가라앉기를 처음부터 다시 기다린다
    w.gate = pkSig;
    if (pk.kind !== "file") { w.pending = false; w.lastObs = null; return done(); }
  }
  const pkMs = pk.kind === "file" ? pk.mtimeMs : 0;
  // 관측 — 대상 파일의 지문(가라앉았는지 보려고 · 해시는 하지 않음)
  const probes = snap.files.map((f) => io.stat(f.key));
  const obs = pkSig + "\n" + probes.map((p, i) => snap.files[i].rel + "=" + probeSig(p)).join("\n");
  let newest = pkMs;
  for (const p of probes) if (p.kind === "file" && p.mtimeMs > newest) newest = p.mtimeMs;
  const settled = nowMs - newest > OWN_CODE_QUIET_MS || w.lastObs === obs; // 고친 시각이 미래(시계 어긋남)여도 두 차례 관측이 같으면 가라앉음
  if (!settled) { w.lastObs = obs; return done(); }
  // 판정 — 지문이 바뀐 파일만 해시한다(같은 지문은 받아 둔 해시를 쓴다)
  const seen = { ...w.seen };
  const changed: string[] = [];
  let unknown = 0;
  snap.files.forEach((f, i) => {
    const p = probes[i];
    if (p.kind === "missing") { changed.push(f.rel + "=missing"); return; }
    if (p.kind !== "file") { unknown++; return; }
    const sig = probeSig(p);
    let h: string | null = seen[f.rel] && seen[f.rel].sig === sig ? seen[f.rel].sha1 : null;
    if (h === null) { h = io.sha1(f.key); if (!h) { unknown++; return; } seen[f.rel] = { sig, sha1: h }; }
    if (h !== f.loaded) changed.push(f.rel + "=" + h);
  });
  w.seen = seen;
  // 못 읽은 파일이 있으면 판정하지 않고 대기를 이어 다음 차례에 다시 본다(한도 없음) — 일부만 보고 정하면 놓치거나 같은 내용에 다른 판정을 낸다
  if (unknown) { w.lastObs = obs; return done(); }
  w.pending = false; w.lastObs = null; judged = true;
  w.verdict = changed.length
    ? { stale: true, key: "r:" + crypto.createHash("sha1").update(changed.sort().join("\n")).digest("hex").slice(0, 16), atMs: pkMs }
    : { stale: false, key: "", atMs: null }; // 읽힌 내용과 모두 같음(같은 내용 재설치 · 되돌림) — 띠를 내리고 알림을 다시 무장한다
  return done();
}

// 판 올림 설치 — 이 창이 켜진 뒤에 같은 확장 폴더에 더 높은 버전이 설치됐는가(설치 결과 기록의 최종 기록으로만).
// neighbor(버전) = 이 확장 폴더 옆의 그 버전 폴더가 가진 package.json 의 id · version(없으면 null) — 앞 조건이 모두 맞을 때만 부른다.
export function newerInstallView(rec: InstallResult | null, runningId: string, runningVersion: string, startedAtMs: number, neighbor: (version: string) => { id: string; version: string } | null): { version: string; ts: string } | null {
  if (!rec || rec.ext.step !== "updated") return null;     // 임시 기록(설치 도중) · 화면 쪽을 못 바꾼 설치 — 말하지 않는다
  const t = Date.parse(rec.ts);
  if (!Number.isFinite(t) || !(t > startedAtMs)) return null; // 이 창이 켜지기 전의 설치 — 이 창은 이미 그 판으로 켜졌거나 다른 판을 골랐다
  if (!verLt(runningVersion, rec.version)) return null;       // 같거나 낮은 버전 · 견줄 수 없는 버전
  const nb = neighbor(rec.version);
  if (!nb || String(nb.id || "").toLowerCase() !== String(runningId || "").toLowerCase() || !runningId || nb.version !== rec.version) return null;
  return { version: rec.version, ts: rec.ts };
}

// 기존 '브릿지 파일이 갱신됐어요 … [지금 다시 로드]' 알림을 지금 띄울지(사용자 결정 2026-12-14 — 두 쪽이 함께 바뀌는 설치 도중에는 미뤘다가 설치가 끝나면 알림 하나로):
//  · wait    — 설치가 도는 중(이 변화를 만든 배포의 잠금이 있음 · 이 설치의 임시 기록 — 처음 본 지 2분까지) · 이번 차례에 기록이나 잠금을 못 읽음(처음 본 지 4분까지) ·
//              설치가 끝났는데 화면 쪽 판정이 아직 끝나지 않음(최종 기록 뒤 2분까지) → 이번에는 띄우지 않고 다음 차례에 다시 본다
//  · covered — 이 변화를 본 뒤에 이 창의 자기 코드 알림이 '뒤에서 일하는 쪽도 바뀌었다' 문장을 넣어 떴다 → 브릿지 알림은 띄우지 않고 끝낸다
//  · show    — 그 밖(감지기 꺼짐 · 최근 설치가 아닌 브릿지 변화 · 화면 쪽을 못 바꾼 설치 · 설치가 끝난 뒤 화면 쪽 판정을 마쳤는데 그 알림이 이번에 뜨지 않음 ·
//              설치가 아직 도는데 처음 본 지 2분이 지남 · 최종 기록 뒤 2분이 지나도록 화면 쪽 판정이 나지 않음) → 종전대로 띄운다
// 설치기의 순서 = 배포 잠금을 잡고 브릿지 파일 → 임시 기록 → 잠금을 풂 → 확장 폴더 → 최종 기록(그 시각은 확장 폴더를 다 쓴 뒤 — install.js copyBridge · cmdInstall).
// 브릿지 파일을 바꾼 뒤 임시 기록을 쓰기 전까지는 잠금이 설치 도중의 신호다(구현 검증 6회차 ② — 확장의 배치도 같은 잠금을 잡는다 · 오래된 잠금은 보지 않는다).
// 이 변화를 만든 배포의 잠금은 이 창이 변화를 처음 본 때보다 앞서 잡힌다(잠금을 잡은 뒤 브릿지를 바꾼다) — 그 잠금이 아직 있으면 그 차례에 읽은 최종 기록은 앞선 설치의 것일 수 있어
// 설치 도중으로 본다(9회차 ①). 처음 본 뒤에 잡힌 잠금(다른 창이 켜질 때의 배치 · 검사기)은 이 변화와 무관하므로 보지 않는다(끝난 설치를 기다리는 중의 짧은 잠금으로 알림이 둘로 나뉘지 않게).
// '이번 설치의 알림'은 최종 기록 시각이 아니라 이 창이 이 브릿지 변화를 처음 본 때 뒤에 떴는지로 가린다(느린 설치에서 화면 쪽 알림이 최종 기록보다 먼저 떠도 하나로 남는다).
// 앞선 설치 때 뜬 알림은 대신하지 않는다(종전처럼 브릿지 알림). 이 판단은 정기 처리 · 화면 계산 · 자동 보강 판단 차례에만 돈다 — 설치가 아직 도는 동안의 2분 상한도
// 2분이 지난 뒤의 첫 차례에 띄운다(종전 알림도 차례에만 뜬다 · 정기 처리 간격은 15초부터 계산 부담에 따라 늘어난다).
// firstSeenMs = 이 변화 묶음을 처음 본 때 · rec = 설치 결과 기록(없으면 null) · recBad = 기록이 있는데 이번에 못 읽음(잠깐 막힘 · 쓰는 도중 — 없음으로 치지 않는다 · 구현 검증 6회차 ③)
// lockAtMs = 배포 잠금 파일이 있으면 그 고친 시각(잠근 때 · 없으면 null) · lockUnknown = 잠금 조회가 없음 밖의 이유로 실패 · ownAlertedAt/ownAlertedBoth = 지금 판정의 자기 코드 알림이 뜬 때 · 그 글에 브릿지 문장이 있었나
// ownLastJudgedAt = 자기 코드 쪽이 판정을 마친 마지막 관측 시각(package.json 을 읽은 관측 전에 잰 시각 — 그 값이 최종 기록 시각 이상이면 그 관측은 이번 설치의 확장 폴더 쓰기를 본 뒤다)
export const BRIDGE_PROMPT_DEFER_MAX_MS = 2 * 60 * 1000;
export const BRIDGE_LOCK_SLACK_MS = 2000; // 잠근 때와 처음 본 때를 견줄 때의 여유(파일 시각 · 시계의 잼 단위 차이)
export function bridgePromptPlan(i: { nowMs: number; firstSeenMs: number; rec: InstallResult | null; recBad: boolean; lockAtMs: number | null; lockUnknown: boolean; detectorOn: boolean; ownAlertedAt: number | null; ownAlertedBoth: boolean; ownPending: boolean; ownLastJudgedAt: number | null }): "show" | "wait" | "covered" {
  // 대신함을 가장 먼저 본다 — 이미 알림 하나로 알렸으면 2분이 지난 뒤의 판단에서도 기존 알림을 더 띄우지 않는다(구현 검증 7회차 ②)
  if (i.ownAlertedAt !== null && i.ownAlertedAt >= i.firstSeenMs && i.ownAlertedBoth) return "covered";
  if (!i.detectorOn) return "show"; // 감지기가 꺼진 창(개발 · 시험 모드)은 합칠 알림이 없다 — 종전대로 바로(구현 검증 6회차 ⑤)
  const seenFor = i.nowMs - i.firstSeenMs;
  // 이번 차례에 기록이나 잠금을 못 읽음 — 이 차례는 판단하지 않고 다음 차례에 다시 본다(앞서 최종 기록을 읽었어도 · 8회차 ②). 계속 못 읽으면 처음 본 지 4분 뒤의 첫 차례에 띄운다
  if (i.recBad || i.lockUnknown) return seenFor > 2 * BRIDGE_PROMPT_DEFER_MAX_MS ? "show" : "wait";
  // 이 변화를 만든 배포가 아직 도는 중(처음 본 때보다 앞서 잡힌 2분 안의 잠금) — 그 차례에 읽은 최종 기록은 앞선 설치의 것일 수 있다(9회차 ①). 처음 본 지 2분까지 미룬다.
  // 파일 시각과 시계의 잼 단위가 달라 같은 때도 조금 어긋날 수 있어, 처음 본 때보다 2초 넘게 뒤에 잡힌 잠금만 '나중 잠금'으로 본다(다른 창의 배치는 다음 차례 — 15초 이상 뒤)
  if (i.lockAtMs !== null && i.nowMs - i.lockAtMs <= BRIDGE_PROMPT_DEFER_MAX_MS && !(i.lockAtMs > i.firstSeenMs + BRIDGE_LOCK_SLACK_MS)) return seenFor > BRIDGE_PROMPT_DEFER_MAX_MS ? "show" : "wait";
  const recMs = i.rec ? Date.parse(i.rec.ts) : NaN;
  // 이 변화의 설치가 쓴 기록인가 — 처음 본 때 기준으로 가린다(처음 본 때보다 2분 넘게 앞서 쓴 기록 · 남은 임시 기록은 앞선 설치의 것). 설치기는 브릿지 파일을 바꾼 직후 임시 기록을 쓰므로
  // 이 설치의 임시 기록은 처음 본 때보다 조금 앞설 수 있다 — 그 나이를 지금 기준으로 재면 2분 전에 '오래된 기록'이 된다(구현 검증 8회차 ①).
  const near = !!i.rec && Number.isFinite(recMs) && !(recMs < i.firstSeenMs - BRIDGE_PROMPT_DEFER_MAX_MS);
  const temp = near && !!i.rec && i.rec.ext.step === "not-updated" && i.rec.ext.why === "interrupted";
  if (near && i.rec && i.rec.ext.step === "updated") {
    // 설치가 끝남(화면 쪽을 바꾼 최종 기록) — 화면 쪽 판정을 기다려 알림 하나로. 그 기다림은 최종 기록 뒤 2분까지다. 이 단계에서는 처음 본 지 2분 상한을 보지 않는다
    // (2분 안에 끝난 설치를 2분이 지난 뒤의 차례에 판단해도 알림 하나 — 7회차 ②)
    if (!(i.nowMs - recMs <= BRIDGE_PROMPT_DEFER_MAX_MS)) return "show";
    if (i.ownPending) return "wait";
    if (i.ownLastJudgedAt !== null && i.ownLastJudgedAt >= recMs) return "show";
    return "wait";
  }
  if (near && !temp) return "show"; // 화면 쪽을 못 바꾸고 끝난 설치 — 종전대로
  // 설치가 도는 중(이 설치의 임시 기록) — 처음 본 지 2분까지 미룬다(그 뒤의 첫 차례에 띄운다)
  if (temp) return seenFor > BRIDGE_PROMPT_DEFER_MAX_MS ? "show" : "wait";
  return "show"; // 이 변화 둘레에 설치가 없음(잠금 없음 · 기록 없음 · 앞선 설치의 기록) — 종전대로 바로
}

// 알림 · 띠 글(두 언어). Both = 뒤에서 일하는 쪽(브릿지)도 이 창이 읽은 것과 다를 때 — 지금 보이는 상태가 다시 불러온 뒤에 확정된다는 문장을 더한다.
// 파일 이름 · 내부 용어는 싣지 않는다. 이름이 비면 '이 확장'. 시각이 없으면 '이 창을 연 뒤에'.
export type KoEn = { ko: string; en: string };
export type OwnCodeTexts = { alertSolo: KoEn; alertBoth: KoEn; bannerSolo: KoEn; bannerBoth: KoEn };
export function ownCodeTexts(v: { kind: "replaced" | "newer"; atMs: number | null; current: string; next: string | null }, name: string): OwnCodeTexts {
  const nm = String(name || "").trim();
  const nKo = nm ? `'${nm}' 확장` : "이 확장";
  const nEn = nm ? `the '${nm}' extension` : "this extension";
  const nEnCap = nm ? `The '${nm}' extension` : "This extension";
  const w = v.atMs !== null && Number.isFinite(v.atMs) ? whenText(new Date(v.atMs as number).toISOString()) : null;
  const cur = String(v.current || ""), nxt = String(v.next || "");
  // 다시 불러오면 끊기는 것 — 특정 제품 이름을 박지 않는다(Codex 끼리 쓰는 창에서는 답하던 쪽이 Codex 다 · 독립 검토 texts-docs-tests-1)
  const tailBanKo = "다시 불러오면 이 창의 확장들(AI 대화 창 포함)도 다시 켜지니, AI 가 답하는 중이면 답이 끝난 뒤에 눌러 주세요.";
  const tailBanEn = "Reloading also restarts the extensions in this window (including AI chat panels), so if an AI is in the middle of a reply, wait until it finishes.";
  const bothBanKo = "뒤에서 일하는 쪽도 바뀌어서, 지금 보이는 상태(특히 '기록을 읽지 못함')는 창을 다시 불러온 뒤에 확정돼요.";
  const bothBanEn = "The working side changed too, so what you see now (especially 'could not read records') is only certain after a reload.";
  const bothAlKo = "뒤에서 일하는 쪽도 이 창이 읽어 둔 것과 달라져서, 지금 대시보드에 보이는 상태(특히 '기록을 읽지 못함')는 다시 불러온 뒤에 확정돼요.";
  const bothAlEn = "The working side has also changed since this window loaded it, so what the dashboard shows now (especially 'could not read records') is only certain after the reload.";
  let banKo: string, banEn: string, alHeadKo: string, alHeadEn: string, alActKo: string, alActEn: string;
  if (v.kind === "newer") {
    banKo = `이 창은 ${nKo}의 이전 버전(${cur})으로 아직 돌고 있어요 — ` + (w ? `${w.ko}에 새 버전(${nxt})이 설치됐어요.` : `이 창을 연 뒤에 새 버전(${nxt})이 설치됐어요.`) + " 창을 다시 불러오면 새 버전으로 바뀌어요.";
    banEn = `This window is still running the previous version (${cur}) of ${nEn} — ` + (w ? `version ${nxt} was installed at ${w.en}.` : `version ${nxt} was installed after this window opened.`) + " Reload the window to switch to it.";
    alHeadKo = `${nKo}의 새 버전(${nxt})이 ` + (w ? `${w.ko}에` : "이 창을 연 뒤에") + ` 설치됐는데, 이 창은 아직 이전 버전(${cur})으로 돌고 있어요.`;
    alHeadEn = `Version ${nxt} of ${nEn} was installed ` + (w ? `at ${w.en}` : "after this window opened") + `, but this window is still running the previous version (${cur}).`;
    alActKo = "'창 다시 불러오기'를 누르면 이 창만 다시 불러와 새 버전으로 바뀌어요 — 이 창의 확장들(AI 대화 창 포함)도 다시 켜지니, AI 가 답하는 중이면 답이 끝난 뒤에 눌러 주세요.";
    alActEn = "Click 'Reload Window' to reload just this window and switch to the new version — the extensions in this window (including AI chat panels) restart too, so if an AI is in the middle of a reply, wait until it finishes.";
  } else {
    banKo = (w ? `이 창은 ${nKo}이 ${w.ko}에 새로 설치되기 전에 읽어 둔 코드로 아직 돌고 있어요` : `이 창은 ${nKo}이 새로 설치되기 전에 읽어 둔 코드로 아직 돌고 있어요(설치는 이 창을 연 뒤에 있었어요)`) + " — 창을 다시 불러오면 새 코드가 적용돼요.";
    banEn = (w ? `This window is still running the code it loaded before ${nEn} was newly installed at ${w.en}` : `This window is still running the code it loaded before ${nEn} was newly installed (the install happened after this window opened)`) + " — reload the window to apply the new code.";
    alHeadKo = (w ? `${nKo}이 ${w.ko}에 새로 설치됐는데` : `${nKo}이 이 창을 연 뒤에 새로 설치됐는데`) + ", 이 창은 아직 그 전에 읽어 둔 코드로 돌고 있어요.";
    alHeadEn = (w ? `${nEnCap} was newly installed at ${w.en}` : `${nEnCap} was newly installed after this window opened`) + ", but this window is still running the code it loaded before that.";
    alActKo = "'창 다시 불러오기'를 누르면 이 창만 다시 불러와 새 코드가 적용돼요 — 이 창의 확장들(AI 대화 창 포함)도 다시 켜지니, AI 가 답하는 중이면 답이 끝난 뒤에 눌러 주세요.";
    alActEn = "Click 'Reload Window' to reload just this window and apply the new code — the extensions in this window (including AI chat panels) restart too, so if an AI is in the middle of a reply, wait until it finishes.";
  }
  return {
    alertSolo: { ko: `${alHeadKo} ${alActKo}`, en: `${alHeadEn} ${alActEn}` },
    alertBoth: { ko: `${alHeadKo} ${bothAlKo} ${alActKo}`, en: `${alHeadEn} ${bothAlEn} ${alActEn}` },
    bannerSolo: { ko: `${banKo} ${tailBanKo}`, en: `${banEn} ${tailBanEn}` },
    bannerBoth: { ko: `${banKo} ${bothBanKo} ${tailBanKo}`, en: `${banEn} ${bothBanEn} ${tailBanEn}` },
  };
}
