#!/usr/bin/env node
/**
 * The two ends of a visual change that Jan asked for (finalize.sh, mode
 * "visual"); Claude edits the spec in between.
 *
 *   node scripts/revise-visual.mjs prepare <date> <rank>
 *       puts the visual's current spec at drafts/<date>-<rank>-visual.json
 *       (from the idea, unless an earlier change already left one there)
 *   node scripts/revise-visual.mjs apply <date> <rank> "<Jan's words>"
 *       checks the edited spec and draws drafts/<date>-<rank>.png anew
 *
 * Claude changes data only. This script holds the line: the spec must fit its
 * template, and it may carry no figure that was not on the old visual, in the
 * idea's facts or draft, or in Jan's own message. If anything fails, the old
 * spec is put back and the old PNG stays.
 */

import { copyFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { htmlToPng } from "../lib/chrome.mjs";
import { ROOT, loadEnv } from "../lib/env.mjs";
import { figures } from "../lib/grounding.mjs";
import { TEMPLATES, TOKENS, renderVisualHtml, validateVisual } from "../lib/visuals.mjs";

const [step, date, rank, answer = ""] = process.argv.slice(2);
const DATA = process.env.SOCIAL_DATA_ROOT || ROOT;
const die = (msg, code = 1) => {
  console.error(msg);
  process.exit(code);
};
if (!["prepare", "apply"].includes(step) || !/^\d{4}-\d{2}-\d{2}$/.test(date || "") || !/^[0-9]$/.test(rank || "")) die("usage: revise-visual.mjs prepare|apply <date> <rank> [answer]", 2);

const specPath = join(DATA, "drafts", `${date}-${rank}-visual.json`);
const prevPath = join(DATA, "drafts", `${date}-${rank}-visual.prev.json`);
const pngPath = join(DATA, "drafts", `${date}-${rank}.png`);

let idea;
try {
  idea = JSON.parse(readFileSync(join(DATA, "state/ideas", `${date}.json`), "utf8")).ideas.find((i) => Number(i.rank) === Number(rank));
} catch {
  /* reported below */
}
if (!idea) die(`no idea ${rank} in state/ideas/${date}.json`);

const readSpec = (p) => {
  try {
    return JSON.parse(readFileSync(p, "utf8"));
  } catch {
    return null;
  }
};

if (step === "prepare") {
  let current = existsSync(specPath) ? readSpec(specPath) : null;
  if (!current || validateVisual(current).length) current = idea.visual;
  if (!current || !TEMPLATES.includes(current.type)) die(`idea ${rank} has no visual to change`);
  writeFileSync(specPath, `${JSON.stringify(current, null, 2)}\n`);
  copyFileSync(specPath, prevPath);
  process.exit(0);
}

// ── apply ────────────────────────────────────────────────────────────────────
const prev = readSpec(prevPath);
const restore = (msg) => {
  if (prev) writeFileSync(specPath, `${JSON.stringify(prev, null, 2)}\n`);
  die(`visual not changed: ${msg}`);
};
const next = readSpec(specPath);
if (!next) restore("the edited spec is not valid JSON");
if (!TEMPLATES.includes(next.type)) restore(`unknown or missing template "${next.type}"`);
const problems = validateVisual(next);
if (problems.length) restore(problems.join("; "));
if (prev && JSON.stringify(prev) === JSON.stringify(next)) restore("nothing in it was changed. Say which text should read how, e.g. “role: Chief Business Officer”");

// Every string on the visual, footer included: a date in the tag is a figure too.
const allText = (v) => JSON.stringify(v ?? "").replace(/\\n/g, " ");
const known = new Set(figures([allText(prev), allText(idea.visual), allText(idea.facts), idea.draft, answer].join(" \n ")));
const loose = [...new Set(figures(allText(next)))].filter((n) => !known.has(n));
if (loose.length) restore(`figure(s) that are neither on the old visual, in the idea's facts nor in your message: ${loose.join(", ")}`);

try {
  const env = loadEnv();
  if (existsSync(pngPath)) copyFileSync(pngPath, pngPath.replace(/\.png$/, ".prev.png"));
  htmlToPng(renderVisualHtml(next), pngPath, { width: TOKENS.canvas.width, height: TOKENS.canvas.height, scale: 2, chrome: env.CHROME_BIN || undefined });
} catch (err) {
  restore(`could not draw it (${err.message.split("\n")[0]})`);
}
console.log(`✓ ${date}-${rank}.png redrawn (${next.type})`);
