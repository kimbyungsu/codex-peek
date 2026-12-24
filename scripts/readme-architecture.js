// 소개글(README)의 구조 그림 — 말 한 번이 검증된 답이 되기까지. 한글 · 영문이 같은 틀에서 나온다(글만 다름).
// scripts/readme-shots.js 가 이 글로 docs/architecture(.en).svg 와 .png 를 만든다. 글을 바꾸면 그 대본을 다시 돌린다.
const W = 1280, C = { bg: "#1b1b1b", card: "#252525", line: "#3a3a3a", fg: "#e4e4e4", sub: "#a8a8a8", dim: "#7d7d7d", blue: "#5aa2f2", orange: "#f08a3c", green: "#7fce86", red: "#ef6a6a", amber: "#dba53a" };
const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const FONT = `font-family="'Segoe UI','Malgun Gothic','Apple SD Gothic Neo',sans-serif"`;
const text = (x, y, s, size, fill, weight, anchor) => `<text x="${x}" y="${y}" ${FONT} font-size="${size}" fill="${fill}"${weight ? ` font-weight="${weight}"` : ""}${anchor ? ` text-anchor="${anchor}"` : ""}>${esc(s)}</text>`;
const box = (x, y, w, h, stroke, fill) => `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="12" fill="${fill || C.card}" stroke="${stroke || C.line}"/>`;
const arrow = (d, color, dash) => `<path d="${d}" fill="none" stroke="${color}" stroke-width="2"${dash ? ` stroke-dasharray="5 5"` : ""} marker-end="url(#a-${color.slice(1)})"/>`;

