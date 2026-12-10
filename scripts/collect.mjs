#!/usr/bin/env node
/**
 * Step 1 of the daily run: gather, merge, score.
 *
 *   digest JSONL + inbox/<source>/*.jsonl (+ optional Serper topic queries)
 *     → dedupe (same url, or titles sharing most words)
 *     → drop anything older than 7 days (feed date, date in the link)
 *     → drop stories already turned into ideas in the last 14 days
 *     → score: local-worker via LiteLLM, heuristic where the model gives nothing
 *     → mix: Germany and regulation each at most half the list, where nearly
 *       as good alternatives exist (config/pillars.json → mix)
 *     → German top story: look for a serious English piece on the same event
 *     → article text + primary source for the top 5; the article's own date
 *       is the last freshness check, a stale one is dropped and the next moves up
 *     → state/candidates/<date>.json, the top N, for the Claude step
 *
 * No Claude here and no paid model: this is the cheap filter in front of it.
 *
 * USAGE
 *   node scripts/collect.mjs                    # today, Berlin time
 *   node scripts/collect.mjs --date 2026-12-05
 *   node scripts/collect.mjs --digest-dir test/fixtures/items --no-search --no-model
 *   node scripts/collect.mjs --top 15 --days 2
 *   node scripts/collect.mjs --max-age 10       # days a story may be old (default 7)
 *   node scripts/collect.mjs --no-fetch         # do not read the articles behind the top picks
 *   node scripts/collect.mjs --no-balance       # plain score order
 *   node scripts/collect.mjs --no-english       # do not look for English pieces on German stories
 */

import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ROOT, argValue, loadEnv, today } from "../lib/env.mjs";
import { balance, classify, dedupe, heuristicScore, jaccard, readDigest, recentlyUsed, searchTopics, titleTokens } from "../lib/items.mjs";
import { findEnglishSource, useEnglishSource } from "../lib/english-source.mjs";
import { attachSource } from "../lib/article.mjs";
import { DEFAULT_MAX_AGE_DAYS, freshness } from "../lib/freshness.mjs";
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

// ── Too old ───────────────────────────────────────────────────────────────────
// A hard gate on the dates we have before any fetching: feed date and dates in
// the link. The article's own date is checked further down for the top picks.
const maxAge = Number(argValue(args, "--max-age") || env.MAX_AGE_DAYS || DEFAULT_MAX_AGE_DAYS);
const stale = merged.filter((it) => freshness(it, date, maxAge).status === "stale");
if (stale.length) {
  note(`older than ${maxAge} days: ${stale.length} dropped`);
  for (const it of stale.slice(0, 8)) note(`  ✗ ${freshness(it, date, maxAge).published}  ${it.title.slice(0, 70)}`);
}
const current = merged.filter((it) => !stale.includes(it));

// ── Already used ─────────────────────────────────────────────────────────────
const used = recentlyUsed(join(ROOT, "state/ideas"), date);
const fresh = current.filter(
  (it) => !it.links.some((l) => used.urls.has(l)) && !used.titles.some((t) => jaccard(t, titleTokens(it.title)) >= 0.5),
);
if (fresh.length < current.length) note(`used in the last 14 days: ${current.length - fresh.length} dropped`);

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
      ...classify(it, cfg),
      score,
      pillar: m?.pillar || h.pillar,
      score_reason: m ? `${m.reason} | ${h.reason}` : h.reason,
      scored_by: m ? "local-worker+heuristic" : "heuristic",
    };
  })
  .sort((a, b) => b.score - a.score);

const byScore = scored.filter((it) => it.score > 0);

// ── Mix ───────────────────────────────────────────────────────────────────────
// Not all Germany, not all regulation, where nearly-as-good alternatives exist
// (config/pillars.json → mix.max_share). First the few that get read in full,
// since those are the ones Claude writes about, then the rest of the list.
const sourceTop = Number(argValue(args, "--sources") ?? 5);
const maxShare = args.includes("--no-balance") ? {} : cfg.mix?.max_share || {};
const head = balance(byScore, Math.min(sourceTop, top), maxShare);
const body = balance(byScore, Math.max(0, top - head.length), maxShare, { taken: head });
const ranked = [...head, ...body, ...byScore.filter((it) => !head.includes(it) && !body.includes(it))];
const moved = [...head, ...body].filter((it) => byScore.indexOf(it) >= top).length;
const count = (list, f) => list.filter(f).length;
const mixOf = (list) => `${count(list, (x) => x.region === "de")} Germany, ${count(list, (x) => x.region === "europe")} Europe, ${count(list, (x) => x.region === "global")} global · ${["regulation", "market", "peers", "practice"].map((l) => `${count(list, (x) => x.lens === l)} ${l}`).join(", ")}`;
note(`mix of the top ${Math.min(top, ranked.length)}: ${mixOf(ranked.slice(0, top))}${moved ? ` (${moved} moved up for balance)` : ""}`);

