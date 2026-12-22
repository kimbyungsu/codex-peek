// 혼합 설치 세대 불일치 봉합(2026-08-12) — 마켓 업데이트가 실행부를 못 덮어 고착되던 실사고의 구조 처방.
// ① 판정 순수 함수 추출 실행(무수정+구세대=자동 / 수정·판정불가=경보 / 동세대=none) ② 배선 소스 계약.
const fs = require("fs");
const path = require("path");

const ROOT = path.join(__dirname, "..");
const src = fs.readFileSync(path.join(ROOT, "src", "extension.ts"), "utf8");
const outSrc = fs.readFileSync(path.join(ROOT, "out", "extension.js"), "utf8");
const inst = fs.readFileSync(path.join(ROOT, "install.js"), "utf8");

let pass = 0, fail = 0;
const ok = (c, n) => { (c ? pass++ : fail++); console.log((c ? "  ✅ " : "  ❌ ") + n); };

console.log("[1] 판정 순수 함수 — 컴파일 산출물에서 추출 실행");
{
  const b1 = outSrc.indexOf("function versionLt(");
  const e1 = outSrc.indexOf("\nfunction ", b1 + 10);
  const b2 = outSrc.indexOf("function decideManualBridgeSync(");
  const e2 = outSrc.indexOf("\nfunction ", b2 + 10);
  ok(b1 > 0 && b2 > 0, "두 함수 추출 가능");
  const mod = new Function(outSrc.slice(b1, e1) + "\n" + outSrc.slice(b2, e2) + "\nreturn { versionLt, decideManualBridgeSync };")();
  ok(mod.versionLt("0.1.88", "0.1.96") === true && mod.versionLt("0.1.96", "0.1.96") === false && mod.versionLt("0.2.0", "0.1.99") === false, "세대 비교(x.y.z 숫자)");
  ok(mod.versionLt("dev", "0.1.96") === false && mod.versionLt("0.1", "0.1.96") === false, "해석 불가=자동 덮기 금지 방향(false)");
  ok(mod.decideManualBridgeSync(0, null, null, "0.1.96") === "none", "동세대=none(승격만)");
  ok(mod.decideManualBridgeSync(3, 0, "0.1.88", "0.1.96") === "auto", "무수정 설치기 배포본+구세대=자동 동기화");
  ok(mod.decideManualBridgeSync(3, 1, "0.1.88", "0.1.96") === "notice", "파일 1개라도 수정 감지=자동 금지·경보");
  ok(mod.decideManualBridgeSync(3, 0, "0.1.96", "0.1.96") === "notice", "동버전 manifest(세대 우열 없음)=자동 금지");
  ok(mod.decideManualBridgeSync(3, 0, "0.2.0", "0.1.96") === "notice", "개발자의 더 새로운 수동 빌드=절대 안 덮음");
  ok(mod.decideManualBridgeSync(3, null, null, "0.1.96") === "notice", "manifest 부재(구식 설치)=경보(조용한 고착 금지)");
}

