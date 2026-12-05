import { z } from 'zod';
import { sumMinor } from './money';
import { codeSchema, idSchema, isoDateSchema } from './sync';

/* ------------------------------------------------------------------ *
 * Journey plan: a repeating 4-week cycle                              *
 * ------------------------------------------------------------------ */

export const CYCLE_WEEKS = 4;

export interface VisitPattern {
  /** Cycle weeks (1-4) in which the store is visited. */
  weeks: number[];
  /** ISO weekday 1 (Monday) to 7 (Sunday). */
  weekday: number;
}

const DAY = 86_400_000;
const isoWeekday = (iso: string) => ((new Date(iso + 'T00:00:00Z').getUTCDay() + 6) % 7) + 1;

/** Week of the cycle (1-4) that a date falls in, counted from the cycle start (a Monday). */
export function cycleWeek(cycleStart: string, date: string): number {
  const days = Math.floor((Date.parse(date) - Date.parse(cycleStart)) / DAY);
  const weeks = Math.floor(days / 7);
  return (((weeks % CYCLE_WEEKS) + CYCLE_WEEKS) % CYCLE_WEEKS) + 1;
}

export function isDue(p: VisitPattern, cycleStart: string, date: string): boolean {
  return p.weekday === isoWeekday(date) && p.weeks.includes(cycleWeek(cycleStart, date));
}

/** Planned visits per 4-week cycle, used for the strike rate. */
export const visitsPerCycle = (p: VisitPattern) => p.weeks.length;

/* ------------------------------------------------------------------ *
 * Geofenced check-in                                                  *
 * ------------------------------------------------------------------ */

export interface Point {
  lat: number;
  lng: number;
}

