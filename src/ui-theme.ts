// ── 대시보드 화면 규칙: 테마·강조색·글자 대비·줄 간격과 색 역할(설계 docs/UI-REDESIGN-2026-11-07.md) ──
// 뜻이 있는 색은 상태 색 넷(중립·파랑 진행·주황 행동·빨강 실패)과 판정 칩 넷(D-2026-08-09 고정)뿐이고, 그 밖의 색은 강조색뿐이다.
// 지금 화면 CSS 는 --vscode-* 칸을 직접 쓰므로, .app 범위에서 그 칸들을 새 역할로 다시 잇는다(구조 변경 없이 색만 교체).
// vscode 의존 없음 — 시험(tests/ui-theme.test.js)이 out/ui-theme.js 를 직접 부른다.

export type UiPrefs = { theme: string; accent: string; contrast: "normal" | "high"; density: "comfy" | "compact" };
type Scheme = "dark" | "light" | "auto";
export type UiTheme = { id: string; ko: string; en: string; noteKo: string; noteEn: string; scheme: Scheme; tokens: Record<string, string> | null };
export type UiAccent = { id: string; ko: string; en: string; dark: { acc: string; fg: string; link: string } | null; light: { acc: string; fg: string; link: string } | null };

const STATUS_DARK = {
  prog: "#7fb2ff", act: "#f2ab52", bad: "#ff837b",
  "prog-bg": "rgba(127,178,255,.1)", "prog-line": "rgba(127,178,255,.3)",
  "act-bg": "rgba(242,171,82,.09)", "act-line": "rgba(242,171,82,.3)",
  "bad-bg": "rgba(255,131,123,.09)", "bad-line": "rgba(255,131,123,.3)",
};
const STATUS_LIGHT = {
  prog: "#1d5fd1", act: "#b4540a", bad: "#c62f2b",
  "prog-bg": "#eff5ff", "prog-line": "#c6dbff",
  "act-bg": "#fff6eb", "act-line": "#fad9ae",
  "bad-bg": "#fef3f2", "bad-line": "#fbcfcb",
};

export const UI_THEMES: UiTheme[] = [
  { id: "vscode", ko: "VS Code 따라가기", en: "Follow VS Code", noteKo: "기본 · 편집기 색 그대로", noteEn: "Default · your editor's colors", scheme: "auto", tokens: null },
  { id: "graphite", ko: "Graphite", en: "Graphite", noteKo: "중립 다크", noteEn: "Neutral dark", scheme: "dark", tokens: {
    side: "#111214", bg: "#17181b", surface: "#1d1f23", hover: "#24262b", raised: "#2a2d33", line: "#2c2f35", line2: "#43474f",
    fg: "#eef0f3", fg2: "#b4b9c2", fg3: "#8f949f", acc: "#2f6fed", "acc-fg": "#ffffff", link: "#8ab8ff", ...STATUS_DARK } },
  { id: "midnight", ko: "Midnight", en: "Midnight", noteKo: "푸른 다크", noteEn: "Blue-tinted dark", scheme: "dark", tokens: {
    side: "#0c1018", bg: "#11161f", surface: "#171e2a", hover: "#1d2533", raised: "#232d3c", line: "#252f3d", line2: "#3b4759",
    fg: "#e9eef6", fg2: "#adb8ca", fg3: "#8793a8", acc: "#2f6fed", "acc-fg": "#ffffff", link: "#8ab8ff", ...STATUS_DARK } },
  { id: "paper", ko: "Paper", en: "Paper", noteKo: "흰 바탕", noteEn: "White", scheme: "light", tokens: {
    side: "#f6f7f8", bg: "#ffffff", surface: "#ffffff", hover: "#f3f4f6", raised: "#eceef1", line: "#e6e8eb", line2: "#cfd3d9",
    fg: "#15171c", fg2: "#4f5560", fg3: "#69707b", acc: "#2563eb", "acc-fg": "#ffffff", link: "#1d5fd1", ...STATUS_LIGHT } },
  { id: "linen", ko: "Linen", en: "Linen", noteKo: "따뜻한 밝은 바탕", noteEn: "Warm light", scheme: "light", tokens: {
    side: "#f2efe9", bg: "#faf8f5", surface: "#fffefc", hover: "#f5f2ec", raised: "#ebe6de", line: "#e5e0d7", line2: "#d0cabd",
    fg: "#1e1b16", fg2: "#55504a", fg3: "#6d665c", acc: "#2563eb", "acc-fg": "#ffffff", link: "#1d5fd1", ...STATUS_LIGHT,
    act: "#a84e08", bad: "#c02d29", "act-bg": "#fff4e6", "act-line": "#f6d6aa", "bad-bg": "#fdf1ef", "bad-line": "#f6cdc8" } },
];

