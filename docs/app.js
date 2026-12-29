"use strict";
// The table: every row is one portfolio. Nothing typed here is stored or sent to a server.
// The extension, when installed, takes the rows and fills them in the system.
const TAG = "fibonacci-updater";
const $ = id => document.getElementById(id);
// The columns now shown, by label. The choice is remembered in the browser, the values never are.
const COLUMNS = "fibonacci-updater-columns";
const shownLabels = new Set(FIELDS.filter(f => !f.extra).map(f => f.label));
try {
  const saved = JSON.parse(localStorage.getItem(COLUMNS));
  if (Array.isArray(saved)) { shownLabels.clear(); saved.forEach(label => shownLabels.add(label)); }
} catch { /* the usual columns */ }
function setColumn(field, on) {
  if (on) shownLabels.add(field.label); else shownLabels.delete(field.label);
  try { localStorage.setItem(COLUMNS, JSON.stringify([...shownLabels])); } catch { /* lasts until the page is closed */ }
}
// "סחיר" became a usual column later: show it once to whoever already has a saved choice, and then their choice stands
try {
  if (!localStorage.getItem(COLUMNS + "-2")) { setColumn({ label: "סחיר" }, true); localStorage.setItem(COLUMNS + "-2", "1"); }
} catch { /* nothing is saved */ }
let rows = [];
let lists = {}; // label -> the values the system offers, once the extension has read them
let full = new Set(); // the lists that surely hold every value. In the others a missing value is only a warning.
let twice = {}; // label -> names that two different values in the system share
let extension = false;
let version = "0"; // of the extension
let batch = []; // the rows of the last sending
const made = new Map(); // the portfolios made since the page was opened, for the Excel report

const columns = () => FIELDS.filter(f => f.required || shownLabels.has(f.label));
const emptyRow = () => ({ id: crypto.randomUUID(), ...Object.fromEntries(FIELDS.map(f => [f.label, f.kind === "check" ? Boolean(f.on) : ""])) });
// row.state: undefined (not sent), "waiting" (for a free tab), "working", "saved", "unsaved" (surely not saved),
// "exists" (not made, because the client already has a portfolio with this name), or "check" (it may exist in the system).
// Only rows without a state are sent, so no portfolio is created twice.
const NAMES = { waiting: "ממתין", working: "בטיפול…", saved: "נשמר", unsaved: "לא נשמר", exists: "כבר קיים", check: "לבדיקה" };
const busy = row => row.state === "waiting" || row.state === "working";
// What "create anyway" was approved for. Another name or client has to be checked again.
const identity = row => row["לקוח"].trim() + "\n" + row["שם התיק"].trim();
const used = row => FIELDS.some(f => f.kind !== "check" && row[f.label].trim());

function button(text, title, onClick) {
  const node = Object.assign(document.createElement("button"), { type: "button", className: "icon", textContent: text, title });
  node.setAttribute("aria-label", title);
  node.addEventListener("click", onClick);
  return node;
}

function cell(row, r, field, c) {
  const td = document.createElement("td");
  td.className = field.kind;
  const input = document.createElement(field.kind === "long" ? "textarea" : "input");
  if (field.kind === "date") { input.type = "date"; input.max = "9999-12-31"; }
  if (field.kind === "check") { input.type = "checkbox"; input.checked = row[field.label]; }
  else input.value = row[field.label];
  if (field.number) input.inputMode = "decimal";
  if (field.kind === "source") { input.inputMode = "numeric"; input.placeholder = "מספר תיק"; }
  if (field.kind === "list") {
    if (lists[field.label]) input.setAttribute("list", "list-" + field.label);
    else input.title = "לכתוב בדיוק כמו ברשימה במערכת";
  }
  input.disabled = Boolean(row.state);
  input.autocomplete = "off";
  input.setAttribute("aria-label", `${field.label}, שורה ${r + 1}`);
  input.dataset.at = `${r},${c}`;
  input.addEventListener("input", () => {
    row[field.label] = field.kind === "check" ? input.checked : input.value;
    input.removeAttribute("aria-invalid");
    const copy = document.querySelector(`[data-copy="${r}"]`);
    if (copy) copy.hidden = !used(row);
    mark();
  });
  input.addEventListener("paste", e => paste(e, r, c));
  if (field.kind === "source") input.addEventListener("change", () => askSource(row));
  // On every value: copies only it, to the rows the user chooses
  const copyValue = button("⇊", `העתקת "${field.label}" משורה ${r + 1} לשורות אחרות`, () => openCopyTo(row, field));
  const mark = () => td.classList.toggle("filled", field.kind === "check" || Boolean(row[field.label].trim()));
  mark();
  td.append(input, copyValue);
  return td;
}

