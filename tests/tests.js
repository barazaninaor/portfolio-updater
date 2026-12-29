"use strict";
// Runs the real extension and the real site against a made-up system and a made-up Chrome. Nothing leaves this page.
// ?ext=<folder>: another copy of the extension, to see that a test fails without the fix. ?only=<text>: only tests with this text.
const P = new URLSearchParams(location.search), EXT = P.get("ext") ?? "../extension", SITE = "https://naorbarazanigfo.github.io/fibonacci-updater/";
const wait = ms => new Promise(r => setTimeout(r, ms)), clone = x => (x === undefined ? x : structuredClone(x));
const until = async (test, ms = 60000, what = String(test)) => { for (const end = Date.now() + ms; ;) { const x = await test(); if (x) return x; if (Date.now() > end) throw new Error("לא קרה: " + what); await wait(50); } };
const equal = (a, b, what = "") => { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${what}: ${JSON.stringify(a)} במקום ${JSON.stringify(b)}`); };
const ok = (x, what) => { if (!x) throw new Error(what); };
const LABELS = FIELDS.filter(f => f.kind !== "source").map(f => f.label), DROPS = FIELDS.filter(f => f.kind === "list" && !["לקוח", "שם בנק"].includes(f.label)).map(f => f.label);

// ---- The system
const TYPES = { "יצרן": "investment institution", "קטגורית השקעה": "investment category", "מדיניות השקעה": "investment policy", "נזילות": "liquidity", "מסלול השקעה": "investment track", "סוג השקעה": "investment type", "תוכנית": "program", "מיסוי": "tax track" };
const system = {
  reset() {
    Object.assign(this, { conf: {}, presses: 0, portfolios: [{ id: 1000, portfolioName: "תיק ותיק", groupAccountId: 1299, createdAt: "2020-01-01", form: {} }], next: 1000, banks: ["בנק הדגמה", "בנק לדוגמה"], currencies: [["EUR", "Euro"], ["ILS", "Israeli New Shekel"], ["USD", "United States Dollar"]] });
    this.values = Object.fromEntries(Object.keys(TYPES).map(label => [label, [...LABELS, ...Array.from({ length: 500 }, (_, i) => `${label} ${i + 1}`)]]));
    this.values["מדיניות השקעה"].push("Private Equity", "private equity", "כפול", "כפול", "מסלול א");
    this.clients = Array.from({ length: 1300 }, (_, i) => ({ id: i + 1, accountName: "לקוח לדוגמה " + (i + 1) }));
  },
  list(label) { return label === "מטבע" ? this.currencies.map(c => c.join(" - ")) : [...this.values[label]].sort(); },
  clientNames: () => system.clients.map(c => `${c.accountName} (${c.id})`),
  add(form) { this.portfolios.push({ id: ++this.next, portfolioName: form["שם התיק"], groupAccountId: Number(form["לקוח"].match(/\((\d+)\)$/)[1]), createdAt: new Date().toISOString(), form }); },
  update(id, form) { const p = this.portfolios.find(x => x.id === id); p.form = form; p.portfolioName = form["שם התיק"]; p.bankAccount = form["חשבון בנק"]; p.notes = form["הערות"]; p.internalNotes = form["הערות פנימיות"]; p.portfolioStatus = form["פעיל"]; const [d, m, y] = (form["תאריך סגירה"] ?? "").split("-"); p.closeDate = y ? `${y}-${m}-${d}T00:00:00.000Z` : ""; },
  fetch: async (address, options = {}) => {
    const url = new URL(address, location.href), path = url.pathname.replace("/api/", ""), q = k => url.searchParams.get(k);
    await wait(15);
    if (system.conf.signedOut) return { ok: false, status: 401 };
    const answer = data => ({ ok: true, status: 200, json: async () => clone(data) });
    if (options.method && options.method !== "GET") return answer({});
    const page = all => answer({ rows: all.slice(+q("skip"), +q("skip") + Math.min(+q("take"), 1000)), total: system.conf.noTotal ? undefined : all.length });
    if (path === "predefined") return system.conf.noPredefined ? { ok: false, status: 500 } : answer({ values: Object.entries(system.values).flatMap(([label, names]) => names.map((name, i) => ({ id: i, type: TYPES[label], name }))), currencies: system.currencies.map(([assetCode, assetName]) => ({ assetCode, assetName })) });
    if (path === "group-accounts") return page(system.clients);
    if (path === "banks") return page(system.banks.map((bankName, id) => ({ id, bankName })));
    if (path === "investment-portfolios") {
      const client = q("filters[groupAccountId__number]"), id = q("filters[id__number]");
      return page(system.portfolios.filter(p => (!client || p.groupAccountId === +client) && (!id || p.id === +id)).sort((a, b) => b.id - a.id));
    }
    if (/-monthly-values$/.test(path)) return page([]);
    const one = system.portfolios.find(p => path === "investment-portfolios/" + p.id);
    return one ? answer(one) : { ok: false, status: 404 };
  },
};
window.system = system;

// ---- Chrome
const event = () => { const f = []; return { addListener: x => f.push(x), fire: (...a) => f.map(x => x(...a)) }; };
const store = data => ({
  get: async keys => { await 0; return clone(keys == null ? data : Object.fromEntries([].concat(keys).filter(k => k in data).map(k => [k, data[k]]))); },
  set: async more => { await 0; Object.assign(data, clone(more)); }, remove: async keys => { for (const k of [].concat(keys)) delete data[k]; },
});
const browser = {
  async reset() {
    this.stop(); for (const t of this.tabs?.values() ?? []) t.frame?.remove();
    Object.assign(this, { tabs: new Map([[1, { id: 1, url: SITE, status: "complete" }]]), nextTab: 10, most: 0, opened: 0, session: {}, local: { url: location.origin + location.pathname.replace(/[^/]*$/, "system.html?tab=x") }, alarm: false, told: [], onSite: null, fake: null });
  },
  frame(src) { const f = document.createElement("iframe"); f.src = src; document.body.append(f); return new Promise(r => { f.onload = () => r(f); }); },
  stop() { this.worker?.remove(); this.worker = this.events = null; this.life = (this.life ?? 0) + 1; }, // what Chrome does to an idle service worker
  async wake() {
    if (this.waking) return this.waking;
    if (this.worker) return;
    return this.waking = (async () => {
      const frame = this.worker = document.createElement("iframe"), life = this.life; document.body.append(frame);
      const w = frame.contentWindow, events = { message: event(), removed: event(), updated: event(), alarm: event() }, tabs = this.tabs;
      const live = f => async (...a) => { if (life !== this.life) return new Promise(() => {}); await 0; return f(...a); }; // a stopped script gets no answers
      const get = id => { const t = tabs.get(id); if (!t) throw new Error("No tab " + id); return { id, url: t.url, status: t.status, windowId: 1, index: 0, active: false }; };
      w.fetch = live(system.fetch);
      w.chrome = {
        action: { onClicked: event() }, permissions: { contains: async () => true }, storage: { session: store(this.session), local: store(this.local) },
        alarms: { create: () => { this.alarm = true; }, clear: () => { this.alarm = false; }, onAlarm: events.alarm },
        runtime: { onMessage: events.message, id: "x", openOptionsPage() {}, reload() {} },
        tabs: {
          onRemoved: events.removed, onUpdated: events.updated, get: live(get), remove: live(id => this.close(id)),
          create: live(({ url }) => { const id = this.nextTab++; tabs.set(id, { id }); this.opened++; this.most = Math.max(this.most, tabs.size - 1 - Object.keys(this.session).filter(k => k.startsWith("left")).length); this.open(id, url); return get(id); }),
          update: live((id, { url }) => { get(id); if (url) this.open(id, url); return get(id); }),
          sendMessage: live((id, m) => { this.told.push(clone(m)); this.onSite?.(clone(m)); }),
        },
        scripting: { executeScript: live(async ({ target, files, func, args = [] }) => {
          const t = tabs.get(target.tabId); if (!t) throw new Error("No tab"); const page = t.frame.contentWindow;
          if (files && this.fake) { page.startJob ??= job => this.fake(job, page.chrome, target.tabId); return [{}]; }
          if (files) { for (const f of files) page.eval(await (await fetch(`${EXT}/${f}`, { cache: "no-store" })).text()); return [{}]; }
          return [{ result: page.eval(`(${func})`)(...clone(args)) }];
        }) },
      };
      w.eval(await (await fetch(EXT + "/background.js", { cache: "no-store" })).text());
      this.events = events; this.waking = null;
    })();
  },
  open(id, url) {
    const t = this.tabs.get(id); t.frame?.remove(); Object.assign(t, { url, status: "loading" });
    this.frame(url).then(f => { if (this.tabs.get(id) !== t || t.url !== url) return f.remove(); t.frame = f; t.status = "complete"; f.contentWindow.chrome = { runtime: { sendMessage: m => this.message(m, id) } }; this.tell("updated", id, { status: "complete" }); });
  },
  async tell(name, ...a) { await this.wake(); this.events?.[name].fire(...a); },
  close(id) { const t = this.tabs.get(id); if (!t) throw new Error("No tab"); this.tabs.delete(id); t.frame?.remove(); this.tell("removed", id); },
  async message(m, id) {
    await this.wake();
    return new Promise(done => { const kept = this.events.message.fire(clone(m), { tab: { id, windowId: 1, index: 0 }, url: this.tabs.get(id)?.url }, x => done(clone(x))); if (!kept.includes(true)) done(undefined); });
  },
  row: id => browser.told.filter(m => m.type === "row" && m.id === id).at(-1),
};

// ---- Helpers
const field = (label, value) => ({ ...FIELDS.find(f => f.label === label), value });
let made = 0;
const created = () => system.portfolios.filter(p => p.id > 1000);
const BASE = { "לקוח": "לקוח לדוגמה 7 (7)", "יצרן": "יצרן 1", "קטגורית השקעה": "קטגורית השקעה 1", "מטבע": "ILS - Israeli New Shekel", "תאריך פתיחה": "2026-03-05" };
const row = (more = {}, extra = {}) => { const id = "r" + ++made; return { id, row: made, source: "", values: Object.entries({ ...BASE, "שם התיק": "תיק " + made, ...more }).map(([l, v]) => field(l, v)), ...extra }; };
const send = rows => browser.message({ type: "fill", rows }, 1);
const ends = async (...rows) => { await until(() => rows.every(r => { const m = browser.row(r.id); return m && !["working", "waiting"].includes(m.state); }), 120000, "סיום השורות " + JSON.stringify(rows.map(r => browser.row(r.id)))); return rows.map(r => browser.row(r.id)); };
const Transfers_find = (w, table) => { w.other = table; return w.eval("Transfers.find(other)"); };
const filled = name => system.portfolios.find(p => p.portfolioName === name)?.form;
async function site() {
  const [, hash] = (await (await fetch("../docs/gate.js")).text()).match(/HASH = "(\w+)"/);
  localStorage.setItem("fibonacci-updater-access", hash);
  const frame = await browser.frame("../docs/index.html"), w = frame.contentWindow;
  Object.assign(w, { confirm: text => { w.asked.push(text); return w.answer; }, asked: [], answer: true });
  const listeners = event();
  w.chrome = { storage: { local: store(browser.local) }, runtime: { getManifest: () => ({ version: w.eval("LATEST") }), onMessage: listeners, sendMessage: m => browser.message(m, 1) } };
  browser.onSite = m => listeners.fire(m);
  w.eval(await (await fetch(EXT + "/site-bridge.js", { cache: "no-store" })).text());
  w.eval('post({ type: "hello" })'); await until(() => w.eval("extension"));
  w.fillTable = lines => { w.lines = lines; w.eval("rows = lines.map(line => ({ ...emptyRow(), ...line })); draw();"); };
  w.shown = () => w.document.getElementById("status").textContent;
  w.press = id => w.document.getElementById(id).click();
  w.states = () => w.eval("rows.map(r => r.state)");
  return w;
}

const tests = {
  async "1. ערך של שדה זהה לשם של שדה אחר, בכל השדות"() {
    // Every label is chosen as a value in a dropdown, and then all the other fields are filled
    const lists = DROPS.filter(l => l !== "מטבע"), rows = [];
    for (let i = 0; i < LABELS.length; i += lists.length) {
      const chosen = Object.fromEntries(lists.map((l, j) => [l, LABELS[(i + j) % LABELS.length]])), rest = {};
      for (const f of FIELDS) if (f.kind !== "source" && !(f.label in chosen) && !(f.label in BASE)) rest[f.label] = f.kind === "check" ? !f.on : f.kind === "date" ? "2027-01-02" : f.label === "שם בנק" ? "בנק הדגמה" : f.number ? "12" : f.label === "שם התיק" ? "חשבון בנק " + i : "ט-" + f.label;
      rows.push(row({ ...chosen, ...rest }));
      // the dropdowns first, so their values are already on the form when the other fields are looked for
      rows.at(-1).values.sort((a, b) => lists.includes(b.label) - lists.includes(a.label));
    }
    await send(rows); equal((await ends(...rows)).map(r => [r.state, r.text]), rows.map(() => ["saved", undefined]), "מצב");
    for (const r of rows) { const got = filled(r.values.find(v => v.label === "שם התיק").value); for (const v of r.values) equal(got[v.label], v.kind === "date" ? v.value.split("-").reverse().join("-") : v.value, v.label); }
  },
  async "1. חשבון בנק כקטגוריה, והמספר לא נכנס לסניף"() {
    const r = row({ "קטגורית השקעה": "חשבון בנק", "סניף בנק": "123", "חשבון בנק": "00456" });
    await send([r]); equal((await ends(r))[0].state, "saved", "מצב");
    const got = created()[0].form; equal([got["קטגורית השקעה"], got["סניף בנק"], got["חשבון בנק"]], ["חשבון בנק", "123", "00456"], "ערכים");
  },
  async "1. שתי תוויות זהות: שגיאה ברורה ולא הראשונה"() {
    system.conf.double = "חשבון בנק"; const r = row({ "חשבון בנק": "1" });
    await send([r]); const [end] = await ends(r); equal([end.state, system.presses], ["unsaved", 0]); ok(end.text.includes("כמה שדות בשם הזה"), end.text);
  },
  async "1. הפוקוס לא עבר לשדה: לא מקלידים לשדה אחר"() {
    system.conf.steals = "חשבון בנק"; const r = row({ "חשבון בנק": "999" });
    await send([r]); const [end] = await ends(r); equal([end.state, system.presses], ["unsaved", 0]); ok(end.text.includes("להיכנס לשדה"), end.text);
    const page = [...browser.tabs.values()].find(t => t.frame).frame.contentDocument;
    ok(![...page.querySelectorAll("input")].some(i => i.value.includes("999")), "המספר נכנס לשדה אחר");
  },
  async "2. כל הרשימות נטענות במלואן, עם מספר ערכים"() {
    const w = await site(); system.conf.hidden = true; w.press("load"); await until(() => w.shown().includes("נטענו:"), 60000, "נטענו");
    for (const l of DROPS) equal(w.eval("lists")[l]?.length, new Set(system.list(l)).size, l);
    equal(w.eval("lists")["לקוח"].length, 1300, "לקוחות"); ok(w.shown().includes(`יצרן ${new Set(system.list("יצרן")).size}`), w.shown());
    w.fillTable([{ ...BASE, "שם התיק": "א", "יצרן": "אין כזה" }]); w.press("fill"); ok(w.shown().includes("לא קיים ברשימה"), w.shown());
  },
  async "2. בחירה מרשימה ארוכה בלשונית מוסתרת, בלי תיבת חיפוש"() {
    Object.assign(system.conf, { hidden: true, noSearch: true }); const r = row({ "מסלול השקעה": "מסלול השקעה 77", "יצרן": "יצרן 99" });
    await send([r]); equal((await ends(r))[0].state, "saved"); equal(created()[0].form["מסלול השקעה"], "מסלול השקעה 77");
  },
  async "2. רשימה קצרה יותר: אזהרה, ולא דורסים אם לא בטוח שהיא מלאה"() {
    const w = await site(), ask = async () => { w.eval('say("")'); w.press("load"); await until(() => w.shown().includes("נטענו:")); };
    await ask(); system.clients.splice(1200); system.values["יצרן"].length = 100; system.conf.noTotal = true; await ask();
    equal(w.eval("lists")["לקוח"].length, 1300, "לא מלאה, נשארה"); equal(w.eval("lists")["יצרן"].length, 100, "מלאה, הוחלפה");
    ok(/לקוח: נטענו 1200 ערכים, פחות מ-1300/.test(w.shown()) && /יצרן: נטענו 100/.test(w.shown()), w.shown());
  },
  async "2. ערך שחסר ברשימה לא ודאית: אזהרה ולא חסימה"() {
    browser.local.systemLists = { "לקוח": ["לקוח לדוגמה 7 (7)"], "יצרן": ["יצרן 2"] }; // as saved by 0.4.3
    const w = await site(); await until(() => w.eval("lists")["יצרן"]);
    w.fillTable([{ ...BASE, "שם התיק": "א" }, { ...BASE, "שם התיק": "ב", "יצרן": "אין כזה" }]); w.press("fill");
    ok(w.asked[0]?.includes('יצרן: "אין כזה"'), "אין אזהרה: " + w.shown());
    await until(() => w.states().every(s => ["saved", "unsaved"].includes(s))); equal(w.states(), ["saved", "unsaved"]);
  },
  async "3. אותיות גדולות וקטנות"() {
    const rows = ["Private Equity", "private equity", "PRIVATE EQUITY", "כפול", "מסלול א", '"מסלול  א"'].map(v => row({ "מדיניות השקעה": v }));
    await send(rows); const end = await ends(...rows); equal(end.map(e => e.state), ["saved", "saved", "unsaved", "unsaved", "saved", "saved"], JSON.stringify(end.map(e => e.text)));
    equal([0, 1, 4, 5].map(i => filled(rows[i].values.find(v => v.label === "שם התיק").value)["מדיניות השקעה"]), ["Private Equity", "private equity", "מסלול א", "מסלול א"]);
    const w = await site(); w.press("load"); await until(() => w.shown().includes("נטענו:"));
    w.fillTable(["Private Equity", " private equity ", "PRIVATE EQUITY", "כפול"].map((v, i) => ({ ...BASE, "שם התיק": "ק" + i, "מדיניות השקעה": v }))); w.eval('setColumn({label:"מדיניות השקעה"}, true); draw()');
    const got = w.eval("collect()"); equal(got.result.slice(0, 2).map(r => r.values.find(v => v.label === "מדיניות השקעה").value), ["Private Equity", "private equity"]);
    equal(got.errors.length, 2, JSON.stringify(got.errors)); ok(got.errors[0].startsWith("שורה 3") && got.errors[1].includes("כמה פעמים"), got.errors.join());
  },
  async "4. תור של 150 שורות, עם עצירות של ה-service worker"() {
    let running = 0, most = 0; const jobs = [];
    browser.fake = async (job, chrome) => { most = Math.max(most, ++running); jobs.push(job.row.id); await wait(20 + Math.random() * 60); await chrome.runtime.sendMessage({ type: "saving" }); running--; chrome.runtime.sendMessage({ type: "report", report: { type: "row", id: job.row.id, state: "saved", number: "1" } }); };
    const rows = Array.from({ length: 150 }, () => row()); await send(rows);
    const alarms = setInterval(() => { if (browser.alarm) browser.tell("alarm"); }, 400);
    let stops = 0; const kill = setInterval(() => { if (!browser.waking && browser.worker) { browser.stop(); stops++; } }, 700);
    try { await until(() => rows.every(r => browser.row(r.id)?.state === "saved"), 240000, "כל השורות נשמרו"); } finally { clearInterval(kill); clearInterval(alarms); }
    ok(stops > 3, "ה-worker לא נעצר"); ok(most <= 4 && most > 1, "במקביל: " + most); equal(new Set(jobs).size, 150); equal(jobs.length, 150, "שורה נשלחה פעמיים");
    await until(() => browser.tabs.size === 1); equal(Object.keys(browser.session).filter(k => k !== "queue"), []); equal(browser.session.queue, []);
  },
  async "4. קוד התיק נמצא גם אחרי יותר מ-50 תיקים חדשים"() {
    for (let i = 0; i < 700; i++) system.add({ "שם התיק": "ישן " + i, "לקוח": "x (7)" });
    const r = row(), add = system.add.bind(system);
    system.add = form => { add(form); for (let i = 0; i < 80; i++) add({ "שם התיק": "של אחרים", "לקוח": "x (8)" }); };
    try { await send([r]); const [end] = await ends(r); equal([end.state, end.number], ["saved", "1701"]); } finally { delete system.add; system.add = add; }
  },
  async "4. ממתין מוצג באתר, וניקוי הטבלה מבטל את מה שממתין"() {
    const go = []; browser.fake = (job, chrome) => { go.push(() => chrome.runtime.sendMessage({ type: "report", report: { type: "row", id: job.row.id, state: "saved", number: String(go.length) } })); };
    const w = await site(); w.fillTable(Array.from({ length: 7 }, (_, i) => ({ ...BASE, "שם התיק": "ת" + i }))); w.press("fill");
    await until(() => w.states().filter(s => s === "working").length === 4); equal(w.states().filter(s => s === "waiting").length, 3);
    ok(w.document.getElementById("body").textContent.includes("ממתין"), "לא כתוב ממתין"); await until(() => go.length === 4);
    w.press("clear"); await until(() => browser.session.queue.length === 0); go.splice(0).forEach(f => f()); await wait(1500); equal(browser.opened, 4, "נפתחו");
  },
  async "4. המשתמש נותק מהמערכת: השורות חוזרות לטבלה"() {
    system.conf.signedOut = true; const rows = Array.from({ length: 9 }, () => row()); await send(rows);
    await until(() => rows.every(r => browser.row(r.id)?.state === null)); ok(browser.opened <= 5, "נפתחו " + browser.opened);
  },
  async "4. הדף של המערכת נטען מחדש באמצע: התור ממשיך"() {
    let n = 0; browser.fake = (job, chrome, id) => { if (n++) chrome.runtime.sendMessage({ type: "report", report: { type: "row", id: job.row.id, state: "saved", number: "1" } }); else setTimeout(() => browser.open(id, browser.local.url), 300); };
    const rows = Array.from({ length: 6 }, () => row()); await send(rows); equal((await ends(...rows)).map(r => r.state), ["unsaved", ...Array(5).fill("saved")]);
  },
  async "5. נכשל לפני השמירה: לא נשמר, חוזרים בלי אזהרה, והלשונית הישנה נסגרת"() {
    const w = await site(); w.fillTable([{ ...BASE, "שם התיק": "א", "קטגורית השקעה": "אין כזאת" }]); w.press("fill");
    await until(() => w.states()[0] === "unsaved"); equal(system.presses, 0); const [old] = [...browser.tabs.keys()].filter(id => id !== 1); ok(old, "הלשונית נשארה פתוחה");
    w.asked.length = 0; w.document.querySelector(".result button").click(); equal([w.asked.length, w.states()[0] ?? null], [0, null]);
    w.eval('rows[0]["קטגורית השקעה"] = "קטגורית השקעה 2"; draw()'); w.press("fill"); await until(() => w.states()[0] === "working"); ok(!browser.tabs.has(old), "הלשונית הישנה לא נסגרה");
    await until(() => w.states()[0] === "saved"); equal([system.presses, created().length], [1, 1]);
  },
  async "5. שמור נלחץ והתוצאה לא ידועה: לבדיקה, עם אזהרה"() {
    system.conf.failSave = true; const w = await site(); w.fillTable([{ ...BASE, "שם התיק": "א" }]); w.press("fill");
    await until(() => w.states()[0] === "check", 90000); equal(system.presses, 1); w.asked.length = 0; w.document.querySelector(".result button").click(); equal(w.asked.length, 1);
  },
  async "5. סגירת הלשונית לפני ואחרי שמור"() {
    const step = {}; browser.fake = async (job, chrome, id) => { if (job.row.id === step.after) await chrome.runtime.sendMessage({ type: "saving" }); setTimeout(() => browser.close(id), 200); };
    const [a, b] = [row(), row()]; step.after = b.id; await send([a, b]); equal((await ends(a, b)).map(r => r.state), ["unsaved", "check"]);
  },
  async "5. לשונית שהשורה שלה נשלחה שוב לא יכולה לשמור"() {
    browser.fake = () => {}; const r = row(); await send([r]); await until(() => browser.tabs.size === 2); const page = browser.tabs.get(10); await until(() => page.frame);
    await send([r]); await until(() => browser.opened === 2); equal(await browser.message({ type: "saving" }, 10), false);
  },
  async "6. תיק קיים: לא נוצר, מוצג הקוד, ואפשר ליצור באישור"() {
    system.add({ "שם התיק": "כבר יש", "לקוח": "x (7)" }); const w = await site(); w.fillTable([{ ...BASE, "שם התיק": "כבר יש" }]); w.press("fill");
    await until(() => w.states()[0] === "exists"); equal([system.presses, w.eval("rows[0].number")], [0, "1001"]); await until(() => browser.tabs.size === 1);
    w.asked.length = 0; w.answer = false; w.document.querySelector(".result button").click(); equal([w.asked.length, w.states()[0]], [1, "exists"]);
    w.answer = true; w.document.querySelector(".result button").click(); w.press("fill"); await until(() => w.states()[0] === "saved"); equal([created().length, w.eval("rows[0].number")], [2, "1002"]);
  },
  async "6. שתי שורות זהות באותה שליחה: רק אחת נוצרת"() {
    const rows = [row({ "שם התיק": "זהה" }), row({ "שם התיק": "זהה" }), row()]; await send(rows); equal((await ends(...rows)).map(r => r.state), ["saved", "exists", "saved"]);
  },
  async "7. מטבע לפי קוד, גם בלי רשימות באתר"() {
    const rows = ["ILS", "usd", "EUR"].map(v => row({ "מטבע": v })); await send(rows); equal((await ends(...rows)).map(r => r.state), ["saved", "saved", "saved"]);
    equal(rows.map(r => filled(r.values.find(v => v.label === "שם התיק").value)["מטבע"]), ["ILS - Israeli New Shekel", "USD - United States Dollar", "EUR - Euro"]);
    const w = await site(); w.press("load"); await until(() => w.shown().includes("נטענו:")); w.fillTable([{ ...BASE, "שם התיק": "א", "מטבע": "ILS" }]); equal(w.eval("collect()").result[0].values.find(v => v.label === "מטבע").value, "ILS - Israeli New Shekel");
  },
  async "העתקת תיק: הפרטים של הלקוח המקורי נמחקים"() {
    system.add({ ...BASE, "לקוח": "לקוח לדוגמה 3 (3)", "שם התיק": "מקור", "קטגורית השקעה": "חשבון בנק", "חשבון בנק": "777", "סניף בנק": "12", "הערות": "סוד", "נזילות": "נזילות 3" });
    const r = { ...row(), source: "1001" }; r.values = [field("לקוח", BASE["לקוח"]), field("שם התיק", "ההעתק"), field("תאריך פתיחה", "2026-04-06"), field("סניף בנק", "55")];
    await send([r]); const [end] = await ends(r); equal([end.state, end.number, end.text], ["saved", "1002", undefined]);
    const got = filled("ההעתק"); equal([got["חשבון בנק"], got["סניף בנק"], got["הערות"], got["נזילות"], got["קטגורית השקעה"], got["לקוח"]], ["", "55", "", "נזילות 3", "חשבון בנק", BASE["לקוח"]]);
    equal(created()[0].form["חשבון בנק"], "777", "המקור");
  },
  async "סימוני ברירת המחדל נשלחים גם בהעתקה, וגם כשהעמודה מוסתרת"() {
    const w = await site(); w.fillTable([{ "לקוח": BASE["לקוח"], "שם התיק": "א", "תאריך פתיחה": "2026-01-01", "העתקה מתיק": "1000", from: "1000" }]); w.eval('for (const l of ["סחיר", "פעיל", "תשואה", "הוסף תיק לדוח"]) setColumn({ label: l }, false); fillFrom(rows[0], { "תשואה": false })');
    equal(w.eval("collect()").result[0].values.filter(v => v.kind === "check").map(v => [v.label, v.value]), [["פעיל", true], ["תשואה", true], ["הוסף תיק לדוח", true]]);
    w.eval('setColumn({ label: "סחיר" }, true); rows = [emptyRow(), { ...rows[0], filled: undefined }]; fillFrom(rows[1], { "סחיר": true })'); equal(w.eval('rows.map(r => r["סחיר"])'), [false, true], "סחיר: ריק בתיק חדש, ובהעתקה כמו במקור");
  },
  async "התוסף עובד רק משני האתרים"() {
    const from = async url => { browser.tabs.get(1).url = url; return browser.message({ type: "source", code: "1000" }, 1); };
    const manifest = await (await fetch(EXT + "/manifest.json")).json(), copy = "https://barazaninaor.github.io/portfolio-updater/";
    for (const url of [SITE, copy]) { ok((await from(url))?.values, url); for (const list of [manifest.host_permissions, manifest.content_scripts[0].matches]) ok(list.includes(url + "*"), "manifest: " + url); }
    equal(await from("https://barazaninaor.github.io/other/"), undefined, "אתר אחר");
  },
  async "סרטון הדגמה לפי העיצוב"() {
    const key = "yearly-report-theme", w = await site(), d = w.document, demo = d.getElementById("demo"), pick = name => [...d.querySelectorAll("#theme-list button")].find(b => b.textContent === name).click();
    const shown = () => ["poster", "src"].map(a => demo.getAttribute(a).split("?")[0]), blossom = ["demo-blossom.jpg", "demo-blossom.mp4"], usual = ["demo.jpg", "demo.mp4"];
    try {
      pick("פריחה"); equal(shown(), blossom); pick("זהב"); equal(shown(), usual); pick("פריחה");
      const again = (await site()).document.getElementById("demo"); equal(again.getAttribute("src").split("?")[0], blossom[1], "אחרי טעינה מחדש");
      for (const file of [...blossom, ...usual]) ok((await fetch("../docs/" + file, { method: "HEAD" })).ok, file);
    } finally { localStorage.removeItem(key); }
  },
  async "דוח העברות: סגירה והערה בתיק קיים"() {
    const old = { "לקוח": "לקוח לדוגמה 7 (7)", "יצרן": "יצרן 1", "קטגורית השקעה": "קטגורית השקעה 1", "תאריך פתיחה": "05-03-2024", "מטבע": "ILS - Israeli New Shekel", "פעיל": true };
    const own = (id, name, form = {}, more = {}) => system.portfolios.push({ id, portfolioName: name, groupAccountId: 7, createdAt: "2024-01-01", form: { ...old, "שם התיק": name, ...form }, portfolioStatus: true, closeDate: "", ...more });
    own(501, "קרן א"); own(502, "קרן ב"); own(503, "קרן ג", { "הערות פנימיות": "הערה ישנה" }, { internalNotes: "הערה ישנה" }); own(504, "קרן ד", { "תאריך סגירה": "01-02-2026" }, { closeDate: "2026-02-01T00:00:00.000Z" }); own(505, "קרן ה");
    const act = (code, name, change) => ({ id: "a" + ++made, row: made, source: "", values: [], change: { code: String(code), name, client: 7, ...change } });
    const close = act(501, "קרן א", { closeDate: "2026-12-31", off: false }), off = act(502, "קרן ב", { closeDate: "2026-12-30", off: true }), note = act(503, "קרן ג", { note: "פדיון חלקי 5,000 שקל, 01/12/2026", field: "הערות פנימיות" });
    const again = act(504, "קרן ד", { closeDate: "2026-12-31" }), renamed = act(505, "שם אחר", { closeDate: "2026-12-31" }), stranger = act(505, "קרן ה", { closeDate: "2026-12-31", client: 8 });
    const all = [close, off, note, again, renamed, stranger], before = system.portfolios.length; await send(all);
    equal((await ends(...all)).map(m => m.state), ["saved", "saved", "saved", "unsaved", "unsaved", "unsaved"]);
    const form = id => system.portfolios.find(p => p.id === id).form;
    equal([form(501)["תאריך סגירה"], form(501)["פעיל"], form(502)["תאריך סגירה"], form(502)["פעיל"], form(503)["הערות פנימיות"], form(504)["תאריך סגירה"], form(505)["תאריך סגירה"]], ["31-12-2026", true, "30-12-2026", false, "הערה ישנה\nפדיון חלקי 5,000 שקל, 01/12/2026", "01-02-2026", undefined]);
    for (const [label, value] of Object.entries(old)) if (label !== "פעיל") equal(form(503)[label], value, label);
    equal(system.portfolios.length, before, "לא נוצר תיק"); equal(system.presses, 3);
    const repeat = act(503, "קרן ג", { note: "פדיון חלקי 5,000 שקל, 01/12/2026", field: "הערות פנימיות" }); await send([repeat]); equal((await ends(repeat))[0].state, "exists"); equal(system.presses, 3);
  },
  async "דוח העברות: טעינה, מיון ואישור"() {
    const add = (id, name, client, more = {}) => system.portfolios.push({ id, portfolioName: name, groupAccountId: client, createdAt: "2024-01-01", closeDate: "", investmentInstitution: "יצרן 5", investmentCategory: "קטגורית השקעה 9", form: { "לקוח": `לקוח לדוגמה ${client} (${client})`, "שם התיק": name, "יצרן": "יצרן 5", "קטגורית השקעה": "קטגורית השקעה 9", "תאריך פתיחה": "05-03-2024", "מטבע": "ILS - Israeli New Shekel" }, ...more });
    add(601, "קרן אלפא", 7); add(602, "קרן בטא", 7); add(603, "קרן בטא", 7); add(604, "קרן אלפא", 9); add(605, "קרן אלפא", 11, { closeDate: "2026-01-01T00:00:00.000Z" });
    const w = await site(); w.eval("post({ type: 'lists', fields: [] })"); await until(() => w.eval("full.size"));
    const head = ["עורך", "מספר קבוצה", "שם קבוצה ", "שם פרטי/תאגיד", "שם משפחה", "סוג פעולה", "מוצר", "סוג מוצר", "סכום בפועל", "מטבע", "ת.העברת כספים", "הערות"];
    const L = (group, family, kind, product, type, amount = 1000, date = { date: "2026-12-01" }, who = "דנה") => ["נ", group, family, who, "כהן", kind, product, type, amount, "שקל", date, "הערה מהדוח"];
    const lines = [L("8", "לקוח לדוגמה 8", "גיוס", "קרן אלפא", "קרן גידור"), L("8", "לקוח לדוגמה 8", "הגדלה ", "קרן אלפא", "קרן גידור", 2000, { date: "2026-12-02" }, "רון"), L("-", "10 לדוגמה לקוח", "גיוס", "מוצר חדש", "קופת גמל", 5, ""),
      L("7", "לקוח לדוגמה 7", "פדיון מלא ", "קרן אלפא", "קרן גידור"), L("7", "לקוח לדוגמה 7", "פדיון מלא ", "קרן בטא", "קרן גידור"), L("9", "שם אחר", "פדיון חלקי", "קרן אלפא", "קרן גידור", 3000), L("7", "לקוח לדוגמה 7", "הגדלה ", "קרן אלפא", "תיק מנוהל", 70),
      L("11", "לקוח לדוגמה 11", "פדיון מלא ", "קרן אלפא", "קרן גידור"), L("-", "לא קיים", "קריאה לכסף", "קרן אלפא", "קרן גידור"), L("7", "לקוח לדוגמה 7", "רכישה", "קרן אלפא", "מוצר מובנה"), L("7", "לקוח לדוגמה 7", "הגדלה ", "קרן אלפא", "מימון"),
      L("7", "לקוח לדוגמה 7", "ניוד קיים ", "מ", "קופת גמל"), L("7", "לקוח לדוגמה 7", "ניוד חדש", "מ", "קופת גמל"), L("7", "לקוח לדוגמה 7", "מינוי סוכן", "מ", "קופת גמל")];
    w.file = Xlsx.make("דוח העברות", head, lines);
    w.eval("loadExcel(file)"); await until(() => w.document.getElementById("transfers-how").open);
    ok(w.document.getElementById("transfers-note").textContent.includes("לפתיחה: 3. לסגירה: 3. להערה: 3. לבחירה שלכם: 2. לא יטופלו: 3."), w.document.getElementById("transfers-note").textContent);
    w.press("transfers-load"); await until(() => w.shown().includes("נטענו מהדוח"));
    const got = w.eval("rows.map(r => [r['לקוח'], r['שם התיק'], r['יצרן'], r['קטגורית השקעה'], r['תאריך פתיחה'], r['מטבע'], r['השקעה ראשונית'], r['הערות']])"), ILS = "ILS - Israeli New Shekel";
    equal(got, [["לקוח לדוגמה 8 (8)", "קרן אלפא - דנה כהן", "יצרן 5", "קטגורית השקעה 9", "2026-12-01", ILS, "1000", "הערה מהדוח"], ["לקוח לדוגמה 8 (8)", "קרן אלפא - רון כהן", "יצרן 5", "קטגורית השקעה 9", "2026-12-02", ILS, "2000", "הערה מהדוח"], ["לקוח לדוגמה 10 (10)", "מוצר חדש קופת גמל", "", "", "", ILS, "5", "הערה מהדוח"]]);
    const list = () => w.eval("Transfers.list()"), state = () => [...w.document.querySelectorAll("#actions-body .result")].map(td => td.firstChild.textContent);
    equal(list().map(a => [a.does, a.code]), [["close", "601"], ["close", ""], ["note", "604"], ["note", "601"], ["close", ""], ["note", ""], ["", "601"], ["", "601"]]);
    equal(state(), ["מוכן", "צריך לבחור תיק", "מוכן", "מוכן", "צריך לבחור תיק", "הלקוח לא זוהה. מתקנים את מספר הקבוצה באקסל וטוענים שוב", "צריך לבחור מה לעשות", "צריך לבחור מה לעשות"]); equal(created(), [], "לא נוצר תיק בטעינה"); equal(system.presses, 0, "לא נשמר כלום בטעינה");
    ok(w.shown().includes("שם אחר ← לקוח לדוגמה 9 (9)") && w.shown().includes("לא זוהה לקוח ב-1"), w.shown());
    // A line the user turned into an opening moves to the main table
    const does = w.document.querySelectorAll("#actions-body tr")[7].querySelector("select"); does.value = "open"; does.dispatchEvent(new w.Event("change")); equal([list().length, w.eval("rows.length")], [7, 4]);
    w.answer = false; w.press("actions-run"); equal(system.presses, 0, "בלי אישור"); w.answer = true; w.press("actions-run");
    ok(w.asked.at(-1).includes("לסגור 1 תיקים ולהוסיף 2 הערות") && w.asked.at(-1).includes("קרן אלפא (601)"), w.asked.at(-1));
    await until(() => list().filter(a => a.state === "saved").length === 3, 60000, "סיום הפעולות " + JSON.stringify(list().map(a => [a.state, a.text])));
    const form = id => system.portfolios.find(p => p.id === id).form; equal([form(601)["תאריך סגירה"], form(601)["פעיל"], form(601)["הערות פנימיות"], form(601)["הערות"], form(604)["הערות"], form(604)["תאריך סגירה"] ?? ""], ["01-12-2026", true, "", "הגדלה 70 שקל, 01/12/2026", "פדיון חלקי 3,000 שקל, 01/12/2026", ""]);
    equal(created(), []); equal(system.presses, 3); ok(!w.document.getElementById("actions-report").hidden, "דוח");
  },
  async "דוח העברות: רק שורות שלא מוסתרות, ולפי תאריך"() {
    const w = await site();
    const table = [["סוג פעולה", "מוצר", "סוג מוצר", "סכום בפועל", "ת.העברת כספים"], ["גיוס", "א", "קרן גידור", "1", "46357"], ["גיוס", "ב", "קרן גידור", "2", "46360"], ["גיוס", "ג", "קרן גידור", "3", "46360"]].map((line, i) => Object.assign(line, { number: i + 1, hidden: i === 3 }));
    w.table = table; w.eval("Transfers.load(table, Transfers.find(table))"); await until(() => w.document.getElementById("transfers-how").open);
    ok(w.document.getElementById("transfers-note").textContent.includes("לפתיחה: 2") && w.document.getElementById("transfers-note").textContent.includes("1 שורות שמוסתרות"), "סינון");
    const from = w.document.getElementById("transfers-from"); from.value = "2026-12-03"; from.dispatchEvent(new w.Event("input")); ok(w.document.getElementById("transfers-note").textContent.includes("לפתיחה: 1"), "תאריך"); w.press("transfers-load");
    await until(() => w.shown().includes("נטענו מהדוח 1")); equal(w.eval("rows.map(r => r['שם התיק'])"), ["ב"]);
    const usual = Xlsx.make("x", ["שם התיק *", "לקוח *"], [["ת", "ל"]]); equal(Transfers_find(w, (await Xlsx.sheets(usual))[0]), null, "תבנית רגילה");
  },
  async "קוד כניסה: בלי קוד נכון האתר מוסתר"() {
    localStorage.removeItem("fibonacci-updater-access"); const d = (await browser.frame("../docs/index.html")).contentDocument, hidden = () => [d.getElementById("gate").hidden, d.getElementById("inside").hidden];
    equal(hidden(), [false, true]); d.getElementById("gate-code").value = "wrong"; d.querySelector("#gate button").click();
    await until(() => d.getElementById("gate-error").textContent, 20000); equal(hidden(), [false, true]);
    await site(); const again = (await browser.frame("../docs/index.html")).contentDocument; equal([again.getElementById("gate").hidden, again.getElementById("inside").hidden], [true, false]);
  },
  async "אקסל: תבנית קודמת ממשיכה להיטען"() {
    const w = await site(), head = FIELDS.filter(f => !f.extra).map(f => f.label + (f.required ? " *" : "")), line = { ...BASE, "שם התיק": "מאקסל", "חשבון בנק": "00123", "השקעה ראשונית": "1500.5" };
    w.file = Xlsx.make("תיקים חדשים", head, [FIELDS.filter(f => !f.extra).map(f => (f.kind === "date" ? { date: line[f.label] } : f.kind === "check" ? "כן" : line[f.label] ?? ""))]);
    await w.eval("loadExcel(file)"); const got = w.eval("rows.find(r => used(r))"); equal([got["שם התיק"], got["חשבון בנק"], got["תאריך פתיחה"], got["השקעה ראשונית"], got["סחיר"]], ["מאקסל", "00123", "2026-03-05", "1500.5", true]);
  },
};

window.done = (async () => {
  const results = [];
  for (const [name, test] of Object.entries(tests)) {
    if (P.get("only") && !name.includes(P.get("only"))) continue;
    const start = Date.now(); let error = "";
    try { await browser.reset(); system.reset(); await test(); } catch (e) { error = e.stack.slice(0, 900); }
    results.push({ name, error, seconds: Math.round((Date.now() - start) / 100) / 10 });
    const li = Object.assign(document.createElement("li"), { textContent: `${error ? "נכשל" : "עבר"}: ${name}`, className: error ? "bad" : "" });
    if (error) li.append(Object.assign(document.createElement("pre"), { textContent: error }));
    document.getElementById("out").append(li);
    document.querySelectorAll("iframe").forEach(f => { if (f !== browser.worker) f.remove(); });
  }
  return results;
})();
