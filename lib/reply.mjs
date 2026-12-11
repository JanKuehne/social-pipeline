/**
 * What does an incoming Telegram message ask for? Pure: no network, no files.
 *
 *   reply to an idea                → finalize that idea with the text as Jan's answer
 *   reply to a final draft          → revise that draft with the text as feedback
 *   reply to an image (or to a final draft, naming the visual) → change the image
 *   "2: text" / "/final 2 text"     → finalize idea 2 of the latest run
 *   "/thread 2", or "/thread" as a reply → the idea as one file for a Claude chat
 *   /help, /start                   → say how it works
 *   anything else from Jan          → a one-line hint
 *   anything from anyone else       → ignored, silently
 *
 * Who is Jan: the message must come from TELEGRAM_CHAT_ID. In a private chat
 * that is him. In a group it is not enough (anyone there could write), so a
 * group additionally needs TELEGRAM_USER_ID.
 */

export const MAX_ANSWER_CHARS = 2000;
const MAX_AGE_S = 36 * 3600;
const ABOUT_VISUAL = /\b(visual|image|picture|graphic|grafik|bild|chart)\b/i;

export function route(message, { chatId, userId = null, map = {}, latestDate = null, now = Date.now() } = {}) {
  const ignore = (reason) => ({ action: "ignore", reason });
  if (!message || typeof message !== "object") return ignore("not a message");
  if (!chatId || String(message.chat?.id) !== String(chatId)) return ignore("not Jan's chat");
  if (userId ? String(message.from?.id) !== String(userId) : message.chat?.type !== "private")
    return ignore(userId ? "not Jan's user id" : "group chat without TELEGRAM_USER_ID");
  if (message.from?.is_bot) return ignore("from a bot");
  if (message.date && now / 1000 - message.date > MAX_AGE_S) return ignore("older than 36 hours");

  const text = String(message.text ?? message.caption ?? "").trim();
  if (/^\/(help|start)\b/i.test(text)) return { action: "help" };

  const target = message.reply_to_message ? map[String(message.reply_to_message.message_id)] : null;

  // "/thread" as a reply to anything of an idea, or "/thread 2": the idea as one file for a Claude chat.
  const h = text.match(/^\/(?:thread|claude|handoff)(?:@\w+)?(?:\s+#?([1-9]))?\s*$/i);
  if (h) {
    if (target && !h[1]) return { action: "handoff", date: target.date, rank: Number(target.rank) };
    if (h[1] && latestDate) return { action: "handoff", date: latestDate, rank: Number(h[1]) };
    return { action: "hint", reason: "Which idea? Send “/thread 2”, or reply to one of its messages with “/thread”." };
  }
  if (target) {
    if (text.length < 3) return { action: "hint", reason: "Write a sentence or two, not just a word." };
    const answer = text.slice(0, MAX_ANSWER_CHARS);
    const at = { date: target.date, rank: Number(target.rank), text: answer };
    // A reply to an image is about the image. So is a reply to the final text that names it.
    if (target.kind === "visual" || (target.kind === "final" && ABOUT_VISUAL.test(text))) return { action: "visual", ...at };
    return { action: target.kind === "final" ? "revise" : "finalize", ...at };
  }

  const m = text.match(/^(?:\/final(?:@\w+)?\s+)?#?([1-9])\s*[:.)–-]?\s+([\s\S]{3,})$/i);
  if (m && (latestDate || message.reply_to_message == null)) {
    if (!latestDate) return { action: "hint", reason: "There are no ideas yet to finalize." };
    return { action: "finalize", date: latestDate, rank: Number(m[1]), text: m[2].trim().slice(0, MAX_ANSWER_CHARS) };
  }
  if (!text) return ignore("no text");
  return {
    action: "hint",
    reason: message.reply_to_message
      ? "I can't tell which idea that message belongs to (it may be older than 30 days). Start with the idea's number instead, e.g. “2: your answer”."
      : "Reply to an idea's message with your answer, or start with its number, e.g. “2: your answer”.",
  };
}

/** drafts/<date>-<rank>-final.md → { post, notes }: the post above the first `---` line, the rest below. */
export function splitFinal(md) {
  const lines = String(md || "").replace(/\r/g, "").split("\n");
  const cut = lines.findIndex((l) => /^\s*---+\s*$/.test(l));
  const post = (cut === -1 ? lines : lines.slice(0, cut)).join("\n").trim();
  const notes = cut === -1 ? "" : lines.slice(cut + 1).join("\n").trim();
  return { post, notes };
}

/** What Jan should know before posting this text. Strings; empty when clean. */
export function checkFinal(post) {
  const p = [];
  if (!post) return ["the final draft is empty"];
  if (/\[JAN:/.test(post)) p.push("the [JAN: …] placeholder is still in the text");
  if (/https?:\/\//.test(post)) p.push("there is a link in the text (it belongs in the first comment)");
  if (/—/.test(post)) p.push("there is an em dash in the text");
  if (post.length > 1500) p.push(`${post.length} characters (your posts run 300 to 1,100)`);
  return p;
}

export const HELP = [
  "<b>How this works</b>",
  "• Reply to an idea's text with your 1–2 sentence answer: the final draft comes back here.",
  "• Reply to a final draft with what to change: you get a new version.",
  "• Reply to an image with what it should say instead: you get a new image.",
  "• <code>/thread 2</code> (or <code>/thread</code> as a reply): the idea as one file to drop into a Claude chat, for longer editing.",
  "• Or start with the number: <code>2: your answer</code> (uses the latest ideas).",
  "Nothing is ever posted for you.",
].join("\n");