function resultCell(row, r) {
  const td = document.createElement("td");
  td.className = "result " + (row.state ?? "");
  if (!row.state) return td;
  td.append(row.number ? `${NAMES[row.state]}: ${row.number}` : NAMES[row.state]);
  if (row.text) td.title = row.text;
  if (row.state === "saved" || busy(row)) return td;
  const exists = row.state === "exists";
  td.append(button("↻", exists ? `ליצור בכל זאת את שורה ${r + 1}` : `שליחה חוזרת של שורה ${r + 1}`, () => {
    if (row.state === "check" && !confirm("אם התיק כבר נוצר במערכת, שליחה חוזרת תיצור תיק כפול. לשלוח שוב?")) return;
    if (exists) {
      if (!confirm(`ללקוח כבר יש תיק בשם הזה: ${row.number}. ליצור בכל זאת תיק נוסף?`)) return;
      row.force = identity(row);
    }
    delete row.state; delete row.text; delete row.number;
    draw();
    say(`שורה ${r + 1} חזרה לטבלה${exists ? ", והיא תיווצר גם אם יש תיק בשם הזה" : ""}. אפשר לתקן ואז ללחוץ "יצירה במערכת".`);
  }));
  return td;
}

function draw() {
  const shown = columns();
  const head = document.createElement("tr");
  head.append(Object.assign(document.createElement("th"), { className: "num", textContent: "שורה" }));
  head.append(Object.assign(document.createElement("th"), { scope: "col", textContent: "קוד תיק" }));
  for (const field of shown) {
    const th = document.createElement("th");
    th.scope = "col";
    th.append(field.label + (field.required ? " *" : ""));
    if (!field.required) th.append(button("−", "הסרת העמודה " + field.label, () => {
      const start = emptyRow()[field.label];
      if (rows.some(row => row[field.label] !== start) && !confirm(`להסיר את "${field.label}" ואת מה שמולא בה?`)) return;
      for (const row of rows) row[field.label] = start;
      setColumn(field, false);
      draw();
    }));
    head.append(th);
  }
  $("head").replaceChildren(head);
  $("body").replaceChildren(...rows.map((row, r) => {
    const tr = document.createElement("tr");
    const num = Object.assign(document.createElement("th"), { className: "num", scope: "row", textContent: r + 1 + " " });
    const copyTo = button("⇊", `העתקת שורה ${r + 1} לשורות אחרות`, () => openCopyTo(row));
    copyTo.dataset.copy = r;
    copyTo.hidden = !used(row);
    num.append(
      copyTo,
      button("⧉", `שכפול שורה ${r + 1}`, () => { 
        const { state, number, text, force, ...copy } = row;
        rows.splice(r + 1, 0, { ...copy, id: crypto.randomUUID() });
        draw();
      }),
      button("×", `מחיקת שורה ${r + 1}`, () => {
        if (used(row) && !confirm(`למחוק את שורה ${r + 1}?`)) return;
        if (row.state === "waiting") post({ type: "drop", ids: [row.id] });
        rows.splice(r, 1);
        if (!rows.length) rows.push(emptyRow());
        draw();
      }));
    tr.append(num, resultCell(row, r), ...shown.map((field, c) => cell(row, r, field, c)));
    return tr;
  }));
  const left = FIELDS.filter(f => !f.required && !shownLabels.has(f.label));
  $("menu").replaceChildren(...left.map(field => {
    const add = Object.assign(document.createElement("button"), { type: "button", textContent: "+ " + field.label });
    add.addEventListener("click", () => {
      setColumn(field, true);
      draw();
      document.querySelector(`[data-at="0,${columns().indexOf(field)}"]`)?.focus();
    });
    return add;
  }));
  if (!left.length) $("menu").textContent = "כל השדות נוספו.";
}

// "2, 5-8" -> [2, 5, 6, 7, 8], or null when it is not a list of row numbers
const MOST = 200;
function rowNumbers(text) {
  const found = new Set();
  for (const part of text.replace(/\s*[-–]\s*/g, "-").split(/[\s,;]+/).filter(Boolean)) {
    const m = part.match(/^(\d+)(?:-(\d+))?$/);
    if (!m) return null;
    const [from, to] = [+m[1], +(m[2] ?? m[1])].sort((a, b) => a - b);
    if (from < 1 || to > MOST) return null;
    for (let n = from; n <= to; n++) found.add(n);
  }
  return [...found].sort((a, b) => a - b);
}

