/**
 * The four everyday templates from the visual brief, as self-contained HTML
 * (fonts inlined) at 1080 × 1350. One spec in, one page out; a headless Chrome
 * turns the page into a PNG (scripts/render-visuals.mjs).
 *
 *   big_number  { kicker, number, unit?, context, source }
 *   chart       { kicker, headline, kind: "bar"|"line", unit?, data: [{label, value}], highlight, source }
 *   quote       { kicker, quote, person, role?, source }
 *   comparison  { kicker, headline?, left: {label, value, note?}, right: {…}, highlight: "left"|"right", source }
 *
 * House rules, enforced here rather than left to whoever fills the spec:
 * exactly one element in the accent colour, nothing under 28px, no line
 * thinner than 3px, source and signature always in the same place.
 */

import { readFileSync } from "node:fs";

const ROOT = new URL("..", import.meta.url);
export const TOKENS = JSON.parse(readFileSync(new URL("design/tokens.json", ROOT), "utf8"));
export const TEMPLATES = ["big_number", "chart", "quote", "comparison"];

const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

/** Largest size from `steps` ([maxChars, px] pairs, ascending) that fits the text length. */
const fit = (text, steps) => (steps.find(([max]) => String(text).length <= max) || steps.at(-1))[1];

// ── Validation ────────────────────────────────────────────────────────────────

/** Problems with a visual spec, as strings; empty when it can be rendered. */
export function validateVisual(v) {
  if (!v || v.type === "none" || v.type == null) return [];
  if (!TEMPLATES.includes(v.type)) return [`unknown visual type "${v.type}" (use ${TEMPLATES.join(", ")} or none)`];
  const p = [];
  const need = (k, max) => {
    const s = String(v[k] ?? "").trim();
    if (!s) p.push(`${v.type}: ${k} missing`);
    else if (max && s.length > max) p.push(`${v.type}: ${k} is ${s.length} chars (max ${max})`);
  };
  const opt = (k, max) => v[k] != null && String(v[k]).length > max && p.push(`${v.type}: ${k} is ${String(v[k]).length} chars (max ${max})`);
  need("kicker", 32);
  need("source", 40); // one line next to the signature
  if (v.type === "big_number") {
    need("number", 7);
    need("context", 110);
    opt("unit", 14);
  }
  if (v.type === "chart") {
    need("headline", 70);
    if (!["bar", "line"].includes(v.kind)) p.push('chart: kind must be "bar" or "line"');
    const d = Array.isArray(v.data) ? v.data : [];
    if (d.length < 2 || d.length > 7) p.push(`chart: ${d.length} data points (2 to 7)`);
    d.forEach((x, i) => {
      if (!Number.isFinite(Number(x?.value))) p.push(`chart: data[${i}].value is not a number`);
      if (!String(x?.label ?? "").trim()) p.push(`chart: data[${i}].label missing`);
      else if (String(x.label).length > 18) p.push(`chart: data[${i}].label over 18 chars`);
    });
    if (!d.some((x) => x?.label === v.highlight)) p.push("chart: highlight must be the label of one data point");
    opt("unit", 6);
  }
  if (v.type === "quote") {
    need("quote", 200);
    need("person", 40);
    opt("role", 60);
  }
  if (v.type === "comparison") {
    opt("headline", 70);
    for (const side of ["left", "right"]) {
      const s = v[side] || {};
      if (!String(s.label ?? "").trim()) p.push(`comparison: ${side}.label missing`);
      else if (String(s.label).length > 22) p.push(`comparison: ${side}.label over 22 chars`);
      if (!String(s.value ?? "").trim()) p.push(`comparison: ${side}.value missing`);
      else if (String(s.value).length > 8) p.push(`comparison: ${side}.value over 8 chars`);
      if (s.note != null && String(s.note).length > 70) p.push(`comparison: ${side}.note over 70 chars`);
    }
    if (!["left", "right"].includes(v.highlight)) p.push('comparison: highlight must be "left" or "right"');
  }
  return p;
}

/** Every piece of text a visual shows, for the figure check against the sources. */
export function visualText(v) {
  if (!v || !TEMPLATES.includes(v.type)) return "";
  const parts = [v.number, v.unit, v.context, v.headline, v.quote];
  for (const d of v.data || []) parts.push(d.label, d.value);
  for (const s of [v.left, v.right]) if (s) parts.push(s.label, s.value, s.note);
  return parts.filter((x) => x != null).join(" \n ");
}

// ── Page frame ────────────────────────────────────────────────────────────────

let fontCss;
function fonts() {
  if (fontCss) return fontCss;
  const face = (family, file, weight) => {
    const b64 = readFileSync(new URL(`design/fonts/${file}`, ROOT)).toString("base64");
    return `@font-face{font-family:"${family}";font-weight:${weight};font-style:normal;src:url(data:font/woff2;base64,${b64}) format("woff2");}`;
  };
  fontCss = [
    ...[400, 500, 600, 700].map((w) => face("Inter", `inter-latin-${w}-normal.woff2`, w)),
    ...[400, 500].map((w) => face("IBM Plex Mono", `ibm-plex-mono-latin-${w}-normal.woff2`, w)),
  ].join("\n");
  return fontCss;
}

