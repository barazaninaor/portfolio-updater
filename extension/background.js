"use strict";
// The site and its copy. The same addresses are in manifest.json.
const SITES = ["https://naorbarazanigfo.github.io/fibonacci-updater/", "https://barazaninaor.github.io/portfolio-updater/"];
const fromSite = sender => SITES.some(site => sender.url?.startsWith(site));

chrome.action.onClicked.addListener(() => chrome.runtime.openOptionsPage());

const report = (siteTab, message) => chrome.tabs.sendMessage(siteTab, message).catch(() => {});
// Chrome may stop this script at any moment, so everything it has to remember is in session storage:
//   "queue": [{ job, siteTab }], the rows that wait for a tab. Nothing was made for them yet.
//   "job<tab id>": { job, siteTab, phase, pressed }, the tabs at work. phase: "opening", or "running" once fill.js has the job.
//     pressed: fill.js is about to press save, so the portfolio may exist.
//   "left<row id>": the tab that stayed open after its row was done, for the user to look at.
const TABS = 4;
const key = tabId => "job" + tabId;
const memory = chrome.storage.session;
const tabsAtWork = all => Object.entries(all).filter(([name]) => name.startsWith("job")).map(([name, work]) => ({ ...work, tabId: Number(name.slice(3)) }));
// One change of the memory at a time
let last = Promise.resolve();
const alone = change => { const done = last.then(change); last = done.catch(error => console.warn(error)); return done; };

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

const starting = new Set(); // tabs that this run of the script is opening now
// job: { row } to create a portfolio, { row, code } to edit the copy made for it.
// With row.change the row closes a portfolio that exists, or adds a note to it, and nothing new is made.
async function begin(tabId, { job, siteTab }) {
  if (starting.has(tabId)) return;
  starting.add(tabId);
  const { code } = job, shown = code ?? job.row.change?.code; // the portfolio that the form shows
  try {
    if (code && new URL((await chrome.tabs.get(tabId)).url).searchParams.get("dialogItemId") !== String(code)) await chrome.tabs.update(tabId, { url: await address(true, code) });
    await loaded(tabId, shown);
    const target = { tabId };
    await chrome.scripting.executeScript({ target, files: ["fill.js"] });
    await chrome.scripting.executeScript({ target, func: (j, s) => { startJob(j, s); }, args: [job, siteTab] }); // the page takes only one job
    await alone(async () => {
      const { [key(tabId)]: work } = await memory.get(key(tabId));
      if (work) await memory.set({ [key(tabId)]: { ...work, phase: "running" } });
    });
  } catch (error) {
    console.warn(error);
    if (!await chrome.tabs.get(tabId).catch(() => null)) return lost(tabId); // the user closed it
    await done(tabId, code ? { state: "check", number: String(code), text: "התיק נוצר כהעתק, אבל לא נפתח לעריכה" }
      : { state: null, stop: true, text: "לא הצלחנו להגיע למערכת. בדקו שאתם מחוברים." });
  } finally {
    starting.delete(tabId);
  }
}