let copied = null; // { row, field }: what is now being copied. Without a field, the whole row.
const shownValue = (row, field) => (field.kind === "check" ? (row[field.label] ? "כן" : "לא") : row[field.label].trim());
function openCopyTo(row, field) {
  copied = { row, field };
  const at = rows.indexOf(row);
  $("copy-title").textContent = field ? `העתקת ${field.label}` : `העתקת שורה ${at + 1}`;
  $("copy-note").textContent = field ? `"${shownValue(row, field)}" משורה ${at + 1}. לאילו שורות להעתיק?` : "כל מה שמולא בשורה יועתק. לאילו שורות?";
  $("copy-text").value = "";
  $("copy-error").textContent = "";
  $("copy-list").replaceChildren(...rows.flatMap((other, i) => {
    if (other === row || other.state) return []; // a row that was sent is not touched
    const label = document.createElement("label");
    const box = Object.assign(document.createElement("input"), { type: "checkbox", value: i + 1 });
    const name = field ? shownValue(other, field) : used(other) && (other["שם התיק"].trim() || other["לקוח"].trim() || "מלאה");
    label.append(box, ` ${i + 1}` + (name ? ` (${name})` : ""));
    label.title = name || "";
    return [label];
  }));
  if (!$("copy-list").children.length) $("copy-list").textContent = "אין שורות אחרות. אפשר להקליד מספר, והשורה תתווסף.";
  $("copy-all").hidden = $("copy-list").querySelectorAll("input").length < 2;
  $("copy-to").showModal();
}
$("copy-all").addEventListener("click", () => {
  const boxes = [...$("copy-list").querySelectorAll("input")], on = boxes.some(box => !box.checked);
  for (const box of boxes) box.checked = on;
});
$("copy-cancel").addEventListener("click", () => $("copy-to").close());
$("copy-to").addEventListener("submit", e => {
  e.preventDefault();
  const error = text => { $("copy-error").textContent = text; };
  const { row: from, field } = copied;
  const at = rows.indexOf(from) + 1;
  const typed = rowNumbers($("copy-text").value);
  if (!typed) return error(`צריך לכתוב מספרי שורות מ-1 עד ${MOST}, למשל 2, 5-8.`);
  const chosen = [...$("copy-list").querySelectorAll("input:checked")].map(box => +box.value);
  const targets = [...new Set([...chosen, ...typed])].filter(n => n !== at).sort((a, b) => a - b);
  if (!targets.length) return error("צריך לסמן שורה או להקליד מספר.");
  const sent = targets.filter(n => rows[n - 1]?.state);
  if (sent.length) return error(`אי אפשר להעתיק לשורות שכבר נשלחו: ${sent.join(", ")}.`);
  const full = targets.map(n => rows[n - 1]).filter(row => row && (!field ? used(row)
    : field.kind !== "check" && row[field.label].trim() && row[field.label] !== from[field.label])).map(row => rows.indexOf(row) + 1);
  if (full.length && !confirm(field ? `ב"${field.label}" כבר יש ערך אחר בשורות ${full.join(", ")}. להחליף אותו?`
    : `השורות ${full.join(", ")} כבר מלאות. להחליף את מה שיש בהן?`)) return;
  while (rows.length < targets.at(-1)) rows.push(emptyRow());
  if (field) {
    for (const n of targets) rows[n - 1][field.label] = from[field.label];
    $("copy-to").close();
    draw();
    if (field.kind === "source") for (const n of targets) askSource(rows[n - 1], true);
    return say(`"${field.label}" הועתק משורה ${at} לשורות ${targets.join(", ")}.`);
  }
  const { state, number, text, force, id, ...details } = from;
  for (const n of targets) rows[n - 1] = { ...emptyRow(), ...details };
  $("copy-to").close();
  draw();
  say(`שורה ${at} הועתקה לשורות ${targets.join(", ")}. כדאי לשנות בהן את שם התיק לפני היצירה.`);
});

// Asks the extension for the general details of the portfolio to copy
function askSource(row, quiet = false) {
  const code = row[SOURCE].trim();
  if (row.state || !extension || (code && !/^\d+$/.test(code)) || code === (row.from ?? "")) return;
  row.from = code;
  row.quiet = quiet; // many rows at once: no message for each
  if (!code) return fillFrom(row, {});
  if (!quiet) say(`קוראים את הפרטים של תיק ${code}…`);
  post({ type: "source", id: row.id, code });
}
// row.filled: what came from the other portfolio. Anything typed by the user is left as it is.
function fillFrom(row, values) {
  const start = emptyRow(), filled = {};
  for (const field of FIELDS) {
    const { label } = field;
    if (field.kind === "source" || field.fresh) continue;
    let value = values[label];
    // The system's list shows "ILS - Israeli New Shekel", the portfolio only "ILS"
    if (label === "מטבע" && value) value = lists[label]?.find(v => v.startsWith(value + " - "));
    if (![start[label], row.filled?.[label], value].includes(row[label])) continue; // typed by the user
    if (value !== undefined) filled[label] = value;
    row[label] = value ?? start[label];
  }
  row.filled = filled;
  const at = document.activeElement?.dataset?.at;
  draw();
  if (at) document.querySelector(`[data-at="${at}"]`)?.focus();
}

