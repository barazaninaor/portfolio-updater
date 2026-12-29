"use strict";
// Runs in the system's tab and does one job there: creates a portfolio, copies one, edits a copy, or closes or adds a note to one that exists.
// It never guesses: a dropdown value is chosen only when one value fits, and a form is saved only if every field took.
(() => {
  if (globalThis.startJob) return; // a second copy could save the same row twice
  const NEW = "הוסף תיק השקעות חדש", COPY = "העתק תיק", EDIT = code => "עדכן תיק קוד: " + code;
  const CONTROLS = "input:not([type=hidden]):not([type=checkbox]):not([type=radio]), textarea, [role=combobox]";
  // What belongs to one client only, with its name in the system's data. A copy brings these along, so they are emptied.
  const PERSONAL = {
    "השקעה ראשונית": "initialInvestment", "התחייבות": "commitment", "תאריך סגירה": "closeDate",
    "שם בנק": "bankName", "סניף בנק": "bankBranch", "חשבון בנק": "bankAccount",
    "מזהה תיק מקור": "sourcePortfolioId", "מזהה לקוח מקור": "sourceInvestorId",
    "הערות": "notes", "הערות פנימיות": "internalNotes",
  };

  const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
  const clean = text => String(text ?? "").replace(/[\u200e\u200f\u202a-\u202e*]/g, "").replace(/["'״׳“”’]/g, "")
    .replace(/\s+/g, " ").trim().toLowerCase();
  const bare = text => clean(text).replace(/ ?\([^()]*\)$/, ""); // the lists show "name (number)"
  const visible = el => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== "hidden"; };
  const all = (root, selector) => [...root.querySelectorAll(selector)];
  // An error whose text is meant for the user
  class Told extends Error {}
  const tell = message => chrome.runtime.sendMessage(message)?.catch?.(() => {});

  // The rows run in parallel tabs, and a hidden tab is slow: its time counts for a tenth, and it asks to be shown.
  // The time is added up step by step, so a tab that was just shown still gets its full time.
  async function until(test, ms) {
    let spent = 0, last = Date.now(), asked = last - 2500;
    for (;;) {
      const result = test();
      if (result || spent > ms) return result;
      if (document.hidden && Date.now() - asked > 4000) { asked = Date.now(); tell({ type: "front" }); }
      await sleep(100);
      const now = Date.now();
      spent += document.hidden ? (now - last) / 10 : Math.min(now - last, 500);
      last = now;
    }
  }

  // The innermost visible elements with exactly this text
  function withText(root, text) {
    const found = all(root, "*").filter(el => el.textContent.length < 200 && clean(el.textContent) === clean(text) && visible(el));
    return found.filter(el => !found.some(other => other !== el && el.contains(other)));
  }
  const dialog = title => all(document, "[role=dialog]").find(box => visible(box) && withText(box, title).length);

  // Goes by the form's labels only. The same words may also be the value chosen in another field,
  // such as "חשבון בנק" in "קטגורית השקעה". Two fields with the same label: an error, never the first one.
  const SHOWN = "[role=combobox], [role=listbox], [role=option], .p-select, .p-select-overlay, .p-autocomplete, .p-autocomplete-overlay, input, textarea";
  function findControl(form, field) {
    const selector = field.kind === "check" ? "input[type=checkbox]" : CONTROLS;
    const found = new Set();
    for (const label of all(form, "label")) {
      if (clean(label.textContent) !== clean(field.label) || !visible(label) || label.closest(SHOWN)) continue;
      if (label.control?.matches(selector)) { found.add(label.control); continue; }
      for (let box = label.parentElement; box && box !== form; box = box.parentElement) {
        const near = all(box, selector);
        if (near.length === 1) found.add(near[0]);
        if (near.length) break;
      }
    }
    if (found.size > 1) throw new Told("יש בטופס כמה שדות בשם הזה, ואי אפשר לדעת באיזה למלא");
    return [...found][0] ?? null;
  }

  const fire = (el, type, Kind = Event, extra = {}) => el.dispatchEvent(new Kind(type, { bubbles: true, cancelable: true, composed: true, ...extra }));
  function press(el) {
    fire(el, "pointerdown", PointerEvent); fire(el, "mousedown", MouseEvent);
    fire(el, "pointerup", PointerEvent); fire(el, "mouseup", MouseEvent);
    el.click();
  }

  // A tab without focus gets no focus events from the browser, and the form's fields need them
  function enter(el) {
    el.focus();
    if (!document.hasFocus()) { fire(el, "focus", FocusEvent, { bubbles: false }); fire(el, "focusin", FocusEvent); }
  }
  function leave(el) {
    fire(el, "change");
    el.blur();
    if (!document.hasFocus()) { fire(el, "blur", FocusEvent, { bubbles: false }); fire(el, "focusout", FocusEvent); }
  }

  function type(el, text) {
    if (!el.matches("input, textarea")) throw new Told("השדה שנמצא הוא לא שדה טקסט");
    enter(el);
    // The text goes to whatever has the focus, so without it nothing is typed
    if (document.activeElement !== el) throw new Told("לא הצלחנו להיכנס לשדה");
    el.select?.();
    // Behaves like typing, so masks and number fields accept it
    document.execCommand(text ? "insertText" : "delete", false, text);
    if (el.value === text || (text && clean(el.value).replaceAll(",", "") === clean(text))) return;
    const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, "value").set.call(el, text);
    fire(el, "input", InputEvent, { data: text || null, inputType: text ? "insertText" : "deleteContentBackward" });
  }

  const editable = el => el.matches("input, textarea") && !el.readOnly;
  const locked = el => el.disabled || el.getAttribute("aria-disabled") === "true";
  const valueOf = el => (el.matches("input, textarea") ? el.value : el.textContent).trim();
  // The table's column filters hold options too
  const options = () => all(document, "[role=option]").filter(o => visible(o) && !o.closest("thead"));
  // The system closes a list only on a full click elsewhere. A list that stays open would be taken for the next field's.
  async function closeLists() {
    if (!options().length) return true;
    const form = all(document, "[role=dialog]").filter(visible).at(-1);
    if (form) press(form.querySelector(".p-dialog-title, .p-dialog-header") ?? form);
    return until(() => !options().length, 3000);
  }

  const scroller = () => {
    let box = options()[0]?.parentElement;
    while (box && !(box.scrollHeight > box.clientHeight + 4 && /auto|scroll/.test(getComputedStyle(box).overflowY))) box = box.parentElement;
    return box;
  };

  // The names in the list that fit the value: the very same characters, and only when there are none, a looser comparison.
  // The same function is in the site's app.js.
  function match(names, value, label) {
    const loose = clean(value), tries = [
      name => name.trim() === value.trim(),
      name => clean(name) === loose,
      name => bare(name) === loose,
      name => label === "מטבע" && clean(name).startsWith(loose + " - "), // "ILS" for "ILS - Israeli New Shekel"
    ];
    for (const fits of tries) { const found = names.filter(fits); if (found.length) return found; }
    return [];
  }
  const TWICE = "הערך מופיע במערכת כמה פעמים באותו שם בדיוק, ואי אפשר לדעת באיזה לבחור";

  // code: choose by the number in parentheses instead of by the text
  async function choose(el, field, code = false) {
    const { value, label } = field, search = editable(el);
    if (!await closeLists()) return "רשימה של שדה קודם נשארה פתוחה";
    let target = value.trim();
    if (!search) {
      // A dropdown draws only a few of its values, so which of them fits is decided by the system's full list
      const names = await chrome.runtime.sendMessage({ type: "names", label }).catch(() => null);
      if (names?.length) {
        const fits = match(names, value, label);
        if (!fits.length) {
          const near = names.filter(name => clean(name).includes(clean(value))).slice(0, 4);
          return near.length ? "אין ערך זהה. דומים: " + near.join(", ") : "הערך לא נמצא ברשימה";
        }
        if (fits.length > 1) return new Set(fits.map(name => name.trim())).size === 1 ? TWICE : "יש כמה מתאימים, צריך לכתוב בדיוק כמו ברשימה: " + fits.slice(0, 4).join(", ");
        target = fits[0].trim();
        if (valueOf(el) === target) return "";
      }
    }
    enter(el);
    if (search) type(el, value); else press(el);
    const find = () => {
      const list = options();
      if (code) return list.filter(o => o.textContent.trim().endsWith(`(${value})`));
      if (!search) return list.filter(o => o.textContent.trim() === target);
      const fits = match(list.map(o => o.textContent), value, label);
      return list.filter(o => fits.includes(o.textContent));
    };
    if (!search && await until(() => options().length, 6000) && !find().length) {
      // Use the list's search box, and then scroll if there are many results
      const box = options()[0].closest(".p-select-overlay")?.querySelector("input");
      if (box) { type(box, target); await until(() => find().length || !options().length, 2000); }
      const list = scroller();
      for (let i = 0, still = 0; list && i < 800 && still < 5 && !find().length; i++) {
        const top = list.scrollTop;
        list.scrollTop = top + list.clientHeight * 0.8;
        fire(list, "scroll", Event, { bubbles: false }); // Chrome sends none in a hidden tab, and no more values are drawn
        await sleep(60);
        still = list.scrollTop <= top ? still + 1 : 0;
      }
    }
    await until(() => find().length, search ? 6000 : 1500);
    await sleep(300); // the list may still be filtering
    const found = find();
    if (found.length !== 1) {
      const near = (found.length ? found : options().filter(o => clean(o.textContent).includes(clean(value)))).map(o => o.textContent.trim()).slice(0, 4);
      if (search) type(el, "");
      leave(el);
      await closeLists();
      if (found.length) return search ? "יש כמה מתאימים, צריך לכתוב כולל המספר: " + near.join(", ") : TWICE;
      return near.length ? "אין ערך זהה. דומים: " + near.join(", ") : "הערך לא נמצא ברשימה";
    }
    const text = found[0].textContent.trim();
    press(found[0]);
    const taken = () => (search ? [clean(text), bare(text)].includes(clean(valueOf(el))) : valueOf(el) === text);
    await until(taken, 1500);
    leave(el);
    await closeLists();
    return taken() ? "" : "הבחירה לא נקלטה";
  }

  async function empty(el) {
    if (!valueOf(el).replace(/\u00a0|\u200b/g, "")) return "";
    if (editable(el)) { type(el, ""); leave(el); await closeLists(); }
    else { const clear = el.closest(".p-select")?.querySelector(".p-select-clear-icon"); if (clear) press(clear); }
    return await until(() => !valueOf(el).replace(/\u00a0|\u200b/g, ""), 1500) ? "" : "השדה לא התרוקן";
  }

  // field.value "" empties the field
  async function fillOne(form, field) {
    const el = findControl(form, field);
    if (!el) return "השדה לא נמצא בטופס";
    if (locked(el)) return "השדה נעול";
    el.scrollIntoView({ block: "center" });
    if (field.kind === "check") {
      if (el.checked !== field.value) el.click();
      await sleep(80);
      return el.checked === field.value ? "" : "הסימון לא נקלט";
    }
    if (field.value === "") return empty(el);
    if (field.kind === "list") return valueOf(el) === field.value.trim() ? "" : choose(el, field);
    if (field.kind === "date") {
      const [y, m, d] = field.value.split("-");
      type(el, `${d}-${m}-${y}`);
      fire(el, "keydown", KeyboardEvent, { key: "Tab", code: "Tab", keyCode: 9 }); // closes the calendar
      leave(el);
      await sleep(200);
      return el.value.match(/\d+/g)?.map(Number).join("-") === `${+d}-${+m}-${+y}` ? "" : "התאריך לא נקלט";
    }
    type(el, field.value);
    leave(el);
    await sleep(100);
    const number = text => Number(text.replace(/[^\d.-]/g, "") || NaN);
    const good = field.number ? number(el.value) === Number(field.value) : el.value.replace(/\r/g, "").trim() === field.value;
    return good ? "" : "הערך לא נקלט";
  }

  async function fillAll(title, fields, step) {
    const problems = [];
    for (const field of fields) {
      const form = dialog(title);
      if (stopped() || !form) break;
      step(field.label);
      let error;
      try { error = await fillOne(form, field); } catch (e) { console.warn("fibonacci-updater:", e); error = e instanceof Told ? e.message : "המילוי נכשל"; }
      if (error) problems.push(`${field.label}: ${error}`);
    }
    if (stopped() || !dialog(title)) problems.push("המילוי הופסק באמצע");
    return problems;
  }

  const CANNOT = "אי אפשר לשמור.";
  let pressed = false; // "save" was pressed, so from here on the portfolio may exist
  // Presses save once and waits for the form to close. Returns an error or "".
  async function save(title) {
    const button = () => withText(dialog(title) ?? document.createElement("i"), "שמור").map(el => el.closest("button")).find(Boolean);
    if (!button()) return "כפתור \"שמור\" לא נמצא";
    if (!await until(() => button() && !locked(button()), 3000)) {
      const why = all(dialog(title) ?? document.body, "*").find(el => !el.children.length && el.textContent.trim().startsWith("יש למלא"));
      return CANNOT + " " + (why?.textContent.trim() ?? "");
    }
    // The extension writes it down first, for the case that this tab is closed. It refuses if the row was sent again.
    if (await chrome.runtime.sendMessage({ type: "saving" }).catch(() => false) === false) return CANNOT + " הלשונית כבר לא מחוברת לתוסף";
    if (stopped()) return CANNOT + " המילוי הופסק";
    pressed = true;
    button().click();
    if (await until(() => !dialog(title), 30000)) return "";
    const alerts = all(document, "[role=alert]").filter(visible).map(el => el.textContent.trim()).join(" | ").slice(0, 300);
    return "הטופס לא נסגר אחרי השמירה. " + alerts;
  }

  // Reading only. The same data the page itself shows, with the user's own sign-in.
  async function read(path, params) {
    const response = await fetch(`${location.origin}/api/${path}?${new URLSearchParams(params)}`);
    if (!response.ok) throw new Error(path + " " + response.status);
    return (await response.json()).rows;
  }
  const newest = take => read("investment-portfolios", { sortBy: "id", sortOrder: "desc", take, skip: 0 });

  const byId = async code => (await read("investment-portfolios", { take: 5, skip: 0, "filters[id__number]": code })).find(p => p.id === code);
  // All the portfolios of one client with this name, the newest first
  async function sameName(name, client) {
    const found = [];
    for (;;) {
      const page = await read("investment-portfolios", { sortBy: "id", sortOrder: "desc", take: 500, skip: found.length, "filters[groupAccountId__number]": client });
      if (page.some(p => p.groupAccountId !== client)) throw new Error("Portfolios of another client");
      found.push(...page);
      if (page.length < 500) break;
    }
    return found.filter(p => clean(p.portfolioName) === clean(name));
  }

  // Other rows are saved at the same moment, so the newest portfolio may be theirs: go by name and client too
  async function findCode(last, name, client) {
    for (let i = 0; i < 12; i++) {
      const mine = (await sameName(name, client)).filter(p => p.id > last);
      if (mine.length) return mine.length === 1 ? mine[0].id : 0;
      await sleep(1000);
    }
    return 0;
  }

  async function write(path, method, body) {
    const response = await fetch(`${location.origin}/api/${path}`, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    if (!response.ok) throw new Error(`${method} ${path} ${response.status}`);
  }

  // The system copies the daily values too. Only one opening line is kept, with the row's date and amount.
  // Without an amount all are deleted. Works by line numbers, each checked to belong to the copy. Returns a note or "".
  const VALUES = ["portfolio-monthly-values", "asset-monthly-values"]; // the daily values, by their name in the system
  const OLD = ["yield", "bgnYrsYield", "totalYield", "profit", "tax", "deposits", "withdrawal", "dividend", "managementFee",
    "depositManagementFee", "pcls", "severance", "notes", "quantity", "sourceValue", "sourceYield", "sourceDeposit", "sourceDividend", "sourceWithdrawal"];
  async function resetValues(code, date, amount) {
    let note = "";
    const lines = async kind => {
      const found = await read(kind, { sortBy: "date", sortOrder: "desc", take: 5000, skip: 0, "filters[portfolioId__number]": code });
      if (found.some(line => line.portfolioId !== code)) throw new Error("Values of another portfolio");
      return found;
    };
    for (const kind of VALUES) { // in this order: deleting a portfolio's value also deletes its assets' values of that day
      const before = await lines(kind);
      const keep = amount === "" ? [] : before.filter(line => line.date === before[0].date);
      if (kind === VALUES[0]) keep.splice(1);
      const ids = before.filter(line => !keep.includes(line)).map(line => line.id);
      if (ids.length) await write(kind + "/bulk-delete", "POST", { ids });
      // The amount cannot be divided between several assets, so their values are left empty
      const each = keep.length > 1 ? null : Number(amount);
      if (keep.length > 1) note = "בתיק כמה נכסים, וצריך להזין את השווי של כל אחד בשווי נכס יומי";
      for (const { id } of keep) {
        const response = await fetch(`${location.origin}/api/${kind}/${id}`);
        if (!response.ok) throw new Error(kind + " " + response.status);
        const line = await response.json();
        for (const name of OLD) if (name in line) line[name] = null;
        if ("sourceFileLink" in line) line.sourceFileLink = [];
        await write(`${kind}/${id}`, "PATCH", { ...line, date, value: each });
      }
      const after = await lines(kind);
      const right = line => line.date.slice(0, 10) === date && (each === null ? line.value === null : Number(line.value) === each);
      if (after.length !== keep.length || !after.every(right)) throw new Error("Values were not updated: " + kind);
    }
    return note;
  }

  let say = () => {};
  const stopped = () => !document.getElementById("portfolio-fill");
  function panel() {
    document.getElementById("portfolio-fill")?.remove();
    const host = document.createElement("div");
    host.id = "portfolio-fill";
    host.style.cssText = "position:fixed;bottom:16px;left:50%;transform:translateX(-50%);z-index:2147483647";
    // Clicks here must not count as clicks outside the system's dialog
    for (const t of ["pointerdown", "mousedown", "mouseup", "click"]) host.addEventListener(t, e => e.stopPropagation());
    const root = host.attachShadow({ mode: "open" });
    root.innerHTML = `<style>
      div{direction:rtl;width:min(440px,90vw);max-height:45vh;overflow:auto;padding:14px 18px;font:15px/1.5 "Segoe UI",Arial,sans-serif;color:#22282b;background:#fff;border:2px solid #117865;border-radius:8px;box-shadow:0 6px 24px rgb(0 0 0/.3)}
      ul{margin:6px 0;padding-inline-start:20px} button{float:left;font:inherit;border:0;background:none;cursor:pointer}
      </style><div role="status"><button aria-label="עצירה וסגירה">×</button><b></b><ul></ul></div>`;
    root.querySelector("button").onclick = () => host.remove();
    document.documentElement.append(host);
    say = (title, lines = []) => {
      root.querySelector("b").textContent = title;
      root.querySelector("ul").replaceChildren(...lines.map(text => Object.assign(document.createElement("li"), { textContent: text })));
    };
  }

  // The round + is an icon with no text: the leftmost button on the line of the page's tabs
  function plusButton() {
    const middle = el => { const b = el.getBoundingClientRect(); return (b.top + b.bottom) / 2; };
    for (const tab of withText(document.body, "הגדרת תיקים")) {
      const inLine = el => Math.abs(middle(el) - middle(tab)) < 12;
      if (!withText(document.body, "תנועות").some(inLine)) continue; // the same words are also in the path above
      const icons = all(document, "button").filter(el => visible(el) && inLine(el) && !clean(el.textContent));
      if (icons.length) return icons.reduce((a, b) => a.getBoundingClientRect().left < b.getBoundingClientRect().left ? a : b);
    }
    return null;
  }

  async function openCopy() {
    const item = () => all(document, "[role=menuitem]").find(el => visible(el) && clean(el.textContent) === clean(COPY));
    if (!await until(plusButton, 20000)) return "כפתור ה-+ לא נמצא";
    // The menu closes by itself when the page is still loading or changes size. Opening it makes nothing, so try again.
    let menu = false;
    for (let i = 0; i < 6; i++) {
      if (!item()) { const plus = plusButton(); if (plus) press(plus); }
      if (!await until(item, 1500)) continue;
      menu = true;
      await sleep(200); // the opening animation
      const choice = item();
      if (!choice) continue;
      (choice.querySelector("a, .p-menu-item-link, .p-menu-item-content") ?? choice).click();
      if (await until(() => dialog(COPY), 3000)) return "";
    }
    return menu ? "חלון ההעתקה לא נפתח" : "התפריט של ה-+ לא נפתח";
  }

  const value = (row, label) => row.values.find(v => v.label === label).value;
  const clientIn = (title, label) => Number(valueOf(findControl(dialog(title), { label, kind: "list" })).match(/\((\d+)\)$/)?.[1]);

  // Fills and saves a form that makes a new portfolio. Returns { code } or a result for the row.
  async function make(row, title, fields, clientLabel) {
    const step = text => say(`שורה ${row.row}: ${text}`);
    const problems = await fillAll(title, fields, step);
    const client = problems.length ? 0 : clientIn(title, clientLabel);
    if (!problems.length && !client) problems.push("מספר הלקוח לא זוהה");
    if (problems.length) {
      say(`שורה ${row.row}: לא נשמר.`, problems);
      return { state: "unsaved", text: "לא נשמר. " + problems.join("; ") };
    }
    const name = value(row, "שם התיק");
    if (!row.force) {
      step("בודק שהתיק לא קיים כבר");
      const twins = (await sameName(name, client)).map(p => p.id);
      if (twins.length) return { state: "exists", number: twins.join(", "), text: "לא נוצר, כי ללקוח כבר יש במערכת תיק בשם הזה" };
    }
    const last = (await newest(1))[0].id; // before saving, so an older portfolio is never taken for the new one
    step("שומר");
    const error = await save(title);
    const code = await findCode(last, name, client).catch(() => 0);
    if (code) return { code };
    if (!pressed) { say(`שורה ${row.row}: לא נשמר.`, [error]); return { state: "unsaved", text: "לא נשמר. " + error }; }
    const text = error || "נשמר, אבל קוד התיק לא זוהה בוודאות";
    say(`שורה ${row.row}: ${text}`);
    return { state: error ? "check" : "saved", text };
  }

  async function create(row) {
    if (!await until(() => dialog(NEW), 25000)) return { state: null, text: "הטופס לא נפתח" };
    await sleep(500); // the opening animation
    const made = await make(row, NEW, row.values, "לקוח");
    return made.code ? { state: "saved", number: String(made.code) } : made;
  }

  async function copy(row) {
    const closed = await openCopy();
    if (closed) { say(`שורה ${row.row}: ${closed}. לא נוצר כלום.`); return { state: null, text: closed }; }
    await sleep(500);
    say(`שורה ${row.row}: בוחר את תיק ${row.source}`);
    const error = await choose(findControl(dialog(COPY), { label: "תיק קיים", kind: "list" }), { label: "תיק קיים", value: row.source }, true);
    if (error) { say(`שורה ${row.row}: תיק ${row.source} לא נמצא. לא נוצר כלום.`); return { state: null, text: `תיק ${row.source} לא נמצא` }; }
    const made = await make(row, COPY, [
      { label: "ללקוח", kind: "list", value: value(row, "לקוח") },
      { label: "שם תיק חדש", kind: "text", value: value(row, "שם התיק") },
    ], "ללקוח");
    return made.code ? { copied: made.code } : made;
  }

  // The copy already exists here, with the details of the other client. Every result says so until they are gone.
  async function edit(row, code) {
    const title = EDIT(code), number = String(code);
    const failed = text => ({ state: "check", number, text: `התיק נוצר כהעתק ועוד יש בו פרטים מתיק ${row.source}. ${text}` });
    const name = () => { const form = dialog(title); return form && findControl(form, { label: "שם התיק", kind: "text" }); };
    if (!await until(() => clean(name()?.value) === clean(value(row, "שם התיק")), 25000)) return failed("הוא לא נפתח לעריכה");
    await sleep(800);
    const given = new Set(row.values.map(v => v.label));
    const clear = Object.keys(PERSONAL).filter(label => !given.has(label))
      .map(label => ({ label, value: "", kind: "text" }));
    const problems = await fillAll(title, [...clear, ...row.values.filter(v => v.label !== "שם התיק")], text => say(`תיק ${code}: ${text}`));
    if (problems.length) { say(`תיק ${code} עוד לא עודכן. צריך להשלים ולשמור:`, problems); return failed(problems.join("; ")); }
    say(`תיק ${code}: שומר`);
    const error = await save(title);
    // Save also stays off when the copy already matches the row. The check below decides.
    if (error && error.trim() !== CANNOT) { say(`תיק ${code}: ${error}`); return failed(error); }
    const saved = await byId(code);
    if (!saved) return { state: "check", number, text: "העדכון נשמר, אבל לא הצלחנו לוודא שפרטי התיק המקורי נמחקו" };
    const left = clear.filter(({ label }) => { const v = saved[PERSONAL[label]]; return v && Number(v) !== 0; }).map(f => f.label);
    if (left.length) { say(`תיק ${code}: נשארו פרטים מתיק ${row.source}:`, left); return failed("לא נמחקו: " + left.join(", ")); }
    // Deletes only from the portfolio this row has just made
    if (clean(saved.portfolioName) !== clean(value(row, "שם התיק")) || Date.now() - new Date(saved.createdAt) > 864e5) return failed("השוויים לא נוקו, כי לא הצלחנו לוודא שזה התיק החדש");
    say(`תיק ${code}: מנקה את השוויים`);
    try {
      const note = await resetValues(code, value(row, "תאריך פתיחה"), row.values.find(v => v.label === "השקעה ראשונית")?.value ?? "");
      return note ? { state: "saved", number, text: note } : { state: "saved", number };
    } catch (e) {
      console.warn("fibonacci-updater:", e);
      say(`תיק ${code}: ניקוי השוויים לא הושלם`);
      return failed("ניקוי השוויים לא הושלם. צריך לבדוק את שווי תיק יומי ושווי נכס יומי");
    }
  }

  // A date in the system's data is "2026-12-31T00:00:00.000Z" or "31-12-2026"
  function dayOf(text) {
    const [, d, m, y] = String(text ?? "").match(/^(\d\d)\D(\d\d)\D(\d{4})/) ?? [];
    return y ? `${y}-${m}-${d}` : String(text ?? "").slice(0, 10);
  }
  // Closes one portfolio, or adds a note after the notes it has. Checks first that it is the very portfolio the user saw.
  async function change(row) {
    const { code, name, client, closeDate, off, note, field } = row.change, id = Number(code), title = EDIT(code), number = String(code);
    const no = text => { say(`תיק ${code}: ${text}. לא נשמר כלום.`); return { state: "unsaved", number, text }; };
    const before = await byId(id);
    if (!before) return no("התיק לא נמצא במערכת");
    if (clean(before.portfolioName) !== clean(name) || before.groupAccountId !== client) return no("השם או הלקוח של התיק השתנו מאז שהדוח נטען");
    const closed = dayOf(before.closeDate);
    if (closeDate && closed) return closed === closeDate ? { state: "exists", number, text: "התיק כבר סגור בתאריך הזה" } : no(`התיק כבר סגור, בתאריך ${closed.split("-").reverse().join("/")}`);
    const control = (label, kind) => { const form = dialog(title); return form && findControl(form, { label, kind }); };
    if (!await until(() => clean(control("שם התיק", "text")?.value) === clean(name), 25000)) return no("התיק לא נפתח לעריכה");
    await sleep(800);
    const fields = [];
    if (closeDate) {
      fields.push({ label: "תאריך סגירה", kind: "date", value: closeDate });
      if (off) fields.push({ label: "פעיל", kind: "check", value: false });
    } else {
      // The notes that are there must be seen in the form before anything is written after them
      const old = String(before[PERSONAL[field]] ?? "");
      if (!await until(() => { const el = control(field, "long"); return el && clean(el.value) === clean(old); }, 8000)) return no("ההערות הקיימות בתיק לא נקראו בוודאות");
      const now = control(field, "long").value.trimEnd();
      if (now.split("\n").some(line => clean(line) === clean(note))) return { state: "exists", number, text: "ההערה הזאת כבר כתובה בתיק" };
      fields.push({ label: field, kind: "long", value: (now ? now + "\n" : "") + note });
    }
    const problems = await fillAll(title, fields, text => say(`תיק ${code}: ${text}`));
    if (problems.length) { say(`תיק ${code} לא נשמר:`, problems); return { state: "unsaved", number, text: problems.join("; ") }; }
    say(`תיק ${code}: שומר`);
    const error = await save(title);
    if (error) { say(`תיק ${code}: ${error}`); return { state: pressed ? "check" : "unsaved", number, text: error }; }
    const after = await byId(id);
    const right = after && (closeDate ? dayOf(after.closeDate) === closeDate && (!off || after.portfolioStatus !== true) : clean(after[PERSONAL[field]]).includes(clean(note)));
    return right ? { state: "saved", number } : { state: "check", number, text: "נשמר, אבל השינוי לא נראה בנתוני התיק. צריך לבדוק אותו במערכת" };
  }

  let begun = false;
  globalThis.startJob = async (job, siteTab) => {
    if (begun) return; // a second time could save the same row twice
    begun = true;
    panel();
    const { row, code } = job;
    let result, ready = false;
    try {
      if (!code) await newest(1); // signed in, and the code will be readable. Until here nothing was sent.
      ready = true;
      result = row.change ? await change(row) : code ? await edit(row, code) : row.source ? await copy(row) : await create(row);
    } catch (e) {
      console.warn("fibonacci-updater:", e);
      result = !ready ? { state: null, stop: true, text: "אין גישה לנתוני המערכת. בדקו שאתם מחוברים" }
        : code || pressed ? { state: "check", number: code || row.change ? String(code ?? row.change.code) : undefined, text: "התהליך נכשל באמצע" }
          : { state: "unsaved", number: row.change?.code, text: "לא נשמר. " + (e instanceof Told ? e.message : "התהליך נכשל לפני השמירה") };
    }
    if (result.copied) { say(`נוצר תיק ${result.copied}. פותח אותו לעריכה`); return tell({ type: "copied", siteTab, row, code: result.copied }); }
    if (result.state === "saved" && result.number) say(`נשמר. קוד תיק ${result.number}`);
    tell({ type: "report", siteTab, report: { type: "row", id: row.id, ...result } });
  };
})();