// 강조색 후보에는 상태 색과 겹치는 주황·빨강, 판정 칩과 겹치는 초록·노랑을 두지 않는다. default=테마 기본(VS Code 따라가기는 편집기 버튼 색).
export const UI_ACCENTS: UiAccent[] = [
  { id: "default", ko: "기본", en: "Default", dark: null, light: null },
  { id: "indigo", ko: "인디고", en: "Indigo", dark: { acc: "#5b5bd6", fg: "#ffffff", link: "#a9aaf7" }, light: { acc: "#4f46e5", fg: "#ffffff", link: "#4338ca" } },
  { id: "teal", ko: "틸", en: "Teal", dark: { acc: "#0f766e", fg: "#ffffff", link: "#5fd9c9" }, light: { acc: "#0f766e", fg: "#ffffff", link: "#0f766e" } },
  { id: "violet", ko: "바이올렛", en: "Violet", dark: { acc: "#7c3aed", fg: "#ffffff", link: "#c6a9ff" }, light: { acc: "#7c3aed", fg: "#ffffff", link: "#6d28d9" } },
  { id: "mono", ko: "모노", en: "Mono", dark: { acc: "var(--u-fg)", fg: "#15171c", link: "var(--u-fg)" }, light: { acc: "var(--u-fg)", fg: "#ffffff", link: "var(--u-fg)" } },
];

// 왼쪽 위 표시 — 두 방향 화살표(글자색을 따른다)
export const UI_LOGO_SVG = `<svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2.5 5.5h10L10 3M13.5 10.5h-10L6 13"></path></svg>`;

export const DEFAULT_UI_PREFS: UiPrefs = { theme: "vscode", accent: "default", contrast: "normal", density: "comfy" };

// 옛 테마 저장값(12종) → 새 테마. 파일을 고쳐 쓰지 않고 읽을 때 옮겨 읽는다(옛 판으로 돌아가도 값이 남음).
const LEGACY_THEME: Record<string, string> = {
  colorful: "vscode", dark: "graphite",
  "lavender-pink": "paper", "mint-cream": "paper", "sky-peach": "paper", "butter-sage": "paper", "rose-mist": "paper",
  "lilac-lemon": "paper", "aqua-coral": "paper", "blush-periwinkle": "paper", "sand-seafoam": "paper", "grape-honeydew": "paper",
};

export function normalizeUiPrefs(raw: any): UiPrefs {
  const o = raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
  const t = typeof o.theme === "string" ? (LEGACY_THEME[o.theme] || o.theme) : "";
  return {
    theme: UI_THEMES.some((x) => x.id === t) ? t : DEFAULT_UI_PREFS.theme,
    accent: UI_ACCENTS.some((x) => x.id === o.accent) ? o.accent : DEFAULT_UI_PREFS.accent,
    contrast: o.contrast === "high" ? "high" : "normal",
    density: o.density === "compact" ? "compact" : "comfy",
  };
}

// 저장 요청 검사 — 모르는 값은 저장하지 않는다(옛 이름도 새 저장에는 쓰지 않음).
export function isValidUiPrefs(raw: any): boolean {
  if (!raw || typeof raw !== "object") return false;
  return UI_THEMES.some((x) => x.id === raw.theme) && UI_ACCENTS.some((x) => x.id === raw.accent)
    && (raw.contrast === "normal" || raw.contrast === "high") && (raw.density === "comfy" || raw.density === "compact");
}

// 저장은 칸마다 파일 하나다 — 읽고 합쳐 다시 쓰는 과정이 없어, 두 창이 같은 순간 서로 다른 칸을 저장해도 어느 쪽도 사라지지 않는다.
export const UI_PREF_FIELDS = ["theme", "accent", "contrast", "density"];
export function isValidUiPref(field: unknown, value: unknown): boolean {
  return typeof field === "string" && UI_PREF_FIELDS.includes(field) && isValidUiPrefs({ ...DEFAULT_UI_PREFS, [field]: value });
}
// 옛 파일(ui-theme.json) 값 위에 칸별 저장값을 얹는다. 칸 값이 없거나 이상하면 그 칸만 옛 값을 쓴다.
export function composeUiPrefs(legacy: unknown, saved: Record<string, unknown>): UiPrefs {
  const out: UiPrefs = normalizeUiPrefs(legacy);
  for (const field of UI_PREF_FIELDS) if (isValidUiPref(field, saved[field])) (out as any)[field] = saved[field];
  return out;
}

