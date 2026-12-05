import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { dedupe, heuristicScore, makeItem, normalizeUrl, readDigest } from "../lib/items.mjs";
import { scoreWithLocalModel } from "../lib/local-model.mjs";
import { telegramMessages, validateIdeas } from "../lib/ideas.mjs";

const cfg = JSON.parse(readFileSync(new URL("../config/pillars.json", import.meta.url)));
const NOW = new Date("2026-12-05T07:00:00Z");

test("normalizeUrl strips tracking, www and trailing slash", () => {
  assert.equal(normalizeUrl("https://www.x.com/a/?utm_source=rss&id=3#top"), "https://x.com/a/?id=3");
  assert.equal(normalizeUrl("https://x.com/a/"), "https://x.com/a");
});

test("dedupe merges syndicated copies and keeps every source", () => {
  const a = makeItem({ url: "https://a.com/1", title: "USDC holds 95% of the EU's tracked MiCA stablecoin market", source: "A", kept: true }, "digest");
  const b = makeItem({ url: "https://b.com/2?utm_source=x", title: "USDC holds 95% of the EU’s tracked MiCA stablecoin market", source: "B", summary: "longer summary here" }, "digest");
  const c = makeItem({ url: "https://c.com/3", title: "ESMA urges unauthorised crypto firms to wind down", source: "C" }, "digest");
  const out = dedupe([a, b, c]);
  assert.equal(out.length, 2);
  assert.deepEqual(out[0].sources, ["A", "B"]);
  assert.equal(out[0].summary, "longer summary here");
  assert.equal(out[0].digest_kept, true);
});

test("heuristic: drop-list scores 0, regulation x banks x Germany scores high", () => {
  const noise = makeItem({ url: "https://n.com", title: "Bitcoin price prediction for Christmas" }, "digest");
  assert.equal(heuristicScore(noise, cfg, NOW).score, 0);
  const good = makeItem({ url: "https://g.com", title: "BaFin: Sparkassen need MiCA licence for crypto custody", published: "2026-12-04T08:00:00Z", kept: true }, "digest");
  const s = heuristicScore(good, cfg, NOW);
  assert.ok(s.score >= 7, `score ${s.score}`);
  assert.equal(s.pillar, "1");
});

test("heuristic: old news loses points", () => {
  const base = { url: "https://o.com", title: "MiCA stablecoin rules for banks" };
  const fresh = heuristicScore(makeItem({ ...base, published: "2026-12-04T00:00:00Z" }, "d"), cfg, NOW).score;
  const old = heuristicScore(makeItem({ ...base, published: "2026-10-01T00:00:00Z" }, "d"), cfg, NOW).score;
  assert.ok(old < fresh);
});

test("fixture digest: noise is out, the EBA story leads", () => {
  const { items, files } = readDigest(new URL("fixtures/items", import.meta.url).pathname, "2026-12-05");
  assert.equal(files.length, 1);
  const ranked = dedupe(items).map((it) => ({ it, ...heuristicScore(it, cfg, NOW) })).sort((a, b) => b.score - a.score);
  assert.match(ranked[0].it.title, /USDC holds 95%/);
  const zero = ranked.filter((r) => r.score === 0).map((r) => r.it.title);
  assert.ok(zero.some((t) => /price prediction/i.test(t)));
  assert.ok(zero.some((t) => /memecoin/i.test(t)));
});

test("local model: parses scores, survives a dead proxy", async () => {
  const items = [makeItem({ url: "https://a", title: "a" }, "d"), makeItem({ url: "https://b", title: "b" }, "d")];
  const ok = async () => new Response(JSON.stringify({ choices: [{ message: { content: '{"scores":[{"i":1,"score":8,"pillar":"2","reason":"r"}]}' } }] }));
  const r = await scoreWithLocalModel(items, cfg.pillars, { baseUrl: "http://x", fetchImpl: ok });
  assert.equal(r.scores[0], null);
  assert.deepEqual(r.scores[1], { score: 8, pillar: "2", reason: "r" });
  const dead = async () => { throw new Error("ECONNREFUSED"); };
  const d = await scoreWithLocalModel(items, cfg.pillars, { baseUrl: "http://x", fetchImpl: dead });
  assert.deepEqual(d.scores, [null, null]);
  assert.match(d.error, /ECONNREFUSED/);
});

