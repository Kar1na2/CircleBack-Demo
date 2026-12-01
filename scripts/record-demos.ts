/**
 * pnpm record:demos [--capture cdp|playwright] [--only sales,review] [--rebuild] [--out dir]
 *
 * Records the three captioned demo videos (no voiceover) from the shot lists in scripts/demo-script.ts:
 * videos/sales.mp4, review.mp4, interview.mp4, full-tour.mp4 (the three joined by 1.5 s divider cards), one frame
 * every 5 s in videos/frames/, plus one frame per caption (`<clip>-caption-NN.png`) and a caption timeline
 * (`videos/<clip>.timeline.json`) for review. videos/ is gitignored; `--out dir` writes elsewhere.
 *
 * Site: BASE_URL if set (the static demo or the full app). Otherwise the static export in out/ is served locally
 * under its GitHub Pages base path (PAGES_BASE_PATH, default `/<repo name>` from demo-links.json) with
 * scripts/serve-static.ts; out/ is rebuilt first (`pnpm build:static`) when it is missing, was built for another
 * base path, is older than the sources, or `--rebuild` is passed. Note: build:static reuses .next/ as scratch, so
 * run `pnpm build` again before `pnpm start`.
 *
 * Capture: `cdp` (default) = Chrome DevTools screencast, JPEG quality 100, frames → ffmpeg at a fixed 30 fps.
 * `playwright` = Playwright's recordVideo webm, trimmed and re-encoded. See docs/PROGRESS.md for the comparison.
 *
 * Every scenario gets a fresh browser context (clean localStorage, so nothing starts approved; on the full app the
 * outbox is reset through /api/demo/reset). The run fails on any page or console error, on a caption that covers
 * what it points at or runs past 2 lines, and on a clip more than 15 s off its target length.
 */
import "./lib/env";
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { mkdir, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import path from "node:path";
import { chromium, type Browser, type Locator, type Page } from "playwright";
import { CARD_MS, SCENARIOS, captionHoldMs, type Action, type Scenario, type Target } from "./demo-script";
import { OVERLAY_JS, type CaptionPlacement } from "./lib/rec-overlay";
import {
  CdpCapture,
  encodeVideo,
  extractFrames,
  frameAt,
  joinWithCards,
  probeDuration,
  requireFfmpeg,
} from "./lib/video";

const argValue = (name: string) => {
  const i = process.argv.indexOf(name);
  return i > 0 ? process.argv[i + 1] : undefined;
};

const VIEWPORT = { width: 1440, height: 900 };
const VIDEOS = path.resolve(argValue("--out") ?? "videos");
const FRAMES = path.join(VIDEOS, "frames");
const DIVIDER_SEC = 1.5;
const FRAME_EVERY_SEC = 5;
const TOLERANCE_SEC = 15;
const CARD_FADE_MS = 450;

const CAPTURE = (argValue("--capture") ?? "cdp") as "cdp" | "playwright";
const ONLY = argValue("--only")?.split(",");
const REBUILD = process.argv.includes("--rebuild");

const sleep = (ms: number) => new Promise((r) => setTimeout(r, Math.max(0, ms)));

type CaptionLog = { text: string; start: number; end: number; positions: string[] };
type Recorded = { scenario: Scenario; file: string; duration: number; captions: CaptionLog[] };

// ── Site ────────────────────────────────────────────────────────────────────────────────────────

function demoLinks(): { repo: string } {
  const links = JSON.parse(readFileSync("demo-links.json", "utf8")) as { repo?: unknown };
  if (typeof links.repo !== "string" || !/^https?:\/\//.test(links.repo)) {
    throw new Error("demo-links.json has no repo URL; the end card needs it");
  }
  return { repo: links.repo };
}

function defaultBasePath(repo: string): string {
  const fromEnv = process.env.PAGES_BASE_PATH;
  if (fromEnv !== undefined) return fromEnv.replace(/\/$/, "");
  return `/${new URL(repo).pathname.split("/").filter(Boolean).pop() ?? ""}`;
}

/** The base path out/ was exported with, read from its asset URLs (null when there is no export). */
function exportedBasePath(): string | null {
  const index = path.join("out", "index.html");
  if (!existsSync(index)) return null;
  const m = /(?:src|href)="([^"]*?)\/_next\/static\//.exec(readFileSync(index, "utf8"));
  return m ? m[1] : null;
}

