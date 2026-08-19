import type { PreviewFinding } from './protocol.js';

/**
 * The pre-send preview.
 *
 * The original spec had four components and no human being in any of them. This is
 * the fifth, and it is the actual mitigation for the risk the spec ranked highest:
 * false positives. Severity tiers reduce noise, but only a person can say "that is
 * a drawing number, not a PAN" — and only once, if we remember it.
 *
 * Defaults matter more than anything else here. Every finding starts **redacted**.
 * Sending a value in the clear takes a deliberate click, and the button that
 * proceeds says what it will do rather than saying OK.
 */
export interface Decision {
  redact: Set<number>;
  /** Values to remember as not-sensitive. */
  allow: string[];
  /** Categories to redact from now on without asking. */
  autoRedact: string[];
  dismissedReloadNotice: boolean;
}

const STYLE = `
:host { all: initial; }
* { box-sizing: border-box; font-family: system-ui, -apple-system, Segoe UI, sans-serif; }

.scrim {
  position: fixed; inset: 0; z-index: 2147483647;
  background: rgba(9, 12, 18, 0.62);
  display: flex; align-items: center; justify-content: center; padding: 20px;
}
.sheet {
  width: min(40rem, 100%); max-height: min(84vh, 46rem);
  display: flex; flex-direction: column;
  background: #ffffff; color: #111827;
  border-radius: 12px; box-shadow: 0 18px 60px rgba(0,0,0,0.4);
  overflow: hidden;
}
header { padding: 15px 18px 11px; border-bottom: 1px solid #e5e7eb; }
h1 { margin: 0 0 3px; font-size: 15px; font-weight: 650; }
.sub { margin: 0; font-size: 12.5px; color: #4b5563; }

.list { overflow-y: auto; padding: 6px 0; flex: 1 1 auto; }
.row {
  display: grid; grid-template-columns: auto 1fr auto; gap: 10px;
  align-items: start; padding: 9px 18px;
  border-bottom: 1px solid #f3f4f6;
}
.row:last-child { border-bottom: 0; }
.cat {
  font-size: 10.5px; font-weight: 700; letter-spacing: 0.04em;
  padding: 2px 6px; border-radius: 4px; white-space: nowrap; margin-top: 2px;
  background: #fee2e2; color: #991b1b;
}
.cat.medium { background: #fef3c7; color: #92400e; }
.val { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 12.5px; word-break: break-all; }
.token { font-size: 11.5px; color: #6b7280; margin-top: 2px; }
/* Context around the value. The decision this dialog asks for -- is that a PAN or a
   drawing sheet number -- is far easier with the surrounding words than without. */
.ctx {
  margin-top: 5px; font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 11px; line-height: 1.55; color: #6b7280;
  background: #f9fafb; border: 1px solid #f3f4f6; border-radius: 6px; padding: 5px 7px;
  overflow-wrap: anywhere;
}
.ctx mark { background: rgba(220,38,38,.14); color: #991b1b; border-radius: 3px; padding: 0 2px; }
.extras { margin-top: 5px; display: flex; flex-wrap: wrap; gap: 10px; }
.extras label { font-size: 11.5px; color: #4b5563; display: inline-flex; gap: 4px; align-items: center; }

.toggle { display: inline-flex; border: 1px solid #d1d5db; border-radius: 6px; overflow: hidden; }
.toggle button {
  border: 0; background: #fff; color: #374151;
  font-size: 11.5px; font-weight: 600; padding: 5px 9px; cursor: pointer;
}
.toggle button[aria-pressed="true"] { background: #111827; color: #fff; }
.toggle button.clear[aria-pressed="true"] { background: #b45309; }

.notice {
  margin: 0 18px 10px; padding: 9px 11px; border-radius: 8px;
  background: #f3f4f6; font-size: 12px; color: #374151;
}
footer {
  display: flex; align-items: center; gap: 10px;
  padding: 12px 18px; border-top: 1px solid #e5e7eb; background: #f9fafb;
}
.count { flex: 1 1 auto; font-size: 12.5px; color: #4b5563; }
button.action {
  border: 0; border-radius: 7px; padding: 8px 14px;
  font-size: 13px; font-weight: 600; cursor: pointer;
}
button.primary { background: #111827; color: #fff; }
button.ghost { background: transparent; color: #4b5563; }
button.ghost:hover { color: #111827; }

@media (prefers-color-scheme: dark) {
  .sheet { background: #111827; color: #f3f4f6; }
  header, footer, .row { border-color: #1f2937; }
  footer { background: #0f172a; }
  .sub, .count, .token, .extras label { color: #9ca3af; }
  .ctx { background: #0f172a; border-color: #1f2937; color: #9ca3af; }
  .ctx mark { background: rgba(248,113,113,.18); color: #fecaca; }
  .toggle { border-color: #374151; }
  .toggle button { background: #1f2937; color: #d1d5db; }
  .toggle button[aria-pressed="true"] { background: #f3f4f6; color: #111827; }
  .notice { background: #1f2937; color: #d1d5db; }
}
`;

