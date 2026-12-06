#!/usr/bin/env node
/**
 * `claude -p` with a deadline. A headless Claude that waits on a permission
 * prompt or a dead connection would otherwise hang the morning run for good,
 * and nobody would hear about it (macOS ships no `timeout`).
 *
 *   node scripts/run-claude.mjs <prompt-file> [claude args…]
 *
 * Exit code: Claude's own, 124 on timeout, 127 when `claude` is not on PATH.
 * CLAUDE_STEP_TIMEOUT_MIN (default 15) sets the deadline.
 */

import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { loadEnv } from "../lib/env.mjs";

const [promptFile, ...rest] = process.argv.slice(2);
const minutes = Number(process.env.CLAUDE_STEP_TIMEOUT_MIN || 15);
const prompt = readFileSync(promptFile, "utf8");

// Under launchd there is no login session, so no keychain login for Claude
// Code: it authenticates with the long-lived token from `claude setup-token`,
// kept in .env.local. Only this one key is passed on, not the whole file.
const { CLAUDE_CODE_OAUTH_TOKEN } = loadEnv();
const childEnv = CLAUDE_CODE_OAUTH_TOKEN ? { ...process.env, CLAUDE_CODE_OAUTH_TOKEN } : process.env;

const child = spawn(process.env.CLAUDE_BIN || "claude", ["-p", prompt, ...rest], { stdio: ["ignore", "inherit", "inherit"], env: childEnv });
let timedOut = false;
const timer = setTimeout(() => {
  timedOut = true;
  console.error(`claude step: no result after ${minutes} min, stopping it`);
  child.kill("SIGTERM");
  setTimeout(() => child.kill("SIGKILL"), 10_000).unref();
}, minutes * 60_000);

child.on("error", (err) => {
  clearTimeout(timer);
  console.error(`claude step: ${err.code === "ENOENT" ? "`claude` not found on PATH" : err.message}`);
  process.exit(127);
});
child.on("exit", (code, signal) => {
  clearTimeout(timer);
  process.exit(timedOut ? 124 : code ?? (signal ? 1 : 0));
});
