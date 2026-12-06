#!/usr/bin/env node
/**
 * Record what Jan actually posted, so the voice samples follow his edits
 * instead of the pipeline's own drafts.
 *
 *   pbpaste | npm run published -- 2026-12-05 1            # the post text from the clipboard
 *   npm run published -- 2026-12-05 1 --file post.txt
 *   npm run published -- 2026-12-05 1 --impressions 3100   # later: add the numbers
 *
 * Appends the post to config/style-samples/published.md (which both Claude
 * steps read, newest first in weight) and keeps the facts in
 * state/published.json. The diff between draft and published text is the
 * most useful style signal there is, so the draft's length is noted too.
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ROOT, argValue } from "../lib/env.mjs";

const args = process.argv.slice(2);
const [date, rank] = args.filter((a) => !a.startsWith("--") && a !== argValue(args, "--file") && a !== argValue(args, "--impressions"));
if (!/^\d{4}-\d{2}-\d{2}$/.test(date || "") || !/^\d+$/.test(rank || "")) {
  console.error("usage: npm run published -- <date> <rank> [--file post.txt] [--impressions N]   (or pipe the text in)");
  process.exit(2);
}

const logPath = join(ROOT, "state/published.json");
const log = existsSync(logPath) ? JSON.parse(readFileSync(logPath, "utf8")) : { posts: [] };
const key = `${date}-${rank}`;
let entry = log.posts.find((p) => p.key === key);
const impressions = argValue(args, "--impressions");

const file = argValue(args, "--file");
const text = (file ? readFileSync(file, "utf8") : process.stdin.isTTY ? "" : readFileSync(0, "utf8")).trim();

if (!text && !impressions) {
  console.error("nothing to record: pipe the post text in, pass --file, or pass --impressions");
  process.exit(2);
}

if (text) {
  const ideasPath = join(ROOT, "state/ideas", `${date}.json`);
  const idea = existsSync(ideasPath) ? JSON.parse(readFileSync(ideasPath, "utf8")).ideas?.find((i) => String(i.rank) === rank) : null;
  if (entry) {
    console.error(`${key} is already recorded; delete it from state/published.json and config/style-samples/published.md to replace it`);
    process.exit(1);
  }
  entry = { key, date, rank: Number(rank), title: idea?.title || null, recorded_at: new Date().toISOString(), chars: text.length, draft_chars: idea?.draft?.length ?? null, impressions: null };
  log.posts.push(entry);

  const samplesPath = join(ROOT, "config/style-samples/published.md");
  const head = existsSync(samplesPath)
    ? readFileSync(samplesPath, "utf8")
    : "# Published through the pipeline\n\nWhat Jan actually posted, after his own edits. Newer entries outweigh the\nolder samples in `posts.md` where they differ.\n";
  const block = `\n## ${date} · ${idea?.title || `idea ${rank}`}\n\n${text.split("\n").map((l) => `> ${l}`.trimEnd()).join("\n")}\n`;
  writeFileSync(samplesPath, head.trimEnd() + "\n" + block);
  console.log(`recorded ${key} (${text.length} chars${idea?.draft ? `, draft was ${idea.draft.length}` : ""}) → config/style-samples/published.md`);
}

if (impressions) {
  if (!entry) {
    console.error(`${key} is not recorded yet: record the post text first`);
    process.exit(1);
  }
  entry.impressions = Number(impressions);
  console.log(`${key}: ${entry.impressions} impressions`);
}

mkdirSync(join(ROOT, "state"), { recursive: true });
writeFileSync(logPath, JSON.stringify(log, null, 2) + "\n");
