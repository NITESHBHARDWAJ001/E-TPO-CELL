/** Plain Excel tables in and out: one sheet of text and numbers, no formulas, no macros. */
import { readZip, writeZip } from './zip.js';

export type Cell = string | number | null | undefined;
export interface Sheet { name: string; columns: string[]; rows: Cell[][] }

const esc = (s: string) => s.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const colName = (i: number): string => (i >= 26 ? colName(Math.floor(i / 26) - 1) : '') + String.fromCharCode(65 + (i % 26));
const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';

export function writeXlsx(sheets: Sheet[]): Buffer {
  const used = new Set<string>();
  const names = sheets.map((s, i) => {
    let n = s.name.replace(/[[\]:*?/\\]/g, ' ').slice(0, 31).trim() || `Sheet ${i + 1}`;
    if (used.has(n.toLowerCase())) n = `${n.slice(0, 27)} ${i + 1}`;
    used.add(n.toLowerCase());
    return n;
  });
  const sheetXml = (s: Sheet) => {
    // Text is stored as text, so a value like =CMD() is shown, never run.
    const cell = (v: Cell, r: number, c: number, style: number) =>
      v == null || v === '' ? '' : typeof v === 'number' && Number.isFinite(v) ? `<c r="${colName(c)}${r}" s="${style}"><v>${v}</v></c>` : `<c r="${colName(c)}${r}" s="${style}" t="inlineStr"><is><t xml:space="preserve">${esc(String(v)).slice(0, 32_000)}</t></is></c>`;
    const row = (cells: Cell[], r: number, style: number) => `<row r="${r}">${cells.map((v, c) => cell(v, r, c, style)).join('')}</row>`;
    const widths = s.columns.map((c, i) => Math.min(60, Math.max(c.length, ...s.rows.slice(0, 200).map((r) => String(r[i] ?? '').length)) + 2));
    return `${XML}<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><cols>${widths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join('')}</cols><sheetData>${row(s.columns, 1, 1)}${s.rows.map((r, i) => row(r, i + 2, 0)).join('')}</sheetData></worksheet>`;
  };
  const files = {
    '[Content_Types].xml': `${XML}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')}</Types>`,
    '_rels/.rels': `${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${REL}/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
    'xl/workbook.xml': `${XML}<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="${REL}"><sheets>${names.map((n, i) => `<sheet name="${esc(n)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets></workbook>`,
    'xl/_rels/workbook.xml.rels': `${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="${REL}/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}<Relationship Id="rId${sheets.length + 1}" Type="${REL}/styles" Target="styles.xml"/></Relationships>`,
    'xl/styles.xml': `${XML}<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border/></borders><cellStyleXfs count="1"><xf/></cellStyleXfs><cellXfs count="2"><xf xfId="0"/><xf xfId="0" fontId="1" applyFont="1"/></cellXfs></styleSheet>`,
    ...Object.fromEntries(sheets.map((s, i) => [`xl/worksheets/sheet${i + 1}.xml`, sheetXml(s)])),
  };
  return writeZip(Object.entries(files).map(([name, text]) => ({ name, data: Buffer.from(text, 'utf8') })));
}

const unesc = (s: string) => s.replace(/&(?:#x([0-9a-f]+)|#(\d+)|(lt|gt|amp|quot|apos));/gi, (_, h, d, n) => (n ? ({ lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" } as Record<string, string>)[n.toLowerCase()]! : String.fromCodePoint(Math.min(0x10ffff, parseInt(h ?? d, h ? 16 : 10)))));
const textOf = (xml: string) => [...xml.replace(/<rPh\b[\s\S]*?<\/rPh>/g, '').matchAll(/<t\b[^>]*?(?:\/>|>([\s\S]*?)<\/t>)/g)].map((m) => unesc(m[1] ?? '')).join('');

/** The first sheet as rows of text. Formulas give their last saved value. */
export function readXlsx(buf: Buffer): string[][] {
  const files = readZip(buf, (n) => /^xl\/(workbook\.xml|_rels\/workbook\.xml\.rels|sharedStrings\.xml|worksheets\/[^/]+\.xml)$/.test(n), 60 * 1024 * 1024);
  const wb = files.get('xl/workbook.xml')?.toString('utf8');
  if (!wb) throw new Error('This is not an Excel (.xlsx) file');
  const rid = /<sheet\b[^>]*?\br:id="([^"]+)"/.exec(wb)?.[1];
  const rels = files.get('xl/_rels/workbook.xml.rels')?.toString('utf8') ?? '';
  const rel = [...rels.matchAll(/<Relationship\b[^>]*>/g)].map((m) => m[0]).find((r) => rid && r.includes(`Id="${rid}"`));
  const target = rel && /Target="([^"]+)"/.exec(rel)?.[1]?.replace(/^\/?(xl\/)?/, 'xl/');
  const xml = (target && files.get(target)) || files.get('xl/worksheets/sheet1.xml');
  if (!xml) throw new Error('The Excel file has no sheet to read');
  const shared = [...(files.get('xl/sharedStrings.xml')?.toString('utf8') ?? '').matchAll(/<si\b[^>]*?(?:\/>|>([\s\S]*?)<\/si>)/g)].map((m) => textOf(m[1] ?? ''));
  const rows: string[][] = [];
  for (const r of xml.toString('utf8').matchAll(/<row\b[^>]*?(?:\/>|>([\s\S]*?)<\/row>)/g)) {
    const row: string[] = [];
    let next = 0;
    for (const c of (r[1] ?? '').matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const ref = /\br="([A-Z]{1,3})\d+"/.exec(c[1]!)?.[1];
      const at = ref ? [...ref].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1 : next;
      if (at > 200) continue;
      const type = /\bt="([^"]+)"/.exec(c[1]!)?.[1];
      const raw = /<v\b[^>]*>([\s\S]*?)<\/v>/.exec(c[2] ?? '')?.[1] ?? '';
      while (row.length < at) row.push('');
      row[at] = type === 's' ? (shared[Number(raw)] ?? '') : type === 'inlineStr' ? textOf(c[2] ?? '') : unesc(raw);
      next = at + 1;
    }
    if (row.some((v) => v.trim())) rows.push(row);
    if (rows.length > 20_000) throw new Error('The sheet has too many rows');
  }
  return rows;
}
