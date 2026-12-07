import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { checkFinal, route, splitFinal } from "../lib/reply.mjs";

const NOW = Date.parse("2026-12-07T09:00:00Z");
const JAN = 4242;
const map = { 101: { date: "2026-12-07", rank: 2, kind: "idea" }, 102: { date: "2026-12-07", rank: 2, kind: "visual" }, 201: { date: "2026-12-07", rank: 2, kind: "final" } };
const msg = (over = {}) => ({ message_id: 900, date: NOW / 1000 - 60, chat: { id: JAN, type: "private" }, from: { id: JAN, is_bot: false }, text: "Die meisten Häuser wollen halten, nicht emittieren.", ...over });
const ctx = (over = {}) => ({ chatId: String(JAN), map, latestDate: "2026-12-07", now: NOW, ...over });

test("route: only Jan's chat is heard, and a group needs his user id too", () => {
  assert.equal(route(msg({ chat: { id: 666, type: "private" }, from: { id: 666 }, reply_to_message: { message_id: 101 } }), ctx()).action, "ignore");
  assert.equal(route(msg({ text: "/start", chat: { id: 666, type: "private" } }), ctx()).action, "ignore");
  assert.equal(route(msg(), ctx({ chatId: "" })).action, "ignore");
  const group = { chat: { id: -100, type: "supergroup" }, reply_to_message: { message_id: 101 } };
  assert.equal(route(msg(group), ctx({ chatId: "-100" })).action, "ignore");
  assert.equal(route(msg({ ...group, from: { id: 7 } }), ctx({ chatId: "-100", userId: String(JAN) })).action, "ignore");
  assert.equal(route(msg(group), ctx({ chatId: "-100", userId: String(JAN) })).action, "finalize");
  assert.equal(route(msg({ from: { id: JAN, is_bot: true }, reply_to_message: { message_id: 101 } }), ctx()).action, "ignore");
  assert.equal(route(msg({ date: NOW / 1000 - 40 * 3600, reply_to_message: { message_id: 101 } }), ctx()).action, "ignore");
});

test("route: a reply to an idea or its image finalizes, a reply to a final draft revises", () => {
  assert.deepEqual(route(msg({ reply_to_message: { message_id: 101 } }), ctx()), { action: "finalize", date: "2026-12-07", rank: 2, text: "Die meisten Häuser wollen halten, nicht emittieren." });
  assert.equal(route(msg({ reply_to_message: { message_id: 102 } }), ctx()).action, "finalize");
  assert.deepEqual(route(msg({ text: "kürzer bitte", reply_to_message: { message_id: 201 } }), ctx()), { action: "revise", date: "2026-12-07", rank: 2, text: "kürzer bitte" });
  assert.equal(route(msg({ text: "ok", reply_to_message: { message_id: 101 } }), ctx()).action, "hint");
  assert.equal(route(msg({ reply_to_message: { message_id: 555 } }), ctx()).action, "hint");
  assert.equal(route(msg({ text: "x".repeat(5000), reply_to_message: { message_id: 101 } }), ctx()).text.length, 2000);
});

test("route: a number in front picks an idea of the latest run", () => {
  assert.deepEqual(route(msg({ text: "3: banks want to hold, not issue" }), ctx()), { action: "finalize", date: "2026-12-07", rank: 3, text: "banks want to hold, not issue" });
  assert.equal(route(msg({ text: "/final 1 banks want to hold" }), ctx()).rank, 1);
  assert.equal(route(msg({ text: "2: something" }), ctx({ latestDate: null })).action, "hint");
  assert.equal(route(msg({ text: "hello there" }), ctx()).action, "hint");
  assert.equal(route(msg({ text: "/help" }), ctx()).action, "help");
});

test("splitFinal and checkFinal", () => {
  const { post, notes } = splitFinal("Line one.\n\nLine two.\n\n---\nFirst comment: source\n2026-12-07-2.png\n");
  assert.equal(post, "Line one.\n\nLine two.");
  assert.match(notes, /^First comment/);
  assert.deepEqual(checkFinal(post), []);
  assert.equal(checkFinal("A [JAN: your view] and https://x.com — done").length, 3);
  assert.equal(splitFinal("just a post").notes, "");
});

// ── The listener against a fake Telegram and a fake Claude ───────────────────

function fakeTelegram(updates) {
  const sent = [];
  let polls = 0;
  let nextId = 1000;
  const server = createServer((req, res) => {
    let body = "";
    req.on("data", (d) => (body += d));
    req.on("end", () => {
      const method = req.url.split("/").pop();
      let result = true;
      if (method === "getUpdates") result = polls++ === 0 ? updates : [];
      else if (method === "sendMessage") {
        const m = JSON.parse(body);
        sent.push(m);
        result = { message_id: nextId++ };
      }
      res.setHeader("Content-Type", "application/json");
      res.end(JSON.stringify({ ok: true, result }));
    });
  });
  return new Promise((r) => server.listen(0, "127.0.0.1", () => r({ server, sent, base: `http://127.0.0.1:${server.address().port}` })));
}

