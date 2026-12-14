/*
 * Claude 가 대화마다 남기는 '이 대화는 내가 잡고 있다' 기록(<Claude 설정 폴더>/sessions/<번호>.json) 가운데 주인이 이미 없는 것을 치운다
 * — 결정 D-2026-12-13-claude-ghost-sweep.
 *
 * 사용자 실보고(2026-12-13): 코덱드라이버 창에서 Claude 대화를 열 때마다 'This session is still open somewhere else … Open here anyway' 가 떴고,
 * 창을 닫았다 열어도 사라지지 않았다. 원인(기록으로 확인):
 *  · Claude 프로그램은 대화를 맡는 동안 그 기록을 두고 끝날 때 지운다. 12-12 22:52 VS Code 가 닫힐 때 20220 번 Claude 가 기록을 지우지 못하고 끝났다.
 *  · Claude Code 확장은 대화를 열 때 그 기록의 번호가 지금 돌고 있으면 '다른 곳에서 열려 있음'으로 본다. Windows 에서는 그 번호의 프로그램이 정말 그때의
 *    Claude 인지 시작 시각으로 가리지 않는다(확장 코드의 시작 시각 읽기가 win32 에서 빈손 — 기록이 PC 를 켠 뒤에 쓰였는지만 본다).
 *  · 다음 날 Windows 가 같은 번호를 VS Code 보조 프로그램에 다시 줬고, 그 보조 프로그램은 VS Code 가 켜져 있는 동안 계속 돌았다.
 * 사용자 지시: '앞으로 이런 일이 재발하지 않도록 하네스에서 조치할 수 있도록 해줘'.
 *
 * 고친 방식: 하네스가 그 기록 폴더를 보고, 주인이 확실히 없는 기록만 하네스 폴더로 옮긴다(지우지 않고 최근 20개 보관).
 *  · 주인이 없다 = ① 그 번호의 프로그램이 돌고 있지 않다 · 또는 ② 돌고 있지만 그 프로그램의 시작 시각이 기록에 적힌 시작 시각과 다르다(번호 재사용).
 *    Claude Code 가 Windows 에서 빠뜨린 바로 그 확인(시작 시각 대조)을 하네스가 한다. 기록의 시작 시각(procStartFt 또는 procStart)은 Windows 의
 *    프로그램 생성 시각(100나노초 단위 — FILETIME)이다(실측: 20220.json 의 값이 기록의 startedAt 과 0.3초 안).
 *  · 확인하지 못하면 손대지 않는다: 기록을 못 읽음 · 다른 컴퓨터 표시(pidDomain)가 붙음 · 돌고 있는지 확인이 거부됨 · 그 번호의 프로그램이 돌고 있는데
 *    시작 시각을 기록이나 프로그램 어느 쪽에서든 알 수 없음. (그 번호의 프로그램이 없으면 시작 시각과 무관하게 끝난 기록이다 — 구현 검증 1회차 보완: 설명을 판단 순서대로)
 *  · 옮길 때는 지우지 않고 그 자리에서 통째로 떼어 낸 뒤, 떼어 낸 글이 판단할 때와 같을 때만 사본을 남기고 거둔다. 다르면 원래 자리에 되돌린다
 *    (그사이 같은 번호의 새 Claude 가 기록을 썼으면 그것을 지우지 않는다 · 구현 검증 1회차 차단 1). 도중에 끊긴 것은 다음 둘러보기가 거둔다.
 *  · 떼어 내기 · 되돌리기 · 끊긴 것 거두기는 창 사이 잠금 안에서 한 번에 한 창만 한다(구현 검증 2회차 차단 ①② — 두 창의 되돌리기 순서가 겹치면
 *    옛 글이 돌아오고 새 글이 버려졌다). 잠금은 기다리지 않는다(잡혀 있으면 다음 둘러보기에) · 옮길 것이 없으면 잡지도 않는다.
 * 이 파일은 vscode 에 기대지 않는다(시험이 그대로 불러 쓴다). 프로그램 정보 조회는 부른 쪽이 넘긴다(확장은 별도 프로그램으로 뒤에서 묻는다).
 */
