/*
 * Claude 토큰(최근 28일) 합계를 내는 일꾼 — 확장 실행 쪽의 한 줄 서기 밖(worker_threads)에서 돈다. 결정 D-2026-12-12-exthost-freeze.
 * 받는 것(workerData): { files: 볼 대화 기록들(순서대로), ws: 작업 폴더, now: 기준 시각, listFailed: 고르는 단계에서 보지 못한 것의 수 }. 돌려주는 것: { ok: true, result, failed: 읽지 못한 파일 수 } 또는 { ok: false, error }(고른 파일을 하나도 읽지 못한 것 포함).
 * 큰 파일을 조각으로 읽으므로 메모리는 조각 하나와 줄 하나만큼만 쓴다(src/cc-tokens.ts). 이 일꾼이 죽어도 확장 실행 쪽은 죽지 않는다 — 일꾼은 자기 메모리를 따로 쓴다.
 */
import { parentPort, workerData } from "worker_threads";
import { sumClaudeUsageFilesDetail } from "./cc-tokens";

try {
  const d = (workerData || {}) as { files?: unknown; ws?: unknown; now?: unknown; listFailed?: unknown };
  const files = Array.isArray(d.files) ? d.files.filter((f): f is string => typeof f === "string") : [];
  const ws = typeof d.ws === "string" && d.ws ? d.ws : null;
  const now = typeof d.now === "number" && isFinite(d.now) ? d.now : Date.now();
  const listFailed = typeof d.listFailed === "number" && isFinite(d.listFailed) && d.listFailed > 0 ? d.listFailed : 0; // 고르는 단계에서 보지 못한 것의 수(확장이 넘긴다)
  const r = sumClaudeUsageFilesDetail(files, now, ws);
  const failed = r.failed + listFailed;
  // 끝까지 읽은 파일이 하나도 없는데 보지 못한 것(고르는 단계 · 읽는 단계)이 있으면 실패다(정상적인 0 이 아니다) — 일부만 보지 못했으면 나머지의 합계와 보지 못한 수를 함께 알린다
  if (parentPort) parentPort.postMessage(r.read === 0 && failed > 0 ? { ok: false, error: "no transcript could be read" } : { ok: true, result: r.total, failed });
} catch (e) {
  if (parentPort) parentPort.postMessage({ ok: false, error: String((e as Error)?.message || e).slice(0, 200) });
}
