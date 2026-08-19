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
import { DetectionLane } from '../engine/lane.js';
import { localDate, type StatsDelta } from '../engine/stats/types.js';
import type { Detector, Finding } from '../engine/types.js';
import { substitute } from '../engine/twin/substitute.js';
import { Vault } from '../engine/twin/vault.js';
import { BRIDGE, type Envelope, type ToIsolated, type ToMain } from '../interceptor/protocol.js';
import { trace, traceFault } from '../trace.js';
import { Banner } from '../ui/banner.js';
import { applyDecision, selectReviewable, sentAsTyped } from '../ui/preview/decide.js';
import { postStats } from '../ui/stats/protocol.js';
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
  trace('engine bundle loaded', { adapter: adapter.id });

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

  /**
   * The idle lane, for additive detectors that cannot answer at submit speed.
   *
   * Empty in the shipped build: there are no additive detectors yet. It is wired now
   * so the submit path already reads a cache rather than gaining an await later, and
   * so the shape is exercised by tests before anything depends on it.
   *
   * The submit path never awaits this. Whatever is ready is used; whatever is not is
   * absent, which makes these findings best-effort by construction.
   */
  const lane = new DetectionLane({ detectors: [] });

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

  /**
   * How long the preview bundle gets to prove it exists. Not how long a person
   * gets to decide -- that is unbounded here and capped by the MAIN world once the
   * acknowledgement has arrived.
   */
  const PREVIEW_ACK_MS = 1500;

  /**
   * Ask the preview, in two phases.
   *
   * Phase one waits a moment for an acknowledgement. If none comes, the preview
   * bundle is missing or broken -- a fault, not a slow human -- and it is reported
   * immediately instead of being waited out. Before this existed, a preview that
   * never answered made the send hang silently for five minutes, which is
   * indistinguishable from the extension doing nothing at all.
   */
  function askPreview(
    text: string,
    findings: PreviewFinding[],
  ): Promise<FromPreview | 'no-preview'> {
    const id = ++previewSeq;
    return new Promise((resolve) => {
      let acked = false;

      const timer = setTimeout(() => {
        if (acked) return;
        previewPending.delete(id);
        resolve('no-preview');
      }, PREVIEW_ACK_MS);

      previewPending.set(id, (m) => {
        if (m.kind === 'ack') {
          acked = true;
          clearTimeout(timer);
          trace('preview acknowledged');
          // Only now is a human plausibly involved, so only now extend the clock.
          reply({ kind: 'awaiting-user', id: -1 });
          previewPending.set(id, (later) => {
            previewPending.delete(id);
            resolve(later);
          });
          return;
        }
        clearTimeout(timer);
        previewPending.delete(id);
        resolve(m);
      });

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

  // ---- counting --------------------------------------------------------------

  /**
   * Hand the stats bundle a day's worth of counts.
   *
   * The date is computed here and nothing finer is ever produced, so a time of day
   * does not exist anywhere to be persisted by accident. Categories and severities
   * only -- no values, and no hostname, even though this code obviously knows one.
   */
  function record(
    replaced: Finding[],
    exposed: Finding[],
    withheld: boolean,
    degraded = false,
  ): void {
    postStats({
      kind: 'record',
      delta: {
        date: localDate(new Date()),
        replaced: replaced.map((f) => ({ category: f.category, severity: f.severity })),
        sentAsTyped: exposed.map((f) => f.category),
        withheld,
        ...(degraded ? { degraded: true } : {}),
      } satisfies StatsDelta,
    });
  }

  // ---- sanitisation ----------------------------------------------------------

  /**
   * What one prompt was decided to be.
   *
   * `exposed` used to be stashed in a variable outside this function and read back
   * after the await, which is a race waiting for the day two prompts overlap: the
   * second call would reset it while the first was still waiting on a dialog.
   * Returning it removes the shared state rather than documenting around it.
   */
  interface Decided {
    approved: Finding[];
    exposed: Finding[];
  }

  /**
   * Ask the user about the findings worth asking about, and return what should be
   * substituted -- or null to withhold the request entirely.
   */
  async function decide(text: string, findings: Finding[]): Promise<Decided | null> {
    const reviewable = selectReviewable(findings, prefs);
    if (reviewable.length === 0) {
      trace('nothing to review, substituting silently', { findings: findings.length });
      return { approved: findings, exposed: [] };
    }

    const payload: PreviewFinding[] = reviewable.map((f, i) => ({
      id: i,
      category: f.category,
      severity: f.severity,
      text: f.text,
      detector: f.detector,
    }));

    const answer = await askPreview(text, payload);

    if (answer === 'no-preview') {
      // Fail loud and fast rather than hanging. The user sees a banner and the
      // request is withheld, which is the same stance as an unreachable engine.
      traceFault('the preview did not respond; request withheld', {
        hint: 'preview.js may not be loaded -- reload the extension and the page',
      });
      selfTest.signal('shape-unrecognised');
      return null;
    }

    // Cancelled, closed or failed: withhold. An unanswered question is not consent.
    if (answer.kind !== 'decision') {
      trace('send cancelled by the user');
      return null;
    }

    const wanted = new Set(answer.redact);
    const exposed = sentAsTyped(reviewable, wanted);
    if (exposed.length > 0) {
      console.info(
        `[cypher] sending ${exposed.length} value(s) as typed, at the user's instruction`,
        exposed.map((f) => f.category),
      );
    }
    return { approved: applyDecision(findings, reviewable, wanted), exposed };
  }

  async function handleSanitize(msg: Extract<ToIsolated, { kind: 'sanitize' }>): Promise<void> {
    const outTexts: string[] = [];
    let reverse: Record<string, string> = {};
    let surfaced = 0;

    for (const text of msg.texts) {
      const sync = detect(text, detectors, [...departmentAllow, ...prefs.allow]);

      // Read, never awaited. A lane pass that has not finished contributes nothing
      // rather than delaying the send.
      const ready = lane.readyFor(text);
      const findings = [...sync.findings, ...ready.findings];
      const degraded = [...sync.degraded, ...ready.degraded];

      if (degraded.length > 0) {
        // Loud, and counted. Protection is degraded but present: Layer 1 and Layer 2
        // findings are all here. A detector that quietly stopped working must never
        // look like one that found nothing.
        traceFault('a detector was skipped; semantic detection is degraded', {
          detectors: degraded.map((d) => d.detector),
        });
      }

      trace('detected', {
        chars: text.length,
        findings: findings.length,
        fromLane: ready.findings.length,
        categories: [...new Set(findings.map((f) => f.category))],
      });
      const decided = await decide(text, findings);
      if (decided === null) {
        // A withheld request is counted as withheld and nothing else: it has no
        // findings to attribute, which is the point of withholding it.
        record([], [], true, degraded.length > 0);
        reply({ kind: 'unavailable', id: msg.id, reason: 'the send was cancelled' });
        return;
      }
      const result = substitute(text, decided.approved, vault, msg.conversationId);
      outTexts.push(result.sanitized);
      reverse = result.reverse;
      surfaced += result.surfaced.length;
      record(result.applied, decided.exposed, false, degraded.length > 0);
    }

    trace('sanitised, handing the body back', { tokens: Object.keys(reverse).length });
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
      // The lane caches findings derived from the prompt, so it dies with the page for
      // the same reason the vault does.
      lane.clear();
      stopWatchingSubmit();
    },
    { once: true },
  );
})();
