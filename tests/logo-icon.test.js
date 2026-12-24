/*
 * logo-to-icon.js — 로고 → 아이콘 변환을 고정한다.
 *  [가짜 투명] 투명 표시용 체크무늬가 픽셀로 구워진 그림(견본을 여기서 만든다) → 네 모서리 진짜 투명 · 본문 보존
 *  [배경이 있는 로고] 밝은 배경이 그림의 일부인 지금 로고(docs/logo.png) → 배경을 지우지 않고 그대로 256x256
 *  [커밋된 아이콘] docs/icon.png 가 지금 로고에서 나온 것과 같은 그림(로고만 바꾸고 아이콘을 안 만든 상태를 잡는다)
 */
const os = require("os"), path = require("path"), fs = require("fs"), zlib = require("zlib"), cp = require("child_process");
let pass = 0, fail = 0;
function ok(c, m) { if (c) { pass++; console.log("  ✅ " + m); } else { fail++; console.log("  ❌ " + m); } }

const root = path.join(__dirname, "..");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "icon_"));
const convert = (src, name) => { const out = path.join(tmp, name); const r = cp.spawnSync(process.execPath, [path.join(root, "scripts", "logo-to-icon.js"), src, out], { encoding: "utf8", timeout: 120000 }); return { r, out }; };

// PNG 디코드(테스트 자체 검증용 최소 디코더 — 8bit RGBA)
function decode(file) {
  const b = fs.readFileSync(file);
  let pos = 8, W = 0, H = 0, ct = 0; const idat = [];
  while (pos < b.length) {
    const len = b.readUInt32BE(pos), t = b.toString("ascii", pos + 4, pos + 8), d = b.slice(pos + 8, pos + 8 + len);
    if (t === "IHDR") { W = d.readUInt32BE(0); H = d.readUInt32BE(4); ct = d[9]; } else if (t === "IDAT") idat.push(d); else if (t === "IEND") break;
    pos += 12 + len;
  }
  const bpp = 4, raw = zlib.inflateSync(Buffer.concat(idat)), stride = W * bpp, px = Buffer.alloc(W * H * bpp);
  const paeth = (a, b2, c) => { const p = a + b2 - c, pa = Math.abs(p - a), pb = Math.abs(p - b2), pc = Math.abs(p - c); return pa <= pb && pa <= pc ? a : pb <= pc ? b2 : c; };
  for (let y = 0; y < H; y++) {
    const f = raw[y * (stride + 1)], row = raw.slice(y * (stride + 1) + 1, (y + 1) * (stride + 1));
    const o = px.slice(y * stride, (y + 1) * stride), prev = y > 0 ? px.slice((y - 1) * stride, y * stride) : null;
    for (let i = 0; i < stride; i++) {
      const l = i >= bpp ? o[i - bpp] : 0, u = prev ? prev[i] : 0, ul = prev && i >= bpp ? prev[i - bpp] : 0;
      let v = row[i];
      if (f === 1) v += l; else if (f === 2) v += u; else if (f === 3) v += (l + u) >> 1; else if (f === 4) v += paeth(l, u, ul);
      o[i] = v & 0xff;
    }
  }
  return { W, H, ct, px, A: (x, y) => px[(y * W + x) * 4 + 3] };
}
// 견본 만들기 — 8bit RGB PNG(필터 없음)
function writeRgb(file, W, H, at) {
  const crcT = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const crc = (b) => { let c = 0xffffffff; for (const x of b) c = crcT[(c ^ x) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (t, d) => { const td = Buffer.concat([Buffer.from(t, "ascii"), d]), l = Buffer.alloc(4), c = Buffer.alloc(4); l.writeUInt32BE(d.length); c.writeUInt32BE(crc(td)); return Buffer.concat([l, td, c]); };
  const h = Buffer.alloc(13); h.writeUInt32BE(W, 0); h.writeUInt32BE(H, 4); h[8] = 8; h[9] = 2;
  const raw = Buffer.alloc(H * (W * 3 + 1));
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const c = at(x, y), o = y * (W * 3 + 1) + 1 + x * 3; raw[o] = c[0]; raw[o + 1] = c[1]; raw[o + 2] = c[2]; }
  fs.writeFileSync(file, Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", h), chunk("IDAT", zlib.deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]));
}
const CORNERS = [[3, 3], [252, 3], [3, 252], [252, 252]];

console.log("[가짜 투명] 체크무늬가 구워진 견본");
{
  const src = path.join(tmp, "checker.png"), N = 640, M = N / 2; // 바깥=두 밝은 회색이 번갈아 나오는 24px 칸 · 안=크림색 원
  writeRgb(src, N, N, (x, y) => (Math.hypot(x - M, y - M) < N * 0.42 ? [250, 236, 205] : ((Math.floor(x / 24) + Math.floor(y / 24)) % 2 ? [204, 204, 204] : [255, 255, 255])));
  const { r, out } = convert(src, "checker-icon.png");
  ok(r.status === 0 && fs.existsSync(out), "변환 끝남");
  const p = decode(out);
  ok(p.W === 256 && p.H === 256 && p.ct === 6, "256x256 RGBA");
  ok(CORNERS.every(([x, y]) => p.A(x, y) === 0), "네 모서리 진짜 투명(alpha 0) — 구워진 체크무늬 제거");
  ok(p.A(128, 128) === 255, "중앙 본문 불투명 보존");
}

console.log("[배경이 있는 로고] docs/logo.png");
{
  const { r, out } = convert(path.join(root, "docs", "logo.png"), "logo-icon.png");
  ok(r.status === 0 && fs.existsSync(out), "변환 끝남");
  const p = decode(out);
  let clear = 0; for (let i = 3; i < p.px.length; i += 4) if (p.px[i] !== 255) clear++;
  ok(p.W === 256 && p.H === 256 && clear === 0, "밝은 배경을 투명으로 지우지 않음(투명해진 점 " + clear + ")");
  const icon = decode(path.join(root, "docs", "icon.png"));
  ok(icon.px.equals(p.px), "커밋된 docs/icon.png 는 지금 로고에서 나온 것과 같은 그림");
}

console.log(`\n결과: ${pass} 통과 / ${fail} 실패`);
process.exit(fail ? 1 : 0);
