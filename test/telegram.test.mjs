import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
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

test("route: a reply to an idea finalizes, to a final draft revises, to an image changes the image", () => {
  assert.deepEqual(route(msg({ reply_to_message: { message_id: 101 } }), ctx()), { action: "finalize", date: "2026-12-07", rank: 2, text: "Die meisten Häuser wollen halten, nicht emittieren." });
  // A reply to an image is about the image (8 Dec 2026: Jan asked for "Business Officer" on the visual and got the text revised).
  assert.deepEqual(route(msg({ text: "change business officer to Business Officer", reply_to_message: { message_id: 102 } }), ctx()), { action: "visual", date: "2026-12-07", rank: 2, text: "change business officer to Business Officer" });
  assert.equal(route(msg({ text: "im Bild bitte Business Officer groß", reply_to_message: { message_id: 201 } }), ctx()).action, "visual");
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
      else if (method === "sendDocument") {
        sent.push({ chat_id: JAN, document: /filename="([^"]+)"/.exec(body)?.[1], body });
        result = { message_id: nextId++ };
      } else if (method === "sendPhoto") {
        sent.push({ chat_id: JAN, photo: true, text: /name="caption"\r\n\r\n([^\r]*)/.exec(body)?.[1] });
        result = { message_id: nextId++ };
      } else if (method === "sendMessage") {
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
  writeFileSync(join(dir, "state/ideas/2026-12-07.json"), JSON.stringify({ ideas: [{ rank: 1, title: "One" }, { rank: 2, title: "Banks <hold>", visual: { type: "quote" } }] }));
  writeFileSync(join(dir, "tg/messages.json"), JSON.stringify({ 101: { date: "2026-12-07", rank: 2, kind: "idea", at: new Date().toISOString() } }));
  // Stands in for scripts/finalize.sh: writes the final file from its arguments.
  writeFileSync(
    join(dir, "fake-finalize.mjs"),
    `import { writeFileSync } from "node:fs";
const [date, rank, text, mode] = process.argv.slice(2);
if (mode === "visual") { if (text.includes("2099")) { console.error("visual not changed: figure(s) that are neither on the old visual, in the idea's facts nor in your message: 2099"); process.exit(1); } writeFileSync(process.env.SOCIAL_DATA_ROOT + "/drafts/" + date + "-" + rank + ".png", "png:" + text); process.exit(0); }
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

test("listener: a reply to the image changes the image and sends it back, text untouched", async () => {
  const dir = workdir();
  const cmd = { FINALIZE_CMD: `${process.execPath} ${join(dir, "fake-finalize.mjs")}` };
  const map = JSON.parse(readFileSync(join(dir, "tg/messages.json"), "utf8"));
  map[102] = { date: "2026-12-07", rank: 2, kind: "visual", at: new Date().toISOString() };
  map[103] = { date: "2026-12-07", rank: 1, kind: "visual", at: new Date().toISOString() };
  writeFileSync(join(dir, "tg/messages.json"), JSON.stringify(map));
  const tg = await fakeTelegram([fromJan(1, "business officer -> Business Officer", 102), fromJan(2, "make it 2099", 102), fromJan(3, "bigger please", 103)]);
  const r = await runListener(dir, tg.base, cmd);
  tg.server.close();
  assert.equal(r.code, 0, r.out);
  assert.match(tg.sent[0].text, /Changing the visual for idea 2/);
  assert.equal(tg.sent[1].photo, true);
  assert.match(tg.sent[1].text, /Visual for idea 2, changed/);
  assert.equal(readFileSync(join(dir, "drafts/2026-12-07-2.png"), "utf8"), "png:business officer -> Business Officer");
  // The new image is itself a visual: replying to it changes it again.
  assert.equal(JSON.parse(readFileSync(join(dir, "tg/messages.json"), "utf8"))["1001"].kind, "visual");
  assert.match(tg.sent[3].text, /^⚠️ Visual not changed: figure\(s\).*2099/);
  assert.match(tg.sent[4].text, /Idea 1 has no visual to change/);
  assert.equal(tg.sent.length, 5);
});

// ── revise-visual.mjs: the gate around Claude's edit ─────────────────────────

function visualDir() {
  const dir = mkdtempSync(join(tmpdir(), "visual-"));
  for (const d of ["state/ideas", "drafts"]) mkdirSync(join(dir, d), { recursive: true });
  const visual = { type: "quote", kicker: "Stablecoins", quote: "We see demand from banks, not from retail.", person: "Jane Doe", role: "chief business officer", source: "Example AG, 7 Dec 2026" };
  writeFileSync(join(dir, "state/ideas/2026-12-07.json"), JSON.stringify({ ideas: [{ rank: 2, title: "T", draft: "A draft with 45 tokens.", facts: [{ claim: "45 tokens", quote: "45 EMTs" }], visual }] }));
  return { dir, spec: join(dir, "drafts/2026-12-07-2-visual.json") };
}
const reviseVisual = (dir, ...a) => spawnSync(process.execPath, [new URL("../scripts/revise-visual.mjs", import.meta.url).pathname, ...a], { encoding: "utf8", env: { ...process.env, SOCIAL_DATA_ROOT: dir } });

test("revise-visual: Jan's casing lands on the image; a new figure or a broken spec keeps the old one", (t) => {
  const { dir, spec } = visualDir();
  assert.equal(reviseVisual(dir, "prepare", "2026-12-07", "2").status, 0);
  const v = JSON.parse(readFileSync(spec, "utf8"));
  assert.equal(v.role, "chief business officer");

  // Unchanged: said so, not passed off as done.
  let r = reviseVisual(dir, "apply", "2026-12-07", "2", "x");
  assert.equal(r.status, 1);
  assert.match(r.stderr, /visual not changed: nothing in it was changed/);

  // A figure from nowhere: refused, old spec back. The same figure in Jan's own message: fine (checked below via render).
  writeFileSync(spec, JSON.stringify({ ...v, role: "Chief Business Officer since 2019" }));
  r = reviseVisual(dir, "apply", "2026-12-07", "2", "upper case please");
  assert.match(r.stderr, /figure\(s\).*2019/);
  assert.equal(JSON.parse(readFileSync(spec, "utf8")).role, "chief business officer");

  writeFileSync(spec, JSON.stringify({ ...v, person: "" }));
  assert.match(reviseVisual(dir, "apply", "2026-12-07", "2", "x").stderr, /person missing/);
  writeFileSync(spec, "{ not json");
  assert.match(reviseVisual(dir, "apply", "2026-12-07", "2", "x").stderr, /not valid JSON/);

  writeFileSync(spec, JSON.stringify({ ...v, role: "Chief Business Officer" }));
  r = reviseVisual(dir, "apply", "2026-12-07", "2", "Business Officer bitte groß");
  if (/could not draw it/.test(r.stderr)) return t.skip("no Chrome here to draw the PNG");
  assert.equal(r.status, 0, r.stderr);
  assert.ok(readFileSync(join(dir, "drafts/2026-12-07-2.png")).length > 1000);
  // The next change starts from the changed spec, not from the idea's original.
  assert.equal(reviseVisual(dir, "prepare", "2026-12-07", "2").status, 0);
  assert.equal(JSON.parse(readFileSync(spec, "utf8")).role, "Chief Business Officer");
});

test("route and listener: /thread hands the idea over as one file, with facts and tone rules, and runs no Claude", async () => {
  assert.deepEqual(route(msg({ text: "/thread 2" }), ctx()), { action: "handoff", date: "2026-12-07", rank: 2 });
  assert.deepEqual(route(msg({ text: "/thread", reply_to_message: { message_id: 201 } }), ctx()), { action: "handoff", date: "2026-12-07", rank: 2 });
  assert.equal(route(msg({ text: "/thread" }), ctx()).action, "hint");
  assert.equal(route(msg({ text: "/thread 2", chat: { id: 666, type: "private" } }), ctx()).action, "ignore");

  const dir = workdir();
  writeFileSync(join(dir, "state/ideas/2026-12-07.json"), JSON.stringify({ ideas: [{ rank: 2, title: "Banks hold", language: "de", draft: "Erster Entwurf.\n[JAN: …]", question_for_jan: "Was fragen Banken zuerst?", angles: ["A", "B"], recommended_angle: 1, facts: [{ claim: "45 tokens", quote: "45 EMTs, of which 24 euro" }], source_urls: ["https://example.com/a"], first_comment: "Quelle: Example", visual: { type: "quote", role: "Chief Business Officer" } }] }));
  writeFileSync(join(dir, "drafts/2026-12-07-2-final.md"), "Der fertige Text.\n\n---\nQuelle: Example, https://example.com/a\n");
  const tg = await fakeTelegram([fromJan(1, "/thread 2")]);
  const r = await runListener(dir, tg.base, { FINALIZE_CMD: "/bin/false" });
  tg.server.close();
  assert.equal(r.code, 0, r.out);
  assert.equal(tg.sent.length, 1);
  assert.equal(tg.sent[0].document, "linkedin-2026-12-07-2.md");
  for (const part of ["Der fertige Text.", "The post is in German", "45 EMTs, of which 24 euro", "Was fragen Banken zuerst?", "Angle 2 (recommended): B", "https://example.com/a", "Chief Business Officer", "## Tone rules"]) assert.ok(tg.sent[0].body.includes(part), part);
});
