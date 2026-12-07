#!/usr/bin/env node
/**
 * Step 3 of the daily run: check what the Claude step wrote, then hand it to
 * Jan: Telegram (one message per idea) and a copy of drafts/<date>.md in the
 * ubervault staging folder. Never posts anywhere public.
 *
 * USAGE
 *   node scripts/deliver.mjs                 # today
 *   node scripts/deliver.mjs --date 2026-12-05 --dry-run   # print, send nothing
 *
 * Also renders each idea's visual to drafts/<date>-<rank>.png (lib/visuals.mjs)
 * and sends it after the idea.
 *
 * ENV (.env.local): TELEGRAM_BOT_TOKEN, TELEGRAM_CHAT_ID, VAULT_STAGING_DIR, CHROME_BIN
 */

import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { htmlToPng } from "../lib/chrome.mjs";
import { ROOT, argValue, loadEnv, today } from "../lib/env.mjs";
import { checkGrounding } from "../lib/grounding.mjs";
import { renderMarkdown, telegramMessages, validateIdeas } from "../lib/ideas.mjs";
import { rememberMessage, telegramClient } from "../lib/telegram.mjs";
import { TOKENS, renderVisualHtml, validateVisual } from "../lib/visuals.mjs";

const args = process.argv.slice(2);
const env = loadEnv();
const date = argValue(args, "--date") || today();
const dry = args.includes("--dry-run");

const ideasPath = join(ROOT, "state/ideas", `${date}.json`);
const draftPath = join(ROOT, "drafts", `${date}.md`);

const tg = telegramClient(env);
const live = !dry && tg.ready;

/** Sends, and returns the message id (null in a dry run or without a bot). */
async function telegram(text) {
  if (!live) {
    console.log(`\n--- telegram${dry ? " (dry run)" : " (no TELEGRAM_BOT_TOKEN/CHAT_ID)"} ---\n${text}`);
    return null;
  }
  return tg.send(text);
}

async function telegramPhoto(pngPath, caption) {
  if (!live) {
    console.log(`\n--- telegram photo${dry ? " (dry run)" : ""} --- ${pngPath}`);
    return null;
  }
  return tg.sendPhoto(pngPath, caption);
}

// Why the Claude step produced nothing, when daily.sh knows (timeout, not logged in).
const failReason = env.SOCIAL_FAIL_REASON ? ` Reason: ${env.SOCIAL_FAIL_REASON}.` : "";

if (!existsSync(ideasPath)) {
  await telegram(`⚠️ Post ideas ${date}: nothing was written.${failReason} Log: ~/Library/Logs/social-pipeline/`);
  process.exit(1);
}

let doc;
try {
  doc = JSON.parse(readFileSync(ideasPath, "utf8"));
} catch (err) {
  await telegram(`⚠️ Post ideas ${date}: the ideas file is not valid JSON (${err.message.slice(0, 120)}).`);
  process.exit(1);
}
const problems = validateIdeas(doc);
if (problems.some((p) => p === "no ideas array")) {
  await telegram(`⚠️ Post ideas ${date}: the ideas file has no ideas in it.`);
  process.exit(1);
}
if (doc.date !== date) problems.push(`file is dated ${doc.date}, not ${date}`);

// Source grounding against the candidates the Claude step was given.
const candidatesPath = argValue(args, "--candidates") || join(ROOT, "state/candidates", `${date}.json`);
if (existsSync(candidatesPath)) {
  const { candidates } = JSON.parse(readFileSync(candidatesPath, "utf8"));
  problems.push(...checkGrounding(doc, candidates));
} else {
  problems.push("no candidates file, sources not checked");
}
// Visuals: one PNG per idea that has a renderable spec. A visual that fails
// costs the picture, never the ideas.
const images = {};
for (const i of doc.ideas) {
  if (!i.visual?.type || i.visual.type === "none" || validateVisual(i.visual).length) continue;
  const png = join(ROOT, "drafts", `${date}-${i.rank}.png`);
  if (dry) {
    renderVisualHtml(i.visual); // still proves the spec renders
    images[i.rank] = `${date}-${i.rank}.png`;
    continue;
  }
  try {
    mkdirSync(join(ROOT, "drafts"), { recursive: true });
    htmlToPng(renderVisualHtml(i.visual), png, { width: TOKENS.canvas.width, height: TOKENS.canvas.height, scale: 2, chrome: env.CHROME_BIN || undefined });
    images[i.rank] = `${date}-${i.rank}.png`;
  } catch (err) {
    problems.push(`idea ${i.rank}: visual not rendered (${err.message.split("\n")[0].slice(0, 120)})`);
  }
}

if (problems.length) console.warn(`⚠ ${problems.length} problem(s):\n  ${problems.join("\n  ")}`);

// The readable copy comes from the JSON, so the two cannot differ. Written and
// copied to the vault before Telegram: a rejected message must not cost the file.
const pillars = JSON.parse(readFileSync(join(ROOT, "config/pillars.json"), "utf8")).pillars;
const md = renderMarkdown(doc, pillars, images) + (problems.length ? `\n**Checks**\n${problems.map((p) => `- ${p}`).join("\n")}\n` : "");
if (dry) {
  console.log(`\n--- drafts/${date}.md (dry run, not written) ---\n${md}`);
} else {
  mkdirSync(join(ROOT, "drafts"), { recursive: true });
  writeFileSync(draftPath, md);
  if (env.VAULT_STAGING_DIR) {
    mkdirSync(env.VAULT_STAGING_DIR, { recursive: true });
    copyFileSync(draftPath, join(env.VAULT_STAGING_DIR, `LinkedIn post ideas ${date}.md`));
    for (const f of Object.values(images)) copyFileSync(join(ROOT, "drafts", f), join(env.VAULT_STAGING_DIR, f));
    console.log(`vault: copied to ${env.VAULT_STAGING_DIR}`);
  }
}

const [head, ...perIdea] = telegramMessages(doc);
await telegram(head);
const ranked = [...doc.ideas].sort((a, b) => a.rank - b.rank);
for (const [k, m] of perIdea.entries()) {
  // Remembered, so a reply to this message (or to its image) finds its idea.
  rememberMessage(await telegram(m), { date, rank: ranked[k].rank, kind: "idea" });
  const img = images[ranked[k].rank];
  if (img) {
    try {
      rememberMessage(await telegramPhoto(join(ROOT, "drafts", img), `Visual for idea ${ranked[k].rank}`), { date, rank: ranked[k].rank, kind: "visual" });
    } catch (err) {
      problems.push(`idea ${ranked[k].rank}: visual not sent (${err.message.slice(0, 100)})`);
    }
  }
}
const esc = (s) => s.replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[c]);
if (problems.length) await telegram(esc(`⚠️ Checks:\n${problems.map((p) => `• ${p}`).join("\n")}`.slice(0, 3500)));
console.log(`delivered ${doc.ideas.length} ideas for ${date}${dry ? " (dry run)" : ""}`);
