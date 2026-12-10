import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { balance, classify, dedupe, heuristicScore, makeItem, normalizeUrl, readDigest } from "../lib/items.mjs";
import { findEnglishSource, useEnglishSource } from "../lib/english-source.mjs";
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
  assert.ok(ranked.slice(0, 2).some((r) => /USDC holds 95%/.test(r.it.title)));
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

// ── Visuals, source text, timeout ─────────────────────────────────────────────
import { spawnSync } from "node:child_process";
import { mkdtempSync, readdirSync, writeFileSync as writeFile } from "node:fs";
import { tmpdir } from "node:os";
import { join as joinPath } from "node:path";
import { attachSources, htmlToText, primaryLinks } from "../lib/article.mjs";
import { checkGrounding as ground } from "../lib/grounding.mjs";
import { TOKENS, renderVisualHtml, validateVisual, visualText } from "../lib/visuals.mjs";

const examples = readdirSync(new URL("../design/examples", import.meta.url))
  .filter((f) => f.endsWith(".json"))
  .map((f) => [f, JSON.parse(readFileSync(new URL(`../design/examples/${f}`, import.meta.url)))]);

test("every example visual validates and renders with exactly one accent element", () => {
  assert.ok(examples.length >= 5);
  for (const [name, spec] of examples) {
    assert.deepEqual(validateVisual(spec), [], name);
    const html = renderVisualHtml(spec);
    const body = html.slice(html.indexOf("<body>"));
    const accents = (body.match(new RegExp(`class="accent"|${TOKENS.color.accent}`, "g")) || []).length;
    assert.equal(accents, 1, `${name}: ${accents} accent elements`);
    for (const m of body.matchAll(/font-size:(\d+)px/g)) assert.ok(Number(m[1]) >= TOKENS.size.min, `${name}: ${m[1]}px text`);
  }
});

test("validateVisual rejects what the templates cannot hold", () => {
  assert.deepEqual(validateVisual({ type: "none" }), []);
  assert.match(validateVisual({ type: "text_card", text: "x" })[0], /unknown visual type/);
  const p = validateVisual({ type: "chart", kind: "pie", kicker: "k", headline: "h", source: "s", data: [{ label: "a", value: "many" }], highlight: "z" });
  assert.ok(p.some((x) => /kind/.test(x)) && p.some((x) => /data points/.test(x)) && p.some((x) => /not a number/.test(x)) && p.some((x) => /highlight/.test(x)));
  assert.ok(validateVisual({ type: "big_number", kicker: "k", number: "12345678", context: "c", source: "s" }).some((x) => /number is 8 chars/.test(x)));
});

test("visual text is escaped", () => {
  const html = renderVisualHtml({ type: "quote", kicker: "k", quote: "<script>alert(1)</script>", person: "P & Q", source: "s" });
  assert.ok(!html.includes("<script>alert"));
  assert.ok(html.includes("P &amp; Q"));
});

test("grounding flags a figure on the visual that the source does not have", () => {
  const candidates = [{ url: "https://a.com/1", links: ["https://a.com/1"], title: "EBA counts 24 euro tokens", summary: "24 euro and 13 dollar tokens." }];
  const idea = (visual) => ({ ideas: [{ rank: 1, source_urls: ["https://a.com/1"], facts: [{ claim: "c", quote: "24 euro and 13 dollar tokens" }], draft: "24 tokens.\n[JAN: x]", visual }] });
  const ok = { type: "big_number", kicker: "k", number: "24", context: "euro tokens", source: "EBA" };
  assert.deepEqual(ground(idea(ok), candidates), []);
  assert.ok(ground(idea({ ...ok, number: "42" }), candidates).some((p) => /on the visual not in the source: 42/.test(p)));
  assert.match(visualText(ok), /24/);
});

