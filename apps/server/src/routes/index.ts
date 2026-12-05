import { Router } from 'express';
import { z } from 'zod';
import { codeSchema, isDue, isoDateSchema, scorecard } from '@fieldbeat/shared';
import { pool } from '../db/pool';
import { storePatternOf } from '../domain/retail';
import { DomainError } from '../errors';
import { ah, ctxOf } from '../http/context';

export const domainRouter = Router();

const rangeSchema = z.object({ territory: codeSchema, from: isoDateSchema, to: isoDateSchema });

function* days(from: string, to: string) {
  for (let t = Date.parse(from); t <= Date.parse(to); t += 86_400_000) yield new Date(t).toISOString().slice(0, 10);
}

/** Per-rep scorecard: strike rate against the journey plan, on-site share, audit score and orders. */
domainRouter.get(
  '/reports/scorecard',
  ah(async (req, res) => {
    const { territory, from, to } = rangeSchema.parse(req.query);
    if (!ctxOf(res).scopes.includes(territory)) throw new DomainError(`Not scoped to ${territory}`, 'FORBIDDEN');
    if (Date.parse(to) - Date.parse(from) > 92 * 86_400_000) throw new DomainError('Choose at most 92 days');
    const [t] = await pool.query('SELECT cycle_start FROM territories WHERE code = ?', [territory]);
    const stores = await pool.query('SELECT code, rep_code, visit_weeks, visit_weekday FROM stores WHERE territory_code = ?', [territory]);
    const visits = await pool.query("SELECT id, rep_code, status FROM visits WHERE territory_code = ? AND visit_day BETWEEN ? AND ? AND review <> 'REJECTED'", [territory, from, to]);
    const audits = await pool.query('SELECT a.score, v.rep_code FROM audits a JOIN visits v ON v.id = a.visit_id WHERE v.territory_code = ? AND v.visit_day BETWEEN ? AND ?', [territory, from, to]);
    const orders = await pool.query('SELECT o.total, o.rep_code FROM orders o JOIN visits v ON v.id = o.visit_id WHERE v.territory_code = ? AND v.visit_day BETWEEN ? AND ?', [territory, from, to]);
    const reps = [...new Set<string>([...stores, ...visits].map((s: { rep_code: string }) => s.rep_code))].sort();
    const rows = reps.map((rep) => {
      let planned = 0;
      for (const d of days(from, to)) planned += stores.filter((s: { rep_code: string }) => s.rep_code === rep && isDue(storePatternOf(s as never), t.cycle_start, d)).length;
      return {
        rep,
        ...scorecard(
          planned,
          visits.filter((v: { rep_code: string }) => v.rep_code === rep),
          audits.filter((a: { rep_code: string }) => a.rep_code === rep).map((a: { score: number }) => Number(a.score)),
          orders.filter((o: { rep_code: string }) => o.rep_code === rep).reduce((s: number, o: { total: number }) => s + Number(o.total), 0),
        ),
      };
    });
    res.json({ rows });
  }),
);

/** Stores most often found out of stock or off price in the period. */
domainRouter.get(
  '/reports/shelf-issues',
  ah(async (req, res) => {
    const { territory, from, to } = rangeSchema.parse(req.query);
    if (!ctxOf(res).scopes.includes(territory)) throw new DomainError(`Not scoped to ${territory}`, 'FORBIDDEN');
    const rows = await pool.query(
      `SELECT v.store_code, COUNT(*) AS audits, ROUND(AVG(a.score)) AS avg_score, ROUND(AVG(a.availability_bps)) AS availability_bps, ROUND(AVG(a.price_compliance_bps)) AS price_bps
       FROM audits a JOIN visits v ON v.id = a.visit_id WHERE v.territory_code = ? AND v.visit_day BETWEEN ? AND ?
       GROUP BY v.store_code ORDER BY avg_score ASC LIMIT 20`,
      [territory, from, to],
    );
    res.json({ rows: rows.map((r: Record<string, unknown>) => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, k === 'store_code' ? v : Number(v)]))) });
  }),
);
