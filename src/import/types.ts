import type { Details, Kind, TxType } from '../domain/types';
export interface DraftTx { type: TxType; date: string; units: number | null; price: number | null; amount: number; fees: number; note: string | null }
/** One holding found in a file, waiting for the person to confirm it. */
export interface ImportDraft {
  kind: Kind; name: string; isin: string | null; symbol: string | null; institution: string | null; folio: string | null; details: Details;
  txs: DraftTx[]; closingUnits: number | null;
  /** Anything the reader was not sure about. Shown before saving. */
  warnings: string[];
}
export interface ParseResult { source: string; drafts: ImportDraft[]; unread: string[] }
