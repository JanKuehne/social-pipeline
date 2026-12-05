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

import { copyFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { ROOT, argValue, loadEnv, today } from "../lib/env.mjs";
import { telegramMessages, validateIdeas } from "../lib/ideas.mjs";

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
  await telegram(`⚠️ Post-Ideen ${date}: keine Ideen geschrieben. Log: ~/Library/Logs/social-pipeline/`);
  process.exit(1);
}

const doc = JSON.parse(readFileSync(ideasPath, "utf8"));
const problems = validateIdeas(doc);
if (problems.length) console.warn(`⚠ ${problems.length} problem(s):\n  ${problems.join("\n  ")}`);
if (problems.some((p) => p === "no ideas array")) process.exit(1);

for (const m of telegramMessages(doc)) await telegram(m);
if (problems.length) await telegram(`⚠️ Prüfhinweise: ${problems.join("; ")}`);

if (env.VAULT_STAGING_DIR && existsSync(draftPath) && !dry) {
  mkdirSync(env.VAULT_STAGING_DIR, { recursive: true });
  copyFileSync(draftPath, join(env.VAULT_STAGING_DIR, `LinkedIn Post-Ideen ${date}.md`));
  console.log(`vault: copied to ${env.VAULT_STAGING_DIR}`);
}
console.log(`delivered ${doc.ideas.length} ideas for ${date}${dry ? " (dry run)" : ""}`);
