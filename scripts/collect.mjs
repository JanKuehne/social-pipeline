#!/usr/bin/env node
/**
 * Step 1 of the daily run: gather, merge, score.
 *
 *   digest JSONL + inbox/<source>/*.jsonl (+ optional Serper topic queries)
 *     → dedupe (same url, or titles sharing most words)
 *     → drop stories already turned into ideas in the last 14 days
 *     → score: local-worker via LiteLLM, heuristic where the model gives nothing
 *     → article text + primary source for the top 5
 *     → state/candidates/<date>.json, the top N, for the Claude step
 *
 * No Claude here and no paid model: this is the cheap filter in front of it.
 *
 * USAGE
 *   node scripts/collect.mjs                    # today, Berlin time
 *   node scripts/collect.mjs --date 2026-12-05
 *   node scripts/collect.mjs --digest-dir test/fixtures/items --no-search --no-model
 *   node scripts/collect.mjs --top 15 --days 2
 *   node scripts/collect.mjs --no-fetch         # do not read the articles behind the top picks
 */

import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ROOT, argValue, loadEnv, today } from "../lib/env.mjs";
import { dedupe, heuristicScore, jaccard, readDigest, recentlyUsed, searchTopics, titleTokens } from "../lib/items.mjs";
import { attachSources } from "../lib/article.mjs";
import { scoreWithLocalModel } from "../lib/local-model.mjs";

const args = process.argv.slice(2);
const env = loadEnv();
const date = argValue(args, "--date") || today();
const top = Number(argValue(args, "--top") || 12);
const days = Number(argValue(args, "--days") || 2);
const digestDir = argValue(args, "--digest-dir") || env.DIGEST_ITEMS_DIR;
const cfg = JSON.parse(readFileSync(join(ROOT, "config/pillars.json"), "utf8"));

const log = [];
const note = (s) => (log.push(s), console.log(s));

// ── Gather ────────────────────────────────────────────────────────────────────
const digest = readDigest(digestDir, date, days);
note(`digest: ${digest.items.length} items from ${digest.files.length} file(s) in ${digestDir}`);
if (!digest.files.length) note(`  ⚠ no digest file for ${date}: has ~/llm-stack's news_digest run?`);

// Other feeds: one folder per source under inbox/, same line format.
const inboxDir = argValue(args, "--inbox-dir") || env.INBOX_DIR || join(ROOT, "inbox");
const inbox = [];
if (existsSync(inboxDir)) {
  for (const name of readdirSync(inboxDir).filter((n) => statSync(join(inboxDir, n)).isDirectory())) {
    const r = readDigest(join(inboxDir, name), date, days, name);
    inbox.push(...r.items);
    note(`inbox/${name}: ${r.items.length} items from ${r.files.length} file(s)`);
  }
}

let searched = [];
if (!args.includes("--no-search") && env.SERPER_DEV_KEY) {
  const r = await searchTopics(cfg.topic_queries, env.SERPER_DEV_KEY);
  searched = r.items;
  note(`serper: ${r.items.length} items from ${cfg.topic_queries.length} topic queries${r.errors.length ? `, ${r.errors.length} failed: ${r.errors[0]}` : ""}`);
} else {
  note(`serper: skipped (${args.includes("--no-search") ? "--no-search" : "no SERPER_DEV_KEY"})`);
}

// Digest first, so on a merge the digest's summary and kept flag survive.
const merged = dedupe([...digest.items, ...inbox, ...searched]);
note(`merged: ${digest.items.length + inbox.length + searched.length} → ${merged.length} stories`);

// ── Already used ─────────────────────────────────────────────────────────────
const used = recentlyUsed(join(ROOT, "state/ideas"), date);
const fresh = merged.filter(
  (it) => !it.links.some((l) => used.urls.has(l)) && !used.titles.some((t) => jaccard(t, titleTokens(it.title)) >= 0.5),
);
if (fresh.length < merged.length) note(`used in the last 14 days: ${merged.length - fresh.length} dropped`);

// ── Score ─────────────────────────────────────────────────────────────────────
const heur = fresh.map((it) => heuristicScore(it, cfg));
// Only what the heuristic has not already ruled out goes to the model: the
// drop-list and stories with no pillar word at all stay at the bottom.
const toModel = fresh.map((it, i) => ({ it, i })).filter(({ i }) => heur[i].score > 0);
let modelScores = [];
let modelUsed = false;
if (!args.includes("--no-model") && toModel.length) {
  const r = await scoreWithLocalModel(toModel.map((x) => x.it), cfg.pillars, {
    baseUrl: env.LITELLM_BASE_URL,
    apiKey: env.LITELLM_API_KEY,
    model: env.LOCAL_SCORE_MODEL || "local-worker",
  });
  modelScores = r.scores;
  modelUsed = r.scores.some(Boolean);
  note(`local-worker: ${r.scores.filter(Boolean).length}/${toModel.length} scored${r.error ? ` (${r.error})` : ""}`);
} else {
  note(`local-worker: skipped${args.includes("--no-model") ? " (--no-model)" : ""}`);
}

const byIndex = new Map(toModel.map(({ i }, k) => [i, modelScores[k]]));
const scored = fresh
  .map((it, i) => {
    const h = heur[i];
    const m = byIndex.get(i);
    // The model leads, the heuristic keeps it honest about recency and reach
    // (which the model does not see): 70/30 blend.
    const score = m ? Math.round((m.score * 0.7 + h.score * 0.3) * 10) / 10 : h.score;
    return {
      ...it,
      score,
      pillar: m?.pillar || h.pillar,
      score_reason: m ? `${m.reason} | ${h.reason}` : h.reason,
      scored_by: m ? "local-worker+heuristic" : "heuristic",
    };
  })
  .sort((a, b) => b.score - a.score);

const candidates = scored.filter((it) => it.score > 0).slice(0, top);

// ── Source text for the top picks ─────────────────────────────────────────────
// The article itself, and the supervisor's own page where the article links to
// it, so the drafts quote the source and not a local model's summary of it.
const sourceTop = Number(argValue(args, "--sources") ?? 5);
if (!args.includes("--no-fetch") && sourceTop > 0) {
  note(`sources: reading the top ${Math.min(sourceTop, candidates.length)}`);
  await attachSources(candidates, { top: sourceTop, log: note });
} else {
  note("sources: skipped (--no-fetch)");
}

// ── Write ─────────────────────────────────────────────────────────────────────
mkdirSync(join(ROOT, "state/candidates"), { recursive: true });
const outPath = join(ROOT, "state/candidates", `${date}.json`);
writeFileSync(
  outPath,
  JSON.stringify(
    { date, generated_at: new Date().toISOString(), model_used: modelUsed, total_stories: merged.length, log, candidates },
    null,
    2,
  ),
);
note(`\n${candidates.length} candidates → ${outPath}`);
for (const c of candidates) console.log(`  ${c.score.toFixed(1).padStart(4)}  S${c.pillar || "-"}  ${c.title.slice(0, 90)}  [${c.sources.join(", ")}]`);