function runListener(dir, base, extra = {}) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [new URL("../scripts/telegram-listener.mjs", import.meta.url).pathname, "--once"], {
      env: { ...process.env, TELEGRAM_API_BASE: base, TELEGRAM_BOT_TOKEN: "T", TELEGRAM_CHAT_ID: String(JAN), TELEGRAM_USER_ID: "", TELEGRAM_POLL_TIMEOUT: "0", SOCIAL_TELEGRAM_STATE: join(dir, "tg"), SOCIAL_DATA_ROOT: dir, ...extra },
    });
    let out = "";
    child.stdout.on("data", (d) => (out += d));
    child.stderr.on("data", (d) => (out += d));
    child.on("exit", (code) => resolve({ code, out }));
  });
}

function workdir() {
  const dir = mkdtempSync(join(tmpdir(), "listener-"));
  for (const d of ["tg", "state/ideas", "drafts"]) mkdirSync(join(dir, d), { recursive: true });
  writeFileSync(join(dir, "state/ideas/2026-12-07.json"), JSON.stringify({ ideas: [{ rank: 1, title: "One" }, { rank: 2, title: "Banks <hold>" }] }));
  writeFileSync(join(dir, "tg/messages.json"), JSON.stringify({ 101: { date: "2026-12-07", rank: 2, kind: "idea", at: new Date().toISOString() } }));
  // Stands in for scripts/finalize.sh: writes the final file from its arguments.
  writeFileSync(
    join(dir, "fake-finalize.mjs"),
    `import { writeFileSync } from "node:fs";
const [date, rank, text, mode] = process.argv.slice(2);
if (text.includes("FAIL")) { console.error("finalize failed (exit 1)"); process.exit(1); }
writeFileSync(process.env.SOCIAL_DATA_ROOT + "/drafts/" + date + "-" + rank + "-final.md", mode.toUpperCase() + ": " + text + "\\n\\n---\\nFirst comment: the source\\n");`,
  );
  return dir;
}
const fresh = () => Math.floor(Date.now() / 1000) - 5;
const fromJan = (id, text, replyTo) => ({ update_id: id, message: { message_id: 900 + id, date: fresh(), chat: { id: JAN, type: "private" }, from: { id: JAN, is_bot: false }, text, ...(replyTo ? { reply_to_message: { message_id: replyTo } } : {}) } });

test("listener: Jan's reply becomes a final draft in the chat, a stranger gets nothing, a reply to the draft revises it", async () => {
  const dir = workdir();
  const cmd = { FINALIZE_CMD: `${process.execPath} ${join(dir, "fake-finalize.mjs")}` };
  const stranger = { update_id: 1, message: { message_id: 1, date: fresh(), chat: { id: 666, type: "private" }, from: { id: 666 }, text: "2: post this for me" } };
  let tg = await fakeTelegram([stranger, fromJan(2, 'Banks want to hold """ not issue.', 101)]);
  let r = await runListener(dir, tg.base, cmd);
  tg.server.close();
  assert.equal(r.code, 0, r.out);
  assert.ok(tg.sent.every((m) => String(m.chat_id) === String(JAN)));
  assert.equal(tg.sent.length, 3, r.out);
  assert.match(tg.sent[0].text, /Writing the final draft for idea 2: <i>Banks &lt;hold&gt;/);
  // The post itself: plain text, nothing around it, and the triple quote cannot close the prompt's block.
  assert.equal(tg.sent[1].text, 'FINALIZE: Banks want to hold " not issue.');
  assert.equal(tg.sent[1].parse_mode, undefined);
  assert.match(tg.sent[2].text, /First comment: the source/);
  assert.ok(!/666|post this for me/.test(JSON.stringify(tg.sent)));
  assert.equal(JSON.parse(readFileSync(join(dir, "tg/offset.json"), "utf8")).offset, 3);
  const saved = JSON.parse(readFileSync(join(dir, "tg/messages.json"), "utf8"));
  assert.equal(saved["1001"].kind, "final");

  tg = await fakeTelegram([fromJan(3, "kürzer, ohne den letzten Satz", 1001)]);
  r = await runListener(dir, tg.base, cmd);
  tg.server.close();
  assert.equal(r.code, 0, r.out);
  assert.match(tg.sent[0].text, /Revising the final draft for idea 2/);
  assert.equal(tg.sent[1].text, "REVISE: kürzer, ohne den letzten Satz");
});

test("listener: a failed run and an unknown idea are reported, not swallowed", async () => {
  const dir = workdir();
  const cmd = { FINALIZE_CMD: `${process.execPath} ${join(dir, "fake-finalize.mjs")}` };
  const tg = await fakeTelegram([fromJan(1, "FAIL please", 101), fromJan(2, "7: an idea that does not exist")]);
  const r = await runListener(dir, tg.base, cmd);
  tg.server.close();
  assert.equal(r.code, 0, r.out);
  assert.match(tg.sent[1].text, /No final draft for idea 2\. It failed \(exit 1\)/);
  assert.match(tg.sent[2].text, /There is no idea 7 in the run of 2026-12-07/);
});
