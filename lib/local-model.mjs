/**
 * Scoring through the Studio's LiteLLM proxy (OpenAI-compatible), alias
 * `local-worker`. Returns null for every item it could not score, and the
 * caller keeps the heuristic score for those: a dead proxy slows nothing down.
 */

const PROMPT = (pillars, batch) => `You rate news items as occasions for LinkedIn posts by a crypto banker (sales to banks, Europe/DACH).
Goal of the posts: credibility with banks and financial institutions, not virality.

Content pillars:
${Object.entries(pillars).map(([k, p]) => `${k}: ${p.name}: ${p.about}`).join("\n")}

Rate each item 0 to 10: how well can it be turned into an original, well-founded thesis for bank decision makers?
High: regulation (MiCA, stablecoins, BaFin/ESMA/EBA/ECB), banks entering or leaving crypto, market-structure shifts in Europe.
Low: price moves, memecoins, pure product PR, US politics without a European angle.

Answer ONLY with JSON: {"scores":[{"i":<number>,"score":<0-10>,"pillar":"1"|"2"|"3"|null,"reason":"<max 12 words>"}]}

Items:
${batch.map((it, i) => `${i}. ${it.title}${it.summary ? ` — ${it.summary.slice(0, 300)}` : ""}`).join("\n")}`;

export async function scoreWithLocalModel(items, pillars, { baseUrl, apiKey, model = "local-worker", batchSize = 10, fetchImpl = fetch } = {}) {
  const out = new Array(items.length).fill(null);
  if (!baseUrl) return { scores: out, error: "LITELLM_BASE_URL not set" };
  let error = null;
  for (let start = 0; start < items.length; start += batchSize) {
    const batch = items.slice(start, start + batchSize);
    try {
      const res = await fetchImpl(`${baseUrl.replace(/\/$/, "")}/v1/chat/completions`, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}) },
        body: JSON.stringify({
          model,
          temperature: 0,
          response_format: { type: "json_object" },
          messages: [{ role: "user", content: PROMPT(pillars, batch) }],
        }),
        signal: AbortSignal.timeout(120_000),
      });
      if (!res.ok) throw new Error(`LiteLLM ${res.status}: ${(await res.text()).slice(0, 160)}`);
      const data = await res.json();
      const text = data.choices?.[0]?.message?.content || "";
      const json = JSON.parse(text.slice(text.indexOf("{"), text.lastIndexOf("}") + 1));
      for (const s of json.scores || []) {
        const i = Number(s.i);
        if (!Number.isInteger(i) || i < 0 || i >= batch.length) continue;
        const score = Math.max(0, Math.min(10, Number(s.score)));
        if (Number.isNaN(score)) continue;
        out[start + i] = {
          score,
          pillar: ["1", "2", "3"].includes(String(s.pillar)) ? String(s.pillar) : null,
          reason: String(s.reason || "").slice(0, 120),
        };
      }
    } catch (err) {
      error = err.message;
    }
  }
  return { scores: out, error };
}