const RELOAD_NOTICE =
  'Real values are put back in the answer while this tab stays open. If you reload, ' +
  'the earlier replies will show placeholders instead — the provider only ever stored those.';

/**
 * A short window of the prompt around a value, so the user sees it in situ.
 *
 * PreviewFinding carries no offsets on purpose -- the preview has no business
 * knowing where in the prompt something sat -- so the value is located by search.
 * The first occurrence is enough for context, and when it cannot be found no
 * context is shown rather than a guess.
 *
 * Built from text nodes, never innerHTML. This is the user's own prompt, and prompt
 * text is precisely the thing that must never be interpreted as markup.
 */
function contextFor(prompt: string, value: string, span = 46): HTMLElement | null {
  const at = prompt.indexOf(value);
  if (at === -1) return null;

  const startsAt = Math.max(0, at - span);
  const endsAt = Math.min(prompt.length, at + value.length + span);

  const box = document.createElement('div');
  box.className = 'ctx';
  if (startsAt > 0) box.append(document.createTextNode('…'));
  box.append(document.createTextNode(prompt.slice(startsAt, at)));

  const hit = document.createElement('mark');
  hit.textContent = value;
  box.append(hit);

  box.append(document.createTextNode(prompt.slice(at + value.length, endsAt)));
  if (endsAt < prompt.length) box.append(document.createTextNode('…'));
  return box;
}

