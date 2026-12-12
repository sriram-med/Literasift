// LiteraSift 3.0 workspace design tokens (release 3.0 Alpha).
//
// One source for the workspace's colours, type, spacing and density, taken from the current default look ("new" look, light and dark),
// so the 3.0 shell and screens use named roles instead of raw values. `tokensCss()` emits the CSS custom properties; the tests check
// every text/background pair against WCAG 2.2 AA. Brand-neutral, dense, no gradients or glass effects (3.0 brief, Part B).

export const TOKENS = {
  light:{
    "bg":"#eef3f5", "surface":"#ffffff", "surface-raised":"#f5f8fa", "surface-sunken":"#edf3f6", "border":"#647d89", "border-subtle":"#d3dfe5",
    "fg":"#142530", "fg-muted":"#314854", "fg-on-brand":"#ffffff",
    "brand":"#08675f", "brand-soft":"#dcefeb", "focus":"#08675f",
    "danger":"#c32f27", "danger-soft":"#fce9e7", "warning":"#955004", "warning-soft":"#fbefd9",
    "success":"#1b7a44", "success-soft":"#e1f3e8", "info":"#1d5cb8", "info-soft":"#e3ecfa",
    "nav":"#112731", "nav-fg":"#d5e3e9", "nav-hover":"#213b47", "nav-label":"#9eb6c2",
  },
  dark:{
    "bg":"#0e1a22", "surface":"#162730", "surface-raised":"#192e39", "surface-sunken":"#213843", "border":"#9ab3bf", "border-subtle":"#324955",
    "fg":"#ebf4f7", "fg-muted":"#c7dce4", "fg-on-brand":"#0c2626",
    "brand":"#72dac8", "brand-soft":"#214b48", "focus":"#72dac8",
    "danger":"#f27b73", "danger-soft":"#3a1412", "warning":"#f0a94a", "warning-soft":"#3a2508",
    "success":"#55c987", "success-soft":"#0f3320", "info":"#7eaef0", "info-soft":"#12294d",
    "nav":"#0a151c", "nav-fg":"#d5e3e9", "nav-hover":"#203744", "nav-label":"#9eb6c2",
  },
  type:{ "font":"\"IBM Plex Sans\",\"Segoe UI\",system-ui,sans-serif", "mono":"\"IBM Plex Mono\",ui-monospace,SFMono-Regular,Menlo,monospace",
    "size-xs":"11px", "size-sm":"12px", "size-md":"13px", "size-lg":"15px", "size-xl":"18px", "size-2xl":"22px", "leading-tight":"1.25", "leading":"1.45" },
  space:{ "1":"2px", "2":"4px", "3":"6px", "4":"8px", "5":"12px", "6":"16px", "7":"24px", "8":"32px" },
  shape:{ "radius-sm":"4px", "radius":"6px", "radius-lg":"8px", "shadow":"0 1px 2px #1425300d" },
  // Row heights for the three densities of tables and lists.
  density:{ compact:"28px", default:"34px", comfortable:"42px" },
  motion:{ "fast":"80ms", "base":"140ms" },
};

// Text roles and the backgrounds they are used on, for the contrast check. Body text needs 4.5:1; borders and focus rings need 3:1.
export const CONTRAST_PAIRS = [
  ["fg", "bg", 4.5], ["fg", "surface", 4.5], ["fg", "surface-raised", 4.5], ["fg", "surface-sunken", 4.5],
  ["fg-muted", "bg", 4.5], ["fg-muted", "surface", 4.5], ["fg-muted", "surface-raised", 4.5],
  ["fg-on-brand", "brand", 4.5], ["brand", "surface", 4.5], ["brand", "bg", 4.5],
  ["danger", "surface", 4.5], ["warning", "surface", 4.5], ["success", "surface", 4.5], ["info", "surface", 4.5],
  ["danger", "danger-soft", 4.5], ["warning", "warning-soft", 4.5], ["success", "success-soft", 4.5], ["info", "info-soft", 4.5],
  ["nav-fg", "nav", 4.5], ["nav-label", "nav", 4.5], ["nav-fg", "nav-hover", 4.5],
  ["border", "surface", 3], ["focus", "surface", 3], ["focus", "bg", 3],
];

const channel = v => { const c = v / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
export function luminance(hex) {
  const h = hex.replace("#", ""), n = h.length === 3 ? h.split("").map(x => x + x).join("") : h.slice(0, 6);
  const [r, g, b] = [0, 2, 4].map(i => parseInt(n.slice(i, i + 2), 16));
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
}
export function contrastRatio(a, b) { const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); }
export function contrastReport(theme = "light") {
  const t = TOKENS[theme];
  return CONTRAST_PAIRS.map(([fg, bg, min]) => { const ratio = contrastRatio(t[fg], t[bg]); return { fg, bg, min, ratio:Math.round(ratio * 100) / 100, ok:ratio >= min }; });
}
// CSS custom properties for the 3.0 workspace: light on :root, dark under [data-theme=dark] (and the system preference when no theme is set).
export function tokensCss(scope = ":root") {
  const vars = o => Object.entries(o).map(([k, v]) => "--ls-" + k + ":" + v).join(";");
  const shared = { ...TOKENS.type, ...Object.fromEntries(Object.entries(TOKENS.space).map(([k, v]) => ["space-" + k, v])), ...TOKENS.shape,
    ...Object.fromEntries(Object.entries(TOKENS.density).map(([k, v]) => ["row-" + k, v])), ...Object.fromEntries(Object.entries(TOKENS.motion).map(([k, v]) => ["motion-" + k, v])) };
  return scope + "{" + vars({ ...TOKENS.light, ...shared }) + "}" +
    "[data-theme=dark]" + (scope === ":root" ? "" : " " + scope) + "{" + vars(TOKENS.dark) + "}" +
    "@media (prefers-color-scheme:dark){" + scope + ":not([data-theme=light]){" + vars(TOKENS.dark) + "}}" +
    "@media (prefers-reduced-motion:reduce){" + scope + "{--ls-motion-fast:0ms;--ls-motion-base:0ms}}";
}
