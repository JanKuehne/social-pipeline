/** Checks on what the Claude step wrote, and the Telegram rendering of it. */

const PILLAR = { 1: "Analysis", 2: "Practice", 3: "Personal" };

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
    if (len > 1500) problems.push(`${at}: draft ${len} chars (Jan's posts run 300-1100)`);
    if (/—/.test(i.draft || "")) problems.push(`${at}: em dash in the draft (Jan writes " - ")`);
    const slots = (i.draft || "").match(/\[JAN:/g)?.length || 0;
    if (slots !== 1) problems.push(`${at}: ${slots} [JAN: …] lines, expected exactly 1`);
  });
  return problems;
}

const esc = (s) => String(s ?? "").replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[c]);

/**
 * One Telegram message (HTML parse mode) per idea, plus a header. Each stays
 * under Telegram's 4096 limit: the draft is the long part and is capped.
 */
export function telegramMessages(doc) {
  const head = `🗞 <b>Post ideas ${esc(doc.date)}</b>
Answer one idea's question in 1–2 sentences, then on the Studio: <code>npm run finalize -- ${esc(doc.date)} &lt;no&gt; "your answer"</code>`;
  const msgs = [head];
  for (const i of [...doc.ideas].sort((a, b) => a.rank - b.rank)) {
    const angles = (i.angles || [])
      .map((a, k) => `${k + 1}. ${esc(a)}${k === i.recommended_angle ? " ←" : ""}`)
      .join("\n");
    const visual = i.visual?.type ? `${i.visual.type}${i.visual.text ? `: ${i.visual.text}` : ""}` : "";
    const body = [
      `<b>${i.rank} · ${esc(i.title)}</b> (P${esc(i.pillar)} ${PILLAR[i.pillar] || ""})`,
      `<i>${esc(i.news_title)}</i>`,
      "",
      angles,
      "",
      `❓ <b>${esc(i.question_for_jan)}</b>`,
      "",
      // Cut before escaping: a cut through "&amp;" or a tag makes Telegram reject the message.
      `<blockquote expandable>${esc(String(i.draft ?? "").slice(0, 2600))}</blockquote>`,
      i.first_comment ? `💬 ${esc(i.first_comment)}` : "",
      visual ? `🖼 ${esc(visual)}` : "",
      i.sensitivity ? `⚠️ ${esc(i.sensitivity)}` : "",
    ]
      .join("\n");
    msgs.push(body);
  }
  return msgs;
}

/**
 * drafts/<date>.md, rendered from the JSON. The Claude step writes one file
 * only: two hand-written copies of the same drafts drift apart.
 */
export function renderMarkdown(doc, pillars = {}) {
  const out = [`# Post ideas ${doc.date}`, ""];
  for (const i of [...doc.ideas].sort((a, b) => a.rank - b.rank)) {
    const pillar = pillars[i.pillar]?.name ? `${i.pillar}: ${pillars[i.pillar].name}` : i.pillar;
    const visual = i.visual?.type ? `${i.visual.type}${i.visual.text ? `: ${i.visual.text}` : ""}` : "none";
    out.push(
      `## ${i.rank} · ${i.title}  (pillar ${pillar})`,
      `**Occasion:** ${i.news_title}  `,
      `**Why now:** ${i.why_now || ""}`,
      ...(i.sensitivity ? [`**Check before posting:** ${i.sensitivity}`] : []),
      "",
      "**Angles**",
      ...(i.angles || []).map((a, k) => `${k + 1}. ${a}${k === i.recommended_angle ? " ← recommended" : ""}`),
      "",
      `**Question for you:** ${i.question_for_jan}`,
      "",
      "**Draft**",
      "",
      i.draft,
      "",
      `**First comment:** ${i.first_comment || ""}  `,
      `**Visual:** ${visual}`,
      ...(i.facts?.length
        ? ["", "**Facts used, as the source has them**", ...i.facts.map((f) => `- ${f.claim}: "${f.quote}"`)]
        : []),
      "",
      "---",
      "",
    );
  }
  return out.join("\n");
}
