"use strict";
// npm test 가 실제로 부르는 명령 전체(시험 사슬) — package.json 의 test 줄에서 시작해 'npm run <이름>' 으로 부르는 줄만 따라간다.
// 사슬을 여러 줄(test:chain1 · test:chain2 — Windows 명령 줄 상한 8191자 때문에 나눔 · 2026-12-18 CI)로 나눈 뒤에도
// '그 시험이 전체 사슬에 들어 있는가'를 확인하는 시험들이 쓴다. test 가 부르지 않는 줄은 넣지 않는다 — test:* 줄을 모두 인정하면
// test 에서 그 줄을 부르는 자리가 빠져도 확인이 통과한다(구현 검증 2026-12-18 확인 회차).
function npmTestChain(scripts) {
  const s = scripts || {};
  const seen = new Set();
  const walk = (name) => {
    if (seen.has(name) || typeof s[name] !== "string") return [];
    seen.add(name);
    const out = [s[name]];
    for (const m of s[name].matchAll(/\bnpm run ([A-Za-z0-9:_-]+)/g)) out.push(...walk(m[1]));
    return out;
  };
  return walk("test").join(" && ");
}
module.exports = { npmTestChain };