/** Newest modification time of anything the static export is built from. */
function newestSource(): number {
  let newest = 0;
  const visit = (p: string) => {
    if (!existsSync(p)) return;
    const s = statSync(p);
    if (s.isDirectory()) {
      for (const e of readdirSync(p)) if (e !== "generated" && e !== "node_modules") visit(path.join(p, e));
    } else newest = Math.max(newest, s.mtimeMs);
  };
  for (const p of ["app", "components", "lib", "fixtures", "public", "next.config.ts", "demo-links.json", "package.json"]) visit(p);
  return newest;
}

async function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = createServer();
    srv.once("error", reject);
    srv.listen(0, () => {
      const addr = srv.address();
      srv.close(() => (typeof addr === "object" && addr ? resolve(addr.port) : reject(new Error("no port"))));
    });
  });
}

/** BASE_URL, or the static export served locally under its base path (built first if needed). */
async function startSite(repo: string): Promise<{ home: string; server: ChildProcess | null }> {
  if (process.env.BASE_URL) return { home: `${process.env.BASE_URL.replace(/\/$/, "")}/`, server: null };
  const base = defaultBasePath(repo);
  const exported = exportedBasePath();
  const stale = exported !== null && newestSource() > statSync(path.join("out", "index.html")).mtimeMs;
  if (REBUILD || exported !== base || stale) {
    const why = REBUILD ? "--rebuild" : exported === null ? "no export yet" : exported !== base ? `built for "${exported}"` : "sources changed";
    console.log(`Building the static demo for ${base || "/"} (${why}) …`);
    const r = spawnSync("pnpm", ["build:static"], { stdio: "inherit", env: { ...process.env, PAGES_BASE_PATH: base } });
    if (r.status !== 0) throw new Error("pnpm build:static failed");
  }
  const port = await freePort();
  const server = spawn(path.join("node_modules", ".bin", "tsx"), ["scripts/serve-static.ts", "--port", String(port)], {
    env: { ...process.env, PAGES_BASE_PATH: base },
    stdio: ["ignore", "ignore", "inherit"],
  });
  const home = `http://localhost:${port}${base}/`;
  for (let i = 0; i < 100; i++) {
    const ok = await fetch(home).then((r) => r.ok).catch(() => false);
    if (ok) return { home, server };
    await sleep(100);
  }
  server.kill();
  throw new Error(`static server did not come up at ${home}`);
}

// ── Playing a scenario ──────────────────────────────────────────────────────────────────────────

class Player {
  private avoid: string[] = [];
  private caption: CaptionLog | null = null;
  readonly captions: CaptionLog[] = [];

  constructor(
    private readonly page: Page,
    private readonly scenario: Scenario,
    private readonly t0: number,
    private readonly problems: string[],
  ) {}

  private now(): number {
    return (Date.now() - this.t0) / 1000;
  }

  private locate(t: Target): Locator {
    const loc = this.page.locator(t.css, t.text ? { hasText: t.text } : undefined).nth(t.nth ?? 0);
    return t.inner ? loc.locator(t.inner).first() : loc;
  }

  private describe(t: Target): string {
    return `${t.css}${t.text ? ` "${t.text}"` : ""}${t.inner ? ` ${t.inner}` : ""}`;
  }

  private check(placed: CaptionPlacement, when: string) {
    if (!this.caption) return;
    const where = `${this.scenario.name}: caption "${this.caption.text}" (${when})`;
    if (placed.conflicts.length > 0) this.problems.push(`${where} covers ${placed.conflicts.join(", ")}`);
    if (placed.lines > 2) this.problems.push(`${where} runs to ${placed.lines} lines`);
    const last = this.caption.positions[this.caption.positions.length - 1];
    if (last !== placed.pos) this.caption.positions.push(placed.pos);
  }

