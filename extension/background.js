"use strict";
const SITE = "https://naorbarazanigfo.github.io/fibonacci-updater/";

chrome.action.onClicked.addListener(() => chrome.runtime.openOptionsPage());

const report = (siteTab, message) => chrome.tabs.sendMessage(siteTab, message).catch(() => {});
// Tabs still at work, by "job<tab id>". Kept in session storage because Chrome may stop this script in between.
const key = tabId => "job" + tabId;

// The system opens its forms by address: no number for a new portfolio, a number to edit one
async function address(form, code) {
  const { url } = await chrome.storage.local.get("url");
  const result = new URL(url);
  result.searchParams.delete("dialog");
  result.searchParams.delete("dialogItemId");
  if (form) result.searchParams.set("dialog", "investment-portfolios");
  if (code) result.searchParams.set("dialogItemId", code);
  return result.href;
}

async function loaded(tabId, code) {
  for (let i = 0; i < 240; i++) {
    const tab = await chrome.tabs.get(tabId);
    if (tab.status === "complete" && (!code || new URL(tab.url).searchParams.get("dialogItemId") === String(code))) return;
    await new Promise(resolve => setTimeout(resolve, 250));
  }
  throw new Error("The system did not load");
}

// job: { row } to create a portfolio, { row, code } to edit the copy made for it, { fields } to read the lists
async function start(tabId, job, siteTab) {
  const { row, code } = job;
  await chrome.storage.session.set({ [key(tabId)]: { id: row?.id, code, siteTab } });
  try {
    await loaded(tabId, code);
    const target = { tabId };
    await chrome.scripting.executeScript({ target, files: ["fill.js"] });
    await chrome.scripting.executeScript({ target, func: (j, s) => { startJob(j, s); }, args: [job, siteTab] });
  } catch (error) {
    console.warn(error);
    await chrome.storage.session.remove(key(tabId));
    const text = code ? "התיק נוצר כהעתק, אבל לא נפתח לעריכה" : "לא הצלחנו להגיע למערכת. בדקו שאתם מחוברים.";
    report(siteTab, row ? { type: "row", id: row.id, state: code ? "check" : null, number: code && String(code), text } : { type: "message", text, bad: true });
  }
}

// One tab for each job, beside the site and in its window. The site stays in front. Returns an error for the user, or "".
async function open(jobs, site) {
  const { url } = await chrome.storage.local.get("url");
  if (!url) { chrome.runtime.openOptionsPage(); return "קודם מגדירים את כתובת המערכת, בדף שנפתח."; }
  const { protocol, hostname } = new URL(url);
  if (!await chrome.permissions.contains({ origins: [`${protocol}//${hostname}/*`] })) {
    chrome.runtime.openOptionsPage();
    return "צריך לאשר לתוסף גישה למערכת, בדף שנפתח.";
  }
  const urls = await Promise.all(jobs.map(job => address(!job.row?.source)));
  const tabs = [];
  for (const [i, url] of urls.entries()) {
    tabs.push(await chrome.tabs.create({ url, windowId: site.windowId, index: site.index + 1 + i, openerTabId: site.id, active: false }));
  }
  jobs.forEach((job, i) => start(tabs[i].id, job, site.id));
  return "";
}

// The general details of a portfolio, by the names in the form. What belongs to its client only is never passed on.
const GENERAL = {
  "יצרן": "investmentInstitution", "קטגורית השקעה": "investmentCategory", "מטבע": "currencyCode", "מדיניות השקעה": "investmentPolicy",
  "נזילות": "liquidity", "מסלול השקעה": "investmentTrack", "סוג השקעה": "investmentType", "תוכנית": "program", "מיסוי": "taxTrack",
  "פעיל": "portfolioStatus", "סחיר": "tradable", "פורטפוליו סינטטי": "syntheticPortfolio", "תיק אחוזוני": "percentageWeighted", "תשואה": "yield",
  "190": "oneNinety", "עמלות לקבל": "receiveCommissions", "חלוקות": "distributions", "הוסף תיק לדוח": "addPortfolioToReport",
  "סנכרן נכסים לתיק": "syncAssetsToPortfolios", "חיוב עמלות שירות": "payServiceFee",
};
async function source(code) {
  const { url } = await chrome.storage.local.get("url");
  if (!url) return { error: "קודם מגדירים את כתובת המערכת, בדף של התוסף." };
  const get = async path => {
    const response = await fetch(`${new URL(url).origin}/api/investment-portfolios${path}`, { credentials: "include" });
    if (!response.ok) throw new Error("source " + response.status);
    return response.json();
  };
  const query = new URLSearchParams({ take: 5, skip: 0, "filters[id__number]": code });
  const listed = (await get("?" + query)).rows.find(p => p.id === Number(code));
  if (!listed) return { error: `תיק ${code} לא נמצא במערכת.` };
  const full = { ...await get("/" + Number(code)), ...listed };
  const values = {};
  for (const [label, name] of Object.entries(GENERAL)) if (["string", "boolean"].includes(typeof full[name]) && full[name] !== "") values[label] = full[name];
  return { values };
}

