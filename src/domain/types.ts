import type { ISODate } from './dates';

export const KINDS = ['mf', 'stock', 'etf', 'reit', 'invit', 'fd', 'rd', 'td', 'nsc', 'kvp', 'mis', 'scss', 'ssy', 'ppf', 'epf', 'nps', 'gold', 'silver', 'sgb', 'crypto', 'real_estate', 'bond', 'savings', 'ulip', 'chit', 'other'] as const;
export type Kind = (typeof KINDS)[number];
/** Order is the fixed chart colour order; never reorder or cycle. */
export const CLASSES = ['equity', 'fixed_income', 'retirement', 'metals', 'real_estate', 'crypto', 'other'] as const;
export type AssetClass = (typeof CLASSES)[number];

/** Kinds held as units bought and sold at a price. */
export const UNIT_KINDS: Kind[] = ['mf', 'stock', 'etf', 'reit', 'invit', 'gold', 'silver', 'sgb', 'crypto'];
export const isUnitKind = (k: Kind) => UNIT_KINDS.includes(k);

export interface Profile {
  id: string; name: string; relation: string; pan: string | null; residency: 'resident' | 'nri'; is_senior: number; home_currency: string; is_sample: number; source?: string;
}
export type DetailValue = string | number | boolean | null | undefined;
export type Details = Record<string, DetailValue>;
export interface Holding {
  id: string; profile_id: string; kind: Kind; name: string; symbol: string | null; institution: string | null; folio: string | null;
  details: Details; notes: string | null; created_at: string; updated_at?: string; source?: string;
}
export const TX_TYPES = ['buy', 'sip', 'switch_in', 'sell', 'swp', 'switch_out', 'dividend', 'bonus', 'split', 'deposit', 'employer_deposit', 'withdrawal', 'interest', 'rent'] as const;
export type TxType = (typeof TX_TYPES)[number];
export interface Tx {
  id: string; holding_id: string; type: TxType; date: ISODate;
  /** For `split`, units holds the ratio (5 means 1 share became 5). For `bonus`, the free units received. */
  units: number | null; price: number | null; amount: number; fees: number; note: string | null; source?: string;
}
export const IN_TYPES: TxType[] = ['buy', 'sip', 'switch_in'];
export const OUT_TYPES: TxType[] = ['sell', 'swp', 'switch_out'];

export interface Plan {
  id: string; holding_id: string; type: 'sip' | 'swp' | 'stp'; amount: number; day: number; start_date: ISODate; end_date: ISODate | null;
  target_holding_id: string | null; active: number; source?: string;
}
export interface Goal { id: string; profile_id: string | null; name: string; target_amount: number; target_date: ISODate; inflation: number; expected_return: number; holding_ids: string[]; notes: string | null; source?: string }
export interface Remittance { id: string; profile_id: string; date: ISODate; direction: 'lrs' | 'nro_repatriation'; purpose: string; currency: string; amount_foreign: number; amount_usd: number; amount_inr: number; tcs_paid: number | null; note: string | null; source?: string }
export interface Reminder { id: string; profile_id: string | null; holding_id: string | null; title: string; due_date: ISODate; amount: number | null; done: number; note: string | null; source?: string }
export const txTypesFor = (k: Kind): TxType[] => k === 'mf' ? ['buy', 'sip', 'sell', 'swp', 'switch_in', 'switch_out', 'dividend'] : ['stock', 'etf'].includes(k) ? ['buy', 'sell', 'dividend', 'bonus', 'split'] : ['reit', 'invit'].includes(k) ? ['buy', 'sell', 'dividend'] : k === 'sgb' ? ['buy', 'sell', 'interest'] : isUnitKind(k) ? ['buy', 'sell'] : k === 'epf' ? ['deposit', 'employer_deposit', 'withdrawal'] : ['ppf', 'ssy', 'nps'].includes(k) ? ['deposit', 'withdrawal'] : k === 'ulip' ? ['deposit', 'withdrawal'] : k === 'chit' ? ['dividend'] : k === 'real_estate' ? ['rent'] : ['interest'];

export interface Quote {
  key: string; price: number; currency: string; prev_close: number | null; high52: number | null; low52: number | null;
  /** When the price was struck at the source. */
  as_of: number;
  /** When this computer downloaded it. */
  fetched_at: number;
  source: string; name: string | null; manual: number;
}
