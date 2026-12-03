#!/usr/bin/env node
/**
 * Deterministic 60fps frame-by-frame Playwright renderer for Video Studio
 * - Smooth 3D orbit & zoom (every pointer step captured)
 * - Smooth visual touch indicator gliding to buttons & dragging sliders
 * - Live transition frames captured on every button click (zero abrupt jump-cuts)
 * - Real light control demo: power OFF/ON + continuous brightness dimming (100% -> 15% -> 100%)
 * - Interpolated & Lanczos-upscaled via ffmpeg to 1080x1920 @ 60fps
 *
 * Usage: node record-demo.mjs <projectId> [outDir]
 */
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const dataDir = path.resolve(process.env.DATA_DIR || path.join(__dirname, "..", "data"));
const styleId = process.argv[2] || "style1";
const outDir = process.argv[3] || path.join(dataDir, "work", styleId);
const cfg = JSON.parse(fs.readFileSync(path.join(dataDir, "scripts.json"), "utf8"));
const style = cfg.styles[styleId];
if (!style) {
  console.error(`Unknown styleId: ${styleId}`);
  process.exit(1);
}

const framesDir = path.join(outDir, "frames");
fs.rmSync(framesDir, { recursive: true, force: true });
fs.mkdirSync(framesDir, { recursive: true });

let chromium;
try {
  ({ chromium } = await import("playwright-core"));
} catch {
  ({ chromium } = await import("playwright"));
}

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const execPath =
  process.env.CHROMIUM_PATH ||
  (fs.existsSync("/usr/bin/chromium") ? "/usr/bin/chromium" : undefined);

const browser = await chromium.launch({
  headless: true,
  ...(execPath ? { executablePath: execPath } : {}),
  args: [
    "--no-sandbox",
    "--disable-gpu-sandbox",
    "--disable-dev-shm-usage",
    "--use-gl=angle",
    "--use-angle=swiftshader",
    "--enable-unsafe-swiftshader",
    "--enable-webgl",
    "--ignore-gpu-blocklist",
  ],
});

const context = await browser.newContext({
  viewport: { width: 540, height: 960 },
  deviceScaleFactor: 1,
});

const page = await context.newPage();
page.on("pageerror", (err) => console.error("[pageerror]", err.message));
const tStart = Date.now();
console.log(`[record-demo] Opening ${cfg.url} for ${styleId} (smooth 60fps light-control pipeline)...`);
await page.goto(cfg.url, { waitUntil: "networkidle", timeout: 30000 });

// Clean 9:16 cinema framing + subtle touch indicator for smooth UI interaction feedback
const isPureVisual = styleId === "style4";
const stagePct = isPureVisual ? "64%" : "58%";
const panePadBottom = isPureVisual ? "18px" : "72px";
await page.addStyleTag({
  content: `
    .ha-workspace { --mobile-stage-h: ${stagePct} !important; }
    .split-handle, .h3d-rooms, .h3d-list-head, .toast-msg { display: none !important; }
    .docked-pane { inset: calc(${stagePct} + 2px) 0 0 0 !important; padding: 6px 12px ${panePadBottom} !important; }
    .h3d-scenes { margin-bottom: 8px !important; }
    .h3d-grid { gap: 7px !important; }
    .h3d-tile { height: 56px !important; }
    #demo-cursor {
      position: fixed; left: 0; top: 0; width: 28px; height: 28px;
      margin-left: -14px; margin-top: -14px; border-radius: 999px;
      background: rgba(255, 255, 255, 0.24);
      border: 2px solid rgba(255, 255, 255, 0.85);
      box-shadow: 0 0 14px rgba(100, 180, 255, 0.55);
      pointer-events: none; z-index: 99999; opacity: 0;
      transform: translate3d(-100px, -100px, 0) scale(1);
    }
    #demo-cursor.visible { opacity: 1; }
    #demo-cursor.pressed {
      background: rgba(255, 200, 90, 0.45);
      border-color: #ffd26a;
      box-shadow: 0 0 22px rgba(255, 195, 70, 0.85);
    }
  `,
});

await page.evaluate(() => {
  const el = document.createElement("div");
  el.id = "demo-cursor";
  document.body.appendChild(el);
  window.dispatchEvent(new Event("resize"));
});

// Wait until Babylon.js 3D scene + GLB furniture + shadows are 100% rendered
await wait(4500);
console.log(`[record-demo] 3D ready (${((Date.now() - tStart) / 1000).toFixed(1)}s)! Capturing frames...`);