// Back to the site, unless the user is looking at something else
async function close(tabId, siteTab) {
  const tab = await chrome.tabs.get(tabId).catch(() => null);
  if (tab?.active) await chrome.tabs.update(siteTab, { active: true }).catch(() => {});
  chrome.tabs.remove(tabId).catch(() => {});
}

// Stuck tabs are shown in turn, each long enough to move on
const waiting = new Set();
let showing = false;
async function front(tabId) {
  waiting.add(tabId);
  if (showing) return;
  showing = true;
  for (const id of waiting) {
    waiting.delete(id);
    const shown = await chrome.tabs.update(id, { active: true }).catch(() => null);
    if (shown) await new Promise(resolve => setTimeout(resolve, 2500));
  }
  showing = false;
}

async function edit(tabId, { row, code, siteTab }) {
  // Known to the site from this moment, whatever happens next
  report(siteTab, { type: "row", id: row.id, state: "working", number: String(code) });
  await chrome.tabs.update(tabId, { url: await address(true, code) });
  await start(tabId, { row, code }, siteTab);
}

chrome.runtime.onMessage.addListener((message, sender, respond) => {
  if (!sender.tab) return false;
  // A site cannot link to this page, an extension can open it
  if (message.type === "manage" && sender.url?.startsWith(SITE)) chrome.tabs.create({ url: "chrome://extensions/?id=" + chrome.runtime.id });
  // Reads the extension's files again from its folder. Not while a portfolio is being made.
  if (message.type === "reload" && sender.url?.startsWith(SITE)) {
    chrome.storage.session.get(null).then(jobs => { if (!Object.keys(jobs).length) chrome.runtime.reload(); });
  }
  if (message.type === "source" && sender.url?.startsWith(SITE)) {
    source(message.code).then(respond, error => { console.warn(error); respond({ error: "לא הצלחנו לקרוא את התיק. בדקו שאתם מחוברים למערכת." }); });
    return true;
  }
  if (message.type === "fill" || message.type === "lists") {
    if (!sender.url?.startsWith(SITE)) return false;
    const jobs = message.type === "fill" ? message.rows.map(row => ({ row })) : [{ fields: message.fields }];
    open(jobs, sender.tab).then(respond, error => { console.warn(error); respond("פתיחת הלשוניות נכשלה."); });
    return true;
  }
  // Chrome does not draw hidden tabs, so a tab that is stuck asks to be shown for a moment
  if (message.type === "front") front(sender.tab.id);
  if (message.type === "copied") edit(sender.tab.id, message);
  if (message.type === "report") {
    chrome.storage.session.remove(key(sender.tab.id)).then(() => {
      const { lists, state, number } = message.report;
      const read = lists && Object.keys(lists).length;
      if (read) chrome.storage.local.set({ systemLists: lists });
      report(message.siteTab, message.report);
      // Nothing left to do there, or nothing was made. Only a tab that needs a look stays open.
      if (read || (state === "saved" && number) || state === null) close(sender.tab.id, message.siteTab);
    });
  }
  return false;
});

chrome.tabs.onRemoved.addListener(async tabId => {
  const { [key(tabId)]: job } = await chrome.storage.session.get(key(tabId));
  if (!job) return;
  await chrome.storage.session.remove(key(tabId));
  const text = job.code ? "הלשונית נסגרה לפני שההעתק עודכן, ונשארו בו פרטים מהתיק המקורי" : "הלשונית נסגרה באמצע";
  report(job.siteTab, job.id ? { type: "row", id: job.id, state: "check", number: job.code && String(job.code), text } : { type: "message", text, bad: true });
});
