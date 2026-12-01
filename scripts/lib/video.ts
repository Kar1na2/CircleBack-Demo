/**
 * Capture and encoding helpers for `pnpm record:demos`.
 * - `CdpCapture`: Chrome DevTools `Page.startScreencast` (JPEG, quality 100). Frames arrive only when something
 *   changes, so each one is written to disk with its timestamp and later shown for exactly as long as it was on
 *   screen (ffmpeg concat list with per-frame durations → constant 30 fps).
 * - Playwright's own `recordVideo` webm is the other mode; `encodeVideo` trims and re-encodes it.
 * Every output: H.264, CRF 20, preset veryfast, yuv420p, +faststart, 30 fps.
 */
import { spawnSync } from "node:child_process";
import { writeFile } from "node:fs/promises";
import path from "node:path";
import type { CDPSession, Page } from "playwright";

export const FPS = 30;
const X264 = ["-c:v", "libx264", "-preset", "veryfast", "-crf", "20", "-pix_fmt", "yuv420p", "-movflags", "+faststart"];

export function requireFfmpeg(): void {
  for (const bin of ["ffmpeg", "ffprobe"]) {
    const r = spawnSync(bin, ["-version"], { stdio: "ignore" });
    if (r.error || r.status !== 0) {
      console.error(`${bin} not found. Install it, then run pnpm record:demos again:\n  sudo apt-get update && sudo apt-get install -y ffmpeg`);
      process.exit(1);
    }
  }
}

function ffmpeg(args: string[]): void {
  const r = spawnSync("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", ...args], { encoding: "utf8" });
  if (r.status !== 0) throw new Error(`ffmpeg ${args.join(" ")}\n${r.stderr}`);
}

export function probeDuration(file: string): number {
  const r = spawnSync("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", file], {
    encoding: "utf8",
  });
  if (r.status !== 0) throw new Error(`ffprobe ${file}: ${r.stderr}`);
  return Number(r.stdout.trim());
}

type Frame = { file: string; ts: number; arrived: number };

export class CdpCapture {
  private cdp: CDPSession | null = null;
  private frames: Frame[] = [];
  private writes: Promise<void>[] = [];
  private endTs = 0;
  private firstFrame: Promise<void>;
  private gotFirst: () => void = () => {};

  constructor(private readonly dir: string) {
    this.firstFrame = new Promise((resolve) => (this.gotFirst = resolve));
  }

  async start(page: Page): Promise<void> {
    const cdp = await page.context().newCDPSession(page);
    this.cdp = cdp;
    cdp.on("Page.screencastFrame", (f) => {
      const file = path.join(this.dir, `f${String(this.frames.length).padStart(6, "0")}.jpg`);
      // metadata.timestamp is the compositor's frame time (seconds); fall back to arrival time.
      const arrived = Date.now() / 1000;
      this.frames.push({ file, ts: f.metadata.timestamp ?? arrived, arrived });
      this.writes.push(writeFile(file, Buffer.from(f.data, "base64")));
      this.gotFirst();
      cdp.send("Page.screencastFrameAck", { sessionId: f.sessionId }).catch(() => {});
    });
    await cdp.send("Page.startScreencast", { format: "jpeg", quality: 100, maxWidth: 1440, maxHeight: 900, everyNthFrame: 1 });
    await Promise.race([this.firstFrame, new Promise((r) => setTimeout(r, 3000))]);
    if (this.frames.length === 0) throw new Error("CDP screencast produced no frame");
  }

  /** Stops the capture; the last frame stays on screen until now. */
  async stop(): Promise<void> {
    const last = this.frames[this.frames.length - 1];
    // Frame timestamps come from the browser's clock: the last frame lasts from its own timestamp for as long as
    // it has been on screen by this process's clock.
    const sinceLast = last ? Date.now() / 1000 - last.arrived : 0;
    await this.cdp?.send("Page.stopScreencast");
    this.endTs = last ? last.ts + Math.max(sinceLast, 0.05) : 0;
    await Promise.all(this.writes);
  }

  get frameCount(): number {
    return this.frames.length;
  }

  /** Writes the frames as a constant-30 fps H.264 MP4. */
  async encode(out: string): Promise<void> {
    if (this.frames.length === 0) throw new Error("no frames captured");
    const lines = ["ffconcat version 1.0"];
    this.frames.forEach((f, i) => {
      const next = i + 1 < this.frames.length ? this.frames[i + 1].ts : this.endTs;
      lines.push(`file '${path.basename(f.file)}'`, `duration ${Math.max(next - f.ts, 0.001).toFixed(6)}`);
    });
    // The concat demuxer drops the last entry's duration unless the file is repeated.
    lines.push(`file '${path.basename(this.frames[this.frames.length - 1].file)}'`);
    const list = path.join(this.dir, "frames.ffconcat");
    await writeFile(list, lines.join("\n"));
    ffmpeg(["-f", "concat", "-safe", "0", "-i", list, "-vf", `fps=${FPS},format=yuv420p`, ...X264, out]);
  }
}

/** Playwright's recordVideo webm → MP4, starting `trimSec` in (the blank frames before the title card). */
export function encodeVideo(input: string, out: string, trimSec: number): void {
  ffmpeg(["-ss", trimSec.toFixed(3), "-i", input, "-vf", `fps=${FPS},format=yuv420p`, ...X264, out]);
}

/** Joins clips with a still card (PNG) of `cardSec` between each pair. */
export function joinWithCards(clips: string[], cards: string[], cardSec: number, out: string): void {
  const inputs: string[] = [];
  const labels: string[] = [];
  const filters: string[] = [];
  let n = 0;
  clips.forEach((clip, i) => {
    if (i > 0) {
      inputs.push("-loop", "1", "-framerate", String(FPS), "-t", String(cardSec), "-i", cards[i - 1]);
      filters.push(`[${n}:v]fps=${FPS},format=yuv420p,setsar=1[v${n}]`);
      labels.push(`[v${n}]`);
      n++;
    }
    inputs.push("-i", clip);
    filters.push(`[${n}:v]fps=${FPS},format=yuv420p,setsar=1[v${n}]`);
    labels.push(`[v${n}]`);
    n++;
  });
  const graph = `${filters.join(";")};${labels.join("")}concat=n=${n}:v=1:a=0[out]`;
  ffmpeg([...inputs, "-filter_complex", graph, "-map", "[out]", ...X264, out]);
}

/** One frame every `everySec` seconds → `<dir>/<prefix>-NN.png`. */
export function extractFrames(video: string, dir: string, prefix: string, everySec: number): void {
  ffmpeg(["-i", video, "-vf", `fps=1/${everySec}`, path.join(dir, `${prefix}-%02d.png`)]);
}

/** Single frames at the given times (for reviewing each caption). */
export function frameAt(video: string, sec: number, out: string): void {
  ffmpeg(["-ss", sec.toFixed(3), "-i", video, "-frames:v", "1", out]);
}
