"use strict";
// Makes a small Excel file in the browser, so nothing is sent anywhere.
// Xlsx.make(name, head, lines): a cell is text, a number, or { date: "yyyy-mm-dd" }. Returns a Blob.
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
    if (typeof value === "number") return `<c r="${at}" s="${Number.isInteger(value) && Math.abs(value) < 1000 ? 0 : 3}"><v>${value}</v></c>`;
    return `<c r="${at}" s="${style}" t="inlineStr"><is><t xml:space="preserve">${safe(value)}</t></is></c>`;
  }
  const shown = value => value?.date ?? String(value ?? "");

  function make(name, head, lines) {
    const xml = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n', ns = 'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"';
    const office = "http://schemas.openxmlformats.org/officeDocument/2006/relationships", pack = "http://schemas.openxmlformats.org/package/2006";
    const kind = "application/vnd.openxmlformats-officedocument.spreadsheetml.";
    const all = [head, ...lines];
    const widths = head.map((_, c) => Math.min(45, Math.max(10, ...all.map(line => shown(line[c]).length + 3))));
    const end = column(head.length - 1) + all.length;
    return zip({
      "[Content_Types].xml": `${xml}<Types xmlns="${pack}/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="${kind}sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="${kind}worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="${kind}styles+xml"/></Types>`,
      "_rels/.rels": `${xml}<Relationships xmlns="${pack}/relationships"><Relationship Id="rId1" Type="${office}/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
      "xl/workbook.xml": `${xml}<workbook ${ns} xmlns:r="${office}"><sheets><sheet name="${safe(name)}" sheetId="1" r:id="rId1"/></sheets></workbook>`,
      "xl/_rels/workbook.xml.rels": `${xml}<Relationships xmlns="${pack}/relationships"><Relationship Id="rId1" Type="${office}/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="${office}/styles" Target="styles.xml"/></Relationships>`,
      // Cell styles: 0 plain, 1 head, 2 date, 3 number
      "xl/styles.xml": `${xml}<styleSheet ${ns}><numFmts count="1"><numFmt numFmtId="164" formatCode="dd/mm/yyyy"/></numFmts><fonts count="2"><font><sz val="11"/><name val="Arial"/></font><font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Arial"/></font></fonts><fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FF17375E"/></patternFill></fill></fills><borders count="1"><border/></borders><cellStyleXfs count="1"><xf/></cellStyleXfs><cellXfs count="4"><xf/><xf fontId="1" fillId="2" applyFont="1" applyFill="1"/><xf numFmtId="164" applyNumberFormat="1"/><xf numFmtId="4" applyNumberFormat="1"/></cellXfs></styleSheet>`,
      "xl/worksheets/sheet1.xml": `${xml}<worksheet ${ns}><sheetViews><sheetView rightToLeft="1" workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><cols>${widths.map((w, c) => `<col min="${c + 1}" max="${c + 1}" width="${w}" customWidth="1"/>`).join("")}</cols><sheetData>${all.map((line, r) => `<row r="${r + 1}">${line.map((value, c) => cell(value, column(c) + (r + 1), r ? 0 : 1)).join("")}</row>`).join("")}</sheetData><autoFilter ref="A1:${end}"/></worksheet>`,
    });
  }
  return { make };
})();