import * as fs from "fs";
import * as path from "path";

export const GHOST_KEEP = 20;                          // 하네스 폴더에 남겨 두는 옮긴 기록의 수(최근 것부터)
export const GHOST_SWEEP_EVERY_MS = 10 * 60 * 1000;    // 창이 켜져 있는 동안 다시 보는 간격
export const START_TOLERANCE_FT = 20_000_000n;         // 시작 시각을 같다고 보는 차이(2초 — FILETIME 100나노초 단위)
const RECORD_NAME = /^(\d+)\.json$/;
const BACKUP_NAME = /^\d{8}-\d{6}-\d+(-\d+)?\.json$/;
const FT_RE = /^\d{6,20}$/;

export type SessionRecord = { name: string; pid: number; sessionId: string; token: string | null; domain: string | null; raw: string };
// 기록 하나를 읽는다 — 우리가 판단할 수 있는 꼴이 아니면 null(그 기록은 건드리지 않는다)
export function parseSessionRecord(name: string, raw: string): SessionRecord | null {
  const m = RECORD_NAME.exec(name);
  if (!m) return null;
  const pid = Number(m[1]);
  if (!Number.isSafeInteger(pid) || pid <= 1) return null;
  let o: unknown;
  try { o = JSON.parse(raw); } catch { return null; }
  if (!o || typeof o !== "object" || Array.isArray(o)) return null;
  const r = o as Record<string, unknown>;
  if (typeof r.sessionId !== "string" || !r.sessionId) return null;
  if (r.pid !== undefined && r.pid !== pid) return null; // 파일 이름의 번호와 안의 번호가 다르면 우리가 아는 꼴이 아니다
  const t = typeof r.procStartFt === "string" ? r.procStartFt : typeof r.procStart === "string" ? r.procStart : null; // Claude Code 와 같은 순서(procStartFt 먼저)
  return { name, pid, sessionId: r.sessionId, token: t && FT_RE.test(t) ? t : null, domain: typeof r.pidDomain === "string" && r.pidDomain ? r.pidDomain : null, raw };
}

// 이 컴퓨터의 표시 — Claude Code 가 Windows 에서 쓰는 꼴과 같다(확장 코드: `${process.platform}:${hostname().toLowerCase()}`)
export function ownPidDomain(platform: string, hostname: string): string { return `${platform}:${String(hostname).toLowerCase()}`; }

// 그 번호의 프로그램 — running: 돌고 있음 · startFt: 시작 시각(FILETIME 글자 · 모르면 null). 돌고 있는지 확인이 거부되면 부른 쪽이 'unknown' 으로 넘긴다
export type ProcInfo = { running: boolean | "unknown"; startFt: string | null };
export type GhostVerdict = "dead" | "reused" | "live" | "unknown" | "foreign";
// 판단 — dead · reused 만 옮긴다
export function ghostVerdict(rec: SessionRecord, proc: ProcInfo | undefined, ownDomain: string): GhostVerdict {
  if (rec.domain && rec.domain !== ownDomain) return "foreign";
  if (!proc || proc.running === "unknown") return "unknown";
  if (!proc.running) return "dead";
  if (!rec.token || !proc.startFt || !FT_RE.test(proc.startFt)) return "unknown";
  const d = BigInt(rec.token) - BigInt(proc.startFt);
  return (d < 0n ? -d : d) > START_TOLERANCE_FT ? "reused" : "live";
}

