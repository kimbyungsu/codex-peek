/*
 * ask --net 옵트인 — 검증 1회 한정 '파일 읽기전용 유지 + 네트워크 허용' 권한 프로필 주입.
 * 배경(실측 2026-07-02, codex-cli 0.118 · Windows): 기본 read-only 샌드박스는 죽은 프록시(127.0.0.1:9)를 하위 셸에
 * 심어 통신을 끊는다. -c 로 permissions 프로필(extends=:read-only + network.enabled)을 주면 프록시가 해제되고
 * git ls-remote가 성공하며 파일 쓰기는 여전히 거부된다. 도메인 allowlist는 Windows 미집행 실측이라 안 넣는다(거짓 안전감 방지).
 */
const path = require("path");
const fs = require("fs");
const { netArgs, netNote, askRequest } = require(path.join(__dirname, "..", "bridge", "codex-bridge.js"));
let pass = 0, fail = 0;
function ok(c, m) { if (c) { pass++; console.log("  ✅ " + m); } else { fail++; console.log("  ❌ " + m); } }

console.log("[netArgs] -c 오버라이드 구성 — config.toml 무접촉 원칙");
const a = netArgs();
ok(a.length === 8 && a.filter((x) => x === "-c").length === 4, "-c 4쌍 구조");
ok(a.includes("default_permissions=netverify"), "프로필 지정(default_permissions)");
ok(a.includes('permissions.netverify.extends=":read-only"'), "파일시스템은 읽기전용 상속(:read-only)");
ok(a.includes("permissions.netverify.network.enabled=true"), "네트워크 허용");
ok(a.includes("permissions.netverify.network.mode=limited"), "mode=limited(실측 성공 조합 고정)");
ok(!a.some((x) => /domains/.test(x)), "도메인 allowlist 미포함(Windows 미집행 실측 — 거짓 안전감 방지)");
ok(!a.some((x) => /workspace-write|danger/.test(x)), "쓰기 샌드박스로 격상하지 않음");

console.log("[netNote] 검증자에게 주는 안내 — 양언어 + Windows 인증서(schannel) 우회 힌트");
ok(/읽기전용/.test(netNote("ko")) && /sslBackend=openssl/.test(netNote("ko")), "KO: 읽기전용 유지 + openssl 힌트");
ok(/read-only/.test(netNote("en")) && /sslBackend=openssl/.test(netNote("en")), "EN: read-only + openssl 힌트");

console.log("[지시문] 매 턴 주입되는 검증 지시가 구현모델에게 --net의 존재·사용 기준을 양언어로 알리는지");
const { buildVerifyDirective } = require(path.join(__dirname, "..", "bridge", "contract-lib.js"));
for (const m of ["always", "plancode", "code"]) {
  const ko = buildVerifyDirective(m, "ko"), en = buildVerifyDirective(m, "en");
  ok(/\[원격 확인\]/.test(ko) && /ask.*--net|--net.*ask|`--net`/.test(ko) && /읽기 전용/.test(ko), `KO(${m}): [원격 확인] 단락 + --net + 읽기전용 유지 명시`);
  ok(/\[Remote checks\]/.test(en) && /`--net`/.test(en) && /read-only/.test(en), `EN(${m}): [Remote checks] + --net + read-only 명시`);
  ok(/로컬 파일로 충분한 검증엔 --net을 쓰지 마라/.test(ko) && /Do not use --net when local files suffice/.test(en), `양언어(${m}): 남용 금지 기준 포함`);
}

console.log("[배선] cmdAsk가 --net을 인식하고 resume·새세션 양쪽에 주입하는지(소스 검사)");
const src = fs.readFileSync(path.join(__dirname, "..", "bridge", "codex-bridge.js"), "utf8");
ok(/const net = rest\.includes\("--net"\)/.test(src), "--net 플래그 파싱");
const parsed = askRequest(["--allow-new", "--net", "검증", "본문"]);
ok(parsed.flags.includes("--net") && parsed.flags.includes("--allow-new") && parsed.prompt === "검증 본문", "--net과 제어 플래그가 프롬프트 본문에서 제거됨");
ok((src.match(/net \? netArgs\(\) : \[\]/g) || []).length === 2, "resume + 새 세션 두 호출 모두 주입");
ok((src.match(/net \? netNote\(langSnap\) : ""/g) || []).length === 3, "세 경로(resume·new·claude) 모두 프롬프트에 netNote 첨부");

