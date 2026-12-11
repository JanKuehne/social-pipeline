/**
 * The content inbox: read the sources, normalise them to one item shape,
 * merge duplicates, and pre-score them without any model.
 *
 * Item shape (everything downstream reads only this):
 *   { id, title, summary, url, sources: [name], links: [url], published,
 *     language, digest_kept, digest_topic, why_it_matters, origin }
 *
 * Sources:
 *   digest  ~/llm-stack/jobs/state/items/YYYY-MM-DD.jsonl, written daily 06:30
 *           by the Mac Studio news digest. Same file the prospecting app imports
 *           (scripts/import-news-digest.mjs there), so both see the same news.
 *   serper  a handful of topic queries (config/pillars.json → topic_queries)
 *           against serper.dev's Google News endpoint, same request shape as the
 *           app's lib/news-search.mjs. ~5 credits a day. Off without SERPER_DEV_KEY.
 *   inbox   any other feed drops YYYY-MM-DD.jsonl into inbox/<source>/ in the
 *           digest's line format (link, title, summary or one_line, source,
 *           published, language). The slot for the YouTube/podcast bookmarks
 *           (Hermes, in progress) and X bookmarks: nothing to change here
 *           when they arrive. INBOX_DIR overrides the location.
 */

import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { detectLanguage } from "./language.mjs";

// ── Normalising ───────────────────────────────────────────────────────────────

const TRACKING = /^(utm_|fbclid|gclid|mc_|ref$|ref_src$|cmpid$|ocid$)/i;

export function normalizeUrl(raw) {
  try {
    const u = new URL(raw);
    u.hash = "";
    for (const k of [...u.searchParams.keys()]) if (TRACKING.test(k)) u.searchParams.delete(k);
    u.hostname = u.hostname.replace(/^www\./, "");
    return u.toString().replace(/\/$/, "");
  } catch {
    return String(raw || "").trim();
  }
}

const STOP = new Set(
  "the a an and or of to in on for with at by from as is are be its it this that new says will after over into than more about der die das und oder von zu im in auf für mit bei aus als ist sind ein eine einen dem den des sich nach über neue neuen".split(" "),
);

export function titleTokens(title) {
  return new Set(
    String(title || "")
      .toLowerCase()
      .normalize("NFKD")
      .replace(/[̀-ͯ]/g, "")
      .replace(/[^a-z0-9 ]+/g, " ")
      .split(/\s+/)
      .filter((w) => w.length > 2 && !STOP.has(w)),
  );
}

export function jaccard(a, b) {
  if (!a.size || !b.size) return 0;
  let both = 0;
  for (const w of a) if (b.has(w)) both++;
  return both / (a.size + b.size - both);
}

const hostOf = (url) => {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return "";
  }
};

export function makeItem(raw, origin) {
  const url = normalizeUrl(raw.url);
  return {
    id: createHash("sha1").update(url).digest("hex").slice(0, 10),
    title: String(raw.title || "").trim(),
    summary: raw.summary ? String(raw.summary).trim().slice(0, 1200) : null,
    url,
    sources: [raw.source || hostOf(url)].filter(Boolean),
    links: [url],
    published: raw.published || null,
    // The outlet's own headline decides, then the feed's label. The summary
    // comes last: in the digest a local model writes it, in English, also for
    // German articles, and it used to turn German news into "en".
    language: detectLanguage(raw.title) || (["de", "en"].includes(raw.language) ? raw.language : null) || detectLanguage(raw.summary) || "en",
    digest_kept: !!raw.kept,
    digest_topic: raw.topic || null,
    why_it_matters: raw.why_it_matters || null,
    origin,
  };
}

/**
 * Merge items that are the same story: same url, or titles that share most of
 * their words. The merged item keeps the longest summary and every source:
 * a story several outlets carry is a bigger story, and the scorer counts them.
 */
export function dedupe(items, threshold = 0.5) {
  const out = [];
  for (const it of items) {
    const tok = titleTokens(it.title);
    const twin = out.find((o) => o.links.includes(it.url) || jaccard(o._tok, tok) >= threshold);
    if (!twin) {
      out.push({ ...it, _tok: tok });
      continue;
    }
    for (const s of it.sources) if (!twin.sources.includes(s)) twin.sources.push(s);
    for (const l of it.links) if (!twin.links.includes(l)) twin.links.push(l);
    if ((it.summary || "").length > (twin.summary || "").length) twin.summary = it.summary;
    twin.digest_kept ||= it.digest_kept;
    twin.why_it_matters ||= it.why_it_matters;
    twin.digest_topic ||= it.digest_topic;
    // The story is as old as its first appearance: a fresh re-listing of an old
    // article must not make it look new.
    if (it.published && (!twin.published || it.published < twin.published)) twin.published = it.published;
  }
  return out.map(({ _tok, ...it }) => it);
}

