"use strict";
// Runs in the system's tab. Fills the "new portfolio" form for one row, saves it and reads its code.
// It never guesses: a dropdown value is chosen only on an exact match, and a form is saved only if every field took.
(() => {
  if (globalThis.startPortfolio) return; // a second copy could save the same row twice
  const TITLE = "הוסף תיק השקעות חדש";
  const CONTROLS = "input:not([type=hidden]):not([type=checkbox]):not([type=radio]), textarea, select, [role=combobox]";
  const CHECKS = "input[type=checkbox], [role=checkbox]";
  const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
  const clean = text => String(text ?? "").replace(/[\u200e\u200f\u202a-\u202e*]/g, "").replace(/["'״׳“”’]/g, "")
    .replace(/\s+/g, " ").trim().toLowerCase();
  const visible = el => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== "hidden"; };
  const all = (root, selector) => [...root.querySelectorAll(selector)];

  const tellExtension = message => chrome.runtime.sendMessage(message)?.catch?.(() => {});

  // The rows run in parallel tabs, and a hidden tab is slow: give it more time, and ask to be shown if it is stuck
  async function until(test, ms) {
    const start = Date.now();
    let asked = start - 2500;
    for (;;) {
      const result = test();
      if (result || Date.now() - start > (document.hidden ? ms * 4 : ms)) return result;
      if (document.hidden && Date.now() - asked > 4000) { asked = Date.now(); tellExtension({ type: "front" }); }
      await sleep(100);
    }
  }

  // The innermost visible elements with exactly this text
  function withText(root, text) {
    const found = all(root, "*").filter(el => el.textContent.length < 200 && clean(el.textContent) === clean(text) && visible(el));
    return found.filter(el => !found.some(other => other !== el && el.contains(other)));
  }

  function findForm() {
    for (const title of withText(document.body, TITLE)) {
      for (let box = title.parentElement; box && box !== document.body; box = box.parentElement) {
        if (withText(box, "שם התיק").length && box.querySelector(CONTROLS)) return box;
      }
    }
    return null;
  }

  function findControl(form, field) {
    const selector = field.kind === "check" ? CHECKS : CONTROLS;
    for (const text of withText(form, field.label)) {
      const label = text.closest("label");
      if (label?.control?.matches(selector)) return label.control;
      for (let box = text.parentElement; box && form.contains(box) && box !== form; box = box.parentElement) {
        const found = all(box, selector);
        if (found.length === 1) return found[0];
        if (found.length) {
          // Several fields share this box. Dropdowns can hold two controls: prefer the one that is seen.
          const shown = found.filter(visible);
          if (shown.length === 1) return shown[0];
          const t = text.getBoundingClientRect();
          const near = shown.map(el => ({ el, r: el.getBoundingClientRect() })).filter(({ r }) => field.kind === "check"
            ? Math.abs((r.top + r.bottom) - (t.top + t.bottom)) < 20 && Math.min(Math.abs(r.left - t.right), Math.abs(t.left - r.right)) < 30
            : r.top >= t.top + 5 && r.top - t.bottom < 30 && r.left < t.right && r.right > t.left);
          return near.length === 1 ? near[0].el : null;
        }
      }
    }
    return null;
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
    enter(el);
    el.select?.();
    // Behaves like typing, so masks and number fields accept it
    document.execCommand("insertText", false, text);
    if (el.value === text || clean(el.value).replaceAll(",", "") === clean(text)) return;
    const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, "value").set.call(el, text);
    fire(el, "input", InputEvent, { data: text, inputType: "insertText" });
  }

  const editable = el => el.matches("input, textarea") && !el.readOnly;
  const locked = el => el.disabled || el.getAttribute("aria-disabled") === "true";
  // What a dropdown shows as chosen may be beside its input, never as far as the next field
  const shown = el => [el.value, el.textContent, el.parentElement?.textContent].map(clean);

  async function choose(el, value) {
    if (el.matches("select")) {
      const same = [...el.options].filter(o => clean(o.text) === clean(value));
      if (same.length !== 1) return "אין ברשימה ערך זהה";
      el.value = same[0].value;
      fire(el, "input"); fire(el, "change");
      return "";
    }
    const before = new Set(all(document, "[role=option]").filter(visible));
    const options = () => {
      const list = document.getElementById(el.getAttribute("aria-controls") || el.getAttribute("aria-owns") || "");
      return all(list ?? document, "[role=option]").filter(o => visible(o) && (list || !before.has(o)));
    };
    enter(el);
    if (editable(el)) type(el, value); else press(el);
    if (!await until(() => options().length, 2500)) {
      if (editable(el)) fire(el, "keydown", KeyboardEvent, { key: "ArrowDown", code: "ArrowDown", keyCode: 40 });
      else if (el.parentElement) press(el.parentElement);
      await until(() => options().length, 1500);
    }
    if (!editable(el)) {
      // A search box inside the opened list
      const panel = options()[0]?.closest("[role=listbox]")?.parentElement?.parentElement;
      const search = panel && !panel.contains(el) && all(panel, "input").find(i => visible(i) && editable(i));
      if (search) type(search, value);
    }
    const same = () => options().filter(o => clean(o.textContent) === clean(value) || clean(o.getAttribute("aria-label")) === clean(value));
    await until(() => same().length, 2500);
    await sleep(300); // the list may still be filtering
    const found = same();
    if (found.length !== 1) {
      const near = options().map(o => o.textContent.trim()).filter(t => clean(t).includes(clean(value))).slice(0, 4);
      if (editable(el)) type(el, "");
      leave(el);
      fire(document.body, "mousedown", MouseEvent);
      if (found.length > 1) return "יש כמה ערכים זהים ברשימה";
      return near.length ? "אין ערך זהה. דומים: " + near.join(", ") : "הערך לא נמצא ברשימה";
    }
    press(found[0]);
    return await until(() => shown(el).includes(clean(value)), 1500) ? "" : "לא ברור אם הבחירה נקלטה";
  }

  async function fillOne(form, field) {
    const el = findControl(form, field);
    if (!el) return "השדה לא נמצא בטופס";
    if (locked(el)) return "השדה נעול";
    el.scrollIntoView({ block: "center" });
    if (field.kind === "check") {
      const checked = () => el.matches("input") ? el.checked : el.getAttribute("aria-checked") === "true";
      if (checked() !== field.value) el.click();
      await sleep(50);
      return checked() === field.value ? "" : "הסימון לא נקלט";
    }
    if (field.kind === "list") return choose(el, field.value);
    if (field.kind === "date") {
      const [y, m, d] = field.value.split("-");
      if (el.type === "date") type(el, field.value); else type(el, `${d}/${m}/${y}`);
      fire(el, "keydown", KeyboardEvent, { key: "Tab", code: "Tab", keyCode: 9 }); // closes the calendar
      leave(el);
      await sleep(150);
      const now = el.value.match(/\d+/g)?.map(Number).join("-");
      const good = el.type === "date" ? el.value === field.value : [`${+d}-${+m}-${+y}`, `${+d}-${+m}-${+y % 100}`].includes(now);
      return good ? "" : "התאריך לא נקלט";
    }
    type(el, field.value);
    leave(el);
    await sleep(80);
    const number = text => Number(text.replace(/[^\d.-]/g, "") || NaN);
    const good = field.number ? number(el.value) === Number(field.value) : el.value.replace(/\r/g, "").trim() === field.value;
    return good ? "" : "הערך לא נקלט";
  }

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
      </style><div role="status"><button aria-label="סגירה">×</button><b></b><ul></ul></div>`;
    root.querySelector("button").onclick = () => host.remove();
    document.documentElement.append(host);
    return (title, lines = []) => {
      root.querySelector("b").textContent = title;
      root.querySelector("ul").replaceChildren(...lines.map(text => Object.assign(document.createElement("li"), { textContent: text })));
    };
  }

  function saveButton(form) {
    for (let box = form; box; box = box.parentElement) {
      const found = [...new Set(withText(box, "שמור").map(el => el.closest("button, [role=button]")).filter(Boolean))];
      if (found.length) return found.length === 1 ? found[0] : null;
    }
    return null;
  }

  const alerts = () => all(document, "[role=alert], [role=status], [aria-live]").filter(visible).map(el => el.textContent.trim()).filter(Boolean);

  // Presses save once and waits for the form to close
  async function save(form) {
    const button = saveButton(form);
    if (!button) return { error: "כפתור \"שמור\" לא נמצא" };
    if (!await until(() => !locked(button), 2000)) return { error: "כפתור \"שמור\" לא פעיל" };
    const before = new Set(alerts());
    const seen = new Set();
    const look = () => alerts().forEach(text => { if (!before.has(text)) seen.add(text); });
    button.click();
    const closed = await until(() => { look(); return !findForm(); }, 30000);
    await until(() => { look(); return seen.size; }, 1500);
    const text = [...seen].join(" | ").slice(0, 300);
    if (!closed) return { error: "הטופס לא נסגר אחרי השמירה. " + text };
    if (/שגיאה|נכשל|error|failed/i.test(text)) return { error: text };
    return { text };
  }

  // The round + is an icon with no text: the leftmost button on the line of the page's tabs
  function plusButton() {
    const middle = el => { const b = el.getBoundingClientRect(); return (b.top + b.bottom) / 2; };
    for (const tab of withText(document.body, "הגדרת תיקים")) {
      const inLine = el => Math.abs(middle(el) - middle(tab)) < 12;
      if (!withText(document.body, "תנועות").some(inLine)) continue; // the same words are also in the path above
      const icons = all(document, "button, [role=button]").filter(el => visible(el) && inLine(el) && !clean(el.textContent));
      if (icons.length) return icons.reduce((a, b) => a.getBoundingClientRect().left < b.getBoundingClientRect().left ? a : b);
    }
    return null;
  }

  // The table under the tabs, as [{ code, name, client }] in the order shown, or null
  function portfolios() {
    for (const text of withText(document.body, "קוד תיק")) {
      const row = text.closest("tr, [role=row]");
      if (!row) continue;
      const heads = [...row.children];
      const at = label => heads.findIndex(head => withText(head, label).length || clean(head.textContent) === clean(label));
      const code = at("קוד תיק"), name = at("שם התיק"), client = at("שם לקוח");
      if (code < 0 || name < 0 || client < 0) continue;
      const list = all(document, "tr, [role=row]").filter(r => r !== row && r.children.length === heads.length)
        .map(r => ({ code: Number(r.children[code].textContent.trim() || NaN), name: clean(r.children[name].textContent), client: clean(r.children[client].textContent) }))
        .filter(p => Number.isInteger(p.code));
      return { header: text, list };
    }
    return null;
  }
  const newestFirst = list => list.length > 1 && list[0].code > list.at(-1).code && list.every((p, i) => !i || p.code <= list[i - 1].code);

  // Presses the "קוד תיק" heading until the newest portfolio is on top
  async function sortByCode() {
    if (!await until(() => portfolios()?.list.length, 15000)) return false;
    for (let i = 0; i < 4; i++) {
      if (newestFirst(portfolios()?.list ?? [])) return true;
      const order = () => portfolios()?.list.map(p => p.code).join();
      const before = order();
      portfolios()?.header.click();
      await until(() => order() && order() !== before, 4000);
      await sleep(300);
    }
    return newestFirst(portfolios()?.list ?? []);
  }

  // Other rows are saved at the same moment, so the top line may be theirs: go by name and client too
  async function readCode(name, client, last) {
    const mine = () => (portfolios()?.list ?? []).filter(p => p.code > last && p.name === clean(name) && p.client === clean(client));
    if (!await until(() => mine().length, 8000)) {
      await sortByCode();
      await until(() => mine().length, 4000);
    }
    const codes = new Set(mine().map(p => p.code));
    return codes.size === 1 ? String([...codes][0]) : "";
  }

  // The + opens a menu, and "הוסף תיק" in it opens the empty form
  async function openForm(say, stopped, title) {
    const item = () => withText(document.body, "הוסף תיק")[0];
    const plus = await until(plusButton, 15000);
    if (!findForm() && plus) {
      if (!item()) press(plus);
      await until(() => item() || findForm(), 4000);
      if (!findForm()) item()?.click();
    }
    if (!await until(findForm, 6000)) {
      tellExtension({ type: "front" });
      say(title + `לחצו על + ואז על "הוסף תיק".`);
      if (!await until(() => stopped() || findForm(), 60000) || !findForm()) return false;
    }
    await sleep(400); // the opening animation
    return true;
  }

  // Every value of one dropdown. Long lists draw only the part in view, so scroll through it.
  async function readList(form, field) {
    const el = findControl(form, field);
    if (!el || locked(el)) return [];
    if (el.matches("select")) return [...el.options].map(o => o.text.trim()).filter(Boolean);
    el.scrollIntoView({ block: "center" });
    const before = new Set(all(document, "[role=option]").filter(visible));
    const options = () => all(document, "[role=option]").filter(o => visible(o) && !before.has(o));
    const r = el.getBoundingClientRect();
    // The arrow touches the field. The + beside it, which adds a value to the system, does not and must not be pressed.
    const arrow = all(form, "button, [role=button]").find(b => {
      const t = b.getBoundingClientRect();
      return visible(b) && !el.contains(b) && Math.abs(t.top - r.top) < 6 && Math.abs(t.right - r.left) < 4;
    });
    enter(el);
    press(editable(el) && arrow ? arrow : el);
    if (!await until(() => options().length, 5000)) return [];
    await sleep(300);
    let box = options()[0].parentElement;
    while (box && !(box.scrollHeight > box.clientHeight + 4 && /auto|scroll/.test(getComputedStyle(box).overflowY))) box = box.parentElement;
    const found = new Set();
    const take = () => options().forEach(o => { const text = o.textContent.trim(); if (text) found.add(text); });
    take();
    for (let i = 0; box && i < 3000; i++) {
      const top = box.scrollTop, count = found.size;
      box.scrollTop = top + box.clientHeight * 0.8;
      await sleep(80);
      take();
      if (box.scrollTop > top || found.size > count) continue;
      await sleep(600); // the end, unless more values are on their way
      take();
      if (found.size === count && box.scrollHeight <= box.scrollTop + box.clientHeight + 4) break;
    }
    leave(el);
    fire(document.body, "mousedown", MouseEvent);
    if (options().length) press(editable(el) && arrow ? arrow : el);
    await until(() => !options().length, 1500);
    return [...found];
  }

  globalThis.startLists = async (fields, siteTab) => {
    const say = panel();
    const stopped = () => !document.getElementById("portfolio-fill");
    const lists = {};
    try {
      if (await openForm(say, stopped, "")) {
        for (const field of fields) {
          if (stopped() || !findForm()) break;
          say("קורא את הרשימה: " + field.label);
          const list = await readList(findForm(), field);
          if (list.length) lists[field.label] = list;
        }
      }
    } catch (e) { console.warn("portfolio-fill:", e); }
    say("הקריאה הסתיימה. לא נשמר כלום.");
    tellExtension({ type: "report", siteTab, report: { type: "lists", lists } });
  };

  async function work({ values, row }) {
    const say = panel();
    const stopped = () => !document.getElementById("portfolio-fill");
    const title = `שורה ${row}: `;
    say(title + "ממיין לפי קוד תיק");
    const last = await sortByCode() ? portfolios().list[0].code : null;

    say(title + "פותח טופס");
    if (!await openForm(say, stopped, title)) {
      say(title + "הטופס לא נפתח, ולכן לא נשלח כלום.");
      return { state: null, text: "הטופס לא נפתח" };
    }

    const problems = [];
    for (const field of values) {
      if (stopped() || !findForm()) break;
      say(title + field.label);
      let error;
      try { error = await fillOne(findForm(), field); } catch (e) { console.warn("portfolio-fill:", e); error = "המילוי נכשל"; }
      if (error) problems.push(`${field.label}: ${error}`);
    }
    if (stopped() || !findForm()) problems.push("המילוי הופסק באמצע");
    if (problems.length) {
      say(title + "לא נשמר. צריך להשלים ידנית:", problems);
      return { state: "check", text: "לא נשמר. " + problems.join("; ") };
    }

    say(title + "שומר");
    const { error } = await save(findForm());
    if (error) { say(title + "השמירה לא אושרה.", [error]); return { state: "check", text: error }; }
    say(title + "נשמר. מחפש את קוד התיק");
    const value = label => values.find(v => v.label === label).value;
    const number = last === null ? "" : await readCode(value("שם התיק"), value("לקוח"), last);
    say(title + (number ? `נשמר. קוד תיק ${number}` : "נשמר, אבל קוד התיק לא זוהה בוודאות."));
    return { state: "saved", number, text: number ? "" : "נשמר, אבל קוד התיק לא זוהה בוודאות" };
  }

  globalThis.startPortfolio = async (row, siteTab) => {
    let result;
    try { result = await work(row); }
    catch (e) { console.warn("portfolio-fill:", e); result = { state: "check", text: "התהליך נכשל באמצע" }; }
    tellExtension({ type: "report", siteTab, report: { type: "row", id: row.id, ...result } });
  };
})();