console.log("[실제 검증 실행] 평소 요청은 늘 읽기 전용을 직접 말함 — 새 대화 · 이어 열기 · --net 뒤의 평소 요청(D-2026-12-22-verify-readonly-explicit)");
{
  const os = require("os"), cp = require("child_process");
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "net-args-")), HOME = path.join(tmp, "bridge"), CH = path.join(tmp, "codex"), ws = path.join(tmp, "ws"), got = path.join(tmp, "args.jsonl"), fake = path.join(tmp, "fake-codex.js"), ID = "12345678-1234-4123-8123-123456789abc", dir = path.join(CH, "sessions", "2026", "12", "22");
  for (const d of [HOME, dir, ws]) fs.mkdirSync(d, { recursive: true });
  // 가짜 Codex: 받은 인자를 적고, 대화 기록과 통과 답을 남긴다(실제 호출 없음)
  fs.writeFileSync(fake, `const fs=require("fs");process.stdin.resume();process.stdin.on("end",()=>{const a=process.argv.slice(2),f=${JSON.stringify(path.join(dir, "rollout-2026-12-22T10-00-00-" + ID + ".jsonl"))};fs.appendFileSync(${JSON.stringify(got)},JSON.stringify(a)+"\\n");if(!fs.existsSync(f))fs.writeFileSync(f,JSON.stringify({type:"session_meta",timestamp:new Date().toISOString(),payload:{id:${JSON.stringify(ID)},cwd:process.cwd()}})+"\\n");process.stdout.write(JSON.stringify({type:"thread.started",thread_id:${JSON.stringify(ID)}})+"\\n");fs.writeFileSync(a[a.indexOf("-o")+1],"본문\\n[지적 목록 v2]\\n[지적 목록 끝]\\n검증: 통과\\n");});`);
  const env = { ...process.env, CODEX_BRIDGE_HOME: HOME, CODEX_HOME: CH, CODEX_BIN: fake, CLAUDE_PROJECT_DIR: ws, CLAUDE_CODE_SESSION_ID: "net-args-session" };
  const ask = (...x) => cp.spawnSync(process.execPath, [path.join(__dirname, "..", "bridge", "codex-bridge.js"), "ask", "--allow-new", ...x], { cwd: ws, env, encoding: "utf8", windowsHide: true });
  const rs = [ask("목표: 하나"), ask("--net", "목표: 둘"), ask("목표: 셋")], calls = fs.existsSync(got) ? fs.readFileSync(got, "utf8").trim().split("\n").map((l) => JSON.parse(l)) : [];
  const sb = (c) => { const i = c.indexOf("--sandbox"); return i > 0 && c[i + 1] === "read-only" && !c.some((x) => /netverify/.test(x)) ? i : -1; };
  ok(calls.length === 3 && rs.every((r) => r.status === 0), "세 번 모두 가짜 Codex 까지 닿아 끝남 " + JSON.stringify([calls.length, rs.map((r) => r.status), rs.map((r) => String(r.stderr).slice(-160)).filter(Boolean)[0] || ""]).slice(0, 300));
  ok(calls.length === 3 && !calls[0].includes("resume") && sb(calls[0]) > 0, "★새 대화: --sandbox read-only 를 직접 말함");
  ok(calls.length === 3 && calls[1].includes("resume") && !calls[1].includes("--sandbox") && calls[1].includes("default_permissions=netverify"), "--net: 종전 그대로(읽기 전용 + 통신 허용 프로필만)");
  ok(calls.length === 3 && calls[2].includes("resume") && sb(calls[2]) > 0 && sb(calls[2]) < calls[2].indexOf("resume"), "★--net 바로 뒤의 평소 이어 열기: resume 앞에서 읽기 전용을 직접 말함(저장된 netverify 를 찾다 실패하지 않게)");
  try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* 정리 실패 무해 */ }
}

console.log(`\n결과: ${pass} 통과 / ${fail} 실패`);
process.exit(fail ? 1 : 0);
