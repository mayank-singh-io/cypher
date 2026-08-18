/**
 * A one-line trace of the pipeline, always on.
 *
 * This exists because the first time anyone loads the extension, the interesting
 * question is not "is there a bug" but "how far did the prompt get". Six things
 * have to happen in order -- hook installed, request claimed, prompt found, engine
 * answered, preview answered, body rewritten -- and until now a failure at any one
 * of them looked identical from the outside: press Enter, nothing happens.
 *
 * Logged at console.debug so it is filterable and costs nothing to leave in. Values
 * are never logged, only categories, counts and lengths: a trace that printed the
 * prompt would put the confidential text into a place the product does not control.
 */
const TAG = '[cypher]';

export function trace(step: string, detail?: Record<string, unknown>): void {
  if (detail === undefined) {
    console.debug(`${TAG} ${step}`);
    return;
  }
  console.debug(`${TAG} ${step}`, detail);
}

/** A failure the user needs to know about, not just a step that did not happen. */
export function traceFault(step: string, detail?: Record<string, unknown>): void {
  console.warn(`${TAG} ${step}`, detail ?? '');
}