function page(v, body, t = TOKENS) {
  const { width: W, height: H, margin: M } = t.canvas;
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>${esc(v.kicker)}</title>
<style>
${fonts()}
*{box-sizing:border-box;margin:0;padding:0}
html,body{width:${W}px;height:${H}px;background:${t.color.background};overflow:hidden}
body{font-family:"${t.font.sans}",sans-serif;color:${t.color.ink};padding:${M}px;display:flex;flex-direction:column;
  -webkit-font-smoothing:antialiased;font-feature-settings:"tnum" 1,"cv11" 1,"ss01" 1;}
.mono{font-family:"${t.font.mono}",monospace;font-size:${t.size.label}px;line-height:1.3;letter-spacing:.06em;text-transform:uppercase}
.top{display:flex;justify-content:space-between;align-items:baseline;padding-bottom:26px;border-bottom:${t.rule}px solid ${t.color.ink};font-weight:500}
.main{flex:1;display:flex;flex-direction:column;min-height:0}
.foot{display:flex;justify-content:space-between;align-items:baseline;gap:40px;padding-top:26px;border-top:${t.rule}px solid ${t.color.ink}}
.foot .src{color:${t.color.muted};text-transform:none;letter-spacing:0}
.foot .sig{font-weight:500;white-space:nowrap}
.accent{color:${t.color.accent}}
.muted{color:${t.color.muted}}
h1{font-weight:600;letter-spacing:-.022em;line-height:1.08}
</style></head>
<body>
<div class="top mono"><span>${esc(v.kicker)}</span></div>
<div class="main">${body}</div>
<div class="foot mono"><span class="src">${esc(v.source)}</span><span class="sig">${esc(t.signature)}</span></div>
</body></html>`;
}

// ── Templates ─────────────────────────────────────────────────────────────────

function bigNumber(v, t) {
  const n = String(v.number);
  const size = fit(n + (v.unit && v.unit.length <= 2 ? v.unit : ""), [[2, 520], [3, 440], [4, 350], [5, 290], [6, 240], [7, 205]]);
  const shortUnit = v.unit && v.unit.length <= 2;
  const ctx = fit(v.context, [[60, 68], [85, 60], [110, 52]]);
  return `
<div style="flex:1"></div>
<div class="accent" style="font-weight:700;font-size:${size}px;line-height:.86;letter-spacing:-.05em;margin-left:-.04em">${esc(n)}${
    shortUnit ? `<span style="font-size:.5em;letter-spacing:-.02em;margin-left:.04em">${esc(v.unit)}</span>` : ""
  }</div>
${v.unit && !shortUnit ? `<div class="mono" style="margin-top:34px;font-weight:500">${esc(v.unit)}</div>` : ""}
<h1 style="font-size:${ctx}px;font-weight:500;margin:${v.unit && !shortUnit ? 30 : 56}px 0 72px;max-width:860px">${esc(v.context)}</h1>`;
}

function barChart(v, t) {
  const max = Math.max(...v.data.map((d) => Number(d.value)), 0) || 1;
  const n = v.data.length;
  const bar = n <= 3 ? 92 : n <= 5 ? 72 : 54;
  const gap = n <= 3 ? 58 : n <= 5 ? 40 : 28;
  // Longest value label decides how much of the row the bar may take.
  const rows = v.data
    .map((d) => {
      const hi = d.label === v.highlight;
      const pct = Math.max(0.6, (Number(d.value) / max) * 100);
      return `
<div style="margin-bottom:${gap}px">
  <div class="mono" style="margin-bottom:12px;${hi ? "font-weight:500" : `color:${t.color.muted}`}">${esc(d.label)}</div>
  <div style="display:flex;align-items:center;gap:22px">
    <div style="height:${bar}px;width:calc((100% - 210px) * ${pct / 100});min-width:${t.rule}px;background:${hi ? t.color.accent : t.color.ink}"></div>
    <div style="font-weight:600;font-size:${bar >= 72 ? 54 : 44}px;letter-spacing:-.02em;white-space:nowrap">${esc(d.value)}${esc(v.unit || "")}</div>
  </div>
</div>`;
    })
    .join("");
  return `<div style="flex:1;display:flex;flex-direction:column;justify-content:flex-end;padding-bottom:${72 - gap}px">${rows}</div>`;
}

function lineChart(v, t) {
  const W = 904, H = 560, padT = 96, padB = 20, padX = 44;
  const vals = v.data.map((d) => Number(d.value));
  const lo = Math.min(...vals, 0), hi = Math.max(...vals);
  const x = (i) => padX + (i * (W - 2 * padX)) / (vals.length - 1);
  const y = (val) => padT + (1 - (val - lo) / (hi - lo || 1)) * (H - padT - padB);
  const pts = vals.map((val, i) => `${x(i).toFixed(1)},${y(val).toFixed(1)}`).join(" ");
  const k = v.data.findIndex((d) => d.label === v.highlight);
  const anchor = k === 0 ? "start" : k === vals.length - 1 ? "end" : "middle";
  const dots = vals.map((val, i) => (i === k ? "" : `<circle cx="${x(i)}" cy="${y(val)}" r="9" fill="${t.color.ink}"/>`)).join("");
  const labels = v.data
    .map((d, i) => {
      const a = i === 0 ? "left" : i === vals.length - 1 ? "right" : "center";
      const tx = a === "left" ? "0" : a === "right" ? "-100%" : "-50%";
      return `<span class="mono" style="position:absolute;left:${x(i)}px;transform:translateX(${tx});white-space:nowrap;${i === k ? "font-weight:500" : `color:${t.color.muted}`}">${esc(d.label)}</span>`;
    })
    .join("");
  return `
<div style="flex:1"></div>
<svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" style="display:block;overflow:visible">
  <line x1="0" y1="${H - padB}" x2="${W}" y2="${H - padB}" stroke="${t.color.muted}" stroke-width="${t.rule}"/>
  <polyline points="${pts}" fill="none" stroke="${t.color.ink}" stroke-width="6" stroke-linejoin="round" stroke-linecap="round"/>
  ${dots}
  <circle cx="${x(k)}" cy="${y(vals[k])}" r="18" fill="${t.color.accent}"/>
  <text x="${x(k)}" y="${y(vals[k]) - 36}" text-anchor="${anchor}" font-family="Inter" font-weight="600" font-size="64" letter-spacing="-1.5" fill="${t.color.ink}">${esc(v.data[k].value)}${esc(v.unit || "")}</text>
</svg>
<div style="position:relative;height:40px;margin:22px 0 72px">${labels}</div>`;
}

function chart(v, t) {
  const size = fit(v.headline, [[34, 76], [52, 66], [70, 58]]);
  return `<h1 style="font-size:${size}px;margin-top:64px;max-width:880px">${esc(v.headline)}</h1>${v.kind === "line" ? lineChart(v, t) : barChart(v, t)}`;
}

function quote(v, t) {
  const size = fit(v.quote, [[60, 96], [100, 80], [150, 68], [200, 58]]);
  return `
<div style="flex:1"></div>
<div style="width:132px;height:14px;background:${t.color.accent};margin-bottom:56px"></div>
<h1 style="font-size:${size}px;font-weight:500;line-height:1.14">“${esc(String(v.quote).replace(/^["“”]+|["“”]+$/g, ""))}”</h1>
<div style="margin:64px 0 72px">
  <div style="font-weight:600;font-size:${t.size.body}px;letter-spacing:-.01em">${esc(v.person)}</div>
  ${v.role ? `<div class="mono muted" style="margin-top:10px;text-transform:none;letter-spacing:.02em">${esc(v.role)}</div>` : ""}
</div>`;
}

function comparison(v, t) {
  const longest = Math.max(String(v.left.value).length, String(v.right.value).length);
  const size = fit("x".repeat(longest), [[2, 210], [3, 176], [4, 140], [5, 116], [6, 98], [8, 76]]);
  const col = (s, side) => {
    const hi = v.highlight === side;
    return `
<div style="flex:1;display:flex;flex-direction:column;${side === "right" ? `padding-left:44px;border-left:${t.rule}px solid ${t.color.ink}` : "padding-right:44px"}">
  <div class="mono" style="${hi ? "font-weight:500" : `color:${t.color.muted}`}">${esc(s.label)}</div>
  <div style="flex:1"></div>
  <div style="font-weight:700;font-size:${size}px;line-height:.9;letter-spacing:-.045em;margin-left:-.03em;color:${hi ? t.color.accent : t.color.ink}">${esc(s.value)}</div>
  <div style="font-size:38px;line-height:1.24;font-weight:400;margin-top:36px;min-height:142px">${esc(s.note || "")}</div>
</div>`;
  };
  const head = v.headline ? `<h1 style="font-size:${fit(v.headline, [[34, 76], [52, 66], [70, 58]])}px;margin-top:64px;max-width:880px">${esc(v.headline)}</h1>` : "";
  return `${head}<div style="flex:1;min-height:80px"></div>
<div style="display:flex;height:620px;margin-bottom:64px">${col(v.left, "left")}${col(v.right, "right")}</div>`;
}

const RENDER = { big_number: bigNumber, chart, quote, comparison };

/** The page for one visual spec. Throws on a spec that validateVisual rejects. */
export function renderVisualHtml(v, tokens = TOKENS) {
  const problems = validateVisual(v);
  if (problems.length) throw new Error(problems.join("; "));
  if (!RENDER[v.type]) throw new Error(`nothing to render for type "${v?.type}"`);
  return page(v, RENDER[v.type](v, tokens), tokens);
}
