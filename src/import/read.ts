import { parseCAS } from './cas';
import { parseEmail } from './email';
import { parseCSV, parseTable, type Cell } from './table';
import type { ParseResult } from './types';

export class PasswordNeeded extends Error { constructor(readonly wrong: boolean) { super(wrong ? 'That password did not work' : 'This PDF needs a password'); } }

/** Rebuilds visual lines from positioned text: same height on the page means same line. */
export async function pdfLines(data: Uint8Array, password?: string): Promise<string[]> {
  const pdf = await import('pdfjs-dist');
  if (typeof window === 'undefined') (globalThis as { pdfjsWorker?: unknown }).pdfjsWorker ??= await import('pdfjs-dist/build/pdf.worker.mjs' as string);
  else pdf.GlobalWorkerOptions.workerSrc = (await import('pdfjs-dist/build/pdf.worker.min.mjs?url')).default;
  let doc;
  try { doc = await pdf.getDocument({ data, password, verbosity: 0 }).promise; }
  catch (e) { if ((e as Error).name === 'PasswordException') throw new PasswordNeeded(!!password); throw new Error('This file could not be read as a PDF'); }
  const lines: string[] = [];
  for (let p = 1; p <= doc.numPages; p++) {
    const items = (await (await doc.getPage(p)).getTextContent()).items.flatMap((i) => ('str' in i && i.str.trim() ? [{ s: i.str, x: i.transform[4], y: i.transform[5] }] : []));
    items.sort((a, b) => b.y - a.y || a.x - b.x);
    let row: typeof items = [];
    const flush = () => { if (row.length) lines.push(row.sort((a, b) => a.x - b.x).map((i) => i.s).join(' ')); row = []; };
    for (const it of items) { if (row.length && Math.abs(row[0].y - it.y) > 2.5) flush(); row.push(it); }
    flush();
  }
  return lines;
}
export async function readFile(file: File, o: { password?: string; assumedDate: string; onLines?(lines: string[]): void }): Promise<ParseResult> {
  if (file.size > 50 * 1024 * 1024) throw new Error('This file is larger than 50 MB');
  const ext = file.name.toLowerCase().split('.').pop();
  let r: ParseResult;
  if (ext === 'pdf') { const lines = await pdfLines(new Uint8Array(await file.arrayBuffer()), o.password); o.onLines?.(lines); r = parseCAS(lines); }
  else if (ext === 'csv') r = parseTable(parseCSV(await file.text()), o.assumedDate);
  else if (ext === 'xlsx') { const { readSheet } = await import('read-excel-file/universal'); r = parseTable((await readSheet(await file.arrayBuffer())) as Cell[][], o.assumedDate); }
  else if (ext === 'eml' || ext === 'txt') r = parseEmail(await file.text());
  else if (ext === 'xls') throw new Error('Old .xls files are not supported. Open it in Excel and save it as .xlsx or .csv.');
  else throw new Error('Choose a PDF, XLSX, CSV, EML or TXT file');
  if (!r.drafts.length) throw new Error(ext === 'pdf' ? 'No funds found. Use the detailed statement from CAMS or KFintech, not the summary.' : 'No holdings found in this file');
  return r;
}
