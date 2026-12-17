/**
 * G5, with the length dimension the original budget was missing.
 *
 * "Layer 1 under 5ms" is meaningless without saying 5ms of what. Users paste
 * tender documents, so the budget is per-KB and this prints the curve.
 */
import { build } from 'esbuild';

const bundled = await build({
  entryPoints: ['packages/detect/src/layer1.ts'],
  bundle: true,
  format: 'esm',
  write: false,
  target: 'node20',
});
const source = bundled.outputFiles[0].text;
const { Layer1Detector } = await import(
  `data:text/javascript;base64,${Buffer.from(source).toString('base64')}`
);

const detector = new Layer1Detector();

const PARA =
  'Please process the tender file PWD/LKO/2024/0871 for Inspector Sharma at ' +
  'Hazratganj, contact clerk@nic.in or 9876543210, Aadhaar 234567890128, ' +
  'PAN ABCPE1234F, card 4111111111111111. ';

const ITERATIONS = 50;

console.log('\nLayer 1 — detection latency by input size\n');
console.log('    size     mean     p95   findings');

for (const targetKb of [0.2, 1, 4, 16, 64]) {
  const reps = Math.max(1, Math.round((targetKb * 1024) / PARA.length));
  const text = PARA.repeat(reps);

  detector.detect(text); // warm
  const samples = [];
  for (let i = 0; i < ITERATIONS; i++) {
    const t0 = performance.now();
    detector.detect(text);
    samples.push(performance.now() - t0);
  }
  samples.sort((a, b) => a - b);
  const mean = samples.reduce((a, b) => a + b, 0) / samples.length;
  const p95 = samples[Math.floor(samples.length * 0.95)];

  console.log(
    `${(text.length / 1024).toFixed(1).padStart(8)} KB ${mean.toFixed(2).padStart(7)} ms ` +
      `${p95.toFixed(2).padStart(7)} ms ${String(detector.detect(text).length).padStart(6)}`,
  );
}
console.log('');