export function uiSchemeOf(themeId: string): Scheme {
  const t = UI_THEMES.find((x) => x.id === themeId);
  return t ? t.scheme : "auto";
}

// #appShell 에 붙는 클래스 — 웹뷰 스크립트도 같은 규칙으로 바꾼다(applyUiPrefs).
export function uiAppClass(p: UiPrefs): string {
  const s = uiSchemeOf(p.theme);
  return [`t-${p.theme}`, `a-${p.accent}`, s === "auto" ? "" : `s-${s}`, p.contrast === "high" ? "c-high" : "", p.density === "compact" ? "d-compact" : ""].filter(Boolean).join(" ");
}

const tokenBlock = (o: Record<string, string>): string => Object.keys(o).map((k) => `--u-${k}:${o[k]}`).concat(`--u-acc0:${o.acc}`).join(";"); // acc0=테마 기본 강조색(강조색을 골라도 '기본' 칸에 보여 줄 값)

// VS Code 따라가기 — 편집기 색에서 표면·선·글자 단계를 섞어 만든다. 상태 색은 VS Code 차트 색을 글자색 쪽으로 당겨 밝은 테마에서도 읽히게 한다.
// 밝은 편집기는 기본 글자(#616161 등)가 이미 옅어서 같은 비율로 섞으면 글자가 안 읽힌다 — 보조 글자 비율을 올리고 상태 색은 검정 쪽으로 당긴다.
export const VSCODE_MIX = { surface: 4, hover: 8, raised: 13, line: 14, line2: 28, fg2: 84, fg3: 72, prog: 70, act: 65, bad: 50, tintBg: 10, tintLine: 30 };
export const VSCODE_MIX_LIGHT = { fg2: 100, fg3: 92, prog: 70, act: 65, bad: 75, tintBg: 8 };
// 글자 대비 높게 — 보조 글자 비율은 어느 테마의 평소 값보다도 높아야 한다.
export const UI_HIGH_FG3 = 96;
const m = VSCODE_MIX;
const ml = VSCODE_MIX_LIGHT;
// VS Code 가 body 에 달아 주는 밝기 표시 — 고대비 밝은 테마도 밝은 쪽이다.
const EDITOR_LIGHT = ["body.vscode-light", "body.vscode-high-contrast-light"];
const editorLight = (rest: string): string => EDITOR_LIGHT.map((b) => `${b} ${rest}`).join(",");
const vscodeTokens = [
  "--u-side:var(--cap-side)", "--u-bg:var(--cap-bg)",
  `--u-surface:color-mix(in srgb,var(--cap-fg) ${m.surface}%,var(--cap-bg))`,
  `--u-hover:color-mix(in srgb,var(--cap-fg) ${m.hover}%,var(--cap-bg))`,
  `--u-raised:color-mix(in srgb,var(--cap-fg) ${m.raised}%,var(--cap-bg))`,
  `--u-line:color-mix(in srgb,var(--cap-fg) ${m.line}%,var(--cap-bg))`,
  `--u-line2:color-mix(in srgb,var(--cap-fg) ${m.line2}%,var(--cap-bg))`,
  "--u-fg:var(--cap-fg)",
  `--u-fg2:color-mix(in srgb,var(--cap-fg) ${m.fg2}%,var(--cap-bg))`,
  `--u-fg3:color-mix(in srgb,var(--cap-fg) ${m.fg3}%,var(--cap-bg))`,
  "--u-acc:var(--cap-btn)", "--u-acc0:var(--cap-btn)", "--u-acc-fg:var(--cap-btnfg)", "--u-link:var(--cap-link)",
  `--u-prog:color-mix(in srgb,var(--cap-blue) ${m.prog}%,var(--cap-fg))`,
  `--u-act:color-mix(in srgb,var(--cap-orange) ${m.act}%,var(--cap-fg))`,
  `--u-bad:color-mix(in srgb,var(--cap-red) ${m.bad}%,var(--cap-fg))`,
  `--u-prog-bg:color-mix(in srgb,var(--cap-blue) ${m.tintBg}%,var(--cap-bg))`, `--u-prog-line:color-mix(in srgb,var(--cap-blue) ${m.tintLine}%,var(--cap-bg))`,
  `--u-act-bg:color-mix(in srgb,var(--cap-orange) ${m.tintBg}%,var(--cap-bg))`, `--u-act-line:color-mix(in srgb,var(--cap-orange) ${m.tintLine}%,var(--cap-bg))`,
  `--u-bad-bg:color-mix(in srgb,var(--cap-red) ${m.tintBg}%,var(--cap-bg))`, `--u-bad-line:color-mix(in srgb,var(--cap-red) ${m.tintLine}%,var(--cap-bg))`,
].join(";");
const vscodeLightTokens = [
  `--u-fg2:color-mix(in srgb,var(--cap-fg) ${ml.fg2}%,var(--cap-bg))`, `--u-fg3:color-mix(in srgb,var(--cap-fg) ${ml.fg3}%,var(--cap-bg))`,
  `--u-prog:color-mix(in srgb,var(--cap-blue) ${ml.prog}%,#000)`, `--u-act:color-mix(in srgb,var(--cap-orange) ${ml.act}%,#000)`, `--u-bad:color-mix(in srgb,var(--cap-red) ${ml.bad}%,#000)`,
  `--u-prog-bg:color-mix(in srgb,var(--cap-blue) ${ml.tintBg}%,var(--cap-bg))`, `--u-act-bg:color-mix(in srgb,var(--cap-orange) ${ml.tintBg}%,var(--cap-bg))`, `--u-bad-bg:color-mix(in srgb,var(--cap-red) ${ml.tintBg}%,var(--cap-bg))`,
].join(";");