// ── Heuristic score (no model) ────────────────────────────────────────────────

const has = (text, words) => words.filter((w) => text.includes(w));

// Whole words only: "eu" must not hit "neue", "ing" not "trading".
const wordRe = new Map();
const hasWord = (text, words) =>
  (words || []).filter((w) => {
    if (!wordRe.has(w)) wordRe.set(w, new RegExp(`(?<![a-zäöüß0-9])${w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![a-zäöüß0-9])`));
    return wordRe.get(w).test(text);
  });

/**
 * Where a story plays and what kind of story it is (config/pillars.json → mix):
 *   region  "de" | "europe" | "global"
 *   lens    "regulation" | "market" | "peers" | "practice"
 * Jan, 10 Dec 2026: the ideas leaned towards regulation and Germany; he wants
 * more Europe, more market, more peers. This is what `balance` counts.
 */
export function classify(item, cfg) {
  const mix = cfg.mix || {};
  const text = `${item.title} ${item.summary || ""}`.toLowerCase();
  const region = hasWord(text, mix.germany).length ? "de" : hasWord(text, mix.europe).length ? "europe" : "global";
  const n = { regulation: has(text, mix.regulation || []).length, market: hasWord(text, mix.market).length, peers: hasWord(text, mix.peers).length };
  // On a tie the rarer kind wins: a peer's move that involves a licence is a peer story.
  const lens = n.peers && n.peers >= n.regulation ? "peers" : n.market && n.market >= n.regulation ? "market" : n.regulation ? "regulation" : n.peers ? "peers" : n.market ? "market" : "practice";
  return { region, lens };
}

/**
 * The first `n` of a list ranked by score, with a ceiling on how much of it
 * one region or one lens may take (maxShare, e.g. { germany: 0.5 }). A story
 * over the ceiling gives way to the next one under it, but only to one that
 * is nearly as good (`near` of its score): balance never promotes filler, and
 * on a day that really is all BaFin the list is all BaFin.
 * `taken` are picks already made, which count towards the ceilings.
 */
export function balance(ranked, n, maxShare = {}, { taken = [], near = 0.6 } = {}) {
  const picks = [];
  const pool = ranked.filter((it) => !taken.includes(it));
  const over = (it) => {
    const all = [...taken, ...picks];
    const total = taken.length + n;
    const full = (share, test) => share != null && test(it) && all.filter(test).length >= Math.ceil(total * share);
    return full(maxShare.germany, (x) => x.region === "de") || full(maxShare.regulation, (x) => x.lens === "regulation");
  };
  while (picks.length < n && pool.length) {
    let k = 0;
    if (over(pool[0])) {
      const alt = pool.findIndex((it) => !over(it) && it.score >= pool[0].score * near);
      if (alt > 0) k = alt;
    }
    picks.push(...pool.splice(k, 1));
  }
  return picks;
}

/**
 * 0–10 plus a pillar guess. It is the floor the local model improves on and
 * the whole score when LiteLLM is not reachable. It rewards what the brief
 * asks for: a regulatory or bank angle, a European market, a market or peer story, a story more
 * than one outlet carries. It never decides alone what gets written about;
 * Claude picks from the top of this list.
 */
export function heuristicScore(item, cfg, now = new Date()) {
  const text = `${item.title} ${item.summary || ""} ${item.why_it_matters || ""}`.toLowerCase();
  if (has(text, cfg.drop).length) return { score: 0, pillar: null, reason: "drop-list" };

  const hits = Object.fromEntries(
    Object.entries(cfg.pillars).map(([k, p]) => [k, has(text, p.keywords).length]),
  );
  // Pillar 3 only when a personal station is named; otherwise the stronger of 1 and 2.
  const pillar = hits["3"] ? "3" : hits["1"] >= hits["2"] && hits["1"] ? "1" : hits["2"] ? "2" : null;

  let score = Math.min(4, (hits["1"] + hits["2"]) * 1.2);
  if (hits["1"] && hits["2"]) score += 1.5; // regulation x banks is the sweet spot
  // Europe counts, and Germany is part of it: no extra point for being German
  // (that point is what made the list German). Market and peer stories get the
  // same weight a second pillar word would give.
  const { region, lens } = classify(item, cfg);
  if (region !== "global") score += 1;
  if (lens === "market" || lens === "peers") score += 1;
  if (item.digest_kept) score += 1.5;
  if (item.sources.length > 1) score += Math.min(1.5, (item.sources.length - 1) * 0.75);
  if (item.links.some((l) => cfg.boost.trusted_sources.some((d) => hostOf(l).endsWith(d)))) score += 0.5;
  if (item.published) {
    const ageDays = (now - new Date(item.published)) / 86400_000;
    // A week-old regulatory story is still postable; a month-old one is not news.
    if (ageDays > 4) score -= Math.min(2.5, (ageDays - 4) * 0.25);
  }
  score = Math.max(0, Math.min(10, Math.round(score * 10) / 10));
  const why = Object.entries(hits).filter(([, n]) => n).map(([k, n]) => `S${k}:${n}`).join(" ");
  return { score, pillar, reason: why || "no pillar keywords" };
}

