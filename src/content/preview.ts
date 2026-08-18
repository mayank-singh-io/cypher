import { adapterForHost } from '../adapters/registry.js';
import type { Category } from '../engine/types.js';
import { showPreview } from '../ui/preview/modal.js';
import { allowValue, alwaysRedact, markReloadNoticeSeen } from '../ui/preview/prefs-write.js';
import { post, read, type FromPreview, type ToPreview } from '../ui/preview/protocol.js';
import { trace } from '../trace.js';

/**
 * The preview bundle.
 *
 * Owns the pre-send dialog and the user's own rules, and nothing else. It never
 * imports the vault, the twin, or any detector, so the CI gate can permit it to
 * write to storage while the engine bundle stays write-free.
 *
 * It does see the prompt text, which is unavoidable for a dialog whose job is to
 * show the user their own prompt — and costs nothing, since the text is already in
 * the composer this script is running alongside.
 */
(() => {
  if (!adapterForHost(location.host)) return;
  trace('preview bundle loaded');

  let open = false;

  window.addEventListener('message', (ev: MessageEvent) => {
    const msg = read<ToPreview>(ev, 'to-preview');
    if (!msg || msg.kind !== 'review') return;

    // Answer first, decide later. The engine needs to know this bundle exists
    // before it starts waiting on a human timescale.
    post<FromPreview>('from-preview', { kind: 'ack', id: msg.id });
    trace('preview review received', { findings: msg.findings.length });

    // One dialog at a time. A second concurrent submit is withheld rather than
    // queued behind a dialog the user cannot see.
    if (open) {
      post<FromPreview>('from-preview', { kind: 'cancelled', id: msg.id });
      return;
    }
    open = true;

    void showPreview(msg.text, msg.findings, msg.showReloadNotice)
      .then(async (decision) => {
        if (!decision) {
          post<FromPreview>('from-preview', { kind: 'cancelled', id: msg.id });
          return;
        }

        // Reply before persisting, so a slow or failing write never delays a send
        // the user has already approved.
        post<FromPreview>('from-preview', { kind: 'decision', id: msg.id, redact: [...decision.redact] });

        for (const value of decision.allow) await allowValue(value);
        for (const category of decision.autoRedact) await alwaysRedact(category as Category);
        if (decision.dismissedReloadNotice) await markReloadNoticeSeen();
      })
      .catch(() => {
        // C4: any failure here withholds rather than sends.
        post<FromPreview>('from-preview', { kind: 'cancelled', id: msg.id });
      })
      .finally(() => {
        open = false;
      });
  });
})();
