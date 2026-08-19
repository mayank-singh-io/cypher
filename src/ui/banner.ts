import type { SelfTestReport } from '../adapters/selftest.js';

/**
 * The whole interface, and it has exactly three states.
 *
 *   silent   -- nothing in the DOM at all
 *   finding  -- a brief report of what was substituted
 *   warning  -- a persistent notice that Cypher is not confirmed working here
 *
 * There is never a fourth. No green tick, no "you're protected", no "0 issues
 * found". A partial detector that tells people they are safe makes them paste
 * more freely, which is worse than no tool at all -- so this reports findings
 * and reports failures, and says nothing otherwise.
 *
 * The warning is collapsible but not dismissible: it shrinks to a marker that
 * stays for the life of the page. Letting someone dismiss it into silence would
 * hand back the false all-clear by another route.
 */
const HOST_ID = 'cypher-ui-root';

const STYLE = `
:host { all: initial; }
* { box-sizing: border-box; font-family: system-ui, -apple-system, Segoe UI, sans-serif; }

.wrap {
  position: fixed;
  z-index: 2147483647;
  inset-inline: 0;
  top: 0;
  display: flex;
  justify-content: center;
  pointer-events: none;
}

.card {
  pointer-events: auto;
  margin: 10px;
  max-width: 44rem;
  border-radius: 10px;
  padding: 11px 13px;
  display: flex;
  gap: 10px;
  align-items: flex-start;
  box-shadow: 0 6px 24px rgba(0, 0, 0, 0.28);
  font-size: 13.5px;
  line-height: 1.45;
}

.warning {
  background: #7f1d1d;
  color: #fff5f5;
  border: 1px solid #b91c1c;
}

.finding {
  background: #1f2937;
  color: #e5e7eb;
  border: 1px solid #374151;
  font-size: 12.5px;
  padding: 7px 11px;
  transition: opacity 400ms ease;
}

.finding.fading { opacity: 0; }

.mark {
  pointer-events: auto;
  margin: 8px;
  background: #7f1d1d;
  color: #fff5f5;
  border: 1px solid #b91c1c;
  border-radius: 999px;
  padding: 4px 11px;
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
  box-shadow: 0 4px 14px rgba(0, 0, 0, 0.28);
}

.glyph { flex: none; font-size: 15px; line-height: 1.3; }
.body { flex: 1 1 auto; min-width: 0; }
.head { font-weight: 650; margin: 0 0 2px; }
.reason { margin: 0; opacity: 0.92; }
button.collapse {
  flex: none;
  background: transparent;
  border: 0;
  color: inherit;
  opacity: 0.7;
  cursor: pointer;
  font-size: 16px;
  line-height: 1;
  padding: 0 2px;
}
button.collapse:hover { opacity: 1; }

@media (prefers-color-scheme: light) {
  .finding { background: #f3f4f6; color: #1f2937; border-color: #d1d5db; }
}
`;

export class Banner {
  private readonly root: ShadowRoot;
  private fadeTimer: ReturnType<typeof setTimeout> | null = null;
  private collapsed = false;
  private last: SelfTestReport | null = null;

  constructor(doc: Document) {
    const host = doc.createElement('div');
    host.id = HOST_ID;
    this.root = host.attachShadow({ mode: 'closed' });
    const style = doc.createElement('style');
    style.textContent = STYLE;
    this.root.append(style);

    const attach = () => (doc.body ?? doc.documentElement).append(host);
    if (doc.body) attach();
    else doc.addEventListener('DOMContentLoaded', attach, { once: true });
  }

  render(report: SelfTestReport): void {
    this.last = report;
    this.clear();

    if (report.state === 'warning') {
      this.root.append(this.collapsed ? this.marker() : this.warning(report));
      return;
    }

    // The collapse choice belonged to a warning that is no longer showing. Keeping it
    // would render the NEXT warning as the small pill, which the user never asked to
    // collapse and may not notice. This could not happen while a warning was
    // permanent -- there was only ever one to collapse; provisional warnings that
    // retract make a second one possible.
    this.collapsed = false;

    if (report.state === 'finding' && report.findings > 0) {
      this.root.append(this.finding(report));
    }
  }

  private clear(): void {
    if (this.fadeTimer) clearTimeout(this.fadeTimer);
    this.fadeTimer = null;
    for (const node of [...this.root.children]) {
      if (node.tagName !== 'STYLE') node.remove();
    }
  }

  private wrap(child: HTMLElement): HTMLElement {
    const wrap = document.createElement('div');
    wrap.className = 'wrap';
    wrap.append(child);
    return wrap;
  }

  private warning(report: SelfTestReport): HTMLElement {
    const card = document.createElement('div');
    card.className = 'card warning';
    card.setAttribute('role', 'alert');

    const glyph = document.createElement('span');
    glyph.className = 'glyph';
    glyph.textContent = '!';

    const body = document.createElement('div');
    body.className = 'body';

    const head = document.createElement('p');
    head.className = 'head';
    // Not "you are at risk", not "protected". The absence of confirmation,
    // stated plainly, so that pasting anyway is an informed choice.
    head.textContent = 'Cypher isn’t confirmed working on this page.';

    const reason = document.createElement('p');
    reason.className = 'reason';
    reason.textContent = report.reason ?? '';

    body.append(head, reason);

    const collapse = document.createElement('button');
    collapse.className = 'collapse';
    collapse.type = 'button';
    collapse.setAttribute('aria-label', 'Collapse this notice');
    collapse.textContent = '×';
    collapse.addEventListener('click', () => {
      this.collapsed = true;
      if (this.last) this.render(this.last);
    });

    card.append(glyph, body, collapse);
    return this.wrap(card);
  }

  private marker(): HTMLElement {
    const mark = document.createElement('button');
    mark.className = 'mark';
    mark.type = 'button';
    mark.textContent = 'Cypher unconfirmed';
    mark.title = 'Cypher isn’t confirmed working on this page. Click for details.';
    mark.addEventListener('click', () => {
      this.collapsed = false;
      if (this.last) this.render(this.last);
    });
    return this.wrap(mark);
  }

  private finding(report: SelfTestReport): HTMLElement {
    const card = document.createElement('div');
    card.className = 'card finding';
    card.setAttribute('role', 'status');
    const n = report.findings;
    card.textContent = `Cypher replaced ${n} value${n === 1 ? '' : 's'} before sending.`;

    this.fadeTimer = setTimeout(() => {
      card.classList.add('fading');
      this.fadeTimer = setTimeout(() => this.clear(), 400);
    }, 3200);

    return this.wrap(card);
  }
}