// Gives waiting rows to tabs, a few at a time, beside the site and in its window. The site stays in front.
const who = ({ row }) => row.change ? "change " + row.change.code : ["לקוח", "שם התיק"].map(label => row.values.find(v => v.label === label)?.value.replace(/["'״׳“”’]/g, "").replace(/\s+/g, " ").trim().toLowerCase()).join("\n");
const pump = () => alone(async () => {
  for (;;) {
    const all = await memory.get(null), queue = all.queue ?? [], busy = tabsAtWork(all);
    if (queue.length || busy.length) chrome.alarms.create("queue", { periodInMinutes: 0.5 }); // wakes this script if it was stopped
    else chrome.alarms.clear("queue");
    if (busy.length >= TABS) return;
    // Two rows with the same client and name go one after the other, so the second finds the portfolio of the first.
    // So do two changes of one portfolio.
    const names = new Set(busy.map(work => who(work.job)));
    const at = queue.findIndex(({ job }) => !names.has(who(job)));
    if (at < 0) return;
    const [next] = queue.splice(at, 1);
    const site = await chrome.tabs.get(next.siteTab).catch(() => null);
    if (!site) { await memory.set({ queue: queue.filter(x => x.siteTab !== next.siteTab) }); continue; }
    const tab = await chrome.tabs.create({ url: await address(!next.job.row.source, next.job.row.change?.code), windowId: site.windowId, index: site.index + 1 + busy.length, openerTabId: site.id, active: false });
    const work = { ...next, phase: "opening" };
    await memory.set({ queue, [key(tab.id)]: work });
    report(next.siteTab, { type: "row", id: next.job.row.id, state: "working" });
    begin(tab.id, work);
  }
});

// The end of a row. With stop, the rows that wait would end the same way, so they are given back.
async function done(tabId, { stop, ...result }) {
  await alone(async () => {
    const { [key(tabId)]: work, queue = [] } = await memory.get([key(tabId), "queue"]);
    if (!work) return; // the row was already reported, or sent again
    const { siteTab, job: { row } } = work;
    await memory.remove(key(tabId));
    // Nothing left to do there, or nothing was made. Only a tab that needs a look stays open.
    if ((result.state === "saved" && result.number) || result.state === "exists" || (result.state === null && !stop)) close(tabId, siteTab);
    else await memory.set({ ["left" + row.id]: tabId });
    report(siteTab, { type: "row", id: row.id, ...result });
    if (!stop) return;
    await memory.set({ queue: queue.filter(x => x.siteTab !== siteTab) });
    for (const { job } of queue.filter(x => x.siteTab === siteTab)) report(siteTab, { type: "row", id: job.row.id, state: null });
  });
  await pump();
}

// The tab was closed, or its page was replaced, before the row was done
async function lost(tabId, how = "הלשונית נסגרה") {
  const { [key(tabId)]: work } = await memory.get(key(tabId));
  if (!work) return;
  const { code, row: { change } } = work.job;
  await done(tabId, change ? (work.pressed ? { state: "check", number: change.code, text: how + " אחרי שנלחץ שמור" } : { state: "unsaved", number: change.code, text: how + " לפני השמירה, והתיק לא השתנה" }) : code ? { state: "check", number: String(code), text: how + " לפני שההעתק עודכן, ונשארו בו פרטים מהתיק המקורי" }
    : work.pressed ? { state: "check", text: how + " אחרי שנלחץ שמור" } : { state: "unsaved", text: how + " לפני השמירה" });
}
const alive = tabId => chrome.scripting.executeScript({ target: { tabId }, func: () => typeof startJob === "function" }).then(([answer]) => answer.result, () => false);
async function check(tabId) {
  const { [key(tabId)]: work } = await memory.get(key(tabId));
  if (work?.phase === "running" && !starting.has(tabId) && !await alive(tabId)) {
    const { [key(tabId)]: now } = await memory.get(key(tabId)); // it may have moved on to edit a copy meanwhile
    if (now?.phase === "running") await lost(tabId, "הדף של המערכת נטען מחדש");
  }
}

// After this script was stopped: goes on with the tabs that were being opened, and with the rows that wait
async function resume() {
  for (const work of tabsAtWork(await memory.get(null))) {
    if (starting.has(work.tabId)) continue;
    if (!await chrome.tabs.get(work.tabId).catch(() => null)) await lost(work.tabId);
    else if (work.phase === "opening") begin(work.tabId, work);
    else await check(work.tabId);
  }
  await pump();
}
chrome.alarms.onAlarm.addListener(resume);
resume();

// Returns an error for the user, or ""
async function allowed() {
  const { url } = await chrome.storage.local.get("url");
  if (!url) { chrome.runtime.openOptionsPage(); return "קודם מגדירים את כתובת המערכת, בדף שנפתח."; }
  const { protocol, hostname } = new URL(url);
  if (await chrome.permissions.contains({ origins: [`${protocol}//${hostname}/*`] })) return "";
  chrome.runtime.openOptionsPage();
  return "צריך לאשר לתוסף גישה למערכת, בדף שנפתח.";
}
async function add(rows, siteTab) {
  const error = await allowed();
  if (error) return error;
  await alone(async () => {
    const all = await memory.get(null), sent = new Set(rows.map(row => row.id));
    // The old tab of a row that is sent again still holds the filled form, and could be saved by mistake
    const old = [...rows.map(row => all["left" + row.id]), ...tabsAtWork(all).filter(work => sent.has(work.job.row.id)).map(work => work.tabId)].filter(Boolean);
    await memory.remove([...rows.map(row => "left" + row.id), ...old.map(key)]);
    await Promise.all(old.map(tabId => chrome.tabs.remove(tabId).catch(() => {})));
    await memory.set({ queue: [...(all.queue ?? []).filter(x => !sent.has(x.job.row.id)), ...rows.map(row => ({ job: { row }, siteTab }))] });
  });
  pump();
  return "";
}
// Rows that wait and are not wanted any more. Without ids: all the rows of this site tab.
const drop = (siteTab, ids) => alone(async () => {
  const { queue = [] } = await memory.get("queue");
  await memory.set({ queue: queue.filter(x => x.siteTab !== siteTab || (ids && !ids.includes(x.job.row.id))) });
});

// Reading only, from the system itself and with the user's own sign-in
async function read(path, params) {
  const { url } = await chrome.storage.local.get("url");
  const response = await fetch(`${new URL(url).origin}/api/${path}${params ? "?" + new URLSearchParams(params) : ""}`, { credentials: "include" });
  if (!response.ok) throw new Error(path + " " + response.status);
  return response.json();
}
async function pages(path, more = {}) {
  const rows = [];
  for (;;) {
    const page = await read(path, { ...more, take: 1000, skip: rows.length });
    rows.push(...page.rows);
    if (!page.rows.length || rows.length >= (page.total ?? Infinity) || (page.total == null && page.rows.length < 1000)) return { rows, full: page.total != null && rows.length === page.total };
  }
}
// The system fills its dropdowns from one call that returns all of their values. Here: the type of each list in it.
const TYPES = {
  "יצרן": "investment institution", "קטגורית השקעה": "investment category", "מדיניות השקעה": "investment policy", "נזילות": "liquidity",
  "מסלול השקעה": "investment track", "סוג השקעה": "investment type", "תוכנית": "program", "מיסוי": "tax track",
};
function dropdowns({ values, currencies }) {
  const found = Object.fromEntries(Object.entries(TYPES).map(([label, type]) => [label, values.filter(v => v.type === type).map(v => String(v.name))]));
  return { ...found, "מטבע": currencies.map(c => `${c.assetCode} - ${c.assetName}`) };
}
let names = null, readAt = 0; // the rows of one sending ask for the same lists
async function namesOf(label) {
  if (!names || Date.now() - readAt > 60000) { readAt = Date.now(); names = read("predefined").then(dropdowns); names.catch(() => { names = null; }); }
  return (await names)[label] ?? null;
}

// Every list goes to the site with what is known about it. full: surely all of its values. twice: names that two different values share.
async function readLists(siteTab) {
  const error = await allowed();
  if (error) return error;
  const [clients, banks, fixed] = await Promise.all([
    pages("group-accounts").then(({ rows, full }) => ({ full, list: rows.map(c => `${String(c.accountName).trim()} (${c.id})`) })),
    pages("banks").then(({ rows, full }) => ({ full, list: rows.map(b => String(b.bankName)) })).catch(() => null),
    read("predefined").then(dropdowns).catch(error => { console.warn(error); return {}; }),
  ]);
  const found = { "לקוח": clients, ...(banks && { "שם בנק": banks }), ...Object.fromEntries(Object.entries(fixed).map(([label, list]) => [label, { full: true, list }])) };
  const { systemLists = {}, systemFull = [] } = await chrome.storage.local.get(["systemLists", "systemFull"]);
  const lists = { ...systemLists }, full = new Set(systemFull), twice = {}, notes = [];
  for (const [label, { list, full: all }] of Object.entries(found)) {
    const trimmed = list.map(name => name.trim()).filter(Boolean), unique = [...new Set(trimmed)].sort((a, b) => a.localeCompare(b, "he"));
    if (!unique.length) continue;
    const before = systemLists[label]?.length ?? 0;
    if (unique.length < before) {
      notes.push(`${label}: נטענו ${unique.length} ערכים, פחות מ-${before} שהיו שמורים. ` + (all ? "הרשימה מלאה, ולכן היא הוחלפה." : "לא בטוח שהרשימה מלאה, ולכן נשארה הקודמת."));
      if (!all) { full.delete(label); continue; }
    }
    lists[label] = unique;
    if (all) full.add(label); else full.delete(label);
    const again = new Set(trimmed.filter((name, i) => trimmed.indexOf(name) !== i));
    if (again.size) twice[label] = [...again];
  }
  for (const label of Object.keys(systemLists)) if (!found[label]?.list.length) { full.delete(label); notes.push(`${label}: לא נטענה עכשיו, ונשארה הרשימה הקודמת.`); }
  await chrome.storage.local.set({ systemLists: lists, systemFull: [...full], systemTwice: twice });
  report(siteTab, { type: "lists", lists, full: [...full], twice, notes });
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
  const query = { take: 5, skip: 0, "filters[id__number]": code };
  const listed = (await read("investment-portfolios", query)).rows.find(p => p.id === Number(code));
  if (!listed) return { error: `תיק ${code} לא נמצא במערכת.` };
  const full = { ...await read("investment-portfolios/" + Number(code)), ...listed };
  const values = {};
  for (const [label, name] of Object.entries(GENERAL)) if (["string", "boolean"].includes(typeof full[name]) && full[name] !== "") values[label] = full[name];
  return { values };
}

// For the lines of the transfers report: the client, its portfolios, and which of them is surely the one that is meant.
// details: what all the portfolios of this product in the system agree on, for a new portfolio of the same product.
const plain = text => String(text ?? "").replace(/[\u200e\u200f\u202a-\u202e*]/g, "").replace(/["'״׳“”’]/g, "").replace(/\s*[-–,]\s*/g, " ").replace(/\s+/g, " ").trim().toLowerCase();
const words = text => plain(text).split(" ").sort().join(" ");
const AGREED = ["יצרן", "קטגורית השקעה", "מדיניות השקעה", "נזילות"];
async function transfers(items) {
  const error = await allowed();
  if (error) return { error };
  const [clients, portfolios] = await Promise.all([pages("group-accounts"), pages("investment-portfolios", { sortBy: "id", sortOrder: "desc" })]);
  if (!clients.full || !portfolios.full) return { error: "לא כל הלקוחות והתיקים נקראו מהמערכת, ולכן לא נבחרו תיקים. אפשר לנסות שוב." };
  const byClient = Map.groupBy(portfolios.rows, p => p.groupAccountId), byName = Map.groupBy(portfolios.rows, p => plain(p.portfolioName));
  const byWords = Map.groupBy(clients.rows, c => words(c.accountName)), byId = new Map(clients.rows.map(c => [String(c.id), c]));
  const found = items.map(({ group, family, product, type, person }) => {
    const same = byWords.get(words(family)) ?? [], client = group ? byId.get(group) : same.length === 1 ? same[0] : null;
    const alike = byName.get(plain(product)) ?? [], details = {};
    for (const label of AGREED) {
      const values = new Set(alike.map(p => p[GENERAL[label]]).filter(value => typeof value === "string" && value));
      if (values.size === 1) details[label] = [...values][0];
    }
    if (!client) return { client: null, details };
    // Surely this one: open, alone, and with exactly the name of the product, or also its type or the person
    const mine = byClient.get(client.id) ?? [], closed = p => Boolean(p.closeDate);
    const names = [product, `${product} ${type}`, `${type} ${product}`, `${product} ${person}`, `${product} ${type} ${person}`].map(plain);
    const exact = mine.filter(p => !closed(p) && names.includes(plain(p.portfolioName)));
    const near = p => (exact.includes(p) ? 0 : plain(p.portfolioName).includes(plain(product)) ? 1 : 2) + (closed(p) ? 3 : 0);
    return {
      client: { id: client.id, name: `${String(client.accountName).trim()} (${client.id})`, other: words(client.accountName) !== words(family) }, details, sure: exact.length === 1 ? exact[0].id : null,
      portfolios: mine.map(p => ({ code: p.id, name: String(p.portfolioName).trim(), closed: closed(p), near: near(p) })).sort((a, b) => a.near - b.near || b.code - a.code),
    };
  });
  return { found };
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

async function edit(tabId, code) {
  let work;
  await alone(async () => {
    ({ [key(tabId)]: work } = await memory.get(key(tabId)));
    if (!work) return;
    work = { ...work, job: { row: work.job.row, code }, phase: "opening" };
    await memory.set({ [key(tabId)]: work });
  });
  if (!work) return;
  // Known to the site from this moment, whatever happens next
  report(work.siteTab, { type: "row", id: work.job.row.id, state: "working", number: String(code) });
  await begin(tabId, work);
}

chrome.runtime.onMessage.addListener((message, sender, respond) => {
  if (!sender.tab) return false;
  // A site cannot link to this page, an extension can open it
  if (message.type === "manage" && fromSite(sender)) chrome.tabs.create({ url: "chrome://extensions/?id=" + chrome.runtime.id });
  // Reads the extension's files again from its folder. Not while a portfolio is being made.
  if (message.type === "reload" && fromSite(sender)) {
    memory.get(null).then(all => { if (!all.queue?.length && !tabsAtWork(all).length) chrome.runtime.reload(); });
  }
  if (message.type === "source" && fromSite(sender)) {
    source(message.code).then(respond, error => { console.warn(error); respond({ error: "לא הצלחנו לקרוא את התיק. בדקו שאתם מחוברים למערכת." }); });
    return true;
  }
  if (message.type === "transfers" && fromSite(sender)) {
    transfers(message.items).then(respond, error => { console.warn(error); respond({ error: "הלקוחות והתיקים לא נקראו מהמערכת. בדקו שאתם מחוברים, וטענו שוב." }); });
    return true;
  }
  if (message.type === "fill" || message.type === "lists") {
    if (!fromSite(sender)) return false;
    const [work, failed] = message.type === "fill" ? [add(message.rows, sender.tab.id), "פתיחת הלשוניות נכשלה."]
      : [readLists(sender.tab.id), "הרשימות לא נקראו, ונשארו הקודמות. בדקו שאתם מחוברים למערכת."];
    work.then(respond, error => { console.warn(error); respond(failed); });
    return true;
  }
  if (message.type === "drop" && fromSite(sender)) drop(sender.tab.id, message.ids);
  // Chrome does not draw hidden tabs, so a tab that is stuck asks to be shown for a moment
  if (message.type === "front") front(sender.tab.id);
  if (message.type === "names") { namesOf(message.label).then(respond, error => { console.warn(error); respond(null); }); return true; }
  // false: this tab has no row any more, so it must not save
  if (message.type === "saving") {
    alone(async () => {
      const name = key(sender.tab.id), { [name]: work } = await memory.get(name);
      if (!work) return false;
      await memory.set({ [name]: { ...work, pressed: true } });
      return true;
    }).then(respond, () => respond(false));
    return true;
  }
  if (message.type === "copied") edit(sender.tab.id, message.code).catch(error => console.warn(error));
  if (message.type === "report") { const { type, id, ...result } = message.report; done(sender.tab.id, result); }
  return false;
});

chrome.tabs.onRemoved.addListener(async tabId => {
  await lost(tabId);
  await drop(tabId); // the site was closed: what waits is not made, because no one would see the result
  const old = Object.entries(await memory.get(null)).filter(([name, value]) => name.startsWith("left") && value === tabId).map(([name]) => name);
  if (old.length) await memory.remove(old);
});
// Such as the sign-in page, when the system signs the user out
chrome.tabs.onUpdated.addListener((tabId, change) => { if (change.status === "complete") check(tabId); });