// 판정 칩 고정 색(D-2026-08-09) — 글자·배경 쌍이 정해져 있어 어느 테마에서든 대비가 같다.
export const VERDICT_CHIPS: Record<string, { fg: string; bg: string }> = {
  pass: { fg: "#ffffff", bg: "#1f7a44" }, notes: { fg: "#1c1c1c", bg: "#d4a70a" }, inconc: { fg: "#ffffff", bg: "#a85715" }, fail: { fg: "#ffffff", bg: "#b8321f" },
};
const chipRules = Object.keys(VERDICT_CHIPS).map((k) => `.vchip.${k}{color:${VERDICT_CHIPS[k].fg};background:${VERDICT_CHIPS[k].bg};border-color:transparent}.vmsg.${k}{border-left-color:${VERDICT_CHIPS[k].bg}}`).join("\n  ");

// 통계 그래프의 판정 4색 — 고정 테마는 그 밝기에 맞는 값, VS Code 따라가기는 body 에서 뜬 편집기 값을 그대로 쓴다.
// 밝은 바탕의 보류만 칩과 같은 색이다: VS Code 주황(#d18616)은 밝은 쪽 노랑(#bf8803)과 너무 가까워 보완·보류가 구분되지 않는다.
export const CHART_DARK = { pass: "#89d185", notes: "#d7ba7d", hold: "#d18616", fail: "#f14c4c" };
export const CHART_LIGHT = { pass: "#388a34", notes: "#bf8803", hold: "#a85715", fail: "#e51400" };
const chartBlock = (c: typeof CHART_DARK): string => `--chPass:${c.pass};--chNotes:${c.notes};--chHold:${c.hold};--chFail:${c.fail}`;