// ── Source text and the article's own date for the top picks ──────────────────
// The article itself, and the supervisor's own page where the article links to
// it, so the drafts quote the source and not a local model's summary of it.
// Reading the page is also the last freshness check: an article that says it
// is from 2023 is dropped and the next one moves up, until `sourceTop` picks
// are read and verified (or we have tried three times as many).
const candidates = [];
const english =
  !args.includes("--no-english") && !args.includes("--no-search") && !args.includes("--no-model") && env.SERPER_DEV_KEY && env.LITELLM_BASE_URL
    ? {
        serperKey: env.SERPER_DEV_KEY,
        outlets: cfg.english_outlets || [],
        maxAgeDays: maxAge,
        model: { baseUrl: env.LITELLM_BASE_URL, apiKey: env.LITELLM_API_KEY, model: env.LOCAL_SCORE_MODEL || "local-worker" },
      }
    : null;
if (!args.includes("--no-fetch") && sourceTop > 0) {
  note(`sources: reading the top ${sourceTop}`);
  let verified = 0, tries = 0;
  for (const c of ranked) {
    if (candidates.length >= top) break;
    if (verified < sourceTop && tries < sourceTop * 3) {
      tries++;
      // German story: is there a serious English piece on the same event? Then
      // that is the article, and the post is English. If not, or if the piece
      // cannot be read, the story stays German and so does its post.
      let undo = null;
      if (english && c.language === "de") {
        const en = await findEnglishSource(c, english);
        if (en) {
          undo = useEnglishSource(c, en);
          note(`  english ✓ ${en.source}: ${en.title.slice(0, 70)}`);
        } else c.english_tried = "no English piece from a listed outlet";
      }
      await attachSource(c, { log: note });
      if (undo && (!c.article_text || c.language !== "en")) {
        undo(c.article_text ? "the piece is not in English" : `could not be read (${c.article_error})`);
        note(`  english ✗ ${c.english_tried}: back to the German article`);
        await attachSource(c, { log: note });
      }
      const f = freshness(c, date, maxAge);
      if (f.status === "stale") {
        note(`  ✗ dropped, the page is dated ${f.published} (${f.basis}): ${c.title.slice(0, 60)}`);
        continue;
      }
      if (f.status === "fresh" && c.article_text) verified++;
    }
    candidates.push(c);
  }
} else {
  note("sources: skipped (--no-fetch)");
  candidates.push(...ranked.slice(0, top));
}
for (const c of candidates) c.freshness = freshness(c, date, maxAge);
// Dated stories first: an undated one is material at best, never the occasion.
candidates.sort((a, b) => (a.freshness.status === "undated") - (b.freshness.status === "undated") || b.score - a.score);
const undated = candidates.filter((c) => c.freshness.status === "undated").length;
if (undated) note(`undated: ${undated} candidate(s) have no date anywhere and may not carry an idea`);

// ── Write ─────────────────────────────────────────────────────────────────────
mkdirSync(join(ROOT, "state/candidates"), { recursive: true });
const outPath = argValue(args, "--out") || join(ROOT, "state/candidates", `${date}.json`);
writeFileSync(
  outPath,
  JSON.stringify(
    { date, generated_at: new Date().toISOString(), model_used: modelUsed, max_age_days: maxAge, total_stories: merged.length, log, candidates },
    null,
    2,
  ),
);
note(`\n${candidates.length} candidates → ${outPath}`);
for (const c of candidates) console.log(`  ${c.score.toFixed(1).padStart(4)}  S${c.pillar || "-"}  ${c.language}  ${c.region.padEnd(6)} ${c.lens.padEnd(10)}  ${c.freshness.published || "undated   "}  ${c.title.slice(0, 80)}  [${c.sources.join(", ")}]`);
