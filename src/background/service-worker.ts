/**
 * Lifecycle only.
 *
 * The service worker never sees a prompt and never sees a mapping. It exists so
 * that later milestones have somewhere to load Government Mode policy files
 * from (M6) and somewhere to own the toolbar badge (M3). If this file ever
 * imports the vault, that is a defect.
 */
chrome.runtime.onInstalled.addListener(() => {
  // No network call, no telemetry, no error reporting. C1.
  console.info('[cypher] installed');
});
