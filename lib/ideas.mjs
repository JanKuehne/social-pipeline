/** Checks on what the Claude step wrote, and the Telegram rendering of it. */

import { detectLanguage } from "./language.mjs";
import { validateVisual } from "./visuals.mjs";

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
    for (const v of validateVisual(i.visual)) problems.push(`${at}: visual: ${v}`);
    if (!["de", "en"].includes(i.language)) problems.push(`${at}: language must be "de" or "en"`);
    else {
      const written = detectLanguage(String(i.draft || "").replace(/^.*\[JAN:.*$/gm, ""));
      if (written && written !== i.language) problems.push(`${at}: marked ${i.language} but the draft reads as ${written}`);
    }
  });
  return problems;
}

/** One line saying what the visual shows, for Telegram and the markdown copy. */
export function visualSummary(v) {
  if (!v?.type || v.type === "none") return "";
  const what =
    v.type === "big_number" ? `${v.number}${v.unit || ""} · ${v.context}` :
    v.type === "chart" ? `${v.headline} (${v.kind}, ${(v.data || []).length} points, highlight ${v.highlight})` :
    v.type === "quote" ? `"${v.quote}" · ${v.person}` :
    v.type === "comparison" ? `${v.left?.label} ${v.left?.value} vs ${v.right?.label} ${v.right?.value}` :
    v.text || "";
  return `${v.type}: ${what}`;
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
    const visual = visualSummary(i.visual);
    const body = [
      `<b>${i.rank} · ${esc(i.title)}</b> (P${esc(i.pillar)} ${PILLAR[i.pillar] || ""}${i.language ? ` · ${esc(String(i.language).toUpperCase())}` : ""})`,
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
export function renderMarkdown(doc, pillars = {}, images = {}) {
  const out = [`# Post ideas ${doc.date}`, ""];
  for (const i of [...doc.ideas].sort((a, b) => a.rank - b.rank)) {
    const pillar = pillars[i.pillar]?.name ? `${i.pillar}: ${pillars[i.pillar].name}` : i.pillar;
    const visual = visualSummary(i.visual) || "none";
    out.push(
      `## ${i.rank} · ${i.title}  (pillar ${pillar}${i.language ? `, ${String(i.language).toUpperCase()}` : ""})`,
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
      ...(images[i.rank] ? ["", `![visual](${images[i.rank]})`] : []),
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
