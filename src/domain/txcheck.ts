import { todayIST } from './dates';
import { formatMoney } from './money';
import { IN_TYPES, OUT_TYPES, isUnitKind, txTypesFor, type Kind, type Tx, type TxType } from './types';

export interface TxInput { type: TxType; date: string; units?: number | null; price?: number | null; amount?: number | null; fees?: number | null; note?: string | null }
/** One set of rules for the form, imports and agents. Any two of units, price and amount give the third. */
export function checkTx(d: TxInput, kind: Kind): { errors: Record<string, string> } | { tx: Omit<Tx, 'id' | 'holding_id'> } {
  const e: Record<string, string> = {}, n = (x: number | null | undefined) => (x == null ? NaN : x);
  let units = n(d.units), price = n(d.price), amount = n(d.amount);
  const fees = d.fees ?? 0, trade = isUnitKind(kind) && [...IN_TYPES, ...OUT_TYPES].includes(d.type);
  if (!txTypesFor(kind).includes(d.type)) e.type = `Not used for this kind of investment. Use ${txTypesFor(kind).join(', ')}`;
  if (!d.date) e.date = 'Needed'; else if (d.date > todayIST()) e.date = 'Cannot be in the future'; else if (d.date < '1950-01-01') e.date = 'Too long ago';
  if (trade) {
    const given = [units > 0, price > 0, amount > 0].every(Boolean);
    if (!(units > 0) && price > 0 && amount > 0) units = amount / price;
    if (!(price > 0) && units > 0 && amount >= 0) price = amount / units;
    if (!(amount >= 0) && units > 0 && price > 0) amount = units * price;
    if (!(units > 0)) e.units = 'Enter units, or price and amount'; else if (!(price >= 0)) e.price = 'Enter a price or an amount';
    if (given && Math.abs(units * price - amount) > Math.max(2, amount * 0.01)) e.amount = `Units × price is ${formatMoney(units * price)}`;
  } else if (d.type === 'split' || d.type === 'bonus') { if (!(units > 0)) e.units = 'Needed'; amount = 0; price = NaN; }
  else { if (!(amount > 0)) e.amount = 'Needed'; units = NaN; price = NaN; }
  if (!(fees >= 0)) e.fees = 'Cannot be negative';
  for (const [k, x] of [['units', units], ['price', price], ['amount', amount], ['fees', fees]] as const) if (x > 1e13) e[k] = 'Too large';
  return Object.keys(e).length ? { errors: e } : { tx: { type: d.type, date: d.date, units: units > 0 ? units : null, price: Number.isFinite(price) ? price : null, amount, fees, note: d.note?.trim() || null } };
}
