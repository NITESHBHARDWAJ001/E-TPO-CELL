/**
 * Text extraction from PDF résumés. The file is untrusted input parsed in-process, so it is bounded:
 * only validated PDFs reach here (magic-byte sniff + 5 MB cap at upload), at most MAX_PAGES pages are read,
 * the output is capped, and the whole job has a hard timeout.
 */
import { extractText, getDocumentProxy } from 'unpdf';
import { badRequest } from '../lib/errors.js';

export const PDF_LIMITS = { maxPages: 6, maxChars: 20_000, timeoutMs: 20_000 };

export async function pdfToText(data: Buffer): Promise<{ text: string; pages: number; truncated: boolean }> {
  const work = (async () => {
    const pdf = await getDocumentProxy(new Uint8Array(data));
    const pages = pdf.numPages;
    const res = await extractText(pdf, { mergePages: false });
    const parts = (res.text as string[]).slice(0, PDF_LIMITS.maxPages);
    let text = parts.join('\n').replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim();
    const truncated = pages > PDF_LIMITS.maxPages || text.length > PDF_LIMITS.maxChars;
    if (text.length > PDF_LIMITS.maxChars) text = text.slice(0, PDF_LIMITS.maxChars);
    return { text, pages, truncated };
  })();
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_, rej) => { timer = setTimeout(() => rej(badRequest('Reading this PDF took too long. Try exporting it again from your editor.')), PDF_LIMITS.timeoutMs); });
  try {
    return await Promise.race([work, timeout]);
  } catch (err) {
    if (err && typeof err === 'object' && 'statusCode' in err) throw err;
    throw badRequest('This PDF could not be read. It may be damaged or password protected.');
  } finally {
    clearTimeout(timer);
  }
}