function architectureSvg(lang) {
  const t = (ko, en) => (lang === "en" ? en : ko), o = [];
  o.push(text(48, 62, t("말 한 번이 검증된 답이 되기까지", "From one message to a verified answer"), 28, C.fg, 700));
  o.push(text(48, 92, t("답을 복사해 옮기는 일 없이, 하네스가 구현 담당과 검증 담당을 이어 줍니다.", "The harness connects the implementer and the verifier — nobody copies answers back and forth."), 15, C.sub));
  // 흐름 네 칸
  const y = 128, h = 164, w = 260, gap = 48, X = (i) => 48 + i * (w + gap);
  const steps = [
    { c: C.fg, k: "1", h: t("내 말", "Your message"), l: [t("평소처럼 편집기에서", "Type in the editor"), t("하고 싶은 일을 적습니다.", "as you always do."), t("횟수는 말마다 새로 셉니다.", "Rounds restart per message.")] },
    { c: C.orange, k: "2", h: t("구현 담당", "Implementer"), l: [t("Claude Code (또는 Codex)", "Claude Code (or Codex)"), t("파일을 고치고, 답하기 전에", "edits files, then must ask"), t("검증을 요청합니다.", "for verification first.")] },
    { c: C.blue, k: "3", h: t("검증 담당", "Verifier"), l: [t("Codex — 코드를 직접 열어", "Codex opens the code itself"), t("요구한 대로 되는지 보고", "and judges whether it does"), t("파일:줄 근거로 판정합니다.", "what you asked, citing file:line.")] },
    { c: C.green, k: "4", h: t("답", "Answer"), l: [t("통과한 결과를 받습니다.", "You get a result that passed."), t("상한에 닿으면 ‘통과’가 아니라", "At the round cap it says"), t("‘상한 도달’로 알려 줍니다.", "“cap reached”, never “pass”.")] },
  ];
  steps.forEach((s, i) => {
    o.push(box(X(i), y, w, h, s.c));
    o.push(`<circle cx="${X(i) + 30}" cy="${y + 34}" r="13" fill="none" stroke="${s.c}" stroke-width="1.5"/>`, text(X(i) + 30, y + 39, s.k, 14, s.c, 700, "middle"));
    o.push(text(X(i) + 54, y + 41, s.h, 19, s.c, 700));
    s.l.forEach((x, k) => o.push(text(X(i) + 20, y + 78 + k * 26, x, 15, C.fg)));
    if (i < 3) o.push(arrow(`M${X(i) + w + 4} ${y + h / 2} H${X(i + 1) - 6}`, i === 2 ? C.green : C.dim));
  });
  o.push(text(X(3) - gap / 2, y + h / 2 - 12, t("통과", "pass"), 13, C.green, 600, "middle"));
  // 되돌아가는 고리
  const ly = y + h + 40;
  o.push(arrow(`M${X(2) + w / 2} ${y + h} V${ly} H${X(1) + w / 2} V${y + h + 8}`, C.red));
  o.push(text((X(1) + X(2) + w) / 2, ly + 22, t("실패 · 보류 → 고치거나 근거로 반박하고 다시 검증 (한 지시에 정한 횟수까지)", "fail · hold → fix it or rebut with evidence, then verify again (up to your cap)"), 14, C.red, 600, "middle"));
  // 함께 실리는 것
  const gy = ly + 52, gw = (W - 96 - 24) / 2, gh = 96;
  o.push(box(48, gy, gw, gh, C.amber));
  o.push(text(68, gy + 32, t("검증 요청에 함께 실리는 것", "Sent along with every request"), 16, C.amber, 700));
  o.push(text(68, gy + 58, t("내가 한 말 원문 · 내가 쓴 규칙 · 승인한 수칙서 · 이번 일에 맞는", "Your own words · your rules · the rulebook you approved ·"), 14, C.fg));
  o.push(text(68, gy + 80, t("보관 수칙 · 3트랙이면 바꾼 파일과 이어진 프로젝트 지도 조각", "matching archived rules · with 3-track, related project-map slices"), 14, C.fg));
  o.push(box(48 + gw + 24, gy, gw, gh, C.line));
  o.push(text(68 + gw + 24, gy + 32, t("정찰 (3트랙을 켰을 때만)", "Scout (only when 3-track is on)"), 16, C.fg, 700));
  o.push(text(68 + gw + 24, gy + 58, t("코드가 바뀐 턴에 이번 변경이 영향을 줄 곳을 찾아", "When code changes, it looks for places the change may"), 14, C.fg));
  o.push(text(68 + gw + 24, gy + 80, t("구현 담당에게 건넵니다. 판정에는 끼지 않습니다.", "affect and tells the implementer. It never judges."), 14, C.fg));
  // 지키는 것 여섯
  const cy = gy + gh + 52; o.push(text(48, cy, t("하네스가 지키는 것", "What the harness enforces"), 20, C.fg, 700));
  const cards = [
    [t("검증 건너뛰기 막기", "Skipping is blocked"), t("검증하기로 한 턴을 실제 판정 기록 없이", "Ending a turn you chose to verify without"), t("끝내려 하면 막아 세웁니다.", "a real verdict on record is blocked.")],
    [t("고치면 다시 검증", "Edits void the pass"), t("통과한 뒤 파일을 또 바꾸면 그 통과는", "Change a file after a pass and that pass"), t("더 이상 인정되지 않습니다.", "no longer counts.")],
    [t("근거 재확인", "Evidence re-check"), t("근거로 든 줄이 실제로 없으면 경고하고,", "A cited line that does not exist is flagged;"), t("읽은 흔적이 없으면 한 번 되묻습니다.", "one never opened is asked about once more.")],
    [t("말없이 실패하지 않음", "No silent failure"), t("끝나지 못한 검증 · 바뀐 모델 · 실패로 끝난", "Unfinished verifications, changed models and"), t("지시를 숨기지 않고 경고로 띄웁니다.", "failed instructions all raise an alert.")],
    [t("스스로 회복", "Self-recovery"), t("도중에 꺼진 검증은 스스로 뒷정리하고,", "Cut-off verifications are cleaned up;"), t("거절된 도우미 일은 나중에 다시 시도합니다.", "refused helper jobs are tried again later.")],
    [t("내가 정하는 수칙", "Rules stay yours"), t("검증에서 배운 점은 수칙 후보로만 올라오고", "Lessons only come up as candidates;"), t("승인은 언제나 내가 합니다.", "you are always the one who approves.")],
  ];
  const kw = (W - 96 - 48) / 3, kh = 108;
  cards.forEach((c, i) => {
    const x = 48 + (i % 3) * (kw + 24), yy = cy + 22 + Math.floor(i / 3) * (kh + 20);
    o.push(box(x, yy, kw, kh), text(x + 20, yy + 34, c[0], 16, C.fg, 700), text(x + 20, yy + 62, c[1], 14, C.sub), text(x + 20, yy + 84, c[2], 14, C.sub));
  });
  const H = Math.round(cy + 22 + 2 * kh + 20 + 44);
  const heads = [C.dim, C.green, C.red].map((c) => `<marker id="a-${c.slice(1)}" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0 0 L10 5 L0 10 z" fill="${c}"/></marker>`).join("");
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img" aria-label="${esc(t("Codex Bridge 구조 — 말 한 번이 검증된 답이 되기까지", "Codex Bridge — from one message to a verified answer"))}">\n<defs>${heads}</defs>\n<rect width="${W}" height="${H}" rx="16" fill="${C.bg}"/>\n${o.join("\n")}\n</svg>\n`;
}
module.exports = { architectureSvg };