// 색 정의만 — 테마·강조색·글자 대비·그래프 색과 VS Code 색 이름 대응(.app 안에서만 효력). 대시보드(uiThemeCss)와 안내 새 탭이 함께 쓴다
export function uiTokenCss(): string {
  const themes = UI_THEMES.map((t) => `.app.t-${t.id}{${t.tokens ? tokenBlock(t.tokens) : vscodeTokens}}`).join("\n  ")
    + `\n  ${editorLight(".app.t-vscode")}{${vscodeLightTokens}}`
    // 고대비는 버튼 배경 값이 검정일 수 있어 글자색·바탕색을 뒤집는다 — 기본 강조색일 때만(강조색을 고르면 그 색이 이긴다). acc0 은 '기본' 견본이 안 보이는 일을 막는다.
    + "\n  body.vscode-high-contrast .app.t-vscode{--u-acc0:var(--cap-fg)}"
    + "\n  body.vscode-high-contrast .app.t-vscode.a-default,body.vscode-high-contrast .thsw.t-vscode{--u-acc:var(--cap-fg);--u-acc-fg:var(--cap-bg)}";
  const accents = UI_ACCENTS.filter((a) => a.dark && a.light).map((a) => {
    const d = a.dark as NonNullable<UiAccent["dark"]>, l = a.light as NonNullable<UiAccent["light"]>;
    // VS Code 따라가기는 밝기를 편집기에서 받는다(VS Code 가 body 에 달아 주는 vscode-light) — 밝은 편집기에서 어두운 쪽 링크 색을 쓰면 글자가 안 보인다.
    return `.app.a-${a.id}{--u-acc:${d.acc};--u-acc-fg:${d.fg};--u-link:${d.link}}body .app.a-${a.id}.s-light,${editorLight(`.app.t-vscode.a-${a.id}`)}{--u-acc:${l.acc};--u-acc-fg:${l.fg};--u-link:${l.link}}`;
  }).join("\n  ");
  return `  body{--cap-fg:var(--vscode-foreground);--cap-bg:var(--vscode-editor-background);--cap-side:var(--vscode-sideBar-background,var(--vscode-editor-background));--cap-btn:var(--vscode-button-background);--cap-btnfg:var(--vscode-button-foreground);--cap-link:var(--vscode-textLink-foreground);--cap-blue:var(--vscode-charts-blue,#3794ff);--cap-orange:var(--vscode-charts-orange,#d18616);--cap-red:var(--vscode-charts-red,#f14c4c)}
  ${themes}
  ${accents}
  .app.c-high,${editorLight(".app.t-vscode.c-high")}{--u-fg2:var(--u-fg);--u-fg3:color-mix(in srgb,var(--u-fg) ${UI_HIGH_FG3}%,var(--u-bg));--u-line:var(--u-line2)}
  .app.s-dark{${chartBlock(CHART_DARK)}}
  .app.s-light{${chartBlock(CHART_LIGHT)}}
  ${editorLight(".app.t-vscode")}{--chHold:${CHART_LIGHT.hold}}
  .app{
    --vscode-foreground:var(--u-fg);--vscode-editor-background:var(--u-bg);--vscode-sideBar-background:var(--u-surface);--vscode-editorWidget-background:var(--u-surface);
    --vscode-panel-border:var(--u-line);--vscode-descriptionForeground:var(--u-fg3);
    --vscode-charts-blue:var(--u-prog);--vscode-charts-orange:var(--u-act);--vscode-charts-red:var(--u-bad);--vscode-charts-green:var(--u-fg2);--vscode-charts-purple:var(--u-fg3);--vscode-charts-yellow:var(--u-fg2);
    --vscode-textLink-foreground:var(--u-link);--vscode-focusBorder:var(--u-acc);
    --vscode-editorWarning-foreground:var(--u-act);--vscode-errorForeground:var(--u-bad);--vscode-widget-border:var(--u-line);
    --vscode-inputValidation-warningBorder:var(--u-act-line);--vscode-inputValidation-warningBackground:var(--u-act-bg);--vscode-inputValidation-errorBorder:var(--u-bad-line);--vscode-inputValidation-errorBackground:var(--u-bad-bg);
    --vscode-input-background:var(--u-bg);--vscode-input-foreground:var(--u-fg);--vscode-input-border:var(--u-line2);
    --vscode-dropdown-background:var(--u-bg);--vscode-dropdown-foreground:var(--u-fg);--vscode-dropdown-border:var(--u-line2);
    --vscode-button-background:var(--u-acc);--vscode-button-foreground:var(--u-acc-fg);--vscode-button-secondaryBackground:transparent;--vscode-button-secondaryForeground:var(--u-fg);
    --vscode-textCodeBlock-background:var(--u-raised);--vscode-textBlockQuote-background:var(--u-surface);--vscode-inputOption-activeBackground:var(--u-raised);
    color:var(--u-fg);background:var(--u-bg);font-size:13px;line-height:1.5}`;
}

