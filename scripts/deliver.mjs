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
 * ENV (.env.local): TELEGRAM_BOT_TOKEN, TELEGRAM_CHAT_ID, VAULT_STAGING_DIR
 */

import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ROOT, argValue, loadEnv, today } from "../lib/env.mjs";
import { checkGrounding } from "../lib/grounding.mjs";
import { renderMarkdown, telegramMessages, validateIdeas } from "../lib/ideas.mjs";

const args = process.argv.slice(2);
const env = loadEnv();
const date = argValue(args, "--date") || today();
const dry = args.includes("--dry-run");

const ideasPath = join(ROOT, "state/ideas", `${date}.json`);
const draftPath = join(ROOT, "drafts", `${date}.md`);

async function telegram(text) {
  if (dry || !env.TELEGRAM_BOT_TOKEN || !env.TELEGRAM_CHAT_ID) {
    console.log(`\n--- telegram${dry ? " (dry run)" : " (no TELEGRAM_BOT_TOKEN/CHAT_ID)"} ---\n${text}`);
    return;
  }
  const res = await fetch(`https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/sendMessage`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ chat_id: env.TELEGRAM_CHAT_ID, text, parse_mode: "HTML", disable_web_page_preview: true }),
  });
  if (!res.ok) throw new Error(`Telegram ${res.status}: ${(await res.text()).slice(0, 200)}`);
}

if (!existsSync(ideasPath)) {
  await telegram(`⚠️ Post ideas ${date}: nothing was written. Log: ~/Library/Logs/social-pipeline/`);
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
if (problems.length) console.warn(`⚠ ${problems.length} problem(s):\n  ${problems.join("\n  ")}`);

// The readable copy comes from the JSON, so the two cannot differ. Written and
// copied to the vault before Telegram: a rejected message must not cost the file.
const pillars = JSON.parse(readFileSync(join(ROOT, "config/pillars.json"), "utf8")).pillars;
const md = renderMarkdown(doc, pillars) + (problems.length ? `\n**Checks**\n${problems.map((p) => `- ${p}`).join("\n")}\n` : "");
if (dry) {
  console.log(`\n--- drafts/${date}.md (dry run, not written) ---\n${md}`);
} else {
  mkdirSync(join(ROOT, "drafts"), { recursive: true });
  writeFileSync(draftPath, md);
  if (env.VAULT_STAGING_DIR) {
    mkdirSync(env.VAULT_STAGING_DIR, { recursive: true });
    copyFileSync(draftPath, join(env.VAULT_STAGING_DIR, `LinkedIn post ideas ${date}.md`));
    console.log(`vault: copied to ${env.VAULT_STAGING_DIR}`);
  }
}

for (const m of telegramMessages(doc)) await telegram(m);
const esc = (s) => s.replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[c]);
if (problems.length) await telegram(esc(`⚠️ Checks:\n${problems.map((p) => `• ${p}`).join("\n")}`.slice(0, 3500)));
console.log(`delivered ${doc.ideas.length} ideas for ${date}${dry ? " (dry run)" : ""}`);