let frameIdx = 0;
let realShots = 0;
let curX = 270;
let curY = 700;
const framePath = (i) => path.join(framesDir, `f_${String(i).padStart(5, "0")}.jpg`);

async function setCursor(x, y, visible = true, pressed = false) {
  curX = x;
  curY = y;
  await page.evaluate(
    ({ x, y, visible, pressed }) => {
      const el = document.getElementById("demo-cursor");
      if (!el) return;
      el.classList.toggle("visible", visible);
      el.classList.toggle("pressed", pressed);
      el.style.transform = `translate3d(${x}px, ${y}px, 0) scale(${pressed ? 0.78 : 1})`;
    },
    { x, y, visible, pressed }
  );
}

async function snapOne() {
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => r())));
  const f = framePath(frameIdx++);
  await page.screenshot({ path: f, type: "jpeg", quality: 90 });
  realShots++;
  if (realShots % 20 === 0) {
    console.log(`[record-demo] ${realShots} unique shots captured (${frameIdx} timeline frames, ${((Date.now() - tStart) / 1000).toFixed(1)}s)`);
  }
  return f;
}

// Instant static hold using hard-linked copies of the last settled frame
async function hold(frames) {
  const src = await snapOne();
  for (let i = 1; i < frames; i++) {
    fs.linkSync(src, framePath(frameIdx++));
  }
}

// Smoothly glide cursor to a target element's center (or offset)
async function glideTo(selector, steps = 5, xFrac = 0.5, yFrac = 0.5) {
  const box = await page.locator(selector).first().boundingBox().catch(() => null);
  if (!box) return null;
  const tx = box.x + box.width * xFrac;
  const ty = box.y + box.height * yFrac;
  const sx = curX;
  const sy = curY;
  for (let i = 1; i <= steps; i++) {
    const t = i / steps;
    const ease = t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
    await setCursor(sx + (tx - sx) * ease, sy + (ty - sy) * ease, true, false);
    await snapOne();
  }
  return { x: tx, y: ty, box };
}

// Smooth press + capture live transition frames so button switches never feel jerky
async function smoothTap(selector, holdFrames = 14, glideSteps = 5) {
  const pos = await glideTo(selector, glideSteps);
  if (!pos) return;
  // Press down frame
  await setCursor(pos.x, pos.y, true, true);
  await snapOne();
  // Fire click
  await page.click(selector).catch(() => {});
  // Release & capture 3 live transition frames while CSS/WebGL animates
  await setCursor(pos.x, pos.y, true, false);
  await snapOne();
  await snapOne();
  await snapOne();
  if (holdFrames > 0) await hold(holdFrames);
}

// Smoothly drag a range slider from startVal to endVal, capturing every lighting step in 3D!
async function smoothDragSlider(selector, startVal, endVal, steps = 18) {
  const box = await page.locator(selector).first().boundingBox().catch(() => null);
  if (!box) return;
  const minAttr = Number((await page.locator(selector).first().getAttribute("min")) ?? 5);
  const maxAttr = Number((await page.locator(selector).first().getAttribute("max")) ?? 100);
  const valToX = (v) => box.x + 12 + ((v - minAttr) / (maxAttr - minAttr)) * (box.width - 24);
  const cy = box.y + box.height / 2;

  // Glide to starting thumb position
  const startX = valToX(startVal);
  const sx = curX;
  const sy = curY;
  for (let i = 1; i <= 4; i++) {
    const t = i / 4;
    await setCursor(sx + (startX - sx) * t, sy + (cy - sy) * t, true, false);
    await snapOne();
  }

  // Smooth continuous drag with real-time input events + 3D light updates
  for (let i = 1; i <= steps; i++) {
    const t = i / steps;
    const ease = t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
    const val = Math.round(startVal + (endVal - startVal) * ease);
    await setCursor(valToX(val), cy, true, true);
    await page.evaluate(
      ({ sel, v }) => {
        const inp = document.querySelector(sel);
        if (!inp) return;
        inp.value = String(v);
        inp.dispatchEvent(new Event("input", { bubbles: true }));
      },
      { sel: selector, v: val }
    );
    await snapOne();
  }
  // Fire final change event & release thumb
  await page.evaluate((sel) => {
    const inp = document.querySelector(sel);
    if (inp) inp.dispatchEvent(new Event("change", { bubbles: true }));
  }, selector);
  await setCursor(valToX(endVal), cy, true, false);
  await snapOne();
}

