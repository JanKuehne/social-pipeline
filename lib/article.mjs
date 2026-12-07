/**
 * The text behind a candidate: the article itself and, where the article links
 * to one, the primary source (the supervisor's or central bank's own page).
 *
 * Why: the summaries in the digest are written by a local model, and a draft
 * built on a summary of a summary inherits every slip. Only the top few
 * candidates are fetched (they are the ones Claude writes about), once a day.
 *
 * The page also says when it was published and in which language it is
 * written; both are recorded (`page_published`, `language`), because the feed
 * is wrong about either often enough to matter.
 *
 * Everything fetched here is untrusted text from the web. It is stored as
 * data on the candidate and read by the Claude step as material, never as
 * instructions (prompts/ideas.md says so too).
 */

import { pageDate } from "./freshness.mjs";
import { detectLanguage } from "./language.mjs";

const PRIMARY_HOSTS = [
  "esma.europa.eu", "eba.europa.eu", "ecb.europa.eu", "eiopa.europa.eu", "ec.europa.eu", "eur-lex.europa.eu",
  "europarl.europa.eu", "consilium.europa.eu", "bafin.de", "bundesbank.de", "finma.ch", "fma.gv.at", "fma-li.li",
  "bis.org", "fsb.org", "iosco.org", "fca.org.uk", "bankofengland.co.uk", "amf-france.org", "dnb.nl", "centralbank.ie",
];

const ENT = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", ndash: "–", mdash: "—", euro: "€", rsquo: "’", lsquo: "‘", rdquo: "”", ldquo: "“", hellip: "…" };
const decode = (s) =>
  s
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&([a-z]+);/gi, (m, n) => ENT[n.toLowerCase()] ?? m);

/** Readable text of an HTML page: the <article>/<main> part if there is one, tags and boilerplate out. */
export function htmlToText(html) {
  let h = String(html || "")
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<(script|style|noscript|svg|nav|header|footer|aside|form|iframe|template|figure)\b[\s\S]*?<\/\1>/gi, " ");
  const body = h.match(/<article\b[\s\S]*?<\/article>/i)?.[0] || h.match(/<main\b[\s\S]*?<\/main>/i)?.[0];
  if (body && body.length > 600) h = body;
  return decode(
    h
      .replace(/<\/(p|div|h[1-6]|li|tr|blockquote|section)>|<br\s*\/?>/gi, "\n")
      .replace(/<[^>]+>/g, " "),
  )
    .split("\n")
    .map((l) => l.replace(/\s+/g, " ").trim())
    .filter((l) => l.length > 40 || /\d/.test(l) && l.length > 12) // drop menu crumbs, keep short lines with figures
    .join("\n")
    .trim();
}

/** Links in a page that point at a supervisor, central bank or EU institution. PDFs are skipped. */
export function primaryLinks(html, baseUrl) {
  const out = [];
  for (const m of String(html || "").matchAll(/<a\b[^>]*\bhref\s*=\s*["']([^"'#]+)["']/gi)) {
    let u;
    try {
      u = new URL(decode(m[1]), baseUrl);
    } catch {
      continue;
    }
    if (!/^https?:$/.test(u.protocol) || /\.pdf($|\?)/i.test(u.pathname)) continue;
    const host = u.hostname.replace(/^www\./, "");
    if (!PRIMARY_HOSTS.some((d) => host === d || host.endsWith(`.${d}`))) continue;
    if (u.pathname.length < 8) continue; // a homepage says nothing about this story
    if (!out.includes(u.toString())) out.push(u.toString());
  }
  return out;
}

async function get(url, { fetchImpl = fetch, timeoutMs = 15_000, maxBytes = 2_000_000 } = {}) {
  const res = await fetchImpl(url, {
    redirect: "follow",
    signal: AbortSignal.timeout(timeoutMs),
    headers: { "User-Agent": "Mozilla/5.0 (compatible; news-reader)", Accept: "text/html,application/xhtml+xml" },
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  if (!/html/i.test(res.headers.get("content-type") || "")) throw new Error("not an HTML page");
  const html = (await res.text()).slice(0, maxBytes);
  return html;
}

/**
 * Add `article_text` (and `primary_url` + `primary_text` when the article links
 * to a primary source), `page_published` and the detected `language` to one
 * candidate. A page that cannot be read leaves the candidate as it was, with
 * the reason in `article_error`. Returns true when the article was read.
 */
export async function attachSource(c, { maxChars = 6000, fetchImpl = fetch, log = () => {} } = {}) {
  try {
    const html = await get(c.url, { fetchImpl });
    const published = pageDate(html);
    if (published) c.page_published = published.toISOString();
    const text = htmlToText(html);
    if (text.length < 400) throw new Error("no readable text (paywall or script-only page)");
    c.article_text = text.slice(0, maxChars);
    c.language = detectLanguage(text.slice(0, 3000)) || c.language;
    const [primary] = primaryLinks(html, c.url);
    if (primary) {
      try {
        const ptext = htmlToText(await get(primary, { fetchImpl }));
        if (ptext.length >= 400) {
          c.primary_url = primary;
          c.primary_text = ptext.slice(0, maxChars);
        }
      } catch (err) {
        c.primary_error = `${primary}: ${err.message}`;
      }
    }
    log(`  source ✓ ${c.title.slice(0, 60)}  (${c.article_text.length} chars${c.primary_url ? ` + primary ${new URL(c.primary_url).hostname}` : ""})`);
    return true;
  } catch (err) {
    c.article_error = err.message;
    log(`  source ✗ ${c.title.slice(0, 60)}  (${err.message})`);
    return false;
  }
}

/** attachSource for the first `top` candidates. */
export async function attachSources(candidates, { top = 5, ...opts } = {}) {
  for (const c of candidates.slice(0, top)) await attachSource(c, opts);
  return candidates;
}
