/**
 * Regenerates docs/assets/redact-restore.gif.
 *
 *   npm run demo:gif
 *
 * Needs Google Chrome (or Chromium) and ffmpeg. Set CHROME_PATH and FFMPEG_PATH if they
 * are not found on their own. Developer tooling only: nothing in the extension build or
 * the india-pii package refers to this directory.
 *
 * What it does: bundles demo.mjs (which imports the real engine from src/) into one HTML
 * page, screenshots the page once per step in headless Chrome, and encodes the frames
 * into a looping GIF with ffmpeg.
 */
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import { alias } from '../../scripts/aliases.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const OUT = join(HERE, '..', 'assets', 'redact-restore.gif');

const WIDTH = 960;
const HEIGHT = 540;
const FPS = 8;
/** Seconds each step stays on screen. One entry per step in demo.mjs. */
const HOLD_SECONDS = [2.4, 3.2, 3.0, 3.0, 5.0];

function findChrome() {
  const candidates = [
    process.env.CHROME_PATH,
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/usr/bin/google-chrome',
    '/usr/bin/google-chrome-stable',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
  ];
  return candidates.find((p) => p && existsSync(p));
}

function findFfmpeg() {
  const candidate = process.env.FFMPEG_PATH ?? 'ffmpeg';
  const probe = spawnSync(candidate, ['-version'], { encoding: 'utf8' });
  return probe.status === 0 ? candidate : undefined;
}

const chrome = findChrome();
if (!chrome) {
  console.error('demo:gif needs Chrome or Chromium. Install it, or set CHROME_PATH to the executable.');
  process.exit(1);
}
const ffmpeg = findFfmpeg();
if (!ffmpeg) {
  console.error('demo:gif needs ffmpeg on PATH. Install it, or set FFMPEG_PATH to the executable.');
  process.exit(1);
}

const work = mkdtempSync(join(tmpdir(), 'cypher-demo-'));
try {
  // 1. One self-contained page, with the real engine bundled in.
  const bundled = await build({
    entryPoints: [join(HERE, 'demo.mjs')],
    bundle: true,
    format: 'iife',
    globalName: 'Demo',
    write: false,
    target: 'chrome111',
    alias,
  });
  const js = bundled.outputFiles[0].text;
  if (js.includes('</script')) throw new Error('the bundle contains a closing script tag');
  const page = readFileSync(join(HERE, 'page.template.html'), 'utf8').replace('/*BUNDLE*/', () => js);
  const pagePath = join(work, 'page.html');
  writeFileSync(pagePath, page);

  // 2. One screenshot per step.
  const shots = [];
  for (let step = 0; step < HOLD_SECONDS.length; step++) {
    const png = join(work, `step${step}.png`);
    const run = spawnSync(
      chrome,
      [
        '--headless=new',
        '--disable-gpu',
        '--hide-scrollbars',
        '--force-device-scale-factor=1',
        `--window-size=${WIDTH},${HEIGHT}`,
        `--screenshot=${png}`,
        `${pathToFileURL(pagePath).href}#step=${step}`,
      ],
      { encoding: 'utf8', timeout: 60_000 },
    );
    if (!existsSync(png)) throw new Error(`Chrome produced no screenshot for step ${step}:\n${run.stderr}`);
    shots.push(png);
  }

  // 3. A fixed number of frames per step, so each hold is exact. (ffmpeg's concat
  //    demuxer applies the last duration in a way that is easy to get wrong.)
  let n = 0;
  shots.forEach((png, step) => {
    const frames = Math.round(HOLD_SECONDS[step] * FPS);
    for (let i = 0; i < frames; i++) copyFileSync(png, join(work, `frame${String(n++).padStart(4, '0')}.png`));
  });

  // 4. Encode. A two-pass palette keeps the text crisp at a small file size.
  mkdirSync(dirname(OUT), { recursive: true });
  const enc = spawnSync(
    ffmpeg,
    [
      '-y',
      '-loglevel', 'error',
      '-framerate', String(FPS),
      '-i', join(work, 'frame%04d.png'),
      '-vf', 'split[a][b];[a]palettegen=max_colors=96:stats_mode=diff[p];[b][p]paletteuse=dither=none',
      OUT,
    ],
    { encoding: 'utf8' },
  );
  if (enc.status !== 0) throw new Error(`ffmpeg failed:\n${enc.stderr}`);

  const seconds = HOLD_SECONDS.reduce((a, b) => a + b, 0);
  console.log(`wrote ${OUT} (${n} frames, about ${seconds.toFixed(1)} s)`);
} finally {
  rmSync(work, { recursive: true, force: true });
}
