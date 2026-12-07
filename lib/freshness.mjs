/**
 * Is this story actually new? A hard gate, not a score.
 *
 * Why it exists: on the first live run two ideas rested on a 2023 story. A
 * feed re-listed an old article, the item came in with no usable date, and
 * the scorer only ever subtracted a few points for age. A story is now let
 * through only on a date we can point at, and the oldest date we know wins:
 *
 *   feed     the `published` the digest, inbox or search gave us
 *   url      a date in the link itself (/2023/05/17/…)
 *   page     what the article says about itself (meta tags, JSON-LD, <time>)
 *
 * Older than MAX_AGE_DAYS on any of them → dropped. No date at all → kept,
 * marked `undated`, and the Claude step may not build an idea on it.
 */

export const DEFAULT_MAX_AGE_DAYS = 7;

const valid = (d) => d instanceof Date && !isNaN(d) && d.getUTCFullYear() >= 2009 && d.getTime() < Date.now() + 2 * 86400_000;
const toDate = (s) => {
  if (!s) return null;
  const d = new Date(String(s).trim());
  return valid(d) ? d : null;
};

/** A date written into a link: /2023/05/17/, /2023/05/, 2023-05-17 or 20230517 in the path. */
export function urlDate(url) {
  let path;
  try {
    path = new URL(url).pathname;
  } catch {
    return null;
  }
  const m =
    path.match(/(?:^|[/_-])(20\d{2})[/-](0[1-9]|1[0-2])[/-](0[1-9]|[12]\d|3[01])(?=[/_.-]|$)/) ||
    path.match(/(?:^|[/_-])(20\d{2})(0[1-9]|1[0-2])(0[1-9]|[12]\d|3[01])(?=[/_.-]|$)/) ||
    path.match(/(?:^|\/)(20\d{2})\/(0[1-9]|1[0-2])(?=\/)/);
  if (!m) return null;
  // A month without a day counts as its last day: only clearly old links are caught.
  const d = m[3] ? new Date(Date.UTC(+m[1], +m[2] - 1, +m[3])) : new Date(Date.UTC(+m[1], +m[2], 0));
  return valid(d) ? d : null;
}

const META = [
  /<meta[^>]+(?:property|name|itemprop)\s*=\s*["'](?:article:published_time|og:article:published_time|datePublished|date|pubdate|publishdate|publish-date|parsely-pub-date|sailthru\.date|dc\.date(?:\.issued)?|dcterms\.(?:created|issued)|cXenseParse:recs:publishtime)["'][^>]*?content\s*=\s*["']([^"']+)["']/i,
  /<meta[^>]+content\s*=\s*["']([^"']+)["'][^>]*?(?:property|name|itemprop)\s*=\s*["'](?:article:published_time|datePublished|date|pubdate|parsely-pub-date|dc\.date(?:\.issued)?)["']/i,
  /"datePublished"\s*:\s*"([^"]+)"/i,
  /<time[^>]+datetime\s*=\s*["']([^"']+)["']/i,
];

/** The publication date an article page states about itself, or null. */
export function pageDate(html) {
  const h = String(html || "");
  for (const re of META) {
    const d = toDate(h.match(re)?.[1]);
    if (d) return d;
  }
  return null;
}

/**
 * { status: "fresh"|"stale"|"undated", published, basis, age_days }
 * `published` is the oldest date known for the item, `basis` says where it
 * came from. `today` is the run date (YYYY-MM-DD).
 */
export function freshness(item, today, maxAgeDays = DEFAULT_MAX_AGE_DAYS) {
  const known = [];
  const add = (d, basis) => d && known.push({ d, basis });
  add(toDate(item.published), "feed");
  add(toDate(item.page_published), "page");
  for (const l of item.links || [item.url]) add(urlDate(l), "url");
  if (!known.length) return { status: "undated", published: null, basis: null, age_days: null };
  const oldest = known.reduce((a, b) => (b.d < a.d ? b : a));
  const end = new Date(`${today}T23:59:59Z`);
  const age = Math.max(0, Math.floor((end - oldest.d) / 86400_000));
  return {
    status: age > maxAgeDays ? "stale" : "fresh",
    published: oldest.d.toISOString().slice(0, 10),
    basis: oldest.basis,
    age_days: age,
  };
}
