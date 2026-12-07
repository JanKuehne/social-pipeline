/**
 * Source grounding: does what the Claude step wrote trace back to what the
 * candidates say? Three checks per idea, none of which needs a model:
 *
 *   1. every `source_urls` entry is a link of a candidate (no made-up sources)
 *   2. every `facts[].quote` is a verbatim passage of those candidates
 *   3. every figure in the draft, and on its visual, occurs in those candidates
 *      (rounding allowed)
 *
 * Two more, on the same data: a source that is old or has no date at all is
 * reported, and so is an idea written in another language than its news.
 *
 * The `[JAN: …]` line is skipped: that is Jan's part, not the source's. The
 * checks catch invented or mangled figures and sources. They cannot catch a
 * wrong claim made without a number, and they cannot tell whether the
 * candidate summary itself (written by a local model) is right.
 */

import { normalizeUrl } from "./items.mjs";
import { visualText } from "./visuals.mjs";

const WORDS = { two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12 };

const flat = (s) =>
  String(s ?? "")
    .toLowerCase()
    .replace(/[‘’‚′]/g, "'")
    .replace(/[“”„″]/g, '"')
    .replace(/[‐-―]/g, "-")
    .replace(/\s+/g, " ")
    .trim();

/** Figures in a text: digits ("95.03", "1,5", "79bn" → 79) and the words two…twelve. */
export function figures(text) {
  const out = [];
  const t = flat(text).replace(/(\d),(\d{3})\b/g, "$1$2"); // 8,595 → 8595
  for (const m of t.matchAll(/\d+(?:[.,]\d+)?/g)) out.push(Number(m[0].replace(",", ".")));
  for (const m of t.matchAll(/\b[a-z]+\b/g)) if (WORDS[m[0]]) out.push(WORDS[m[0]]);
  return out;
}

/** A draft figure is covered when the source has it, or has a figure that rounds to it. */
const covered = (n, source) => source.some((s) => s === n || (Number.isInteger(n) && Math.round(s) === n));

const withoutJan = (draft) => String(draft || "").replace(/^.*\[JAN:.*$/gm, "");

/** Problems as strings; empty when every idea is grounded in its candidates. */
export function checkGrounding(doc, candidates) {
  const problems = [];
  const byLink = new Map();
  for (const c of candidates || []) for (const l of c.links || [c.url]) byLink.set(normalizeUrl(l), c);

  (doc?.ideas || []).forEach((idea, n) => {
    const at = `idea ${idea.rank ?? n + 1}`;
    const urls = (idea.source_urls || []).map(normalizeUrl);
    if (!urls.length) problems.push(`${at}: no source_urls`);
    const unknown = urls.filter((u) => !byLink.has(u));
    if (unknown.length) problems.push(`${at}: source not among the candidates: ${unknown.join(", ")}`);

    const sources = [...new Set(urls.map((u) => byLink.get(u)).filter(Boolean))];
    const text = flat(sources.map((c) => `${c.title} ${c.summary || ""} ${c.why_it_matters || ""} ${c.article_text || ""} ${c.primary_text || ""}`).join(" \n "));
    if (!sources.length) return;

    // The gate in collect.mjs should make these impossible; if one shows up,
    // Jan hears about it instead of posting on a 2023 story.
    for (const c of sources) {
      const f = c.freshness;
      if (f?.status === "stale") problems.push(`${at}: source is from ${f.published}, not news: ${c.title.slice(0, 60)}`);
      else if (f?.status === "undated") problems.push(`${at}: source has no date anywhere, check it is new: ${c.title.slice(0, 60)}`);
    }
    const main = byLink.get(urls[0]);
    if (idea.language && main?.language && idea.language !== main.language)
      problems.push(`${at}: written in ${idea.language}, but its news is in ${main.language}`);

    const facts = Array.isArray(idea.facts) ? idea.facts : [];
    if (!facts.length) problems.push(`${at}: no facts listed, the draft cannot be traced`);
    for (const f of facts) {
      const q = flat(f?.quote);
      if (!q || !text.includes(q)) problems.push(`${at}: quote not found in the source: "${String(f?.quote || "").slice(0, 80)}"`);
    }

    const have = figures(text);
    const loose = [...new Set(figures(withoutJan(idea.draft)))].filter((x) => !covered(x, have));
    if (loose.length) problems.push(`${at}: figure(s) in the draft not in the source: ${loose.join(", ")}`);

    // A wrong number on an image travels further than one in the text.
    const looseVisual = [...new Set(figures(visualText(idea.visual)))].filter((x) => !covered(x, have));
    if (looseVisual.length) problems.push(`${at}: figure(s) on the visual not in the source: ${looseVisual.join(", ")}`);
  });
  return problems;
}
