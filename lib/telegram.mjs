/**
 * The Telegram side: sending, and remembering which message was which idea.
 *
 * Every idea message, visual and final draft the pipeline sends is noted in
 * state/telegram/messages.json as { "<message_id>": { date, rank, kind } },
 * so that a reply to it can be traced back (scripts/telegram-listener.mjs).
 */

import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { ROOT } from "./env.mjs";

export const STATE_DIR = join(ROOT, "state/telegram");
const MAP_PATH = () => join(process.env.SOCIAL_TELEGRAM_STATE || STATE_DIR, "messages.json");

export function telegramClient(env, { fetchImpl = fetch } = {}) {
  const base = (env.TELEGRAM_API_BASE || "https://api.telegram.org").replace(/\/$/, "");
  const token = env.TELEGRAM_BOT_TOKEN;
  const chatId = env.TELEGRAM_CHAT_ID;
  const ready = Boolean(token && chatId);

  async function call(method, body, { timeoutMs = 30_000 } = {}) {
    const isForm = body instanceof FormData;
    const res = await fetchImpl(`${base}/bot${token}/${method}`, {
      method: "POST",
      headers: isForm ? undefined : { "Content-Type": "application/json" },
      body: isForm ? body : JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || data.ok === false) {
      const err = new Error(`Telegram ${method} ${res.status}: ${String(data.description || "").slice(0, 200)}`);
      err.status = res.status;
      throw err;
    }
    return data.result;
  }

  return {
    ready,
    chatId,
    call,
    /** Returns the message id. `html: false` sends plain text, which is what a post to be copied needs. */
    async send(text, { html = true, replyTo } = {}) {
      const r = await call("sendMessage", {
        chat_id: chatId,
        text,
        ...(html ? { parse_mode: "HTML" } : {}),
        disable_web_page_preview: true,
        ...(replyTo ? { reply_parameters: { message_id: replyTo, allow_sending_without_reply: true } } : {}),
      });
      return r?.message_id ?? null;
    },
    /** A text file as a document, e.g. the hand-over pack for a Claude thread. */
    async sendDocument(fileName, text, caption) {
      const form = new FormData();
      form.set("chat_id", String(chatId));
      if (caption) form.set("caption", caption);
      form.set("document", new Blob([text], { type: "text/markdown" }), fileName);
      const r = await call("sendDocument", form, { timeoutMs: 60_000 });
      return r?.message_id ?? null;
    },
    async sendPhoto(pngPath, caption) {
      const form = new FormData();
      form.set("chat_id", String(chatId));
      form.set("caption", caption);
      form.set("photo", new Blob([readFileSync(pngPath)], { type: "image/png" }), "visual.png");
      const r = await call("sendPhoto", form, { timeoutMs: 60_000 });
      return r?.message_id ?? null;
    },
  };
}

// ── Which message was which idea ──────────────────────────────────────────────

export function readMessageMap() {
  try {
    return JSON.parse(readFileSync(MAP_PATH(), "utf8"));
  } catch {
    return {};
  }
}

/** Note that `messageId` is the `kind` ("idea" | "visual" | "final") of idea `rank` on `date`. */
export function rememberMessage(messageId, entry, { keepDays = 30 } = {}) {
  if (!messageId) return;
  const path = MAP_PATH();
  const map = readMessageMap();
  map[String(messageId)] = { ...entry, at: new Date().toISOString() };
  const cutoff = Date.now() - keepDays * 86400_000;
  for (const [id, e] of Object.entries(map)) if (new Date(e.at).getTime() < cutoff) delete map[id];
  mkdirSync(dirname(path), { recursive: true });
  // Written whole and moved into place: the listener may read at any moment.
  writeFileSync(`${path}.tmp`, JSON.stringify(map, null, 1));
  renameSync(`${path}.tmp`, path);
}

export const hasMessageMap = () => existsSync(MAP_PATH());
