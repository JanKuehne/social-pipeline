/** Checks on what the Claude step wrote, and the Telegram rendering of it. */

const PILLAR = { 1: "Einordnung", 2: "Praxis", 3: "Persönlich" };

/** Problems with state/ideas/<date>.json, as strings; empty when it is usable. */
export function validateIdeas(doc) {
  const problems = [];
  const ideas = doc?.ideas;
  if (!Array.isArray(ideas) || !ideas.length) return ["no ideas array"];
  if (ideas.length !== 3) problems.push(`expected 3 ideas, got ${ideas.length}`);
  ideas.forEach((i, n) => {
    const at = `idea ${n + 1}`;
    for (const k of ["title", "question_for_jan", "draft"]) if (!String(i[k] || "").trim()) problems.push(`${at}: ${k} missing`);
    if (!Array.isArray(i.angles) || i.angles.length < 2) problems.push(`${at}: needs 2-3 angles`);
    if (/https?:\/\//.test(i.draft || "")) problems.push(`${at}: link inside the draft`);
    const len = (i.draft || "").length;
    if (len > 1800) problems.push(`${at}: draft ${len} chars (max ~1300)`);
  });
  return problems;
}

const esc = (s) => String(s ?? "").replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[c]);

/**
 * One Telegram message (HTML parse mode) per idea, plus a header. Each stays
 * under Telegram's 4096 limit: the draft is the long part and is capped.
 */
export function telegramMessages(doc) {
  const head = `🗞 <b>Post-Ideen ${esc(doc.date)}</b>\nBeantworte die Frage einer Idee in 1–2 Sätzen, dann auf dem Studio: <code>npm run finalize -- ${esc(doc.date)} &lt;nr&gt; "deine Antwort"</code>`;
  const msgs = [head];
  for (const i of [...doc.ideas].sort((a, b) => a.rank - b.rank)) {
    const angles = (i.angles || [])
      .map((a, k) => `${k + 1}. ${esc(a)}${k === i.recommended_angle ? " ←" : ""}`)
      .join("\n");
    const visual = i.visual?.type ? `${i.visual.type}${i.visual.text ? `: ${i.visual.text}` : ""}` : "";
    const body = [
      `<b>${i.rank} · ${esc(i.title)}</b> (S${esc(i.pillar)} ${PILLAR[i.pillar] || ""})`,
      `<i>${esc(i.news_title)}</i>`,
      "",
      angles,
      "",
      `❓ <b>${esc(i.question_for_jan)}</b>`,
      "",
      `<blockquote expandable>${esc(i.draft).slice(0, 2600)}</blockquote>`,
      visual ? `🖼 ${esc(visual)}` : "",
    ]
      .filter((l) => l !== null)
      .join("\n");
    msgs.push(body.slice(0, 4000));
  }
  return msgs;
}
