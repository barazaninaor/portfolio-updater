"use strict";
// Connects the site to the extension.
(() => {
  const TAG = "fibonacci-updater";
  const post = message => window.postMessage({ ...message, tag: TAG, from: "extension" }, location.origin);
  chrome.runtime.onMessage.addListener(message => { post(message); });
  window.addEventListener("message", async e => {
    if (e.source !== window || e.data?.tag !== TAG || e.data.from !== "site") return;
    if (e.data.type === "hello") post({ type: "ready" });
    if (e.data.type !== "fill") return;
    let error;
    try { error = await chrome.runtime.sendMessage({ type: "fill", rows: e.data.rows }); }
    catch { error = "התוסף עודכן. צריך לרענן את הדף."; }
    if (!error) return;
    for (const { id } of e.data.rows) post({ type: "row", id, state: null });
    post({ type: "message", text: error, bad: true });
  });
})();
