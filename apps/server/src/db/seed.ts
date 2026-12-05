import { emit } from '../sync/engine';
import { pool, withTx } from './pool';

/**
 * Placeholder territory with 20 stores, 6 SKUs and two reps. Store positions are synthetic
 * coordinates near 0°N 0°E, not real places. Replace them with your own outlet list.
 */
const T = { code: 'TERR_01', name: 'TERRITORY_NAME', currency: 'USD', cycleStart: '2026-11-02', geofenceM: 100, kmRate: 30, dailyKmCap: 150 };
const SKUS = [
  { code: 'SKU_001', label: 'SKU_LABEL_001', category: 'BEVERAGE', price: 450, rrp: 600, targetShareBps: 3_500, buyNGetOne: 12 },
  { code: 'SKU_002', label: 'SKU_LABEL_002', category: 'BEVERAGE', price: 800, rrp: 1_050, targetShareBps: 3_500, buyNGetOne: 0 },
  { code: 'SKU_003', label: 'SKU_LABEL_003', category: 'BEVERAGE', price: 1_200, rrp: 1_500, targetShareBps: 3_500, buyNGetOne: 6 },
  { code: 'SKU_004', label: 'SKU_LABEL_004', category: 'SNACK', price: 300, rrp: 400, targetShareBps: 2_500, buyNGetOne: 24 },
  { code: 'SKU_005', label: 'SKU_LABEL_005', category: 'SNACK', price: 550, rrp: 700, targetShareBps: 2_500, buyNGetOne: 0 },
  { code: 'SKU_006', label: 'SKU_LABEL_006', category: 'HOME_CARE', price: 950, rrp: 1_250, targetShareBps: 2_000, buyNGetOne: 0 },
];
const CHANNELS = ['KIOSK', 'GROCERY', 'GROCERY', 'SUPERMARKET', 'WHOLESALE'] as const;

async function main(): Promise<void> {
  await withTx(async (conn) => {
    await conn.query('INSERT IGNORE INTO territories (code, name, currency, cycle_start, geofence_m, km_rate, daily_km_cap) VALUES (?, ?, ?, ?, ?, ?, ?)', [T.code, T.name, T.currency, T.cycleStart, T.geofenceM, T.kmRate, T.dailyKmCap]);
    await emit(conn, [{ entity: 'territory', id: T.code, scope: T.code, data: { id: T.code, ...T } }]);
    for (const s of SKUS) {
      await conn.query('INSERT IGNORE INTO skus (code, label, category, price, rrp, target_share_bps, buy_n_get_one) VALUES (?, ?, ?, ?, ?, ?, ?)', [s.code, s.label, s.category, s.price, s.rrp, s.targetShareBps, s.buyNGetOne]);
      await emit(conn, [{ entity: 'sku', id: s.code, scope: null, data: { id: s.code, ...s, priceToleranceBps: 500 } }]);
    }
    for (let i = 1; i <= 20; i++) {
      const code = `STORE_${String(i).padStart(3, '0')}`;
      const rep = i <= 10 ? 'REP_001' : 'REP_002';
      const lat = Number((0.01 + (i % 5) * 0.004).toFixed(6));
      const lng = Number((0.01 + Math.floor(i / 5) * 0.004).toFixed(6));
      const weeks = i % 3 === 0 ? [1, 2, 3, 4] : i % 2 ? [1, 3] : [2, 4];
      const weekday = (i % 5) + 1;
      const channel = CHANNELS[i % CHANNELS.length]!;
      await conn.query('INSERT IGNORE INTO stores (code, territory_code, channel, lat, lng, visit_weeks, visit_weekday, rep_code) VALUES (?, ?, ?, ?, ?, ?, ?, ?)', [code, T.code, channel, lat, lng, JSON.stringify(weeks), weekday, rep]);
      await emit(conn, [{ entity: 'store', id: code, scope: T.code, data: { id: code, code, territoryCode: T.code, channel, lat, lng, weeks, weekday, repCode: rep } }]);
    }
    for (const rep of ['REP_001', 'REP_002']) {
      for (const s of SKUS) {
        await conn.query('INSERT IGNORE INTO van_stock (rep_code, sku, territory_code, qty) VALUES (?, ?, ?, ?)', [rep, s.code, T.code, 120]);
        const id = `${rep}:${s.code}`;
        await emit(conn, [{ entity: 'vanStock', id, scope: T.code, data: { id, repCode: rep, sku: s.code, qty: 120 } }]);
      }
    }
  });
  console.log('Seed complete.');
  await pool.end();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
