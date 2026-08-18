/**
 * Lifecycle, and opening the dashboard.
 *
 * The service worker still never sees a prompt and never sees a mapping. It owns
 * the toolbar click because a content script cannot open a tab, and that is the
 * whole of its involvement with the dashboard -- the counts it displays are read by
 * the page itself, straight from local storage. If this file ever imports the
 * vault, or starts relaying counts, that is a defect.
 */
chrome.runtime.onInstalled.addListener(() => {
  // No network call, no telemetry, no error reporting. C1.
  console.info('[cypher] installed');
});

// No default_popup in the manifest, so this fires. A full tab rather than a popup:
// a thirty-day trend does not fit in 400 pixels.
chrome.action.onClicked.addListener(() => {
  void chrome.tabs.create({ url: chrome.runtime.getURL('dashboard.html') });
});