// ── Sources ───────────────────────────────────────────────────────────────────

/** Digest items from the last `days` files up to and including `date`. */
export function readDigest(dir, date, days = 2, origin = "digest") {
  if (!existsSync(dir)) return { items: [], files: [] };
  const since = new Date(new Date(date).getTime() - (days - 1) * 86400_000).toISOString().slice(0, 10);
  const files = readdirSync(dir)
    .filter((f) => /^\d{4}-\d{2}-\d{2}.*\.jsonl$/.test(f) && f.slice(0, 10) >= since && f.slice(0, 10) <= date)
    .sort();
  const items = [];
  for (const f of files) {
    for (const line of readFileSync(join(dir, f), "utf8").split("\n")) {
      if (!line.trim()) continue;
      let r;
      try {
        r = JSON.parse(line);
      } catch {
        continue;
      }
      if (!r.link || !r.title) continue;
      items.push(
        makeItem(
          {
            url: r.link,
            title: r.title,
            summary: [r.one_line, r.summary].filter(Boolean).join(" — "),
            source: r.source,
            published: r.published,
            language: r.language,
            kept: r.kept,
            topic: r.topic,
            why_it_matters: r.why_it_matters,
          },
          origin,
        ),
      );
    }
  }
  return { items, files };
}

/** Topic queries against serper.dev (Google News, last 2 days). */
export async function searchTopics(queries, key, { fetchImpl = fetch } = {}) {
  const items = [];
  const errors = [];
  for (const q of queries) {
    try {
      const res = await fetchImpl("https://google.serper.dev/news", {
        method: "POST",
        headers: { "X-API-KEY": key, "Content-Type": "application/json" },
        body: JSON.stringify({ q: q.q, tbs: q.tbs || "qdr:d2", num: 10, hl: q.hl, gl: q.gl }),
      });
      if (!res.ok) throw new Error(`${res.status} ${(await res.text()).slice(0, 120)}`);
      const data = await res.json();
      for (const n of data.news || []) {
        items.push(
          makeItem(
            { url: n.link, title: n.title, summary: n.snippet, source: n.source, published: parseRelative(n.date), language: q.hl },
            "serper",
          ),
        );
      }
    } catch (err) {
      errors.push(`${q.q}: ${err.message}`);
    }
  }
  return { items, errors };
}

/** Serper prints "3 hours ago" / "vor 2 Tagen"; good enough to rank by. */
export function parseRelative(raw, now = new Date()) {
  if (!raw) return null;
  const m = String(raw).toLowerCase().match(/(\d+)\s*([a-zä]+)/);
  if (!m) {
    const d = new Date(raw);
    return isNaN(d) ? null : d.toISOString();
  }
  const n = +m[1];
  const unit = m[2];
  const ms = /^(min)/.test(unit) ? 60e3 : /^(h|hour|std|stunde)/.test(unit) ? 3600e3 : /^(d|day|tag)/.test(unit) ? 86400e3 : /^(w|woche)/.test(unit) ? 7 * 86400e3 : null;
  return ms ? new Date(now.getTime() - n * ms).toISOString() : null;
}

/** Items already turned into ideas in the last `days` days (state/ideas/*.json). */
export function recentlyUsed(ideasDir, date, days = 14) {
  if (!existsSync(ideasDir)) return { urls: new Set(), titles: [] };
  const since = new Date(new Date(date).getTime() - days * 86400_000).toISOString().slice(0, 10);
  const urls = new Set();
  const titles = [];
  for (const f of readdirSync(ideasDir).filter((f) => f.endsWith(".json") && f.slice(0, 10) >= since && f.slice(0, 10) < date)) {
    try {
      const ideas = JSON.parse(readFileSync(join(ideasDir, f), "utf8")).ideas || [];
      for (const i of ideas) {
        (i.source_urls || []).forEach((u) => urls.add(normalizeUrl(u)));
        if (i.news_title) titles.push(titleTokens(i.news_title));
      }
    } catch {
      /* a broken file only loses its exclusions */
    }
  }
  return { urls, titles };
}
