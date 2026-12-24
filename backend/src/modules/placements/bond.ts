/** Service agreements ("bonds"): one shape shared by drives, company proposals, offers and off-campus reports. */
import { z } from 'zod';
import { sha256 } from '../../lib/crypto.js';

const text = (max: number) => z.string().trim().max(max).transform((v) => v || null).nullable().optional();

export const bondFields = {
  /** null = not stated, 0 = the company says there is no bond. */
  bondMonths: z.number().int().min(0).max(120).nullable().optional(),
  bondAmount: z.number().int().min(0).max(100_000_000).nullable().optional(),
  bondDocuments: text(300),
  bondNote: text(500),
};
export const BOND_KEYS = ['bondMonths', 'bondAmount', 'bondDocuments', 'bondNote'] as const;
export interface Bond { bondMonths: number | null; bondAmount: number | null; bondDocuments: string | null; bondNote: string | null }
type Loose = { [K in keyof Bond]?: Bond[K] | undefined };

export const bondOrder = (v: Loose) => !(v.bondMonths === 0 && v.bondAmount);
export const bondOrderMessage = { message: 'There can’t be a penalty when there is no bond', path: ['bondAmount'] };

export const pickBond = (v: Loose): Bond => ({ bondMonths: v.bondMonths ?? null, bondAmount: v.bondAmount ?? null, bondDocuments: v.bondDocuments ?? null, bondNote: v.bondNote ?? null });
export const bondStated = (v: Loose) => BOND_KEYS.some((k) => v[k] != null);
/** Something the student would be tied to, as opposed to nothing said or an explicit "no bond". */
export const bondBinds = (v: Loose) => Boolean(v.bondMonths || v.bondAmount || v.bondDocuments);
/** Identifies the exact terms a student was shown, so nobody accepts terms that changed a moment ago. */
export const bondKey = (v: Loose) => (bondBinds(v) ? sha256(JSON.stringify(BOND_KEYS.map((k) => v[k] ?? null))).slice(0, 16) : null);
export const bondChanged = (before: Bond, input: Loose) => BOND_KEYS.some((k) => input[k] !== undefined && (input[k] ?? null) !== before[k]);