  private async place(when: string) {
    if (!this.caption) return;
    this.check(await this.page.evaluate((avoid) => window.__rec.place(avoid), this.avoid), when);
  }

  private async glide(p: { x: number; y: number }) {
    const ms = this.scenario.pace.glideMs;
    await this.page.evaluate((a) => window.__rec.cursorTo(a.x, a.y, a.ms), { x: p.x, y: p.y, ms });
    await this.page.mouse.move(p.x, p.y);
  }

  private async ready(t: Target): Promise<Locator> {
    const loc = this.locate(t);
    try {
      await loc.waitFor({ state: "visible", timeout: 10_000 });
    } catch {
      throw new Error(`${this.scenario.name}: no visible element for ${this.describe(t)}`);
    }
    await loc.evaluate((el) => window.__rec.ensureVisible(el));
    return loc;
  }

  private async waitFor(selector: string) {
    const w = this.page.locator(selector).first();
    await w.waitFor({ state: "visible", timeout: 10_000 });
    await w.evaluate((el) => window.__rec.settle(el));
  }

  async act(a: Action) {
    const pace = this.scenario.pace;
    switch (a.type) {
      case "click": {
        const loc = await this.ready(a.target);
        await loc.evaluate((el) => window.__rec.setClick(el));
        await this.place(`before clicking ${this.describe(a.target)}`);
        const p = await loc.evaluate((el) => window.__rec.anchor(el, "click"));
        if (!p) throw new Error(`${this.scenario.name}: ${this.describe(a.target)} is not on screen`);
        await this.glide(p);
        if (!(await loc.evaluate((el, at) => window.__rec.hits(el, at.x, at.y), p))) {
          throw new Error(`${this.scenario.name}: something covers ${this.describe(a.target)} at ${p.x},${p.y}`);
        }
        await this.page.evaluate((at) => window.__rec.ripple(at.x, at.y), p);
        await this.page.mouse.click(p.x, p.y);
        // The hand moves off what it clicked, so the result ("Approved", an active chip) isn't under the dot.
        const away = { x: p.x + 26, y: p.y + 30 };
        await this.page.evaluate((at) => window.__rec.cursorTo(at.x, at.y, 350), away);
        await this.page.mouse.move(away.x, away.y);
        if (a.waitFor) await this.waitFor(a.waitFor);
        await this.page.evaluate(() => window.__rec.setClick(null));
        await this.place(`after clicking ${this.describe(a.target)}`);
        await sleep(pace.afterClickMs);
        return;
      }
      case "point": {
        const loc = await this.ready(a.target);
        await loc.evaluate((el) => window.__rec.point(el, false));
        await this.place(`pointing at ${this.describe(a.target)}`);
        const p = await loc.evaluate((el) => window.__rec.anchor(el, "point"));
        if (!p) throw new Error(`${this.scenario.name}: ${this.describe(a.target)} is not on screen`);
        await this.glide(p);
        await loc.evaluate((el) => window.__rec.point(el, true));
        await sleep(a.dwellMs ?? pace.pointMs);
        return;
      }
      case "press": {
        // Like clicking on empty space first: no keyboard focus ring on whatever was clicked last.
        await this.page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
        await this.page.keyboard.press(a.key);
        if (a.waitFor) await this.waitFor(a.waitFor);
        await this.place(`after pressing ${a.key}`);
        await sleep(300);
        return;
      }
      case "wait":
        await sleep(a.ms);
        return;
    }
  }

  async card(text: string, fadeMs: number) {
    await this.page.evaluate((a) => window.__rec.card(a.text, null, a.fadeMs), { text, fadeMs });
  }

