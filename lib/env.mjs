import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";

export const ROOT = resolve(new URL("..", import.meta.url).pathname);

/** .env.local in the repo root, then the real environment on top. */
export function loadEnv() {
  const path = join(ROOT, ".env.local");
  const file = existsSync(path)
    ? Object.fromEntries(
        readFileSync(path, "utf8")
          .split("\n")
          .filter((l) => l.includes("=") && !l.trim().startsWith("#"))
          .map((l) => {
            const [k, ...v] = l.split("=");
            return [k.trim(), v.join("=").trim().replace(/^["']|["']$/g, "")];
          }),
      )
    : {};
  const env = { ...file, ...process.env };
  const home = (p) => (p ? p.replace(/^~(?=\/)/, homedir()) : p);
  return {
    ...env,
    DIGEST_ITEMS_DIR: home(env.DIGEST_ITEMS_DIR) || join(homedir(), "llm-stack/jobs/state/items"),
    VAULT_STAGING_DIR: home(env.VAULT_STAGING_DIR) || null,
  };
}

/** Today's date in Berlin, YYYY-MM-DD: the runs are scheduled in local time. */
export function today(tz = "Europe/Berlin") {
  return new Intl.DateTimeFormat("en-CA", { timeZone: tz }).format(new Date());
}

export function argValue(args, name) {
  const hit = args.find((a) => a.startsWith(`${name}=`));
  if (hit) return hit.slice(name.length + 1);
  const i = args.indexOf(name);
  return i !== -1 && args[i + 1] && !args[i + 1].startsWith("--") ? args[i + 1] : null;
}
