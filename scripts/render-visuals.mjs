#!/usr/bin/env node
/**
 * Visual specs → PNG (1080 × 1350, the LinkedIn 4:5 format).
 *
 * USAGE
 *   node scripts/render-visuals.mjs                       # today's ideas → drafts/<date>-<rank>.png
 *   node scripts/render-visuals.mjs --date 2026-12-05
 *   node scripts/render-visuals.mjs --ideas docs/sample/ideas-2026-12-05.json --out docs/sample
 *   node scripts/render-visuals.mjs --spec my-visual.json --out .   # one hand-written spec
 *   … --html      also keep the .html next to the .png (open it, tweak, screenshot yourself)
 *   … --scale 1   plain 1080 × 1350 instead of the default 2x
 */

import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { htmlToPng } from "../lib/chrome.mjs";
import { ROOT, argValue, loadEnv, today } from "../lib/env.mjs";
import { TOKENS, renderVisualHtml, validateVisual } from "../lib/visuals.mjs";

const args = process.argv.slice(2);
const env = loadEnv();
const date = argValue(args, "--date") || today();
const out = argValue(args, "--out") || join(ROOT, "drafts");
const scale = Number(argValue(args, "--scale") || 2);
const keepHtml = args.includes("--html");

const jobs = [];
const specPath = argValue(args, "--spec");
if (specPath) {
  jobs.push({ name: basename(specPath).replace(/\.json$/, ""), visual: JSON.parse(readFileSync(specPath, "utf8")) });
} else {
  const ideasPath = argValue(args, "--ideas") || join(ROOT, "state/ideas", `${date}.json`);
  const doc = JSON.parse(readFileSync(ideasPath, "utf8"));
  for (const i of doc.ideas || []) if (i.visual?.type && i.visual.type !== "none") jobs.push({ name: `${doc.date}-${i.rank}`, visual: i.visual });
}

mkdirSync(out, { recursive: true });
let failed = 0;
for (const { name, visual } of jobs) {
  const problems = validateVisual(visual);
  if (problems.length) {
    console.warn(`✗ ${name}: ${problems.join("; ")}`);
    failed++;
    continue;
  }
  try {
    const html = renderVisualHtml(visual);
    if (keepHtml) writeFileSync(join(out, `${name}.html`), html);
    htmlToPng(html, join(out, `${name}.png`), { width: TOKENS.canvas.width, height: TOKENS.canvas.height, scale, chrome: env.CHROME_BIN || undefined });
    console.log(`✓ ${name}.png  (${visual.type})`);
  } catch (err) {
    console.warn(`✗ ${name}: ${err.message.split("\n")[0]}`);
    failed++;
  }
}
if (!jobs.length) console.log("no visuals to render");
process.exit(failed ? 1 : 0);
