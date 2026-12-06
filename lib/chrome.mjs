/** HTML → PNG through whatever Chrome is on the machine. No npm dependency. */

import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const MAC = [
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/Applications/Chromium.app/Contents/MacOS/Chromium",
  "/Applications/Brave Browser.app/Contents/MacOS/Brave Browser",
  "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
];

export function findChrome(env = process.env) {
  if (env.CHROME_BIN && existsSync(env.CHROME_BIN)) return env.CHROME_BIN;
  for (const p of MAC) if (existsSync(p)) return p;
  // Playwright's download, when there is one (CI, cloud sessions).
  const pw = env.PLAYWRIGHT_BROWSERS_PATH || "/opt/pw-browsers";
  if (existsSync(pw)) {
    for (const d of readdirSync(pw).filter((d) => /^chromium-\d+$/.test(d)).sort().reverse()) {
      for (const sub of ["chrome-linux64/chrome", "chrome-linux/chrome"]) if (existsSync(join(pw, d, sub))) return join(pw, d, sub);
    }
  }
  for (const name of ["google-chrome", "chromium", "chromium-browser"]) {
    const r = spawnSync("which", [name], { encoding: "utf8" });
    if (r.status === 0 && r.stdout.trim()) return r.stdout.trim();
  }
  return null;
}

/** Screenshot `html` at width × height (CSS px) into `pngPath`. scale 2 = 2160 × 2700. */
export function htmlToPng(html, pngPath, { width, height, scale = 1, chrome = findChrome() } = {}) {
  if (!chrome) throw new Error("no Chrome found: install Google Chrome or set CHROME_BIN in .env.local");
  const dir = mkdtempSync(join(tmpdir(), "visual-"));
  try {
    const file = join(dir, "page.html");
    writeFileSync(file, html);
    execFileSync(
      chrome,
      [
        "--headless=new", "--no-sandbox", "--disable-gpu", "--hide-scrollbars",
        `--user-data-dir=${join(dir, "profile")}`,
        `--window-size=${width},${height}`,
        `--force-device-scale-factor=${scale}`,
        "--virtual-time-budget=2000",
        `--screenshot=${pngPath}`,
        `file://${file}`,
      ],
      { stdio: "pipe", timeout: 60_000 },
    );
    if (!existsSync(pngPath)) throw new Error("Chrome ran but wrote no screenshot");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
