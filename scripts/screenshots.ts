/**
 * pnpm screenshots [--base-url URL] [--static]
 * Captures every perspective (/meetings/:id/as/:attendeeId) and every compare page at 1440×900. Before each capture
 * it clicks one evidence chip and checks that the transcript highlighted exactly that chip's quote. It first checks
 * that every link on `/` navigates from its prefetch, and it runs the approve flow (approve → reload → reset).
 * - Full app (default): needs `pnpm build && pnpm start` at BASE_URL / APP_BASE_URL; meetings come from
 *   GET /api/meetings; every page must revalidate through its API route. Output: screenshots/.
 * - `--static`: the exported demo (`pnpm build:static`, `pnpm serve:static`), e.g.
 *   `--base-url http://localhost:4173/follow-through`. Meetings come from the fixtures; no page may call /api;
 *   approvals live in the browser and are reset with the Reset demo button. Output: screenshots/static/.
 * It never calls the LLM.
 */
import "./lib/env";
import { readdirSync, readFileSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import path from "node:path";
import { chromium, type Locator, type Page, type Request } from "playwright";
import { circlebackMeetingSchema } from "@/lib/circleback/schema";
import { meetingContextSchema } from "@/lib/meetings/context";
import { buildMeetingRecords } from "@/lib/meetings/records";
import { meetingListSchema } from "@/lib/perspectives/types";

const argValue = (name: string) => {
  const i = process.argv.indexOf(name);
  return i > 0 ? process.argv[i + 1] : undefined;
};
const STATIC = process.argv.includes("--static");
const BASE = (argValue("--base-url") ?? process.env.BASE_URL ?? process.env.APP_BASE_URL ?? "http://localhost:3000").replace(/\/$/, "");
const OUT = path.join(process.cwd(), "screenshots", ...(STATIC ? ["static"] : []));
const VIEWPORT = { width: 1440, height: 900 };
/** The static export uses trailing slashes (`trailingSlash: true`). */
const url = (route: string) => `${BASE}${route}${STATIC && !route.endsWith("/") ? "/" : ""}`;

type MeetingList = { id: string; attendees: { id: string; role: string | null; side: "internal" | "external" }[] }[];

/** The static demo's meetings, from the same fixture files its build reads (no API to ask). */
function fixtureMeetings(): MeetingList {
  const read = (...p: string[]): unknown => JSON.parse(readFileSync(path.join("fixtures", ...p), "utf8"));
  return readdirSync(path.join("fixtures", "payloads"))
    .filter((f) => f.endsWith(".json"))
    .map((f) => {
      const payload = circlebackMeetingSchema.parse(read("payloads", f));
      const built = buildMeetingRecords(payload, meetingContextSchema.parse(read("context", f)));
      if (!built.ok) throw new Error(built.reason);
      return { id: payload.id, createdAt: payload.createdAt, attendees: built.records.attendees };
    })
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

async function main() {
  let meetings: MeetingList;
  if (STATIC) {
    meetings = fixtureMeetings();
    const res = await fetch(url("/")).catch(() => null);
    if (!res?.ok) {
      console.error(`No static site at ${BASE}/ (${res ? res.status : "unreachable"}). Run pnpm build:static, then pnpm serve:static.`);
      process.exit(1);
    }
  } else {
    const res = await fetch(`${BASE}/api/meetings`).catch(() => null);
    if (!res?.ok) {
      console.error(`No app at ${BASE} (GET /api/meetings ${res ? res.status : "unreachable"}). Start it first: pnpm build && pnpm start`);
      process.exit(1);
    }
    meetings = meetingListSchema.parse(await res.json()).meetings;
  }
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

  const links = await checkInstantNavigation(page);
  console.log(`  instant navigation: ${links} View-as/Compare links render from their prefetch (no server render on click)`);

  await page.goto(url("/"), { waitUntil: "networkidle" });
  await page.locator("[data-meeting]").first().waitFor();
  if (STATIC && (await page.locator("[data-static-footer]").count()) === 0) throw new Error("static footer line missing");
  await shoot(page, "home.png");
  let count = 1;
  for (const m of meetings) {
    for (const a of m.attendees.filter((x) => x.role !== null)) {
      await open(page, `/meetings/${m.id}/as/${a.id}`);
      await clickChipAndVerify(page, page.locator('[data-pane="sections"] [data-evidence-chip]').first());
      await shoot(page, `as--${m.id}--${a.id}.png`);
      count++;
      if (a.side === "internal") {
        await jumpToActions(page, "main", '[data-pane="sections"]');
        await shoot(page, `as--${m.id}--${a.id}--actions.png`);
        count++;
      }
      // Empty sections are one muted line at the bottom, never an empty card.
      const emptyCards = await page.locator('[data-pane="sections"] section[data-section]', { hasText: "Nothing here" }).count();
      if (emptyCards > 0) throw new Error(`${a.id}: ${emptyCards} empty section card(s) rendered`);
      if (a.side !== "internal" && (await page.locator('[data-section="proposed-actions"]').count()) > 0) {
        throw new Error(`${a.id} is external but sees proposed actions`);
      }
    }

    await open(page, `/meetings/${m.id}/compare`);
    const drawer = page.locator("[data-transcript-drawer]");
    if ((await drawer.getAttribute("data-transcript-drawer")) !== "closed") throw new Error(`${m.id}: drawer not collapsed on load`);
    if ((await page.locator("[data-director-strip]").count()) > 0) throw new Error(`${m.id}: director strip on by default`);
    if ((await page.locator("[data-pane] section[data-section]", { hasText: "Nothing here" }).count()) > 0) {
      throw new Error(`${m.id}: a compare pane renders an empty section card`);
    }
    await clickChipAndVerify(page, page.locator('[data-pane="right"] [data-evidence-chip]').first());
    const drawerBox = await drawer.boundingBox();
    if ((await drawer.getAttribute("data-transcript-drawer")) !== "open" || !drawerBox || drawerBox.height > 220) {
      throw new Error(`${m.id}: a chip must open the drawer at most 220px tall (got ${drawerBox?.height})`);
    }
    await shoot(page, `compare--${m.id}.png`);
    await page.keyboard.press("d");
    await page.locator("[data-director-strip]").waitFor();
    await shoot(page, `compare--${m.id}--director.png`);
    await jumpToActions(page, '[data-pane="left"]', '[data-pane="left"] > .overflow-y-auto');
    await shoot(page, `compare--${m.id}--actions.png`);
    count += 3;
  }

  count += await checkApproveFlow(page);

  await browser.close();
  if (problems.length > 0) {
    console.error(problems.join("\n"));
    process.exit(1);
  }
  console.log(`${count} screenshots in ${path.relative(process.cwd(), OUT)}/`);
}

/**
 * Every View-as and Compare link on `/` must be fully prefetched: after the prefetches settle, a click renders the
 * destination (an evidence chip is visible) without any server render request (`?_rsc=` or a document). The only
 * request allowed is SWR's revalidation of /api/*, plus static code chunks.
 */
async function checkInstantNavigation(page: Page): Promise<number> {
  await page.goto(url("/"), { waitUntil: "networkidle" });
  const hrefs = await page
    .locator('[data-meeting] a[href*="/meetings/"]')
    .evaluateAll((as) => as.map((a) => a.getAttribute("href") ?? ""));
  for (const href of hrefs) {
    await page.goto(url("/"), { waitUntil: "networkidle" });
    await page.waitForTimeout(300); // let the per-link prefetches finish
    const serverRenders: string[] = [];
    const onRequest = (r: Request) => {
      const u = new URL(r.url());
      // Code chunks (under the base path in the static export) and the full app's SWR revalidation are allowed.
      if (u.pathname.startsWith("/api/") || u.pathname.includes("/_next/static/")) return;
      serverRenders.push(u.pathname + u.search);
    };
    page.on("request", onRequest);
    await page.locator(`a[href="${href}"]`).click();
    await page.locator("[data-evidence-chip]").first().waitFor({ timeout: 2000 });
    await page.waitForTimeout(300);
    page.off("request", onRequest);
    if (serverRenders.length > 0) throw new Error(`${href} is not instant: the click requested ${serverRenders.join(", ")}`);
  }
  return hrefs.length;
}

/**
 * Clicks "Proposed actions (N)" (the one inside `linkScope`) and checks it scrolled the panel to the top of the
 * scrolling pane, and that N matches the cards in the panel.
 */
async function jumpToActions(page: Page, linkScope: string, scrollerSelector: string) {
  const link = page.locator(linkScope).locator("[data-actions-link]");
  const n = Number(/\((\d+)\)/.exec((await link.textContent()) ?? "")?.[1]);
  const pane = page.locator(scrollerSelector);
  const cards = await pane.locator("[data-proposal]").count();
  if (n !== cards) throw new Error(`${page.url()}: the link says ${n} proposed actions, the panel has ${cards}`);
  await link.click();
  await page.waitForTimeout(700);
  const panel = await pane.locator('[data-section="proposed-actions"]').boundingBox();
  const scroller = await page.locator(scrollerSelector).boundingBox();
  // At the top of the pane, or (when the panel is short and last) the pane scrolled to its end with the panel in view.
  const atEnd = await page
    .locator(scrollerSelector)
    .evaluate((el) => Math.ceil(el.scrollTop + el.clientHeight) >= el.scrollHeight - 1);
  const atTop = panel && scroller && panel.y >= scroller.y - 1 && panel.y <= scroller.y + 40;
  const fullyVisible = panel && scroller && panel.y >= scroller.y - 1 && panel.y + panel.height <= scroller.y + scroller.height + 1;
  if (!(atTop || (atEnd && fullyVisible))) {
    throw new Error(`${page.url()}: "Proposed actions (${n})" did not scroll the panel to the top of ${scrollerSelector}`);
  }
}

/**
 * The approve flow on Maya's view: edit the email subject, approve it (toast "Sent (mock)"), approve the CRM update
 * (toast "Sent to CRM (mock)"), reload (both stay approved, edited subject kept), then demo reset (both proposed
 * again, original subject back). Leaves every proposal in the "proposed" state.
 */
async function checkApproveFlow(page: Page): Promise<number> {
  const route = "/meetings/mtg_sales_ledgerline/as/maya-chen";
  const email = page.locator('[data-proposal="email_draft"]');
  const crm = page.locator('[data-proposal="crm_update"]');
  const status = async (card: Locator) => card.getAttribute("data-status");

  await open(page, route);
  await reset(page);
  await page.reload({ waitUntil: "networkidle" });
  await email.scrollIntoViewIfNeeded();
  const subject = email.getByLabel("Email subject");
  const original = await subject.inputValue();
  await subject.fill(`${original} (edited)`);
  await email.locator("[data-approve]").click();
  await page.locator('[data-toast="ok"]', { hasText: "Sent (mock)" }).waitFor({ timeout: 5000 });
  await email.locator("[data-approved]").waitFor();
  await page.locator('[data-pane="sections"]').evaluate((el) => (el.scrollTop = el.scrollHeight));
  await shoot(page, "approve--email.png");
  await crm.locator("[data-approve]").click();
  await page.locator('[data-toast="ok"]', { hasText: "Sent to CRM (mock)" }).waitFor({ timeout: 5000 });

  await page.reload({ waitUntil: "networkidle" });
  if ((await status(email)) !== "approved" || (await status(crm)) !== "approved") {
    throw new Error("approved proposals did not survive a reload");
  }
  if ((await email.getByLabel("Email subject").inputValue()) !== `${original} (edited)`) {
    throw new Error("the approved email lost its edit after a reload");
  }
  await page.locator('[data-pane="sections"]').evaluate((el) => (el.scrollTop = el.scrollHeight));
  await shoot(page, "approve--after-reload.png");

  await reset(page);
  await page.reload({ waitUntil: "networkidle" });
  if ((await status(email)) !== "proposed" || (await status(crm)) !== "proposed") throw new Error("demo reset did not apply");
  if ((await email.getByLabel("Email subject").inputValue()) !== original) throw new Error("reset kept the edited subject");
  console.log("  approve flow: edit → approve → toast → reload keeps approved + edit → reset restores the draft");
  return 2;
}

/** Full app: POST /api/demo/reset. Static demo: the Reset demo button (approvals live in the browser). */
async function reset(page: Page) {
  if (STATIC) {
    await page.locator("[data-reset-demo]").click();
    await page.locator("[data-reset-demo]", { hasText: "Demo reset" }).waitFor();
    return;
  }
  const res = await fetch(`${BASE}/api/demo/reset`, { method: "POST" });
  if (!res.ok) throw new Error(`demo reset: HTTP ${res.status}`);
}

/**
 * Opens a page. Full app: checks SWR revalidated it from its API route (200, parsed, no refresh error shown).
 * Static demo: checks the page made no /api request at all (the data is all in the export).
 */
async function open(page: Page, route: string) {
  if (STATIC) {
    const apiCalls: string[] = [];
    const onRequest = (r: Request) => {
      if (new URL(r.url()).pathname.includes("/api/")) apiCalls.push(r.url());
    };
    page.on("request", onRequest);
    const res = await page.goto(url(route), { waitUntil: "networkidle" });
    page.off("request", onRequest);
    if (!res?.ok()) throw new Error(`${route}: HTTP ${res?.status()}`);
    if (apiCalls.length > 0) throw new Error(`${route}: the static demo called ${apiCalls.join(", ")}`);
    await page.locator("[data-evidence-chip]").first().waitFor();
    if ((await page.locator("[data-static-footer]").count()) === 0) throw new Error(`${route}: static footer line missing`);
    return;
  }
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