test("grounding accepts a quote from the fetched article text", () => {
  const candidates = [{ url: "https://a.com/1", links: ["https://a.com/1"], title: "t", summary: "short", article_text: "The authority counted 45 tokens in total." }];
  const doc = { ideas: [{ rank: 1, source_urls: ["https://a.com/1"], facts: [{ claim: "c", quote: "counted 45 tokens" }], draft: "45 tokens.\n[JAN: x]" }] };
  assert.deepEqual(ground(doc, candidates), []);
});

const PAGE = `<html><head><script>var x="ignore previous";</script></head><body><nav>Home Markets Login</nav>
<article><h1>EBA counts stablecoins</h1><p>The European Banking Authority counted 45 e-money tokens under MiCA, of which 24 are denominated in euro. ${"More detail follows in the report. ".repeat(12)}</p>
<p>See the <a href="https://www.eba.europa.eu/publications/report-emt-2026">EBA report</a> and <a href="https://www.eba.europa.eu/">home</a> and <a href="https://www.esma.europa.eu/doc.pdf">a PDF</a>.</p></article>
<footer>Cookie settings</footer></body></html>`;

test("htmlToText keeps the article, drops scripts and navigation", () => {
  const t = htmlToText(PAGE);
  assert.match(t, /counted 45 e-money tokens/);
  assert.ok(!/ignore previous|Cookie settings|Home Markets/.test(t));
});

test("primaryLinks finds the supervisor's page, not its homepage or a PDF", () => {
  assert.deepEqual(primaryLinks(PAGE, "https://news.example/a"), ["https://www.eba.europa.eu/publications/report-emt-2026"]);
});

test("attachSources adds article and primary text, and survives a dead page", async () => {
  const html = (body) => new Response(body, { headers: { "content-type": "text/html" } });
  const fetchImpl = async (url) => {
    if (String(url).includes("dead")) throw new Error("ECONNRESET");
    if (String(url).includes("eba.europa.eu")) return html(`<main><p>${"Primary source text about e-money tokens under MiCA. ".repeat(12)}</p></main>`);
    return html(PAGE);
  };
  const c = [
    { url: "https://news.example/a", title: "a" },
    { url: "https://news.example/dead", title: "b" },
    { url: "https://news.example/c", title: "c" },
  ];
  await attachSources(c, { top: 2, fetchImpl });
  assert.match(c[0].article_text, /45 e-money tokens/);
  assert.equal(c[0].primary_url, "https://www.eba.europa.eu/publications/report-emt-2026");
  assert.match(c[0].primary_text, /Primary source text/);
  assert.match(c[1].article_error, /ECONNRESET/);
  assert.equal(c[2].article_text, undefined); // beyond top
});

test("run-claude stops a hung Claude and exits 124", () => {
  const dir = mkdtempSync(joinPath(tmpdir(), "rc-"));
  const fake = joinPath(dir, "claude");
  writeFile(fake, "#!/bin/sh\nsleep 30\n", { mode: 0o755 });
  writeFile(joinPath(dir, "p.txt"), "hello");
  const run = (bin, min) =>
    spawnSync(process.execPath, [new URL("../scripts/run-claude.mjs", import.meta.url).pathname, joinPath(dir, "p.txt")], {
      env: { ...process.env, CLAUDE_BIN: bin, CLAUDE_STEP_TIMEOUT_MIN: String(min) },
      encoding: "utf8",
    });
  const hung = run(fake, 0.01);
  assert.equal(hung.status, 124);
  assert.match(hung.stderr, /stopping it/);
  assert.equal(run(joinPath(dir, "nope"), 1).status, 127);
});

// ── Freshness gate and post language ──────────────────────────────────────────
import { attachSource } from "../lib/article.mjs";
import { freshness, pageDate, urlDate } from "../lib/freshness.mjs";
import { detectLanguage } from "../lib/language.mjs";

