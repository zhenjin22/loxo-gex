import JSZip from "jszip";
import { XMLParser } from "fast-xml-parser";

export type Cell = string | number | boolean | Date | null;
export type Sheet = { name: string; rows: Cell[][] };

// A small, tolerant .xlsx reader (JSZip + an XML parser). Written because the
// common libraries reject AbaNinja exports, whose sheet names are cut at 31
// characters and can end in an apostrophe ("Compte 2000 Dettes résultant d'").
// Values only: formulas give their cached result, date-formatted numbers give Dates.

const xml = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: "",
  textNodeName: "#text",
  parseTagValue: false,
  trimValues: false,
  processEntities: true,
  htmlEntities: true,
  // "r" is both an element (rich-text run) and an attribute (cell reference)
  isArray: (name, _path, _leaf, isAttribute) =>
    !isAttribute && ["sheet", "row", "c", "si", "r", "xf", "numFmt", "Relationship"].includes(name),
});

const BUILTIN_DATE_FORMATS = new Set([14, 15, 16, 17, 18, 19, 20, 21, 22, 27, 30, 36, 45, 46, 47, 50, 57]);

export async function readWorkbook(data: ArrayBuffer | Buffer | Uint8Array): Promise<Sheet[]> {
  const zip = await JSZip.loadAsync(data);
  const read = async (path: string) => {
    const f = zip.file(path);
    return f ? xml.parse(await f.async("string")) : null;
  };

  const workbook = await read("xl/workbook.xml");
  if (!workbook) throw new Error("Not an .xlsx file (xl/workbook.xml missing)");
  const rels = await read("xl/_rels/workbook.xml.rels");
  const relTarget = new Map<string, string>(
    (rels?.Relationships?.Relationship ?? []).map((r: { Id: string; Target: string }) => [r.Id, r.Target])
  );

  const shared: string[] = ((await read("xl/sharedStrings.xml"))?.sst?.si ?? []).map(textOf);

  const styles = await read("xl/styles.xml");
  const customDate = new Set<number>(
    (styles?.styleSheet?.numFmts?.numFmt ?? [])
      .filter((f: { formatCode: string }) => isDateFormat(f.formatCode))
      .map((f: { numFmtId: string }) => Number(f.numFmtId))
  );
  const xfIsDate: boolean[] = (styles?.styleSheet?.cellXfs?.xf ?? []).map((xf: { numFmtId?: string }) => {
    const id = Number(xf.numFmtId ?? 0);
    return BUILTIN_DATE_FORMATS.has(id) || customDate.has(id);
  });

  const sheets: Sheet[] = [];
  for (const s of workbook.workbook?.sheets?.sheet ?? []) {
    const target = relTarget.get(s["r:id"]) ?? "";
    const path = target.startsWith("/") ? target.slice(1) : "xl/" + target.replace(/^\.\//, "");
    const doc = await read(path);
    const rows: Cell[][] = [];
    let nextRow = 0;
    for (const row of doc?.worksheet?.sheetData?.row ?? []) {
      // r attributes are optional in the spec: fall back to position
      const r = row.r != null ? Number(row.r) - 1 : nextRow;
      nextRow = r + 1;
      const out: Cell[] = [];
      let nextCol = 0;
      for (const c of row.c ?? []) {
        const col = typeof c.r === "string" ? colIndex(c.r) : nextCol;
        nextCol = col + 1;
        out[col] = cellValue(c, shared, xfIsDate);
      }
      for (let i = 0; i < out.length; i++) if (out[i] === undefined) out[i] = null;
      rows[r] = out;
    }
    for (let i = 0; i < rows.length; i++) rows[i] ??= [];
    sheets.push({ name: String(s.name), rows });
  }
  return sheets;
}

type XmlCell = { r?: string; t?: string; s?: string; v?: unknown; is?: unknown };

function cellValue(c: XmlCell, shared: string[], xfIsDate: boolean[]): Cell {
  const v = c.v == null ? null : typeof c.v === "object" ? textOf(c.v) : String(c.v);
  switch (c.t) {
    case "s": return v == null ? null : shared[Number(v)] ?? null;
    case "inlineStr": return textOf(c.is);
    case "str": return v;
    case "b": return v === "1";
    case "e": return null;
    default: {
      if (v == null || v === "") return null;
      const n = Number(v);
      if (!isFinite(n)) return v;
      if (c.s != null && xfIsDate[Number(c.s)]) return new Date(Math.round((n - 25569) * 86400000));
      return n;
    }
  }
}

function textOf(node: unknown): string {
  if (node == null) return "";
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(textOf).join("");
  const o = node as Record<string, unknown>;
  if ("t" in o) return textOf(o.t);
  if ("r" in o) return textOf(o.r);
  if ("#text" in o) return textOf(o["#text"]);
  return "";
}

function colIndex(ref: string): number {
  const letters = ref.match(/^[A-Z]+/)?.[0] ?? "A";
  let n = 0;
  for (const ch of letters) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
}

function isDateFormat(code: string): boolean {
  const cleaned = code.replace(/"[^"]*"/g, "").replace(/\[[^\]]*\]/g, "").replace(/\\./g, "");
  return /[dmyhs]/i.test(cleaned) && !/^[#0.,%\s]*$/.test(cleaned) && !/General/i.test(cleaned);
}

// ---------- value helpers shared by the parsers ----------

/** 1234.5 | "1'234.50" | "-1 234,50" | "CHF 82,319.51" → cents; null if not a number. */
export function toCents(v: Cell): number | null {
  if (v == null || v === "") return null;
  if (typeof v === "number") return Math.round(v * 100);
  if (typeof v !== "string") return null;
  let s = v.replace(/[A-Za-z\s'’ ]/g, "");
  if (!s || s === "-") return null;
  // "1.234,50" or "1234,50" → decimal comma; "82,319.51" → thousands comma
  if (/,\d{1,2}$/.test(s) && !/\.\d{1,2}$/.test(s)) s = s.replace(/\./g, "").replace(",", ".");
  else s = s.replace(/,/g, "");
  if (!/^-?\d+(\.\d+)?$/.test(s)) return null;
  return Math.round(parseFloat(s) * 100);
}

/** Date | "31.12.2026" | "31/12/2026" | "2026-12-31" | Excel serial → "YYYY-MM-DD"; null if not a date. */
export function toIsoDate(v: Cell): string | null {
  if (v == null || v === "") return null;
  if (v instanceof Date) {
    if (isNaN(v.getTime())) return null;
    return v.toISOString().slice(0, 10);
  }
  if (typeof v === "number" && v > 20000 && v < 80000) {
    const d = new Date(Math.round((v - 25569) * 86400000));
    return d.toISOString().slice(0, 10);
  }
  if (typeof v !== "string") return null;
  const s = v.trim();
  let m = s.match(/^(\d{1,2})[./](\d{1,2})[./](\d{4})$/);
  if (m) return `${m[3]}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}`;
  m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  return null;
}

export function toText(v: Cell): string {
  if (v == null) return "";
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  return String(v).trim();
}

export function headerIndex(header: Cell[], ...names: string[]): number {
  const norm = (s: string) => s.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/\s+/g, " ").trim();
  const h = header.map((c) => norm(toText(c)));
  for (const n of names) {
    const i = h.indexOf(norm(n));
    if (i >= 0) return i;
  }
  return -1;
}
