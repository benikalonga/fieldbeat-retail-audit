import { z } from 'zod';
import {
  auditSchema, checkInSchema, checkInStatus, claimSchema, codeSchema, distanceM, idSchema, mileage, orderSchema,
  priceOrder, scoreAudit, stockShortfalls, type SkuRule,
} from '@fieldbeat/shared';
import { parseJson, type Conn } from '../db/pool';
import { ConflictError, DomainError, NotFoundError, invariant } from '../errors';
import type { RequestContext } from '../http/context';
import type { Change, CommandRegistry } from '../sync/engine';

export const ROLES = { REP: 'REP', SUPERVISOR: 'SUPERVISOR' } as const;

function requireRole(ctx: RequestContext, ...roles: string[]): void {
  if (!roles.some((r) => ctx.roles.includes(r))) throw new DomainError(`Requires role ${roles.join(' or ')}`, 'FORBIDDEN');
}

async function territory(conn: Conn, code: string, ctx: RequestContext) {
  if (!ctx.scopes.includes(code)) throw new DomainError(`Device is not scoped to ${code}`, 'FORBIDDEN');
  const [t] = await conn.query('SELECT * FROM territories WHERE code = ?', [code]);
  if (!t) throw new NotFoundError(`Territory ${code}`);
  return t;
}

const sqlTime = (iso: string) => iso.slice(0, 23).replace('T', ' ');

async function visitChange(conn: Conn, id: string): Promise<Change> {
  const [v] = await conn.query('SELECT * FROM visits WHERE id = ?', [id]);
  return {
    entity: 'visit', id, scope: v.territory_code,
    data: {
      id, storeCode: v.store_code, territoryCode: v.territory_code, repCode: v.rep_code, visitDay: v.visit_day,
      checkInAt: v.check_in_at, checkOutAt: v.check_out_at, lat: Number(v.lat), lng: Number(v.lng), distanceM: Number(v.distance_m),
      status: v.status, reason: v.reason, review: v.review,
    },
  };
}

async function vanChanges(conn: Conn, rep: string, skus: string[]): Promise<Change[]> {
  if (!skus.length) return [];
  const rows = await conn.query('SELECT * FROM van_stock WHERE rep_code = ? AND sku IN (?)', [rep, skus]);
  return rows.map((r: { rep_code: string; sku: string; qty: number; territory_code: string }) => {
    const id = `${r.rep_code}:${r.sku}`;
    return { entity: 'vanStock', id, scope: r.territory_code, data: { id, repCode: r.rep_code, sku: r.sku, qty: Number(r.qty) } };
  });
}

/** A visit the acting rep owns; supervisors may act on any visit in their territory. */
async function ownVisit(conn: Conn, id: string, ctx: RequestContext) {
  const [v] = await conn.query('SELECT * FROM visits WHERE id = ? FOR UPDATE', [id]);
  if (!v) throw new NotFoundError('Visit');
  await territory(conn, v.territory_code, ctx);
  if (v.rep_code !== ctx.actorId && !ctx.roles.includes(ROLES.SUPERVISOR)) throw new DomainError('This visit belongs to another rep', 'FORBIDDEN');
  return v;
}

const checkOutSchema = z.object({ id: idSchema, at: z.string().datetime() });
const reviewSchema = z.object({ visitId: idSchema, decision: z.enum(['ACCEPTED', 'REJECTED']) });
const loadSchema = z.object({ territoryCode: codeSchema, repCode: codeSchema, lines: z.array(z.object({ sku: codeSchema, qty: z.number().int().min(1) })).min(1) });

