"use strict";
const SITE = "https://naorbarazanigfo.github.io/fibonacci-updater/";

chrome.action.onClicked.addListener(() => chrome.runtime.openOptionsPage());

const report = (siteTab, message) => chrome.tabs.sendMessage(siteTab, message).catch(() => {});
// Tabs still at work, by "job<tab id>". Kept in session storage because Chrome may stop this script in between.
const key = tabId => "job" + tabId;

async function loaded(tabId) {
  for (let i = 0; i < 240; i++) {
    if ((await chrome.tabs.get(tabId)).status === "complete") return;
    await new Promise(resolve => setTimeout(resolve, 250));
  }
  throw new Error("The system did not load");
}

// job: { row } to create a portfolio, or { fields } to read the values of these dropdowns
async function start(tabId, { row, fields }, siteTab) {
  await chrome.storage.session.set({ [key(tabId)]: { id: row?.id, siteTab } });
  try {
    await loaded(tabId);
    const target = { tabId };
    await chrome.scripting.executeScript({ target, files: ["fill.js"] });
    await chrome.scripting.executeScript({ target, func: (r, f, s) => { if (r) startPortfolio(r, s); else startLists(f, s); }, args: [row ?? null, fields ?? null, siteTab] });
  } catch (error) {
    console.warn(error);
    await chrome.storage.session.remove(key(tabId));
    const text = "לא הצלחנו להגיע למערכת. בדקו שאתם מחוברים.";
    report(siteTab, row ? { type: "row", id: row.id, state: null, text } : { type: "message", text, bad: true });
  }
}

// One tab for each job, all in a window of their own. Returns an error for the user, or "".
async function open(jobs, siteTab) {
  const { url } = await chrome.storage.local.get("url");
  if (!url) { chrome.runtime.openOptionsPage(); return "קודם מגדירים את כתובת המערכת, בדף שנפתח."; }
  const { protocol, hostname } = new URL(url);
  if (!await chrome.permissions.contains({ origins: [`${protocol}//${hostname}/*`] })) {
    chrome.runtime.openOptionsPage();
    return "צריך לאשר לתוסף גישה למערכת, בדף שנפתח.";
  }
  const { tabs } = await chrome.windows.create({ url: jobs.map(() => url), state: "maximized" });
  jobs.forEach((job, i) => start(tabs[i].id, job, siteTab));
  return "";
}

chrome.runtime.onMessage.addListener((message, sender, respond) => {
  if (message.type === "fill" || message.type === "lists") {
    if (!sender.tab || !sender.url?.startsWith(SITE)) return false;
    const jobs = message.type === "fill" ? message.rows.map(row => ({ row })) : [{ fields: message.fields }];
    open(jobs, sender.tab.id).then(respond, error => { console.warn(error); respond("פתיחת הלשוניות נכשלה."); });
    return true;
  }
  // Chrome does not draw hidden tabs, so a tab that is stuck asks to be shown for a moment
  if (message.type === "front") chrome.tabs.update(sender.tab.id, { active: true }).catch(() => {});
  if (message.type === "report") {
    chrome.storage.session.remove(key(sender.tab.id)).then(() => {
      const { lists } = message.report;
      if (lists && Object.keys(lists).length) {
        chrome.storage.local.set({ lists });
        chrome.tabs.remove(sender.tab.id).catch(() => {}); // closes the empty form without saving
      }
      report(message.siteTab, message.report);
      if (message.report.number) chrome.tabs.remove(sender.tab.id).catch(() => {}); // nothing left to do there
    });
  }
  return false;
});

chrome.tabs.onRemoved.addListener(async tabId => {
  const { [key(tabId)]: job } = await chrome.storage.session.get(key(tabId));
  if (!job) return;
  await chrome.storage.session.remove(key(tabId));
  const text = "הלשונית נסגרה באמצע";
  report(job.siteTab, job.id ? { type: "row", id: job.id, state: "check", text } : { type: "message", text, bad: true });
});