export function uiThemeCss(): string {
  const swatches = UI_ACCENTS.filter((a) => a.dark && a.light).map((a) => {
    const d = a.dark as NonNullable<UiAccent["dark"]>, l = a.light as NonNullable<UiAccent["light"]>;
    return `.a-swatch-${a.id}{background:${d.acc}}.s-light .a-swatch-${a.id},${editorLight(`.t-vscode .a-swatch-${a.id}`)}{background:${l.acc}}`;
  }).join("\n  ");
  return `
  /* ── 화면 규칙(src/ui-theme.ts) — 아래는 위 규칙을 덮는다 ── */
${uiTokenCss()}
  /* 구역 제목: 상자 없이 글자로만 — 내용보다 무거워지지 않게 */
  h1{font-size:20px;font-weight:600;letter-spacing:0}
  h2{font-size:14px;font-weight:600;letter-spacing:0}
  h2.sec,summary.sec{--accent:var(--u-fg);margin:28px 0 10px;padding:0;border:0;border-radius:0;background:none;box-shadow:none;font-size:14px;font-weight:600;letter-spacing:0;gap:8px}
  h2 .sub2,summary.sec .sub2{font-size:12px;color:var(--u-fg3)}
  /* 옅은 글자는 불투명도 대신 보조 글자색으로 — 불투명도는 바탕과 섞여 글자 대비를 떨어뜨린다(비활성 버튼만 예외) */
  .mchip span,.mchip.no b,.mlrow .mltxt .f,.mlactions .mf,.mhist .w,.rmini,.rarw,.mlb.no,.pfm.z,.sbrow.off,.lsbox{opacity:1;color:var(--u-fg3)}
  .lsbox.on{color:var(--u-fg)}
  button.del{opacity:1}
  /* 코드 조각은 진한 바탕(raised)이라 옅은 안내 문장 안에서도 글자색을 따로 정한다 */
  code{color:var(--u-fg2)}
  /* 입력칸: 글자 입력·숫자·비밀번호도 여러 줄 입력칸과 같은 색 */
  input[type=text],input[type=password],input[type=number],input:not([type]){box-sizing:border-box;background:var(--u-bg);color:var(--u-fg);border:1px solid var(--u-line2);border-radius:5px;padding:4px 8px;font:inherit}
  input::placeholder,textarea::placeholder{color:var(--u-fg3);opacity:1}
  /* 시작하기 띠: 할 일이 남았을 때만 주황 */
  .onboard,.onboard.complete{border-color:var(--u-line2)}
  .onboard.incomplete{border-color:var(--u-act)}
  /* 칸: 선 하나와 면 하나 — 왼쪽 굵은 띠·그림자 없앰 */
  .card,.mcard,.map-ops-card,.stat-chart,.livestrip,.agent{box-shadow:none;border-radius:8px}
  .card{background:var(--u-surface);border:1px solid var(--u-line)}
  .card.baseline,.modeinherit,.cblock,.cblock.claude,.cblock.codex{border-left-color:var(--u-line)}
  .card.baseline{border-left-width:1px}
  .modeinherit{border-left-width:1px;border-left-style:solid}
  .stat-card{--accent:var(--u-fg);border:1px solid var(--u-line);border-radius:8px;background:var(--u-surface)}
  .stat-num{font-weight:600;color:var(--u-fg)}
  .chart-h{font-size:14px;font-weight:600;padding:0;border:0;background:none;border-radius:0}
  .hint{margin-left:0}
  /* 메뉴·상단 */
  .sidebar{background:var(--u-side)}
  .topbar{background:var(--u-bg)}
  .brand{display:inline-flex;align-items:center;justify-content:center;background:var(--u-raised);color:var(--u-fg);box-shadow:none}
  .tabbtn{font-weight:400;color:var(--u-fg2)}
  .tabbtn:hover{color:var(--u-fg);background:var(--u-raised)}
  .tabbtn.active{color:var(--u-fg);background:var(--u-raised);box-shadow:none;font-weight:500}
  .navgroup{text-transform:none;letter-spacing:0;color:var(--u-fg3)}
  .nav-badge{background:var(--u-act-bg);color:var(--u-act);box-shadow:inset 0 0 0 1px var(--u-act-line);font-weight:400}
  #vNavBadge{background:var(--u-prog-bg);color:var(--u-prog);box-shadow:inset 0 0 0 1px var(--u-prog-line)}
  .modebar,.trackseg,.langseg{background:var(--u-surface);border-color:var(--u-line)}
  .modebtn.on,.trackseg button.on{background:var(--u-raised);border-color:transparent;color:var(--u-fg)}
  .langbtn.on{color:var(--u-fg);background:var(--u-raised)}
  .seg{border-color:var(--u-line)}
  .seg button{color:var(--u-fg2)}
  .seg button.on{background:var(--u-raised);color:var(--u-fg);font-weight:500}
  .seg button small{opacity:1;color:var(--u-fg3)}
  .seg button.on small{opacity:1;color:var(--u-fg2)}
  /* 버튼: 주 버튼=강조색, 보조 버튼=선 — 평소에도 버튼으로 보이게(PERF-UI §4). 호버는 배경만 바뀌고 글자는 그대로 */
  button.secondary{background:transparent;color:var(--u-fg);box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--u-fg) 40%,transparent);font-weight:500}
  button.secondary:hover{background:var(--u-raised);box-shadow:inset 0 0 0 1px var(--u-acc)}
  /* 담당 표시: 이름과 글로 구분하고 색으로 가르지 않는다 */
  .agent,.agent.claude,.agent.codex,.agent.scout{border-color:var(--u-line);background:var(--u-surface)}
  .mono,.mono.c,.mono.x,.mono.s{background:var(--u-raised);color:var(--u-fg)}
  .fnode.actor.claude,.fnode.actor.codex,.fnode.actor.scout,.fnode.helper,.fnode.box,.rnode,.rapibox{border-color:var(--u-line2)}
  .rbdg{border-color:var(--u-line2);color:var(--u-fg2)}
  .farrow .ln{border-top-color:var(--u-line2)}
  .farrow .ln::after{color:var(--u-line2)}
  .umsg{background:var(--u-raised);color:var(--u-fg)}
  .to,.who2,.fixedbadge,.nowbadge{color:var(--u-fg2);border-color:var(--u-line2)}
  .badge,.b-off,.b-code,.b-plancode,.b-always{color:var(--u-fg2)}
  .wschip{border-color:var(--u-line2);color:var(--u-fg2);font-weight:400}
  .link.on .bar,.link.on.shared .bar{background:var(--u-fg3)}
  .hfcol,.hfcol.core{--hfa:var(--u-fg2);border-left-width:1px;background:var(--u-surface)}
  .mled,.mled.calm{border-left-width:1px;border-left-color:var(--u-line)}
  .mlactions .ma{border-left-color:var(--u-line2)}
  .cand.linked.shared{box-shadow:none;border-color:var(--u-line2)}
  /* 진행 표시 — 단계마다 다른 색을 파랑 하나로 */
  .lsarrow.tocodex,.lsarrow.toclaude,.lschip.codex-gen,.lschip.codex-req,.lschip.rejudge,.lschip.claude{color:var(--u-prog)}
  .lschip.done{color:var(--u-fg2)}
  .lschip.incomplete{color:var(--u-bad)}
  /* 경보 띠 — 빨강=실제 실패 · 주황=해야 할 일 · 파랑=진행 중 */
  .integrity{background:var(--u-bad-bg);border:1px solid var(--u-bad-line);border-left:1px solid var(--u-bad-line)}
  .integrity.warn{background:var(--u-act-bg);border-color:var(--u-act-line);border-left-color:var(--u-act-line)}
  .integrity.note{background:var(--u-prog-bg);border-color:var(--u-prog-line);border-left-color:var(--u-prog-line)}
  @keyframes flashpulse{0%,22%{background:var(--u-act-bg);color:var(--u-act);border-radius:5px}100%{background:transparent}}
  .sevdot.err{background:var(--u-bad)}
  .sevdot.warn{background:var(--u-act)}
  .sevdot.info{background:var(--u-prog)}
  /* 판정 — 칩 4색 고정(D-2026-08-09) · 통계 그래프는 --ch* */
  ${chipRules}
  .tseg.tpass{background:var(--chPass)}
  .tseg.tfail{background:var(--chFail)}
  /* 줄 간격 촘촘하게 */
  .app.d-compact .card{padding:10px 14px;margin-bottom:10px}
  .app.d-compact h2.sec,.app.d-compact summary.sec{margin:18px 0 6px}
  .app.d-compact .shell{padding-top:16px}
  /* 테마 고르는 칸(설정) */
  .theme-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(140px,1fr));gap:10px;margin-top:8px}
  .thbtn{display:block;padding:0;border:1px solid var(--u-line);border-radius:8px;background:var(--u-surface);color:var(--u-fg);font:inherit;text-align:left;cursor:pointer;overflow:hidden}
  .thbtn:hover{border-color:var(--u-line2)}
  .thbtn.on{border-color:var(--u-acc);box-shadow:0 0 0 1px var(--u-acc)}
  .thbtn.on .thname::before{content:"✓ "}
  .thsw{display:flex;height:76px;min-height:0;background:var(--u-bg)}
  .thsw-side{display:flex;flex-direction:column;gap:5px;width:26%;box-sizing:border-box;padding:9px 6px;background:var(--u-side);border-right:1px solid var(--u-line)}
  .thsw-side i{display:block;height:3px;border-radius:2px;background:var(--u-fg3)}
  .thsw-side i:first-child{height:5px;background:var(--u-raised)}
  .thsw-main{display:flex;flex-direction:column;gap:5px;flex:1 1 0;min-width:0;padding:10px}
  .thsw-main i{display:block;height:3px;width:84%;border-radius:2px;background:var(--u-fg3)}
  .thsw-main i:first-child{height:6px;width:68%;background:var(--u-fg)}
  .thsw-dots{display:flex;align-items:center;gap:4px;margin-top:auto}
  .thsw-dots b{display:block;width:6px;height:6px;border-radius:50%}
  .thsw-dots b:nth-child(1){background:var(--u-prog)}
  .thsw-dots b:nth-child(2){background:var(--u-act)}
  .thsw-dots b:nth-child(3){background:var(--u-bad)}
  .thsw-dots em{display:block;width:20px;height:9px;margin-left:auto;border-radius:2px;background:var(--u-acc)}
  .thcap{display:block;padding:8px 10px;border-top:1px solid var(--u-line)}
  .thname{display:block;font-weight:500}
  .thnote{display:block;font-size:12px;color:var(--u-fg3)}
  .uirow{display:flex;flex-wrap:wrap;align-items:center;gap:8px 16px;margin-top:14px}
  .uirow .ulbl{min-width:88px;font-weight:500}
  .acgrid{display:flex;flex-wrap:wrap;gap:14px}
  .acbtn{display:flex;flex-direction:column;align-items:center;gap:6px;width:56px;padding:0;border:0;background:transparent;color:var(--u-fg2);font-size:12px;cursor:pointer}
  .acbtn i{display:block;width:26px;height:26px;border-radius:50%;box-shadow:0 0 0 2px var(--u-bg),0 0 0 4px transparent}
  .acbtn.on{color:var(--u-fg)}
  .acbtn.on i{box-shadow:0 0 0 2px var(--u-bg),0 0 0 4px var(--u-fg)}
  .a-swatch-default{background:var(--u-acc0)}
  ${swatches}
  .uiseg{display:inline-flex;padding:2px;border:1px solid var(--u-line);border-radius:7px;background:var(--u-surface)}
  .uiseg button{height:28px;padding:0 12px;border:0;border-radius:5px;background:transparent;color:var(--u-fg2);font-weight:500;cursor:pointer}
  .uiseg button:hover{color:var(--u-fg)}
  .uiseg button.on{background:var(--u-raised);color:var(--u-fg)}
  a:focus-visible,button:focus-visible,select:focus-visible,input:focus-visible,textarea:focus-visible{outline:2px solid var(--u-acc);outline-offset:1px}
`;
}

// 테마 칸 마크업 — 칸마다 자기 테마 색으로 그려 눌러 보기 전에도 모양이 보인다.
export function uiThemeCardsHtml(en: boolean): string {
  return UI_THEMES.map((t) => `<button type="button" class="thbtn" data-theme="${t.id}" aria-pressed="false"><span class="thsw app t-${t.id}${t.scheme === "auto" ? "" : ` s-${t.scheme}`}" aria-hidden="true"><span class="thsw-side"><i></i><i></i><i></i><i></i></span><span class="thsw-main"><i></i><i></i><i></i><span class="thsw-dots"><b></b><b></b><b></b><em></em></span></span></span><span class="thcap"><span class="thname">${en ? t.en : t.ko}</span><span class="thnote">${en ? t.noteEn : t.noteKo}</span></span></button>`).join("");
}
export function uiAccentCardsHtml(en: boolean): string {
  return UI_ACCENTS.map((a) => `<button type="button" class="acbtn" data-accent="${a.id}" aria-label="${en ? a.en : a.ko}" aria-pressed="false"><i aria-hidden="true" class="a-swatch-${a.id}"></i>${en ? a.en : a.ko}</button>`).join("");
}