  async shot(step: Extract<Scenario["steps"][number], { type: "shot" }>) {
    const pace = this.scenario.pace;
    for (const a of step.before ?? []) await this.act(a);
    this.avoid = step.avoid ?? [];
    this.caption = { text: step.caption, start: this.now(), end: 0, positions: [] };
    const shownAt = Date.now();
    const placed = await this.page.evaluate((a) => window.__rec.caption(a.text, a.avoid), { text: step.caption, avoid: this.avoid });
    this.check(placed, "shown");
    for (const a of step.during ?? []) await this.act(a);
    const held = Date.now() - shownAt;
    await sleep(Math.max(captionHoldMs(step.caption) - held, pace.lingerMs));
    this.caption.end = this.now();
    this.captions.push(this.caption);
    this.caption = null;
    await this.page.evaluate(() => window.__rec.hideCaption());
    await sleep(pace.gapMs);
  }
}

async function recordScenario(browser: Browser, scenario: Scenario, home: string, repo: string): Promise<Recorded> {
  const tmp = path.join(VIDEOS, `.tmp-${scenario.name}`);
  await rm(tmp, { recursive: true, force: true });
  await mkdir(tmp, { recursive: true });
  const problems: string[] = [];

  const context = await browser.newContext({
    viewport: VIEWPORT,
    deviceScaleFactor: 1,
    ...(CAPTURE === "playwright" ? { recordVideo: { dir: tmp, size: VIEWPORT } } : {}),
  });
  await context.addInitScript({ content: OVERLAY_JS });
  const pageCreated = Date.now();
  const page = await context.newPage();
  page.on("pageerror", (err) => problems.push(`${scenario.name}: page error: ${err.message}`));
  page.on("console", (msg) => {
    if (msg.type() === "error") problems.push(`${scenario.name}: console error: ${msg.text()}`);
  });

  await page.goto(home, { waitUntil: "networkidle" });
  await page.locator("[data-meeting]").first().waitFor();
  // Full app: approvals live in the database, so every proposal goes back to "proposed" before (and after) a take.
  const fullApp = (await page.locator("[data-reset-demo]").count()) === 0;
  const resetOutbox = async () => {
    const res = await fetch(new URL("api/demo/reset", home), { method: "POST" });
    if (!res.ok) throw new Error(`demo reset: HTTP ${res.status}`);
  };
  if (fullApp) {
    await resetOutbox();
    await page.reload({ waitUntil: "networkidle" });
  }

  const [title, ...rest] = scenario.steps;
  if (title?.type !== "title") throw new Error(`${scenario.name}: the first step must be the title card`);
  await page.evaluate((text) => window.__rec.card(text, null, 0), title.text);

  // Capture starts with the title card already on screen, so there are no blank frames to trim (CDP). Playwright's
  // recorder started with the page, so its webm is trimmed to this moment.
  let capture: CdpCapture | null = null;
  let trimSec = 0;
  if (CAPTURE === "cdp") {
    capture = new CdpCapture(tmp);
    await capture.start(page);
  } else {
    trimSec = (Date.now() - pageCreated) / 1000 + 0.15;
  }
  const t0 = Date.now();
  const player = new Player(page, scenario, t0, problems);
  await sleep(CARD_MS);
  await page.evaluate((ms) => window.__rec.hideCard(ms), CARD_FADE_MS);

  for (const step of rest) {
    if (step.type === "shot") await player.shot(step);
    else if (step.type === "end") {
      await player.card(step.text.replace("{repo}", repo), CARD_FADE_MS);
      await sleep(CARD_MS);
    } else throw new Error(`${scenario.name}: a title card may only come first`);
  }

  const out = path.join(VIDEOS, `${scenario.name}.mp4`);
  if (capture) {
    await capture.stop();
    await context.close();
    await capture.encode(out);
  } else {
    const video = page.video();
    await context.close();
    const webm = await video?.path();
    if (!webm) throw new Error("Playwright produced no video");
    encodeVideo(webm, out, trimSec);
  }
  await rm(tmp, { recursive: true, force: true });
  if (fullApp) await resetOutbox();
  if (problems.length > 0) throw new Error(problems.join("\n"));
  return { scenario, file: out, duration: probeDuration(out), captions: player.captions };
}

