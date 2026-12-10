#!/usr/bin/env node
/**
 * Jan replies in Telegram, the final draft comes back in Telegram.
 *
 *   node scripts/telegram-listener.mjs          runs for good (launchd keeps it up)
 *   node scripts/telegram-listener.mjs --once   one poll, handle what is there, exit
 *
 * Long-polls the bot's getUpdates, asks lib/reply.mjs what each message means,
 * and for "finalize" / "revise" / "visual" runs scripts/finalize.sh: the same `claude -p`
 * on the subscription as `npm run finalize`, no API. One job at a time.
 *
 * It only ever answers TELEGRAM_CHAT_ID. Everyone else gets nothing, not even
 * an error. It sends drafts to Jan and posts nothing anywhere.
 *
 * A bot token has ONE update queue: if anything else polls the same bot
 * (another agent, a webhook), Telegram answers 409 and messages go missing.
 * Then this pipeline needs a bot of its own.
 */

import { execFile } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ROOT, loadEnv } from "../lib/env.mjs";
import { handoffPack } from "../lib/handoff.mjs";
import { HELP, checkFinal, route, splitFinal } from "../lib/reply.mjs";
import { STATE_DIR, readMessageMap, rememberMessage, telegramClient } from "../lib/telegram.mjs";

const env = loadEnv();
const once = process.argv.includes("--once");
const tg = telegramClient(env);
const stateDir = process.env.SOCIAL_TELEGRAM_STATE || STATE_DIR;
const offsetPath = join(stateDir, "offset.json");
// Where state/ideas and drafts live: the repo, except in tests.
const DATA = process.env.SOCIAL_DATA_ROOT || ROOT;
const POLL_S = Number(env.TELEGRAM_POLL_TIMEOUT ?? 50);
const JOB_TIMEOUT_MS = (Number(env.CLAUDE_STEP_TIMEOUT_MIN || 15) + 2) * 60_000;

const log = (...a) => console.log(new Date().toISOString(), ...a);
const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

if (!tg.ready) {
  console.error("telegram-listener: TELEGRAM_BOT_TOKEN and TELEGRAM_CHAT_ID must be set in .env.local");
  process.exit(2);
}

const readOffset = () => {
  try {
    return JSON.parse(readFileSync(offsetPath, "utf8")).offset || 0;
  } catch {
    return 0;
  }
};
const saveOffset = (offset) => {
  mkdirSync(stateDir, { recursive: true });
  writeFileSync(offsetPath, JSON.stringify({ offset }));
};

function latestIdeasDate() {
  try {
    return readdirSync(join(DATA, "state/ideas")).filter((f) => /^\d{4}-\d{2}-\d{2}\.json$/.test(f)).sort().at(-1)?.slice(0, 10) ?? null;
  } catch {
    return null;
  }
}

function findIdea(date, rank) {
  try {
    return JSON.parse(readFileSync(join(DATA, "state/ideas", `${date}.json`), "utf8")).ideas.find((i) => Number(i.rank) === rank) ?? null;
  } catch {
    return null;
  }
}

/** scripts/finalize.sh, or FINALIZE_CMD in tests. Arguments go as argv, never through a shell. */
function runFinalize(date, rank, text, mode) {
  const cmd = env.FINALIZE_CMD ? env.FINALIZE_CMD.split(" ") : ["/bin/zsh", join(ROOT, "scripts/finalize.sh")];
  return new Promise((resolve) => {
    execFile(cmd[0], [...cmd.slice(1), date, String(rank), text, mode], { cwd: ROOT, timeout: JOB_TIMEOUT_MS, maxBuffer: 4 * 1024 * 1024 }, (err, stdout, stderr) => {
      const code = !err ? 0 : err.killed ? 124 : typeof err.code === "number" ? err.code : 1;
      resolve({ code, output: `${stdout}\n${stderr}`.trim() });
    });
  });
}