test("validateIdeas flags links in drafts and missing fields", () => {
  const idea = { rank: 1, title: "t", question_for_jan: "q", draft: "see https://x.com", angles: ["a", "b"] };
  const p = validateIdeas({ ideas: [idea, { ...idea, draft: "" }] });
  assert.ok(p.some((x) => /expected 3/.test(x)));
  assert.ok(p.some((x) => /link inside/.test(x)));
  assert.ok(p.some((x) => /draft missing/.test(x)));
});

test("sample ideas pass validation and fit Telegram", () => {
  const doc = JSON.parse(readFileSync(new URL("../docs/sample/ideas-2026-12-05.json", import.meta.url)));
  assert.deepEqual(validateIdeas(doc), []);
  for (const m of telegramMessages(doc)) assert.ok(m.length <= 4096);
});

test("inbox source keeps its folder name as origin", () => {
  const { items } = readDigest(new URL("fixtures/items", import.meta.url).pathname, "2026-12-05", 2, "youtube");
  assert.ok(items.every((i) => i.origin === "youtube"));
});

// ── Source grounding ─────────────────────────────────────────────────────────
import { checkGrounding, figures } from "../lib/grounding.mjs";
import { renderMarkdown } from "../lib/ideas.mjs";

const sample = () => JSON.parse(readFileSync(new URL("../docs/sample/ideas-2026-12-05.json", import.meta.url)));
const sampleCandidates = JSON.parse(readFileSync(new URL("../docs/sample/candidates-2026-12-05.json", import.meta.url))).candidates;

test("figures: digits, decimals, thousands, number words", () => {
  assert.deepEqual(figures("95.03% of 8,595; Four banks, 1,5 Mrd"), [95.03, 8595, 1.5, 4]);
});

test("grounding: the sample run is fully traceable", () => {
  assert.deepEqual(checkGrounding(sample(), sampleCandidates), []);
});

test("grounding: an invented figure, quote or source is reported", () => {
  const doc = sample();
  doc.ideas[0].draft = doc.ideas[0].draft.replace("roughly 95%", "roughly 97%");
  doc.ideas[1].facts[0].quote = "at least 40% of reserves as bank deposits";
  doc.ideas[2].source_urls.push("https://esma.europa.eu/made-up");
  const p = checkGrounding(doc, sampleCandidates);
  assert.ok(p.some((x) => /idea 1: figure\(s\).*97/.test(x)), p.join("\n"));
  assert.ok(p.some((x) => /idea 2: quote not found/.test(x)));
  assert.ok(p.some((x) => /idea 3: source not among the candidates/.test(x)));
});

test("grounding: figures on the [JAN: …] line are Jan's and not checked", () => {
  const doc = sample();
  doc.ideas[0].draft = doc.ideas[0].draft.replace("[JAN:", "[JAN: 7 of 10 banks say,");
  assert.deepEqual(checkGrounding(doc, sampleCandidates), []);
});

test("validateIdeas wants exactly one [JAN: …] line", () => {
  const doc = sample();
  doc.ideas[0].draft = doc.ideas[0].draft.replace(/^\[JAN:.*$/m, "");
  assert.ok(validateIdeas(doc).some((x) => /0 \[JAN/.test(x)));
});

test("markdown is rendered from the JSON and carries the facts", () => {
  const md = renderMarkdown(sample(), cfg.pillars);
  assert.match(md, /## 1 · Euro stablecoins/);
  assert.match(md, /Facts used, as the source has them/);
  assert.equal(md, readFileSync(new URL("../docs/sample/drafts-2026-12-05.md", import.meta.url), "utf8"));
});