/** A still 1440×900 divider card for the full tour, drawn by the same overlay. */
async function dividerCard(browser: Browser, text: string, sub: string, file: string) {
  const context = await browser.newContext({ viewport: VIEWPORT, deviceScaleFactor: 1 });
  await context.addInitScript({ content: OVERLAY_JS });
  const page = await context.newPage();
  await page.setContent('<!doctype html><html><body style="margin:0;background:#0b0e13"></body></html>');
  await page.evaluate((a) => window.__rec.card(a.text, a.sub, 0), { text, sub });
  await page.screenshot({ path: file });
  await context.close();
}

// ── Main ────────────────────────────────────────────────────────────────────────────────────────

async function main() {
  if (CAPTURE !== "cdp" && CAPTURE !== "playwright") throw new Error(`--capture must be cdp or playwright`);
  requireFfmpeg();
  const { repo } = demoLinks();
  const scenarios = SCENARIOS.filter((s) => !ONLY || ONLY.includes(s.name));
  if (scenarios.length === 0) throw new Error(`--only matched no scenario (${SCENARIOS.map((s) => s.name).join(", ")})`);
  await mkdir(FRAMES, { recursive: true });

  const { home, server } = await startSite(repo);
  const browser = await chromium.launch();
  const recorded: Recorded[] = [];
  try {
    console.log(`Recording from ${home} (capture: ${CAPTURE})`);
    for (const s of scenarios) {
      const r = await recordScenario(browser, s, home, repo);
      recorded.push(r);
      await writeFile(path.join(VIDEOS, `${s.name}.timeline.json`), JSON.stringify(r.captions, null, 2));
      console.log(`  ${path.relative(process.cwd(), r.file)}  ${r.duration.toFixed(1)} s (target ${s.targetSec} s)`);
    }

    if (recorded.length === SCENARIOS.length) {
      const cards: string[] = [];
      for (let i = 1; i < recorded.length; i++) {
        const file = path.join(VIDEOS, `.divider-${i + 1}.png`);
        await dividerCard(browser, recorded[i].scenario.label, `Follow-through · ${i + 1} of ${recorded.length}`, file);
        cards.push(file);
      }
      const tour = path.join(VIDEOS, "full-tour.mp4");
      joinWithCards(recorded.map((r) => r.file), cards, DIVIDER_SEC, tour);
      for (const c of cards) await rm(c, { force: true });
      console.log(`  ${path.relative(process.cwd(), tour)}  ${probeDuration(tour).toFixed(1)} s`);
    }
  } finally {
    await browser.close();
    server?.kill();
  }

  // Review frames: one every 5 s, plus one in the middle of each caption.
  for (const r of recorded) {
    for (const f of readdirSync(FRAMES)) if (f.startsWith(`${r.scenario.name}-`)) await rm(path.join(FRAMES, f));
    extractFrames(r.file, FRAMES, r.scenario.name, FRAME_EVERY_SEC);
    r.captions.forEach((c, i) => {
      const at = Math.min(c.end - 0.3, c.start + Math.max(1.2, (c.end - c.start) * 0.6));
      frameAt(r.file, at, path.join(FRAMES, `${r.scenario.name}-caption-${String(i + 1).padStart(2, "0")}.png`));
    });
  }
  console.log(`  frames in ${path.relative(process.cwd(), FRAMES)}/`);

  const off = recorded.filter((r) => Math.abs(r.duration - r.scenario.targetSec) > TOLERANCE_SEC);
  if (off.length > 0) {
    console.error(off.map((r) => `${r.scenario.name}: ${r.duration.toFixed(1)} s is more than ${TOLERANCE_SEC} s off ${r.scenario.targetSec} s`).join("\n"));
    process.exit(1);
  }
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