export function showPreview(
  text: string,
  findings: PreviewFinding[],
  showReloadNotice: boolean,
): Promise<Decision | null> {
  return new Promise((resolve) => {
    const host = document.createElement('div');
    const root = host.attachShadow({ mode: 'closed' });
    const style = document.createElement('style');
    style.textContent = STYLE;
    root.append(style);

    // Every finding starts redacted. Sending in the clear is the deliberate act.
    const redact = new Set(findings.map((f) => f.id));
    const allow = new Set<string>();
    const autoRedact = new Set<string>();
    let settled = false;

    const scrim = document.createElement('div');
    scrim.className = 'scrim';
    const sheet = document.createElement('div');
    sheet.className = 'sheet';
    sheet.setAttribute('role', 'dialog');
    sheet.setAttribute('aria-modal', 'true');

    const header = document.createElement('header');
    const h1 = document.createElement('h1');
    h1.textContent =
      findings.length === 1
        ? 'One value will be replaced before this is sent'
        : `${findings.length} values will be replaced before this is sent`;
    const sub = document.createElement('p');
    sub.className = 'sub';
    sub.textContent =
      'The provider receives the placeholders. You will read the answer with the real values back in place.';
    header.append(h1, sub);

    const list = document.createElement('div');
    list.className = 'list';

    const counter = document.createElement('span');
    counter.className = 'count';

    const updateCount = () => {
      const clear = findings.length - redact.size;
      counter.textContent =
        clear === 0
          ? `All ${findings.length} replaced`
          : `${redact.size} replaced · ${clear} sent as typed`;
    };

    for (const f of findings) {
      const row = document.createElement('div');
      row.className = 'row';

      const cat = document.createElement('span');
      cat.className = `cat ${f.severity}`;
      cat.textContent = f.category;

      const mid = document.createElement('div');
      const val = document.createElement('div');
      val.className = 'val';
      val.textContent = f.text;
      const token = document.createElement('div');
      token.className = 'token';
      token.textContent = `becomes [${f.category}_n]`;
      mid.append(val, token);

      const ctx = contextFor(text, f.text);
      if (ctx) mid.append(ctx);

      const extras = document.createElement('div');
      extras.className = 'extras';

      const never = document.createElement('label');
      const neverBox = document.createElement('input');
      neverBox.type = 'checkbox';
      never.append(neverBox, document.createTextNode('Never redact this value'));

      const always = document.createElement('label');
      const alwaysBox = document.createElement('input');
      alwaysBox.type = 'checkbox';
      always.append(
        alwaysBox,
        document.createTextNode(`Always redact ${f.category}, stop asking`),
      );

      extras.append(never, always);
      mid.append(extras);

      const toggle = document.createElement('div');
      toggle.className = 'toggle';
      const keep = document.createElement('button');
      keep.type = 'button';
      keep.textContent = 'Replace';
      const send = document.createElement('button');
      send.type = 'button';
      send.className = 'clear';
      send.textContent = 'Send as typed';

      const paint = () => {
        keep.setAttribute('aria-pressed', String(redact.has(f.id)));
        send.setAttribute('aria-pressed', String(!redact.has(f.id)));
        updateCount();
      };
      keep.addEventListener('click', () => {
        redact.add(f.id);
        paint();
      });
      send.addEventListener('click', () => {
        redact.delete(f.id);
        paint();
      });
      paint();

      // The two are mutually exclusive. Checking both used to put the value on the
      // allow list AND its category on auto-redact -- "never redact this" and
      // "always redact these" at once. The allow list would have won silently,
      // because it runs before the severity check, so the user would have been
      // told one thing and got the other.
      neverBox.addEventListener('change', () => {
        if (neverBox.checked) {
          allow.add(f.text);
          alwaysBox.checked = false;
          autoRedact.delete(f.category);
          // Saying a value is never sensitive implies sending it now.
          redact.delete(f.id);
        } else {
          allow.delete(f.text);
          redact.add(f.id);
        }
        paint();
      });
      alwaysBox.addEventListener('change', () => {
        if (alwaysBox.checked) {
          autoRedact.add(f.category);
          neverBox.checked = false;
          allow.delete(f.text);
          redact.add(f.id);
        } else {
          autoRedact.delete(f.category);
        }
        paint();
      });

      toggle.append(keep, send);
      row.append(cat, mid, toggle);
      list.append(row);
    }

    const footer = document.createElement('footer');
    const cancel = document.createElement('button');
    cancel.type = 'button';
    cancel.className = 'action ghost';
    cancel.textContent = 'Cancel send';
    const confirm = document.createElement('button');
    confirm.type = 'button';
    confirm.className = 'action primary';
    confirm.textContent = 'Send';
    footer.append(counter, cancel, confirm);

    sheet.append(header, list);
    if (showReloadNotice) {
      const notice = document.createElement('div');
      notice.className = 'notice';
      notice.textContent = RELOAD_NOTICE;
      sheet.append(notice);
    }
    sheet.append(footer);
    scrim.append(sheet);
    root.append(scrim);
    (document.body ?? document.documentElement).append(host);

    const finish = (decision: Decision | null) => {
      if (settled) return;
      settled = true;
      document.removeEventListener('keydown', onKey, true);
      host.remove();
      resolve(decision);
    };

    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') {
        ev.stopPropagation();
        finish(null);
      }
      if (ev.key === 'Enter' && (ev.metaKey || ev.ctrlKey)) {
        ev.stopPropagation();
        commit();
      }
    };

    const commit = () =>
      finish({
        redact,
        allow: [...allow],
        autoRedact: [...autoRedact],
        dismissedReloadNotice: showReloadNotice,
      });

    confirm.addEventListener('click', commit);
    // Cancelling withholds the request. An unanswered question is not consent.
    cancel.addEventListener('click', () => finish(null));
    scrim.addEventListener('click', (ev) => {
      if (ev.target === scrim) finish(null);
    });
    document.addEventListener('keydown', onKey, true);

    updateCount();
    confirm.focus();
  });
}