// 프로그램들의 시작 시각을 묻는 PowerShell 글 — 줄마다 '<번호> <시작 시각>' · 시작 시각을 못 읽으면 '<번호> ?' · 그 번호의 프로그램이 없으면 '<번호> -'
export function procQueryScript(pids: number[]): string {
  const ids = pids.filter((p) => Number.isSafeInteger(p) && p > 1).join(",");
  return `$ErrorActionPreference='SilentlyContinue';$ProgressPreference='SilentlyContinue';foreach($i in @(${ids})){$p=Get-Process -Id $i -ErrorAction SilentlyContinue;if($p){$t='?';try{$t=$p.StartTime.ToFileTimeUtc()}catch{};"$i $t"}else{"$i -"}}`;
}
// 따옴표를 거치지 않게 PowerShell 에 글을 넘기는 꼴(-EncodedCommand 의 값 — UTF-16LE 의 base64)
export function encodedPsCommand(script: string): string { return Buffer.from(script, "utf16le").toString("base64"); }
// 위 글의 출력을 읽는다 — 묻지 않은 번호 · 꼴이 다른 줄은 버린다
export function parseProcQuery(stdout: string, asked: number[]): Map<number, ProcInfo> {
  const want = new Set(asked);
  const out = new Map<number, ProcInfo>();
  for (const line of String(stdout || "").split(/\r?\n/)) {
    const m = /^(\d+) (\S+)$/.exec(line.trim());
    if (!m) continue;
    const pid = Number(m[1]);
    if (!want.has(pid)) continue;
    if (m[2] === "-") { out.set(pid, { running: false, startFt: null }); continue; }
    out.set(pid, { running: true, startFt: FT_RE.test(m[2]) ? m[2] : null });
  }
  return out;
}

