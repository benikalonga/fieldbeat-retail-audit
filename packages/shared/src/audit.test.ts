import { describe, expect, it } from 'vitest';
import { checkInStatus, cycleWeek, distanceM, isDue, mileage, priceOrder, scoreAudit, scorecard, stockShortfalls } from './audit';

describe('journey plan', () => {
  const start = '2026-11-02'; // a Monday
  it('finds the cycle week', () => {
    expect(cycleWeek(start, '2026-11-02')).toBe(1);
    expect(cycleWeek(start, '2026-11-16')).toBe(3);
    expect(cycleWeek(start, '2026-11-30')).toBe(1);
    expect(cycleWeek(start, '2026-10-26')).toBe(4);
  });
  it('knows when a store is due', () => {
    const p = { weeks: [1, 3], weekday: 3 };
    expect(isDue(p, start, '2026-11-04')).toBe(true); // Wed week 1
    expect(isDue(p, start, '2026-11-11')).toBe(false); // Wed week 2
    expect(isDue(p, start, '2026-11-05')).toBe(false); // Thu
  });
});

describe('geofence', () => {
  it('measures distance', () => {
    expect(distanceM({ lat: 0, lng: 0 }, { lat: 0, lng: 0.001 })).toBe(111);
  });
  it('credits GPS accuracy up to 50 m', () => {
    expect(checkInStatus(120, 100, 30)).toBe('ON_SITE');
    expect(checkInStatus(200, 100, 900)).toBe('OFF_SITE');
  });
});

describe('shelf audit', () => {
  const rules = [
    { sku: 'SKU_A', rrp: 1_000, priceToleranceBps: 500, targetShareBps: 4_000 },
    { sku: 'SKU_B', rrp: 2_000, priceToleranceBps: 500, targetShareBps: 4_000 },
  ];
  it('scores availability, share and price', () => {
    const s = scoreAudit(
      [
        { sku: 'SKU_A', inStock: true, facings: 6, categoryFacings: 30, price: 1_040 },
        { sku: 'SKU_B', inStock: true, facings: 3, categoryFacings: 30, price: 2_300 },
      ],
      rules,
    );
    expect(s.availabilityBps).toBe(10_000);
    expect(s.shareBps).toBe(3_000);
    expect(s.shareVsTargetBps).toBe(7_500);
    expect(s.offPrice).toEqual(['SKU_B']);
    expect(s.score).toBe(Math.round(40 + 22.5 + 15));
  });
  it('lists out-of-stock lines', () => {
    const s = scoreAudit([{ sku: 'SKU_A', inStock: false, facings: 0, categoryFacings: 10, price: null }], rules);
    expect(s.outOfStock).toEqual(['SKU_A']);
    expect(s.availabilityBps).toBe(0);
  });
});

describe('orders', () => {
  const catalog = [{ sku: 'SKU_A', price: 500, buyNGetOne: 10 }, { sku: 'SKU_B', price: 900, buyNGetOne: 0 }];
  it('adds free units and checks van stock', () => {
    const o = priceOrder([{ sku: 'SKU_A', qty: 24 }, { sku: 'SKU_B', qty: 2 }], catalog);
    expect(o.total).toBe(24 * 500 + 2 * 900);
    expect(o.units).toEqual({ SKU_A: 26, SKU_B: 2 });
    expect(stockShortfalls(o.units, { SKU_A: 25, SKU_B: 5 })).toEqual(['SKU_A: need 26, van has 25']);
  });
});

describe('mileage and scorecard', () => {
  it('sums legs and caps the day', () => {
    const pts = [{ lat: 0, lng: 0 }, { lat: 0, lng: 0.1 }, { lat: 0, lng: 0.2 }];
    expect(mileage(pts, 300, 100)).toEqual({ km: 22.2, amount: 6_660, capped: false });
    expect(mileage(pts, 300, 10).capped).toBe(true);
  });
  it('computes strike rate and on-site share', () => {
    expect(scorecard(10, [{ status: 'ON_SITE' }, { status: 'OFF_SITE' }], [80, 60], 5_000)).toEqual({
      planned: 10, visited: 2, strikeRateBps: 2_000, onSiteBps: 5_000, avgScore: 70, orderValue: 5_000,
    });
  });
});