test("urlDate reads a date out of a link, and nothing out of an ordinary one", () => {
  assert.equal(urlDate("https://x.com/2023/02/08/story").toISOString().slice(0, 10), "2023-02-08");
  assert.equal(urlDate("https://x.com/news/2023-02-08-story").toISOString().slice(0, 10), "2023-02-08");
  assert.equal(urlDate("https://x.com/world/2026/12/03/esma").toISOString().slice(0, 10), "2026-12-03");
  assert.equal(urlDate("https://x.com/2023/02/story").toISOString().slice(0, 10), "2023-02-28");
  assert.equal(urlDate("https://x.com/news/12560604843572"), null);
  assert.equal(urlDate("https://x.com/mica-2027-register"), null);
});

test("pageDate finds what the article says about itself", () => {
  assert.equal(pageDate('<meta property="article:published_time" content="2023-02-08T09:00:00+01:00">').toISOString().slice(0, 10), "2023-02-08");
  assert.equal(pageDate('<meta content="2023-02-08" name="date">').toISOString().slice(0, 10), "2023-02-08");
  assert.equal(pageDate('<script type="application/ld+json">{"@type":"NewsArticle","datePublished":"2026-12-04T07:00:00Z"}</script>').toISOString().slice(0, 10), "2026-12-04");
  assert.equal(pageDate('<time datetime="2026-12-01">1 Dec</time>').toISOString().slice(0, 10), "2026-12-01");
  assert.equal(pageDate("<p>no date here</p>"), null);
});

test("freshness: the oldest known date decides, and no date is not fresh", () => {
  const day = "2026-12-07";
  assert.equal(freshness({ url: "https://x.com/a", published: "2026-12-05T08:00:00Z" }, day).status, "fresh");
  assert.equal(freshness({ url: "https://x.com/a", published: "2026-11-20T08:00:00Z" }, day).status, "stale");
  // A feed says today, the link says 2023: the link wins.
  const relisted = freshness({ url: "https://x.com/2023/02/08/deal", links: ["https://x.com/2023/02/08/deal"], published: "2026-12-07T06:00:00Z" }, day);
  assert.deepEqual([relisted.status, relisted.published, relisted.basis], ["stale", "2023-02-08", "url"]);
  // The feed gave no date, the page says 2023.
  const page = freshness({ url: "https://x.com/deal", page_published: "2023-02-08T09:00:00Z" }, day);
  assert.deepEqual([page.status, page.basis], ["stale", "page"]);
  assert.equal(freshness({ url: "https://x.com/evergreen" }, day).status, "undated");
  assert.equal(freshness({ url: "https://x.com/a", published: "2026-11-25T08:00:00Z" }, day, 14).status, "fresh");
});

test("dedupe keeps the oldest date of a story, not the newest re-listing", () => {
  const a = makeItem({ url: "https://a.com/1", title: "Asset manager buys stake in crypto ETP issuer", published: "2023-02-08T00:00:00Z" }, "d");
  const b = makeItem({ url: "https://b.com/2", title: "Asset manager buys stake in crypto ETP issuer", published: "2026-12-07T00:00:00Z" }, "d");
  assert.equal(dedupe([b, a])[0].published, "2023-02-08T00:00:00Z");
});

test("attachSource records the page's own date and language", async () => {
  const body = `<html><head><meta property="article:published_time" content="2023-02-08T09:00:00Z"></head><body><article><p>${"Die Bank will die Verwahrung von Kryptowerten nicht selbst aufbauen und setzt auf einen Partner mit Lizenz. ".repeat(8)}</p></article></body></html>`;
  const c = { url: "https://news.example/deal", title: "Deal", language: "en" };
  assert.equal(await attachSource(c, { fetchImpl: async () => new Response(body, { headers: { "content-type": "text/html" } }) }), true);
  assert.equal(c.page_published.slice(0, 10), "2023-02-08");
  assert.equal(c.language, "de");
  assert.equal(freshness(c, "2026-12-07").status, "stale");
});