// Excel puts tabs between cells, and quotes a cell that holds a line break
function cells(text) {
  const table = [[""]];
  let quoted = false;
  text = text.replace(/\r\n?/g, "\n").replace(/\n$/, "");
  for (let i = 0; i < text.length; i++) {
    const line = table.at(-1), ch = text[i];
    if (quoted) {
      if (ch !== '"') line[line.length - 1] += ch;
      else if (text[i + 1] === '"') { line[line.length - 1] += '"'; i++; }
      else quoted = false;
    } else if (ch === '"' && line.at(-1) === "" && /^"(?:[^"]|"")*"(?=\t|\n|$)/.test(text.slice(i))) quoted = true;
    else if (ch === "\t") line.push("");
    else if (ch === "\n") table.push([""]);
    else line[line.length - 1] += ch;
  }
  return table;
}

function realDate(y, m, d) {
  const date = new Date(Date.UTC(y, m - 1, d));
  return date.getUTCMonth() === m - 1 && date.getUTCDate() === d ? date.toISOString().slice(0, 10) : null;
}
function readDate(text) {
  let m = text.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  if (m) return realDate(+m[1], +m[2], +m[3]);
  m = text.match(/^(\d{1,2})[./-](\d{1,2})[./-](\d{4}|\d{2})$/);
  return m ? realDate(m[3].length === 2 ? 2000 + +m[3] : +m[3], +m[2], +m[1]) : null;
}

function paste(e, r, c) {
  const text = e.clipboardData.getData("text/plain");
  const field = columns()[c];
  if (!text.includes("\t") && (!text.trim().includes("\n") || field.kind === "long") && field.kind !== "date") return;
  e.preventDefault();
  const table = cells(text);
  // Pasted together with its header row: go by the names, in any order
  const header = table[0].length > 1 && table[0].every(name => !name.trim() || known(name));
  let targets = columns().slice(c);
  if (header) {
    targets = table.shift().map(known);
    for (const f of targets) if (f) setColumn(f, true);
  }
  const bad = put(table, r, targets);
  draw();
  document.querySelector(`[data-at="${r},${c}"]`)?.focus();
  say(bad.join("\n"), true);
  table.forEach((line, i) => askSource(rows[r + i], table.length > 1));
}

// Puts lines of text in the table from row r on. targets: the field of each column. Returns what did not fit.
function put(table, r, targets) {
  const bad = [], start = emptyRow();
  let extra = false;
  table.forEach((line, i) => {
    const row = rows[r + i] ??= emptyRow();
    if (row.state) { bad.push(`שורה ${r + i + 1} כבר נשלחה ולא השתנתה`); return; }
    line.forEach((raw, j) => {
      const target = targets[j], value = raw.trim();
      if (!target) { if (value) extra = true; return; }
      if (target.kind === "check") row[target.label] = value ? /^(כן|true|1|v|✓)$/i.test(value) : start[target.label];
      else if (target.kind === "date") {
        const date = value ? readDate(value) : "";
        if (date === null) bad.push(`שורה ${r + i + 1}, ${target.label}: "${value}" לא זוהה כתאריך`);
        row[target.label] = date ?? "";
      } else row[target.label] = value;
    });
  });
  if (extra) bad.push("היו בהדבקה יותר עמודות מאשר בטבלה, והעודפות לא נכנסו.");
  return bad;
}

