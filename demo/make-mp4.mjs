#!/usr/bin/env node
// Turns Playwright's WebM recording into <name>-demo.mp4 (1920x1080, H.264, 30fps,
// faststart, silent) that is at most TARGET seconds long.
//
// Edit points come from the marker square the Director draws in the bottom-left corner (see
// MARKER_COLORS in director.ts), read frame by frame, because Playwright's video timeline drifts
// from the wall clock. The video:
//   - starts with cover.png held COVER seconds (the first frame is what LinkedIn shows as thumbnail);
//     VS Code's start-up and the set-up done behind the cover are cut
//   - fast-forwards the marked stretches (AI answers at 8x with an on-screen badge, busywork at 2x)
//   - speeds the middle up evenly if that is still needed to fit TARGET
//   - ends with end.png held END seconds
import { execFileSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';

const TARGET = 29.5;
const COVER = 1.5;
const END = 2.5;
const FADE = 0.6; // the end card's fade-in, kept from the recording
const MAX_EVEN_SPEEDUP = 2.2; // beyond this the cursor moves too fast to follow
const SAMPLE_FPS = 20;
const MARKERS = {
  cover: [255, 0, 0],
  normal: [0, 255, 0],
  x2: [255, 255, 0],
  x4: [0, 255, 255],
  x8: [0, 0, 255],
  end: [255, 255, 255],
};
const SPEED = { normal: 1, x2: 2, x4: 4, x8: 8 };

const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), 'output');
const raw = path.join(dir, 'raw.webm');
const coverPng = path.join(dir, 'cover.png');
const endPng = path.join(dir, 'end.png');
for (const file of [raw, coverPng, endPng]) {
  if (!fs.existsSync(file)) {
    console.error(`Missing ${file}: run the demo first`);
    process.exit(1);
  }
}
const probe = (file) =>
  Number(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', file]).toString());

// Read the marker: a 6x6 patch inside the 10px (13px in the video) square, averaged to one pixel
const { width, height } = JSON.parse(
  execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height', '-of', 'json', raw]).toString()
).streams[0];
const pixels = execFileSync(
  'ffmpeg',
  ['-loglevel', 'error', '-i', raw, '-vf', `fps=${SAMPLE_FPS},crop=6:6:3:${height - 10},scale=1:1:flags=area`, '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'],
  { maxBuffer: 1 << 26 }
);
const states = [];
for (let i = 0; i + 2 < pixels.length; i += 3) {
  const rgb = [pixels[i], pixels[i + 1], pixels[i + 2]];
  let best = null;
  let bestDistance = Infinity;
  for (const [name, color] of Object.entries(MARKERS)) {
    const distance = color.reduce((sum, c, k) => sum + (c - rgb[k]) ** 2, 0);
    if (distance < bestDistance) [best, bestDistance] = [name, distance];
  }
  // Far from every marker colour: no marker yet (VS Code still starting)
  states.push(bestDistance < 3 * 90 ** 2 ? best : null);
}

// Runs of equal state, in seconds
const runs = [];
states.forEach((state, i) => {
  const t = i / SAMPLE_FPS;
  const last = runs.at(-1);
  if (last && last.state === state) last.end = t + 1 / SAMPLE_FPS;
  else runs.push({ state, start: t, end: t + 1 / SAMPLE_FPS });
});
// Last runs: taking the stills hides the marker for a moment, which splits a run in two
const coverRun = runs.findLast((r) => r.state === 'cover');
const endRun = runs.findLast((r) => r.state === 'end');
if (!coverRun || !endRun) {
  console.error('Could not find the cover and end-card markers in the recording');
  process.exit(1);
}
// The recorded part: from the cover starting to fade out to the end card having faded in
const middleEnd = endRun.start + FADE;
const middle = runs
  .filter((r) => r.start >= coverRun.end && r.start < middleEnd && r.state !== null && r.state !== 'cover')
  .map((r) => ({ start: r.start, end: Math.min(r.end, middleEnd), speed: SPEED[r.state] ?? 1 }));

const middleLength = middle.reduce((sum, p) => sum + (p.end - p.start) / p.speed, 0);
let even = Math.max(1, middleLength / (TARGET - COVER - END));
if (even > MAX_EVEN_SPEEDUP) {
  console.warn(`Needs ${even.toFixed(2)}x to fit ${TARGET}s; capping at ${MAX_EVEN_SPEEDUP}x — trim the scenes`);
  even = MAX_EVEN_SPEEDUP;
}
const parts = middle.map((p) => ({ ...p, speed: p.speed * even })).filter((p) => p.end - p.start > 0.02);

const norm = 'fps=30,scale=1920:1080:flags=lanczos,setsar=1,format=yuv420p';
const filters = [
  `[0:v]${norm}[cover]`,
  // Paint over the marker with the status bar colour (Default Dark Modern: #181818)
  `[1:v]drawbox=x=0:y=${height - 16}:w=18:h=16:color=0x181818:t=fill,split=${parts.length}${parts.map((_, i) => `[s${i}]`).join('')}`,
  ...parts.map(
    (p, i) => `[s${i}]trim=start=${p.start.toFixed(3)}:end=${p.end.toFixed(3)},setpts=(PTS-STARTPTS)/${p.speed.toFixed(4)},${norm}[p${i}]`
  ),
  `[2:v]${norm}[end]`,
  `[cover]${parts.map((_, i) => `[p${i}]`).join('')}[end]concat=n=${parts.length + 2}:v=1:a=0[out]`,
];

// <name>-demo.mp4, from the extension's display name (e.g. DocPilot -> docpilot-demo.mp4)
const pkg = JSON.parse(fs.readFileSync(path.join(dir, '..', '..', 'package.json'), 'utf8'));
const slug = (pkg.displayName ?? pkg.name).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const out = path.join(dir, `${slug}-demo.mp4`);
execFileSync(
  'ffmpeg',
  ['-y', '-loglevel', 'error',
    '-loop', '1', '-framerate', '30', '-t', String(COVER), '-i', coverPng,
    '-i', raw,
    '-loop', '1', '-framerate', '30', '-t', String(END), '-i', endPng,
    '-filter_complex', filters.join(';'), '-map', '[out]',
    '-c:v', 'libx264', '-preset', 'slow', '-crf', '18', '-movflags', '+faststart', '-an', out],
  { stdio: 'inherit' }
);
console.log(`Wrote ${out}\nDuration: ${probe(out).toFixed(1)}s (middle sped up ${even.toFixed(2)}x evenly; source ${width}x${height})`);