/** Great-circle distance in metres. */
export function distanceM(a: Point, b: Point): number {
  const R = 6_371_000;
  const rad = (d: number) => (d * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return Math.round(2 * R * Math.asin(Math.min(1, Math.sqrt(h))));
}

/**
 * On site when the fix is inside the store's radius, allowing for GPS accuracy
 * (credited up to 50 m so a very poor fix cannot pass on its own).
 */
export function checkInStatus(distance: number, radiusM: number, accuracyM: number): 'ON_SITE' | 'OFF_SITE' {
  return distance - Math.min(Math.max(accuracyM, 0), 50) <= radiusM ? 'ON_SITE' : 'OFF_SITE';
}

export const OFF_SITE_REASONS = ['GPS_POOR', 'STORE_MOVED', 'MET_OWNER_ELSEWHERE', 'ROAD_BLOCKED', 'OTHER'] as const;

export const checkInSchema = z
  .object({
    id: idSchema,
    storeCode: codeSchema,
    at: z.string().datetime(),
    lat: z.number().min(-90).max(90),
    lng: z.number().min(-180).max(180),
    accuracyM: z.number().min(0).max(5_000),
    reason: z.enum(OFF_SITE_REASONS).nullable(),
  });
export type CheckInInput = z.infer<typeof checkInSchema>;

/* ------------------------------------------------------------------ *
 * Shelf audit                                                         *
 * ------------------------------------------------------------------ */

export const auditLineSchema = z.object({
  sku: codeSchema,
  inStock: z.boolean(),
  facings: z.number().int().min(0).max(500),
  /** All facings in the category on that shelf, ours and competitors'. */
  categoryFacings: z.number().int().min(0).max(2_000),
  /** Shelf price seen, minor units; null when not displayed. */
  price: z.number().int().min(0).nullable(),
});
export type AuditLine = z.infer<typeof auditLineSchema>;

export const auditSchema = z.object({
  id: idSchema,
  visitId: idSchema,
  lines: z.array(auditLineSchema).min(1).max(100),
}).refine((a) => a.lines.every((l) => l.facings <= l.categoryFacings), { message: 'Facings cannot exceed category facings', path: ['lines'] });
export type AuditInput = z.infer<typeof auditSchema>;

export interface SkuRule {
  sku: string;
  rrp: number;
  /** Allowed deviation from the recommended retail price, basis points. */
  priceToleranceBps: number;
  targetShareBps: number;
}

export interface AuditScore {
  availabilityBps: number;
  shareBps: number;
  shareVsTargetBps: number;
  priceComplianceBps: number;
  /** Weighted 0-100: availability 40, share of shelf 30, price 30. */
  score: number;
  outOfStock: string[];
  offPrice: string[];
}

export function scoreAudit(lines: AuditLine[], rules: SkuRule[]): AuditScore {
  const ruleOf = (sku: string) => rules.find((r) => r.sku === sku);
  const inStock = lines.filter((l) => l.inStock);
  const availabilityBps = lines.length ? Math.round((inStock.length * 10_000) / lines.length) : 0;

  const own = sumMinor(lines.map((l) => l.facings));
  const category = Math.max(...lines.map((l) => l.categoryFacings), 0);
  const shareBps = category ? Math.round((own * 10_000) / category) : 0;
  const targets = lines.map((l) => ruleOf(l.sku)?.targetShareBps ?? 0);
  const target = targets.length ? Math.max(...targets) : 0;
  const shareVsTargetBps = target ? Math.min(10_000, Math.round((shareBps * 10_000) / target)) : 10_000;

  const priced = inStock.filter((l) => l.price !== null && ruleOf(l.sku));
  const offPrice = priced.filter((l) => {
    const r = ruleOf(l.sku)!;
    return Math.abs(l.price! - r.rrp) * 10_000 > r.rrp * r.priceToleranceBps;
  }).map((l) => l.sku);
  const priceComplianceBps = priced.length ? Math.round(((priced.length - offPrice.length) * 10_000) / priced.length) : 10_000;

  const score = Math.round((availabilityBps * 40 + shareVsTargetBps * 30 + priceComplianceBps * 30) / 10_000);
  return { availabilityBps, shareBps, shareVsTargetBps, priceComplianceBps, score, outOfStock: lines.filter((l) => !l.inStock).map((l) => l.sku), offPrice };
}

/* ------------------------------------------------------------------ *
 * Van-stock orders                                                    *
 * ------------------------------------------------------------------ */

export interface OrderSku {
  sku: string;
  price: number;
  /** "Buy N, get 1 free"; 0 means no deal. */
  buyNGetOne: number;
}

export interface PricedLine {
  sku: string;
  qty: number;
  free: number;
  amount: number;
}

export const freeUnits = (qty: number, buyN: number) => (buyN > 0 ? Math.floor(qty / buyN) : 0);

export function priceOrder(lines: Array<{ sku: string; qty: number }>, catalog: OrderSku[]): { lines: PricedLine[]; total: number; units: Record<string, number> } {
  const out: PricedLine[] = [];
  const units: Record<string, number> = {};
  for (const l of lines) {
    const s = catalog.find((c) => c.sku === l.sku);
    if (!s) throw new RangeError(`Unknown SKU ${l.sku}`);
    const free = freeUnits(l.qty, s.buyNGetOne);
    out.push({ sku: l.sku, qty: l.qty, free, amount: l.qty * s.price });
    units[l.sku] = (units[l.sku] ?? 0) + l.qty + free;
  }
  return { lines: out, total: sumMinor(out.map((l) => l.amount)), units };
}

/** Stock problems for an order against what is on the van. */
export function stockShortfalls(units: Record<string, number>, van: Record<string, number>): string[] {
  return Object.entries(units)
    .filter(([sku, n]) => n > (van[sku] ?? 0))
    .map(([sku, n]) => `${sku}: need ${n}, van has ${van[sku] ?? 0}`);
}

export const orderSchema = z.object({
  id: idSchema,
  visitId: idSchema,
  lines: z.array(z.object({ sku: codeSchema, qty: z.number().int().min(1).max(10_000) })).min(1).max(100),
});
export type OrderInput = z.infer<typeof orderSchema>;

/* ------------------------------------------------------------------ *
 * Mileage claims                                                      *
 * ------------------------------------------------------------------ */

/** Straight-line km between consecutive check-ins of the day, capped. */
export function mileage(points: Point[], ratePerKm: number, capKm: number): { km: number; amount: number; capped: boolean } {
  let metres = 0;
  for (let i = 1; i < points.length; i++) metres += distanceM(points[i - 1]!, points[i]!);
  const raw = Math.round(metres / 100) / 10;
  const km = Math.min(raw, capKm);
  return { km, amount: Math.round(km * ratePerKm), capped: raw > capKm };
}

export const claimSchema = z.object({ id: idSchema, day: isoDateSchema });

/* ------------------------------------------------------------------ *
 * Scorecard                                                           *
 * ------------------------------------------------------------------ */

export interface Scorecard {
  planned: number;
  visited: number;
  strikeRateBps: number;
  onSiteBps: number;
  avgScore: number;
  orderValue: number;
}

export function scorecard(planned: number, visits: Array<{ status: string }>, scores: number[], orderValue: number): Scorecard {
  const visited = visits.length;
  return {
    planned,
    visited,
    strikeRateBps: planned ? Math.min(10_000, Math.round((visited * 10_000) / planned)) : 0,
    onSiteBps: visited ? Math.round((visits.filter((v) => v.status === 'ON_SITE').length * 10_000) / visited) : 0,
    avgScore: scores.length ? Math.round(sumMinor(scores) / scores.length) : 0,
    orderValue,
  };
}