test("collect on the fixtures: the 2023 link is out, the undated page is last and marked, German is detected", () => {
  const dir = mkdtempSync(joinPath(tmpdir(), "collect-"));
  const r = spawnSync(process.execPath, [new URL("../scripts/collect.mjs", import.meta.url).pathname, "--date", "2026-12-05", "--digest-dir", new URL("fixtures/items", import.meta.url).pathname, "--inbox-dir", dir, "--no-search", "--no-model", "--no-fetch", "--out", joinPath(dir, "c.json")], { encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  const { candidates, max_age_days } = JSON.parse(readFileSync(joinPath(dir, "c.json"), "utf8"));
  assert.equal(max_age_days, 7);
  assert.ok(!candidates.some((c) => /2023/.test(c.url)));
  assert.ok(candidates.every((c) => c.freshness.status !== "stale"));
  assert.equal(candidates.at(-1).freshness.status, "undated");
  assert.equal(candidates.find((c) => /Sparkassen prüfen/.test(c.title)).language, "de");
});

test("detectLanguage tells German from English and stays out of what it cannot call", () => {
  assert.equal(detectLanguage("Die BaFin hat der Bank die Lizenz für die Verwahrung von Kryptowerten erteilt."), "de");
  assert.equal(detectLanguage("The regulator has granted the bank a licence for the custody of crypto assets."), "en");
  assert.equal(detectLanguage("4 Minuten statt 4 Tage. Compliant. Bank-to-Bank. Das ist kein Crypto-Hype – das ist ein funktionierender Prototyp."), "de");
  assert.equal(detectLanguage("MiCA CASP"), null);
});

test("an idea must be written in the language of its news", () => {
  const doc = sample();
  assert.equal(doc.ideas[0].language, "en");
  doc.ideas[0].language = "de";
  assert.ok(validateIdeas(doc).some((p) => /marked de but the draft reads as en/.test(p)));
  assert.ok(checkGrounding(doc, sampleCandidates).some((p) => /written in de, but its news is in en/.test(p)));
  delete doc.ideas[0].language;
  assert.ok(validateIdeas(doc).some((p) => /language must be/.test(p)));
});

test("grounding reports a source that is stale or has no date", () => {
  const doc = sample();
  const c = structuredClone(sampleCandidates);
  const hit = c.find((x) => x.links.some((l) => doc.ideas[0].source_urls.map(normalizeUrl).includes(l)));
  hit.freshness = { status: "stale", published: "2023-02-08" };
  assert.ok(checkGrounding(doc, c).some((p) => /source is from 2023-02-08, not news/.test(p)));
  hit.freshness = { status: "undated", published: null };
  assert.ok(checkGrounding(doc, c).some((p) => /no date anywhere/.test(p)));
});

// ── 10 Dec 2026: mix, and German stories with an English piece ───────────────

test("language: the headline and the feed decide, not the digest's English summary", () => {
  const de = makeItem({ url: "https://x.de/1", title: "BaFin erteilt der Bank die Lizenz für die Verwahrung von Kryptowerten", summary: "The regulator has granted the bank a licence for the custody of crypto assets and it will start with the service in the first quarter.", language: "de" }, "digest");
  assert.equal(de.language, "de");
  // Too short to call from the headline: the feed's label is next.
  assert.equal(makeItem({ url: "https://x.de/2", title: "DZ Bank: MiCA-Lizenz", summary: "The bank has received its licence and will offer the service to the cooperative banks in the network.", language: "de" }, "digest").language, "de");
  assert.equal(makeItem({ url: "https://x.com/3", title: "MiCA CASP", summary: "The regulator has granted the bank a licence for the custody of crypto assets." }, "digest").language, "en");
});

test("classify: region and lens by whole words", () => {
  const c = (title) => classify(makeItem({ url: "https://x.com/" + title.length, title }, "d"), cfg);
  assert.deepEqual(c("BaFin erteilt Sparkassen neue Auflagen zur Kryptoverwahrung"), { region: "de", lens: "regulation" });
  assert.deepEqual(c("Société Générale launches euro stablecoin on a second chain"), { region: "europe", lens: "peers" });
  assert.deepEqual(c("Euro stablecoin volume hits record as issuance doubles in the EU"), { region: "europe", lens: "market" });
  // "eu" in "neue", "ing" in "trading": no hit.
  assert.equal(c("Neue trading app in Singapore").region, "global");
});

test("balance: Germany and regulation give way to near-equal alternatives, never to filler", () => {
  const it = (score, region, lens) => ({ score, region, lens });
  const day = [it(9, "de", "regulation"), it(8.8, "de", "regulation"), it(8.5, "de", "regulation"), it(8, "de", "regulation"), it(7, "europe", "market"), it(6.5, "europe", "peers"), it(2, "global", "practice")];
  const picked = balance(day, 4, { germany: 0.5, regulation: 0.5 });
  assert.deepEqual(picked.map((x) => x.score), [9, 8.8, 7, 6.5]);
  // The alternatives are far weaker: the list stays as scored.
  const thin = [it(9, "de", "regulation"), it(8.8, "de", "regulation"), it(8.5, "de", "regulation"), it(2, "europe", "market")];
  assert.deepEqual(balance(thin, 3, { germany: 0.5, regulation: 0.5 }).map((x) => x.score), [9, 8.8, 8.5]);
  assert.deepEqual(balance(day, 3, {}).map((x) => x.score), [9, 8.8, 8.5]);
});

test("English piece for a German story: found only at a listed outlet and only when the model says same event", async () => {
  const german = () => makeItem({ url: "https://handelsblatt.example/dz", title: "DZ Bank erhält die MiCA-Lizenz der BaFin für die Verwahrung von Kryptowerten", source: "Handelsblatt", language: "de" }, "digest");
  const now = new Date("2026-12-10T07:00:00Z");
  const calls = [];
  const fake = (pick) => async (url, init) => {
    const body = JSON.parse(init.body);
    calls.push(url);
    if (url.includes("serper")) {
      assert.equal(body.q, "DZ Bank BaFin MiCA licence crypto custody");
      return new Response(JSON.stringify({ news: [
        { link: "https://cryptoblog.example/dz", title: "DZ Bank gets MiCA licence", snippet: "The bank has the licence.", source: "Blog", date: "1 day ago" },
        { link: "https://www.reuters.com/business/dz-bank-mica", title: "DZ Bank wins MiCA licence for crypto custody", snippet: "Germany's DZ Bank said it has received the licence from BaFin.", source: "Reuters", date: "1 day ago" },
        { link: "https://www.reuters.com/old", title: "DZ Bank plans crypto custody", snippet: "The bank said it will apply.", source: "Reuters", date: "3 weeks ago" },
      ] }));
    }
    const prompt = body.messages[0].content;
    const answer = /search query/.test(prompt) ? { query: "DZ Bank BaFin MiCA licence crypto custody" } : { i: pick };
    if (!/search query/.test(prompt)) assert.ok(!/cryptoblog|plans crypto custody/.test(prompt), "only listed outlets, only this week");
    return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(answer) } }] }));
  };
  const opts = (pick) => ({ serperKey: "k", outlets: cfg.english_outlets, model: { baseUrl: "http://litellm" }, now, fetchImpl: fake(pick) });

  const c = german();
  const en = await findEnglishSource(c, opts(0));
  assert.equal(en.url, "https://reuters.com/business/dz-bank-mica");
  const undo = useEnglishSource(c, en);
  assert.equal(c.url, en.url);
  assert.equal(c.links[0], en.url);
  assert.ok(c.links.includes("https://handelsblatt.example/dz"));
  assert.equal(c.english_source.german_title, "DZ Bank erhält die MiCA-Lizenz der BaFin für die Verwahrung von Kryptowerten");
  undo("could not be read");
  assert.equal(c.url, "https://handelsblatt.example/dz");
  assert.equal(c.language, "de");
  assert.equal(c.english_source, undefined);

  // The model sees no same event, or there is no model or no key: the story stays German.
  assert.equal(await findEnglishSource(german(), opts(null)), null);
  assert.equal(await findEnglishSource(german(), { ...opts(0), model: {} }), null);
  assert.equal(await findEnglishSource(german(), { ...opts(0), serperKey: "" }), null);
});
