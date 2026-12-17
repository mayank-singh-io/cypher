/**
 * The page's script. Bundled by build-gif.mjs and run live in the browser.
 *
 * Everything between "You write" and "You see" is the real engine: detection, the
 * vault, substitution, and restoration are imported from src/. The one scripted part
 * is PROVIDER_REPLY, which stands in for a model. Do not present the output as a
 * recording of the extension; the page says so itself.
 *
 * Synthetic values only: the Aadhaar number passes Verhoeff but was never issued, and
 * the email uses the reserved .invalid TLD.
 */
import { detect } from '../../src/engine/index.ts';
import { restoreWhole } from '../../src/engine/twin/restore.ts';
import { substitute } from '../../src/engine/twin/substitute.ts';
import { Vault } from '../../src/engine/twin/vault.ts';

const PROMPT =
  'Draft a covering note for Shri Ramesh Kumar of Lucknow, Aadhaar 2345 6789 0124, email r.kumar@example.invalid.';
const PROVIDER_REPLY =
  'Dear [PERSON_1], thank you for writing from [PLACE_1]. We have recorded Aadhaar [AADHAAR_1] and will write to [EMAIL_1] with the outcome.';

const { findings } = detect(PROMPT);
const vault = new Vault();
const sub = substitute(PROMPT, findings, vault, null);

const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
const cls = (c) => 'c-' + c.toLowerCase();

/** The prompt with each real finding wrapped, using the engine's own offsets. */
function highlightedPrompt() {
  let out = '';
  let cur = 0;
  for (const f of sub.applied) {
    out += esc(PROMPT.slice(cur, f.start));
    out += `<mark class="${cls(f.category)}">${esc(f.text)}</mark>`;
    cur = f.end;
  }
  return out + esc(PROMPT.slice(cur));
}

const tokens = (s) => esc(s).replace(/\[([A-Z_]+_\d+)\]/g, (m) => `<span class="tok">${m}</span>`);

/** The reply with each token swapped for the value the vault holds, marked by category. */
function restoredHtml() {
  const restored = restoreWhole(PROVIDER_REPLY, sub.reverse);
  // restoreWhole produced the text; the markup below only decorates the same substitutions.
  let html = esc(PROVIDER_REPLY).replace(/\[([A-Z_]+_\d+)\]/g, (m) => {
    const value = sub.reverse[m];
    const category = m.slice(1).replace(/_\d+\]$/, '');
    return value ? `<mark class="${cls(category)}">${esc(value)}</mark>` : m;
  });
  const plain = html.replace(/<[^>]+>/g, '').replace(/&lt;/g, '<').replace(/&amp;/g, '&');
  if (plain !== restored) throw new Error('decorated reply differs from the engine output');
  return html;
}

/** What each step says. The index is the step number used in the page URL. */
export const CAPTIONS = [
  ['1', 'You write a prompt'],
  ['2', 'Cypher finds the confidential values, on your device with no network'],
  ['3', 'Only placeholders leave your machine'],
  ['4', 'The provider answers using the placeholders'],
  ['5', 'Cypher puts the real values back, locally'],
];

export function render(step) {
  const $ = (id) => document.getElementById(id);
  $('prompt').innerHTML = step >= 1 ? highlightedPrompt() : esc(PROMPT);
  $('chips').innerHTML =
    step >= 1
      ? sub.applied.map((f) => `<span class="chip ${cls(f.category)}">${f.category}</span>`).join('')
      : '';
  $('sent').innerHTML = step >= 2 ? tokens(sub.sanitized) : '<span class="empty">nothing yet</span>';
  $('reply').innerHTML = step >= 3 ? tokens(PROVIDER_REPLY) : '<span class="empty">nothing yet</span>';
  $('seen').innerHTML = step >= 4 ? restoredHtml() : '<span class="empty">waiting for the reply</span>';
  $('stepnum').textContent = CAPTIONS[step][0];
  $('steptext').textContent = CAPTIONS[step][1];
  for (const [id, from] of [['sentbox', 2], ['replybox', 3], ['seenbox', 4]]) {
    $(id).classList.toggle('live', step >= from);
  }
  $('promptbox').classList.toggle('live', step <= 1 || step === 4);
}
