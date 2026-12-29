"use strict";
// Makes and reads small Excel files in the browser, so nothing is sent anywhere.
// Xlsx.make(name, head, lines, columns): a cell is text, a number, or { date: "yyyy-mm-dd" }. Returns a Blob.
//   columns, for a file to be filled in: [{ kind: "text" | "date" | "number" | "code" (digits only), options: [the only values allowed], open: true (other values too, after a warning), note: shown when a cell is chosen }]
// Xlsx.read(file): the first sheet, as rows of text. A date is the number Excel keeps, see Xlsx.day.
// Xlsx.sheets(file): every sheet that is shown, the same way. Each row also has its number, and hidden when a filter hides it.
const Xlsx = (() => {
  const bytes = text => new TextEncoder().encode(text);
  // eslint-disable-next-line no-control-regex
  const safe = text => String(text).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, "")
    .replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
  const table = Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1; return n >>> 0; });
  const crc = data => { let c = ~0; for (const b of data) c = table[(c ^ b) & 255] ^ (c >>> 8); return ~c >>> 0; };
  const number = (size, value) => Array.from({ length: size }, (_, i) => (value >>> (8 * i)) & 255);

  // An uncompressed zip, which is what an xlsx file is
  function zip(files) {
    const parts = [], index = [];
    let at = 0;
    for (const [path, text] of Object.entries(files)) {
      const name = bytes(path), data = bytes(text);
      const info = [...number(2, 20), ...number(2, 0x800), ...number(2, 0), ...number(2, 0), ...number(2, 0x21),
        ...number(4, crc(data)), ...number(4, data.length), ...number(4, data.length), ...number(2, name.length), ...number(2, 0)];
      const head = new Uint8Array([...number(4, 0x04034b50), ...info, ...name]);
      index.push(...number(4, 0x02014b50), ...number(2, 20), ...info, ...number(2, 0), ...number(2, 0), ...number(2, 0), ...number(4, 0), ...number(4, at), ...name);
      parts.push(head, data);
      at += head.length + data.length;
    }
    const count = Object.keys(files).length;
    parts.push(new Uint8Array([...index, ...number(4, 0x06054b50), ...number(4, 0), ...number(2, count), ...number(2, count), ...number(4, index.length), ...number(4, at), ...number(2, 0)]));
    return new Blob(parts, { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
  }

  const column = n => (n >= 26 ? column(Math.floor(n / 26) - 1) : "") + String.fromCharCode(65 + n % 26);
  function cell(value, at, style = 0) {
    if (value === "" || value == null) return "";
    if (value.date) return `<c r="${at}" s="2"><v>${Date.parse(value.date) / 864e5 + 25569}</v></c>`;
    if (typeof value === "number") return `<c r="${at}" s="${style || (Number.isInteger(value) && Math.abs(value) < 1000 ? 0 : 3)}"><v>${value}</v></c>`;
    return `<c r="${at}" s="${style}" t="inlineStr"><is><t xml:space="preserve">${safe(value)}</t></is></c>`;
  }
  const shown = value => value?.date ?? String(value ?? "");

  function make(name, head, lines, columns = []) {
    const xml = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n', ns = 'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"';
    const office = "http://schemas.openxmlformats.org/officeDocument/2006/relationships", pack = "http://schemas.openxmlformats.org/package/2006";
    const kind = "application/vnd.openxmlformats-officedocument.spreadsheetml.";
    const all = [head, ...lines];
    const widths = head.map((_, c) => Math.min(45, Math.max(10, ...all.map(line => shown(line[c]).length + 3))));
    const end = column(head.length - 1) + all.length;
    // The values to offer are kept in a second sheet
    const offered = columns.map((c, at) => ({ ...c, at })).filter(c => c.options?.length);
    const LISTS = "רשימות", styles = { date: 2, number: 3, text: 4, code: 4 };
    // What each column accepts. Excel refuses anything else that is typed; pasted values are checked by the site.
    const rule = (c, at) => {
      const first = column(at) + "2", place = offered.findIndex(o => o.at === at), list = column(place);
      if (place >= 0) return ['type="list"', `'${LISTS}'!$${list}$2:$${list}$${c.options.length + 1}`, "", "הערך לא נמצא ברשימה. לוחצים על החץ שליד התא ובוחרים ערך."];
      if (c.kind === "date") return ['type="date" operator="between"', "1", "2958465", "צריך תאריך, למשל 31/12/2026."];
      if (c.kind === "number") return ['type="decimal" operator="between"', "-1000000000000000", "1000000000000000", "צריך מספר בלבד."];
      if (c.kind === "code") return ['type="custom"', `AND(ISNUMBER(${first}*1),ISERROR(FIND(".",${first})),ISERROR(FIND("-",${first})))`, "", "צריך מספר תיק, ספרות בלבד."];
      return null;
    };
    const checks = columns.map((c, at) => {
      const [type, from, to, error] = rule(c, at) ?? [];
      if (!type && !c.note) return "";
      return `<dataValidation ${type ?? ""} allowBlank="1"${c.note ? ` showInputMessage="1" promptTitle="${safe(head[at])}" prompt="${safe(c.note)}"` : ""}${type ? ` showErrorMessage="1" errorStyle="${c.open && c.options?.length ? "warning" : "stop"}" errorTitle="ערך לא מתאים" error="${safe(error)}"` : ""} sqref="${column(at)}2:${column(at)}1000">${from ? `<formula1>${safe(from)}</formula1>` : ""}${to ? `<formula2>${to}</formula2>` : ""}</dataValidation>`;
    }).filter(Boolean);
    const deepest = Math.max(0, ...offered.map(c => c.options.length));
    const listLines = [offered.map(c => head[c.at]), ...Array.from({ length: deepest }, (_, r) => offered.map(c => c.options[r] ?? ""))];
    return zip({
      ...(offered.length && { "xl/worksheets/sheet2.xml": `${xml}<worksheet ${ns}><sheetViews><sheetView rightToLeft="1" workbookViewId="0"/></sheetViews><cols><col min="1" max="${offered.length}" width="32" customWidth="1"/></cols><sheetData>${listLines.map((line, r) => `<row r="${r + 1}">${line.map((value, c) => cell(value, column(c) + (r + 1), r ? 0 : 1)).join("")}</row>`).join("")}</sheetData></worksheet>` }),
      "[Content_Types].xml": `${xml}<Types xmlns="${pack}/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="${kind}sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="${kind}worksheet+xml"/>${offered.length ? `<Override PartName="/xl/worksheets/sheet2.xml" ContentType="${kind}worksheet+xml"/>` : ""}<Override PartName="/xl/styles.xml" ContentType="${kind}styles+xml"/></Types>`,
      "_rels/.rels": `${xml}<Relationships xmlns="${pack}/relationships"><Relationship Id="rId1" Type="${office}/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
      "xl/workbook.xml": `${xml}<workbook ${ns} xmlns:r="${office}"><sheets><sheet name="${safe(name)}" sheetId="1" r:id="rId1"/>${offered.length ? `<sheet name="${LISTS}" sheetId="2" r:id="rId3"/>` : ""}</sheets></workbook>`,
      "xl/_rels/workbook.xml.rels": `${xml}<Relationships xmlns="${pack}/relationships"><Relationship Id="rId1" Type="${office}/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="${office}/styles" Target="styles.xml"/>${offered.length ? `<Relationship Id="rId3" Type="${office}/worksheet" Target="worksheets/sheet2.xml"/>` : ""}</Relationships>`,
      // Cell styles: 0 plain, 1 head, 2 date, 3 number, 4 text (keeps leading zeros)
      "xl/styles.xml": `${xml}<styleSheet ${ns}><numFmts count="1"><numFmt numFmtId="164" formatCode="dd/mm/yyyy"/></numFmts><fonts count="2"><font><sz val="11"/><name val="Arial"/></font><font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Arial"/></font></fonts><fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FF17375E"/></patternFill></fill></fills><borders count="1"><border/></borders><cellStyleXfs count="1"><xf/></cellStyleXfs><cellXfs count="5"><xf/><xf fontId="1" fillId="2" applyFont="1" applyFill="1"/><xf numFmtId="164" applyNumberFormat="1"/><xf numFmtId="4" applyNumberFormat="1"/><xf numFmtId="49" applyNumberFormat="1"/></cellXfs></styleSheet>`,
      "xl/worksheets/sheet1.xml": `${xml}<worksheet ${ns}><sheetViews><sheetView rightToLeft="1" workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><cols>${widths.map((w, c) => `<col min="${c + 1}" max="${c + 1}" width="${w}" customWidth="1"${styles[columns[c]?.kind] ? ` style="${styles[columns[c].kind]}"` : ""}/>`).join("")}</cols><sheetData>${all.map((line, r) => `<row r="${r + 1}">${line.map((value, c) => cell(value, column(c) + (r + 1), r ? styles[columns[c]?.kind] ?? 0 : 1)).join("")}</row>`).join("")}</sheetData>${lines.length && !columns.length ? `<autoFilter ref="A1:${end}"/>` : ""}${checks.length ? `<dataValidations count="${checks.length}">${checks.join("")}</dataValidations>` : ""}</worksheet>`,
    });
  }

  async function unzip(file) {
    const data = new Uint8Array(await file.arrayBuffer()), view = new DataView(data.buffer);
    let end = data.length - 22;
    while (end >= 0 && view.getUint32(end, true) !== 0x06054b50) end--;
    if (end < 0) throw new Error("Not an xlsx file");
    const found = {};
    for (let n = view.getUint16(end + 10, true), at = view.getUint32(end + 16, true); n > 0; n--) {
      const [size, name, extra, note] = [view.getUint32(at + 20, true), ...[28, 30, 32].map(i => view.getUint16(at + i, true))];
      const start = view.getUint32(at + 42, true), packed = view.getUint16(at + 10, true);
      const from = start + 30 + view.getUint16(start + 26, true) + view.getUint16(start + 28, true);
      found[new TextDecoder().decode(data.subarray(at + 46, at + 46 + name))] = async () => {
        const part = new Blob([data.subarray(from, from + size)]);
        return packed ? new Response(part.stream().pipeThrough(new DecompressionStream("deflate-raw"))).text() : part.text();
      };
      at += 46 + name + extra + note;
    }
    return found;
  }

  async function sheets(file, first = false) {
    const files = await unzip(file);
    const open = async path => new DOMParser().parseFromString(await files[path](), "application/xml");
    const tags = (node, name) => [...node.getElementsByTagNameNS("*", name)];
    const book = await open("xl/workbook.xml");
    const links = tags(await open("xl/_rels/workbook.xml.rels"), "Relationship");
    const texts = node => tags(node, "t").filter(t => t.parentNode.localName !== "rPh").map(t => t.textContent).join("");
    const shared = files["xl/sharedStrings.xml"] ? tags(await open("xl/sharedStrings.xml"), "si").map(texts) : [];
    const names = tags(book, "sheet"), found = [];
    for (const name of first ? names.slice(0, 1) : names.filter(n => !/hidden/i.test(n.getAttribute("state") ?? ""))) {
      const id = [...name.attributes].find(a => a.localName === "id" && a.prefix).value, target = links.find(r => r.getAttribute("Id") === id).getAttribute("Target");
      if (/chartsheet/.test(target)) continue;
      found.push(lines(await open(target.startsWith("/") ? target.slice(1) : "xl/" + target)));
    }
    return found;
    function lines(sheet) { return tags(sheet, "row").map((row, r) => {
      const line = [];
      for (const c of tags(row, "c")) {
        const letters = c.getAttribute("r")?.match(/^[A-Z]+/)?.[0];
        const at = letters ? [...letters].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1 : line.length;
        const type = c.getAttribute("t"), v = tags(c, "v")[0]?.textContent ?? "";
        line[at] = type === "inlineStr" ? texts(c) : type === "s" ? shared[+v] ?? "" : type === "b" ? (v === "1" ? "כן" : "לא")
          : type === "e" ? "" : type === "str" || v === "" ? v : String(Number(v));
      }
      return Object.assign(Array.from(line, value => value ?? ""), { number: Number(row.getAttribute("r")) || r + 1, hidden: ["1", "true"].includes(row.getAttribute("hidden")) });
    }); }
  }
  const read = async file => (await sheets(file, true))[0];
  const day = serial => new Date(Math.floor(serial - 25569) * 864e5).toISOString().slice(0, 10);
  return { make, read, sheets, day };
})();