export const retailCommands: CommandRegistry = {
  /** One open visit per rep. Off-site check-ins need a reason and go to a supervisor. */
  async 'visit.checkIn'(conn, raw, ctx) {
    requireRole(ctx, ROLES.REP);
    const c = checkInSchema.parse(raw);
    const [s] = await conn.query('SELECT * FROM stores WHERE code = ?', [c.storeCode]);
    if (!s) throw new NotFoundError(`Store ${c.storeCode}`);
    const t = await territory(conn, s.territory_code, ctx);
    const [open] = await conn.query('SELECT id, store_code FROM visits WHERE rep_code = ? AND check_out_at IS NULL FOR UPDATE', [ctx.actorId]);
    if (open) throw new ConflictError(`Check out of ${open.store_code} first`, { openVisitId: open.id });
    const distance = distanceM({ lat: c.lat, lng: c.lng }, { lat: Number(s.lat), lng: Number(s.lng) });
    const status = checkInStatus(distance, Number(t.geofence_m), c.accuracyM);
    invariant(status === 'ON_SITE' || c.reason, `You are ${distance} m from ${c.storeCode}: give a reason to check in off site`);
    await conn.query(
      'INSERT INTO visits (id, store_code, territory_code, rep_code, visit_day, check_in_at, lat, lng, accuracy_m, distance_m, status, reason, review) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      [c.id, c.storeCode, s.territory_code, ctx.actorId, c.at.slice(0, 10), sqlTime(c.at), c.lat, c.lng, Math.round(c.accuracyM), distance, status, status === 'OFF_SITE' ? c.reason : null, status === 'OFF_SITE' ? 'PENDING' : 'NONE'],
    );
    return [await visitChange(conn, c.id)];
  },

  async 'visit.checkOut'(conn, raw, ctx) {
    requireRole(ctx, ROLES.REP);
    const d = checkOutSchema.parse(raw);
    const v = await ownVisit(conn, d.id, ctx);
    invariant(!v.check_out_at, 'Already checked out');
    invariant(sqlTime(d.at) > String(v.check_in_at), 'Check-out must be after check-in');
    await conn.query('UPDATE visits SET check_out_at = ? WHERE id = ?', [sqlTime(d.at), d.id]);
    return [await visitChange(conn, d.id)];
  },

  /** One shelf audit per visit, scored against the SKU rules. */
  async 'audit.submit'(conn, raw, ctx) {
    requireRole(ctx, ROLES.REP);
    const a = auditSchema.parse(raw);
    const v = await ownVisit(conn, a.visitId, ctx);
    const rules: SkuRule[] = (await conn.query('SELECT code, rrp, price_tolerance_bps, target_share_bps FROM skus WHERE code IN (?)', [a.lines.map((l) => l.sku)]))
      .map((r: { code: string; rrp: number; price_tolerance_bps: number; target_share_bps: number }) => ({ sku: r.code, rrp: Number(r.rrp), priceToleranceBps: Number(r.price_tolerance_bps), targetShareBps: Number(r.target_share_bps) }));
    invariant(rules.length === new Set(a.lines.map((l) => l.sku)).size, 'Audit contains an unknown SKU');
    const s = scoreAudit(a.lines, rules);
    await conn.query('INSERT INTO audits (id, visit_id, audit_lines, score, availability_bps, share_bps, price_compliance_bps) VALUES (?, ?, ?, ?, ?, ?, ?)', [
      a.id, a.visitId, JSON.stringify(a.lines), s.score, s.availabilityBps, s.shareBps, s.priceComplianceBps,
    ]);
    return [{ entity: 'audit', id: a.id, scope: v.territory_code, data: { ...a, storeCode: v.store_code, repCode: v.rep_code, ...s } }];
  },

  /** Orders are delivered from the van on the spot, so stock must be on board, free units included. */
  async 'order.place'(conn, raw, ctx) {
    requireRole(ctx, ROLES.REP);
    const o = orderSchema.parse(raw);
    const v = await ownVisit(conn, o.visitId, ctx);
    invariant(!v.check_out_at, 'Orders are taken during an open visit');
    const catalog = (await conn.query('SELECT code, price, buy_n_get_one FROM skus WHERE code IN (?)', [o.lines.map((l) => l.sku)]))
      .map((r: { code: string; price: number; buy_n_get_one: number }) => ({ sku: r.code, price: Number(r.price), buyNGetOne: Number(r.buy_n_get_one) }));
    let priced;
    try {
      priced = priceOrder(o.lines, catalog);
    } catch (e) {
      throw new DomainError((e as Error).message);
    }
    const skus = Object.keys(priced.units);
    const van = Object.fromEntries((await conn.query('SELECT sku, qty FROM van_stock WHERE rep_code = ? AND sku IN (?) FOR UPDATE', [v.rep_code, skus])).map((r: { sku: string; qty: number }) => [r.sku, Number(r.qty)]));
    const short = stockShortfalls(priced.units, van);
    if (short.length) throw new ConflictError(`Not enough van stock: ${short.join('; ')}`, { van });
    for (const [sku, n] of Object.entries(priced.units)) await conn.query('UPDATE van_stock SET qty = qty - ? WHERE rep_code = ? AND sku = ?', [n, v.rep_code, sku]);
    await conn.query('INSERT INTO orders (id, visit_id, store_code, rep_code, order_lines, total) VALUES (?, ?, ?, ?, ?, ?)', [o.id, o.visitId, v.store_code, v.rep_code, JSON.stringify(priced.lines), priced.total]);
    return [
      { entity: 'order', id: o.id, scope: v.territory_code, data: { id: o.id, visitId: o.visitId, storeCode: v.store_code, repCode: v.rep_code, lines: priced.lines, total: priced.total } },
      ...(await vanChanges(conn, v.rep_code, skus)),
    ];
  },

  async 'van.load'(conn, raw, ctx) {
    requireRole(ctx, ROLES.SUPERVISOR);
    const d = loadSchema.parse(raw);
    await territory(conn, d.territoryCode, ctx);
    for (const l of d.lines) {
      await conn.query('INSERT INTO van_stock (rep_code, sku, territory_code, qty) VALUES (?, ?, ?, ?) ON DUPLICATE KEY UPDATE qty = qty + VALUES(qty)', [d.repCode, l.sku, d.territoryCode, l.qty]);
    }
    return vanChanges(conn, d.repCode, d.lines.map((l) => l.sku));
  },

  async 'visit.review'(conn, raw, ctx) {
    requireRole(ctx, ROLES.SUPERVISOR);
    const d = reviewSchema.parse(raw);
    const v = await ownVisit(conn, d.visitId, ctx);
    invariant(v.review === 'PENDING', 'This visit is not waiting for review');
    invariant(v.rep_code !== ctx.actorId, 'You cannot review your own visit');
    await conn.query('UPDATE visits SET review = ? WHERE id = ?', [d.decision, d.visitId]);
    return [await visitChange(conn, d.visitId)];
  },

  /** Kilometres are computed by the server from the day's check-ins, never typed in. */
  async 'claim.submit'(conn, raw, ctx) {
    requireRole(ctx, ROLES.REP);
    const d = claimSchema.parse(raw);
    const visits = await conn.query("SELECT lat, lng, territory_code FROM visits WHERE rep_code = ? AND visit_day = ? AND review <> 'REJECTED' ORDER BY check_in_at", [ctx.actorId, d.day]);
    invariant(visits.length >= 2, 'A claim needs at least two visits that day');
    const t = await territory(conn, visits[0].territory_code, ctx);
    const m = mileage(visits.map((v: { lat: number; lng: number }) => ({ lat: Number(v.lat), lng: Number(v.lng) })), Number(t.km_rate), Number(t.daily_km_cap));
    await conn.query('INSERT INTO mileage_claims (id, rep_code, territory_code, claim_day, km, amount, capped) VALUES (?, ?, ?, ?, ?, ?, ?)', [d.id, ctx.actorId, t.code, d.day, m.km, m.amount, m.capped]);
    return [{ entity: 'claim', id: d.id, scope: t.code, data: { id: d.id, repCode: ctx.actorId, day: d.day, ...m, status: 'SUBMITTED' } }];
  },
};

export const storePatternOf = (s: { visit_weeks: unknown; visit_weekday: number }) => ({ weeks: parseJson<number[]>(s.visit_weeks), weekday: Number(s.visit_weekday) });