function failureText(code, output) {
  if (code === 124) return "Claude did not finish in time and was stopped. Send your reply again to retry.";
  if (code === 127) return "<code>claude</code> was not found on the Studio (PATH of the listener service).";
  const tail = output.split("\n").filter(Boolean).slice(-3).join("\n").slice(-400);
  return `It failed (exit ${code}).${tail ? `\n<pre>${esc(tail)}</pre>` : ""}`;
}

const chunks = (text, size = 3900) => {
  const out = [];
  for (let rest = text; rest; rest = rest.slice(size)) out.push(rest.slice(0, size));
  return out;
};

const readOr = (path, fallback = null) => {
  try {
    return readFileSync(path, "utf8");
  } catch {
    return fallback;
  }
};

/** The idea as one Markdown file, to continue the editing in a Claude chat. No Claude run, nothing changes here. */
async function handoff(msg, r) {
  const idea = findIdea(r.date, r.rank);
  if (!idea) return tg.send(`There is no idea ${r.rank} in the run of ${r.date}.`, { replyTo: msg.message_id });
  let visual = null;
  try {
    visual = JSON.parse(readOr(join(DATA, "drafts", `${r.date}-${r.rank}-visual.json`), "null"));
  } catch {
    /* the idea's own visual is used */
  }
  const pack = handoffPack({ date: r.date, idea, final: readOr(join(DATA, "drafts", `${r.date}-${r.rank}-final.md`)), style: readOr(join(ROOT, "config/style.md"), ""), visual });
  await tg.sendDocument(`linkedin-${r.date}-${r.rank}.md`, pack, `Idea ${r.rank}, to continue in Claude: upload this file to a chat or thread and say what you want changed.`);
  log(`handoff ${r.date} #${r.rank} sent`);
}

