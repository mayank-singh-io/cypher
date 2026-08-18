import { adapterForHost } from '../adapters/registry.js';
import { SelfTest } from '../adapters/selftest.js';
import { watchForSubmit } from '../adapters/submit.js';
import {
  DETECTORS,
  PolicyDetector,
  detect,
  loadPolicy,
  watchPolicy,
} from '../engine/index.js';
import { DEFAULT_PREFS, readPrefs, watchPrefs, type UserPrefs } from '../engine/prefs/read.js';
import type { Detector, Finding } from '../engine/types.js';
import { substitute } from '../engine/twin/substitute.js';
import { Vault } from '../engine/twin/vault.js';
import { BRIDGE, type Envelope, type ToIsolated, type ToMain } from '../interceptor/protocol.js';
import { Banner } from '../ui/banner.js';
import { applyDecision, selectReviewable, sentAsTyped } from '../ui/preview/decide.js';
import {
  post,
  read as readPreview,
  type FromPreview,
  type PreviewFinding,
  type ToPreview,
} from '../ui/preview/protocol.js';

/**
 * The engine's home: the extension's ISOLATED world.
 *
 * The vault lives here and nowhere else. It is never written to chrome.storage,
 * localStorage, IndexedDB or a cookie, and it is never messaged to the service
 * worker. It dies with the page.
 *
 * This bundle may READ storage, to load the department policy and the user's own
 * rules. It can never write: the writer lives in the preview bundle, which never
 * holds the vault. The CI gate enforces both halves by name.
 */
(() => {
  const adapter = adapterForHost(location.host);
  if (!adapter) return;

  const vault = new Vault();
  const banner = new Banner(document);

  const selfTest = new SelfTest({
    isOnline: () => navigator.onLine,
    onReport: (report) => banner.render(report),
    setTimer: (fn, ms) => {
      const id = setTimeout(fn, ms);
      return () => clearTimeout(id);
    },
  });

  selfTest.start();
  const stopWatchingSubmit = watchForSubmit(document, () => selfTest.submitSeen());

  // Government Mode. The department's own file-number formats, tender reference
  // structures and codenames arrive as a local JSON policy; nothing is fetched.
  let detectors: Detector[] = DETECTORS;
  let departmentAllow: readonly string[] = [];
  let prefs: UserPrefs = DEFAULT_PREFS;

  async function reloadPolicy(): Promise<void> {
    const validated = await loadPolicy();
    if (!validated) return;

    // C4: a department that wrote a broken rule must be told which one. Loading
    // zero rules from a file someone wrote and saying nothing is the config-file
    // version of silent non-protection.
    for (const problem of validated.problems) {
      console.error(`[cypher] policy rejected ${problem.where}: ${problem.message}`);
    }

    const policyDetector = new PolicyDetector(validated);
    detectors = [...DETECTORS, policyDetector];
    departmentAllow = policyDetector.allow;
  }

  async function reloadPrefs(): Promise<void> {
    prefs = await readPrefs();
  }

  void reloadPolicy();
  void reloadPrefs();
  watchPolicy(() => void reloadPolicy());
  watchPrefs(() => void reloadPrefs());

  function reply(msg: ToMain): void {
    const env: Envelope<ToMain> = { __cypher: BRIDGE, dir: 'to-main', msg };
    window.postMessage(env, location.origin);
  }

  // ---- the preview round trip ------------------------------------------------

  let previewSeq = 0;
  const previewPending = new Map<number, (m: FromPreview) => void>();

  window.addEventListener('message', (ev: MessageEvent) => {
    const msg = readPreview<FromPreview>(ev, 'from-preview');
    if (!msg) return;
    const resolve = previewPending.get(msg.id);
    if (!resolve) return;
    previewPending.delete(msg.id);
    resolve(msg);
  });

  function askPreview(text: string, findings: PreviewFinding[]): Promise<FromPreview> {
    const id = ++previewSeq;
    return new Promise((resolve) => {
      previewPending.set(id, resolve);
      const review: ToPreview = {
        kind: 'review',
        id,
        text,
        findings,
        showReloadNotice: !prefs.reloadNoticeSeen,
      };
      post<ToPreview>('to-preview', review);
    });
  }

  // ---- sanitisation ----------------------------------------------------------

  /**
   * Ask the user about the findings worth asking about, and return what should be
   * substituted -- or null to withhold the request entirely.
   */
  async function decide(text: string, findings: Finding[]): Promise<Finding[] | null> {
    const reviewable = selectReviewable(findings, prefs);
    if (reviewable.length === 0) return findings;

    // Tell the MAIN world a person is now in the loop, so its fault timeout does
    // not fire while someone reads their own prompt.
    reply({ kind: 'awaiting-user', id: -1 });

    const payload: PreviewFinding[] = reviewable.map((f, i) => ({
      id: i,
      category: f.category,
      severity: f.severity,
      text: f.text,
      detector: f.detector,
    }));

    const answer = await askPreview(text, payload);
    // Cancelled, closed or failed: withhold. An unanswered question is not consent.
    if (answer.kind !== 'decision') return null;

    const wanted = new Set(answer.redact);
    const exposed = sentAsTyped(reviewable, wanted);
    if (exposed.length > 0) {
      console.info(
        `[cypher] sending ${exposed.length} value(s) as typed, at the user's instruction`,
        exposed.map((f) => f.category),
      );
    }
    return applyDecision(findings, reviewable, wanted);
  }

  async function handleSanitize(msg: Extract<ToIsolated, { kind: 'sanitize' }>): Promise<void> {
    const outTexts: string[] = [];
    let reverse: Record<string, string> = {};
    let surfaced = 0;

    for (const text of msg.texts) {
      const { findings } = detect(text, detectors, [...departmentAllow, ...prefs.allow]);
      const approved = await decide(text, findings);
      if (approved === null) {
        reply({ kind: 'unavailable', id: msg.id, reason: 'the send was cancelled' });
        return;
      }
      const result = substitute(text, approved, vault, msg.conversationId);
      outTexts.push(result.sanitized);
      reverse = result.reverse;
      surfaced += result.surfaced.length;
    }

    reply({ kind: 'sanitized', id: msg.id, texts: outTexts, reverse });

    // Report findings, never status. Low-severity matches are protected but not
    // counted here, so an invisible false positive stays invisible.
    selfTest.found(surfaced);
  }

  window.addEventListener('message', (ev: MessageEvent) => {
    if (ev.source !== window) return;
    const env = ev.data as Envelope<ToIsolated> | undefined;
    if (!env || env.__cypher !== BRIDGE || env.dir !== 'to-isolated') return;
    const msg = env.msg;

    switch (msg.kind) {
      case 'sanitize':
        void handleSanitize(msg).catch((err: unknown) => {
          // C4: fail loud. The MAIN world withholds the request when we do not
          // answer with a mapping, so an error here can never leak plaintext.
          console.error('[cypher] detection failed, request withheld', err);
          selfTest.signal('shape-unrecognised');
        });
        break;

      case 'adopt':
        // The server named the conversation we started blind. Move the pending
        // vault under its real id so turn 2 reuses the same tokens (C6).
        vault.adopt(msg.conversationId);
        break;

      case 'signal':
        selfTest.signal(msg.signal);
        break;
    }
  });

  addEventListener(
    'pagehide',
    () => {
      vault.clear();
      stopWatchingSubmit();
    },
    { once: true },
  );
})();
