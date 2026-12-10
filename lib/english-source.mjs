/**
 * A German story that a serious English outlet also covers is written about in
 * English, from that English piece (Jan, 10 Dec 2026: "if the referenced news
 * piece is in German, the post should be German as well, or look for an
 * English piece of a serious outlet").
 *
 *   1. local model: an English search query for the German headline
 *   2. Serper news, last week, kept only if the host is in
 *      config/pillars.json → english_outlets
 *   3. local model: which hit, if any, reports the same event
 *
 * Any step that fails means "no English piece": the candidate stays German
 * and gets a German post. Costs one Serper credit per German top candidate.
 */

import { askLocal } from "./local-model.mjs";
import { detectLanguage } from "./language.mjs";
import { normalizeUrl, parseRelative } from "./items.mjs";

const hostOf = (url) => {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return "";
  }
};

export async function findEnglishSource(c, { serperKey, outlets = [], model = {}, maxAgeDays = 7, now = new Date(), fetchImpl = fetch } = {}) {
  if (!serperKey || !outlets.length) return null;
  const story = `${c.title}${c.summary ? ` — ${c.summary.slice(0, 400)}` : ""}`;
  const q = await askLocal(
    `A German news headline, with a summary:\n${story}\n\nWrite the search query an English-speaking journalist would type into a news search to find English coverage of exactly this event: 4 to 8 words, the names of the institutions and companies involved plus the key noun, no quotation marks, no site: operators.\nAnswer ONLY with JSON: {"query":"…"}`,
    { ...model, fetchImpl },
  );
  const query = String(q?.query || "").replace(/["\n]/g, " ").trim().slice(0, 120);
  if (query.length < 8) return null;

  let news;
  try {
    const res = await fetchImpl("https://google.serper.dev/news", {
      method: "POST",
      headers: { "X-API-KEY": serperKey, "Content-Type": "application/json" },
      body: JSON.stringify({ q: query, tbs: "qdr:w", num: 20, hl: "en", gl: "gb" }),
      signal: AbortSignal.timeout(20_000),
    });
    if (!res.ok) return null;
    news = (await res.json()).news || [];
  } catch {
    return null;
  }
  const cutoff = now.getTime() - maxAgeDays * 86400_000;
  const hits = news
    .map((n) => ({ url: normalizeUrl(n.link), title: String(n.title || ""), snippet: String(n.snippet || ""), source: n.source || hostOf(n.link), published: parseRelative(n.date, now) }))
    .filter((h) => outlets.some((d) => hostOf(h.url) === d || hostOf(h.url).endsWith(`.${d}`)))
    .filter((h) => detectLanguage(`${h.title} ${h.snippet}`) !== "de")
    .filter((h) => !h.published || new Date(h.published).getTime() >= cutoff)
    .slice(0, 6);
  if (!hits.length) return null;

  const pick = await askLocal(
    `A German news story:\n${story}\n\nEnglish headlines:\n${hits.map((h, i) => `${i}. ${h.title} — ${h.snippet.slice(0, 200)} (${h.source})`).join("\n")}\n\nWhich headline reports the SAME event as the German story (same institutions, same decision, deal or figures)? A piece on the same topic about another event does not count. If none does, answer null.\nAnswer ONLY with JSON: {"i": <number or null>}`,
    { ...model, fetchImpl },
  );
  const i = pick?.i;
  if (!Number.isInteger(i) || i < 0 || i >= hits.length) return null;
  return { ...hits[i], query };
}

/** Make the English piece the candidate's article. `undo` puts the German one back. */
export function useEnglishSource(c, en) {
  const before = { url: c.url, title: c.title, links: [...c.links], sources: [...c.sources], language: c.language };
  c.english_source = { url: en.url, title: en.title, outlet: en.source, found_with: en.query, german_url: before.url, german_title: before.title };
  c.url = en.url;
  c.title = en.title;
  c.links = [en.url, ...before.links.filter((l) => l !== en.url)];
  if (en.source && !c.sources.includes(en.source)) c.sources = [en.source, ...c.sources];
  return function undo(reason) {
    Object.assign(c, before);
    delete c.english_source;
    for (const k of ["article_text", "article_error", "primary_url", "primary_text", "primary_error", "page_published"]) delete c[k];
    c.english_tried = reason;
  };
}