async function job(msg, r) {
  const idea = findIdea(r.date, r.rank);
  if (!idea) return tg.send(`There is no idea ${r.rank} in the run of ${r.date}.`, { replyTo: msg.message_id });
  const revise = r.action === "revise";
  if (revise && !existsSync(join(DATA, "drafts", `${r.date}-${r.rank}-final.md`)))
    return tg.send("That final draft is no longer on the Studio. Reply to the idea itself to write it again.", { replyTo: msg.message_id });

  const visual = r.action === "visual";
  const png = join(DATA, "drafts", `${r.date}-${r.rank}.png`);
  if (visual && !(idea.visual?.type && idea.visual.type !== "none")) return tg.send(`Idea ${r.rank} has no visual to change.`, { replyTo: msg.message_id });

  const doing = visual ? "Changing the visual" : revise ? "Revising the final draft" : "Writing the final draft";
  await tg.send(`✍️ ${doing} for idea ${r.rank}: <i>${esc(String(idea.title || "").slice(0, 120))}</i>\nThis takes a few minutes.`, { replyTo: msg.message_id });
  const typing = setInterval(() => tg.call("sendChatAction", { chat_id: tg.chatId, action: "typing" }).catch(() => {}), 5000);
  // The answer sits between triple quotes in the prompt: it may not close them.
  const text = r.text.replace(/"{3,}/g, '"');
  log(`${r.action} ${r.date} #${r.rank} (${text.length} chars)`);
  const { code, output } = await runFinalize(r.date, r.rank, text, r.action);
  clearInterval(typing);
  if (code !== 0) {
    log(`${r.action} failed, exit ${code}: ${output.slice(-300)}`);
    // revise-visual.mjs says in one line why it kept the old image: that line is for Jan.
    const why = output.split("\n").find((l) => l.startsWith("visual not changed:"));
    if (visual && why) return tg.send(`⚠️ ${esc(why[0].toUpperCase() + why.slice(1))}`, { replyTo: msg.message_id });
    return tg.send(`⚠️ No ${visual ? "new visual" : "final draft"} for idea ${r.rank}. ${failureText(code, output)}`, { replyTo: msg.message_id });
  }
  if (visual) {
    // Tagged "visual": a reply to this image changes the image again.
    rememberMessage(await tg.sendPhoto(png, `Visual for idea ${r.rank}, changed. Reply to it for another change.`), { date: r.date, rank: r.rank, kind: "visual" });
    return log(`visual ${r.date} #${r.rank} sent`);
  }

  const tag = { date: r.date, rank: r.rank, kind: "final" };
  const { post, notes } = splitFinal(readFileSync(join(DATA, "drafts", `${r.date}-${r.rank}-final.md`), "utf8"));
  // Plain text, nothing around it: this message is what Jan copies into LinkedIn.
  for (const part of chunks(post)) rememberMessage(await tg.send(part, { html: false }), tag);
  if (existsSync(png)) {
    try {
      // Tagged "visual", not "final": a reply to the image is about the image.
      rememberMessage(await tg.sendPhoto(png, `Visual for idea ${r.rank}`), { ...tag, kind: "visual" });
    } catch (err) {
      log(`visual not sent: ${err.message}`);
    }
  }
  const warn = checkFinal(post);
  const tail = [
    notes ? `<b>First comment / notes</b>\n${esc(notes.slice(0, 1500))}` : null,
    warn.length ? `⚠️ Check before posting: ${esc(warn.join("; "))}.` : null,
    `Reply to the draft to change the text, to the image to change the image. Nothing is posted for you.`,
  ].filter(Boolean);
  rememberMessage(await tg.send(tail.join("\n\n")), tag);
  log(`${r.action} ${r.date} #${r.rank} sent`);
}

let warnedGroup = false;
async function handle(update) {
  const msg = update.message;
  const r = route(msg, { chatId: env.TELEGRAM_CHAT_ID, userId: env.TELEGRAM_USER_ID || null, map: readMessageMap(), latestDate: latestIdeasDate() });
  if (r.action === "ignore") {
    // Never the text, and never an answer: whoever it is learns nothing.
    log(`ignored (${r.reason}) chat=${msg?.chat?.id ?? "?"}`);
    if (r.reason.startsWith("group chat") && !warnedGroup) {
      warnedGroup = true;
      await tg.send("This chat is a group, so replies are only accepted from one person. Set <code>TELEGRAM_USER_ID</code> in .env.local on the Studio and restart the listener.").catch(() => {});
    }
    return;
  }
  if (r.action === "help") return tg.send(HELP);
  if (r.action === "hint") return tg.send(esc(r.reason), { replyTo: msg.message_id });
  if (r.action === "handoff") return handoff(msg, r);
  return job(msg, r);
}

let offset = readOffset();
let conflictTold = false;
let wait = 2000;
log(`listening (chat ${env.TELEGRAM_CHAT_ID}${env.TELEGRAM_USER_ID ? `, user ${env.TELEGRAM_USER_ID}` : ""})`);
for (;;) {
  let updates = [];
  try {
    updates = await tg.call("getUpdates", { offset, timeout: POLL_S, allowed_updates: ["message"] }, { timeoutMs: (POLL_S + 15) * 1000 });
    wait = 2000;
  } catch (err) {
    if (err.status === 409) {
      // Someone else reads this bot's updates (another poller or a webhook).
      log(`409 from Telegram: ${err.message}`);
      if (!conflictTold) {
        conflictTold = true;
        await tg.send("⚠️ The reply listener cannot read this bot's messages: something else is reading them (another agent polling the same bot, or a webhook). Replies will not work until this pipeline has a bot of its own.").catch(() => {});
      }
      wait = 60_000;
    } else if (err.status === 401) {
      console.error("telegram-listener: Telegram rejects the bot token (401)");
      process.exit(2);
    } else {
      log(`poll failed: ${err.message}`);
      wait = Math.min(wait * 2, 60_000);
    }
    if (once) process.exit(1);
    await sleep(wait);
    continue;
  }
  for (const u of updates) {
    // Stored before the work: a crash mid-job must not run the same job again on restart.
    offset = u.update_id + 1;
    saveOffset(offset);
    try {
      await handle(u);
    } catch (err) {
      log(`update ${u.update_id} failed: ${err.message}`);
    }
  }
  if (once) {
    // Tell Telegram these are done, so the next poller does not see them again.
    if (updates.length) await tg.call("getUpdates", { offset, timeout: 0, limit: 1 }).catch(() => {});
    break;
  }
}
