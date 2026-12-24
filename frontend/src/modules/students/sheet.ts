import { files } from '@/lib/api';

/** Text of a CSV file, or of an Excel file's first sheet (read by the server; nothing is saved). */
export async function readSheet(orgId: string, f: File): Promise<string> {
  if (/\.xlsx$/i.test(f.name)) {
    if (f.size > 5 * 1024 * 1024) throw new Error('The file is larger than 5 MB');
    return (await files.upload<{ csv: string }>(`/orgs/${orgId}/students/sheet-to-csv`, new File([f], f.name, { type: 'application/octet-stream' }))).csv;
  }
  if (/\.xls$/i.test(f.name)) throw new Error('This is the old Excel format. Open it and save it as .xlsx first.');
  if (f.size > 900_000) throw new Error('The file is too large. Split it, or save it as .xlsx.');
  return f.text();
}
