"use strict";
// The transfers report: an Excel file whose lines are things to do. It only fills tables, and the user approves them.
// Openings go to the main table. Closings and notes, which change a portfolio that already exists, go to a table of their own.
const Transfers = (() => {
  // What each "סוג פעולה" means. increase: by the product. ask: the user decides on every line.
  const KINDS = {
    "גיוס": "open", "פדיון מלא": "close", "פדיון חלקי": "note", "קריאה לכסף": "note", "הגדלה": "increase",
    "רכישה": "ask", "מכירה": "ask", "מינוי סוכן": "skip", "ניוד קיים": "skip", "ניוד חדש": "skip",
  };
  // In an increase: a product with an asset of its own is a new portfolio, and one without is a note. Any other product: ask.
  const WITH_ASSET = ["קרן גידור", "קרן גידור בנאמנות", "אלטרנטיב", "פרייבט אקוויטי"];
  const WITHOUT = ["תיק מנוהל", "חשבון בנק", "קופת גמל", "קרן השתלמות", "קרן פנסיה", "פוליסת חיסכון", "ביטוח מנהלים"];
  const COINS = { "שקל": "ILS", "דולר": "USD", "אירו": "EUR", "לישט": "GBP" };
  const DOES = { "": "לבחור…", close: "סגירת התיק", note: "הוספת הערה", open: "פתיחת תיק חדש" };
  const HEAD = { group: "מספר קבוצה", family: "שם קבוצה", first: "שם פרטי/תאגיד", last: "שם משפחה", kind: "סוג פעולה", product: "מוצר", type: "סוג מוצר", amount: "סכום בפועל", coin: "מטבע", date: "ת.העברת כספים", remark: "הערות" };
  const NEEDED = ["kind", "product", "type", "amount", "date"];
  const FROM = "0.6.0"; // the first version of the extension that can change a portfolio
  const tidy = text => String(text ?? "").replace(/\s+/g, " ").trim();
  const dated = iso => iso.split("-").reverse().join("/");

  // The places of the columns, when the lines hold a report. The other sheets of the file have only some of these columns.
  function find(table) {
    for (let at = 0; at < Math.min(table.length, 10); at++) {
      const names = table[at].map(tidy), places = Object.fromEntries(Object.entries(HEAD).map(([key, name]) => [key, names.indexOf(name)]));
      if (NEEDED.every(key => places[key] >= 0)) return { at, places };
    }
    return null;
  }

  function parse(table, { at, places }) {
    return table.slice(at + 1).map((line, i) => {
      const get = key => tidy(line[places[key]]), raw = get("date");
      const date = /^\d+(\.\d+)?$/.test(raw) && +raw > 0 && +raw < 2958466 ? Xlsx.day(+raw) : readDate(raw) ?? "";
      const item = { line: line.number ?? at + 2 + i, hidden: line.hidden, group: /^\d+$/.test(get("group")) ? get("group") : "", family: get("family"), person: tidy(get("first") + " " + get("last")),
        kind: get("kind"), product: get("product"), type: get("type"), amount: get("amount"), coin: get("coin"), date, remark: get("remark") };
      const does = KINDS[item.kind] ?? "ask";
      item.does = does !== "increase" ? does : WITH_ASSET.includes(item.type) ? "open" : WITHOUT.includes(item.type) ? "note" : "ask";
      return item;
    }).filter(item => item.kind);
  }

  const money = item => (Number(item.amount) ? Number(item.amount).toLocaleString("en") + " " + item.coin : "");
  const noteOf = item => [item.kind, money(item)].filter(Boolean).join(" ") + (item.date ? ", " + dated(item.date) : "");

  // The user may ask for some of the lines only, by the date of the transfer
  function ask(items, hidden) {
    const box = $("transfers-how"), from = $("transfers-from"), to = $("transfers-to");
    const chosen = () => items.filter(item => (!from.value && !to.value) || (item.date && (!from.value || item.date >= from.value) && (!to.value || item.date <= to.value)));
    const show = () => {
      const list = chosen(), count = (...does) => list.filter(item => does.includes(item.does)).length, most = Math.max(count("open"), count("close", "note", "ask"));
      $("transfers-note").textContent = `לפתיחה: ${count("open")}. לסגירה: ${count("close")}. להערה: ${count("note")}. לבחירה שלכם: ${count("ask")}. לא יטופלו: ${count("skip")}.`
        + (hidden ? `\n${hidden} שורות שמוסתרות בסינון של אקסל לא נכללות.` : "") + (most > MOST ? `\nאפשר לטעון עד ${MOST} שורות בכל פעם. צריך לצמצם לפי תאריך, או לסנן באקסל ולשמור.` : "");
      $("transfers-load").disabled = most > MOST || !list.length;
    };
    from.value = to.value = ""; from.oninput = to.oninput = show; show();
    box.returnValue = "";
    box.showModal();
    return new Promise(resolve => box.addEventListener("close", () => resolve(box.returnValue === "load" ? chosen() : null), { once: true }));
  }

  // One of the system's values, only when it is the only one that fits
  const only = (label, value) => { const found = value ? match(lists[label] ?? [], value, label) : []; return found.length === 1 ? found[0] : ""; };
  function newRow(item, known) {
    const { client, details = {} } = known ?? {}, coin = COINS[item.coin];
    const usual = [...WITH_ASSET, ""].includes(item.type) ? item.product : `${item.product} ${item.type}`;
    return { ...emptyRow(), "לקוח": client?.name ?? "", "שם התיק": usual, "תאריך פתיחה": item.date, "השקעה ראשונית": item.amount,
      "יצרן": details["יצרן"] ?? only("יצרן", item.product), "קטגורית השקעה": details["קטגורית השקעה"] ?? only("קטגורית השקעה", item.type),
      "מדיניות השקעה": details["מדיניות השקעה"] ?? "", "נזילות": details["נזילות"] ?? "",
      "מטבע": coin ? lists["מטבע"]?.find(name => name.startsWith(coin + " - ")) ?? coin : "", "הערות פנימיות": item.remark, item };
  }
  function open(items, known) {
    const fresh = items.map(item => newRow(item, known.get(item)));
    // Two people of one family with the same product: each portfolio gets the person's name
    const same = row => rows.concat(fresh).filter(x => x !== row && identity(x) === identity(row)).length;
    for (const row of fresh.filter(same)) row.apart = true;
    for (const row of fresh) if (row.apart) { row["שם התיק"] += " - " + row.item.person; delete row.apart; }
    for (const row of fresh) delete row.item;
    rows = rows.filter(row => row.state || used(row)).concat(fresh);
    if (!rows.length) rows.push(emptyRow());
    for (const label of ["השקעה ראשונית", "הערות פנימיות"]) setColumn({ label }, true);
    draw();
  }

  // ---- Closings and notes
  let actions = [];
  const busyAction = a => a.state === "waiting" || a.state === "working";
  const NAMES_HERE = { ...NAMES, saved: "בוצע", unsaved: "לא בוצע", exists: "כבר בוצע" };
  const FIELD = "fibonacci-updater-note-field", OFF = "fibonacci-updater-close-off";
  const recall = key => { try { return localStorage.getItem(key); } catch { return null; } };
  const store = (key, value) => { try { localStorage.setItem(key, value); } catch { /* lasts until the page is closed */ } };

  function add(items, known) {
    actions.push(...items.map(item => {
      const { client = null, portfolios = [], sure = null } = known.get(item) ?? {};
      return { id: crypto.randomUUID(), item, client, portfolios, does: item.does === "ask" ? "" : item.does, code: sure ? String(sure) : "", date: item.date, note: noteOf(item) };
    }));
    drawActions();
  }
  const chosen = a => a.portfolios.find(p => String(p.code) === a.code.trim());
  // Returns why the line cannot be sent, or ""
  function wrong(a) {
    if (!a.does) return "צריך לבחור מה לעשות";
    if (!a.client) return "הלקוח לא זוהה. מתקנים את מספר הקבוצה באקסל וטוענים שוב";
    if (!a.code.trim()) return "צריך לבחור תיק";
    const portfolio = chosen(a);
    if (!portfolio) return "קוד התיק לא נמצא אצל הלקוח הזה";
    if (a.does === "close" && !a.date) return "חסר תאריך סגירה";
    if (a.does === "close" && portfolio.closed) return "התיק כבר סגור";
    if (a.does === "note" && !a.note.trim()) return "ההערה ריקה";
    const twin = actions.some(b => b !== a && b.does === "close" && a.does === "close" && b.code.trim() === a.code.trim() && b.state !== "unsaved");
    return twin ? "אותו תיק מופיע לסגירה בשתי שורות" : "";
  }

  function drawActions() {
    $("actions").hidden = !actions.length;
    const make = (tag, props = {}, ...inside) => { const node = Object.assign(document.createElement(tag), props); node.append(...inside); return node; };
    const labels = ["שורה", "מצב", "מה לעשות", "לקוח", "מוצר", "תיק", "תאריך סגירה", "הערה", "בדוח"];
    $("actions-head").replaceChildren(make("tr", {}, ...labels.map((text, i) => make("th", { scope: "col", className: i ? "" : "num", textContent: text }))));
    $("actions-body").replaceChildren(...actions.map((a, r) => {
      const locked = Boolean(a.state), name = text => `${text}, פעולה ${r + 1}`;
      const field = (tag, key, props, label) => {
        const input = make(tag, { value: a[key], disabled: locked, autocomplete: "off", ...props });
        input.setAttribute("aria-label", name(label));
        input.addEventListener("input", () => { a[key] = input.value; });
        return input;
      };
      const does = make("select", { disabled: locked }, ...Object.entries(DOES).map(([value, text]) => make("option", { value, textContent: text })));
      does.value = a.does;
      does.setAttribute("aria-label", name("מה לעשות"));
      does.addEventListener("change", () => {
        a.does = does.value;
        if (a.does === "open") { // it belongs to the other table
          actions.splice(actions.indexOf(a), 1);
          open([a.item], new Map([[a.item, { client: a.client, details: a.details }]]));
          say("השורה עברה לטבלת התיקים החדשים.");
        }
        drawActions();
      });
      const pick = make("select", { disabled: locked }, make("option", { value: "", textContent: a.client ? (a.portfolios.length ? "לבחור תיק…" : "אין ללקוח תיקים") : "הלקוח לא זוהה" }),
        ...a.portfolios.map(p => make("option", { value: p.code, textContent: `${p.name} (${p.code})${p.closed ? " - סגור" : ""}` })));
      pick.value = a.code;
      pick.setAttribute("aria-label", name("תיק"));
      pick.addEventListener("change", () => { a.code = pick.value; drawActions(); });
      const result = make("td", { className: "result " + (a.state ?? "") });
      const why = a.state ? a.text : wrong(a);
      result.append(a.state ? NAMES_HERE[a.state] : why || "מוכן");
      if (!a.state && why) result.classList.add("unsaved");
      if (why) result.title = why;
      if (a.state && a.state !== "saved" && !busyAction(a)) result.append(button("↻", `שליחה חוזרת של פעולה ${r + 1}`, () => {
        if (a.state === "check" && !confirm("לא ידוע אם הפעולה בוצעה. בדקתם את התיק במערכת ורוצים לשלוח שוב?")) return;
        delete a.state; delete a.text;
        drawActions();
      }));
      const num = make("th", { className: "num", scope: "row", textContent: r + 1 + " " });
      num.append(button("×", `הסרת פעולה ${r + 1}`, () => {
        if (a.state === "waiting") post({ type: "drop", ids: [a.id] });
        actions.splice(actions.indexOf(a), 1);
        drawActions();
      }));
      const date = field("input", "date", { type: "date", max: "9999-12-31" }, "תאריך סגירה");
      const note = field("textarea", "note", {}, "הערה");
      for (const input of [date, note]) input.addEventListener("change", drawActions);
      const { item } = a, client = a.client ? a.client.name : item.family;
      return make("tr", {}, num, result, make("td", {}, does),
        make("td", { className: "said", textContent: client, title: a.client?.other ? `בדוח: ${item.family}` : "" }), make("td", { className: "said", textContent: `${item.product} · ${item.type}` }),
        make("td", { className: "pick" }, pick), make("td", { className: "date" }, a.does === "close" ? date : ""), make("td", { className: "long" }, a.does === "note" ? note : ""),
        make("td", { className: "said", textContent: `${item.kind} · ${money(item)} · שורה ${item.line}`, title: item.remark }));
    }));
    $("actions-report").hidden = !actions.some(a => a.state && !busyAction(a));
  }
  const tell = (text, bad = false) => { $("actions-status").textContent = text; $("actions-status").className = bad ? "msg warn" : "msg"; };

  function run() {
    const all = actions.filter(a => !a.state), ready = all.filter(a => !wrong(a));
    if (!ready.length) return tell("אין שורות מוכנות לביצוע. ליד כל שורה כתוב מה חסר בה.", true);
    if (!extension) return tell("הביצוע במערכת דורש את התוסף, והוא לא מותקן בדפדפן הזה.", true);
    if (older(version, FROM)) return tell(`סגירה והערות דורשות תוסף בגרסה ${FROM} לפחות. מעדכנים לפי השלבים שבתחתית הדף.`, true);
    const closing = ready.filter(a => a.does === "close"), left = all.length - ready.length;
    const names = closing.slice(0, 12).map(a => `${chosen(a).name} (${a.code}), ${a.client.name}, ${dated(a.date)}`).join("\n");
    if (!confirm(`לסגור ${closing.length} תיקים ולהוסיף ${ready.length - closing.length} הערות במערכת?`
      + (closing.length ? `\n\nייסגרו:\n${names}${closing.length > 12 ? `\nועוד ${closing.length - 12}.` : ""}` : "") + (left ? `\n\n${left} שורות שעוד לא מוכנות יישארו בטבלה.` : ""))) return;
    for (const a of ready) { a.state = "waiting"; delete a.text; }
    drawActions();
    tell("פותחים לשוניות, כמה במקביל. לא סוגרים את הדף עד הסוף.");
    post({ type: "fill", rows: ready.map(a => ({ id: a.id, row: actions.indexOf(a) + 1, source: "", values: [], change: {
      code: a.code.trim(), name: chosen(a).name, client: a.client.id,
      ...(a.does === "close" ? { closeDate: a.date, off: $("close-off").checked } : { note: a.note.trim(), field: $("note-field").value }),
    } })) });
  }

  // A result of one line from the extension. Returns false when the line is not from this table.
  function result({ id, state, text }) {
    const a = actions.find(x => x.id === id);
    if (!a) return false;
    a.state = state ?? undefined; // null: nothing was sent
    a.text = text;
    drawActions();
    const sent = actions.filter(x => x.state), count = name => sent.filter(x => x.state === name).length;
    tell([`בוצעו ${count("saved")} מתוך ${sent.length}.`, ...actions.filter(x => x.text).map(x => `פעולה ${actions.indexOf(x) + 1}: ${x.text}`)].join("\n"), actions.some(x => x.text));
    return true;
  }

  function report() {
    return Xlsx.make("פעולות בתיקים", ["מצב", "פעולה", "קוד תיק", "שם התיק", "לקוח", "תאריך סגירה", "הערה", "שורה בדוח", "הודעה"], actions.filter(a => a.state && !busyAction(a)).map(a =>
      [NAMES_HERE[a.state], DOES[a.does], a.code, chosen(a)?.name ?? "", a.client?.name ?? "", a.does === "close" ? { date: a.date } : "", a.does === "note" ? a.note : "", a.item.line, a.text ?? ""]));
  }

  // ---- Loading
  let answers = null;
  const lookup = items => new Promise(resolve => {
    const id = crypto.randomUUID();
    answers = answer => { if (answer.id === id) { answers = null; resolve(answer); } };
    post({ type: "transfers", id, items: items.map(({ group, family, product, type, person }) => ({ group, family, product, type, person })) });
  });
  async function load(table, place) {
    const every = parse(table, place), items = every.filter(item => !item.hidden);
    if (!items.length) return say("אין בדוח שורות להצגה עם סוג פעולה.", true);
    const picked = await ask(items, every.length - items.length);
    if (!picked) return say("הדוח לא נטען. הטבלה לא השתנתה.");
    const work = picked.filter(item => item.does !== "skip"), known = new Map(), notes = [];
    if (extension && !older(version, FROM)) {
      say("מחפשים את הלקוחות והתיקים במערכת…");
      const { found, error } = await lookup(work);
      if (error) notes.push(error); else work.forEach((item, i) => known.set(item, found[i]));
    } else notes.push(`כדי לזהות לקוחות ותיקים צריך תוסף בגרסה ${FROM} לפחות.`);
    const fresh = work.filter(item => item.does === "open"), others = work.filter(item => item.does !== "open");
    open(fresh, known);
    if (others.length) add(others, known);
    for (const a of actions) a.details ??= known.get(a.item)?.details;
    const lost = work.filter(item => !known.get(item)?.client), renamed = work.filter(item => known.get(item)?.client?.other), late = fresh.filter(item => !item.date);
    if (lost.length && known.size) notes.push(`לא זוהה לקוח ב-${lost.length} שורות, וצריך לבחור אותו בטבלה או לתקן באקסל את מספר הקבוצה: ${[...new Set(lost.map(item => item.family))].slice(0, 6).join(", ")}.`);
    if (renamed.length) notes.push(`השם בדוח שונה מהשם במערכת, והלקוח נבחר לפי מספר הקבוצה. כדאי לוודא: ${[...new Set(renamed.map(item => `${item.family} ← ${known.get(item).client.name}`))].slice(0, 6).join("; ")}.`);
    if (late.length) notes.push(`ב-${late.length} תיקים לפתיחה חסר תאריך העברה, והם לא ייווצרו בלי תאריך.`);
    say([`נטענו מהדוח ${fresh.length} תיקים לפתיחה` + (others.length ? `, ו-${others.length} פעולות בתיקים קיימים, בטבלה שמתחת` : "") + ". עוד לא בוצע כלום. עוברים על השורות ומאשרים.", ...notes].join("\n"), notes.length > 0);
  }

  $("note-field").value = recall(FIELD) ?? "הערות פנימיות";
  $("note-field").addEventListener("change", e => store(FIELD, e.target.value));
  $("close-off").checked = recall(OFF) === "1";
  $("close-off").addEventListener("change", e => store(OFF, e.target.checked ? "1" : "0"));
  $("actions-run").addEventListener("click", run);
  $("actions-report").addEventListener("click", () => download(report(), `פעולות בתיקים ${day(new Date())}.xlsx`));
  $("actions-clear").addEventListener("click", () => {
    if (!confirm("לנקות את טבלת הפעולות?")) return;
    const waits = actions.filter(a => a.state === "waiting").map(a => a.id);
    if (waits.length) post({ type: "drop", ids: waits });
    actions = actions.filter(a => a.state === "working");
    drawActions();
    tell("");
  });
  return { find, load, result, answer: message => answers?.(message), busy: () => actions.some(busyAction), any: () => actions.length > 0, list: () => actions };
})();
