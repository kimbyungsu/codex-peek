// 이 창을 띄운 VS Code 가 어디에 있고 이 확장이 어느 폴더에 깔려 있는지 — 확장만 아는 것을 설치기에 알려 주는 기록(D-2026-12-10-self-execute 조각 가).
// 까닭: 설치기(install.js)는 VS Code 를 '지금 켜진 VS Code 가 셸에 심어 둔 값'이나 표준 설치 자리에서 찾는다. 폴더째 쓰는 VS Code 를 VS Code 밖의 셸(또는 그 값이 없는 셸)에서
// 돌리면 찾지 못해 화면 쪽을 건너뛰고 'VS Code 안에서 다시 돌려 주세요'라고 사용자에게 넘겼다(2026-11-27 · 11-29 의 한쪽만 된 설치). 그 위치는 확장이 이미 안다 —
// 켜질 때마다 적어 두면 설치기가 어느 셸에서든 스스로 찾는다. 쓰는 곳은 확장(BRIDGE_DIR/vscode-host.json), 읽는 곳은 설치기뿐이다.
// 두 가지를 적고 설치기는 둘을 다르게 쓴다: VS Code 의 위치(실행 파일 · 프로그램 폴더)는 VS Code 를 찾는 데, 이 확장이 깔린 폴더는 '마지막으로 켜졌던 설치본도 같은 판으로 맞추는 데'.
// 깔린 폴더로 VS Code 명령을 이끌지는 않는다(확장을 넣을 폴더는 그 명령이 스스로 정한다 — 옛 기록의 폴더로 지금의 설정을 덮지 않는다 · 구현 검증 세 번의 결론).
// 이 파일은 순수 함수만 둔다(시험이 직접 부른다) — 파일을 읽고 쓰는 일은 부르는 쪽(extension.ts syncVscodeHost)이 한다.

export const VSCODE_HOST_FILE = "vscode-host.json";
export const VSCODE_HOST_SCHEMA = "vscode-host-v1";

export type HostRecord = {
  schema: typeof VSCODE_HOST_SCHEMA;
  execPath: string;      // VS Code 실행 파일(확장 호스트의 process.execPath)
  appRoot: string;       // VS Code 프로그램 폴더(vscode.env.appRoot)
  extensionPath: string; // 이 확장이 깔린 폴더
  extensionId: string;   // 게시자.이름
  version: string;       // 이 확장의 버전
};

// 적을 내용. 위치를 하나도 모르면(실행 파일과 프로그램 폴더가 모두 빈 값) null — 쓸모없는 기록을 남기지 않는다. 확장 폴더나 이름이 비어도 null 이다(누구의 기록인지 모른다).
export function buildHostRecord(i: { execPath?: string; appRoot?: string; extensionPath?: string; extensionId?: string; version?: string }): HostRecord | null {
  const s = (v: unknown) => (typeof v === "string" ? v.trim() : "");
  const execPath = s(i.execPath), appRoot = s(i.appRoot), extensionPath = s(i.extensionPath), extensionId = s(i.extensionId), version = s(i.version);
  if ((!execPath && !appRoot) || !extensionPath || !extensionId) return null;
  return { schema: VSCODE_HOST_SCHEMA, execPath, appRoot, extensionPath, extensionId, version };
}

// 지금 파일에 적힌 것이 같은 내용인가(적은 시각은 견주지 않는다) — 같으면 다시 쓰지 않는다(켜질 때마다 파일을 고쳐 쓰지 않게).
// 읽히지 않거나 꼴이 다르면 거짓(다시 쓴다).
export function sameHostRecord(curText: string | null | undefined, rec: HostRecord): boolean {
  if (!curText) return false;
  let o: any;
  try { o = JSON.parse(curText); } catch { return false; }
  if (!o || typeof o !== "object") return false;
  return o.schema === rec.schema && o.execPath === rec.execPath && o.appRoot === rec.appRoot && o.extensionPath === rec.extensionPath && o.extensionId === rec.extensionId && o.version === rec.version;
}

// 파일에 쓸 글(적은 시각을 덧붙인다 — 사람이 볼 때의 참고용이고 설치기는 쓰지 않는다).
export function hostRecordText(rec: HostRecord, nowIso: string): string {
  return JSON.stringify({ ...rec, ts: nowIso }, null, 1) + "\n";
}