const pad = (n: number, w = 2) => String(n).padStart(w, "0");
// 옮겨 둘 이름 — 옮긴 때(이 컴퓨터 시각)와 번호(같은 초에 같은 번호의 사본이 둘 이상이면 뒤에 차례 — 끊긴 옮기기를 거둘 때)
export function backupName(nowMs: number, pid: number, seq = 0): string {
  const d = new Date(nowMs);
  return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}-${pid}${seq > 0 ? "-" + seq : ""}.json`;
}
// 옮겨 둔 기록 가운데 최근 keep 개만 남긴다(우리가 쓴 이름의 파일만 — 이름에 옮긴 때가 앞에 있어 이름 순이 곧 시간 순)
export function pruneGhostBackups(dir: string, keep: number = GHOST_KEEP, fsImpl: Pick<typeof fs, "readdirSync" | "unlinkSync"> = fs): number {
  let names: string[];
  try { names = fsImpl.readdirSync(dir).filter((n) => BACKUP_NAME.test(n)).sort(); } catch { return 0; }
  let removed = 0;
  for (const n of names.slice(0, Math.max(0, names.length - Math.max(0, keep)))) { try { fsImpl.unlinkSync(path.join(dir, n)); removed++; } catch { /* 다음 때 다시 */ } }
  return removed;
}

// 확장을 지울 때 — 우리가 쓴 이름의 사본과 잠금만 지우고, 폴더는 비었을 때만 지운다(사용자가 넣어 둔 다른 파일은 그대로)
export function removeGhostBackups(dir: string): number {
  let names: string[];
  try { names = fs.readdirSync(dir); } catch { return 0; }
  let removed = 0;
  for (const n of names) { if (!BACKUP_NAME.test(n)) continue; try { fs.unlinkSync(path.join(dir, n)); removed++; } catch { /* 남은 것은 PRIVACY 안내대로 폴더 삭제로 */ } }
  try { if (!fs.readdirSync(dir).length) fs.rmdirSync(dir); } catch { /* 비지 않았거나 이미 없음 */ }
  return removed;
}

// 확장을 지울 때 — Claude 기록 폴더에 남은 우리 잠금 표지 가운데 주인 프로그램이 이미 끝난 것만 지운다(그 번호의 프로그램이 없음 — 확인이 거부되면 남김).
// 살아 있는 표지는 건드리지 않는다 — 같은 Claude 폴더를 쓰는 다른 VS Code 설치본의 창이 지금 옮기는 중일 수 있다(확인 검증 1회차: 주인을 보지 않고 지우면 그 창의 잠금이
// 사라져 다른 창이 함께 들어갔다). 끊긴 옮기기의 떼어 낸 기록도 여기서 건드리지 않는다 — 남은 창의 다음 둘러보기가 잠금 안에서 거둔다(점으로 시작하는 이름이라
// 그동안 Claude Code 는 기록으로 읽지 않는다). isRunning 은 그 번호의 프로그램이 도는지(확인이 거부되면 'unknown').
export function removeOwnSessionMarks(sessionsDir: string, isRunning: (pid: number) => boolean | "unknown"): number {
  let names: string[];
  try { names = fs.readdirSync(sessionsDir); } catch { return 0; }
  let done = 0;
  for (const n of names) {
    const m = HOLDER_NAME.exec(n);
    if (!m) continue;
    let run: boolean | "unknown";
    try { run = isRunning(Number(m[1])); } catch { run = "unknown"; }
    if (run !== false) continue; // 돌고 있거나 모름 — 살아 있는 표지일 수 있어 남긴다(남은 창이 시작 시각까지 견줘 스스로 거둔다)
    try { fs.unlinkSync(path.join(sessionsDir, n)); done++; } catch { /* 무해 */ }
  }
  return done;
}

type SweepFs = Pick<typeof fs, "readdirSync" | "readFileSync" | "writeFileSync" | "unlinkSync" | "mkdirSync" | "renameSync" | "linkSync" | "copyFileSync" | "statSync">;

// ── 창 사이 잠금 — 옮기기는 한 번에 한 창만 한다(구현 검증 2회차 차단 ①: 두 창이 같은 기록을 차례로 떼어 내고 되돌리는 순서가 겹치면, 먼저 떼어 낸 옛 글이
//    원래 자리에 되돌아오고 나중에 떼어 낸 새 글이 '자리에 더 새것이 있다'로 버려졌다).
//    창마다 자기 표지 파일(.codex-peek-sweep-<프로그램 번호>-<그 프로그램이 시작된 때>-<글자>.lock — 기록 폴더 안)을 먼저 만들고, 그 뒤에 표지들을 훑어 살아 있는 다른 표지가 있으면 자기 표지를
//    거두고 물러난다(기다리지 않음 — 다음 둘러보기에서). 둘이 함께 들어가려면 서로 상대가 만들기 전에 훑어야 하는데, 각자 훑기 전에 자기 것을 만들었으므로 그럴 수 없다.
//    표지의 주인이 살아 있는지는 기록 판단과 같은 방법으로 가린다: 그 번호의 프로그램이 없거나, 있어도 시작 시각이 표지의 것과 다르면(번호 재사용) 끝난 표지라
//    지워도 된다. 그 밖(살아 있음 · 확인 못 함 · 훑기 전에 확인하지 못한 새 표지)은 살아 있는 것으로 보고 물러난다.
//    표지에 적는 시작 시각은 Windows 가 알려 주는 그 프로그램의 생성 시각(FILETIME — 기록 판단과 같은 PowerShell 물음으로 이 프로그램 자신의 번호를 함께 물어 얻음)이다.
//    다른 창이 견주는 값과 출처가 같아 정확히 같아야 같은 프로그램이다(4회차 차단 ④: 처음 판은 '지금 − 돈 시간'으로 스스로 어림해 적어, 시계가 몇 초 조정되면
//    살아 있는 표지를 끝난 것으로 보고 두 창이 함께 들어갔다). 자기 시작 시각을 묻지 못하면 표지를 만들지 않고 이번에는 옮기지 않는다.
//    (3회차 차단 ①: 처음 판은 '2분 넘게 남은 잠금을 옆으로 떼어 내 거두기'였는데, 거두는 순간 자리가 비어 다른 창이 들어오거나, 2분 넘게 멈춘 창의 잠금을 빼앗았다.
//     이 판은 남의 표지를 옮기지 않고 주인이 끝난 표지만 지우므로 그런 틈이 없다.)
// 표지는 치우는 대상인 Claude 기록 폴더(sessions) 안에 둔다 — 그 폴더를 다루는 모든 창이(하네스 폴더를 서로 다르게 지정한 실행 환경이어도) 같은 표지를 본다
// (5회차 차단: 하네스 폴더의 사본 폴더에 두었더니, 하네스 폴더만 다른 두 실행 환경이 같은 기록 폴더를 함께 옮겼다). 이름이 숫자로 시작하지 않아 Claude Code 는 기록으로 읽지 않는다.
const HOLDER_NAME = /^\.codex-peek-sweep-(\d+)-(\d{6,20})-[0-9a-z]+\.lock$/;
export type Holder = { pid: number; startFt: string }; // startFt = Windows 가 알려 주는 그 프로그램의 생성 시각(FILETIME 글자)
export function holderName(self: Holder): string { return `.codex-peek-sweep-${self.pid}-${self.startFt}-${Math.random().toString(36).slice(2, 10) || "0"}.lock`; }
// 표지 하나의 주인이 끝났는가 — proc 는 그 번호의 프로그램 정보(돌고 있는지 · 시작 시각). 모르면 끝났다고 하지 않는다.
export function holderGone(h: Holder, proc: ProcInfo | undefined, selfPid: number): boolean {
  if (h.pid === selfPid) return true; // 이 프로그램 안에서 둘러보기는 한 번에 하나(확장의 ghostSweepRunning) — 훑기 전부터 있던 같은 번호의 표지는 앞서 끊긴 것(같은 프로그램의 찌꺼기 · 다르면 번호 재사용)
  if (!proc || proc.running === "unknown") return false;
  if (proc.running === false) return true;
  if (!proc.startFt || !/^\d{6,20}$/.test(proc.startFt)) return false;
  return BigInt(proc.startFt) !== BigInt(h.startFt); // 같은 출처의 값 — 다르면 그 번호를 다른 프로그램이 다시 받은 것
}
export function withHolderLock<T>(dir: string, self: Holder, gone: Set<string>, fn: () => T, f: SweepFs = fs): { ok: true; result: T } | { ok: false } {
  const mine = holderName(self);
  const mp = path.join(dir, mine);
  try { f.writeFileSync(mp, "", { encoding: "utf8", flag: "wx" }); } catch { return { ok: false }; }
  let names: string[] = [];
  try { names = f.readdirSync(dir); } catch { try { f.unlinkSync(mp); } catch { /* 무해 */ } return { ok: false }; }
  let busy = false;
  for (const n of names) {
    if (n === mine || !HOLDER_NAME.test(n)) continue;
    if (gone.has(n)) { try { f.unlinkSync(path.join(dir, n)); } catch { /* 다음 때 다시 */ } continue; } // 주인이 끝난 표지 — 지워도 된다
    busy = true; // 살아 있거나 모르는 표지(훑기 전에 확인하지 못한 새 표지 포함) — 다른 창이 옮기는 중일 수 있다
  }
  if (busy) { try { f.unlinkSync(mp); } catch { /* 무해 */ } return { ok: false }; }
  try { return { ok: true, result: fn() }; }
  finally { try { f.unlinkSync(mp); } catch { /* 남아도 다음 둘러보기가 '같은 프로그램의 찌꺼기'로 지운다 */ } }
}

export type SweepOpts = {
  sessionsDir: string;
  backupDir: string;
  ownDomain: string;
  self: { pid: number };                                                           // 이 프로그램(확장 실행 쪽)의 번호 — 시작 시각은 아래 물음으로 함께 얻어 잠금 표지에 적는다
  isRunning: (pid: number) => boolean | "unknown";                                 // 지금 돌고 있는가(확인이 거부되면 'unknown')
  queryStarts: (pids: number[]) => Promise<Map<number, ProcInfo> | null>;           // 돌고 있는 번호들의 시작 시각(묻지 못하면 null)
  now: () => number;
  fsImpl?: SweepFs;
};
export type SweepResult = { moved: Array<{ pid: number; sessionId: string; verdict: GhostVerdict; backup: string }>; kept: number; skipped: number; locked?: boolean };
// 한 번 둘러본다.
//  ① 잠금 밖: 기록을 모두 읽고(이 글이 판단의 기준) → 그 번호의 프로그램이 도는지 · 시작 시각을 묻고(잠금 표지의 주인도 함께) → 주인이 없는 기록을 고른다.
//     옮길 것도 끊긴 옮기기의 흔적도 없으면 여기서 끝(잠금 · 폴더를 만들지 않음).
//  ② 잠금 안: 끊긴 옮기기를 먼저 거두고 → 고른 기록마다 그 자리에서 통째로 떼어 내어, 떼어 낸 글이 ①에서 읽은 글과 같을 때만 사본을 남기고 거둔다.
//     다르면(①의 읽기 뒤에 같은 번호의 새 Claude 가 썼으면) 원래 자리에 되돌린다 — 자리에 더 새것이 있으면 덮지 않는다(잠금 안이라 그 새것은 Claude 가 쓴 것뿐이다).
//     ①의 읽기가 프로그램 확인보다 앞이므로, 떼어 낸 글이 그 글과 같다는 것은 '주인이 없다고 확인한 바로 그 기록'이라는 뜻이다.
export async function sweepClaudeGhosts(o: SweepOpts): Promise<SweepResult> {
  const f = o.fsImpl || fs;
  const res: SweepResult = { moved: [], kept: 0, skipped: 0 };
  let all: string[];
  try { all = f.readdirSync(o.sessionsDir); } catch { return res; }
  const leftovers = all.some((n) => TAKE_NAME.test(n));
  const recs: SessionRecord[] = [];
  for (const n of all.filter((x) => RECORD_NAME.test(x))) {
    let raw: string;
    try { raw = String(f.readFileSync(path.join(o.sessionsDir, n), "utf8")); } catch { res.skipped++; continue; }
    const r = parseSessionRecord(n, raw);
    if (r) recs.push(r); else res.skipped++;
  }
  const holderNames = all.filter((n) => HOLDER_NAME.test(n)); // 잠금 표지는 기록 폴더 안에 있다
  const holders = holderNames.map((n) => { const m = HOLDER_NAME.exec(n) as RegExpExecArray; return { name: n, pid: Number(m[1]), startFt: m[2] }; });
  const procs = new Map<number, ProcInfo>();
  const alive = new Set<number>();
  const check = (pid: number) => {
    if (procs.has(pid) || alive.has(pid)) return;
    let run: boolean | "unknown";
    try { run = o.isRunning(pid); } catch { run = "unknown"; }
    if (run === true) alive.add(pid); else procs.set(pid, { running: run, startFt: null });
  };
  for (const r of recs) if (!(r.domain && r.domain !== o.ownDomain)) check(r.pid);
  for (const h of holders) if (h.pid !== o.self.pid) check(h.pid);
  alive.add(o.self.pid); // 이 프로그램 자신의 시작 시각도 같은 물음으로 — 잠금 표지에 적을 값
  {
    let q: Map<number, ProcInfo> | null = null;
    try { q = await o.queryStarts([...alive]); } catch { q = null; }
    // 물었는데 답에 없는 번호는 그사이 끝났을 수도, 묻지 못했을 수도 있다 — 돌고 있음 · 시작 시각 모름(=손대지 않음 · 표지는 살아 있는 것으로)으로 둔다
    for (const pid of alive) procs.set(pid, (q && q.get(pid)) || { running: true, startFt: null });
  }
  const cands: Array<{ r: SessionRecord; v: GhostVerdict }> = [];
  for (const r of recs) {
    const v = ghostVerdict(r, procs.get(r.pid), o.ownDomain);
    if (v === "dead" || v === "reused") cands.push({ r, v }); else res.kept++;
  }
  if (!cands.length && !leftovers) return res;
  const selfInfo = procs.get(o.self.pid);
  const selfFt = selfInfo && selfInfo.startFt && /^\d{6,20}$/.test(selfInfo.startFt) ? selfInfo.startFt : null;
  if (!selfFt) { res.skipped += cands.length; res.locked = true; return res; } // 자기 시작 시각을 묻지 못했다 — 표지를 만들 수 없어 이번에는 옮기지 않는다
  const gone = new Set(holders.filter((h) => holderGone(h, procs.get(h.pid), o.self.pid)).map((h) => h.name));
  try { f.mkdirSync(o.backupDir, { recursive: true }); } catch { res.skipped += cands.length; return res; }
  const lk = withHolderLock(o.sessionsDir, { pid: o.self.pid, startFt: selfFt }, gone, () => {
    try { recoverTakes(o.sessionsDir, o.backupDir, o.now(), f); } catch { /* 다음 때 다시 */ }
    for (const { r, v } of cands) {
      const src = path.join(o.sessionsDir, r.name);
      const take = path.join(o.sessionsDir, takeName(r.pid, o.now()));
      try { f.renameSync(src, take); } catch { res.skipped++; continue; } // 그사이 주인이 지웠음 · 쓰는 중이라 못 옮김
      let got: string | null = null;
      try { got = String(f.readFileSync(take, "utf8")); } catch { got = null; }
      if (got !== r.raw) { putBack(f, take, src); res.kept++; continue; }
      let name = "";
      for (let seq = 0; seq < 10 && !name; seq++) { // 같은 초 같은 번호의 사본이 이미 있으면(끊긴 옮기기를 방금 거둔 것 등) 뒤에 차례
        const cand = backupName(o.now(), r.pid, seq);
        try { f.writeFileSync(path.join(o.backupDir, cand), r.raw, { encoding: "utf8", flag: "wx" }); name = cand; }
        catch (e: any) { if (!(e && e.code === "EEXIST")) break; }
      }
      if (!name) { putBack(f, take, src); res.skipped++; continue; } // 사본을 못 남기면 되돌려 둔다(낡은 기록이라 되돌려도 해가 없고 다음에 다시 본다)
      try { f.unlinkSync(take); } catch { /* 남으면 다음 둘러보기의 recoverTakes 가 거둔다 */ }
      res.moved.push({ pid: r.pid, sessionId: r.sessionId, verdict: v, backup: name });
    }
    if (res.moved.length) pruneGhostBackups(o.backupDir, GHOST_KEEP, f);
    return true;
  }, f);
  if (!lk.ok) { res.skipped += cands.length; res.locked = true; } // 다른 창이 지금 옮기는 중 — 다음 둘러보기에서
  return res;
}

// 떼어 낸 기록의 이름 — 숫자로 시작하지 않는다(Claude Code 는 이름을 숫자로 읽지 못하면 그 파일을 기록으로 치지 않는다 — 확장 코드의 이름 판독).
// 이름에 떼어 낸 때를 넣는다 — 같은 번호의 떼어 낸 것이 둘 이상 남았을 때 어느 것이 나중 것(그 자리의 더 새 글)인지 가린다(이름 바꾸기는 파일 시각을 바꾸지 않는다).
const TAKE_NAME = /^\.codex-peek-take-(\d+)-([0-9a-z]+)-[0-9a-z]+$/;
export function takeName(pid: number, nowMs: number): string { return `.codex-peek-take-${pid}-${Math.max(0, Math.floor(nowMs)).toString(36)}-${Math.random().toString(36).slice(2, 8) || "0"}`; }
// 떼어 낸 것을 원래 자리에 되돌린다 — 원래 자리에 이미 파일이 있으면(주인이 다시 씀 — 더 새것) 그것을 덮지 않고 떼어 낸 것을 버린다.
// 되돌리지도 버리지도 못하면 남겨 두고 다음 둘러보기의 recoverTakes 가 다시 한다. (옮기기 · 끊긴 것 거두기 모두 잠금 안에서만 이것을 부른다)
function putBack(f: SweepFs, take: string, src: string): void {
  try { f.linkSync(take, src); }
  catch (e: any) {
    if (!(e && e.code === "EEXIST")) {
      try { f.copyFileSync(take, src, fs.constants.COPYFILE_EXCL); }
      catch (e2: any) { if (!(e2 && e2.code === "EEXIST")) return; }
    }
  }
  try { f.unlinkSync(take); } catch { /* 다음 둘러보기에서 */ }
}
// 도중에 끊긴 옮기기의 뒷정리(창이 죽음 등) — 잠금 안에서만 부른다: 잠금 안에서 보이는 떼어 낸 기록은 모두 끊긴 옮기기가 남긴 것이다(옮기는 중인 다른 창이 없다).
// 번호마다: 원래 자리가 비어 있으면 가장 나중에 떼어 낸 것(그 자리에 있던 가장 새 글 — 살아 있는 기록이었을 수 있다)을 되돌리고, 나머지는 사본으로 남기고 거둔다.
// (구현 검증 2회차 차단 ②: 같은 번호의 떼어 낸 것 둘을 목록 순서대로 처리해 옛 글을 되돌리고 살아 있는 새 글을 사본으로 보냈다.)
// 되돌린 것이 낡은 기록이면 이어지는 판단이 다시 옮긴다. 사본을 더했으면 최근 20개로 정리한다(구현 검증 2회차 보완 ⑥).
export function recoverTakes(sessionsDir: string, backupDir: string, nowMs: number, f: SweepFs = fs): number {
  let names: string[];
  try { names = f.readdirSync(sessionsDir); } catch { return 0; }
  const byPid = new Map<string, Array<{ n: string; at: number }>>();
  for (const n of names) {
    const m = TAKE_NAME.exec(n);
    if (!m) continue;
    const at = parseInt(m[2], 36);
    const list = byPid.get(m[1]) || [];
    list.push({ n, at: Number.isFinite(at) ? at : 0 });
    byPid.set(m[1], list);
  }
  let done = 0, copied = 0;
  for (const [pid, takes] of byPid) {
    takes.sort((a, b) => a.at - b.at || (a.n < b.n ? -1 : a.n > b.n ? 1 : 0));
    const src = path.join(sessionsDir, `${pid}.json`);
    let exists = true;
    try { f.statSync(src); } catch { exists = false; }
    const rest = exists ? takes : takes.slice(0, -1);
    if (!exists) { putBack(f, path.join(sessionsDir, takes[takes.length - 1].n), src); done++; }
    let seq = 0;
    for (const t of rest) {
      const take = path.join(sessionsDir, t.n);
      for (; seq < 100; seq++) {
        try { f.mkdirSync(backupDir, { recursive: true }); f.copyFileSync(take, path.join(backupDir, backupName(nowMs, Number(pid), seq)), fs.constants.COPYFILE_EXCL); break; }
        catch (e: any) { if (!(e && e.code === "EEXIST")) { seq = 100; break; } }
      }
      if (seq >= 100) continue; // 사본을 못 남겼다 — 떼어 낸 것을 그대로 두고 다음 둘러보기에서
      seq++;
      try { f.unlinkSync(take); done++; copied++; } catch { /* 다음 둘러보기에서 */ }
    }
  }
  if (copied) pruneGhostBackups(backupDir, GHOST_KEEP, f);
  return done;
}
