"use strict";
// Connects the site to the extension.
(() => {
  const TAG = "fibonacci-updater";
  const post = message => window.postMessage({ ...message, tag: TAG, from: "extension" }, location.origin);
  chrome.runtime.onMessage.addListener(message => { post(message); });
  window.addEventListener("message", async e => {
    if (e.source !== window || e.data?.tag !== TAG || e.data.from !== "site") return;
    if (e.data.type === "hello") {
      post({ type: "ready", version: chrome.runtime.getManifest().version, manage: true, reload: true });
      chrome.runtime.sendMessage({ type: "drop" }).catch(() => {}); // the page was just loaded, and does not know rows that still wait
      const { systemLists: lists, systemFull: full = [], systemTwice: twice = {} } = await chrome.storage.local.get(["systemLists", "systemFull", "systemTwice"]);
      chrome.storage.local.remove("lists"); // versions before 0.3.1 mixed up some of the lists
      if (lists) post({ type: "lists", lists, full, twice, stored: true });
    }
    if (["manage", "reload"].includes(e.data.type)) chrome.runtime.sendMessage({ type: e.data.type }).catch(() => {});
    if (e.data.type === "drop") chrome.runtime.sendMessage({ type: "drop", ids: e.data.ids }).catch(() => {});
    if (e.data.type === "source") {
      const { id, code } = e.data;
      let answer;
      try { answer = await chrome.runtime.sendMessage({ type: "source", code }); }
      catch { answer = { error: "התוסף עודכן. צריך לרענן את הדף." }; }
      return post({ type: "source", id, code, ...answer });
    }
    if (e.data.type === "transfers") {
      const { id, items } = e.data;
      let answer;
      try { answer = await chrome.runtime.sendMessage({ type: "transfers", items }); }
      catch { answer = { error: "התוסף עודכן. צריך לרענן את הדף." }; }
      return post({ type: "transfers", id, ...answer });
    }
    if (!["fill", "lists"].includes(e.data.type)) return;
    let error;
    try { error = await chrome.runtime.sendMessage({ type: e.data.type, rows: e.data.rows }); }
    catch { error = "התוסף עודכן. צריך לרענן את הדף."; }
    if (!error) return;
    for (const { id } of e.data.rows ?? []) post({ type: "row", id, state: null });
    post({ type: "message", text: error, bad: true });
  });
})();
