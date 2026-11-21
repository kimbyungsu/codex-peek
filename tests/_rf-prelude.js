"use strict";
// [2026-10-18] 수칙서·사용자 말 카드 조각이 쓰는 공용 표식 함수(rfMarks·rfArmCo·rfArmModel·rfHelpers)를 컴파일 산출물에서 그대로 꺼내
// 카드 조각 실행 앞에 붙이는 시험 도우미 — 실제 화면에서는 같은 스크립트 범위에 있는 함수들이다(대역이 아니라 실물을 붙인다).
// [RULEBOOK-SEATS 3-6] 칸 이름표 함수(seatName·seatEffect)도 산출물에서 그대로 꺼내고, 그 함수가 읽는 표(SEATS9)는 화면이 HTML 생성 때
// 받는 것과 같은 정본(contract-lib RULEBOOK_SEAT_NAMES/EFFECTS)을 붙인다(UI_EN=false — 한국어 화면 기준).
const fs = require("fs");
const path = require("path");
let cached = null;
function seatPrelude(src) {
  const a = src.indexOf("function seatName(ax){"), b = src.indexOf("function seatEffect(ax){", a);
  if (a < 0 || b < a) throw new Error("rf prelude: 칸 이름표 함수를 산출물에서 찾지 못함");
  const e = src.indexOf("\n", b);
  const CL = require(path.join(__dirname, "..", "bridge", "contract-lib.js"));
  const tbl = { ko: { names: CL.RULEBOOK_SEAT_NAMES.ko, effects: CL.RULEBOOK_SEAT_EFFECTS.ko }, en: { names: CL.RULEBOOK_SEAT_NAMES.en, effects: CL.RULEBOOK_SEAT_EFFECTS.en } };
  return "var UI_EN=false; var SEATS9=" + JSON.stringify(tbl) + ";\n" + src.slice(a, e) + "\n";
}
function rulesMarkPrelude(outSrc) {
  const src = outSrc || fs.readFileSync(path.join(__dirname, "..", "out", "extension.js"), "utf8");
  const a = src.indexOf("function rfMarks("), b = src.indexOf("function rfCuratorSrc(", a);
  if (a < 0 || b < a) throw new Error("rf prelude: 표식 함수 조각을 산출물에서 찾지 못함");
  return seatPrelude(src) + src.slice(a, b) + "\n";
}
module.exports = { rulesMarkPrelude, seatPrelude, get RFP() { if (cached === null) cached = rulesMarkPrelude(); return cached; } };