const plain = s => s.replace(/[*"״]/g, "").trim();
const known = name => FIELDS.find(f => plain(f.label) === plain(name));

// An Excel file with the columns now shown, the rows already filled here, and the system's lists to choose from.
// Excel cannot read the portfolio to copy, so its details come along only when it was filled here first.
const waiting = () => rows.filter(row => used(row) && !row.state);
function template() {
  const shown = columns();
  return Xlsx.make("תיקים חדשים", shown.map(f => f.label + (f.required ? " *" : "")), waiting().map(row => shown.map(f => excelValue(row, f))), shown.map(f => ({
    kind: f.kind === "source" ? "code" : f.kind === "date" ? "date" : f.number ? "number" : "text",
    options: f.kind === "check" ? ["כן", "לא"] : f.label === "מטבע" ? lists[f.label]?.flatMap(name => [name, name.split(" - ")[0]]) : lists[f.label],
    open: f.kind === "list" && !full.has(f.label), // a value that is missing from a partial list is not refused
    note: f.kind === "source" ? "מספר שנכתב כאן באקסל לא ממלא את פרטי התיק. כדי לראות אותם באקסל, ממלאים קודם \"העתקה מתיק\" באתר ומורידים את התבנית מחדש. בטעינה לאתר הפרטים החסרים מתמלאים." : "",
  })));
}
function excelValue(row, field) {
  const value = row[field.label];
  if (field.kind === "check") return value ? "כן" : "לא";
  const text = value.trim(), number = Number(text.replaceAll(",", ""));
  if (!text) return "";
  if (field.kind === "date") return { date: text };
  return field.number && !Number.isNaN(number) ? number : text;
}
function download(file, name) {
  const link = Object.assign(document.createElement("a"), { href: URL.createObjectURL(file), download: name });
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 60000);
}
$("template").addEventListener("click", () => {
  const ready = Object.keys(lists).length > 0;
  download(template(), "תבנית תיקים חדשים.xlsx");
  const count = waiting().length;
  say((count ? `ירדו גם ${count} השורות שמילאתם כאן. ` : "") + "ממלאים שורה לכל תיק, שומרים, ולוחצים \"טעינת אקסל\"." + (ready ? "" : "\nבקובץ הזה אין רשימות נפתחות, כי הרשימות של המערכת עוד לא נטענו. לוחצים \"טעינת לקוחות ורשימות\" ומורידים שוב."), !ready);
});

// Rows of the table that are not in the system yet: they may be the same ones that are in the file
function askReplace(count) {
  const box = $("load-how");
  $("load-note").textContent = `בטבלה יש כבר ${count} שורות מלאות שעוד לא נוצרו. אם הן אלה שהורדתם לקובץ, בוחרים להחליף, כדי שלא יופיעו פעמיים.`;
  box.returnValue = "";
  box.showModal();
  return new Promise(resolve => box.addEventListener("close", () => resolve(box.returnValue), { once: true }));
}

// Only fills the table. Nothing is sent to the system until the user presses create.
async function loadExcel(file) {
  let table;
  try {
    const sheets = await Xlsx.sheets(file), report = sheets.find(Transfers.find);
    if (report) return Transfers.load(report, Transfers.find(report));
    table = await Xlsx.read(file);
  } catch (e) { console.warn(e); return say("הקובץ לא נקרא. צריך קובץ אקסל מסוג xlsx, בלי סיסמה.", true); }
  const at = table.findIndex(line => line.filter(name => known(name)).length > 1);
  if (at < 0) return say("לא נמצאה בקובץ שורת כותרות כמו בתבנית. היא צריכה להיות בגיליון הראשון.", true);
  const head = table[at], code = head.findIndex(name => plain(name) === "קוד תיק");
  const full = table.slice(at + 1).filter(line => line.some(value => value.trim()));
  const fresh = code < 0 ? full : full.filter(line => !line[code]?.trim()); // lines of the report are portfolios that already exist
  if (!fresh.length) return say(full.length ? "כל השורות בקובץ הן תיקים שכבר נוצרו, ולכן לא נטענו." : "אין בקובץ שורות מלאות.", true);
  if (fresh.length > MOST) return say(`יש בקובץ ${fresh.length} שורות. אפשר לטעון עד ${MOST} בכל פעם.`, true);
  // Columns the site does not know are skipped, and named below
  const seen = new Set();
  const targets = head.map(name => { const f = known(name); if (!f || seen.has(f)) return null; seen.add(f); return f; });
  const skipped = head.filter((name, c) => name.trim() && !targets[c] && c !== code && fresh.some(line => line[c]?.trim()));
  const places = targets.map((f, c) => (f ? c : -1)).filter(c => c >= 0);
  const lines = fresh.map(line => places.map(c => {
    const value = line[c] ?? "";
    return targets[c].kind === "date" && /^\d+(\.\d+)?$/.test(value) && +value > 0 && +value < 2958466 ? Xlsx.day(+value) : value;
  }));
  const how = waiting().length ? await askReplace(waiting().length) : "add";
  if (!how) return say("הקובץ לא נטען. הטבלה לא השתנתה.");
  rows = rows.filter(row => row.state || (how === "add" && used(row))); // rows that were sent always stay
  const first = rows.length;
  const fields = places.map(c => targets[c]);
  for (const f of fields) setColumn(f, true);
  const bad = put(lines, first, fields);
  if (skipped.length) bad.push(`עמודות שלא מוכרות ולא נטענו: ${skipped.join(", ")}.`);
  if (fresh.length < full.length) bad.push(`${full.length - fresh.length} שורות עם קוד תיק כבר קיימות במערכת ולא נטענו.`);
  draw();
  for (const row of rows.slice(first)) askSource(row, true);
  say([`נטענו ${fresh.length} שורות. כדאי לעבור עליהן ואז ללחוץ "יצירה במערכת".`, ...bad.slice(0, 8)].join("\n"), bad.length > 0);
}
$("excel").addEventListener("click", () => $("excel-file").click());
$("excel-file").addEventListener("change", async e => {
  const [file] = e.target.files;
  if (file) await loadExcel(file);
  e.target.value = ""; // so the same file can be chosen again after a change
});

const same = text => text.replace(/[\u200e\u200f\u202a-\u202e*]/g, "").replace(/["'״׳“”’]/g, "").replace(/\s+/g, " ").trim().toLowerCase();
// The names in the list that fit the value: the very same characters, and only when there are none, a looser comparison.
// The same function is in the extension's fill.js.
function match(names, value, label) {
  const loose = same(value), tries = [
    name => name.trim() === value.trim(),
    name => same(name) === loose,
    name => same(name).replace(/ ?\([^()]*\)$/, "") === loose, // the system shows "name (number)"
    name => label === "מטבע" && same(name).startsWith(loose + " - "), // "ILS" for "ILS - Israeli New Shekel"
  ];
  for (const fits of tries) { const found = names.filter(fits); if (found.length) return found; }
  return [];
}

function collect() {
  const result = [], errors = [], doubts = [];
  let first = null;
  rows.forEach((row, r) => {
    if (!used(row) || row.state) return;
    const values = [];
    const source = row[SOURCE].trim();
    columns().forEach((field, c) => {
      const input = document.querySelector(`[data-at="${r},${c}"]`);
      if (field.kind === "check") return values.push({ ...field, value: row[field.label] });
      let value = row[field.label].trim(), error = "";
      if (input.validity.badInput) error = "התאריך לא מלא";
      else if (field.required && !value && (field.always || !source || row.filled?.[field.label])) error = "שדה חובה";
      else if (field.number && value && !/^-?(\d+|\d{1,3}(,\d{3})+)(\.\d+)?$/.test(value)) error = "צריך להיות מספר";
      else if (field.kind === "source" && value && !/^\d+$/.test(value)) error = "צריך להיות מספר תיק";
      else if (field.kind === "list" && value && lists[field.label] && value !== row.filled?.[field.label]) {
        const found = match(lists[field.label], value, field.label);
        if (found.length > 1) error = `יש כמה ערכים שמתאימים ל"${value}", צריך לבחור מהרשימה בדיוק: ${found.slice(0, 4).join(", ")}`;
        else if (found.length) {
          value = found[0];
          if (twice[field.label]?.includes(value)) error = `"${value}" מופיע במערכת כמה פעמים באותו שם בדיוק, ואי אפשר לדעת באיזה לבחור`;
        } else if (full.has(field.label)) error = `"${value}" לא קיים ברשימה`;
        else doubts.push(`שורה ${r + 1}, ${field.label}: "${value}"`); // the extension chooses only a value that fits, or does not save
      }
      input.toggleAttribute("aria-invalid", false);
      if (error) {
        input.setAttribute("aria-invalid", "true");
        errors.push(`שורה ${r + 1}, ${field.label}: ${error}`);
        first ??= input;
      }
      if (field.number) value = value.replaceAll(",", "");
      // A detail that was filled from the other portfolio and then erased is erased in the copy too
      if ((value || row.filled?.[field.label]) && field.kind !== "source") values.push({ ...field, value });
    });
    for (const field of FIELDS) if (field.fresh && !columns().includes(field)) values.push({ ...field, value: true });
    result.push({ id: row.id, row: r + 1, source, values, force: row.force === identity(row) });
  });
  first?.focus();
  return { result, errors, doubts };
}

function say(text, bad = false) { $("status").textContent = text; $("status").className = bad ? "msg warn" : "msg"; }
const post = message => window.postMessage({ tag: TAG, from: "site", ...message }, location.origin === "null" ? "*" : location.origin);

$("fill").addEventListener("click", () => {
  const { result, errors, doubts } = collect();
  if (errors.length) {
    const more = errors.length > 8 ? `\nועוד ${errors.length - 8}.` : "";
    return say(errors.slice(0, 8).join("\n") + more, true);
  }
  if (!result.length) return say("אין שורות חדשות לשליחה.", true);
  const ready = result.length === 1 ? "תיק אחד מוכן" : `${result.length} תיקים מוכנים`;
  if (!extension) return say(`${ready}. היצירה במערכת דורשת את התוסף, והוא לא מותקן בדפדפן הזה.`, true);
  const doubt = doubts.length ? `\n\nשימו לב: הערכים האלה לא נמצאו ברשימות שנטענו, ולא בטוח שהרשימות מלאות. אם ערך לא קיים במערכת, התיק שלו לא יישמר.\n${doubts.slice(0, 8).join("\n")}${doubts.length > 8 ? `\nועוד ${doubts.length - 8}.` : ""}` : "";
  if (!confirm((result.length === 1 ? "ליצור ולשמור תיק אחד במערכת?" : `ליצור ולשמור ${result.length} תיקים במערכת?`) + doubt)) return;
  say(result.length === 1 ? "פותחים לשונית לתיק…" : "פותחים לשוניות, כמה במקביל. שאר השורות ממתינות לתורן. לא סוגרים את הדף עד הסוף.");
  // Taken at once, so a second click cannot send them again
  batch = result.map(({ id }) => rows.find(row => row.id === id));
  for (const row of batch) {
    row.state = "waiting"; delete row.text; delete row.number;
    // The full text from the lists, such as the client with its number
    for (const v of result.find(x => x.id === row.id).values) if (v.kind === "list") row[v.label] = v.value;
  }
  draw();
  post({ type: "fill", rows: result });
});

function older(version, than) {
  const [mine, other] = [version, than].map(text => text.split(".").map(Number)), at = other.findIndex((n, i) => n !== (mine[i] ?? 0));
  return at >= 0 && (mine[at] ?? 0) < other[at];
}
// Versions before 0.3.0 do not tell their number
function showExtension(version = "0", canManage = false, canReload = false) {
  const old = older(version, LATEST);
  $("extension-state").textContent = !extension ? "התוסף לא מותקן בדפדפן הזה, ובלעדיו אי אפשר ליצור תיקים במערכת."
    : old ? `יש גרסה חדשה לתוסף, ${LATEST}. צריך לעדכן לפי השלבים כאן.` : `התוסף מחובר ומעודכן, גרסה ${version}.`;
  $("extension-state").className = !extension || old ? "msg warn" : "note";
  $("manage").hidden = !canManage;
  $("reload").hidden = !canReload;
  $("how-update").hidden = !extension;
  $("how-update").open = extension && old;
  $("how-install").open = !extension;
}
$("reload").addEventListener("click", () => {
  if (rows.some(busy) || Transfers.busy()) return say("יש תיקים בטיפול. מרעננים את התוסף אחרי שהם מסתיימים.", true);
  if ((rows.some(used) || Transfers.any()) && !confirm("הדף ייטען מחדש והטבלה תתנקה. להמשיך?")) return;
  rows = [];
  post({ type: "reload" });
  setTimeout(() => location.reload(), 2000);
});
$("manage").addEventListener("click", () => post({ type: "manage" }));
setTimeout(() => { if (!extension) showExtension(); }, 1500);

// Two demo videos: one filmed in the blossom theme, and one for all the others
function showDemo() {
  const demo = $("demo"), name = Theme.current() === "blossom" ? "demo-blossom." : "demo.";
  if (demo.getAttribute("src").startsWith(name)) return;
  for (const file of ["poster", "src"]) demo.setAttribute(file, demo.getAttribute(file).replace(/^demo(-blossom)?\./, name));
}
showDemo();

function drawHeader() {
  const svg = document.querySelector(".logo svg");
  svg.setAttribute("viewBox", Logo.viewBox);
  svg.firstChild.setAttribute("d", Logo.path);
  const list = $("theme-list"), toggle = $("themes").querySelector("button");
  const open = on => { list.hidden = !on; toggle.setAttribute("aria-expanded", on); };
  for (const { id, label, colors } of Theme.LIST) {
    const choice = Object.assign(document.createElement("button"), { type: "button" });
    const swatch = Object.assign(document.createElement("span"), { className: "swatch" });
    swatch.append(...colors.map(color => { const i = document.createElement("i"); i.style.background = color; return i; }));
    choice.append(swatch, label);
    choice.setAttribute("aria-pressed", id === Theme.current());
    choice.addEventListener("click", () => {
      Theme.set(id);
      showDemo();
      for (const other of list.children) other.setAttribute("aria-pressed", other === choice);
    });
    list.append(choice);
  }
  toggle.addEventListener("click", () => open(list.hidden));
  document.addEventListener("pointerdown", e => { if (!$("themes").contains(e.target)) open(false); });
  document.addEventListener("keydown", e => { if (e.key === "Escape" && !list.hidden) { open(false); toggle.focus(); } });
}
drawHeader();

function openGate(inside) { $("gate").hidden = inside; $("inside").hidden = !inside; if (!inside) $("gate-code").focus(); }
$("gate").addEventListener("submit", async e => {
  e.preventDefault();
  const [send] = $("gate").getElementsByTagName("button");
  send.disabled = true;
  $("gate-error").textContent = "";
  const right = await Gate.enter($("gate-code").value).catch(() => false);
  send.disabled = false;
  $("gate-code").value = "";
  openGate(right);
  if (!right) $("gate-error").textContent = "הקוד שגוי.";
});
openGate(Gate.passed());

function summarize() {
  const saved = batch.filter(row => row.state === "saved").length;
  const left = [["בטיפול", "working"], ["ממתינים", "waiting"]].map(([name, state]) => [name, batch.filter(row => row.state === state).length]).filter(([, count]) => count);
  const lines = [`נשמרו ${saved} מתוך ${batch.length} תיקים.` + left.map(([name, count]) => ` ${name}: ${count}.`).join("")];
  for (const row of batch) if (row.text && rows.includes(row)) lines.push(`שורה ${rows.indexOf(row) + 1}: ${row.text}`);
  say(lines.join("\n"), lines.length > 1);
}

// Results arrive while the user may be typing in another row
function redraw() {
  const { at } = document.activeElement?.dataset ?? {}, { selectionStart: from, selectionEnd: to } = document.activeElement ?? {};
  draw();
  const input = at && document.querySelector(`[data-at="${at}"]`);
  if (!input) return;
  input.focus({ preventScroll: true });
  if (from != null) input.setSelectionRange(from, to);
}

// Only what was really made: saved, or stopped midway with a number
function remember(row) {
  if (row.state !== "saved" && !(row.state === "check" && row.number)) return;
  made.set(row.number ?? row.id, { ...row, at: new Date() });
  $("report").hidden = false;
}
const two = n => String(n).padStart(2, "0");
const day = date => `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}`;
function report() {
  const list = [...made.values()];
  const start = emptyRow();
  const fields = FIELDS.filter(f => f.required || f.kind === "source" || list.some(row => row[f.label] !== start[f.label]));
  return Xlsx.make("תיקים שנפתחו", ["קוד תיק", "סטטוס", ...fields.map(f => f.label), "תאריך יצירה", "שעת יצירה", "הודעה"],
    list.map(row => [row.number ?? "", row.number ? NAMES[row.state] : "נשמר, הקוד לא זוהה", ...fields.map(f => excelValue(row, f)),
      { date: day(row.at) }, `${two(row.at.getHours())}:${two(row.at.getMinutes())}`, row.text ?? ""]));
}
$("report").addEventListener("click", () => {
  download(report(), `תיקים שנפתחו ${day(new Date())}.xlsx`);
});

window.addEventListener("message", e => {
  if (e.source !== window || e.data?.tag !== TAG || e.data.from !== "extension") return;
  if (e.data.type === "ready") { extension = true; version = e.data.version ?? "0"; showExtension(e.data.version, e.data.manage, e.data.reload); }
  if (e.data.type === "lists") {
    lists = { ...e.data.lists };
    full = new Set(e.data.full); // versions before 0.5.0 do not tell, and could read only a part
    twice = e.data.twice ?? {};
    $("lists").replaceChildren(...Object.entries(lists).map(([label, values]) => {
      const list = document.createElement("datalist");
      list.id = "list-" + label;
      list.append(...values.map(value => Object.assign(document.createElement("option"), { value })));
      return list;
    }));
    draw();
    const missing = FIELDS.filter(f => f.kind === "list" && !lists[f.label]).map(f => f.label);
    const partial = Object.keys(lists).filter(label => !full.has(label));
    if (!e.data.stored) say([`נטענו: ${Object.entries(lists).map(([label, values]) => `${label} ${values.length}`).join(", ")}.`, ...(e.data.notes ?? []),
      missing.length ? `לא נטענו: ${missing.join(", ")}.` : "", partial.length ? `לא בטוח שהרשימות האלה מלאות: ${partial.join(", ")}. ערך שחסר בהן יקבל אזהרה בלבד.` : ""].filter(Boolean).join("\n"),
    Boolean(!lists["לקוח"] || missing.length || partial.length || e.data.notes?.length));
  }
  if (e.data.type === "source") {
    const row = rows.find(x => x.id === e.data.id);
    if (!row || row.state || row[SOURCE].trim() !== e.data.code) return;
    if (e.data.error) { delete row.from; return say(`שורה ${rows.indexOf(row) + 1}: ${e.data.error}`, true); }
    fillFrom(row, e.data.values);
    if (!row.quiet) say(`הפרטים הכלליים של תיק ${e.data.code} מולאו בשורה ${rows.indexOf(row) + 1}. נשאר למלא לקוח, שם תיק, תאריך פתיחה והשקעה ראשונית.`);
  }
  if (e.data.type === "transfers") Transfers.answer(e.data);
  if (e.data.type === "message") say(e.data.text, Boolean(e.data.bad));
  if (e.data.type === "row") {
    if (Transfers.result(e.data)) return;
    const row = rows.find(x => x.id === e.data.id);
    if (!row) return;
    row.state = e.data.state ?? undefined; // null: nothing was sent, the row is free again
    row.number = e.data.number;
    row.text = e.data.text;
    remember(row);
    redraw();
    summarize();
  }
});

$("load").addEventListener("click", () => {
  if (!extension) return say("טעינת הרשימות דורשת את התוסף, והוא לא מותקן בדפדפן הזה.", true);
  say("קוראים את הרשימות מהמערכת…");
  post({ type: "lists", fields: FIELDS.filter(f => f.kind === "list") });
});

const more = count => { for (let i = 0; i < count; i++) rows.push(emptyRow()); draw(); };
$("add").addEventListener("click", () => more(1));
$("add5").addEventListener("click", () => more(5));
$("clear").addEventListener("click", () => {
  if (rows.some(used) && !confirm("לנקות את כל הטבלה?")) return;
  const waits = rows.filter(row => row.state === "waiting").map(row => row.id);
  if (waits.length) post({ type: "drop", ids: waits });
  rows = [];
  more(3);
  say("");
});
window.addEventListener("beforeunload", e => { if (rows.some(used) || Transfers.any()) e.preventDefault(); });
more(3);
post({ type: "hello" });
