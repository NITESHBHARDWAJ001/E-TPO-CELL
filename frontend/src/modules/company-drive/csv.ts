import type { RecruiterCandidate } from '@/types/placements';

/** Quote every cell, and defuse values a spreadsheet would run as a formula. */
const cell = (v: unknown) => {
  const s = String(v ?? '');
  return `"${(/^[=+\-@\t\r]/.test(s) ? `'${s}` : s).replace(/"/g, '""')}"`;
};

export function listCsv(candidates: RecruiterCandidate[], picked: Set<string>) {
  const rows = candidates.map((c) => [c.id, c.fullName, c.department, c.graduationYear, c.academics?.cgpa, c.academics?.activeBacklogs, c.skills?.map((s) => s.name).join('; '), picked.has(c.id) ? 'yes' : '']);
  return [['reference', 'name', 'department', 'graduation year', 'cgpa', 'active backlogs', 'skills', 'shortlist'], ...rows].map((r) => r.map(cell).join(',')).join('\r\n');
}

function parse(text: string) {
  const rows: string[][] = [];
  let row: string[] = [];
  let value = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c !== '"') value += c;
      else if (text[i + 1] === '"') { value += '"'; i++; }
      else quoted = false;
    } else if (c === '"') quoted = true;
    else if (c === ',' || c === ';' || c === '\n') {
      row.push(value.trim()); value = '';
      if (c === '\n') { rows.push(row); row = []; }
    } else if (c !== '\r') value += c;
  }
  if (value || row.length) rows.push([...row, value.trim()]);
  return rows;
}

/** References of the rows marked in the "shortlist" column, or null if the columns are missing. */
export function referencesFromCsv(text: string): string[] | null {
  const [head, ...rows] = parse(text.replace(/^﻿/, ''));
  const names = head?.map((h) => h.toLowerCase()) ?? [];
  const ref = names.indexOf('reference');
  const mark = names.indexOf('shortlist');
  if (ref < 0 || mark < 0) return null;
  return [...new Set(rows.filter((r) => /^(yes|y|1|true|x)$/i.test(r[mark] ?? '')).map((r) => r[ref] ?? '').filter(Boolean))];
}