console.log("[2] 배치 흐름 ④ 재작성 — 무조건 존중 폐기·판정 분기");
{
  const b = src.indexOf("function deployBridgeRuntime(");
  const e = src.indexOf("\nfunction ", b + 10);
  const fn = src.slice(b, e);
  ok(!/return false;\s*\/\/ 정상 수동 설치 존중/.test(fn), "구 '무조건 존중' 분기 소멸");
  ok(fn.includes("decideManualBridgeSync(drift.length, mismatch,") && fn.includes('decision === "auto"'), "판정 함수 경유(자동 경로)");
  ok(/asked = true;\s*askMani = mani;\s*const hn = installHalfNow\(context\.extensionPath, ver\);\s*const fc = driftForeignCount\(src, mani\);\s*out\.half = hn;/.test(fn) && /if \(maniBusy \|\| mismatchUnsure\) return false;/.test(fn) && /const o1 = askOutcome\(\{ names: scan\.names, rtUnsure: scan\.rtUnsure, srcUnsure: scan\.srcUnsure \|\| fillUnsure \}, fc, hn\);\s*if \(o1\.ask === undefined\) return false;[^\n]*\s*out\.ask = o1\.ask; out\.soft = o1\.soft;/.test(fn) && /const rs = bundleDriftScan\(src\);\s*const o2 = askOutcome\(\{ names: rs\.names, rtUnsure: rs\.rtUnsure, srcUnsure: rs\.srcUnsure \|\| fillUnsure \|\| !allOk \}, driftForeignCount\(src, askMani\), out\.half \|\| \{ state: "unsure" \}\);\s*out\.ask = o2\.ask; out\.soft = o2\.soft;/.test(fn) && /decideManualBridgeSync\(drift\.length, mismatch,/.test(fn), "자동 불가=물을 것을 남김 — 견준 결과 셋을 한 곳(askOutcome)에서 채울 파일을 고른 뒤 한 번 가리고, 읽지 못한 것이 걸렸으면 파일도 경보도 건드리지 않음 · 채운 뒤에는 같은 규칙으로 다시 가림(채우기가 온전히 되지 않았으면 가리지 못함 쪽으로 · D-2026-12-05-install-truth)");
  ok(/if \(drift\.length === 0\) \{/.test(fn) && /const hn = installHalfNow\(context\.extensionPath, ver\);\s*out\.half = hn;\s*if \(hn\.state !== "none"\) \{ if \(hn\.state === "half"\) out\.ask = null; return true; \}\s*targets = \[\]; writeStamp = true;/.test(fn), "동세대=관리 모드 승격(다음 업데이트부터 자동) — 다만 한쪽만 설치됨이거나 가리지 못한 켜짐에는 올리지 않음(설치 기록을 다시 쓰면 그 설치와의 묶음이 끊겨 경보가 사라진다)");
  ok(!/syncBridgeDriftEvents\(/.test(fn) && /if \(lk !== null && !out\.stampBusy\) \{ try \{ const ev9 = finishBridgeDriftEvents\(context\.extensionPath, ver, out\.ask, out\.half, out\.soft\); if \(judged\) judged\.ev = ev9; \}/.test(fn), "배치 함수는 경보를 직접 쓰지 않고, 잠금을 푼 뒤 한 번에 맞춘다(모두 같음으로 끝나는 갈래도 남은 경보를 지운다 · 잠금 안에서 읽은 판정과 '읽지 못한 것이 걸렸는지'를 그대로 넘김 · 표식이 읽히지 않은 켜짐에는 맞추지 않음)");
  ok(/let stampRaw: string \| null = null;\s*try \{ stampRaw = fs\.readFileSync\(BRIDGE_STAMP, "utf8"\); \} catch \(e: any\) \{ if \(!\(e && e\.code === "ENOENT"\)\) out\.stampBusy = true; \}\s*if \(stampRaw !== null\) \{ try \{ stamp = JSON\.parse\(stampRaw\); \} catch \{/.test(fn) && (fn.match(/out\.stampBusy/g) || []).length === 2, "표식은 한 번 읽는다 — 없으면(ENOENT) · 읽혔지만 깨졌으면 종전대로 표식 없음이고, 있는데 읽히지 않을 때만 '읽히지 않음'으로 적어 둔다(적는 곳 하나 · 보는 곳 하나)");
  ok(/if \(!settleManagedManifest\(src, ver\)\) return false;\s*out\.ask = null; return false;/.test(fn) && /if \(allOk && !asked && out\.ask === undefined\) out\.ask = null;/.test(fn), "물을 것 없음은 '모두 같고 설치 기록도 그대로 말함이 확인됨'과 '배치가 모두 성공'에서만 확정(일부 실패 · 설치 기록을 살피지 못함 = 가리지 못함 → 경보를 건드리지 않음 · 묻는 갈래의 가림은 그 갈래가 직접 정한다)");
  // 재검증 blocker① 반례: 새 파일 추가 업데이트가 판정을 우회하지 않는다 — 부재·기존 파일을 한 판정으로 통합
  ok(!/absent\.length > 0[\s\S]{0,80}targets = absent; writeStamp = false;\s*\/\/ 손상 수동 설치/.test(fn), "구 '누락분만 조용히 보충' 분기 소멸(판정 우회 차단)");
  ok(/if \(absent\.includes\(f\)\) continue;\s*\/\/ 부재=수정 증거 아님/.test(fn), "부재 파일=드리프트로만(수정 증거 아님 — 자동 경로 유지 · 없는 파일은 켜짐의 첫머리에서 한 번 물어 둔 답으로 가린다)");
  // 있는지를 묻는 조회가 실패한 것을 '없음'으로 치지 않는다(구현 검증 13회차): 켜짐의 첫머리에서 파일마다 한 번만 묻고, 알 수 없는 파일이 있으면 아무것도 건드리지 않는다
  ok(/const here = hookSetup\.BRIDGE_SCRIPTS\.map\(\(f\) => runtimeFileHere\(f\)\);\s*if \(here\.includes\("unsure"\)\) return false;\s*const absent = hookSetup\.BRIDGE_SCRIPTS\.filter\(\(_f, i\) => here\[i\] === "absent"\);/.test(fn) && !/existsSync\(path\.join\(BRIDGE_DIR/.test(src.slice(src.indexOf("function bundleDriftScan("), src.indexOf("function deployBridgeRuntime(")) + fn) && /function runtimeFileHere\(f: string\): "present" \| "absent" \| "unsure" \{\s*try \{ fs\.statSync\(path\.join\(BRIDGE_DIR, f\)\); return "present"; \} catch \(e: any\) \{ return e && e\.code === "ENOENT" \? "absent" : "unsure"; \}\s*\}/.test(src), "실행 파일이 있는지는 있다 · 없다 · 알 수 없다로 가린다(없다는 ENOENT 일 때만) — 켜짐의 첫머리에서 한 번 묻고 알 수 없으면 가리지 못함 · 두 벌을 견주고 넣고 보관하는 함수들(두 벌 견주기부터 배치 함수까지)에 일하는 쪽 파일을 existsSync 로 묻는 자리가 남아 있지 않음");
  // 재확인 blocker 반례: manifest 키가 빠진 '존재' 파일은 번들과 같을 때만 무해 — 다르면 수정 증거(자동 덮기 금지)
  ok(/typeof mh !== "string"[\s\S]{0,700}if \(curK !== wantK\) mismatch\+\+;/.test(fn), "manifest 키 없는 존재 파일=번들 대조(다르면 수정 증거 — 손상 manifest 오인 덮기 차단)");
  ok(/const fillTable = maniTable\(mani && mani\.files\);\s*const fillable = hn\.state === "half"\s*\? absent\.filter\(\(f\) => \{\s*const mh = fillTable\.get\(f\.toLowerCase\(\)\);\s*if \(!mh\) return true;\s*const st = extFileState\(path\.join\(src, f\)\);\s*if \(st === null\) \{ fillUnsure = true; return false; \}\s*return st === mh\.hash;\s*\}\)\s*: absent;/.test(fn) && /if \(fillable\.length === 0\) return false;\s*targets = fillable; writeStamp = false;/.test(fn), "경보 경로=부재분만 보충(기존 파일 무접촉) — 한쪽만 설치됨인 동안에는 확장의 사본이 그 설치가 넣은 내용과 같은 파일만(설치 기록에 이름이 없는 파일은 종전대로 · 사본이 읽히지 않으면 채우지 않고 가리지 못함 쪽으로)");
  ok(/for \(const f of targets\) \{ try \{ bodies\.set\(f, fs\.readFileSync\(path\.join\(src, f\), "utf8"\)\); \} catch \{ readOk = false; \} \}\s*let allOk = readOk;/.test(fn) && /if \(readOk \|\| !writeStamp\) \{/.test(fn), "넣을 원본을 먼저 모두 읽음 — 통째로 바꾸는 길은 하나라도 못 읽으면 아무 파일도 바꾸지 않음(없는 파일 채우기만 읽힌 것부터)");
}

console.log("[2b] 1클릭 복구 — 백업 실패=중단(실행 반례·재검증 blocker②)");
{
  // 컴파일 산출물에서 forceSyncBridgeRuntime 추출, 의존성 주입으로 '백업 copy 실패' 시나리오 실행
  const b = outSrc.indexOf("function forceSyncBridgeRuntime(");
  const e = outSrc.indexOf("\nfunction ", b + 10);
  ok(b > 0 && e > b, "복구 함수 추출 가능");
  const hb = outSrc.indexOf("function runtimeFileHere(");
  const body = outSrc.slice(b, e) + "\n" + outSrc.slice(hb, outSrc.indexOf("\nfunction ", hb + 10)); // 복구 함수가 쓰는 '있는가' 조회도 함께 뽑는다
  const writes = [];
  let statMode = "present"; // 일하는 쪽 파일의 '있는가' 조회가 돌려줄 답: present · absent(ENOENT) · busy(조회 실패)
  const fakeFs = {
    mkdirSync: () => {},
    existsSync: () => true,
    statSync: () => { if (statMode === "present") return {}; const er = new Error(statMode === "absent" ? "ENOENT" : "EBUSY"); er.code = statMode === "absent" ? "ENOENT" : "EBUSY"; throw er; },
    copyFileSync: () => { throw new Error("EACCES"); }, // 백업 실패 주입
    readFileSync: (p) => (String(p).endsWith("package.json") ? '{"version":"9.9.9"}' : "body"),
  };
  const fakeHook = { BRIDGE_SCRIPTS: ["a.js", "b.js"], atomicWriteFile: (p) => { writes.push(String(p)); return true; } };
  let maniOk = true, maniBodies = null, maniVer = null; // 설치 기록 쓰기의 결과(주입) · 그때 넘겨받은 '먼저 읽어 둔 내용'과 버전
  const fn = new Function("fs", "path", "hookSetup", "BRIDGE_DIR", "BRIDGE_STAMP", "withDeployLockSync", "writeDeployManifest",
    body + "\nreturn forceSyncBridgeRuntime;")(fakeFs, path, fakeHook, "H:", "H:\\\\stamp", (f) => f(), (_s, bodies, v) => { writes.push("MANIFEST"); maniBodies = bodies; maniVer = v; return maniOk; });
  const r = fn("X:");
  ok(r.ok === false && writes.length === 0, "백업 실패=아무것도 안 덮고 중단(ok:false·쓰기 0건 — 실행 반례)");
  // 있는지를 묻는 조회가 실패한 파일(있는지 알 수 없음)을 없는 것으로 보고 보관에서 빼지 않는다 — 아무것도 덮지 않고 중단한다(구현 검증 13회차)
  { let copies = 0; const keepCopy = fakeFs.copyFileSync; fakeFs.copyFileSync = () => { copies++; }; statMode = "busy";
    const rb = fn("X:");
    ok(rb.ok === false && writes.length === 0 && copies === 0, "★있는지 알 수 없는 파일이 있으면 보관에서 빼고 덮지 않음 — 아무것도 바꾸지 않고 중단(쓰기 0건)");
    statMode = "absent";
    const ra = fn("X:");
    ok(ra.ok === true && copies === 0 && writes.some((w) => w === "MANIFEST"), "운영체제가 없다고 답한 파일은 보관할 것이 없으므로 그대로 진행(복사 0건 · 덮기 진행)");
    statMode = "present"; writes.length = 0; fakeFs.copyFileSync = keepCopy; }
  // 백업 성공 시나리오 — 덮어쓰기·manifest·stamp까지 진행
  fakeFs.copyFileSync = () => {};
  const r2 = fn("X:");
  ok(r2.ok === true && writes.some((w) => w === "MANIFEST") && writes.some((w) => String(w).includes("stamp")), "백업 성공=배치+관리 모드 전환 진행");
  ok(writes.length === 4 && writes[0] === "MANIFEST" && /a\.js$/.test(writes[1]) && /b\.js$/.test(writes[2]) && String(writes[3]).includes("stamp"), "★순서 = 설치 기록 → 파일 → 표식(설치 기록을 먼저 쓴다 — 파일만 화면 쪽 판이고 설치 기록이 옛 설치의 것인 상태를 남기지 않게 · 구현 검증 7회차)");
  ok(maniBodies instanceof Map && maniBodies.get("a.js") === "body" && maniBodies.get("b.js") === "body", "설치 기록은 먼저 읽어 둔 내용을 넘겨받아 만든다(원본을 다시 읽지 않음 — 구현 검증 6회차)");
  ok(maniVer === "9.9.9", "설치 기록에 적을 버전도 단추가 한 번 읽은 값을 넘겨받는다(설치 기록을 쓸 때 다시 읽지 않음 — 구현 검증 9회차)");
  // 설치 기록을 쓰지 못한 경우 — 아무 파일도 바꾸지 않고, 맞췄다고 알리지 않고, 표식도 쓰지 않는다(경보와 단추가 그대로 남아 다시 누를 수 있다)
  writes.length = 0; maniOk = false;
  const r2b = fn("X:");
  ok(r2b.ok === false && !!r2b.backup && writes.length === 1 && writes[0] === "MANIFEST", "★설치 기록을 쓰지 못했으면 아무 파일도 바꾸지 않음 — 맞추지 못한 것으로 알리고 표식을 쓰지 않음(쓰기는 설치 기록을 쓰려던 한 번뿐 · 구현 검증 7회차: 파일을 먼저 넣어, 창을 다시 열면 맞추기를 마칠 단추가 사라졌다)");
  maniOk = true;
  // 설치 기록은 썼는데 파일 하나를 쓰지 못한 경우 — 맞추지 못한 것으로 알리고 표식을 쓰지 않는다
  writes.length = 0;
  fakeHook.atomicWriteFile = (p) => { writes.push(String(p)); return !/b\.js$/.test(String(p)); };
  const r2c = fn("X:");
  ok(r2c.ok === false && !!r2c.backup && writes[0] === "MANIFEST" && !writes.some((w) => String(w).includes("stamp")), "파일 하나를 쓰지 못했으면 맞추지 못한 것으로 알리고 표식을 쓰지 않음");
  fakeHook.atomicWriteFile = (p) => { writes.push(String(p)); return true; };
  // 넣을 원본 하나가 읽히지 않는 경우(둘째 파일) — 읽으면서 넣으면 첫 파일만 바뀐 채 멈춘다. 먼저 모두 읽고, 하나라도 못 읽으면 보관 폴더도 만들지 않고 아무것도 바꾸지 않는다
  writes.length = 0;
  let mk = 0;
  fakeFs.mkdirSync = () => { mk++; };
  fakeFs.readFileSync = (p) => { if (String(p).endsWith("package.json")) return '{"version":"9.9.9"}'; if (String(p).endsWith("b.js")) { const er = new Error("EBUSY"); er.code = "EBUSY"; throw er; } return "body"; };
  const r3 = fn("X:");
  ok(r3.ok === false && writes.length === 0 && mk === 0, "★넣을 원본 하나를 못 읽으면 아무것도 바꾸지 않음(쓰기 0건 · 보관 폴더도 만들지 않음 — 첫 파일만 바뀐 채 두 판이 섞이지 않는다)");
  // 확장의 버전이 읽히지 않는 경우(package.json 이 한 번 읽히지 않음 · 버전 값이 없음) — 버전을 모르는 채로 넣지 않는다: 아무것도 바꾸지 않고 보관 폴더도 만들지 않는다
  let locks = 0;
  const fnV = new Function("fs", "path", "hookSetup", "BRIDGE_DIR", "BRIDGE_STAMP", "withDeployLockSync", "writeDeployManifest",
    body + "\nreturn forceSyncBridgeRuntime;")(fakeFs, path, fakeHook, "H:", "H:\\\\stamp", (f) => { locks++; return f(); }, () => { writes.push("MANIFEST"); return true; });
  fakeFs.readFileSync = (p) => { if (String(p).endsWith("package.json")) { const er = new Error("EBUSY"); er.code = "EBUSY"; throw er; } return "body"; };
  const r4 = fnV("X:");
  fakeFs.readFileSync = (p) => (String(p).endsWith("package.json") ? "{}" : "body");
  const r5 = fnV("X:");
  ok(r4.ok === false && r4.backup === "" && r5.ok === false && r5.backup === "" && writes.length === 0 && mk === 0 && locks === 0, "★확장의 버전을 읽지 못하면(읽기 실패 · 버전 값 없음) 아무것도 바꾸지 않음(쓰기 0건 · 보관 폴더 없음 · 잠금도 잡지 않음 — 빈 버전이 적힌 설치 기록과 표식 없는 반쪽 상태를 남기지 않는다 · 구현 검증 9회차)");
}

console.log("[3] 1클릭 복구·배너·manifest 세대 기록");
{
  ok(/m\?\.type === "syncBridge"/.test(src) && src.includes("pressSyncBridge(this.uri.fsPath)") && !src.includes("forceSyncBridgeRuntime(this.uri.fsPath)"), "syncBridge 핸들러(사용자 클릭 경로) — 누른 순간에 다시 가린 뒤 덮는 함수를 거친다(맞추기 함수를 바로 부르지 않음)");
  const b = src.indexOf("function forceSyncBridgeRuntime(");
  const e = src.indexOf("\nfunction ", b + 10);
  const fn = src.slice(b, e);
  ok(/runtime-backup-/.test(fn) && fn.indexOf("copyFileSync") < fn.indexOf("atomicWriteFile(path.join(BRIDGE_DIR, f), body)"), "복구=백업 먼저, 그다음 배치(파괴적 덮기 금지)");
  ok(/if \(!writeDeployManifest\(src, bodies, ver\)\) return \{ ok: false, backup \};\s*let allOk = true;/.test(fn) && fn.indexOf("if (!writeDeployManifest(src, bodies, ver)) return { ok: false, backup };") < fn.indexOf("atomicWriteFile(path.join(BRIDGE_DIR, f), body)") && /if \(allOk && ver\) hookSetup\.atomicWriteFile\(BRIDGE_STAMP,/.test(fn), "복구 후 관리 모드 전환(stamp+manifest — 이후 자동 · 설치 기록을 먼저 쓰고, 쓰지 못하면 파일을 바꾸지 않음 · 표식은 모두 넣은 뒤에만 · 설치 기록과 표식에 같은 버전)");
  ok(/e\.kind==="bridge-drift" && e\.act!=="reinstall"/.test(src) && src.includes('vscode.postMessage({type:"syncBridge"})') && src.includes("화면 쪽 것으로 맞추기(지금 파일은 보관)") && src.includes("Use the screen side's copy (current files backed up)"), "덮는 단추 ko/en — 어느 쪽이 나중인지 모르는 어긋남에만('한쪽만 설치됨'에는 내지 않음)");
  ok(!src.includes("실행부 맞추기") && !src.includes("확장 세대") && !/실행부\(브릿지\)/.test(src), "화면에 보이는 글에서 내부 용어(실행부 · 세대)를 걷어냄");
  ok(/const r = forceSyncBridgeRuntime\(extRoot, ver\);\s*if \(!r\.ok\) return r\.unsettled \? \{ kind: "replaced", backup: r\.backup \} : \{ kind: "failed" \};[^\n]*\s*clearBridgeDriftEventsEverywhere\(\);/.test(src.slice(src.indexOf("function pressSyncBridge("), src.indexOf("function deployBridgeRuntime("))), "맞추기가 성공하면 다른 프로젝트 앞으로 남은 같은 경보도 함께 지움(성공했을 때만)");
  // [D-2026-12-22-alert-close-on-success] 경고 띠와 상태 표시줄은 같은 표(src/alert-kinds.ts)로 세고 이름을 붙인다 — 원문을 짚는 대신 견본 경보를 실제로 세어 본다
  const AK = require(path.join(ROOT, "out", "alert-kinds.js")), AB = require(path.join(ROOT, "out", "alert-bar.js"));
  const evOf = (id, kind, o) => Object.assign({ id, kind, severity: "warning", ack: false, detail: "견본 " + kind }, o || {});
  const noCards = { now: null, nowIsCurrent: true, working: false, past: [], cards: [] }, ko9 = (a) => a, en9 = (a, b) => b;
  ok(src.includes("const groups = alertGroups(iev);") && src.includes("  ${alertKindsScript()}\n") && src.includes("const bar = windowAlertBar(ws, allIg, live);") && src.includes("return alertBar(withInstrText(alerts, v), v, tE);"), "(전제) 경고 띠와 상태 표시줄이 그 표를 쓴다");
  { const g = AK.alertGroups([evOf("a", "bridge-drift"), evOf("b", "evidence-mismatch")]);
    ok(g.length === 2 && g.some((x) => x.ko === "설치 어긋남 1건" && x.en === "install mismatch 1" && x.ids.join() === "a") && g.some((x) => x.ko === "근거 의심 1건" && x.ids.join() === "b"), "경고 띠 이름표 — '설치 어긋남'을 근거 의심과 따로 셈"); }
  { const one = AB.alertBar([evOf("a", "bridge-drift")], noCards, ko9), oneEn = AB.alertBar([evOf("a", "bridge-drift")], noCards, en9), two = AB.alertBar([evOf("a", "bridge-drift"), evOf("b", "evidence-mismatch")], noCards, ko9);
    ok(one.level === "warning" && one.label === "설치 어긋남" && one.n === 1 && /설치 어긋남 1건/.test(one.head) && !/근거 의심/.test(one.head) && oneEn.label === "Install mismatch" && two.label === "Codex 주의" && two.n === 2 && /설치 어긋남 1건/.test(two.head) && /근거 의심 1건/.test(two.head), "상태 표시줄도 같은 이름으로 따로 셈(근거 의심에서 제외 · 종류 수 · 이름 · 풀이)"); }
  // [D-2026-12-19-interrupted-install · 조각 다] 남은 '설치 작업 중' 표시를 10분 넘게 거두지 못한 경고(deploy-lock-held)는 따로 세고 자기 이름표로 보인다(근거 의심에 들지 않음)
  { const lk = evOf("a", "deploy-lock-held"), g = AK.alertGroups([lk, evOf("b", "evidence-mismatch")]), bar = AB.alertBar([lk], noCards, ko9);
    ok(g.length === 2 && g.some((x) => x.ko === "설치 작업 중 표시 남음 1건" && x.en === "install-in-progress mark left 1") && g.some((x) => x.ko === "근거 의심 1건") && bar.label === "설치 작업 중 표시 남음" && /설치 작업 중 표시 남음 1건/.test(bar.head) && AB.alertBar([lk], noCards, en9).label === "Install-in-progress mark left", "★경고 띠 · 상태 표시줄: '설치 작업 중 표시 남음 N건'을 따로 셈(근거 의심에서 빼고 · 종류 수에 넣고 · 자기 이름표와 풀이)"); }
  { // 확인함 대상과 '화면 쪽 것으로 맞추기' 단추 조건에 들지 않는다 — 단추 조건은 산출물의 판정식을 그대로 떼어 견본 경보로 돌린다
    const syncFn = (outSrc.match(/if \(iev\.some\((function\(e\)\{return e\.kind==="bridge-drift"[^}]*\})\)\)/) || [])[1];
    const sample = [evOf("a", "deploy-lock-held"), evOf("b", "bridge-drift", { act: "sync" }), evOf("c", "session-missing", { severity: "error" })];
    const acked = AK.alertGroups(sample).filter((g) => g.close !== "state").flatMap((g) => g.ids).join(","); // 경고 띠의 확인함 대상(close 가 state 가 아닌 갈래)
    const barAck = AB.alertBar(sample, noCards, ko9).acks.flatMap((a) => a.ids).join(",");
    const syncShown = syncFn ? [sample[0]].some(new Function("return " + syncFn)()) : true;
    const hereOnly = src.slice(src.indexOf('registerCommand("codexBridge.ackHere"'), src.indexOf('registerCommand("codexBridge.refresh"'));
    ok(acked === "b" && barAck === "b" && syncShown === false && src.includes('const ackG = groups.filter(function(g){return g.close!=="state";});') && /\(bar \? bar\.acks : \[\]\)\.filter\([^\n]*\)\.flatMap\(\(a\) => a\.ids\)/.test(hereOnly) && /ackIntegrity\(ids\)/.test(hereOnly), "★그 경고는 '확인함'(경고 띠 · 상태 표시줄 링크)으로 닫히지 않고(표시가 사라지면 하네스가 거둠) '화면 쪽 것으로 맞추기' 단추도 내지 않음");
  }
  ok(/version: mVer, ts: new Date\(\)\.toISOString\(\), files/.test(inst), "install.js manifest에 배포 세대(version) 기록");
  ok((src.match(/schema: "deploy-manifest-v1", version: ver, ts: new Date\(\)\.toISOString\(\), files \}/g) || []).length === 1 && !/version: mVer/.test(src), "확장 manifest에도 동일 규약으로 세대 기록(쓰는 곳 하나 · 버전은 부르는 쪽이 넘긴 값)");
}

console.log(`결과: ${pass} 통과 / ${fail} 실패`);
process.exit(fail ? 1 : 0);
