/**
 * pnpm screenshots: captures every perspective (/meetings/:id/as/:attendeeId) and every compare page at
 * 1440×900 into screenshots/. Before each capture it clicks one evidence chip and checks that the transcript
 * highlighted exactly that chip's quote. It needs a running app (`pnpm build && pnpm start`, or `pnpm dev`)
 * at APP_BASE_URL, and reads the meeting list from GET /api/meetings. It never calls the LLM itself.
 */
import "./lib/env";
import { mkdir } from "node:fs/promises";
import path from "node:path";
import { chromium, type Locator, type Page } from "playwright";
import { meetingListSchema } from "@/lib/perspectives/types";

const BASE = (process.env.APP_BASE_URL ?? "http://localhost:3000").replace(/\/$/, "");
const OUT = path.join(process.cwd(), "screenshots");
const VIEWPORT = { width: 1440, height: 900 };

async function main() {
  const res = await fetch(`${BASE}/api/meetings`).catch(() => null);
  if (!res?.ok) {
    console.error(`No app at ${BASE} (GET /api/meetings ${res ? res.status : "unreachable"}). Start it first: pnpm build && pnpm start`);
    process.exit(1);
  }
  const { meetings } = meetingListSchema.parse(await res.json());
  if (meetings.length === 0) {
    console.error("No meetings stored. Run pnpm seed first.");
    process.exit(1);
  }

  await mkdir(OUT, { recursive: true });
  const browser = await chromium.launch();
  const context = await browser.newContext({ viewport: VIEWPORT, deviceScaleFactor: 1 });
  const page = await context.newPage();
  const problems: string[] = [];
  page.on("pageerror", (err) => problems.push(`page error on ${page.url()}: ${err.message}`));
  page.on("console", (msg) => {
    if (msg.type() === "error") problems.push(`console error on ${page.url()}: ${msg.text()}`);
  });

  await page.goto(`${BASE}/`, { waitUntil: "networkidle" });
  await page.locator("[data-meeting]").first().waitFor();
  await shoot(page, "home.png");
  let count = 1;
  for (const m of meetings) {
    for (const a of m.attendees.filter((x) => x.role !== null)) {
      await open(page, `/meetings/${m.id}/as/${a.id}`);
      await clickChipAndVerify(page, page.locator('[data-pane="sections"] [data-evidence-chip]').first());
      await shoot(page, `as--${m.id}--${a.id}.png`);
      count++;
    }

    await open(page, `/meetings/${m.id}/compare`);
    await clickChipAndVerify(page, page.locator('[data-pane="right"] [data-evidence-chip]').first());
    await shoot(page, `compare--${m.id}.png`);
    await page.keyboard.press("d");
    await page.locator("[data-director-strip]").waitFor();
    await shoot(page, `compare--${m.id}--director.png`);
    count += 2;
  }

  await browser.close();
  if (problems.length > 0) {
    console.error(problems.join("\n"));
    process.exit(1);
  }
  console.log(`${count} screenshots in ${path.relative(process.cwd(), OUT)}/`);
}

/** Opens a page and checks SWR revalidated it from its API route (200, parsed, no refresh error shown). */
async function open(page: Page, route: string) {
  const apiPath = route.replace(/^\/meetings\/([^/]+)\/as\/([^/]+)$/, "/api/meetings/$1/views/$2").replace(
    /^\/meetings\/([^/]+)\/compare$/,
    "/api/meetings/$1/compare",
  );
  const revalidated = page.waitForResponse((r) => new URL(r.url()).pathname === apiPath, { timeout: 10_000 });
  const res = await page.goto(`${BASE}${route}`, { waitUntil: "networkidle" });
  if (!res?.ok()) throw new Error(`${route}: HTTP ${res?.status()}`);
  const api = await revalidated;
  if (!api.ok()) throw new Error(`${route}: SWR revalidation ${apiPath} returned ${api.status()}`);
  await page.locator("[data-evidence-chip]").first().waitFor();
  if ((await page.locator("[data-refresh-error]").count()) > 0) throw new Error(`${route}: SWR refresh error shown`);
}

/** Clicks the chip, then checks the transcript scrolled to its segment and highlighted exactly its quote. */
async function clickChipAndVerify(page: Page, chip: Locator) {
  const segment = await chip.getAttribute("data-segment");
  const title = await chip.getAttribute("title");
  await chip.click();
  await page.waitForTimeout(700); // smooth scroll settles; the flash lasts 2s
  const row = page.locator(`#seg-${segment}`);
  const mark = row.locator("mark[data-quote-highlight]");
  const marked = await mark.textContent();
  const expected = title?.replace(/^“|”$/g, "");
  if (marked === null || !expected || marked.toLowerCase() !== expected.toLowerCase()) {
    throw new Error(`${page.url()}: segment ${segment} highlights ${JSON.stringify(marked)}, expected ${JSON.stringify(expected)}`);
  }
  const box = await row.boundingBox();
  const panel = await page.locator("[data-transcript]").boundingBox();
  if (!box || !panel || box.y < panel.y || box.y + box.height > panel.y + panel.height) {
    throw new Error(`${page.url()}: segment ${segment} is not scrolled into the transcript's view`);
  }
}

async function shoot(page: Page, file: string) {
  await page.screenshot({ path: path.join(OUT, file) });
  console.log(`  ${file}`);
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