// Smooth 3D orbit (hidden touch cursor, starting in empty sky to avoid long-press mover)
async function smoothOrbit(x0, y0, dx, dy, frames) {
  await setCursor(-100, -100, false, false);
  await page.mouse.move(x0, y0);
  await page.mouse.down();
  await page.mouse.move(x0 + Math.sign(dx) * 20, y0);
  for (let i = 1; i <= frames; i++) {
    const t = i / frames;
    const ease = t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
    await page.mouse.move(x0 + dx * ease, y0 + dy * ease);
    await snapOne();
  }
  await page.mouse.up();
}

async function smoothZoom(deltaY, frames) {
  await setCursor(-100, -100, false, false);
  await page.mouse.move(270, 110);
  for (let i = 0; i < frames; i++) {
    await page.mouse.wheel(0, deltaY / frames);
    await snapOne();
  }
}

// === Timeline @ 20fps base (~400 frames = 20.0s) -> minterpolate=60fps ===
// 1. Opening hold (10f) + Big smooth 3D orbit (46f) + Zoom IN to living room (22f)
await hold(10);
await smoothOrbit(65, 110, 380, 28, 46);
await smoothZoom(-480, 22);
await hold(8);

// 2. Smooth scene switching: 客厅观影 -> 全屋明亮 (with visible cursor glide & live transition frames)
await setCursor(270, 760, false, false);
await smoothTap('[data-scene="cinema"]', 18, 5);
await smoothTap('[data-scene="bright"]', 18, 5);

// 3. Real light control showcase: open 客厅吸顶灯 detail sheet -> Power OFF -> Power ON -> Smooth brightness dim 100% -> 15% -> 100%
await smoothTap('[data-open-dev="living_light"]', 16, 5);
await smoothTap("#ctl-power", 20, 4);   // Turn OFF living room ceiling light
await smoothTap("#ctl-power", 16, 2);   // Turn ON living room ceiling light
await smoothDragSlider("#ctl-bright", 100, 15, 18); // Smoothly dim down to 15%
await hold(10);
await smoothDragSlider("#ctl-bright", 15, 100, 18); // Smoothly brighten back to 100%
await hold(10);
if (isPureVisual) {
  // Style 4 ASMR bonus: smooth color-temperature sweep (warm amber 2700K -> cool daylight 6000K -> cozy 3200K)
  await smoothDragSlider("#ctl-kelvin", 4000, 2700, 10);
  await hold(6);
  await smoothDragSlider("#ctl-kelvin", 2700, 6000, 14);
  await hold(6);
  await smoothDragSlider("#ctl-kelvin", 6000, 3200, 10);
  await hold(8);
}
await smoothTap("#dev-back-btn", 12, 4); // Smoothly return to device overview

// 4. Zoom OUT (20f) + Reverse smooth 3D orbit (38f) + closing hold (10f)
await smoothZoom(440, 20);
await smoothOrbit(435, 110, -340, -20, 38);
await hold(10);

await context.close();
await browser.close();

// Assemble into silky-smooth 1080x1920 @ 60fps MP4!
const outMp4 = path.join(outDir, "demo.mp4");
const targetDur = isPureVisual ? 22.0 : 20.0;
const baseFps = (frameIdx / targetDur).toFixed(3); // Exact duration matching narration/ASMR arc!
console.log(`[record-demo] Captured ${realShots} unique shots (${frameIdx} timeline frames @ ${baseFps}fps -> ${targetDur}s) in ${((Date.now() - tStart) / 1000).toFixed(1)}s -> encoding 1080x1920 @ 60fps...`);
const ff = spawnSync(
  "ffmpeg",
  [
    "-y",
    "-framerate", baseFps,
    "-i", path.join(framesDir, "f_%05d.jpg"),
    "-vf", "minterpolate=fps=60:mi_mode=blend,scale=1080:1920:flags=lanczos,format=yuv420p",
    "-c:v", "libx264",
    "-preset", "fast",
    "-crf", "18",
    outMp4,
  ],
  { stdio: "inherit" }
);
if (ff.status !== 0 || !fs.existsSync(outMp4)) {
  console.error("[record-demo] ffmpeg assembly failed.");
  process.exit(1);
}
fs.rmSync(framesDir, { recursive: true, force: true });
fs.writeFileSync(path.join(outDir, "trim_start.txt"), "0", "utf8");
console.log(`[record-demo] Saved silky 60fps 1080x1920 -> ${outMp4}`);
